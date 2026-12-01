"""Verify a finished reader edition against its 604-page DigitalKhatt source.

Usage: python tools/verify_edition.py original.pdf finished.pdf
"""

import argparse
from collections import Counter
import io
import json
import math
from pathlib import Path
import re
import unicodedata

import pikepdf
import pypdfium2 as pdfium
from reportlab.lib.pagesizes import A5

from build_edition import BODY_BOTTOM, BODY_TOP


ROOT = Path(__file__).resolve().parents[1]
FRONT_LABELS = ["Cover", "i", "ii", "iii", "iv"]
FRONT = len(FRONT_LABELS)


class VerificationError(ValueError):
    pass


def check(condition, message):
    if not condition:
        raise VerificationError(message)


def normalized(value):
    text = unicodedata.normalize("NFKC", value).replace("’", "'")
    return " ".join(text.lower().split())


def visible_text(textpage, rect=None):
    return normalized(textpage.get_text_bounded(*(rect or ())))


def same_resource(original, edition, path, checked):
    """Compare dereferenced resources, including decoded font and artwork bytes."""
    pair = None
    if isinstance(original, pikepdf.Object) and original.is_indirect:
        if isinstance(edition, pikepdf.Object) and edition.is_indirect:
            pair = (original.objgen, edition.objgen)
            if pair in checked:
                return
    if isinstance(original, (pikepdf.Stream, pikepdf.Dictionary)):
        stream = isinstance(original, pikepdf.Stream)
        kind = pikepdf.Stream if stream else pikepdf.Dictionary
        check(isinstance(edition, kind), f"{path}: resource type changed")
        omit = {"/Filter", "/Length", "/DecodeParms"} if stream else set()
        keys = set(original.keys()) - omit
        check(keys == set(edition.keys()) - omit, f"{path}: resource keys changed")
        if stream:
            check(original.read_bytes() == edition.read_bytes(), f"{path}: stream changed")
        for key in keys:
            same_resource(original[key], edition[key], f"{path}{key}", checked)
    elif isinstance(original, pikepdf.Array):
        check(isinstance(edition, pikepdf.Array) and len(original) == len(edition),
              f"{path}: array changed")
        for i, (a, b) in enumerate(zip(original, edition)):
            same_resource(a, b, f"{path}[{i}]", checked)
    else:
        check(original == edition, f"{path}: resource value changed")
    if pair:
        checked.add(pair)


def check_body(source, page, number, checked):
    """Verify every source painting command and all resources used to render it."""
    label = f"Mushaf page {number}"
    supported_box = list(source.mediabox)
    height = int(supported_box[3])
    check(supported_box in ([0, 0, 255, 357], [0, 0, 255, 411]) and list(source.cropbox) == supported_box,
          f"{label}: unexpected source geometry")
    old = source.Contents.read_bytes()
    parts = page.Contents if isinstance(page.Contents, pikepdf.Array) else [page.Contents]
    contents = b"\n".join(part.read_bytes() for part in parts)
    prefix, match, suffix = contents.partition(old)
    check(match and suffix.lstrip().startswith(b"Q"), f"{label}: original artwork changed or missing")
    words = prefix.split()
    check(words[:1] == [b"q"] and words[7:] == f"cm 0 0 255 {height} re W n".encode().split(),
          f"{label}: unexpected artwork placement")
    a, b, c, d, x, y = map(float, words[1:7])
    check(a > 0 and b == c == 0 and a == d, f"{label}: page distorted or rotated")
    w, h = A5
    check(x >= 0 and y >= 0 and x + a * 255 <= w + 0.02 and y + d * height <= h + 0.02,
          f"{label}: source page clipped")
    check(math.isclose(x, (w - a * 255) / 2, abs_tol=0.02), f"{label}: off-centre artwork")
    check(math.isclose(y, BODY_BOTTOM, abs_tol=0.02) and
          math.isclose(h - y - d * height, BODY_TOP, abs_tol=0.02),
          f"{label}: unexpected vertical margins")
    for group in ("/Font", "/XObject"):
        for key, resource in source.Resources[group].items():
            same_resource(resource, page.Resources[group][key], f"{label}{group}{key}", checked)
    return y


def destination(node, by_page):
    dest = node.get("/Dest")
    if dest is None:
        action = node.get("/A")
        check(action is not None and str(action.get("/S")) == "/GoTo", "Non-local PDF action")
        dest = action["/D"]
    check(isinstance(dest, pikepdf.Array) and len(dest) == 2 and str(dest[1]) == "/Fit",
          f"Expected an internal fit-page destination, got {dest}")
    check(dest[0].objgen in by_page, "Destination references a page outside the book")
    return by_page[dest[0].objgen]


