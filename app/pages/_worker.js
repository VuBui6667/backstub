// The site. Everything under /api goes to the shop, a Worker without an address of its own.
import page from '../dist/index.html';
import live from '../dist/live.js';
import sw from '../dist/sw.js';

const safe = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
};
export default {
  fetch(q, env) {
    const { pathname: path, search } = new URL(q.url);
    if (path.startsWith('/api/')) return env.SHOP.fetch(q);
    if (path === '/')
      return new Response(page, {
        headers: { ...safe, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' },
      });
    if (path === '/live.js') {
      // Its address changes with its content, so browsers can keep it. While a new
      // version spreads, the new page can still reach the old Worker. Don't keep that.
      const ours = page.includes(`"live.js${search}"`);
      return new Response(live, {
        headers: {
          ...safe,
          'content-type': 'text/javascript; charset=utf-8',
          'cache-control': ours ? 'public, max-age=31536000, immutable' : 'no-store',
        },
      });
    }
    if (path === '/sw.js')
      return new Response(sw, {
        headers: { ...safe, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' },
      });
    return new Response('There is nothing here.', { status: 404, headers: safe });
  },
};
