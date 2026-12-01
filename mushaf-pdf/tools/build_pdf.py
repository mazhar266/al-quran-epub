#!/usr/bin/env python3
"""
build_pdf.py - turn a capture of the digitalkhatt.org "New Madinah" mushaf
(see capture.mjs / capture-lib.js) into a compact vector PDF for e-readers.

Every glyph the site draws as an SVG <path> is drawn in the PDF with the very
same outline (embedded as a CID-keyed CFF font so e-readers can cache glyphs)
at the very position Chromium laid it out (the element's getScreenCTM), in the
same paint order and colour.  Nothing is re-flowed or re-justified here.

At 400 % zoom each CSS pixel is 0.25 pt. Keep the captured page height
and both half-point strips where the outlines can extend past its white box.

Usage:
  build_pdf.py --capture DIR --fonts DIR --frame frame.pdf --meta mushaf-meta.json
               --out out.pdf [--mono]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import unicodedata

import pikepdf
import uharfbuzz as hb
from pikepdf import Array, Dictionary, Name, String

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from reader_spacing import line_offsets
from build_cid_cff import build_cid_cff_ex, parse_svg_path, verify_cff  # noqa: E402

K = 0.25                      # pt per CSS px at the site's 400 % zoom
PAGE_W_PX = 1020              # white page box, CSS px
STRIP_PX = 2                  # inter-page border strip kept above and below
AYA_SUBPATHS = 14             # page_view.ts drops the first 14 contours of an ayah glyph


# --------------------------------------------------------------------------
# number formatting (PDF reals: no exponents)
# --------------------------------------------------------------------------
def fmt(v: float, nd: int) -> str:
    s = f"{v:.{nd}f}"
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    if s in ("-0", ""):
        s = "0"
    return s


def css_rgb(s: str):
    m = re.fullmatch(r"rgb\((\d+), (\d+), (\d+)\)", s)
    if not m:
        raise ValueError(f"unsupported colour {s!r}")
    return tuple(int(x) for x in m.groups())


def fill_op(rgb, mono=False) -> str:
    r, g, b = rgb
    if mono or (r == g == b == 0):
        return "0 g"
    if r == g == b:
        return f"{fmt(r / 255, 4)} g"
    return f"{fmt(r / 255, 4)} {fmt(g / 255, 4)} {fmt(b / 255, 4)} rg"


# --------------------------------------------------------------------------
# font outlines, exactly as the site obtains them (HarfBuzz draw -> path string)
# --------------------------------------------------------------------------
def jsnum(v: float) -> str:
    """JavaScript Number -> String for the float32 values HarfBuzz hands out."""
    if v == int(v) and abs(v) < 1e21:
        return str(int(v))
    r = repr(float(v))
    if "e" in r or "E" in r:
        from decimal import Decimal
        if 1e-7 < abs(v) < 1e21:
            r = format(Decimal(r), "f")
    return r


class SourceFont:
    def __init__(self, path):
        self.path = path
        self.blob = hb.Blob.from_file_path(path)
        self.face = hb.Face(self.blob)
        self.font = hb.Font(self.face)          # default scale = upem, default instance
        self.upem = self.face.upem
        self.glyph_count = self.face.glyph_count
        self._buf = []
        f = hb.DrawFuncs()
        b = self._buf
        f.set_move_to_func(lambda x, y, d: b.append(f"M{jsnum(x)},{jsnum(y)}"))
        f.set_line_to_func(lambda x, y, d: b.append(f"L{jsnum(x)},{jsnum(y)}"))
        f.set_cubic_to_func(lambda x1, y1, x2, y2, x, y, d: b.append(
            f"C{jsnum(x1)},{jsnum(y1)} {jsnum(x2)},{jsnum(y2)} {jsnum(x)},{jsnum(y)}"))
        f.set_quadratic_to_func(lambda x1, y1, x, y, d: b.append(
            f"Q{jsnum(x1)},{jsnum(y1)} {jsnum(x)},{jsnum(y)}"))
        f.set_close_path_func(lambda d: b.append("Z"))
        self._funcs = f
        self._cache = {}

    def outline(self, gid: int) -> str:
        d = self._cache.get(gid)
        if d is None:
            self._buf.clear()
            self.font.draw_glyph(gid, self._funcs, None)
            d = self._cache[gid] = "".join(self._buf)
        return d

    def advance(self, gid: int) -> int:
        return self.font.get_glyph_h_advance(gid)

    def shape(self, text: str):
        buf = hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        hb.shape(self.font, buf, {})
        return buf.direction, list(zip(buf.glyph_infos, buf.glyph_positions))


def subset_tag(seed: str) -> str:
    h = hashlib.sha256(seed.encode()).digest()
    return "".join(chr(65 + b % 26) for b in h[:6])


# --------------------------------------------------------------------------
# content-stream helpers
# --------------------------------------------------------------------------
def path_ops(d: str) -> str:
    """SVG path (absolute M/L/C/Q/Z) -> PDF path construction operators."""
    out = []
    tokens = re.findall(r"[MLCQZ]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?", d)
    i = 0
    cmd = None
    cur = (0.0, 0.0)

    def nums(n):
        nonlocal i
        vals = [float(tokens[i + k]) for k in range(n)]
        i += n
        return vals

    while i < len(tokens):
        t = tokens[i]
        if t in "MLCQZ":
            cmd = t
            i += 1
            if cmd == "Z":
                out.append("h")
            continue
        if cmd == "M":
            x, y = nums(2)
            out.append(f"{fmt(x, 6)} {fmt(y, 6)} m")
            cur = (x, y)
            cmd = "L"
        elif cmd == "L":
            x, y = nums(2)
            out.append(f"{fmt(x, 6)} {fmt(y, 6)} l")
            cur = (x, y)
        elif cmd == "C":
            x1, y1, x2, y2, x, y = nums(6)
            out.append(f"{fmt(x1, 6)} {fmt(y1, 6)} {fmt(x2, 6)} {fmt(y2, 6)} {fmt(x, 6)} {fmt(y, 6)} c")
            cur = (x, y)
        elif cmd == "Q":
            qx, qy, x, y = nums(4)
            x1, y1 = cur[0] + 2 / 3 * (qx - cur[0]), cur[1] + 2 / 3 * (qy - cur[1])
            x2, y2 = x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y)
            out.append(f"{fmt(x1, 6)} {fmt(y1, 6)} {fmt(x2, 6)} {fmt(y2, 6)} {fmt(x, 6)} {fmt(y, 6)} c")
            cur = (x, y)
        else:
            raise ValueError("unsupported path data")
    return "\n".join(out)


def path_bbox(d: str):
    v = [float(t) for t in re.findall(r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?", d)]
    xs, ys = v[0::2], v[1::2]
    return min(xs), min(ys), max(xs), max(ys)


def em(v: float) -> str:
    """Font units -> em with 6 decimals (= 0.001 font unit), compact form (.5, -.25)."""
    s = fmt(v / 1000.0, 6)
    if s.startswith("0."):
        return s[1:]
    if s.startswith("-0."):
        return "-" + s[2:]
    return s


class TextRun:
    """Emits 'BT /F 1 Tf a 0 0 d e f Tm  dx dy Td <cid> Tj ... ET' lazily.

    The font is selected at size 1 and the whole scale lives in the text
    matrix (the convention of cairo-generated PDFs, which every e-reader engine
    is exercised with); a and d are the horizontal / vertical size of one em
    in pt, so each line can carry the site's own horizontal scale.  Td
    operands are therefore in em.
    """

    def __init__(self, out):
        self.out = out
        self.open = False
        self.fill = None          # current fill operator string in the graphics state

    def begin(self, font, a, d, e, f):
        self.end()
        self.out.append(f"BT\n/{font} 1 Tf\n{fmt(a * 1000, 7)} 0 0 {fmt(d * 1000, 7)} {fmt(e, 6)} {fmt(f, 6)} Tm")
        self.open = True
        self.px = 0.0
        self.py = 0.0

    def set_fill(self, op):
        if op != self.fill:
            self.out.append(op)
            self.fill = op

    def glyph(self, cid, x, y):
        # Td operands are derived from rounded absolute positions so that
        # rounding never accumulates along the line.
        rx, ry = round(x, 3), round(y, 3)
        self.out.append(f"{em(rx - self.px)} {em(ry - self.py)} Td<{cid:04X}>Tj")
        self.px, self.py = rx, ry

    def end(self):
        if self.open:
            self.out.append("ET")
            self.open = False


# --------------------------------------------------------------------------
def snap(v: float) -> float:
    """Round to the nearest integer the way Blink's LayoutUnit does (halves go up)."""
    import math
    return math.floor(v + 0.5)


