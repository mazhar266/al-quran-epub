// Proof of equality: compares a capture of the fork with a reference capture of
// digitalkhatt.org (both written by tools/capture.mjs).
//
//   node fork/verify-fork.mjs <fork capture dir> <reference capture dir> [--report <file.json>]
//
// Checks, for every page of the reference:
//   (a) DOM      manifest normSha256 (sha256 of the page's innerHTML without Angular's
//                build-specific ` _ngcontent-…=""` attributes) is equal;
//   (b) layout   pages/NNN.json is deep-equal: every rect, matrix, padding, style
//                attribute, fill, header-text rect / baseline / font / colour and
//                background property. Numbers are compared exactly; the largest
//                deviation is reported. Ignored: `page` (bookkeeping) and
//                `lines[].sura.bg.image` (the URL of ayaframe.svg, which is a
//                different address on each host);
//   (c) pixels   shots/NNN.png is pixel-identical (byte-identical files, or else
//                decoded and compared pixel by pixel);
//   (d) text     (fork only, when lineinfo/ exists) lineinfo/NNN.json lines up
//                with the captured DOM: one entry per svg child, null for the
//                sajda <line>, U+06DD under every ayah ornament.
//
// Exit status 0 when (a)-(d) hold for all pages, 1 otherwise.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const positional = [];
const options = { report: null };
for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (arg === '--report') options.report = process.argv[++i];
  else positional.push(arg);
}
if (positional.length !== 2) {
  console.error('usage: node fork/verify-fork.mjs <fork capture dir> <reference capture dir> [--report <file.json>]');
  process.exit(2);
}
const [forkDir, refDir] = positional.map((p) => path.resolve(p));

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');
const pageId = (n) => String(n).padStart(3, '0');
const stripNg = (html) => html.replace(/ _ng(content|host)-[a-z0-9-]+=""/g, '');

const forkManifest = readJson(path.join(forkDir, 'manifest.json'));
const refManifest = readJson(path.join(refDir, 'manifest.json'));
const pageNumbers = Object.keys(refManifest.pages).map(Number).sort((a, b) => a - b);

const report = {
  date: new Date().toISOString(),
  fork: { dir: forkDir, target: forkManifest.target, baseUrl: forkManifest.baseUrl, location: forkManifest.meta.location, userAgent: forkManifest.meta.userAgent },
  reference: { dir: refDir, target: refManifest.target, baseUrl: refManifest.baseUrl, location: refManifest.meta.location, userAgent: refManifest.meta.userAgent },
  pages: pageNumbers.length,
  settings: {},
  dom: {},
  layout: {},
  pixels: {},
  lineinfo: {},
};
const failures = [];
const notes = [];

// --- capture settings ------------------------------------------------------------

for (const key of ['zoom', 'dsf']) {
  report.settings[key] = [forkManifest[key], refManifest[key]];
  if (forkManifest[key] !== refManifest[key]) failures.push(`settings: ${key} differs (${forkManifest[key]} vs ${refManifest[key]})`);
}
if (forkManifest.meta.userAgent !== refManifest.meta.userAgent) {
  notes.push(`captures were made with different browsers:\n      fork ${forkManifest.meta.userAgent}\n      ref  ${refManifest.meta.userAgent}`);
}
if (forkManifest.meta.devicePixelRatio !== refManifest.meta.devicePixelRatio) failures.push('settings: devicePixelRatio differs');
if (forkManifest.meta.pageCount !== refManifest.meta.pageCount) failures.push(`settings: page count differs (${forkManifest.meta.pageCount} vs ${refManifest.meta.pageCount})`);
report.consoleErrors = { fork: forkManifest.consoleErrors ?? [], reference: refManifest.consoleErrors ?? [] };
if (report.consoleErrors.fork.length) failures.push(`fork capture logged ${report.consoleErrors.fork.length} console error(s): ${report.consoleErrors.fork[0]}`);

// --- (a) DOM hashes -------------------------------------------------------------------

function normHash(dir, manifest, n) {
  const entry = manifest.pages[n];
  if (!entry) return null;
  if (entry.normSha256) return { hash: entry.normSha256, length: entry.normLength, source: 'manifest' };
  // Older captures have no normalised hash; derive it from the saved html.
  const htmlFile = path.join(dir, 'html', `${pageId(n)}.html.gz`);
  if (fs.existsSync(htmlFile)) {
    const norm = stripNg(zlib.gunzipSync(fs.readFileSync(htmlFile)).toString('utf8'));
    return { hash: sha256(Buffer.from(norm, 'utf8')), length: norm.length, source: 'html' };
  }
  return null;
}

