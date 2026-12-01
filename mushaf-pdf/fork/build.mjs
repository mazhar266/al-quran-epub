// Builds the standalone viewer into fork/dist/.
//
//   node fork/build.mjs               verify the vendored upstream files, then build
//   node fork/build.mjs --check-only  only verify upstream/ against upstream/upstream.json
//   node fork/build.mjs --sourcemap   also write dist/bundle.js.map
//
// The vendored upstream TypeScript is bundled unmodified. The four imports that
// only exist inside the Angular application are redirected at build time:
//
//   '@angular/core'                          -> src/stubs/angular-core.ts
//   './hbmedina.component'  (page_view.ts)   -> src/stubs/hbmedina.component.ts  (PageFormat type;
//                                               esbuild erases this type-only import before
//                                               resolving it, the redirect is a safety net)
//   './quran_text_old_madinah',
//   './quran_text_indopak_15' (qurantext.service.ts) -> src/stubs/empty-quran-text.ts
//   'fs', 'path'  (node-only branch of harfbuzzjs/hb.js) -> src/stubs/node-builtin.ts
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const forkDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.dirname(forkDir);
const upstreamDir = path.join(rootDir, 'upstream');
const srcDir = path.join(forkDir, 'src');
const distDir = path.join(forkDir, 'dist');
const args = new Set(process.argv.slice(2));

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// --- 1. the vendored files must be the upstream files, byte for byte ---------

const upstream = JSON.parse(fs.readFileSync(path.join(upstreamDir, 'upstream.json'), 'utf8'));
const problems = [];
for (const entry of [...upstream.files, ...upstream.excerpts]) {
  const file = path.join(upstreamDir, entry.path);
  if (!fs.existsSync(file)) problems.push(`missing: upstream/${entry.path}`);
  else if (sha256(file) !== entry.sha256) problems.push(`modified: upstream/${entry.path}`);
}
if (problems.length) {
  console.error(`upstream/ does not match upstream.json (commit ${upstream.commit}):\n  ` + problems.join('\n  '));
  process.exit(1);
}
console.log(`upstream: ${upstream.files.length} files + ${upstream.excerpts.length} excerpt match ${upstream.repository} @ ${upstream.commit.slice(0, 12)}`);
if (args.has('--check-only')) process.exit(0);

// --- 2. bundle ------------------------------------------------------------------

const { build } = await import('esbuild');

const stub = (name) => path.join(srcDir, 'stubs', name);
const upstreamApp = path.join(upstreamDir, 'ClientApp', 'src', 'app');
const redirects = [
  // [importing file (null = any), import specifier, replacement, optional?]
  [null, '@angular/core', stub('angular-core.ts')],
  [path.join(upstreamApp, 'components', 'hbmedina', 'page_view.ts'), './hbmedina.component', stub('hbmedina.component.ts'), 'optional'],
  [path.join(upstreamApp, 'services', 'qurantext.service.ts'), './quran_text_old_madinah', stub('empty-quran-text.ts')],
  [path.join(upstreamApp, 'services', 'qurantext.service.ts'), './quran_text_indopak_15', stub('empty-quran-text.ts')],
  [path.join(rootDir, 'node_modules', 'harfbuzzjs', 'hb.js'), 'fs', stub('node-builtin.ts')],
  [path.join(rootDir, 'node_modules', 'harfbuzzjs', 'hb.js'), 'path', stub('node-builtin.ts')],
];
const used = new Set();
const redirectPlugin = {
  name: 'fork-redirects',
  setup(b) {
    b.onResolve({ filter: /^(@angular\/core|\.\/hbmedina\.component|\.\/quran_text_old_madinah|\.\/quran_text_indopak_15|fs|path)$/ }, (resolveArgs) => {
      const hit = redirects.find(([importer, specifier]) => specifier === resolveArgs.path && (importer === null || importer === resolveArgs.importer));
      if (!hit) return null;
      used.add(hit);
      return { path: hit[2] };
    });
  },
};

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

const result = await build({
  absWorkingDir: rootDir,
  entryPoints: [path.join(srcDir, 'main.ts')],
  outfile: path.join(distDir, 'bundle.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  charset: 'utf8',
  minify: false,
  sourcemap: args.has('--sourcemap') ? 'linked' : false,
  legalComments: 'inline',
  logLevel: 'warning',
  metafile: true,
  loader: { '.svg': 'text' },
  define: { __UPSTREAM_COMMIT__: JSON.stringify(upstream.commit) },
  // The emit-relevant options of upstream's ClientApp/tsconfig.json.
  tsconfigRaw: { compilerOptions: { target: 'ES2022', experimentalDecorators: true, useDefineForClassFields: false } },
  plugins: [redirectPlugin],
});
const unused = redirects.filter((r) => !used.has(r) && r[3] !== 'optional');
if (unused.length) {
  console.error('redirects that no longer apply (upstream layout changed?):\n  ' + unused.map((r) => `${r[1]} from ${r[0] ?? '*'}`).join('\n  '));
  process.exit(1);
}

// Every upstream source file that went into the bundle must be a vendored, verified one.
const verified = new Set(upstream.files.concat(upstream.excerpts).map((e) => 'upstream/' + e.path));
const bundledUpstream = Object.keys(result.metafile.inputs).filter((input) => input.startsWith('upstream/'));
const strangers = bundledUpstream.filter((input) => !verified.has(input));
if (strangers.length) {
  console.error('bundled files that are not listed in upstream.json:\n  ' + strangers.join('\n  '));
  process.exit(1);
}

// --- 3. static files ----------------------------------------------------------------

const copy = (from, to) => {
  fs.mkdirSync(path.dirname(path.join(distDir, to)), { recursive: true });
  fs.copyFileSync(from, path.join(distDir, to));
};
copy(path.join(srcDir, 'index.html'), 'index.html');
copy(path.join(srcDir, 'viewer.css'), 'viewer.css');
// Same URLs as on the site: the bundled upstream code fetches 'assets/hb.wasm'
// and 'assets/fonts/hb/madina.otf'; viewer.css refers to the other two.
const assets = path.join(upstreamDir, 'ClientApp', 'src', 'assets');
for (const asset of ['hb.wasm', 'ayaframe.svg', 'fonts/hb/madina.otf', 'fonts/digitalkhatt.otf', 'fonts/OFL.txt']) {
  copy(path.join(assets, asset), 'assets/' + asset);
}
copy(path.join(upstreamDir, 'LICENSE'), 'LICENSE.digitalkhatt.txt');
copy(path.join(rootDir, 'node_modules', 'harfbuzzjs', 'LICENSE'), 'LICENSE.harfbuzzjs.txt');
copy(path.join(rootDir, 'node_modules', 'lz-string', 'LICENSE'), 'LICENSE.lz-string.txt');

const listing = [];
const walk = (dir) => {
  for (const name of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, name);
    if (fs.statSync(file).isDirectory()) walk(file);
    else listing.push(`${String(fs.statSync(file).size).padStart(9)}  ${path.relative(distDir, file)}`);
  }
};
walk(distDir);
console.log(`bundled ${bundledUpstream.length} upstream sources + ${Object.keys(result.metafile.inputs).length - bundledUpstream.length} other inputs`);
console.log('fork/dist:\n' + listing.join('\n'));