def blink_font_size(computed_px: float) -> float:
    """Font size Chromium actually shapes and paints HTML text with.

    Blink truncates the computed font size to 1/100 px (56.6667px is used as
    56.66px); verified against Chromium's own print output of the sura
    headers, whose glyph offsets scale by exactly that value.
    """
    import math
    return math.floor(computed_px * 100 + 1e-6) / 100


def strip_marks(s: str) -> str:
    s = unicodedata.normalize("NFC", s.replace("\u034f", ""))
    return "".join(c for c in s if unicodedata.category(c) != "Mn")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--capture", required=True, help="capture directory (pages/, paths.json, manifest.json)")
    ap.add_argument("--fonts", required=True, help="directory holding hb/madina.otf and digitalkhatt.otf")
    ap.add_argument("--frame", required=True, help="sura frame PDF produced by make_frame.mjs")
    ap.add_argument("--meta", required=True, help="mushaf-meta.json (suras / juz for the outline)")
    ap.add_argument("--out", required=True)
    ap.add_argument("--mono", action="store_true", help="draw all text pure black (monochrome e-ink variant)")
    ap.add_argument("--date", default="2026-12-01T00:00:00+00:00", help="document date (fixed for reproducible output)")
    ap.add_argument("--source", default="https://digitalkhatt.org/digitalmushaf")
    ap.add_argument("--report", help="write build statistics JSON here")
    ap.add_argument("--emulate-snap", type=float, default=0, metavar="DSF",
                    help="VERIFICATION ONLY: reproduce the pixel snapping Chromium applies when it paints at the "
                         "given device scale factor (text lines: the <svg> box is moved to whole CSS px; sura frame "
                         "and sura name: snapped to device px) so rasters can be compared with site screenshots")
    args = ap.parse_args()

    def read_json(path):
        with open(path, encoding="utf-8") as stream:
            return json.load(stream)

    manifest = read_json(os.path.join(args.capture, "manifest.json"))
    paths = read_json(os.path.join(args.capture, "paths.json"))
    meta = read_json(args.meta)
    page_files = sorted(f for f in os.listdir(os.path.join(args.capture, "pages")) if f.endswith(".json"))
    if len(page_files) != 604:
        raise SystemExit(f"expected 604 captured pages, found {len(page_files)}")
    pages = [read_json(os.path.join(args.capture, "pages", f)) for f in page_files]

    page_height = pages[0]["height"]
    # The 13-line reader layout fits marks to the available A5 height.
    bounds = [path_bbox(path) for path in paths] if page_height == 1424 else None
    media_box = [0, 0, PAGE_W_PX * K, (page_height + 2 * STRIP_PX) * K]

    madina = SourceFont(os.path.join(args.fonts, "hb", "madina.otf"))
    header_font = SourceFont(os.path.join(args.fonts, "digitalkhatt.otf"))

    # ---------------------------------------------------------------- glyph ids
    # Map every captured path string back to the glyph of madina.otf it came
    # from (string-identical outline), or to the digits-only part of an ayah
    # number glyph (the site drops that glyph's first 14 contours).
    by_outline = {}
    digits_variant = {}
    for gid in range(madina.glyph_count):
        d = madina.outline(gid)
        if not d:
            continue
        by_outline.setdefault(d, gid)                       # lowest gid wins for duplicate outlines
        parts = d.split("Z")
        if len(parts) > AYA_SUBPATHS + 1:
            v = "Z".join(p for p in parts[AYA_SUBPATHS:] if p)
            digits_variant.setdefault(v, gid)

    used_glyph_paths, ornament_paths = set(), set()
    for pg in pages:
        for L in pg["lines"]:
            for it in (L.get("svg") or {}).get("items", []):
                if it["k"] == "p":
                    used_glyph_paths.add(it["p"])
                elif it["k"] == "aya":
                    ornament_paths.update(q["p"] for q in it["parts"])

    path_cid = {}                    # path-table index -> CID in font F1
    aya_gids = sorted({digits_variant[paths[i]] for i in used_glyph_paths
                       if paths[i] not in by_outline and paths[i] in digits_variant})
    aya_cid = {gid: madina.glyph_count + k for k, gid in enumerate(aya_gids)}
    f1_slots = {}                    # CID -> (path string, advance)
    for i in sorted(used_glyph_paths):
        d = paths[i]
        if d in by_outline:
            gid = by_outline[d]
            if gid == 0:
                raise SystemExit(".notdef drawn by the site - refusing to continue")
            path_cid[i] = gid
            f1_slots[gid] = (d, madina.advance(gid))
        elif d in digits_variant:
            gid = digits_variant[d]
            path_cid[i] = aya_cid[gid]
            f1_slots[aya_cid[gid]] = (d, madina.advance(gid))
        else:
            raise SystemExit(f"captured path {i} does not match any glyph of madina.otf")

    n_f1 = madina.glyph_count + len(aya_gids)
    f1_glyphs = [{"d": f1_slots[c][0], "advance": f1_slots[c][1]} if c in f1_slots else {"d": "", "advance": 0}
                 for c in range(1, n_f1)]
    f1_name = subset_tag("F1" + "".join(f"{c:04x}" for c in sorted(f1_slots))) + "+DigitalKhattNewMadinaRegular"
    f1_cff, f1_info = build_cid_cff_ex(f1_glyphs, f1_name)
    assert f1_info["max_quant_err_units"] == 0
    verify_cff(f1_cff, f1_glyphs)

    # ---------------------------------------------------------------- headers
    # Sura names are HTML text on the site (font-family digitalkhatt).  Shape
    # them with HarfBuzz at the font's default instance, exactly as Chromium does.
    header_runs = {}                 # (page index, line index) -> list of (gid, x, y) font units, visual order
    f2_slots = {}
    header_width_err = 0.0
    for pi, pg in enumerate(pages):
        for li, L in enumerate(pg["lines"]):
            s = L.get("sura")
            if not s:
                continue
            direction, shaped = header_font.shape(s["text"])
            if direction != "rtl":
                raise SystemExit(f"header on page {pi + 1} is not right-to-left")
            pen = 0
            run = []
            for info, pos in shaped:
                gid = info.codepoint
                if gid == 0:
                    raise SystemExit(f"header on page {pi + 1} needs a glyph the font lacks")
                d = header_font.outline(gid)
                if d:
                    run.append((gid, pen + pos.x_offset, pos.y_offset))
                    f2_slots[gid] = (d, header_font.advance(gid))
                pen += pos.x_advance
            if len(s["textRects"]) != 1:
                raise SystemExit(f"header on page {pi + 1} wraps")
            width_px = pen * blink_font_size(s["fontSize"]) / header_font.upem
            header_width_err = max(header_width_err, abs(width_px - s["textRects"][0][2]))
            header_runs[(pi, li)] = run
    if header_width_err > 0.02:              # Chromium reports widths in 1/64 px steps
        raise SystemExit(f"header text width differs from Chromium's by {header_width_err:.4f} px")
    f2_glyphs = [{"d": f2_slots[c][0], "advance": f2_slots[c][1]} if c in f2_slots else {"d": "", "advance": 0}
                 for c in range(1, header_font.glyph_count)]
    f2_name = subset_tag("F2" + "".join(f"{c:04x}" for c in sorted(f2_slots))) + "+DigitalKhattQuranic"
    f2_cff, f2_info = build_cid_cff_ex(f2_glyphs, f2_name)
    assert f2_info["max_quant_err_units"] == 0
    verify_cff(f2_cff, f2_glyphs)

    # ---------------------------------------------------------------- PDF skeleton
    pikepdf.settings.set_flate_compression_level(9)
    pdf = pikepdf.new()

    def add_font(cff, info, ps_name, ascent, descent):
        ff = pdf.make_stream(cff, Subtype=Name.CIDFontType0C)
        fd = pdf.make_indirect(Dictionary(
            Type=Name.FontDescriptor, FontName=Name("/" + ps_name), Flags=4,
            FontBBox=Array(info["font_bbox"]), ItalicAngle=0, Ascent=ascent, Descent=descent,
            CapHeight=1000, StemV=80, FontFile3=ff))
        dw = info["default_width"]
        w = Array()
        widths = info["widths"]
        i, n = 0, len(widths)
        while i < n:
            if widths[i] == dw:
                i += 1
                continue
            j = i
            while j < n and widths[j] != dw and j - i < 4000:
                j += 1
            w.append(i)
            w.append(Array(widths[i:j]))
            i = j
        cid = pdf.make_indirect(Dictionary(
            Type=Name.Font, Subtype=Name.CIDFontType0, BaseFont=Name("/" + ps_name),
            CIDSystemInfo=Dictionary(Registry=String("Adobe"), Ordering=String("Identity"), Supplement=0),
            FontDescriptor=fd, DW=dw, W=w))
        return pdf.make_indirect(Dictionary(
            Type=Name.Font, Subtype=Name.Type0, BaseFont=Name("/" + ps_name + "-Identity-H"),
            Encoding=Name("/Identity-H"), DescendantFonts=Array([cid])))

    F1 = add_font(f1_cff, f1_info, f1_name, 1500, -700)
    F2 = add_font(f2_cff, f2_info, f2_name, 1500, -700)

    # Ayah ornament: the site's #ayaGlyph group (22 flat-filled paths), reused via Do.
    ornament_sig = None
    for pg in pages:
        for L in pg["lines"]:
            for it in (L.get("svg") or {}).get("items", []):
                if it["k"] == "aya":
                    sig = tuple((q["p"], q["fill"]) for q in it["parts"])
                    if ornament_sig is None:
                        ornament_sig = sig
                    elif sig != ornament_sig:
                        raise SystemExit("ayah ornament differs between markers")
    orn_ops, bb = [], None
    for pidx, fill in ornament_sig:
        d = paths[pidx]
        x0, y0, x1, y1 = path_bbox(d)
        bb = (x0, y0, x1, y1) if bb is None else (min(bb[0], x0), min(bb[1], y0), max(bb[2], x1), max(bb[3], y1))
        orn_ops.append(fill_op(css_rgb(fill)))
        orn_ops.append(path_ops(d))
        orn_ops.append("f")
    AYA = pdf.make_stream("\n".join(orn_ops).encode("ascii"), Type=Name.XObject, Subtype=Name.Form,
                          BBox=Array([bb[0] - 1, bb[1] - 1, bb[2] + 1, bb[3] + 1]),
                          Resources=Dictionary(ProcSet=Array([Name.PDF])))

    # Sura frame: Chromium's own vector rendering of the site's CSS background.
    frame_src = pikepdf.open(args.frame)
    frame_page = frame_src.pages[0]
    frame_h_pt = float(frame_page.MediaBox[3])
    raw = frame_page.Contents.read_bytes()
    m = re.match(rb"\s*([\d.]+) 0 0 -([\d.]+) 0 ([\d.]+) cm\s+q\s+0 0 ([\d.]+) ([\d.]+) re\s+W\*? n", raw)
    if not m:
        raise SystemExit("unexpected structure of the frame PDF")
    unit = float(m.group(1))                                  # pt per Skia device unit
    frame_w_pt, frame_drawn_h_pt = float(m.group(4)) * unit, float(m.group(5)) * unit
    FRAME = pdf.copy_foreign(frame_page.as_form_xobject())

    resources = pdf.make_indirect(Dictionary(
        ProcSet=Array([Name.PDF, Name.Text]),
        Font=Dictionary(F1=F1, F2=F2),
        XObject=Dictionary(Aya=AYA, Frame=FRAME)))

    stats = {"glyphs": 0, "ornaments": 0, "sajda_bars": 0, "headers": 0, "header_glyphs": 0, "lines": 0,
             "max_abs_skew": 0.0}

    for pi, pg in enumerate(pages):
        if pg["width"] != PAGE_W_PX or pg["height"] != page_height:
            raise SystemExit(f"page {pi + 1}: unexpected page box {pg['width']}x{pg['height']}")
        out = []
        tr = TextRun(out)
        offsets = line_offsets(pg, bounds) if bounds is not None else [0] * len(pg["lines"])
        for li, L in enumerate(pg["lines"]):
            y_origin = page_height + STRIP_PX - offsets[li]
            stats["lines"] += 1
            s = L.get("sura")
            if s:
                tr.end()
                # frame = CSS background: contain, top centre, inside the content box
                x, y, w, h = L["rect"]
                pt, prt, pb, pl = L["padding"]
                cx, cy, cw, ch = x + pl, y + pt, w - pl - prt, h - pt - pb
                bg = s["bg"]
                if (bg["size"], bg["position"], bg["repeat"], bg["origin"], bg["clip"]) != \
                        ("contain", "50% 0%", "no-repeat", "content-box", "content-box"):
                    raise SystemExit(f"page {pi + 1}: unexpected header background {bg}")
                scale = min(cw / 243.0, ch / 26.55)           # intrinsic size of ayaframe.svg
                fw, fh = 243.0 * scale, 26.55 * scale
                fx, fy = cx + (cw - fw) / 2, cy
                if args.emulate_snap:
                    q = args.emulate_snap
                    fx, fy, fw, fh = (snap(v * q) / q for v in (fx, fy, fw, fh))
                a = K * fw / frame_w_pt
                d = K * fh / frame_drawn_h_pt
                e = K * fx
                f = K * (y_origin - fy) - d * frame_h_pt
                out.append(f"q {fmt(a, 10)} 0 0 {fmt(d, 10)} {fmt(e, 6)} {fmt(f, 6)} cm /Frame Do Q")
                # sura name
                fs = blink_font_size(s["fontSize"])
                run = header_runs[(pi, li)]
                tx, ty = s["textRects"][0][0], s["baselineY"]
                if args.emulate_snap:
                    ty = snap(ty * args.emulate_snap) / args.emulate_snap
                tr.begin("F2", K * fs / header_font.upem, K * fs / header_font.upem, K * tx, K * (y_origin - ty))
                tr.set_fill(fill_op(css_rgb(s["color"]), args.mono))
                for gid, gx, gy in run:
                    tr.glyph(gid, gx, gy)
                    stats["header_glyphs"] += 1
                tr.end()
                stats["headers"] += 1
            svg = L.get("svg")
            if not svg:
                continue
            ga, gb, gc, gd, ge, gf = svg["gMatrix"]
            if gb != 0 or gc != 0 or ga <= 0 or gd >= 0:
                raise SystemExit(f"page {pi + 1} line {li + 1}: unexpected line matrix {svg['gMatrix']}")
            if args.emulate_snap:
                sx, sy = svg["rect"][0], svg["rect"][1]
                ge += snap(sx) - sx
                gf += snap(sy) - sy
            A, D, E, F = K * ga, -K * gd, K * ge, K * (y_origin - gf)
            for it in svg["items"]:
                kind = it["k"]
                if kind == "p":
                    if not tr.open:
                        tr.begin("F1", A, D, E, F)
                    tr.set_fill(fill_op(css_rgb(it["fill"]), args.mono))
                    tr.glyph(path_cid[it["p"]], it["x"], it["y"])
                    stats["glyphs"] += 1
                elif kind == "aya":
                    tr.end()
                    ma, mb, mc, md, me, mf = it["m"]
                    if args.emulate_snap:
                        me += snap(svg["rect"][0]) - svg["rect"][0]
                        mf += snap(svg["rect"][1]) - svg["rect"][1]
                    stats["max_abs_skew"] = max(stats["max_abs_skew"], abs(mb), abs(mc))
                    out.append(f"q {fmt(K * ma, 10)} {fmt(-K * mb, 10)} {fmt(K * mc, 10)} {fmt(-K * md, 10)} "
                               f"{fmt(K * me, 6)} {fmt(K * (y_origin - mf), 6)} cm /Aya Do Q")
                    stats["ornaments"] += 1
                elif kind == "line":
                    tr.end()
                    if (it["linecap"], it["opacity"], it["strokeOpacity"]) != ("butt", "1", "1"):
                        raise SystemExit("unexpected sajda bar style")
                    r, g, b = css_rgb(it["stroke"])
                    stroke = "0 G" if (r, g, b) == (0, 0, 0) else f"{fmt(r / 255, 4)} {fmt(g / 255, 4)} {fmt(b / 255, 4)} RG"
                    out.append(f"q {fmt(A, 10)} 0 0 {fmt(D, 10)} {fmt(E, 6)} {fmt(F, 6)} cm {stroke} "
                               f"{fmt(it['strokeWidth'], 4)} w {fmt(it['x1'], 4)} {fmt(it['y1'], 4)} m "
                               f"{fmt(it['x2'], 4)} {fmt(it['y2'], 4)} l S Q")
                    stats["sajda_bars"] += 1
                else:
                    raise SystemExit(f"unknown item kind {kind}")
            tr.end()
        content = ("\n".join(out) + "\n").encode("ascii")
        page_obj = pdf.make_indirect(Dictionary(
            Type=Name.Page, MediaBox=Array(media_box), Resources=resources,
            Contents=pdf.make_stream(content)))
        pdf.pages.append(pikepdf.Page(page_obj))

    # ---------------------------------------------------------------- navigation
    with pdf.open_outline() as outline:
        for s in meta["suras"]:
            # Latin first: several e-readers cannot show Arabic in their table of contents.
            title = f"{s['number']}. {s['name_translit']} - {strip_marks(s['name_ar_short'])}"
            outline.root.append(pikepdf.OutlineItem(title, s["page"] - 1, "Fit"))
        juz_root = pikepdf.OutlineItem("Juz - \u0627\u0644\u0623\u062c\u0632\u0627\u0621", 0, "Fit")
        juz_root.is_closed = True
        for j in meta["juz"]:
            juz_root.children.append(pikepdf.OutlineItem(f"Juz {j['number']}", j["page"] - 1, "Fit"))
        outline.root.append(juz_root)

    title = "Al-Quran al-Karim - Mushaf al-Madinah (DigitalKhatt)"
    author = "DigitalKhatt (digitalkhatt.org)"
    subject = ("The 604-page Madinah mushaf, typeset with the DigitalKhatt renderer. Fonts: DigitalKhatt New Madina and DigitalKhatt Madina Quranic, "
               "Copyright (c) 2020-2024 DigitalKhatt contributors, SIL Open Font License 1.1.")
    pdf.Root.PageLabels = Dictionary(Nums=Array([0, Dictionary(S=Name.D)]))
    pdf.Root.ViewerPreferences = Dictionary(Direction=Name.R2L, DisplayDocTitle=True)
    pdf.Root.Lang = String("ar")
    pdf.Root.PageLayout = Name.SinglePage
    pdf_date = "D:" + re.sub(r"[-:T]", "", args.date[:19]) + "+00'00'"
    with pdf.open_metadata(set_pikepdf_as_editor=False) as xmp:
        xmp["dc:title"] = title
        xmp["dc:creator"] = [author]
        xmp["dc:description"] = subject
        xmp["dc:language"] = ["ar"]
        xmp["dc:rights"] = ("Typesetting engine and website code (c) DigitalKhatt, MIT License. Embedded fonts (c) "
                            "DigitalKhatt contributors, SIL Open Font License 1.1 (https://openfontlicense.org).")
        xmp["dc:source"] = args.source
        xmp["pdf:Producer"] = "al-quran-epub mushaf-pdf (pikepdf/qpdf)"
        xmp["xmp:CreatorTool"] = "al-quran-epub mushaf-pdf"
        xmp["xmp:CreateDate"] = args.date
        xmp["xmp:ModifyDate"] = args.date
        xmp["xmp:MetadataDate"] = args.date
    pdf.docinfo["/Title"] = title
    pdf.docinfo["/Author"] = author
    pdf.docinfo["/Subject"] = subject
    pdf.docinfo["/Keywords"] = "Quran, Mushaf, Madinah, DigitalKhatt, tajweed"
    pdf.docinfo["/Creator"] = "al-quran-epub mushaf-pdf"
    pdf.docinfo["/Producer"] = "al-quran-epub mushaf-pdf (pikepdf/qpdf)"
    pdf.docinfo["/CreationDate"] = pdf_date
    pdf.docinfo["/ModDate"] = pdf_date

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    pdf.save(args.out, min_version="1.4", force_version="1.4",
             object_stream_mode=pikepdf.ObjectStreamMode.disable,
             compress_streams=True, recompress_flate=True, deterministic_id=True, linearize=False)

    stats.update({
        "pages": len(pages), "mono": bool(args.mono),
        "f1": {"name": f1_name, "cids": n_f1, "used": len(f1_slots), "ayah_digit_glyphs": len(aya_gids), "cff_bytes": len(f1_cff)},
        "f2": {"name": f2_name, "cids": header_font.glyph_count, "used": len(f2_slots), "cff_bytes": len(f2_cff)},
        "header_width_max_err_px": header_width_err,
        "capture": {"target": manifest.get("target"), "baseUrl": manifest.get("baseUrl"), "zoom": manifest.get("zoom")},
        "file_bytes": os.path.getsize(args.out),
    })
    print(json.dumps(stats, indent=1))
    if args.report:
        json.dump(stats, open(args.report, "w"), indent=1)


if __name__ == "__main__":
    main()
