# Standalone fork of the digitalkhatt.org mushaf renderer

A small static web page that renders the 604-page "New Madinah" mushaf exactly
like the default view of <https://digitalkhatt.org/digitalmushaf>, without the
Angular application around it.

* **Unchanged:** everything that decides what a page looks like. The site's
  TypeScript (text, line breaking, justification, HarfBuzz shaping, tajweed
  colouring, the SVG of each line), its fonts, `hb.wasm` and the sura-header
  frame are vendored byte for byte in `../upstream/` (see
  `../upstream/UPSTREAM.md`) and bundled as they are.
* **Replaced:** the Angular shell (`HBMedinaComponent`, Angular Material
  toolbar and side panel). `src/main.ts` is a plain-DOM port of the part of
  that component that drives the renderer: start-up order, viewport, page
  buffer, which page to draw next.

Upstream commit: `f22f364367ae1905ec72fd2554d2692a698c5271`
(<https://github.com/DigitalKhatt/digitalkhatt.org>).

## Files

| File | Purpose |
|---|---|
| `src/main.ts` | The viewer: loads HarfBuzz and the font, creates the 604 page divs, renders pages lazily on scroll with upstream's `PageView.draw()`, keeps about 10 pages and resets the rest, like the site. |
| `src/aya-glyph.ts` | Builds the hidden `<svg id="ayaGlyph">` (cloned for every ayah marker) from the vendored template excerpt, as Angular would. |
| `src/line-info.ts` | Cluster export for a text layer (below). Wraps three prototype methods at runtime; changes nothing in the DOM. |
| `src/viewer.css` | The site's CSS that takes part in rendering a page, plus the toolbar of this viewer. |
| `src/index.html` | Same box structure as the site's view (48 px toolbar above the scrolling viewer). |
| `src/stubs/` | Build-time stand-ins for imports that only exist inside the Angular app: `@angular/core` (two no-op symbols), the `PageFormat` type, the two unused mushaf texts, Node's `fs`/`path`. |
| `build.mjs` | Verifies `../upstream/` against `upstream.json`, bundles with esbuild, copies the assets to `dist/`. |
| `verify-fork.mjs` | Compares a capture of the fork with a capture of the site. |
| `export-lineinfo.mjs` | Dumps the cluster export of all pages to `lineinfo/NNN.json`. |

## Build and run

Run from `mushaf-pdf/` (tested with Node 22):

```sh
npm ci
npm run build:fork        # -> fork/dist/ (index.html, bundle.js, viewer.css, assets/), 5.9 MB
npm run serve:fork        # http://127.0.0.1:8080/
```

`fork/dist/` is static and can be served by any web server (it needs HTTP, not
`file://`, because the WASM and the font are fetched).

URL parameters: `?scale=4` zoom scale (default `4`, the site's "400 %" preset;
any positive number, or `page-fit` / `page-width`), `?page=N` first page shown,
`?tajweed=0` all glyphs black.

For automation (`../tools/capture.mjs --target fork`):

* `window.__forkReady === true` once the first pages are rendered and fonts are loaded;
* pages are `document.querySelectorAll('#viewer .page')`; setting
  `#viewerContainer.scrollTop = page.offsetTop` renders that page (its
  children appear all at once when it is finished);
* `window.__forkLineInfo(n)` returns the cluster export of page `n`.

## Cluster export

`window.__forkLineInfo(pageNumber)` returns one entry per line of the page:
`null` for a sura-header line, otherwise

```js
{ text: "…",                 // the line exactly as handed to HarfBuzz (UTF-16)
  items: [ {c: 17, g: 532},  // k-th child of the line's <svg><g>: cluster (index into text), glyph id
           null ] }          // the sajda <line> has no glyph
```

`items` has exactly one entry per child of the line's `<g>`, in order. A
cloned ayah ornament `<g>` and the digits `<path>` after it both carry the
cluster and glyph id of their U+06DD glyph. It returns `null` for a page that
has not been rendered completely yet. Each line is checked against the DOM when
it is recorded (element kinds, and every path's `d` against the outline of its
glyph id); mismatches are listed in `window.__forkLineInfoErrors` and logged
as console errors.

```sh
node fork/export-lineinfo.mjs --out <dir>      # writes <dir>/lineinfo/001.json … 604.json
```

## Verifying against the site

```sh
# reference: the live site (about 6 minutes)
node tools/capture.mjs --target upstream --url https://digitalkhatt.org --out <ref> --dsf 2 --html
# the fork (about 7 minutes)
node tools/capture.mjs --target fork --root fork/dist --out <fork> --dsf 2 --html
node fork/export-lineinfo.mjs --out <fork>     # optional, enables check (d)
node fork/verify-fork.mjs <fork> <ref> [--report report.json]
```

`verify-fork.mjs` exits 0 only if, for every page, (a) the page's `innerHTML`
hashes are equal once Angular's build-specific `_ngcontent-…` attributes are
removed from the site's markup (the fork has none), (b) the captured layout
(`pages/NNN.json`: every rectangle, transform matrix, padding, style
attribute, fill colour, header-text rectangle, baseline, font and colour) is
deep-equal with numbers compared exactly, (c) the screenshots are
pixel-identical, and (d) the cluster export lines up with the captured DOM.
It ignores two fields in (b): `page` and the URL in
`lines[].sura.bg.image` (the same `ayaframe.svg` under a different address).

### Result

Run on 2026-12-01 with headless Chromium 158.0.8127.36 (Playwright 1.63.0) on
Linux, window 1400 × 1800, device scale factor 2, the site's "400 %" zoom
preset, against the live site https://digitalkhatt.org:

| Check | Result |
|---|---|
| (a) page DOM | 604 of 604 pages equal (1,265,936,043 characters of markup) |
| (b) layout | 604 of 604 pages deep-equal; 2,713,736 numbers and 2,534,110 other values over 9,046 lines, 779,076 svg items and 114 sura headers; largest numeric deviation 0 |
| (c) screenshots | 604 of 604 identical (the PNG files are byte-identical; 2040 × 3280 px each); pages with any differing pixel: 0 |
| (d) cluster export | 8,932 text lines, 779,076 svg children mapped (772,826 glyph paths, 6,236 ayah ornaments, 14 sajda lines); 0 problems |

Also checked in the same session:

* Against a local production build of the pinned upstream commit: (a) 604 of
  604, (c) 604 of 604 byte-identical screenshots. That reference capture
  stored its matrices rounded to 6 decimals, so (b) could only be confirmed to
  that precision (largest deviation 5.0e-7).
* Other zoom levels against the live site, checks (a) to (c) equal on every
  page tried: 100 % (pages 1-12), 150 % (pages 280-291), 300 % (pages 595-604).
* The complete computed style (480 CSS properties) and the window position of
  262 elements on pages 1, 2, 3, 50, 176, 282 and 604 (page, line, header,
  svg, glyph paths of every tajweed class, all 22 ornament paths, sajda line):
  no difference between the live site and the fork.

### What is not identical, and why it does not matter

* The live site ran a different, apparently older, build than the pinned
  commit on that day. Its two fonts differ from the vendored ones only in the
  `name` table (licence and copyright strings) and the `head` checksum, and
  its `ayaframe.svg` lacks a licence comment; all outline, metric and layout
  tables are byte-identical. Details in `../upstream/UPSTREAM.md`.
* Outside the pages the fork is a different application: its own toolbar
  (same 48 px height, so pages sit at the same window coordinates), no side
  panel, no floating page-number box, no Roboto / Material Icons, no
  `localStorage`, no service worker.
* Two additions to the site's start-up sequence, neither of which changes what
  is drawn: the fork waits until the HarfBuzz WASM module is instantiated
  before loading the font (upstream starts the instantiation without waiting
  for it), and it loads the header font before the first page is drawn (the
  site lets it arrive with the first header).

The equality above was measured in Chromium 158 on Linux at the stated window
size and zoom levels. Other browsers and platforms were not tried.