{
  const differing = [];
  const missing = [];
  let compared = 0;
  let chars = 0;
  for (const n of pageNumbers) {
    const a = normHash(forkDir, forkManifest, n);
    const b = normHash(refDir, refManifest, n);
    if (!a || !b) { missing.push(n); continue; }
    compared++;
    chars += a.length;
    if (a.hash !== b.hash || a.length !== b.length) differing.push(n);
  }
  // The fork must not contain Angular attributes at all: raw hash == normalised hash.
  const forkWithNgAttributes = pageNumbers.filter((n) => forkManifest.pages[n] && forkManifest.pages[n].normSha256 && forkManifest.pages[n].sha256 !== forkManifest.pages[n].normSha256);
  report.dom = { compared, equal: compared - differing.length, differing, missing, innerHtmlChars: chars, forkPagesWithNgAttributes: forkWithNgAttributes };
  if (differing.length) failures.push(`(a) DOM: ${differing.length} page(s) differ: ${differing.slice(0, 20).join(', ')}`);
  if (missing.length) failures.push(`(a) DOM: no hash for ${missing.length} page(s): ${missing.slice(0, 20).join(', ')}`);
  if (forkWithNgAttributes.length) failures.push(`(a) DOM: fork pages contain _ng* attributes: ${forkWithNgAttributes.slice(0, 20).join(', ')}`);
}

// --- (b) layout JSON --------------------------------------------------------------------

const IGNORED_FIELDS = new Set(['page', 'lines[].sura.bg.image']);

function deepCompare(a, b, where, generic, out) {
  if (IGNORED_FIELDS.has(generic)) return;
  if (typeof a === 'number' && typeof b === 'number') {
    out.numbers++;
    if (a !== b && !(Number.isNaN(a) && Number.isNaN(b))) out.diff(generic, where, a, b, Math.abs(a - b));
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) out.diff(generic + '.length', where, a.length, b.length, null);
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      // Keep the component index of fixed-size numeric tuples (rects, matrices) in the field name.
      const numericTuple = typeof a[i] === 'number' && a.length <= 6;
      deepCompare(a[i], b[i], `${where}[${i}]`, numericTuple ? `${generic}[${i}]` : `${generic}[]`, out);
    }
    return;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const g = generic ? `${generic}.${key}` : key;
      const w = where ? `${where}.${key}` : key;
      if (!(key in a) || !(key in b)) {
        if (!IGNORED_FIELDS.has(g)) out.diff(g, w, key in a ? '(present)' : '(absent)', key in b ? '(present)' : '(absent)', null);
        continue;
      }
      deepCompare(a[key], b[key], w, g, out);
    }
    return;
  }
  out.values++;
  if (a !== b) out.diff(generic, where, a, b, null);
}

