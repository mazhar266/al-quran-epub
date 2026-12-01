# Vendored upstream files

Everything in this directory except `UPSTREAM.md` and `upstream.json` is copied,
byte for byte, from the source of the digitalkhatt.org website.

| | |
|---|---|
| Repository | https://github.com/DigitalKhatt/digitalkhatt.org |
| Commit | `f22f364367ae1905ec72fd2554d2692a698c5271` (2026-11-27T17:20:00-05:00, "Ship the website fonts under SIL OFL 1.1") |
| Copied on | 2026-12-01 |
| Size | 13 files, 5,793,541 bytes, plus one 25,417-byte excerpt |

It is the minimal set of files that the site's default view (route
`/digitalmushaf`, the 604-page "New Madinah" mushaf, `HBMedinaComponent`) needs
to lay out and draw a page. `../fork/` bundles these files unmodified and
replaces only the Angular application around them.

## Files

Each file keeps its path in the upstream repository.

| Path (same in upstream) | Bytes | SHA-256 | What it is |
|---|---:|---|---|
| `ClientApp/src/app/components/hbmedina/harfbuzz.ts` | 15,123 | `b29ad9dc3aeba4c675963b7ea6d3c0af935c2f41835c962ee9f8210bcc432294` | HarfBuzz WASM bindings, glyph outlines as SVG path data |
| `ClientApp/src/app/components/hbmedina/just.service.ts` | 37,361 | `6c77c96e7a4957eb0269a5c67e8157c6cdd8158886a8b739d4f128cb2895fe69` | line analysis and justification |
| `ClientApp/src/app/components/hbmedina/page_view.ts` | 19,296 | `68d624c30ee858a335a014b8ac0c6c726cd055d01db65f1a02a28e9357841604` | `PageView`: draws one page (`draw`), one SVG per line (`renderLine`) |
| `ClientApp/src/app/components/hbmedina/rendering_states.ts` | 108 | `b8c817dbc498094d106c0c29b1bf7da022b9e43d170050954ae593069ee3dcfe` | `RenderingStates` enum |
| `ClientApp/src/app/services/quran_text_madina.ts` | 1,556,725 | `555b4bbb9052e60165988a8c39784871c2235adbe0c83c69f450c85ad1633997` | text of the 604 pages, line by line (New Madinah) |
| `ClientApp/src/app/services/qurantext.service.ts` | 9,566 | `afa9ef1d2e6879b669be36a512f8a51f365ffaaf42de90528496e05efeb75e5c` | `QuranTextService`: line types, line widths, sajda marks |
| `ClientApp/src/app/services/tajweed.service.ts` | 21,945 | `c6da003fdb8470bfa75f11d233ebf873fa44d6ec1c3431f822a9b0c68a99d58d` | tajweed colour classes |
| `ClientApp/src/assets/ayaframe.svg` | 67,732 | `6ff33d3917e689558857c2f5084d222d3ade51cdf35a9bdf747f5d69d33ee969` | sura-header frame (CSS background) |
| `ClientApp/src/assets/fonts/OFL.txt` | 4,356 | `4da00c233c9facc565d2d4a6cfa38957f115be87a6ca3cee95eef33c26548526` | licence of the two fonts (SIL OFL 1.1) |
| `ClientApp/src/assets/fonts/digitalkhatt.otf` | 1,310,432 | `acd8d92c8afbdde7d83ccb051b1b082adf5a80adad1e1e78de418fd0128d1110` | "DigitalKhatt Madina Quranic": font of the sura-header text (CSS `@font-face`) |
| `ClientApp/src/assets/fonts/hb/madina.otf` | 2,404,624 | `1017c5bfdcbdf97c4e6dc3f7fed57d1bbef5c839750892d6c80a994474d1244c` | "DigitalKhatt New Madina": font of the Quran lines (shaped by HarfBuzz, drawn as paths) |
| `ClientApp/src/assets/hb.wasm` | 345,204 | `ccd6487888c83c23ab038d2afd43d7a899bc3d960675db349180f8dfd253ac9d` | HarfBuzz 10.4.0 compiled to WebAssembly (the `hb.wasm` of harfbuzzjs 0.4.5) |
| `LICENSE` | 1,069 | `180c9e64f308b7da01c2ef7506b355ff00c1b31f97dff8b07301d4d6603e5ea8` | licence of the website code (MIT) |

`upstream.json` holds the same list in machine-readable form (with git blob
ids). `node fork/build.mjs --check-only` (`npm run check:upstream`) recomputes
the hashes, and every build refuses to run if a file differs.

To check a file against upstream yourself:

```sh
git clone https://github.com/DigitalKhatt/digitalkhatt.org && cd digitalkhatt.org
git show f22f364367ae1905ec72fd2554d2692a698c5271:ClientApp/src/app/components/hbmedina/page_view.ts | sha256sum
```

## Excerpt

