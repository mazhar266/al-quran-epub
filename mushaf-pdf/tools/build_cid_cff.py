#!/usr/bin/env python3
"""
build_cid_cff.py - turn glyph outlines (SVG path strings as produced by HarfBuzz
draw callbacks) into a bare CID-keyed CFF font program that can be embedded in a
PDF as  /FontFile3 << /Subtype /CIDFontType0C >>  under a Type0 font with
/Encoding /Identity-H.

Public API
----------
build_cid_cff(glyphs, ps_name, **options) -> bytes
build_cid_cff_ex(glyphs, ps_name, **options) -> (bytes, info_dict)
verify_cff(cff_bytes, glyphs) -> dict        (independent exactness proof, uses fontTools)
parse_svg_path(d) -> contours in 16.16 fixed integer units

Glyph numbering
---------------
glyphs[k]  ->  CID k+1  (= GID k+1).   CID 0 / GID 0 is an automatically added
empty .notdef (width 0).  The charset is the identity (CID == GID), so engines
that confuse CIDs and GIDs still pick the right glyph.  In the PDF content
stream the 2-byte code for glyphs[k] is therefore  '%04X' % (k + 1).

Exactness
---------
* Every coordinate is converted to 16.16 fixed (integer multiples of 1/65536
  font unit).  HarfBuzz hands out float32 values that are *always* exact
  multiples of 1/65536 for CFF/CFF2/TrueType sources with |v| < 32768, so the
  conversion is exact (info['max_quant_err_units'] == 0 proves it per build).
* The charstrings store relative deltas of those absolute values using Type 2
  16.16 operands (opcode 255) or integers when the delta is integral; every
  delta is itself an exact multiple of 1/65536, so a conforming interpreter
  (16.16 or double accumulation) reproduces the absolute coordinates bit for
  bit.  verify_cff() re-interprets the charstrings with fontTools and compares
  point for point with integer arithmetic.
* Quadratic segments are degree-elevated (c1 = p0 + 2/3 (q - p0),
  c2 = p + 2/3 (q - p)): mathematically the identical curve; the thirds are
  rounded to the 1/65536 grid (error <= 2^-17 unit = 7.6e-9 em).
* No hints, no hintmask, no subroutines, no flex, no seac.  Contours are
  implicitly closed by the next moveto / endchar (Type 2 semantics), which is
  identical to SVG's implicit close for filling.  A trailing line segment that
  returns exactly to the contour start is dropped (it is the implicit close).

Only fontTools-free code is used to *build* the font (struct + stdlib);
fontTools is needed only for the optional `optimize=True` operator
specialisation and for verify_cff().
"""
from __future__ import annotations

import re
import struct
from collections import Counter

__all__ = ["build_cid_cff", "build_cid_cff_ex", "verify_cff", "parse_svg_path",
           "glyph_bbox_units"]

FIX = 65536  # 16.16

_TOKEN = re.compile(r"([MLCQZmlcqzHhVvSsTtAa])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)")


class _Quant:
    """tracks worst-case quantisation error of input coordinates (font units)"""
    __slots__ = ("max_err", "count", "quantum")

    def __init__(self, quantum=1):
        self.max_err = 0.0
        self.count = 0
        self.quantum = quantum   # in 1/65536 units; 1 == exact 16.16

    def fix(self, v: float) -> int:
        f = v * FIX                       # exact in binary64 for |v| < 2**36
        q = self.quantum
        r = int(round(f / q)) * q if q != 1 else int(round(f))
        if r != f:
            self.count += 1
            e = abs(r - f) / FIX
            if e > self.max_err:
                self.max_err = e
        return r