{
  const forkPaths = readJson(path.join(forkDir, 'paths.json'));
  const refPaths = readJson(path.join(refDir, 'paths.json'));
  const samePathTable = forkPaths.length === refPaths.length && forkPaths.every((d, i) => d === refPaths[i]);
  const fields = new Map(); // generic field -> { count, pages:Set, maxDeviation, example }
  const totals = { numbers: 0, values: 0, lines: 0, items: 0, headers: 0 };
  const differingPages = new Set();
  const bgImages = { fork: new Set(), reference: new Set() };
  let maxDeviation = 0;
  let missing = 0;
  for (const n of pageNumbers) {
    const fa = path.join(forkDir, 'pages', `${pageId(n)}.json`);
    const fb = path.join(refDir, 'pages', `${pageId(n)}.json`);
    if (!fs.existsSync(fa) || !fs.existsSync(fb)) { missing++; differingPages.add(n); continue; }
    const a = readJson(fa);
    const b = readJson(fb);
    if (!samePathTable) {
      // Path indices are per capture; compare the path data itself instead.
      const resolve = (page, table) => {
        for (const line of page.lines) {
          for (const item of line.svg ? line.svg.items : []) {
            if (item.k === 'p') item.p = table[item.p];
            if (item.k === 'aya') item.parts.forEach((part) => { part.p = table[part.p]; });
          }
        }
      };
      resolve(a, forkPaths);
      resolve(b, refPaths);
    }
    for (const [page, set] of [[a, bgImages.fork], [b, bgImages.reference]]) {
      for (const line of page.lines) if (line.sura) set.add(line.sura.bg.image.replace(/^url\("(.*)"\)$/, '$1').replace(/^https?:\/\/[^/]+/, ''));
    }
    totals.lines += b.lines.length;
    for (const line of b.lines) { if (line.svg) totals.items += line.svg.items.length; if (line.sura) totals.headers++; }
    const out = {
      numbers: 0,
      values: 0,
      diff(generic, where, x, y, deviation) {
        differingPages.add(n);
        let f = fields.get(generic);
        if (!f) { f = { count: 0, pages: new Set(), maxDeviation: null, example: null }; fields.set(generic, f); }
        f.count++;
        f.pages.add(n);
        if (deviation !== null && (f.maxDeviation === null || deviation > f.maxDeviation)) {
          f.maxDeviation = deviation;
          f.example = { page: n, where, fork: x, reference: y };
        } else if (f.example === null) {
          f.example = { page: n, where, fork: typeof x === 'string' ? x.slice(0, 200) : x, reference: typeof y === 'string' ? y.slice(0, 200) : y };
        }
        if (deviation !== null && deviation > maxDeviation) maxDeviation = deviation;
      },
    };
    deepCompare(a, b, '', '', out);
    totals.numbers += out.numbers;
    totals.values += out.values;
  }
  report.layout = {
    compared: pageNumbers.length - missing,
    equal: pageNumbers.length - differingPages.size,
    differingPages: [...differingPages].sort((x, y) => x - y),
    maxNumericDeviation: maxDeviation,
    numbersCompared: totals.numbers,
    otherValuesCompared: totals.values,
    lines: totals.lines,
    svgItems: totals.items,
    headerLines: totals.headers,
    pathTable: { fork: forkPaths.length, reference: refPaths.length, identical: samePathTable },
    ignoredFields: [...IGNORED_FIELDS],
    ayaframeUrls: { fork: [...bgImages.fork], reference: [...bgImages.reference] },
    differingFields: [...fields.entries()].map(([field, f]) => ({ field, count: f.count, pages: f.pages.size, maxDeviation: f.maxDeviation, example: f.example })),
  };
  if (differingPages.size) failures.push(`(b) layout: ${differingPages.size} page(s) differ in ${fields.size} field(s), max numeric deviation ${maxDeviation}`);
  if (!samePathTable) notes.push('paths.json differs between the captures (order or content); path data was compared by value');
}

// --- (c) screenshots ----------------------------------------------------------------------

/** Minimal PNG decoder: 8-bit greyscale / RGB / RGBA (+alpha variants), non-interlaced. Returns RGBA. */
function decodePng(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47 || buffer.readUInt32BE(4) !== 0x0d0a1a0a) throw new Error('not a PNG');
  let offset = 8;
  let width = 0, height = 0, bitDepth = 0, colourType = 0, interlace = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); bitDepth = data[8]; colourType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colourType];
  if (bitDepth !== 8 || !channels || interlace !== 0) throw new Error(`unsupported PNG (bit depth ${bitDepth}, colour type ${colourType}, interlace ${interlace})`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? pixels[dst + x - channels] : 0;
      const up = y > 0 ? pixels[dst + x - stride] : 0;
      const upLeft = y > 0 && x >= channels ? pixels[dst + x - stride - channels] : 0;
      let value = raw[src + x];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      } else if (filter !== 0) throw new Error('bad PNG filter ' + filter);
      pixels[dst + x] = value & 0xff;
    }
  }
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += channels) {
    const grey = channels <= 2;
    rgba[i * 4] = pixels[j];
    rgba[i * 4 + 1] = grey ? pixels[j] : pixels[j + 1];
    rgba[i * 4 + 2] = grey ? pixels[j] : pixels[j + 2];
    rgba[i * 4 + 3] = channels === 4 ? pixels[j + 3] : channels === 2 ? pixels[j + 1] : 255;
  }
  return { width, height, rgba };
}

