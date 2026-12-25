// Runs the demo on your own computer: the site that build.mjs made, and the shop.
import http from 'node:http';
import fs from 'node:fs';
import { answer, openShop, prepared } from './shop.mjs';

const at = p => new URL(p, import.meta.url);
const seed = process.env.BACKSTUB_SEED;
openShop(seed ? { seed } : { accounts: JSON.parse(fs.readFileSync(at('.accounts.json'))) });

const files = { '/': ['index.html', 'text/html; charset=utf-8'], '/live.js': ['live.js', 'text/javascript'] };
export const server = http.createServer(async (q, r) => {
  const url = new URL(q.url, 'http://localhost'), file = q.method === 'GET' && Object.hasOwn(files, url.pathname) && files[url.pathname];
  if (file) return r.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-cache' }).end(fs.readFileSync(at('pages/site/' + file[0])));
  let body = '';
  for await (const c of q) if (body.length <= 20000) body += c; // read to the end, or the caller gets no answer
  const a = await answer(new Request(url, { method: q.method, body: body || undefined }), q.socket.remoteAddress);
  r.writeHead(a.status, Object.fromEntries(a.headers)).end(await a.text());
});
if (process.argv[1]?.endsWith('server.mjs')) {
  server.listen(process.env.PORT ?? 4180, () => console.log('Backstub on http://localhost:' + server.address().port));
  prepared().then(() => console.log('Accounts ready'), () => {});
}
