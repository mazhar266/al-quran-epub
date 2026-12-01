# Madinah mushaf PDF for e-readers (forked from digitalkhatt.org)

This directory builds a compact, fully vector PDF of the 604-page Madinah
mushaf that looks exactly like the default view of
[digitalkhatt.org](https://digitalkhatt.org/digitalmushaf), sized and
structured for e-ink readers.

| File | What it is |
|---|---|
| `out/quran-madinah-digitalkhatt.pdf` | The mushaf exactly as the website renders it, including its tajweed colours. |
| `out/quran-madinah-digitalkhatt-black.pdf` | Same pages, same geometry, all text pure black. The website has no such mode; this companion exists because mid-tone colours turn into faint greys on monochrome e-ink. |

Both files: 604 pages (PDF page *n* = mushaf page *n*), 255 × 411 pt, about
4 MB, PDF 1.4, bookmarks for the 114 suras and 30 juz.

## How it stays identical to the website

The website does not use ordinary text layout. For every line it shapes the
text with HarfBuzz (WebAssembly) and the DigitalKhatt font, picks OpenType
justification features line by line, and then draws **each glyph as an SVG
path** at a computed position. The PDF is produced from that result, not by
re-implementing it:

1. **Fork** (`upstream/`, `fork/`). The rendering code, text, fonts and
   artwork of the site are vendored unmodified from
   [DigitalKhatt/digitalkhatt.org](https://github.com/DigitalKhatt/digitalkhatt.org)
   (see `upstream/UPSTREAM.md` for the commit and checksums). `fork/` replaces
   only the Angular shell with a small page that runs the same code.
2. **Capture** (`tools/capture.mjs`, `tools/capture-lib.js`). Headless
   Chromium opens the fork (or the live site) at the site's own 400 % zoom
   preset and, for all 604 pages, records what the browser actually laid out:
   every glyph path, its transform (`getScreenCTM`), its computed fill colour,
   the ayah ornaments, sajda bars and sura headers.
3. **Write** (`tools/build_pdf.py`). Each recorded glyph is drawn in the PDF
   with the same outline, position, paint order and colour. Outlines are
   embedded once, as a CID-keyed CFF font built from the font's exact cubic
   curves (`tools/build_cid_cff.py`), so e-readers can cache glyphs instead of
   re-filling hundreds of thousands of paths. The ayah ornament is a reusable
   form; the sura-header frame is Chromium's own vector rendering of the
   site's SVG (`tools/make_frame.mjs`).

Nothing is re-flowed, re-justified or restyled on the way.

### Geometry

At 400 % zoom the white page of the site is 1020 × 1640 CSS px, followed by a
2 px transparent strip that separates it from the next page. One CSS px is
0.25 pt in the PDF. The PDF page is the white box plus that strip above and
below (255 × 411 pt), because on a few pages the site lets the tip of a glyph
reach into the strip.

The site rounds each line of text to whole device pixels when it paints
(a shift of at most half a pixel that depends on the screen). The PDF uses
the un-rounded layout positions, which is what the site would show on a
screen of unlimited resolution.

### Things the site does that are reproduced on purpose

* 14 sajda overlines, not 15: the site does not draw the one on page 334
  (22:18) because the phrase starts at the first character of its line.
* Sura headers on the last line of a page (18 suras) stay on that page.
* The 400 % preset is used because at whole-number zoom levels the site's
  layout is free of rounding; at "Page Fit" the page width is rounded to
  whole pixels, which slightly changes justification depending on the size of
  the browser window.

## Rebuilding

```
pip install -r tools/requirements.txt     # pikepdf, uharfbuzz, fonttools (+ verification extras)
tools/make_pdf.sh                         # fork -> capture -> out/*.pdf
tools/make_pdf.sh --live                  # same, but captured from https://digitalkhatt.org
```

Needs Node 20+ with Playwright's Chromium, and Python 3.10+.
`data/mushaf-meta.json` (sura and juz start pages for the bookmarks) is
derived from the site's text by `tools/derive-meta.js`.

## Checking

See `VERIFICATION.md` for what was checked, how, and the results.

* `fork/verify-fork.mjs` compares a capture of the fork with a capture of the
  live site (page DOM, layout numbers, screenshots).
* `tools/raster_check.py` compares every PDF page with the site's screenshot.

## Licences

* Website code and the vendored renderer: MIT, © DigitalKhatt
  (`upstream/LICENSE`).
* Fonts (DigitalKhatt New Madina, DigitalKhatt Madina Quranic): SIL Open Font
  License 1.1, © DigitalKhatt contributors
  (`upstream/ClientApp/src/assets/fonts/OFL.txt`). The PDFs embed subsets of
  these fonts.
* The tooling in `tools/` and `fork/src/`: MIT.
