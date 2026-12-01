#!/usr/bin/env python3
"""Finish a 604-page DigitalKhatt source PDF as an indexed reader edition."""
from __future__ import annotations

import argparse
import io
import json
import os
from pathlib import Path
import tempfile

import pikepdf
from pikepdf import Array, Dictionary, Name, OutlineItem, String
from reportlab.pdfbase.pdfmetrics import stringWidth

from edition_frontmatter import FRONT_PAGE_COUNT, READER_SIZE, render_frontmatter


ROOT = Path(__file__).resolve().parents[1]
WIDTH, HEIGHT = READER_SIZE
# Leave the entire original page visible, including the thin strips at its edges.
BODY_TOP = 4
BODY_BOTTOM = 18
FOOTER_INSET = 10
FOOTER_RULE_Y = 16.5
FOOTER_SIZE = 10


def add_link(pdf, page, rect, target, description):
    link = pdf.make_indirect(Dictionary(
        Type=Name.Annot, Subtype=Name.Link, Rect=Array(rect),
        Border=Array([0, 0, 0]), Dest=Array([target.obj, Name.Fit]),
        Contents=String(description),
    ))
    if "/Annots" not in page.obj:
        page.obj.Annots = Array()
    page.obj.Annots.append(link)


def footer_text(text, x):
    # /Folio uses WinAnsi; hex strings also cover apostrophes and range dashes.
    encoded = text.encode("cp1252").hex()
    return f"BT /Folio {FOOTER_SIZE} Tf 1 0 0 1 {x:.4f} 8 Tm <{encoded}> Tj ET"


def fit_body(pdf, meta, surah_index_pages, juz_index_page):
    source_box = tuple(pdf.pages[FRONT_PAGE_COUNT].mediabox)
    if source_box not in ((0, 0, 255, 357), (0, 0, 255, 411)):
        raise ValueError(f"Unsupported capture size: {source_box}")
    width, height = map(int, source_box[2:])
    scale = (HEIGHT - BODY_TOP - BODY_BOTTOM) / height
    left = (WIDTH - width * scale) / 2
    prefix = pdf.make_stream((
        f"q {scale:.9f} 0 0 {scale:.9f} {left:.8f} {BODY_BOTTOM} cm\n"
        f"0 0 {width} {height} re W n\n"
    ).encode("ascii"))
    footer_font = pdf.make_indirect(Dictionary(
        Type=Name.Font, Subtype=Name.Type1, BaseFont=Name.Helvetica,
        Encoding=Name.WinAnsiEncoding,
    ))
    for data in meta["pages"]:
        folio = data["page"]
        page = pdf.pages[FRONT_PAGE_COUNT + folio - 1]
        if tuple(page.mediabox) != source_box:
            raise ValueError(f"Mushaf page {folio} has an unexpected source size")

        first_surah = data["sura_at_top"]
        last_surah = max(s["number"] for s in meta["suras"] if s["first_ayah_page"] <= folio)
        if first_surah == last_surah:
            surah_label = f"Surah {first_surah} · {meta['suras'][first_surah - 1]['name_translit']}"
        else:
            surah_label = f"Surahs {first_surah}–{last_surah}"
        first_juz = data["juz_at_top"]
        last_juz = max(j["number"] for j in meta["juz"] if j["page"] <= folio)
        juz_label = f"Juz {first_juz}" if first_juz == last_juz else f"Juz {first_juz}–{last_juz}"

        right = WIDTH - FOOTER_INSET
        folio_x = (WIDTH - stringWidth(str(folio), "Helvetica", FOOTER_SIZE)) / 2
        juz_x = right - stringWidth(juz_label, "Helvetica", FOOTER_SIZE)
        footer = "\n".join([
            "Q", "q", "0.68 G 0.4 w",
            f"{FOOTER_INSET} {FOOTER_RULE_Y} m {right:.4f} {FOOTER_RULE_Y} l S", "0.18 g",
            footer_text(surah_label, FOOTER_INSET), footer_text(str(folio), folio_x),
            footer_text(juz_label, juz_x), "Q\n",
        ])
        # Keep each captured content stream and its shared glyph resources intact.
        original = page.obj.Contents
        streams = list(original) if isinstance(original, Array) else [original]
        page.obj.Resources.Font.Folio = footer_font
        page.obj.Contents = Array([prefix, *streams, pdf.make_stream(footer.encode("ascii"))])
        page.obj.MediaBox = Array([0, 0, WIDTH, HEIGHT])
        add_link(pdf, page, [FOOTER_INSET - 5, 1, WIDTH / 2 - 18, FOOTER_RULE_Y],
                 pdf.pages[surah_index_pages[first_surah]], "Open the surah index")
        add_link(pdf, page, [WIDTH / 2 + 18, 1, right + 5, FOOTER_RULE_Y],
                 pdf.pages[juz_index_page], "Open the juz index")