def links(page, by_page):
    found = []
    for annot in page.obj.get("/Annots", []):
        check(str(annot.Subtype) == "/Link", "Unexpected annotation type")
        rect = tuple(map(float, annot.Rect))
        x0, y0, x1, y1 = rect
        check(0 <= x0 < x1 <= A5[0] + 0.02 and 0 <= y0 < y1 <= A5[1] + 0.02,
              f"Unusable link rectangle {rect}")
        found.append((rect, destination(annot, by_page)))
    return found


def check_outlines(pdf, by_page, meta):
    entries = {"suras": [], "juz": []}

    def walk(item):
        while item is not None:
            title = normalized(str(item.Title))
            target = destination(item, by_page)
            if target >= FRONT:
                juz = re.match(r"^juz\s+(\d+)\b", title)
                surah = re.match(r"^(?:surah\s+)?(\d+)\b", title)
                check(juz or surah, f"Unrecognised body bookmark: {title}")
                group = "juz" if juz else "suras"
                number = int((juz or surah).group(1))
                entries[group].append(number)
                check(1 <= number <= len(meta[group]), f"Unknown bookmark: {title}")
                ref = meta[group][number - 1]
                if group == "suras":
                    check(normalized(ref["name_translit"]) in title, f"Wrong surah name: {title}")
                wanted = ref["first_ayah_page"] if group == "suras" else ref["page"]
                check(target == FRONT + wanted - 1, f"Wrong bookmark target: {title}")
            walk(item.get("/First"))
            item = item.get("/Next")

    walk(pdf.Root.Outlines.First)
    for group, count in (("suras", 114), ("juz", 30)):
        check(entries[group] == list(range(1, count + 1)), f"Missing or misordered {group} bookmarks")


