// The shop on Cloudflare. One Durable Object answers everybody, so the shop's
// transactions wait in one line and never collide. A second one does the same for real money.
import { DurableObject } from 'cloudflare:workers';
import { openShop } from '../shop.mjs';
import { REAL, TEST } from '../net.mjs';

export class Shop extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.shop = openShop({
      seed: env.BACKSTUB_SEED,
      store: ctx.storage,
      wake: at => ctx.storage.setAlarm(at),
      net: ctx.id.equals(env.SHOP.idFromName('live')) ? REAL : TEST,
    });
  }
  /** Set by `wake`, for buyers with a week left to collect. */
  alarm() {
    return this.shop.remind();
  }
  fetch(q) {
    return this.shop.answer(q, q.headers.get('cf-connecting-ip') ?? '');
  }
}

export default {
  fetch(q, env) {
    const url = new URL(q.url),
      live = url.pathname.startsWith('/live/');
    if (live) url.pathname = url.pathname.slice(5);
    return env.SHOP.get(env.SHOP.idFromName(live ? 'live' : 'shop')).fetch(new Request(url, q));
  },
};