def parse_svg_path(d: str, _quant: _Quant | None = None):
    """Parse an absolute M/L/C/Q/Z SVG path.

    Returns a list of contours.  A contour is (start, segments) where start is
    (x, y) and each segment is ('L', x, y) or ('C', x1, y1, x2, y2, x, y); all
    numbers are ints in 1/65536 font units.  Quadratics are elevated to cubics.
    A missing final 'Z' is accepted (SVG fills open sub-paths as if closed).
    """
    q = _quant or _Quant()
    fix = q.fix
    contours = []
    cur = None          # current contour segments
    start = None
    pos = None
    cmd = None
    nums: list[float] = []

    def need(n):
        return len(nums) >= n

    def flush():
        nonlocal cur, start, pos, cmd, nums
        while True:
            if cmd == "M":
                if not need(2):
                    break
                x, y = fix(nums[0]), fix(nums[1])
                del nums[:2]
                if cur is not None:
                    contours.append((start, cur))
                start = pos = (x, y)
                cur = []
                cmd = "L"          # implicit lineto for further pairs
            elif cmd == "L":
                if not need(2):
                    break
                if cur is None:
                    raise ValueError("path data does not start with M")
                x, y = fix(nums[0]), fix(nums[1])
                del nums[:2]
                cur.append(("L", x, y))
                pos = (x, y)
            elif cmd == "C":
                if not need(6):
                    break
                if cur is None:
                    raise ValueError("path data does not start with M")
                v = [fix(n) for n in nums[:6]]
                del nums[:6]
                cur.append(("C", *v))
                pos = (v[4], v[5])
            elif cmd == "Q":
                if not need(4):
                    break
                if cur is None:
                    raise ValueError("path data does not start with M")
                # degree elevation in exact rational arithmetic, then snap to grid
                qx, qy, x, y = nums[:4]
                del nums[:4]
                x0, y0 = pos
                xf, yf = fix(x), fix(y)
                qxf, qyf = qx * FIX, qy * FIX   # exact doubles
                c1x = _round_div(x0 + 2 * qxf, 3)
                c1y = _round_div(y0 + 2 * qyf, 3)
                c2x = _round_div(xf + 2 * qxf, 3)
                c2y = _round_div(yf + 2 * qyf, 3)
                cur.append(("C", c1x, c1y, c2x, c2y, xf, yf))
                pos = (xf, yf)
            else:
                break
        if nums and cmd in (None, "Z"):
            raise ValueError("unexpected numbers in path data")

    for m in _TOKEN.finditer(d):
        c, n = m.group(1), m.group(2)
        if c:
            flush()
            if nums:
                raise ValueError(f"wrong number of operands before {c!r}")
            if c not in "MLCQZz":
                raise ValueError(f"unsupported SVG path command {c!r} "
                                 "(only absolute M L C Q Z are accepted)")
            if c in "Zz":
                if cur is not None:
                    contours.append((start, cur))
                    cur = None
                    pos = start
                cmd = "Z"
            else:
                if c != "M" and cur is None:
                    if start is None:
                        raise ValueError("path data does not start with M")
                    # SVG: after Z the next sub-path starts at the old start point
                    cur = []
                    pos = start
                cmd = c
        else:
            nums.append(float(n))
    flush()
    if nums:
        raise ValueError("trailing numbers in path data")
    if cur is not None:
        contours.append((start, cur))

    # normalise: drop explicit closing line (it is the implicit close)
    out = []
    for st, segs in contours:
        if segs and segs[-1][0] == "L" and (segs[-1][1], segs[-1][2]) == st:
            segs = segs[:-1]
        out.append((st, segs))
    return out


def _round_div(a: float, b: int) -> int:
    """round(a / b) for an exact-integer-valued float a, ties to even, exact."""
    ai = int(a)
    if ai != a:                      # input was off-grid: plain float rounding
        return int(round(a / b))
    qn, r = divmod(ai, b)
    if 2 * r > b or (2 * r == b and qn & 1):
        qn += 1
    return qn


