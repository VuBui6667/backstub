// The site. Everything under /api goes to the shop, a Worker without an address of its own.
import home from '../dist/index.html';
import homeJs from '../dist/home.js';
import pay from '../dist/pay.html';
import payJs from '../dist/pay.js';
import stub from '../dist/stub.html';
import stubJs from '../dist/stub.js';
import icon from '../web/img/icon.png';
import ogHome from '../web/img/og-home.jpg';
import ogDesk from '../web/img/og-desk.jpg';
import ogStub from '../web/img/og-stub.jpg';
import ogPay from '../web/img/og-pay.jpg';
import save from '../dist/save.html';
import saveJs from '../dist/save.js';
import desk from '../dist/desk.html';
import deskJs from '../dist/desk.js';
import geist from '../web/fonts/geist.woff2';
import geistMono from '../web/fonts/geist-mono.woff2';
import { safe } from '../headers.mjs';
import sw from '../dist/sw.js';

const pages = { '/': home, '/save': save, '/pay': pay, '/stub': stub, '/ask': stub, '/desk': desk };
// Everything here is kept for a day.
const images = {
  '/geist.woff2': geist,
  '/geist-mono.woff2': geistMono,
  '/icon.png': icon,
  '/og-home.jpg': ogHome,
  '/og-desk.jpg': ogDesk,
  '/og-stub.jpg': ogStub,
  '/og-pay.jpg': ogPay,
};
const TYPES = { png: 'image/png', jpg: 'image/jpeg', woff2: 'font/woff2' };
const scripts = {
  '/home.js': [homeJs, home],
  '/stub.js': [stubJs, stub],
  '/pay.js': [payJs, pay],
  '/save.js': [saveJs, save],
  '/desk.js': [deskJs, desk],
  '/sw.js': [sw, ''],
};
const answer = (body, type, cache) =>
  new Response(body, { headers: { ...safe, 'content-type': type + '; charset=utf-8', 'cache-control': cache } });
export default {
  fetch(q, env) {
    const { pathname, search } = new URL(q.url);
    if (/^(\/live)?\/api\//.test(pathname)) return env.SHOP.fetch(q);
    // The same pages work with real money under /live/, all but the demo. The Refund Desk opens there.
    if (/^\/live\/?$/.test(pathname) || (pathname === '/desk' && !new URLSearchParams(search).has('test')))
      return new Response(null, { status: 302, headers: { location: '/live/desk' } });
    const path = pathname.replace(/^\/live\//, '/');
    if (Object.hasOwn(pages, path)) return answer(pages[path], 'text/html', 'no-cache');
    if (Object.hasOwn(scripts, path)) {
      // A script's address changes with its content, so browsers can keep it. While a new
      // version spreads, the new page can still reach the old Worker. Don't keep that.
      const [text, page] = scripts[path],
        ours = page.includes(`"${path.slice(1)}${search}"`);
      return answer(text, 'text/javascript', ours ? 'public, max-age=31536000, immutable' : 'no-store');
    }
    if (Object.hasOwn(images, path))
      return new Response(images[path], {
        headers: {
          ...safe,
          'content-type': TYPES[path.split('.').pop()],
          'cache-control': 'public, max-age=86400',
        },
      });
    return new Response('There is nothing here.', { status: 404, headers: safe });
  },
};