{
  const forkShots = path.join(forkDir, 'shots');
  const refShots = path.join(refDir, 'shots');
  if (!fs.existsSync(forkShots) || !fs.existsSync(refShots)) {
    report.pixels = { skipped: 'no shots/ directory in one of the captures' };
    failures.push('(c) pixels: screenshots missing');
  } else {
    let byteIdentical = 0;
    let pixelIdentical = 0;
    let missing = 0;
    let maxDifference = 0;
    let totalPixels = 0;
    const sizes = new Set();
    const differing = [];
    const clipDiffers = [];
    for (const n of pageNumbers) {
      const fa = path.join(forkShots, `${pageId(n)}.png`);
      const fb = path.join(refShots, `${pageId(n)}.png`);
      if (!fs.existsSync(fa) || !fs.existsSync(fb)) { missing++; continue; }
      const ca = forkManifest.pages[n]?.clip, cb = refManifest.pages[n]?.clip;
      if (ca && cb && (ca.x !== cb.x || ca.y !== cb.y || ca.width !== cb.width || ca.height !== cb.height)) clipDiffers.push({ page: n, fork: ca, reference: cb });
      const a = fs.readFileSync(fa);
      const b = fs.readFileSync(fb);
      // Dimensions from IHDR (bytes 16..24).
      sizes.add(`${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`);
      totalPixels += b.readUInt32BE(16) * b.readUInt32BE(20);
      if (a.equals(b)) { byteIdentical++; pixelIdentical++; continue; }
      const pa = decodePng(a);
      const pb = decodePng(b);
      if (pa.width !== pb.width || pa.height !== pb.height) {
        differing.push({ page: n, reason: `size ${pa.width}x${pa.height} vs ${pb.width}x${pb.height}` });
        continue;
      }
      let differingPixels = 0;
      let pageMax = 0;
      let minX = pa.width, minY = pa.height, maxX = -1, maxY = -1;
      for (let i = 0; i < pa.rgba.length; i += 4) {
        const d = Math.max(Math.abs(pa.rgba[i] - pb.rgba[i]), Math.abs(pa.rgba[i + 1] - pb.rgba[i + 1]), Math.abs(pa.rgba[i + 2] - pb.rgba[i + 2]), Math.abs(pa.rgba[i + 3] - pb.rgba[i + 3]));
        if (d) {
          differingPixels++;
          if (d > pageMax) pageMax = d;
          const x = (i / 4) % pa.width, y = Math.floor(i / 4 / pa.width);
          if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
      if (differingPixels === 0) pixelIdentical++;
      else {
        differing.push({ page: n, differingPixels, maxDifference: pageMax, bbox: [minX, minY, maxX, maxY] });
        if (pageMax > maxDifference) maxDifference = pageMax;
      }
    }
    report.pixels = { compared: pageNumbers.length - missing, missing, byteIdenticalFiles: byteIdentical, pixelIdentical, pagesWithDifferingPixels: differing.length, maxChannelDifference: maxDifference, totalPixels, imageSizes: [...sizes], differing, clipDiffers };
    if (differing.length) failures.push(`(c) pixels: ${differing.length} page(s) have differing pixels (max channel difference ${maxDifference})`);
    if (missing) failures.push(`(c) pixels: ${missing} screenshot(s) missing`);
    if (clipDiffers.length) notes.push(`screenshot clip (window position of the page) differs on ${clipDiffers.length} page(s): ${clipDiffers.slice(0, 10).map((c) => c.page).join(', ')}`);
  }
}

// --- (d) cluster export of the fork ----------------------------------------------------------

{
  const dir = path.join(forkDir, 'lineinfo');
  if (!fs.existsSync(dir)) {
    report.lineinfo = { skipped: 'fork capture has no lineinfo/ directory' };
    notes.push('lineinfo/ not present in the fork capture: cluster export not checked');
  } else {
    const problems = [];
    const totals = { pages: 0, lines: 0, items: 0, glyphPaths: 0, ornaments: 0, sajdaLines: 0, headerLines: 0 };
    for (const n of pageNumbers) {
      const file = path.join(dir, `${pageId(n)}.json`);
      const pageFile = path.join(forkDir, 'pages', `${pageId(n)}.json`);
      if (!fs.existsSync(file)) { problems.push(`page ${n}: lineinfo missing`); continue; }
      if (!fs.existsSync(pageFile)) continue;
      const info = readJson(file);
      const page = readJson(pageFile);
      totals.pages++;
      if (!Array.isArray(info) || info.length !== page.lines.length) { problems.push(`page ${n}: ${info && info.length} lineinfo entries for ${page.lines.length} lines`); continue; }
      page.lines.forEach((line, i) => {
        const entry = info[i];
        const where = `page ${n} line ${i + 1}`;
        if (line.sura) {
          totals.headerLines++;
          if (entry !== null) problems.push(`${where}: header line has line info`);
          return;
        }
        totals.lines++;
        if (!entry || typeof entry.text !== 'string' || !Array.isArray(entry.items)) { problems.push(`${where}: no line info`); return; }
        const items = line.svg.items;
        if (entry.items.length !== items.length) { problems.push(`${where}: ${entry.items.length} items for ${items.length} svg children`); return; }
        let previous = null;
        for (let k = 0; k < items.length; k++) {
          const item = entry.items[k];
          const kind = items[k].k;
          totals.items++;
          if (kind === 'line') {
            totals.sajdaLines++;
            if (item !== null) problems.push(`${where} child ${k}: sajda line has a cluster`);
          } else if (!item || !Number.isInteger(item.c) || !Number.isInteger(item.g) || item.c < 0 || item.c >= entry.text.length) {
            problems.push(`${where} child ${k}: bad item ${JSON.stringify(item)}`);
          } else if (kind === 'aya') {
            totals.ornaments++;
            if (entry.text.charCodeAt(item.c) !== 0x06dd) problems.push(`${where} child ${k}: ornament cluster is not U+06DD`);
          } else {
            totals.glyphPaths++;
            // The digits path that follows an ornament belongs to the same glyph.
            if (previous && previous.kind === 'aya' && (previous.item.c !== item.c || previous.item.g !== item.g)) problems.push(`${where} child ${k}: digits do not share the ornament's glyph`);
          }
          previous = { kind, item };
        }
      });
    }
    report.lineinfo = { ...totals, problems: problems.slice(0, 50), problemCount: problems.length };
    if (problems.length) failures.push(`(d) lineinfo: ${problems.length} problem(s), first: ${problems[0]}`);
  }
}

// --- summary ----------------------------------------------------------------------------------

report.notes = notes;
report.failures = failures;
report.equal = failures.length === 0;
if (options.report) fs.writeFileSync(options.report, JSON.stringify(report, null, 1) + '\n');

const L = report.layout, P = report.pixels, D = report.dom, T = report.lineinfo;
console.log(`fork       ${forkDir}\n           ${report.fork.location}`);
console.log(`reference  ${refDir}\n           ${report.reference.location}`);
console.log(`pages      ${report.pages} (zoom ${refManifest.zoom}, device scale factor ${refManifest.dsf})`);
console.log(`(a) DOM     ${D.equal}/${D.compared} pages with equal normalised innerHTML sha256 (${D.innerHtmlChars} characters)`);
console.log(`(b) layout  ${L.equal}/${L.compared} pages deep-equal; ${L.numbersCompared} numbers + ${L.otherValuesCompared} other values compared over ${L.lines} lines, ${L.svgItems} svg items, ${L.headerLines} header lines; max numeric deviation ${L.maxNumericDeviation}`);
for (const f of L.differingFields.slice(0, 40)) {
  console.log(`      differs: ${f.field}  x${f.count} on ${f.pages} page(s)${f.maxDeviation !== null ? `, max deviation ${f.maxDeviation}` : ''}; e.g. page ${f.example.page} ${f.example.where}: ${JSON.stringify(f.example.fork)} vs ${JSON.stringify(f.example.reference)}`);
}
console.log(`      ignored: ${L.ignoredFields.join(', ')} (ayaframe.svg URL: fork ${JSON.stringify(L.ayaframeUrls.fork)}, reference ${JSON.stringify(L.ayaframeUrls.reference)})`);
if (P.skipped) console.log(`(c) pixels  skipped: ${P.skipped}`);
else {
  console.log(`(c) pixels  ${P.pixelIdentical}/${P.compared} screenshots pixel-identical (${P.byteIdenticalFiles} byte-identical PNG files, ${P.imageSizes.join('/')} px, ${P.totalPixels} pixels); pages with any differing pixel: ${P.pagesWithDifferingPixels}, max channel difference ${P.maxChannelDifference}`);
  for (const d of P.differing.slice(0, 40)) console.log(`      differs: page ${d.page}: ${d.reason ?? `${d.differingPixels} px, max ${d.maxDifference}, bbox ${d.bbox.join(',')}`}`);
}
if (T.skipped) console.log(`(d) text    skipped: ${T.skipped}`);
else console.log(`(d) text    ${T.pages} pages, ${T.lines} text lines, ${T.items} svg children mapped (${T.glyphPaths} glyph paths, ${T.ornaments} ayah ornaments, ${T.sajdaLines} sajda lines), ${T.headerLines} header lines; ${T.problemCount} problem(s)`);
for (const note of notes) console.log(`note: ${note}`);
if (failures.length) {
  console.log('\nNOT EQUAL:');
  for (const failure of failures) console.log('  - ' + failure);
  process.exit(1);
}
console.log('\nEQUAL: the fork reproduces the reference on every page.');
