// Runs the demo on your own computer: the site that build.mjs made, and the shop.
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { answer, openShop, prepared } from './shop.mjs';

const at = p => new URL(p, import.meta.url);
// The shop's test accounts come from a seed, from setup.mjs, or are made up on the first start.
const mine = at('.seed.local');
if (!process.env.BACKSTUB_SEED && !fs.existsSync(at('.accounts.json')) && !fs.existsSync(mine))
  fs.writeFileSync(mine, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
openShop(
  process.env.BACKSTUB_SEED
    ? { seed: process.env.BACKSTUB_SEED }
    : fs.existsSync(at('.accounts.json'))
      ? { accounts: JSON.parse(fs.readFileSync(at('.accounts.json'))) }
      : { seed: fs.readFileSync(mine, 'utf8').trim() },
);

const images = { '/icon.png': 1, '/og-home.jpg': 1, '/og-desk.jpg': 1, '/og-stub.jpg': 1, '/og-pay.jpg': 1 };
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
    file = q.method === 'GET' && Object.hasOwn(files, url.pathname) && files[url.pathname];
  if (file)
    return r
      .writeHead(200, { 'content-type': file[1], 'cache-control': 'no-cache' })
      .end(fs.readFileSync(at('dist/' + file[0])));
  if (Object.hasOwn(images, url.pathname))
    return r
      .writeHead(200, { 'content-type': url.pathname.endsWith('png') ? 'image/png' : 'image/jpeg' })
      .end(fs.readFileSync(at('web/img' + url.pathname)));
  let body = '';
  for await (const c of q) if (body.length <= 20000) body += c; // read to the end, or the caller gets no answer
  const a = await answer(new Request(url, { method: q.method, body: body || undefined }), q.socket.remoteAddress);
  r.writeHead(a.status, Object.fromEntries(a.headers)).end(await a.text());
});
if (process.argv[1]?.endsWith('server.mjs')) {
  server.listen(process.env.PORT ?? 4180, () => console.log('Backstub on http://localhost:' + server.address().port));
  prepared().then(
    () => console.log('Accounts ready'),
    () => {},
  );
}
