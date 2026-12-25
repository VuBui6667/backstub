// The buyer's side, for the browser. It needs no Stellar library and no wallet.
//
// The message to approve is worked out here, from the address and amount on the
// screen. So a server that submits the approval can't point it anywhere else.
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const un = h => Uint8Array.from(h.match(/../g), x => parseInt(x, 16));
const sha = async b => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
const join = (...p) => {
  const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  p.reduce((at, x) => (o.set(x, at), at + x.length), 0);
  return o;
};
const big = (n, len) =>
  un(
    BigInt(n)
      .toString(16)
      .padStart(len * 2, '0'),
  );
const denied = e => (e?.name === 'NotAllowedError' ? new Error('Not approved. Try again when you’re ready.') : e);

/** Makes a passkey for one stub. Keep the result: `key` goes into `open`, `id` finds the passkey again. */
export async function createPasskey({ name, site = 'Backstub', known = [] }) {
  if (!self.PublicKeyCredential) throw new Error('This browser doesn’t support passkeys.');
  const c = await navigator.credentials
    .create({
      publicKey: {
        rp: { name: site },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name, displayName: name },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        excludeCredentials: known.map(k => ({ type: 'public-key', id: un(k.id) })),
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      },
    })
    .catch(e => {
      if (e?.name === 'InvalidStateError') throw new Error('That device is already on this stub. Pick another one.');
      throw denied(e);
    });
  const spki = c.response.getPublicKey?.();
  if (!spki || c.response.getPublicKeyAlgorithm() !== -7)
    throw new Error('This device made a type of passkey we can’t use.');
  return { id: hex(c.rawId), key: hex(spki).slice(-130) };
}

const message = async (tag, { contract, networkPassphrase, stub, nonce }, ...rest) =>
  sha(
    join(
      enc.encode(tag),
      await sha(enc.encode(networkPassphrase)),
      enc.encode(contract),
      un(stub),
      big(nonce, 4),
      ...rest,
    ),
  );
/** What the buyer approves to collect: this network, contract, stub, turn, amount and address. */
export const collectMessage = ({ to, amount, ...where }) =>
  message('backstub:collect:v1', where, big(amount, 16), enc.encode(to));
/** What the buyer approves to add a spare device. */
export const addKeyMessage = ({ key, ...where }) => message('backstub:add_key:v1', where, un(key));
/** What the buyer approves to ask for a refund. An amount of 0 takes the request back. */
export const askMessage = async ({ amount, reason = '', note = '', name = '', at, ...where }) =>
  message('backstub:ask:v1', where, await sha(enc.encode(JSON.stringify([String(amount), reason, note, name, at]))));

/** What the buyer approves so that this device gets notifications, when strangers took all the places. */
export const watchMessage = async ({ endpoint, ...where }) =>
  message('backstub:watch:v1', where, await sha(enc.encode(endpoint)));

/**
 * Asks one of the buyer's passkeys to approve a message. `keys` are the stub's keys, as hex.
 * `passkeys` are what createPasskey returned. It can be empty, then the device offers what it has.
 */
export async function approve(message, { keys, passkeys = [] }) {
  const a = await navigator.credentials
    .get({
      publicKey: {
        challenge: message,
        allowCredentials: passkeys.filter(c => keys.includes(c.key)).map(c => ({ type: 'public-key', id: un(c.id) })),
        userVerification: 'required',
      },
    })
    .catch(e => {
      throw denied(e);
    });
  const auth = new Uint8Array(a.response.authenticatorData),
    client = new Uint8Array(a.response.clientDataJSON),
    sig = rawSignature(new Uint8Array(a.response.signature));
  const signed = join(auth, await sha(client));
  for (const [key, k] of keys.entries()) {
    const pub = await crypto.subtle
      .importKey('raw', un(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
      .catch(() => null);
    if (pub && (await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, un(sig), signed)))
      return { key, auth: hex(auth), client: hex(client), sig };
  }
  throw new Error('That passkey isn’t on this stub.');
}

/** Passkeys sign in DER. The contract wants r and s, with the lower of the two possible values for s. */
export function rawSignature(der) {
  const N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
    out = [];
  let i = 2;
  for (let k = 0; k < 2; k++) {
    const len = der[i + 1];
    out.push(BigInt('0x' + hex(der.slice(i + 2, i + 2 + len))));
    i += 2 + len;
  }
  if (out[1] > N / 2n) out[1] = N - out[1];
  return out.map(v => v.toString(16).padStart(64, '0')).join('');
}
