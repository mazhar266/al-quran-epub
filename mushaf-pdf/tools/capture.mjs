// Capture the laid-out mushaf pages from a running copy of the site.
//
//   node capture.mjs --target upstream --root <angular dist/browser dir> --out <dir>
//   node capture.mjs --target fork     --root <fork dist dir>            --out <dir>
//   node capture.mjs --target upstream --url https://digitalkhatt.org    --out <dir>
//
// Options: --from N --to N (page range, default 1..604), --dsf N (device scale
// factor of the ground-truth screenshots, default 2), --no-shots, --zoom 4,
// --layout a5 (fork only, selects the reflowed reader layout).
//
// Output: <out>/pages/NNN.json (layout of one page, see capture-lib.js),
//         <out>/shots/NNN.png  (screenshot of the white page box),
//         <out>/paths.json     (table of unique SVG path strings),
//         <out>/manifest.json  (per-page innerHTML sha256, sizes, settings).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const a = { target: 'upstream', from: 1, to: 604, dsf: 2, shots: true, zoom: '4', html: false };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--no-shots') a.shots = false;
    else if (k === '--html') a.html = true;
    else if (k.startsWith('--')) a[k.slice(2)] = argv[++i];
  }
  a.from = +a.from; a.to = +a.to; a.dsf = +a.dsf;
  return a;
}

const args = parseArgs(process.argv);
if (!args.out) { console.error('--out is required'); process.exit(2); }
fs.mkdirSync(path.join(args.out, 'pages'), { recursive: true });
if (args.shots) fs.mkdirSync(path.join(args.out, 'shots'), { recursive: true });
if (args.html) fs.mkdirSync(path.join(args.out, 'html'), { recursive: true });

let server = null;
let baseUrl = args.url;
if (!baseUrl) {
  const s = await startServer(args.root, 0, { spaFallback: true });
  server = s.server;
  baseUrl = `http://127.0.0.1:${s.port}`;
}

// The live site is reached through the session's HTTPS proxy when one is configured.
const proxyUrl = args.url && !/^https?:\/\/(127\.0\.0\.1|localhost)/.test(args.url) ? (process.env.HTTPS_PROXY || process.env.https_proxy) : null;
const browser = await chromium.launch({
  args: ['--font-render-hinting=none'], // Use fractional advances for vector surah titles.
  ...(proxyUrl ? { proxy: { server: proxyUrl } } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1400, height: 1800 },
  deviceScaleFactor: args.dsf,
  serviceWorkers: 'block',
  locale: 'en-US',
});
const page = await context.newPage();
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push('console.error: ' + m.text().slice(0, 500)); });

const zoomScale = parseFloat(args.zoom);
const expectedWidth = Math.floor(255 * zoomScale);

if (args.target === 'upstream') {
  await page.goto(baseUrl + '/digitalmushaf', { waitUntil: 'load' });
  await page.waitForFunction(() => {
    const pages = document.querySelectorAll('#viewer .page');
    return pages.length >= 604 && pages[0].children.length > 0;
  }, null, { timeout: 120000 });
  // Use the site's own zoom control (the "400 %" preset => scale 4).
  await page.locator('mat-select').click();
  await page.getByRole('option', { name: `${zoomScale * 100} %`, exact: true }).click();
  await page.waitForFunction((w) => {
    const p = document.querySelector('#viewer .page');
    return p && p.style.width === w + 'px';
  }, expectedWidth, { timeout: 30000 });
} else if (args.target === 'fork') {
  await page.goto(baseUrl + `/?scale=${zoomScale}&layout=${args.layout || 'original'}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__forkReady === true, null, { timeout: 120000 });
} else {
  throw new Error('unknown target ' + args.target);
}

await page.addScriptTag({ path: path.join(here, 'capture-lib.js') });
await page.evaluate(() => { window.__dkPaths = new Map(); });

const meta = await page.evaluate(() => ({
  userAgent: navigator.userAgent,
  location: location.href,
  devicePixelRatio: window.devicePixelRatio,
  pageCount: document.querySelectorAll('#viewer .page').length,
  hostClass: document.querySelector('app-medina-component')?.className ?? null,
  fonts: [...document.fonts].map((f) => `${f.family}|${f.status}`),
}));

const manifest = { target: args.target, baseUrl: args.url ? args.url : '(local build)', zoom: zoomScale, dsf: args.dsf, meta, pages: {} };
const t0 = Date.now();

for (let n = args.from; n <= args.to; n++) {
  // Bring page n into view; the site renders visible pages on scroll.
  await page.evaluate((n) => {
    const el = document.querySelectorAll('#viewer .page')[n - 1];
    const vc = document.getElementById('viewerContainer');
    vc.scrollTop = el.offsetTop;
  }, n);
  await page.waitForFunction((n) => {
    const el = document.querySelectorAll('#viewer .page')[n - 1];
    return el.children.length > 0;
  }, n, { timeout: 60000 });
  // Let layout/paint settle (two frames).
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  const result = await page.evaluate(async (n) => {
    const el = document.querySelectorAll('#viewer .page')[n - 1];
    const cap = window.__dk.capturePage(el, window.__dkPaths);
    const html = el.innerHTML;
    const r = el.getBoundingClientRect();
    // Angular adds a build-specific style-scoping attribute (_ngcontent-ng-cNNN) to
    // the cloned ayah ornaments; it changes with every build of the site and does not
    // affect rendering, so a normalised hash without it is recorded as well.
    const norm = html.replace(/ _ng(content|host)-[a-z0-9-]+=""/g, '');
    return { cap, html, hash: await window.__dk.sha256(html), normHash: await window.__dk.sha256(norm), normLength: norm.length, clip: { x: r.left + el.clientLeft, y: r.top + el.clientTop, width: el.clientWidth, height: el.clientHeight } };
  }, n);

  const id = String(n).padStart(3, '0');
  result.cap.page = n;
  fs.writeFileSync(path.join(args.out, 'pages', `${id}.json`), JSON.stringify(result.cap));
  if (args.html) fs.writeFileSync(path.join(args.out, 'html', `${id}.html.gz`), zlib.gzipSync(result.html));
  if (args.shots) {
    await page.screenshot({ path: path.join(args.out, 'shots', `${id}.png`), clip: result.clip });
  }
  // Re-check that the page is still fully rendered after the screenshot.
  const still = await page.evaluate(async (n) => {
    const el = document.querySelectorAll('#viewer .page')[n - 1];
    return window.__dk.sha256(el.innerHTML);
  }, n);
  if (still !== result.hash) throw new Error(`page ${n} changed during capture`);
  manifest.pages[n] = { sha256: result.hash, normSha256: result.normHash, normLength: result.normLength, htmlLength: result.html.length, lines: result.cap.lines.length, clip: result.clip };
  if (n % 25 === 0 || n === args.to) console.log(`page ${n}/${args.to} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}

const paths = await page.evaluate(() => [...window.__dkPaths.keys()]);
fs.writeFileSync(path.join(args.out, 'paths.json'), JSON.stringify(paths));
manifest.pathCount = paths.length;
manifest.consoleErrors = consoleErrors;
fs.writeFileSync(path.join(args.out, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log(`done: ${args.to - args.from + 1} pages, ${paths.length} unique paths, ${consoleErrors.length} console errors`);
await browser.close();
if (server) server.close();
