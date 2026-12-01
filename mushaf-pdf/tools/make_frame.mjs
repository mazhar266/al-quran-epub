// Render the sura-header frame exactly as the site's CSS does
//   .linesuran { background: url(ayaframe.svg) top / contain no-repeat content-box; }
// and let Chromium itself convert it to vector PDF (gradients become PDF
// shadings).  The resulting one-page PDF is imported into the mushaf PDF as a
// Form XObject, so the frame is Chromium's own rendering of the site's SVG.
//
//   node make_frame.mjs <ayaframe.svg> <out.pdf> [boxWidthPx=972] [boxHeightPx=108]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { startServer } from './serve.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const [svgPath, outPdf, wArg, hArg] = process.argv.slice(2);
const W = Number(wArg || 972), H = Number(hArg || 108);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dkframe-'));
fs.copyFileSync(svgPath, path.join(dir, 'ayaframe.svg'));
fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><style>
@page { size: ${W}px ${H}px; margin: 0; }
html, body { margin: 0; padding: 0; }
.linesuran {
  width: ${W}px; height: ${H}px;
  text-align: center;
  background: url(ayaframe.svg);
  background-position: top;
  background-repeat: no-repeat;
  background-size: contain;
  background-origin: content-box;
  background-clip: content-box;
  box-sizing: content-box;
}
</style></head><body><div class="linesuran"></div></body></html>`);

const { server, port } = await startServer(dir, 0, { spaFallback: false });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H } });
await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
const info = await page.evaluate(() => {
  const el = document.querySelector('.linesuran');
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return { rect: [r.left, r.top, r.width, r.height], bg: [cs.backgroundImage.replace(/http:\/\/[^/]+/, ''), cs.backgroundSize, cs.backgroundPosition, cs.backgroundRepeat, cs.backgroundOrigin, cs.backgroundClip] };
});
await page.pdf({ path: outPdf, width: `${W}px`, height: `${H}px`, printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 }, pageRanges: '1' });
await page.screenshot({ path: outPdf.replace(/\.pdf$/, '.png') });
console.log(JSON.stringify({ W, H, ...info }));
await browser.close();
server.close();
fs.rmSync(dir, { recursive: true, force: true });