# --------------------------------------------------------------------------
# Type 2 charstring encoding
# --------------------------------------------------------------------------
def _t2num(v: int) -> bytes:
    """encode a 16.16 value (int, 1/65536 units) as a Type 2 operand"""
    if v & 0xFFFF == 0:
        n = v >> 16
        if -107 <= n <= 107:
            return bytes((n + 139,))
        if 108 <= n <= 1131:
            n -= 108
            return bytes(((n >> 8) + 247, n & 0xFF))
        if -1131 <= n <= -108:
            n = -n - 108
            return bytes(((n >> 8) + 251, n & 0xFF))
        if -32768 <= n <= 32767:
            return b"\x1c" + struct.pack(">h", n)
        raise ValueError("delta out of Type 2 range")
    if not -0x80000000 <= v <= 0x7FFFFFFF:
        raise ValueError("delta out of 16.16 range")
    return b"\xff" + struct.pack(">i", v)


_OP = {"rmoveto": b"\x15", "hmoveto": b"\x16", "vmoveto": b"\x04",
       "rlineto": b"\x05", "hlineto": b"\x06", "vlineto": b"\x07",
       "rrcurveto": b"\x08", "hhcurveto": b"\x1b", "vvcurveto": b"\x1a",
       "hvcurveto": b"\x1f", "vhcurveto": b"\x1e", "rcurveline": b"\x18",
       "rlinecurve": b"\x19", "endchar": b"\x0e"}

_MAXSTACK = 48


def _commands(contours):
    """absolute contours -> list of (op, [deltas]) with one segment per command"""
    cmds = []
    x = y = 0
    for (sx, sy), segs in contours:
        cmds.append(("rmoveto", [sx - x, sy - y]))
        x, y = sx, sy
        for s in segs:
            if s[0] == "L":
                cmds.append(("rlineto", [s[1] - x, s[2] - y]))
                x, y = s[1], s[2]
            else:
                _, x1, y1, x2, y2, x3, y3 = s
                cmds.append(("rrcurveto", [x1 - x, y1 - y, x2 - x1, y2 - y1,
                                           x3 - x2, y3 - y2]))
                x, y = x3, y3
    return cmds


def _encode_plain(cmds, width_arg):
    """straightforward encoding: h/v/rmoveto, grouped rlineto / rrcurveto"""
    out = bytearray()
    pend_op = None
    pend: list[int] = []
    first = True

    def flush():
        nonlocal pend_op, pend
        if pend_op:
            for v in pend:
                out.extend(_t2num(v))
            out.extend(_OP[pend_op])
        pend_op, pend = None, []

    for op, args in cmds:
        if op == "rmoveto":
            flush()
            if first and width_arg is not None:
                out.extend(_t2num(width_arg))
            first = False
            dx, dy = args
            if dy == 0:
                out.extend(_t2num(dx) + _OP["hmoveto"])
            elif dx == 0:
                out.extend(_t2num(dy) + _OP["vmoveto"])
            else:
                out.extend(_t2num(dx) + _t2num(dy) + _OP["rmoveto"])
        else:
            if pend_op != op or len(pend) + len(args) > _MAXSTACK:
                flush()
                pend_op = op
            pend.extend(args)
    flush()
    if first and width_arg is not None:
        out.extend(_t2num(width_arg))
    out.extend(_OP["endchar"])
    return bytes(out)


def _encode_specialized(cmds, width_arg):
    """use fontTools' (lossless) Type 2 operator specialiser"""
    from fontTools.cffLib.specializer import specializeCommands
    fl = [(op, [a / FIX for a in args]) for op, args in cmds]   # exact floats
    # every delta is an exact multiple of 2^-16 below 2^15, so the sums the
    # specialiser forms when merging collinear h/v lines stay exact
    sp = specializeCommands(fl, generalizeFirst=False, maxstack=_MAXSTACK)
    out = bytearray()
    first = True
    for op, args in sp:
        if first and width_arg is not None:
            out.extend(_t2num(width_arg))
        first = False
        if len(args) > _MAXSTACK:
            raise AssertionError("stack overflow in specialised charstring")
        for a in args:
            f = a * FIX
            if f != int(f):
                raise AssertionError("specialiser produced off-grid operand")
            out.extend(_t2num(int(f)))
        out.extend(_OP[op])
    if first and width_arg is not None:
        out.extend(_t2num(width_arg))
    out.extend(_OP["endchar"])
    return bytes(out)


