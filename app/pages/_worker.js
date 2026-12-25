// The site. Everything under /api goes to the shop, a Worker without an address of its own.
import page from '../dist/index.html';
import live from '../dist/live.js';

const safe = { 'x-content-type-options': 'nosniff', 'content-security-policy': "frame-ancestors 'none'", 'referrer-policy': 'no-referrer' };
export default {
  fetch(q, env) {
    const path = new URL(q.url).pathname;
    if (path.startsWith('/api/')) return env.SHOP.fetch(q);
    if (path === '/') return new Response(page, { headers: { ...safe, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
    // Its address changes with its content, so browsers can keep it.
    if (path === '/live.js') return new Response(live, { headers: { ...safe, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable' } });
    return new Response('There is nothing here.', { status: 404, headers: safe });
  },
};
