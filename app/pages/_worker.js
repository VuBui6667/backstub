// The site. Everything under /api goes to the shop, a Worker without an address of its own.
export default {
  fetch(q, env) {
    return new URL(q.url).pathname.startsWith('/api/') ? env.SHOP.fetch(q) : env.ASSETS.fetch(q);
  },
};
