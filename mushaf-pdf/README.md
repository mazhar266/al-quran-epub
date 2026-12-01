# Digitalkhatt Mushaf

Two A5 (148 × 210 mm) reader editions of DigitalKhatt's 604-page Madinah mushaf.
Each PDF opens on its cover, followed by three surah index pages and one juz
index page. The Quran retains its original page numbers, 1–604.

| File | What it is |
|---|---|
| [Tajweed colour PDF](out/quran-madinah-digitalkhatt.pdf) | The site's tajweed colours, with a green and gold cover. |
| [Black ink PDF](out/quran-madinah-digitalkhatt-black.pdf) | Black Quran lettering for monochrome e-ink, with the original ornaments and a white cover. |

### Finding a passage

* Tap a surah row by its Arabic name, transliteration or number. It opens
  the page containing ayah 1. For 18 surahs the decorative heading appears
  at the end of the preceding page.
* Tap a juz row to open its first page. Each row gives the starting surah,
  ayah and mushaf page. Tabs beneath the tables switch between the indexes.
* On any Quran page, tap the surah or juz in the footer to return to its
  index. A range in the footer identifies a page shared by multiple surahs
  or juz. The middle number is the mushaf page.
* The PDF bookmarks provide the same 114 surah and 30 juz destinations.
  Readers that support PDF page labels can jump directly to pages 1–604.
  In a viewer that counts from the cover, add five to the mushaf page number.

## Typesetting the A5 editions

The website does not use ordinary text layout. For every line it shapes the
text with HarfBuzz (WebAssembly) and the DigitalKhatt font, picks OpenType
justification features line by line, and then draws **each glyph as an SVG
path** at a computed position. The PDF is produced from that result, not by
re-implementing it:

1. **Fork** (`upstream/`, `fork/`). The rendering code, text, fonts and
   artwork of the site are vendored unmodified from
   [DigitalKhatt/digitalkhatt.org](https://github.com/DigitalKhatt/digitalkhatt.org)
   (see `upstream/UPSTREAM.md` for the commit and checksums). `fork/` replaces
   the Angular shell with a small page that runs the renderer. The A5 build
   selects the reader layout before shaping. It measures Arabic words with
   HarfBuzz, keeps verse markers with their preceding words and balances
   ordinary pages across 13 lines. The two opening pages keep their
   traditional arrangement. Each page retains its original words in order.
2. **Capture** (`tools/capture.mjs`, `tools/capture-lib.js`). Headless
   Chromium opens the fork (or the live site) at the site's own 400 % zoom
   preset and, for all 604 pages, records what the browser actually laid out:
   every glyph path, its transform (`getScreenCTM`), its computed fill colour,
   the ayah ornaments, sajda bars and sura headers.
3. **Write** (`tools/build_pdf.py`). Each recorded glyph is drawn in the PDF
   with its captured outline, paint order and colour. On A5 a line can move
   vertically to clear a neighbouring mark or the footer. Outlines are
   embedded once, as a CID-keyed CFF font built from the font's exact cubic
   curves (`tools/build_cid_cff.py`), so e-readers can cache glyphs instead of
   re-filling hundreds of thousands of paths. The ayah ornament is a reusable
   form; the sura-header frame is Chromium's own vector rendering of the
   site's SVG (`tools/make_frame.mjs`).
4. **Finish** (`tools/build_edition.py`). The 604 vector pages are uniformly
   scaled onto A5 pages with narrow margins. The cover, linked
   indexes, page labels, bookmarks and running footers are added around the
   original art.

The upstream renderer justifies each newly broken line using the DigitalKhatt
font. The PDF embeds the resulting glyphs and ornaments as vectors.

### Geometry

At 400 % zoom the A5 capture is 1020 × 1424 CSS px. The original site uses
1020 × 1640 CSS px. Each is followed by a
2 px transparent strip that separates it from the next page. One CSS px is
0.25 pt in the source PDF. The source page is the white box plus that strip above and
below (255 × 357 pt for A5, 255 × 411 pt for the original). The strips
accommodate glyph tips at the page edges.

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

## Assembling the captured PDFs

Run these commands from `mushaf-pdf/` with Python 3.10+ and the reflowed
604-page captures. The full capture build below places those inputs in
`build/source/`. To use an existing capture PDF elsewhere, substitute its
path as the first argument.

```sh
python -m pip install -r tools/requirements.txt
python tools/build_edition.py build/source/quran-madinah-digitalkhatt.pdf out/quran-madinah-digitalkhatt.pdf
python tools/build_edition.py build/source/quran-madinah-digitalkhatt-black.pdf out/quran-madinah-digitalkhatt-black.pdf --mono
```

## Rebuilding from the vendored renderer

```
python3 -m pip install -r tools/requirements.txt
tools/make_pdf.sh                         # fork -> capture -> reader editions
tools/make_pdf.sh --live                  # A5 with the original website line breaks
```

Needs Bash, Node 20+ with npm, and Python 3.10+. The script installs the
locked Node dependencies and downloads the matching Playwright Chromium.
`data/mushaf-meta.json` (surah and juz start pages for navigation) is
derived from the site's text by `tools/derive-meta.js`.

## Checking

See `VERIFICATION.md` for what was checked, how, and the results.

* `fork/verify-fork.mjs` compares a capture of the fork with a capture of the
  live site (page DOM, layout numbers, screenshots).
* `tools/raster_check.py` compares each original capture PDF page with the site's screenshot.
* `python tools/verify_edition.py SOURCE.pdf EDITION.pdf` checks the reader pages,
  captured artwork and resources, printed folios, page labels, and navigation
  against the edition's original PDF and metadata.

## Licences

* Website code and the vendored renderer: MIT, © DigitalKhatt
  (`upstream/LICENSE`).
* Fonts (DigitalKhatt New Madina, DigitalKhatt Madina Quranic): SIL Open Font
  License 1.1, © DigitalKhatt contributors
  (`upstream/ClientApp/src/assets/fonts/OFL.txt`). The PDFs embed subsets of
  these fonts.
* The tooling in `tools/` and `fork/src/`: MIT.
