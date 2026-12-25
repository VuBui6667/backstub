// Makes pages/site/: the page, the buyer's code, and what Cloudflare Pages needs.
import fs from 'node:fs';
import { build } from 'esbuild';
fs.rmSync('pages/site', { recursive: true, force: true });
fs.mkdirSync('pages/site');
await build({ entryPoints: ['client.mjs'], bundle: true, minify: true, format: 'esm', outfile: 'pages/site/live.js' });
const page = fs.readFileSync('index.html', 'utf8');
const live = page.replace('<script>{', '<script>self.live=1</script><script type="module" src="live.js"></script>\n<script>{');
if (live === page) throw new Error('index.html changed: no place for live.js');
fs.writeFileSync('pages/site/index.html', live);
for (const f of ['_worker.js', '_headers']) fs.copyFileSync('pages/' + f, 'pages/site/' + f);
// Without this, Pages answers every wrong address with the home page.
fs.writeFileSync('pages/site/404.html', '<!DOCTYPE html><meta charset="utf-8"><title>Backstub</title><p>There’s nothing here. <a href="/">Go to Backstub</a></p>');