`excerpts/ayaGlyph.newmadinah.ng-template.svg` is not a file of the upstream repository but the first 27 lines
(bytes 0-25417) of

`ClientApp/src/app/components/hbmedina/hbmedina.component.ts.html`
(50,760 bytes, SHA-256 `0a80ffc20434bf63ed3da856af80594219d790571ee1264728765bf4e1ebbe36`),

copied verbatim: the `<svg id="ayaGlyph">` element of the New-Madinah mushaf
that `page_view.ts` clones for every ayah marker. It still carries Angular's
`*ngIf` attribute, so it is template markup rather than a well-formed SVG file;
`../fork/src/aya-glyph.ts` turns it into the DOM that Angular produces from it.

| Path | Bytes | SHA-256 |
|---|---:|---|
| `excerpts/ayaGlyph.newmadinah.ng-template.svg` | 25,417 | `de466bc301a2d3d5223b289785d8319fe2215bf2a8fa0b2a17b92fb4b6f3be32` |

```sh
git show f22f364367ae1905ec72fd2554d2692a698c5271:ClientApp/src/app/components/hbmedina/hbmedina.component.ts.html | head -n 27 | sha256sum
```

## Not vendored

`qurantext.service.ts` also imports `./quran_text_old_madinah` and
`./quran_text_indopak_15` (the texts of the site's two other mushafs, 1.5 MB
each), and `page_view.ts` imports the `PageFormat` type from
`./hbmedina.component`. None of them is needed for the New-Madinah view; the
build redirects these imports to small stand-ins in `../fork/src/stubs/`
(likewise `@angular/core`). `harfbuzz.ts` imports `harfbuzzjs/hb.js`, which
comes from the npm package `harfbuzzjs` 0.4.5, the version pinned by upstream's
`ClientApp/package.json`; its `hb.wasm` is byte-identical to
`ClientApp/src/assets/hb.wasm` above.

## Relation to the deployed site

The fork is verified against the live site https://digitalkhatt.org, not
against this commit (see `../fork/README.md`). On 2026-12-01 the live site
served a different, apparently older, build than this commit. What it served
and what is vendored here compare as follows:

| Asset | Live site, 2026-12-01 | Compared with the vendored file |
|---|---|---|
| `assets/hb.wasm` | 345,204 bytes, SHA-256 `ccd64878…` | identical |
| Quran-line font (`media/madina-GQ52HKUM.otf`) | 2,396,336 bytes, SHA-256 `c99d91d6…` | only the `name` table and the `head` checksum differ; `CFF2`, `GSUB`, `GPOS`, `GDEF`, `hmtx`, `hhea`, `OS/2`, `cmap`, `STAT`, `post`, `maxp`, `DSIG` are byte-identical |
| Header font (`assets/fonts/digitalkhatt.otf`) | 1,304,464 bytes, SHA-256 `1df4fbe1…` | only `name` and the `head` checksum differ; `CFF2`, `COLR`, `CPAL`, `GSUB`, `GPOS`, `GDEF`, `HVAR`, `fvar`, `hmtx`, `hhea`, `OS/2`, `cmap`, `STAT`, `post`, `maxp`, `DSIG` are byte-identical |
| `ayaframe.svg` (`media/ayaframe-OGK3HOOH.svg`) | 67,600 bytes, SHA-256 `2ca3bd85…` | identical except for a 5-line licence comment at the top of the vendored file |

The differing `name` tables hold the copyright and licence strings, and the
4 differing bytes of `head` are `checkSumAdjustment`. On the live site the
header font's licence string still names the AGPL-3.0, and the Quran-line font
is under the OFL with an older wording; in this commit both fonts name
"DigitalKhatt contributors" and the SIL OFL 1.1 of `OFL.txt`. Glyph outlines,
metrics and layout tables are the same, which is why the vendored fonts
reproduce the live site exactly.

## Licences

* Website code (all `.ts` files, `ayaframe.svg`, the excerpt): MIT License,
  Copyright (c) 2024 DigitalKhatt. Text in `LICENSE`, reproduced below.
  `page_view.ts` notes that some of its code derives from Mozilla's pdf.js
  (`web/pdf_page_view.js`, Copyright 2012 Mozilla Foundation); `harfbuzz.ts` is
  derived from harfbuzzjs (MIT).
* Fonts (`madina.otf`, `digitalkhatt.otf`): SIL Open Font License 1.1,
  Copyright (c) 2015-present DigitalKhatt contributors. Text in
  `ClientApp/src/assets/fonts/OFL.txt`, reproduced below.
* `hb.wasm`: HarfBuzz built by the harfbuzzjs project (MIT; see
  `node_modules/harfbuzzjs/LICENSE` after `npm install`).

### MIT License (`LICENSE`)

```
MIT License

Copyright (c) 2024 DigitalKhatt

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### SIL Open Font License 1.1 (`ClientApp/src/assets/fonts/OFL.txt`)

```
Copyright © 2015-present DigitalKhatt contributors

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://openfontlicense.org/


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```
