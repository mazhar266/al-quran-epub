# Verification

What was checked to support the claim "the PDF renders as the website does",
how, and with what result. Dates are UTC.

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
| 506 pages without a sura header | at most 8 px | at most 0.0024 % |
| 98 pages with a sura header | re-run with the header snapping emulated is in progress (first three pages checked: 82 to 125 px, all on the anti-aliased edges of the sura name and frame) | 0.03 to 0.08 % |

Ink ratio PDF / site per page: 1.0002 to 1.0021.

## 4. Independent check against Chromium's print output

In progress: results will be added here.

## 5. PDF engines

All 604 pages were rendered with MuPDF (`mutool draw`), Ghostscript
(`-dPDFSTOPONWARNING`, no warnings) and PDFium, and the first 60 with poppler;
`qpdf --check` reports no problems. A fuller engine and structure review is in
progress.

## Not verified

* No physical e-reader was available. The file was rendered with the engines
  e-readers are built on (MuPDF, PDFium, and poppler / Ghostscript for
  cross-checking), not on Kindle, Kobo or other devices themselves.
* The PDF has no text layer: text cannot be searched or copied. The website
  draws the Quran lines as shapes too. A per-word `/ActualText` layer was
  tried and dropped because MuPDF, poppler and PDFium extracted it wrongly
  (split or reversed words).
