import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dist = path.join(root, 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version ?? '0.0.0';
const apiOrigin = process.env.API_ORIGIN || 'https://api.deepseek.com';
const markdownWorker = (await build({
  absWorkingDir: root,
  entryPoints: ['src/services/markdown/parse.worker.ts'],
  bundle: true,
  format: 'iife',
  platform: 'neutral',
  minify: true,
  target: 'es2020',
  write: false,
})).outputFiles[0].text;

fs.rmSync(dist, { recursive: true, force: true });

const result = await build({
  absWorkingDir: root,
  entryPoints: ['src/main.tsx'],
  outdir: 'dist',
  bundle: true,
  splitting: true,
  format: 'esm',
  target: ['chrome105', 'edge105', 'safari16', 'firefox110'],
  jsx: 'automatic',
  minify: true,
  sourcemap: false,
  metafile: true,
  define: {
    __API_ORIGIN__: JSON.stringify(apiOrigin),
    __MARKDOWN_WORKER_SOURCE__: JSON.stringify(markdownWorker),
  },
  loader: {
    '.module.css': 'local-css',
    '.css': 'css',
    '.woff2': 'file',
    '.woff': 'file',
    '.ttf': 'file',
    '.png': 'file',
    '.jpg': 'file',
    '.jpeg': 'file',
    '.gif': 'file',
    '.svg': 'file',
    '.webp': 'file',
  },
  entryNames: 'static/js/[name]-[hash]',
  chunkNames: 'static/js/async/[name]-[hash]',
  assetNames: 'static/media/[name]-[hash]',
  logLevel: 'warning',
});

const outputs = result.metafile.outputs;
const entryKey = Object.keys(outputs).find(
  (k) => outputs[k].entryPoint === 'src/main.tsx' && k.endsWith('.js')
);
if (!entryKey) throw new Error('entry chunk not found in metafile');
const entryUrl = entryKey.replace(/^dist[\\/]/, '').replace(/\\/g, '/');

const cssKey = Object.keys(outputs).find(
  (k) => k.endsWith('.css') && !k.includes('/async/')
);
const cssUrl = cssKey ? cssKey.replace(/^dist[\\/]/, '').replace(/\\/g, '/') : null;

let html = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
html = html.replace(
  '</head>',
  `  <meta name="application-version" content="${version}" />\n  </head>`
);
html = html.replace(
  '</body>',
  `${cssUrl ? `    <link rel="stylesheet" href="./${cssUrl}" />\n` : ''}    <script type="module" defer src="./${entryUrl}"></script>\n  </body>`
);
fs.writeFileSync(path.join(dist, 'index.html'), html, 'utf8');

const license = path.join(root, 'LICENSE');
if (fs.existsSync(license)) fs.copyFileSync(license, path.join(dist, 'LICENSE'));

const files = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else files.push(path.relative(dist, p).replace(/\\/g, '/'));
  }
};
walk(dist);
console.log('BUILD OK version=' + version);
console.log('entry=' + entryUrl);
console.log('files=' + files.length);
for (const f of files) console.log('  ' + f);