def check_index(index, annotations, rendered, meta, seen):
    group = "juz" if index == 4 else "suras"
    tabs = {1: "surahs 1–38", 2: "surahs 39–76", 3: "surahs 77–114", 4: "juz 1–30"}
    del tabs[index]
    check(sorted(target for _, target in annotations if target < FRONT) == sorted(tabs),
          f"Index {FRONT_LABELS[index]}: missing or duplicate section tab")
    for rect, target in annotations:
        row = visible_text(rendered, rect)
        if target < FRONT:
            check(row == tabs[target], f"Index tab {row!r} points to the wrong section")
            continue
        numbers = [int(n) for n in re.findall(r"\d+", row)]
        check(numbers, f"Empty index row in {FRONT_LABELS[index]}: {row!r}")
        number = numbers[0]
        check(1 <= number <= len(meta[group]), f"Unrecognised entry: {row!r}")
        ref = meta[group][number - 1]
        if group == "juz":
            name = meta["suras"][ref["sura"] - 1]["name_translit"]
            expected_page = ref["page"]
            check(f"juz {number}" in row or f"juz {number:02}" in row, f"Juz label missing: {row!r}")
            check(Counter(numbers) == Counter([number, expected_page, ref["ayah"]]),
                  f"Incorrect juz reference or printed folio: {row!r}")
        else:
            name = ref["name_translit"]
            expected_page = ref["first_ayah_page"]
            check(numbers == [number, expected_page], f"Incorrect printed surah folio: {row!r}")
            check(index == 1 + (number - 1) // 38, f"Entry on wrong index page: {row!r}")
        check(normalized(name) in row, f"Wrong surah name in entry {number}: {row!r}")
        check(target == FRONT + expected_page - 1, f"Link on {row!r} goes to mushaf page {target - FRONT + 1}")
        seen[group].append(number)


def check_footer(number, bottom, annotations, text, meta):
    surahs = [s for s in meta["suras"] if s["first_ayah_page"] <= number <= s["last_ayah_page"]]
    parts = meta["juz"]
    juz = []
    for j, following in zip(parts, parts[1:] + [None]):
        end = 604 if following is None else following["page"] - int(following["starts_at_top_of_page"])
        if j["page"] <= number <= end:
            juz.append(j["number"])
    first, last = surahs[0], surahs[-1]
    expected_surah = (f"Surah {first['number']} · {first['name_translit']}" if first == last else
                      f"Surahs {first['number']}–{last['number']}")
    expected_juz = f"Juz {juz[0]}" if len(juz) == 1 else f"Juz {juz[0]}–{juz[-1]}"
    expected = {1 + (first["number"] - 1) // 38: expected_surah, 4: expected_juz}
    check(sorted(target for _, target in annotations) == sorted(expected),
          f"Mushaf page {number}: missing return link to the correct index")
    for rect, target in annotations:
        check(rect[3] <= bottom and visible_text(text, rect) == normalized(expected[target]),
              f"Mushaf page {number}: incorrect footer label for {expected[target]}")
    footer_top = max(rect[3] for rect, _ in annotations)
    center = (A5[0] * 0.45, 0, A5[0] * 0.55, footer_top)
    check(visible_text(text, center) == str(number), f"Mushaf page {number}: wrong printed folio")


def latin_text_view(edition):
    # PDFium also applies the book's RTL binding preference to text extraction:
    # an on-screen "Al-Fatihah" is returned as "Fatihah-Al". Give its text
    # extractor a memory copy with LTR reading order for the added Latin labels.
    buffer = io.BytesIO()
    with pikepdf.open(edition) as probe:
        probe.Root.ViewerPreferences.Direction = pikepdf.Name.L2R
        # The capture's glyphs use custom CIDs. PDFium can infer Latin text
        # from them and give it bounds that extend below the artwork clip.
        # Keep the placement prefix and footer for the text check. check_body
        # verifies the untouched capture and placement on the saved edition.
        for page in list(probe.pages)[FRONT:]:
            parts = page.obj.Contents
            if isinstance(parts, pikepdf.Array) and len(parts) >= 3:
                page.obj.Contents = pikepdf.Array([parts[0], parts[-1]])
        probe.save(buffer)
    return pdfium.PdfDocument(buffer, autoclose=True)


def verify(original, edition, meta):
    with pikepdf.open(original) as src, pikepdf.open(edition) as out, latin_text_view(edition) as rendered:
        check(len(src.pages) == 604, "Expected the original 604-page DigitalKhatt PDF")
        check(len(out.pages) == len(rendered) == 604 + FRONT, "Wrong edition page count")
        check(not out.check_pdf_syntax(), "qpdf reported PDF syntax errors")
        check(str(out.Root.ViewerPreferences.Direction) == "/R2L", "Right-to-left page order missing")
        check(str(out.docinfo.Title) == "Digitalkhatt Mushaf", "Unexpected PDF title")
        page_ids = {page.objgen: i for i, page in enumerate(out.pages)}
        check(out.Root.OpenAction[0].objgen == out.pages[0].objgen and str(out.Root.OpenAction[1]) == "/Fit",
              "The book does not open on its cover at fit-page zoom")
        check_outlines(out, page_ids, meta)
        seen = {"suras": [], "juz": []}
        checked = set()
        for i, page in enumerate(out.pages):
            number = i - FRONT + 1
            for box in (page.mediabox, page.cropbox):
                check(all(abs(float(coord) - want) < 0.02 for coord, want in zip(box, (0, 0, *A5))),
                      f"Physical page {i + 1} must be A5 (148 × 210 mm)")
            check(int(page.obj.get("/Rotate", 0)) == 0, f"Physical page {i + 1} rotated")
            label = str(number) if i >= FRONT else FRONT_LABELS[i]
            check(rendered.get_page_label(i) == label, f"Wrong PDF page label for physical page {i + 1}")
            annotations = links(page, page_ids)
            p = rendered[i]
            text = p.get_textpage()
            try:
                if i == 0:
                    cover = visible_text(text)
                    check("digitalkhatt mushaf" in cover, "Wrong visible cover title")
                    uses_color = b" rg\n" in src.pages[0].Contents.read_bytes()
                    edition_label = "tajweed colour edition" if uses_color else "black ink edition"
                    check(edition_label in cover, f"Expected cover for the {edition_label}")
                elif i < FRONT:
                    check_index(i, annotations, text, meta, seen)
                else:
                    bottom = check_body(src.pages[number - 1], page, number, checked)
                    check_footer(number, bottom, annotations, text, meta)
            finally:
                text.close()
                p.close()
        for group, count in (("suras", 114), ("juz", 30)):
            check(sorted(seen[group]) == list(range(1, count + 1)), f"Missing or repeated {group} index entries")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original", type=Path)
    parser.add_argument("edition", type=Path)
    args = parser.parse_args()
    meta = json.loads((ROOT / "data/mushaf-meta.json").read_text(encoding="utf-8"))
    try:
        verify(args.original, args.edition, meta)
    except VerificationError as exc:
        parser.exit(1, f"{args.edition.name}: {exc}\n")
    print(f"{args.edition.name}: verified reader geometry, 604 original vector pages, "
          "114 surahs, 30 juz, printed folios, PDF page labels, and return links.")


if __name__ == "__main__":
    main()
