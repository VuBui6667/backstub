// Runs the demo on your own computer: the site that build.mjs made, and the shop.
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { safe } from './headers.mjs';
import { openShop } from './shop.mjs';
import { LIVE } from './net.mjs';

const at = p => new URL(p, import.meta.url);
// The shop's test accounts come from a seed, from setup.mjs, or are made up on the first start.
const mine = at('.seed.local');
if (!process.env.BACKSTUB_SEED && !fs.existsSync(at('.accounts.json')) && !fs.existsSync(mine))
  fs.writeFileSync(mine, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
const from = process.env.BACKSTUB_SEED
  ? { seed: process.env.BACKSTUB_SEED }
  : fs.existsSync(at('.accounts.json'))
    ? { accounts: JSON.parse(fs.readFileSync(at('.accounts.json'))) }
    : { seed: fs.readFileSync(mine, 'utf8').trim() };
export const shop = openShop(from),
  live = openShop({ ...from, net: LIVE });

const images = {
  '/icon.png': ['web/img/icon.png', 'image/png'],
  '/geist.woff2': ['web/fonts/geist.woff2', 'font/woff2'],
  '/geist-mono.woff2': ['web/fonts/geist-mono.woff2', 'font/woff2'],
};
for (const k of ['home', 'desk', 'stub', 'pay']) images[`/og-${k}.jpg`] = [`web/img/og-${k}.jpg`, 'image/jpeg'];
const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/home.js': ['home.js', 'text/javascript'],
  '/sw.js': ['sw.js', 'text/javascript'],
  '/save': ['save.html', 'text/html; charset=utf-8'],
  '/pay.js': ['pay.js', 'text/javascript'],
  '/stub': ['stub.html', 'text/html; charset=utf-8'],
  '/ask': ['stub.html', 'text/html; charset=utf-8'],
  '/stub.js': ['stub.js', 'text/javascript'],
  '/save.js': ['save.js', 'text/javascript'],
  '/pay': ['pay.html', 'text/html; charset=utf-8'],
  '/desk': ['desk.html', 'text/html; charset=utf-8'],
  '/desk.js': ['desk.js', 'text/javascript'],
};
export const server = http.createServer(async (q, r) => {
  const url = new URL(q.url, 'http://localhost'),
    real = url.pathname.startsWith('/live/');
  if (url.pathname === '/desk' && !url.searchParams.has('test'))
    return r.writeHead(302, { location: '/live/desk' }).end();
  if (real) url.pathname = url.pathname.slice(5);
  const file = q.method === 'GET' && Object.hasOwn(files, url.pathname) && files[url.pathname];
  if (file)
    return r
      .writeHead(200, { ...safe, 'content-type': file[1], 'cache-control': 'no-cache' })
      .end(fs.readFileSync(at('dist/' + file[0])));
  if (Object.hasOwn(images, url.pathname)) {
    const [from, type] = images[url.pathname];
    return r.writeHead(200, { 'content-type': type }).end(fs.readFileSync(at(from)));
  }
  let body = '';
  for await (const c of q) if (body.length <= 20000) body += c; // read to the end, or the caller gets no answer
  const a = await (real ? live : shop).answer(
    new Request(url, { method: q.method, body: body || undefined }),
    q.socket.remoteAddress,
  );
  r.writeHead(a.status, Object.fromEntries(a.headers)).end(await a.text());
});
if (process.argv[1]?.endsWith('server.mjs')) {
  server.listen(process.env.PORT ?? 4180, () => console.log('Backstub on http://localhost:' + server.address().port));
  shop.prepared().then(
    () => console.log('Accounts ready'),
    () => {},
  );
}
