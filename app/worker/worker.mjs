// The shop on Cloudflare. One Durable Object answers everybody, so the shop's
// transactions wait in one line and never collide.
import { DurableObject } from 'cloudflare:workers';
import { answer, openShop, remind } from '../shop.mjs';

export class Shop extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    openShop({ seed: env.BACKSTUB_SEED, store: ctx.storage, wake: at => ctx.storage.setAlarm(at) });
  }
  /** Set by `wake`, for buyers with a week left to collect. */
  alarm() {
    return remind();
  }
  fetch(q) {
    return answer(q, q.headers.get('cf-connecting-ip') ?? '');
  }
}

export default {
  fetch: (q, env) => env.SHOP.get(env.SHOP.idFromName('shop')).fetch(q),
};
