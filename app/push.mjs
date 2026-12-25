// Tells a buyer's device that a refund has come in (Web Push, RFC 8030, 8291 and 8292).
// The message is encrypted for that device, so the browser's push service can't read it.
import crypto from 'node:crypto';

const b64 = b => Buffer.from(b).toString('base64url');
const un64 = s => Buffer.from(s, 'base64url');
// The server calls these addresses, so only the browsers' own push services are allowed.
const SERVICES =
  /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;

/** Checks what a browser sent us. Returns null when it isn't a push subscription. */
export function subscription({ endpoint, p256dh, auth } = {}) {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'https:' || u.port || u.username || !SERVICES.test(u.hostname) || endpoint.length > 800)
      return null;
    if (un64(p256dh).length !== 65 || un64(auth).length !== 16) return null;
    return { endpoint: u.href, p256dh, auth };
  } catch {
    return null;
  }
}

/** The shop's key for push services, made from its seed. */
export function pushKey(seed) {
  const me = crypto.createECDH('prime256v1');
  me.setPrivateKey(crypto.createHmac('sha256', seed).update('backstub:push').digest());
  const pub = me.getPublicKey();
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    d: b64(me.getPrivateKey()),
    x: b64(pub.subarray(1, 33)),
    y: b64(pub.subarray(33)),
  };
  return { public: b64(pub), jwk };
}

export function seal(text, { p256dh, auth }) {
  const mine = crypto.createECDH('prime256v1'),
    from = mine.generateKeys(),
    to = un64(p256dh),
    salt = crypto.randomBytes(16);
  const hkdf = (key, salt, info, n) => Buffer.from(crypto.hkdfSync('sha256', key, salt, info, n));
  const ikm = hkdf(mine.computeSecret(to), un64(auth), Buffer.concat([Buffer.from('WebPush: info\0'), to, from]), 32);
  const c = crypto.createCipheriv(
    'aes-128-gcm',
    hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16),
    hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12),
  );
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  // The 2 marks the end of the only record.
  return Buffer.concat([
    salt,
    size,
    Buffer.from([65]),
    from,
    c.update(text, 'utf8'),
    c.update(Buffer.from([2])),
    c.final(),
    c.getAuthTag(),
  ]);
}

/** Sends one message. False means that device is gone for good. */
export async function ring(to, message, key, site) {
  const { subtle } = crypto.webcrypto;
  const claims = { aud: new URL(to.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 3600, sub: site };
  const head = [{ typ: 'JWT', alg: 'ES256' }, claims].map(x => b64(JSON.stringify(x))).join('.');
  const own = await subtle.importKey('jwk', key.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, own, Buffer.from(head));
  const r = await fetch(to.endpoint, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      authorization: `vapid t=${head}.${b64(sig)}, k=${key.public}`,
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: String(7 * 86400),
      urgency: 'high',
    },
    body: seal(JSON.stringify(message), to),
  });
  if (r.status === 404 || r.status === 410) return false;
  if (!r.ok) throw new Error(`push ${r.status} ${(await r.text()).slice(0, 200)}`);
  return true;
}
