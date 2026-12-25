// Makes dist/ (the page and the buyer's code) and pages/site/ (both in one file for Cloudflare Pages).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { build } from 'esbuild';
for (const d of ['dist', 'pages/site']) {
  fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d);
}
await build({ entryPoints: ['client.mjs'], bundle: true, minify: true, format: 'esm', outfile: 'dist/live.js' });
fs.copyFileSync('sw.js', 'dist/sw.js');
const v = crypto.createHash('sha256').update(fs.readFileSync('dist/live.js')).digest('hex').slice(0, 16);
const page = fs.readFileSync('index.html', 'utf8');
const live = page.replace(
  '<script>\n{',
  `<script>self.live=1</script><script type="module" src="live.js?v=${v}"></script>\n<script>\n{`,
);
if (live === page) throw new Error('index.html changed: no place for live.js');
fs.writeFileSync(
  'dist/index.html',
  live.replaceAll('CONTRACT_ID', JSON.parse(fs.readFileSync('contract.json')).contract),
);
await build({
  entryPoints: ['pages/_worker.js'],
  bundle: true,
  format: 'esm',
  outfile: 'pages/site/_worker.js',
  loader: { '.html': 'text', '.js': 'js' },
  plugins: [
    {
      name: 'text',
      setup(b) {
        b.onLoad({ filter: /dist\/(live|sw)\.js$/ }, a => ({ contents: fs.readFileSync(a.path), loader: 'text' }));
      },
    },
  ],
});