# --------------------------------------------------------------------------
# CFF container
# --------------------------------------------------------------------------
def _dict_int(v: int) -> bytes:
    if -107 <= v <= 107:
        return bytes((v + 139,))
    if 108 <= v <= 1131:
        v -= 108
        return bytes(((v >> 8) + 247, v & 0xFF))
    if -1131 <= v <= -108:
        v = -v - 108
        return bytes(((v >> 8) + 251, v & 0xFF))
    if -32768 <= v <= 32767:
        return b"\x1c" + struct.pack(">h", v)
    return b"\x1d" + struct.pack(">i", v)


def _dict_off(v: int) -> bytes:
    """fixed-size (5 byte) integer so that dict sizes do not depend on offsets"""
    return b"\x1d" + struct.pack(">i", v)


def _dict_num(v) -> bytes:
    if float(v) == int(v):
        return _dict_int(int(v))
    s = repr(float(v))
    if "e" in s or "E" in s:
        s = f"{float(v):.8f}".rstrip("0")
    nib = []
    for ch in s:
        if ch == ".":
            nib.append(0xA)
        elif ch == "-":
            nib.append(0xE)
        else:
            nib.append(int(ch))
    nib.append(0xF)
    if len(nib) & 1:
        nib.append(0xF)
    return b"\x1e" + bytes((nib[i] << 4) | nib[i + 1] for i in range(0, len(nib), 2))


def _index(items) -> bytes:
    items = list(items)
    if not items:
        return b"\x00\x00"
    total = sum(len(i) for i in items) + 1
    off_size = 1 if total <= 0xFF else 2 if total <= 0xFFFF else 3 if total <= 0xFFFFFF else 4
    out = bytearray(struct.pack(">HB", len(items), off_size))
    off = 1
    offs = [off]
    for it in items:
        off += len(it)
        offs.append(off)
    for o in offs:
        out.extend(o.to_bytes(off_size, "big"))
    for it in items:
        out.extend(it)
    return bytes(out)


_PSNAME_BAD = re.compile(rb"[^\x21-\x7e]|[\[\](){}<>/%]")


def glyph_bbox_units(contours):
    """control-polygon bounding box (16.16 ints) or None for empty outlines"""
    xs, ys = [], []
    for (sx, sy), segs in contours:
        xs.append(sx)
        ys.append(sy)
        for s in segs:
            xs.extend(s[1::2])
            ys.extend(s[2::2])
    if not xs:
        return None
    return min(xs), min(ys), max(xs), max(ys)


