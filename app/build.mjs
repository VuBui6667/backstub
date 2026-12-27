// Makes dist/ (the pages and their code) and pages/site/ (both in one file for Cloudflare Pages).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { build } from 'esbuild';
for (const d of ['dist', 'pages/site']) {
  fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d);
}
fs.copyFileSync('sw.js', 'dist/sw.js');
const part = f => fs.readFileSync('web/' + f, 'utf8').trim();
const { contract } = JSON.parse(fs.readFileSync('contract.json'));
const SITE = 'https://backstub.pages.dev/';
const bundle = async (from, to) => {
  await build({
    entryPoints: [from],
    bundle: true,
    minify: true,
    format: 'esm',
    outfile: to,
    loader: { '.html': 'text' },
    define: { 'process.env.LIVE_REHEARSAL': JSON.stringify(process.env.LIVE_REHEARSAL ?? '') },
  });
  return crypto.createHash('sha256').update(fs.readFileSync(to)).digest('hex').slice(0, 16);
};
// The site's pages share a look. The save page works without the Stellar library, so it
// opens fast. It loads pay.js only when someone pays from there.
const v = {};
for (const js of ['home', 'desk', 'stub', 'save', 'pay']) v[js] = await bundle(`web/${js}.mjs`, `dist/${js}.js`);
const preview = (title, text, image, path) =>
  `<meta name="description" content="${text}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Backstub">
<meta property="og:title" content="${title}"><meta property="og:description" content="${text}">
<meta property="og:image" content="${SITE}og-${image}.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:url" content="${SITE}${path}"><meta name="twitter:card" content="summary_large_image">`;
for (const [name, from, title, text, image] of [
  ['index', 'home', 'Backstub', 'Crypto refunds that reach the buyer, even when they paid from an exchange.', 'home'],
  ['desk', 'desk', 'Refund Desk', 'Take USDC payments, and refund the person who paid.', 'desk'],
  ['stub', 'stub', 'Your refund stub', 'If your order is refunded, the money comes here.', 'stub'],
  ['save', 'save', 'Your refund stub', 'If your order is refunded, the money comes here.', 'stub'],
  ['pay', 'save', 'Pay, with a refund stub', 'Any refund goes to you, not to the exchange.', 'pay'],
])
  fs.writeFileSync(
    `dist/${name}.html`,
    fs
      .readFileSync(`web/${from}.html`, 'utf8')
      .replace('<!--head-->', () => part('head.html'))
      .replace('<!--og-->', () => preview(title, text, image, name === 'index' ? '' : name))
      .replace('<!--title-->', title)
      .replace('/*base*/', () => part('base.css'))
      .replace('/*buyer*/', () => part('buyer.css'))
      .replaceAll('<!--logo-->', () => part('logo.svg.html'))
      .replaceAll('CONTRACT_ID', contract)
      .replace(/"(\w+)\.js"/g, (_, js) => `"${js}.js?v=${v[js]}"`),
  );
// The example app is a site of its own.
const ex = await bundle('example/app.mjs', 'dist/example/app.js');
fs.writeFileSync(
  'dist/example/index.html',
  fs.readFileSync('example/index.html', 'utf8').replace('"app.js"', `"app.js?v=${ex}"`),
);
await build({
  entryPoints: ['pages/_worker.js'],
  bundle: true,
  format: 'esm',
  outfile: 'pages/site/_worker.js',
  loader: { '.html': 'text', '.js': 'js', '.png': 'binary', '.jpg': 'binary', '.woff2': 'binary' },
  plugins: [
    {
      name: 'text',
      setup(b) {
        b.onLoad({ filter: /dist\/\w+\.js$/ }, a => ({ contents: fs.readFileSync(a.path), loader: 'text' }));
      },
    },
  ],
});
