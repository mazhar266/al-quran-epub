# Verification

## Reader editions

Both released PDFs passed `tools/verify_edition.py` against their respective
604-page reflowed DigitalKhatt capture. The checks cover the saved files.

| Check | Result per edition |
|---|---|
| Portrait A5 (148 × 210 mm) media and crop boxes | 609 of 609 pages |
| Quran pages in the original order, with the reflowed capture’s painting instructions, embedded glyph outlines and artwork | 604 of 604 pages |
| Uniform scale, centred placement and preservation of the complete source page box | 604 of 604 pages |
| Surah names, printed first-ayah folios, row links and PDF bookmarks | 114 of 114 |
| Juz numbers, opening verse references, printed folios, row links and PDF bookmarks | 30 of 30 |
| Running folios, surah/juz spans and return links to the index | 604 of 604 pages |
| Index tabs connecting the four index pages | 12 of 12 |
| PDF page labels | Cover, i–iv, 1–604 |
| Pages rendered with PDFium | 609 of 609 in each edition |

The A5 layout checks the complete word sequence against each source page
after choosing line breaks. The 602 pages after the opening spread use 13
lines each. The source and reader layouts matched in Arabic text and
per-character tajweed colours on all 604 pages. Raster checks of adjacent
lines found no overlapping ink or clipped marks. The PDFs contain all 6,236
verse markers and 114 surah headings.

The covers, indexes and sample Quran pages were also rendered and visually
inspected, including a mid-page juz transition and the three surahs on page
604. The original source captures use vector glyphs for the Quran text;
the addition of the indexes does not make the ayahs searchable.

## Original DigitalKhatt capture

The following comparisons concern the original 15-line layout. The A5 reader
editions above use new line breaks.
Dates are UTC.

Reference: the live site https://digitalkhatt.org/digitalmushaf as served on
2026-12-01, driven in headless Chromium 158 at the site's "400 %" zoom
preset. Upstream source: DigitalKhatt/digitalkhatt.org at commit `f22f364`.

## 1. The fork renders what the live site renders

| Check | Result |
|---|---|
| Page DOM (every `<svg>`, glyph path, transform, class) of the fork vs the live site, all 604 pages, after removing Angular's build-specific `_ngcontent-…` attribute | identical on 604 / 604 pages |
| Same comparison, local production build of the upstream repository vs the live site | identical on 604 / 604 pages |
| Table of distinct glyph path strings (790) | identical |
| Fonts served by the live site vs the fonts in the upstream repository (`madina.otf`, `digitalkhatt.otf`) | every table byte-identical except `name` (copyright / licence strings) and the `head` checksum: same outlines, same shaping rules |
| PDF built from a capture of the fork vs PDF built from a capture of the live site | byte-identical files |

## 2. The PDF contains what the browser laid out

Totals over the book, counted independently in the capture, in Chromium's own
print output and in the PDF:

| | Count |
|---|---|
| Pages | 604 |
| Lines | 9 046 |
| Glyphs drawn in Quran lines | 772 826 |
| Ayah ornaments | 6 236 |
| Sajda overlines | 14 |
| Sura headers | 114 |

* All 768 distinct glyph shapes the site draws were matched, string for
  string, to outlines of `madina.otf` (482 glyphs) or to the digits-only part
  of its 286 ayah-number glyphs. The embedded font reproduces those outlines
  exactly (16.16 fixed-point CFF charstrings, re-read and compared point by
  point at build time).
* Sura names: the glyph sequence from HarfBuzz equals the one Chromium paints;
  the text width differs from Chromium's by at most 0.011 px (Chromium reports
  widths in 1/64 px steps).

## 3. Pixel comparison with the site

`tools/raster_check.py` renders every PDF page with PDFium at the resolution
of the site screenshots (2040 × 3280 px) and compares pixel by pixel. For this
check only, the PDF is built with `--emulate-snap 2`, which reproduces the
whole-pixel snapping Chromium applies when it paints (see README).

| Pages | Largest connected group of clearly differing pixels (difference > 96/255) | Share of such pixels |
|---|---|---|
| 506 pages without a sura header | at most 8 px | at most 0.0024 % (median 0.0011 %) |
| 98 pages with a sura header | at most 214 px | at most 0.10 % (median 0.03 %) |

Ink ratio PDF / site per page: 1.0002 to 1.0018.

The larger groups on header pages lie along the edges of the sura name and
frame: Chromium paints HTML text with its text rasteriser (slightly heavier
edges) while the PDF engine fills the same outlines as plain shapes. Their
position was checked separately (section 4).

## 4. Independent check against Chromium's print output

A second verifier, written without sight of the PDF generator, takes Chromium's
own print-to-PDF output of the live site (its vector description of what it
paints for each page at 400 %) and compares it with the PDF, object by object,
on all 604 pages. It parses the PDF itself (content streams, text matrices,
embedded CFF outlines) and places every glyph outline on the page.

| Check, all 604 pages | Result (colour PDF and black PDF) |
|---|---|
| Glyphs in Quran lines: same number, same order | 772 826 of 772 826 |
| Glyph outline placement vs Chromium, after removing its per-line pixel snap | largest deviation 0.00017 px (limit 0.002 px) |
| Chromium's per-line snap equals the documented rounding rule | within 0.00006 px |
| Fill colour of every glyph (8-bit); black PDF: all text black | equal |
| Ayah ornaments: count, order, placement, colours | 6 236; largest deviation 0.00015 px |
| Sajda overlines | 14; largest deviation 0.00007 px |
| Sura names: glyph sequence vs the glyphs Chromium paints | equal on 114 of 114 headers |
| Sura names: glyph origins vs Chromium's un-snapped layout | within 0.016 px |
| Sura frames: position and extent vs Chromium's un-snapped layout | within 0.013 px |
| Anything painted that the site does not paint, or missing | none |

Against Chromium's snapped painting the sura names sit up to 0.33 px and the
frames up to 0.42 px away, which is the device-pixel snapping described in the
README, not a layout difference.

The embedded fonts were also checked against the source fonts: every glyph the
PDF uses has the identical outline (0 font units deviation), and the 286
digits-only ayah-number outlines match the corresponding glyphs of
`madina.otf`.

## 5. PDF engines

All 604 pages were rendered with MuPDF (`mutool draw`), Ghostscript
(`-dPDFSTOPONWARNING`, no warnings) and PDFium, and the first 60 with poppler;
`qpdf --check` reports no problems. A fuller engine and structure review is in
progress.

## Not verified

* No physical e-reader was available. The file was rendered with the engines
  e-readers are built on (MuPDF, PDFium, and poppler / Ghostscript for
  cross-checking), not on Kindle, Kobo or other devices themselves.
* The source Quran pages have no text layer: ayahs cannot be searched or copied. The website
  draws the Quran lines as shapes too. A per-word `/ActualText` layer was
  tried and dropped because MuPDF, poppler and PDFium extracted it wrongly
  (split or reversed words).