def assemble(pdf, meta, monochrome):
    if len(pdf.pages) != 604 or len(meta["pages"]) != 604:
        raise ValueError("Expected a 604-page DigitalKhatt source capture and its page metadata")
    front_bytes = io.BytesIO()
    links = render_frontmatter(front_bytes, meta, monochrome=monochrome)
    with pikepdf.open(front_bytes) as front:
        for index, page in enumerate(front.pages):
            pdf.pages.insert(index, page)

    surahs = {s["number"]: s for s in meta["suras"]}
    juz = {j["number"]: j for j in meta["juz"]}
    targets = {("surah", n): FRONT_PAGE_COUNT + s["first_ayah_page"] - 1 for n, s in surahs.items()}
    targets.update({("juz", n): FRONT_PAGE_COUNT + j["page"] - 1 for n, j in juz.items()})
    targets.update({("front", i): i for i in range(FRONT_PAGE_COUNT)})
    index_pages = {}
    for link in links:
        key = (link.target_kind, link.number)
        index_pages[key] = link.page_index
        add_link(pdf, pdf.pages[link.page_index], link.rect, pdf.pages[targets[key]],
                 f"Open {link.target_kind} {link.number}" if link.target_kind != "front" else "Open index")
    surah_index_pages = {n: index_pages["surah", n] for n in surahs}
    juz_index_page = index_pages["juz", 1]
    fit_body(pdf, meta, surah_index_pages, juz_index_page)

    with pdf.open_outline() as outline:
        outline.root.clear()
        outline.root.append(OutlineItem("Cover", 0, "Fit"))
        surah_group = OutlineItem("Surahs · السور", surah_index_pages[1], "Fit")
        juz_group = OutlineItem("Juz · الأجزاء", juz_index_page, "Fit")
        for n, s in surahs.items():
            label = f"{n}. {s['name_translit']} · {s['name_ar_short_plain']}"
            surah_group.children.append(OutlineItem(label, targets["surah", n], "Fit"))
        for n, j in juz.items():
            label = f"Juz {n} · {surahs[j['sura']]['name_translit']} {j['sura']}:{j['ayah']}"
            juz_group.children.append(OutlineItem(label, targets["juz", n], "Fit"))
        for group in (surah_group, juz_group):
            group.is_closed = True
            outline.root.append(group)

    pdf.Root.OpenAction = Array([pdf.pages[0].obj, Name.Fit])
    pdf.Root.PageLayout = Name.SinglePage
    pdf.Root.PageLabels = Dictionary(Nums=Array([
        0, Dictionary(P=String("Cover")), 1, Dictionary(S=Name.r),
        FRONT_PAGE_COUNT, Dictionary(S=Name.D, St=1),
    ]))
    edition = "Black ink" if monochrome else "Tajweed colour"
    title = "Digitalkhatt Mushaf"
    subject = f"{edition} edition. Madinah mushaf with indexes for 114 surahs and 30 juz."
    # Retain the source's authorship, rights, source URL and reproducible date.
    with pdf.open_metadata(set_pikepdf_as_editor=False) as xmp:
        xmp["dc:title"] = title
        xmp["dc:description"] = subject
    pdf.docinfo["/Title"] = title
    pdf.docinfo["/Subject"] = subject


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="604-page DigitalKhatt capture PDF")
    parser.add_argument("output", type=Path)
    parser.add_argument("--meta", type=Path, default=ROOT / "data/mushaf-meta.json")
    parser.add_argument("--mono", action="store_true", help="use the black ink cover for the black-text source")
    args = parser.parse_args()
    meta = json.loads(args.meta.read_text(encoding="utf-8"))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=args.output.parent, suffix=".pdf", delete=False) as tmp:
        temporary = Path(tmp.name)
    try:
        with pikepdf.open(args.source) as pdf:
            assemble(pdf, meta, args.mono)
            pdf.save(temporary, force_version="1.4", deterministic_id=True,
                     object_stream_mode=pikepdf.ObjectStreamMode.disable)
        os.replace(temporary, args.output)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"{args.output} ({FRONT_PAGE_COUNT + 604} pages)")


if __name__ == "__main__":
    main()