def build_cid_cff_ex(glyphs, ps_name, *, optimize=False, strict=True,
                     quantize_bits=16, notdef_width=0, font_bbox=None):
    """Build the font.  Returns (cff_bytes, info).

    glyphs        list of {"d": svg-path, "advance": number}; glyphs[k] -> CID k+1
    ps_name       PostScript font name (use the same string for /BaseFont and
                  /FontName in the PDF, e.g. "ABCDEF+DigitalKhattMadina")
    optimize      True: run fontTools' Type 2 specialiser (h/v curve + line
                  operators).  Geometry-identical but it drops zero-length
                  segments; measured gain on madina.otf is only 2.9 % raw /
                  0.3 % after Flate, so the default is the plain encoding.
    strict        True: raise ValueError if any coordinate is not exactly
                  representable in 16.16 (guards the "exact outlines" promise).
    quantize_bits number of fractional bits kept (16 = exact).  Anything lower
                  is LOSSY (max error 2^-(bits+1) unit) and requires strict=False.
    font_bbox     optional [llx, lly, urx, ury] override for the Top DICT
                  FontBBox (default: outward-rounded control-point bounds of
                  all glyphs, which always encloses every outline).
    info keys     num_cids, font_bbox (ints, outward rounded), widths (list
                  indexed by CID), default_width, cff_size, charstring_bytes,
                  max_quant_err_units, quantised_numbers, max_stack,
                  max_charstring_len, glyph_bboxes (per CID, font units, floats)
    """
    name_b = ps_name.encode("ascii")
    if not name_b or len(name_b) > 127 or _PSNAME_BAD.search(name_b):
        raise ValueError("ps_name must be 1..127 printable ASCII chars without "
                         "whitespace or any of [](){}<>/%")
    if not 0 <= quantize_bits <= 16:
        raise ValueError("quantize_bits must be 0..16")
    if len(glyphs) + 1 > 65535:
        raise ValueError("a CFF font can hold at most 65535 glyphs")

    quant = _Quant(1 << (16 - quantize_bits))
    parsed = []
    widths_fix = [quant.fix(float(notdef_width))]
    for g in glyphs:
        parsed.append(parse_svg_path(g.get("d") or "", quant))
        widths_fix.append(quant.fix(float(g.get("advance", 0))))
    if strict and quant.count:
        raise ValueError(f"{quant.count} numbers are not exactly representable "
                         f"at {quantize_bits} fractional bits (max error "
                         f"{quant.max_err:g} unit); pass strict=False to round")

    n = len(parsed) + 1

    # widths: defaultWidthX = most frequent, nominalWidthX = median of the rest
    default_w = Counter(widths_fix).most_common(1)[0][0]
    rest = sorted(w for w in widths_fix if w != default_w)
    nominal_w = rest[len(rest) // 2] if rest else 0
    if nominal_w & 0xFFFF:                     # keep the DICT operand integral
        nominal_w = (nominal_w >> 16) << 16

    enc = _encode_specialized if optimize else _encode_plain
    charstrings = []
    bboxes = [None]
    fb = None
    max_cs = 0
    for cid in range(n):
        contours = parsed[cid - 1] if cid else []
        w = widths_fix[cid]
        warg = None if w == default_w else w - nominal_w
        cs = enc(_commands(contours), warg)
        if len(cs) > 65535:
            raise ValueError(f"charstring of CID {cid} exceeds 65535 bytes")
        max_cs = max(max_cs, len(cs))
        charstrings.append(cs)
        if cid:
            bb = glyph_bbox_units(contours)
            bboxes.append(None if bb is None else tuple(v / FIX for v in bb))
            if bb:
                fb = bb if fb is None else (min(fb[0], bb[0]), min(fb[1], bb[1]),
                                            max(fb[2], bb[2]), max(fb[3], bb[3]))
    if fb is None:
        fb = (0, 0, 0, 0)
    if font_bbox is not None:
        font_bbox = [int(v) for v in font_bbox]
        if len(font_bbox) != 4:
            raise ValueError("font_bbox must have 4 numbers")
    else:
        font_bbox = [fb[0] // FIX, fb[1] // FIX, -((-fb[2]) // FIX), -((-fb[3]) // FIX)]

    # ---- assemble -------------------------------------------------------
    header = bytes((1, 0, 4, 4))
    name_index = _index([name_b])
    strings = [b"Adobe", b"Identity", name_b]          # SIDs 391, 392, 393
    string_index = _index(strings)
    gsubr_index = _index([])
    if n > 1:
        charset = b"\x02" + struct.pack(">HH", 1, n - 2)       # CIDs 1..n-1 = GIDs
    else:
        charset = b"\x00"
    fdselect = b"\x03" + struct.pack(">HHBH", 1, 0, 0, n)
    cs_index = _index(charstrings)
    private = (_dict_num(default_w / FIX) + b"\x14" +          # defaultWidthX
               _dict_num(nominal_w / FIX) + b"\x15")           # nominalWidthX

    def top_dict(off_charset, off_fdselect, off_cs, off_fdarray):
        return (_dict_int(391) + _dict_int(392) + _dict_int(0) + b"\x0c\x1e" +   # ROS (first!)
                b"".join(_dict_int(v) for v in font_bbox) + b"\x05" +            # FontBBox
                _dict_int(n) + b"\x0c\x22" +                                     # CIDCount
                _dict_off(off_charset) + b"\x0f" +                               # charset
                _dict_off(off_fdselect) + b"\x0c\x25" +                          # FDSelect
                _dict_off(off_cs) + b"\x11" +                                    # CharStrings
                _dict_off(off_fdarray) + b"\x0c\x24")                            # FDArray

    def font_dict(off_private):
        return (_dict_int(393) + b"\x0c\x26" +                                   # FontName
                _dict_int(len(private)) + _dict_off(off_private) + b"\x12")      # Private

    top_len = len(_index([top_dict(0, 0, 0, 0)]))
    fd_len = len(_index([font_dict(0)]))
    off = len(header) + len(name_index) + top_len + len(string_index) + len(gsubr_index)
    off_charset = off
    off += len(charset)
    off_fdselect = off
    off += len(fdselect)
    off_cs = off
    off += len(cs_index)
    off_fdarray = off
    off += fd_len
    off_private = off
    cff = b"".join((header, name_index,
                    _index([top_dict(off_charset, off_fdselect, off_cs, off_fdarray)]),
                    string_index, gsubr_index, charset, fdselect, cs_index,
                    _index([font_dict(off_private)]), private))
    assert len(cff) == off_private + len(private)

    info = {
        "num_cids": n,
        "font_bbox": font_bbox,
        "widths": [w / FIX for w in widths_fix],
        "default_width": default_w / FIX,
        "cff_size": len(cff),
        "charstring_bytes": sum(len(c) for c in charstrings),
        "max_charstring_len": max_cs,
        "max_quant_err_units": quant.max_err,
        "quantised_numbers": quant.count,
        "glyph_bboxes": bboxes,
    }
    return cff, info


def build_cid_cff(glyphs, ps_name, **options) -> bytes:
    """Return a bare CID-keyed CFF (ROS Adobe-Identity-0, CID k+1 = glyphs[k],
    CID 0 = empty .notdef) for /FontFile3 /Subtype /CIDFontType0C.
    See build_cid_cff_ex() for the options and the module docstring for the
    exactness guarantees."""
    return build_cid_cff_ex(glyphs, ps_name, **options)[0]


# --------------------------------------------------------------------------
# independent verification (fontTools T2 interpreter)
# --------------------------------------------------------------------------
def decode_cff(cff_bytes):
    """Re-interpret a CFF with fontTools.  Returns (contours_per_gid,
    widths_per_gid, topDict); contours are in the parse_svg_path() form."""
    from io import BytesIO
    from fontTools.cffLib import CFFFontSet
    from fontTools.pens.basePen import AbstractPen

    class Rec(AbstractPen):
        def __init__(self):
            self.contours = []
            self.cur = None

        @staticmethod
        def _f(pt):
            x, y = pt[0] * FIX, pt[1] * FIX
            if x != int(x) or y != int(y):
                raise AssertionError("interpreter produced off-grid coordinate")
            return int(x), int(y)

        def moveTo(self, pt):
            self.cur = (self._f(pt), [])
            self.contours.append(self.cur)

        def lineTo(self, pt):
            self.cur[1].append(("L", *self._f(pt)))

        def curveTo(self, *pts):
            assert len(pts) == 3
            a, b, c = (self._f(p) for p in pts)
            self.cur[1].append(("C", *a, *b, *c))

        def qCurveTo(self, *pts):
            raise AssertionError("unexpected quadratic")

        def closePath(self):
            pass

        def endPath(self):
            pass

    cff = CFFFontSet()
    cff.decompile(BytesIO(cff_bytes), None)
    top = cff[cff.fontNames[0]]
    cs = top.CharStrings
    order = top.charset
    contours, widths = [], []
    for name in order:
        c = cs[name]
        pen = Rec()
        c.draw(pen)
        norm = []
        for st, segs in pen.contours:
            if segs and segs[-1][0] == "L" and (segs[-1][1], segs[-1][2]) == st:
                segs = segs[:-1]
            norm.append((st, segs))
        contours.append(norm)
        widths.append(c.width)
    return contours, widths, top


def _strip_degenerate(contours):
    """remove zero-length segments (they enclose no area)"""
    out = []
    for st, segs in contours:
        pos = st
        keep = []
        for s in segs:
            if all(s[i] == pos[0] and s[i + 1] == pos[1] for i in range(1, len(s), 2)):
                continue
            keep.append(s)
            pos = (s[-2], s[-1])
        out.append((st, keep))
    return out


def verify_cff(cff_bytes, glyphs, *, quantize_bits=16, ignore_degenerate=False):
    """Prove that the CFF's outlines equal the input paths exactly.

    Re-interprets every charstring with fontTools' Type 2 interpreter and
    compares all points / segment types / widths with the parsed input using
    integer (1/65536 unit) equality.  Raises AssertionError on any mismatch;
    returns a small stats dict otherwise.

    ignore_degenerate=True is needed for fonts built with optimize=True: the
    fontTools specialiser drops zero-length segments (all deltas == 0)."""
    contours, widths, top = decode_cff(cff_bytes)
    assert len(contours) == len(glyphs) + 1, "glyph count mismatch"
    assert hasattr(top, "ROS") and tuple(top.ROS) == ("Adobe", "Identity", 0)
    assert top.charset == [".notdef"] + ["cid%05d" % i for i in range(1, len(contours))], \
        "charset is not the identity"
    assert contours[0] == [], ".notdef is not empty"
    quant = _Quant(1 << (16 - quantize_bits))
    npts = nseg = 0
    for k, g in enumerate(glyphs):
        want = parse_svg_path(g.get("d") or "", quant)
        got = contours[k + 1]
        if ignore_degenerate:
            want, got = _strip_degenerate(want), _strip_degenerate(got)
        if want != got:
            raise AssertionError(f"outline mismatch for glyphs[{k}] (CID {k + 1})")
        ww = quant.fix(float(g.get("advance", 0)))
        if int(round(widths[k + 1] * FIX)) != ww:
            raise AssertionError(f"width mismatch for glyphs[{k}]: {widths[k + 1]} != {ww / FIX}")
        for st, segs in want:
            nseg += len(segs)
            npts += 1 + sum((len(s) - 1) // 2 for s in segs)
    return {"glyphs": len(glyphs), "contours": sum(len(c) for c in contours),
            "segments": nseg, "points": npts, "exact": True}


if __name__ == "__main__":
    import json
    import sys
    import zlib
    if len(sys.argv) < 3:
        sys.exit("usage: build_cid_cff.py outlines.json out.cff [PSName] [--optimize]\n"
                 "  outlines.json = {\"glyphs\":[{\"d\":..., \"advance\":...}, ...]} or a bare list")
    data = json.load(open(sys.argv[1]))
    gl = data["glyphs"] if isinstance(data, dict) else data
    args = [a for a in sys.argv[3:] if not a.startswith("--")]
    cff, info = build_cid_cff_ex(gl, args[0] if args else "AAAAAA+Glyphs",
                                 optimize="--optimize" in sys.argv)
    open(sys.argv[2], "wb").write(cff)
    print("cids", info["num_cids"], "bytes", len(cff), "flate", len(zlib.compress(cff, 9)),
          "bbox", info["font_bbox"])
    print(verify_cff(cff, gl, ignore_degenerate="--optimize" in sys.argv))
