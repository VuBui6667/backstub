// Requests for a refund. Buyers send them from their stub, signed by their passkey. The
// seller reads them with a pass: a short text that the seller's own account signs.
const enc = new TextEncoder();
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));

export const passText = (seller, until) =>
  `Backstub: read and answer the refund requests of ${seller} until ${until}. This moves no money.`;
/** Stellar accounts sign messages this way (SEP-53), so a signature can't pass for a transaction. */
export const passHash = async (seller, until) =>
  new Uint8Array(
    await crypto.subtle.digest('SHA-256', enc.encode('Stellar Signed Message:\n' + passText(seller, until))),
  );

/** `shop` signs, as in backstub(). `pass` is one from before, so a wallet isn't asked every time. */
export function requestBook({ shop, site = 'https://backstub.pages.dev', pass }) {
  const by = shop.publicKey();
  let made = pass && Date.parse(pass.until) > Date.now() + 6e4 ? Promise.resolve(pass) : null;
  async function sign() {
    const until = new Date(Date.now() + (shop.signTransaction ? 30 * 864e5 : 36e5)).toISOString();
    const signed = shop.signTransaction
      ? await shop.signMessage(passText(by, until))
      : b64(shop.sign(await passHash(by, until)));
    return { until, pass: signed };
  }
  async function getPass() {
    if (made && Date.parse((await made.catch(() => ({}))).until) > Date.now() + 6e4) return made;
    made = sign();
    made.catch(() => (made = null));
    return made;
  }
  async function post(name, body) {
    const r = await fetch(String(site).replace(/\/$/, '') + '/api/' + name, {
      method: 'POST',
      body: JSON.stringify({ ...body, by, ...(await getPass()) }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) made = null;
    if (!r.ok) throw Object.assign(new Error(j.error ?? 'Backstub didn’t answer.'), { status: r.status });
    return j;
  }
  return {
    pass: getPass,
    /** Whether a request can go out without asking the wallet first. */
    hasPass: () => !!made,
    /** Calls one of Backstub's own services with the pass. */
    post,
    /** `state` is open, refunded or declined. Newest first, `size` on a page. `total` counts each state. */
    async requests({ state = 'open', page = 0, size = 20, stub } = {}) {
      const { requests, total, open } = await post('requests', { state, page, size, stub });
      return {
        requests: requests.map(({ id, amount, paid, had, refunded, at, ...r }) => ({
          ...r,
          stub: id,
          amount: BigInt(amount),
          paid: BigInt(paid),
          refunded: BigInt(had) + BigInt(refunded ?? 0),
          at: new Date(at),
        })),
        total,
        open,
      };
    },
    /** The buyer sees the answer on their stub, and can ask again. */
    decline: ({ stub, answer }) => post('decline', { id: stub, answer }),
  };
}
