// What someone gets by talking to the shop's server directly.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import * as S from '@stellar/stellar-sdk';

const NET = S.Networks.TESTNET;
const USDC = new S.Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
let url, conf, id, server;
const post = async (name, body, raw) => {
  const r = await fetch(url + name, { method: 'POST', body: raw ?? JSON.stringify(body ?? {}) });
  return { status: r.status, ...(await r.json()) };
};
const key = () => crypto.createECDH('prime256v1').generateKeys('hex');
const pay = async () => {
  const order = crypto.randomBytes(16).toString('hex');
  return { order, payment: (await post('pay', { order })).hash };
};
before(async () => {
  // Set BACKSTUB_URL to test a server that is already running.
  if (!process.env.BACKSTUB_URL) {
    ({ server } = await import('./server.mjs'));
    await new Promise(r => server.listen(0, r));
  }
  url = (process.env.BACKSTUB_URL ?? `http://localhost:${server.address().port}/`) + 'api/';
  conf = await post('config');
  id = (await post('open', { key: key(), ...(await pay()) })).id;
});
after(() => {
  server?.close();
  server?.closeAllConnections();
});

test('config gives out public keys only', () => assert.ok(!JSON.stringify(conf).match(/"S[A-Z2-7]{55}"/)));
test('nonsense is turned away', async () => {
  for (const [n, b] of [
    ['open', {}],
    ['open', { key: '04' }],
    ['open', { key: 'zz'.repeat(65) }],
    ['refund', { id, amount: '-5', had: '0' }],
    ['refund', { id, amount: '1e9', had: '0' }],
    ['refund', { id, amount: 5, had: '0' }],
    ['refund', { id, amount: '5' }],
    ['refund', { id: '../x', amount: '1', had: '0' }],
    ['collect', { id, to: 'GABC', amount: '1' }],
    ['attack', { id, kind: 'x' }],
    ['hop', { account: 'CAFFNAZC7PCFF3VK24LV5GQZGSR6E6GAIJONA2ZNTX6DTZDCI22DYBE2' }],
    ['forward', { xdr: 'AAAA' }],
  ])
    assert.equal((await post(n, b)).status, 400, n + JSON.stringify(b));
  assert.equal((await post('open', 0, '{')).status, 400);
  assert.equal((await post('open', 0, 'null')).status, 400);
  assert.equal((await post('open', 0, 'x'.repeat(30000))).status, 413);
  for (const n of ['constructor', 'toString', 'nope']) assert.equal((await post(n)).status, 404);
  assert.equal((await fetch(url.replace('/api/', '/.accounts.json'))).status, 404);
});
test('only a browser’s own push service can be asked to notify', async () => {
  const p256dh = Buffer.from(key(), 'hex').toString('base64url'),
    auth = crypto.randomBytes(16).toString('base64url');
  for (const endpoint of [
    'http://fcm.googleapis.com/x',
    'https://localhost/x',
    'https://fcm.googleapis.com.evil.example/x',
    'https://fcm.googleapis.com@evil.example/x',
    'https://169.254.169.254/latest',
    undefined,
  ])
    assert.equal((await post('watch', { id, endpoint, p256dh, auth })).status, 400, endpoint);
  const endpoint = 'https://fcm.googleapis.com/fcm/send/nobody';
  assert.equal((await post('watch', { id, endpoint, p256dh: 'AAAA', auth })).status, 400);
  assert.equal((await post('watch', { id: 'ab'.repeat(32), endpoint, p256dh, auth })).status, 422);
});
test('a refund notifies the buyer’s device, through Mozilla’s real push service', { timeout: 60000 }, async () => {
  const mine = (await post('open', { key: key(), ...(await pay()) })).id;
  // This is what Firefox does when a page asks for notifications.
  const me = crypto.createECDH('prime256v1'),
    p256dh = me.generateKeys('base64url'),
    auth = crypto.randomBytes(16);
  const ws = new WebSocket('wss://push.services.mozilla.com/');
  const got = kind =>
    new Promise((ok, no) => {
      ws.addEventListener('error', () => no(new Error('no push service')), { once: true });
      ws.addEventListener('message', e => JSON.parse(e.data).messageType === kind && ok(JSON.parse(e.data)));
    });
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = () => no(new Error('no push service')))));
  const hello = got('hello');
  ws.send(JSON.stringify({ messageType: 'hello', use_webpush: true }));
  await hello;
  const registered = got('register');
  ws.send(JSON.stringify({ messageType: 'register', channelID: crypto.randomUUID(), key: conf.push }));
  const { pushEndpoint: endpoint } = await registered;
  const notified = got('notification');
  assert.equal((await post('watch', { id: mine, endpoint, p256dh, auth: auth.toString('base64url') })).status, 200);
  assert.ok((await post('refund', { id: mine, amount: '600000000', had: '0' })).hash);
  // Unpack it as RFC 8291 says a browser should.
  const d = Buffer.from((await notified).data, 'base64url'),
    from = d.subarray(21, 86);
  const hkdf = (k, salt, info, n) => Buffer.from(crypto.hkdfSync('sha256', k, salt, info, n));
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), me.getPublicKey(), from]);
  const ikm = hkdf(me.computeSecret(from), auth, info, 32),
    salt = d.subarray(0, 16);
  const c = crypto.createDecipheriv(
    'aes-128-gcm',
    hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16),
    hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12),
  );
  c.setAuthTag(d.subarray(-16));
  const text = Buffer.concat([c.update(d.subarray(86, -16)), c.final()]);
  assert.equal(text.at(-1), 2);
  assert.deepEqual(JSON.parse(text.subarray(0, -1)), { id: mine, amount: '60.00' });
  ws.close();
});
test('a stub that doesn’t exist can’t be refunded', async () =>
  assert.equal((await post('refund', { id: 'ab'.repeat(32), amount: '1', had: '0' })).status, 422));
