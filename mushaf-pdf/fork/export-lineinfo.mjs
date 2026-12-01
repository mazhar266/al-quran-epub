// Dumps the fork's cluster export (window.__forkLineInfo, see src/line-info.ts)
// for a page range, as input for an optional PDF text layer.
//
//   node fork/export-lineinfo.mjs --out <dir> [--root fork/dist] [--from 1] [--to 604] [--zoom 4]
//
// Writes <dir>/lineinfo/NNN.json: one entry per line of page NNN; null for a
// sura-header line, otherwise { text, items } with items[k] = { c, g } (cluster
// = UTF-16 index into text, glyph id) for the k-th child of the line's
// <svg><g>, or null for the sajda <line>. Pass a capture directory written by
// tools/capture.mjs as --out and verify-fork.mjs cross-checks the two.
//
// Every page is also checked in the browser against the DOM it describes
// (child count and element kind per item); the run fails on any mismatch.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startServer } from '../tools/serve.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));

const args = { root: path.join(here, 'dist'), from: 1, to: 604, zoom: '4' };
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i];
  if (key.startsWith('--')) args[key.slice(2)] = process.argv[++i];
}
if (!args.out) { console.error('--out is required'); process.exit(2); }
const outDir = path.join(args.out, 'lineinfo');
fs.mkdirSync(outDir, { recursive: true });

const { server, port } = await startServer(args.root, 0, { spaFallback: true });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 1800 }, serviceWorkers: 'block', locale: 'en-US' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text().slice(0, 500)); });

await page.goto(`http://127.0.0.1:${port}/?scale=${parseFloat(args.zoom)}`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__forkReady === true, null, { timeout: 120000 });

const totals = { pages: 0, lines: 0, headerLines: 0, items: 0 };
const t0 = Date.now();
for (let n = +args.from; n <= +args.to; n++) {
  await page.evaluate((n) => {
    const el = document.querySelectorAll('#viewer .page')[n - 1];
    document.getElementById('viewerContainer').scrollTop = el.offsetTop;
  }, n);
  await page.waitForFunction((n) => document.querySelectorAll('#viewer .page')[n - 1].children.length > 0, n, { timeout: 60000 });
  const result = await page.evaluate((n) => {
    const info = window.__forkLineInfo(n);
    const lines = [...document.querySelectorAll('#viewer .page')[n - 1].children];
    const problems = [];
    if (!info || info.length !== lines.length) return { info, problems: [`${info ? info.length : 'no'} line info entries for ${lines.length} lines`] };
    lines.forEach((line, i) => {
      const group = line.querySelector(':scope > svg > g');
      const entry = info[i];
      if (!group) { if (entry !== null) problems.push(`line ${i + 1}: header line has line info`); return; }
      if (!entry || entry.items.length !== group.children.length) { problems.push(`line ${i + 1}: ${entry ? entry.items.length : 'no'} items for ${group.children.length} svg children`); return; }
      for (let k = 0; k < entry.items.length; k++) {
        const tag = group.children[k].localName;
        const item = entry.items[k];
        const ok = tag === 'line' ? item === null
          : tag === 'g' ? item && entry.text.charCodeAt(item.c) === 0x06dd
          : tag === 'path' && item && item.c >= 0 && item.c < entry.text.length;
        if (!ok) problems.push(`line ${i + 1} child ${k} <${tag}>: ${JSON.stringify(item)}`);
      }
    });
    return { info, problems, recorderErrors: window.__forkLineInfoErrors.slice() };
  }, n);
  if (result.problems.length || (result.recorderErrors && result.recorderErrors.length)) {
    console.error(`page ${n}: ` + [...result.problems, ...(result.recorderErrors || [])].slice(0, 5).join('; '));
    process.exitCode = 1;
    break;
  }
  fs.writeFileSync(path.join(outDir, `${String(n).padStart(3, '0')}.json`), JSON.stringify(result.info));
  totals.pages++;
  for (const entry of result.info) {
    if (entry === null) totals.headerLines++;
    else { totals.lines++; totals.items += entry.items.length; }
  }
  if (n % 100 === 0 || n === +args.to) console.log(`page ${n}/${args.to} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}
if (errors.length) { console.error(errors.slice(0, 5).join('\n')); process.exitCode = 1; }
console.log(`${process.exitCode ? 'FAILED' : 'done'}: ${totals.pages} pages, ${totals.lines} text lines, ${totals.headerLines} header lines, ${totals.items} svg children -> ${outDir}`);
await browser.close();
server.close();
