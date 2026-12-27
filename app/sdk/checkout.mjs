// For an app's own checkout page. Backstub's page does the passkey part, because a
// passkey belongs to one website, and this is the site where the buyer collects.
const SITE = 'https://backstub.pages.dev';
const at = (site, path) => String(site).replace(/\/$/, '') + path;

/** Opens one of Backstub's pages in a small window, tells it what it's for, and waits for its answer. */
function ask(path, what, site, gone) {
  const home = new URL(site).origin,
    w = window.open(at(site, path), 'backstub', 'popup,width=440,height=728');
  if (!w) return Promise.reject(new Error('The browser blocked the window. Allow pop-ups and try again.'));
  return new Promise((ok, no) => {
    const end = (f, x) => {
      removeEventListener('message', hear);
      clearInterval(watch);
      f(x);
    };
    const hear = e => {
      if (e.origin !== home || e.source !== w) return;
      if (e.data?.backstub === 'ready') w.postMessage({ backstub: 'go', ...what }, home);
      if (e.data?.backstub === 'done') end(ok, e.data);
    };
    const watch = setInterval(() => w.closed && end(no, new Error(gone)), 500);
    addEventListener('message', hear);
  });
}
/**
 * The buyer saves a stub with their device. Call it right from a click, or the browser blocks the
 * window. `paid` is shown there if you give it. Returns the public key to open the stub with.
 */
export const saveStub = ({ name, paid, site = SITE }) =>
  ask(
    '/save',
    { name: String(name), paid: paid === undefined ? undefined : String(paid) },
    site,
    'The window was closed before the stub was saved.',
  ).then(({ key }) => ({ key }));

/** The buyer asks for a refund. Call it right from a click. Your server reads it with `requests()`. */
export const requestRefund = ({ stub, name = '', site = SITE }) =>
  ask('/ask?stub=' + stub, { name: String(name) }, site, 'The window was closed before the request was sent.').then(
    () => {},
  );

/** Where the buyer sees and collects their refund. Put it in the order confirmation. */
export const stubLink = (stub, site = SITE) => at(site, '/stub?stub=' + stub);

/** Tells Backstub to look at a stub you refunded, so it can notify the buyer. It reads the amount from Stellar. */
export async function notifyBuyer(stub, site = SITE) {
  const r = await fetch(at(site, '/api/refunded'), { method: 'POST', body: JSON.stringify({ id: stub }) });
  if (!r.ok) throw new Error('Backstub didn’t answer.');
}