test('the contract, not the server, caps the refund', async () => {
  const r = await post('refund', { id, amount: '1200000001', had: '0' });
  assert.equal(r.contract, '#4');
});
test('the relay only opens the one-time account it was asked for', async () => {
  const h = S.Keypair.random();
  const { xdr } = await post('hop', { account: h.publicKey() });
  const good = S.TransactionBuilder.fromXDR(xdr, NET);
  const evil = new S.TransactionBuilder(new S.Account(good.source, String(BigInt(good.sequence) - 1n)), {
    fee: '10000',
    networkPassphrase: NET,
  })
    .setTimeout(60)
    .addOperation(S.Operation.payment({ destination: h.publicKey(), asset: S.Asset.native(), amount: '5000' }))
    .build();
  assert.equal((await post('openHop', { account: h.publicKey(), xdr: evil.toXDR() })).status, 400);
  assert.equal((await post('openHop', { account: S.Keypair.random().publicKey(), xdr })).status, 400);
});
test('the relay won’t pay for just any transaction', async () => {
  const k = S.Keypair.random(),
    me = k.publicKey();
  const tx = (ops, from = me) => {
    const b = new S.TransactionBuilder(new S.Account(from, '1'), { fee: '100', networkPassphrase: NET }).setTimeout(60);
    ops.forEach(o => b.addOperation(o));
    return b.build().toXDR();
  };
  const op = S.Operation,
    pay = op.payment({ destination: me, asset: USDC, amount: '1' }),
    drop = op.changeTrust({ asset: USDC, limit: '0' });
  const merge = op.accountMerge({ destination: conf.relay }),
    close = tx([drop, merge]);
  const bad = {
    'something else': { xdr: tx([op.bumpSequence({ bumpTo: '9' })]), close },
    'another asset': { xdr: tx([op.payment({ destination: me, asset: S.Asset.native(), amount: '1' })]), close },
    'closing elsewhere': { xdr: tx([pay]), close: tx([drop, op.accountMerge({ destination: me })]) },
    'relay as payer': {
      xdr: tx([op.payment({ source: conf.relay, destination: me, asset: USDC, amount: '1' })]),
      close,
    },
    'relay as source': { xdr: tx([pay], conf.relay), close: tx([drop, merge], conf.relay) },
    'relay closed': { close: tx([drop, merge], conf.relay) },
    'two accounts': { xdr: tx([pay], conf.wallet), close },
    'no closing': { xdr: tx([pay]) },
    'not our account': { xdr: tx([pay]), close },
    'not our account either': { xdr: tx([pay], conf.wallet), close: tx([drop, merge], conf.wallet) },
  };
  for (const [n, body] of Object.entries(bad)) assert.equal((await post('forward', body)).status, 400, n);
});
test('the relay opens no account without a refund waiting', async () => {
  const h = S.Keypair.random().publicKey(),
    { xdr } = await post('hop', { account: h });
  assert.equal((await post('openHop', { account: h, xdr })).status, 400);
  assert.equal((await post('openHop', { id: 'ab'.repeat(32), account: h, xdr })).status, 422);
  assert.equal((await post('openHop', { id, account: h, xdr })).status, 422);
});
test('asking twice for the same refund pays once', async () => {
  const ask = () => post('refund', { id, amount: '10000000', had: '0' });
  const [a, b] = await Promise.all([ask(), ask()]);
  assert.ok(a.hash && !a.already);
  assert.ok(b.already && !b.hash);
});
test('a refund that Stellar goes quiet on still pays once', { skip: !!process.env.BACKSTUB_URL }, async () => {
  const real = S.rpc.Server.prototype.getTransaction;
  let lost = 0;
  S.rpc.Server.prototype.getTransaction = function (...a) {
    return lost++ < 2 ? Promise.reject(new Error('lost')) : real.apply(this, a);
  };
  try {
    const ask = () => post('refund', { id, amount: '20000000', had: '10000000' });
    const first = await ask(),
      again = await ask();
    assert.ok(first.hash && lost > 2);
    assert.ok(again.already);
  } finally {
    S.rpc.Server.prototype.getTransaction = real;
  }
});
test('a stub needs a payment, and each payment opens one', async () => {
  const mine = await pay(),
    other = crypto.randomBytes(16).toString('hex');
  assert.equal((await post('pay', { order: mine.order })).hash, mine.payment, 'asking twice pays once');
  assert.equal(
    (await post('open', { key: key(), order: other, payment: mine.payment })).status,
    422,
    'someone else’s payment',
  );
  assert.equal(
    (await post('open', { key: key(), order: mine.order, payment: '00'.repeat(32) })).status,
    422,
    'no such payment',
  );
  const one = await post('open', { key: key(), ...mine }),
    two = await post('open', { key: key(), ...mine });
  assert.ok(one.hash);
  assert.equal(two.hash, null);
  assert.equal(two.id, one.id);
});
test('a refund based on an old total is refused', async () => {
  assert.equal((await post('refund', { id, amount: '50000000', had: '0' })).contract, '#13');
});
test('a stranger can’t use up the buyer’s one-time accounts', async () => {
  const ask = async sig => {
    const h = S.Keypair.random(),
      { xdr } = await post('hop', { account: h.publicKey() }),
      t = S.TransactionBuilder.fromXDR(xdr, S.Networks.TESTNET);
    t.sign(h);
    return post('openHop', { id, account: h.publicKey(), xdr: t.toXDR(), sig });
  };
  // Three may open before anyone approves. After that it takes the buyer's passkey.
  const got = await Promise.all([...Array(10)].map(() => ask()));
  assert.ok(got.filter(r => r.ledger).length <= 3, 'asking at once must not get around the limit');
  for (let i = 0; i < 3 && (await ask()).ledger; i++);
  assert.equal((await ask()).status, 429);
  const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: 'x' })).toString('hex');
  assert.equal((await ask({ auth: '00', client, sig: '11'.repeat(64), key: 0 })).status, 422);
});
test('all three attacks are refused by the contract', async () => {
  const got = await Promise.all(['nv', 'em', 'hi'].map(kind => post('attack', { id, kind })));
  assert.deepEqual(
    got.map(g => [g.blocked, g.error]),
    [
      [true, 'signature'],
      [true, 'signature'],
      [true, '#4'],
    ],
  );
});
