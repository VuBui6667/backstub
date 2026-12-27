// What someone gets by talking to the shop's server directly.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import * as S from '@stellar/stellar-sdk';
import fs from 'node:fs';
import { askMessage } from './sdk/buyer.mjs';

const { contract } = JSON.parse(fs.readFileSync(new URL('./contract.json', import.meta.url)));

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
  const { attack } = await import('./attack.mjs');
  await post('refund', { id, amount: '10000000', had: '0' });
  const got = await Promise.all(['nv', 'em', 'hi'].map(kind => attack(contract, id, kind, conf.wallet)));
  assert.deepEqual(
    got.map(g => [g.blocked, g.error]),
    [
      [true, 'BadSignature'],
      [true, 'BadSignature'],
      [true, 'MoreThanPaid'],
    ],
  );
});

test('another app’s stub can use the relay, but only that app refunds it', { timeout: 120000 }, async () => {
  const { testPayment, testSeller } = await import('./testing.mjs'),
    { backstub } = await import('./sdk/index.mjs');
  const seller = await testSeller(),
    payment = await testPayment(seller.publicKey(), '5'),
    app = backstub({ contract, shop: seller }),
    k = key();
  assert.equal(await app.received({ payment, asset: USDC }), 5_0000000n);
  assert.equal(await app.received({ payment, asset: USDC, memo: '777' }), 0n, 'another order’s memo');
  await assert.rejects(app.received({ payment, asset: USDC, memo: undefined }), /memo is empty/);
  const stranger = backstub({ contract, shop: S.Keypair.random() });
  assert.equal(await stranger.received({ payment, asset: USDC }), 0n);

  // The desk's link: the first device gets it, and only the seller's own stub can be put on it.
  const token = crypto.randomBytes(16).toString('hex');
  assert.equal((await post('offered', { token })).status, 404);
  assert.equal((await post('offer', { token, name: 'Order 7', by: seller.publicKey() })).status, 200);
  assert.equal((await post('offer', { token, name: 'Order 8', by: seller.publicKey() })).status, 409);
  assert.equal((await post('ready', { token, id })).status, 422);
  assert.equal((await post('accept', { token, key: k })).status, 200);
  assert.equal((await post('accept', { token, key: k })).status, 200);
  assert.equal((await post('accept', { token, key: key() })).status, 409);
  const { stub } = await app.open({ order: payment, paid: 5_0000000n, key: k });
  assert.equal(await app.stubId(payment), stub);
  assert.equal((await post('ready', { token, id })).status, 422);
  assert.equal((await post('ready', { token, id: stub })).status, 200);
  assert.equal((await post('offered', { token })).stub, stub);

  assert.match((await post('refund', { id: stub, amount: '10000000', had: '0' })).error, /another shop/);
  await app.refund({ stub, amount: 1_0000000n, refunded: 0n });
  const r = await fetch(url + 'refunded', { method: 'POST', body: JSON.stringify({ id: stub }) });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  const other = await fetch(url + 'config', { method: 'POST', body: '{}' });
  assert.equal(other.headers.get('access-control-allow-origin'), null);
});

test(
  'only the buyer can ask for a refund, and only the seller can read and answer it',
  { timeout: 180000 },
  async () => {
    const { testPayment, testSeller } = await import('./testing.mjs'),
      { backstub } = await import('./sdk/index.mjs');
    const site = new URL(url).origin,
      seller = await testSeller(),
      app = backstub({ contract, shop: seller, site });
    // A passkey made of plain code.
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const { x, y } = publicKey.export({ format: 'jwk' }),
      k = '04' + Buffer.from(x, 'base64url').toString('hex') + Buffer.from(y, 'base64url').toString('hex');
    const approve = challenge => {
      const client = Buffer.from(
          JSON.stringify({ type: 'webauthn.get', challenge: Buffer.from(challenge).toString('base64url') }),
        ),
        auth = Buffer.concat([crypto.randomBytes(32), Buffer.from([5, 0, 0, 0, 0])]);
      const sig = crypto.sign('sha256', Buffer.concat([auth, crypto.createHash('sha256').update(client).digest()]), {
        key: privateKey,
        dsaEncoding: 'ieee-p1363',
      });
      return { key: 0, auth: auth.toString('hex'), client: client.toString('hex'), sig: sig.toString('hex') };
    };
    const payment = await testPayment(seller.publicKey(), '5');
    const { stub } = await app.open({ order: payment, paid: 5_0000000n, key: k });
    const token = 'ab'.repeat(16);
    const ask = async (what, change = {}) => {
      const said = {
        amount: '20000000',
        reason: 'wrong',
        note: 'It’s cracked.',
        name: 'Kettle',
        at: Date.now(),
        ...what,
      };
      const sig = approve(
        await askMessage({ contract, networkPassphrase: NET, stub, nonce: (await app.read(stub)).nonce, ...said }),
      );
      return post('ask', { id: stub, token, sig, ...said, ...change });
    };
    assert.equal((await ask({}, { amount: '30000000' })).status, 422, 'another amount than was approved');
    assert.equal((await ask({}, { note: 'Send it to me' })).status, 422, 'other words than were approved');
    assert.equal((await ask({ amount: '60000000' })).status, 422, 'more than was paid');
    assert.equal((await ask({ reason: 'x' })).status, 400);
    assert.equal((await ask({ at: Date.now() - 36e5 })).status, 422, 'an old one, sent again');
    assert.equal((await post('asked', { id: stub })).state, 'none');
    const at = Date.now();
    assert.equal((await ask({ at })).status, 200);
    assert.equal((await ask({ at })).status, 409, 'the same one twice');

    // Anyone may see that there is a request, but not what it says.
    assert.deepEqual(await post('asked', { id: stub }), { status: 200, state: 'open' });
    assert.equal((await post('asked', { id: stub, token })).note, 'It’s cracked.');
    assert.equal((await post('requests', { by: seller.publicKey() })).status, 401);
    const stranger = S.Keypair.random(),
      theirs = await backstub({ contract, shop: stranger, site }).pass();
    assert.equal((await post('requests', { by: seller.publicKey(), ...theirs })).status, 401);
    assert.equal((await post('decline', { by: stranger.publicKey(), ...theirs, id: stub })).status, 422);

    const { requests, total } = await app.requests();
    assert.deepEqual(total, { open: 1, refunded: 0, declined: 0 });
    assert.deepEqual(
      [requests[0].stub, requests[0].amount, requests[0].reason, requests[0].note, requests[0].token],
      [stub, 2_0000000n, 'wrong', 'It’s cracked.', undefined],
    );
    await app.decline({ stub, answer: 'Send us a photo.' });
    await assert.rejects(app.decline({ stub, answer: 'Again' }), /isn’t open/);
    assert.equal((await post('asked', { id: stub, token })).answer, 'Send us a photo.');
    assert.equal((await post('asked', { id: stub })).answer, undefined);

    // They ask again, take it back, and ask once more. Then a refund closes it.
    assert.equal((await ask()).status, 200);
    assert.equal((await ask({ amount: '0', reason: '', note: '' })).status, 200);
    assert.equal((await app.requests()).requests.length, 0);
    assert.equal((await ask()).status, 200);
    await app.refund({ stub, amount: 2_0000000n, refunded: 0n });
    assert.equal((await post('refunded', { id: stub })).status, 200);
    const after = await app.requests({ state: 'refunded' });
    assert.deepEqual([after.total.open, after.requests[0].stub], [0, stub]);
    assert.equal((await ask({ amount: '40000000' })).status, 422, 'only what is left');
  },
);

test('a payment link: who paid, who saved it, and one reminder a day', async () => {
  const token = crypto.randomBytes(16).toString('hex'),
    by = S.Keypair.random().publicKey();
  const offer = { token, name: 'Order 9', by, asks: '200000000' };
  assert.equal((await post('offer', { ...offer, memo: 'hello' })).status, 400);
  assert.equal((await post('offer', { ...offer, memo: '12345678' })).status, 200);
  assert.equal((await post('nudge', { token })).status, 409, 'nobody has saved it');
  await post('accept', { token, key: key() });
  const { asks, memo, saved } = await post('offered', { token });
  assert.deepEqual([asks, memo], ['200000000', '12345678']);
  assert.ok(Date.now() - saved < 60000);
  const { nudged } = await post('nudge', { token });
  assert.equal((await post('nudge', { token })).nudged, nudged);
});

test('a seller’s orders follow their account, and nobody else can read or change them', async () => {
  const { backstub } = await import('./sdk/index.mjs');
  const site = new URL(url).origin,
    shop = S.Keypair.random(),
    app = backstub({ contract, shop, site });
  const o = n => ({ token: crypto.randomBytes(16).toString('hex'), name: 'Order ' + n, at: n, rev: 5 });
  const [a, b] = [o(1), o(2)];
  assert.equal((await post('orders', { by: shop.publicKey(), put: [a] })).status, 401);
  await app.post('orders', { put: [a, b] });
  // An older copy, from a browser that was left open, doesn't win.
  await app.post('orders', { put: [{ ...a, name: 'Old', rev: 4 }] });
  await app.post('orders', { put: [{ ...b, name: 'New', rev: 6 }] });
  const { orders } = await app.post('orders', {});
  assert.deepEqual(
    orders.map(x => x.name),
    ['New', 'Order 1'],
  );
  await assert.rejects(app.post('orders', { put: [{ token: 'x' }] }));
  const other = backstub({ contract, shop: S.Keypair.random(), site });
  assert.deepEqual((await other.post('orders', {})).orders, []);
});

test('a buyer with a week left hears about it once', { skip: !!process.env.BACKSTUB_URL }, async () => {
  const { remind } = (await import('./server.mjs')).shop;
  const mine = (await post('open', { key: key(), ...(await pay()) })).id,
    real = globalThis.fetch;
  let rung = 0;
  globalThis.fetch = (u, o) =>
    String(u?.url ?? u).startsWith('https://fcm.googleapis.com/')
      ? (rung++, Promise.resolve(new Response('', { status: 201 })))
      : real(u, o);
  try {
    const device = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/test',
      p256dh: Buffer.from(key(), 'hex').toString('base64url'),
      auth: crypto.randomBytes(16).toString('base64url'),
    };
    assert.equal((await post('watch', { id: mine, ...device })).status, 200);
    assert.ok((await post('refund', { id: mine, amount: '10000000', had: '0' })).hash);
    for (let n = 0; !rung && n < 20; n++) await new Promise(r => setTimeout(r, 500));
    assert.equal(rung, 1, 'the refund itself');
    const day = 864e5;
    await remind(Date.now() + 80 * day);
    assert.equal(rung, 1, 'too early');
    await remind(Date.now() + 84 * day);
    assert.equal(rung, 2);
    await remind(Date.now() + 85 * day);
    assert.equal(rung, 2, 'only once');
  } finally {
    globalThis.fetch = real;
  }
});

// ---- things that go wrong at the server ----
const local = { skip: !!process.env.BACKSTUB_URL, timeout: 240000 };
/** A passkey made in software: its public key, and what it says to a message. */
async function passkey() {
  const { rawSignature } = await import('./sdk/buyer.mjs');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const sha = b => crypto.createHash('sha256').update(b).digest();
  return {
    key: publicKey.export({ type: 'spki', format: 'der' }).subarray(-65).toString('hex'),
    sign(message) {
      const client = Buffer.from(
          JSON.stringify({ type: 'webauthn.get', challenge: Buffer.from(message).toString('base64url'), origin: url }),
        ),
        auth = Buffer.concat([sha('localhost'), Buffer.from([5, 0, 0, 0, 0])]),
        sig = crypto.sign('sha256', Buffer.concat([auth, sha(client)]), privateKey);
      return {
        auth: auth.toString('hex'),
        client: client.toString('hex'),
        sig: rawSignature(new Uint8Array(sig)),
        key: 0,
      };
    },
  };
}
const phone = n => ({
  endpoint: 'https://fcm.googleapis.com/fcm/send/' + n,
  p256dh: Buffer.from(key(), 'hex').toString('base64url'),
  auth: crypto.randomBytes(16).toString('base64url'),
});

test('strangers can’t take the buyer’s place for notifications', { timeout: 120000 }, async () => {
  const { watchMessage } = await import('./sdk/buyer.mjs');
  const mine = await passkey(),
    thief = await passkey(),
    stub = (await post('open', { key: mine.key, ...(await pay()) })).id;
  for (let n = 0; n < 5; n++) assert.equal((await post('watch', { id: stub, ...phone('stranger' + n) })).status, 200);
  const d = phone('buyer');
  assert.equal((await post('watch', { id: stub, ...d })).status, 423);
  const ask = await watchMessage({
    contract,
    networkPassphrase: NET,
    stub,
    nonce: 0,
    endpoint: d.endpoint,
  });
  assert.equal((await post('watch', { id: stub, ...d, sig: thief.sign(ask) })).status, 422);
  assert.equal((await post('watch', { id: stub, ...d, sig: mine.sign(ask) })).status, 200);
  assert.equal((await post('watch', { id: stub, ...phone('late') })).status, 423, 'still full');
});

test('a stranger’s link for a stub adds no more than a device, and takes none away', { timeout: 120000 }, async () => {
  const { testPayment, testSeller } = await import('./testing.mjs'),
    { backstub } = await import('./sdk/index.mjs');
  const seller = await testSeller(),
    payment = await testPayment(seller.publicKey(), '5'),
    k = key();
  const { stub } = await backstub({ contract, shop: seller }).open({ order: payment, paid: 5_0000000n, key: k });
  const buyer = phone('buyer-first');
  assert.equal((await post('watch', { id: stub, ...buyer })).status, 200);
  for (let n = 0; n < 2; n++) {
    const token = crypto.randomBytes(16).toString('hex');
    await post('offer', { token, name: 'Mine', by: seller.publicKey(), asks: '10000000', memo: '1234567' });
    for (let d = 0; d < 3; d++) await post('watch', { token, ...phone(`stranger${n}${d}`) });
    await post('accept', { token, key: k });
    assert.equal((await post('ready', { token, id: stub })).status, 200);
  }
  // It's full now, and the buyer's device is still one of the five: a sixth is turned away, theirs isn't new.
  assert.equal((await post('watch', { id: stub, ...phone('sixth') })).status, 423);
  assert.equal((await post('watch', { id: stub, ...buyer })).status, 200);
});

test('only the opening that the relay gave out gets its signature', { timeout: 60000 }, async () => {
  const hop = S.Keypair.random(),
    account = hop.publicKey(),
    { xdr } = await post('hop', { account }),
    given = S.TransactionBuilder.fromXDR(xdr, NET);
  const { openAccount } = await import('./sdk/exchange.mjs');
  const change = ({ seq = given.sequence, memo, more, fee = '100000', bounds = given.timeBounds }) => {
    const b = new S.TransactionBuilder(new S.Account(given.source, String(BigInt(seq) - 1n)), {
      fee,
      networkPassphrase: NET,
      timebounds: bounds,
    });
    openAccount({ relay: conf.relay, account, asset: USDC }).forEach(o => b.addOperation(o));
    if (memo) b.addMemo(S.Memo.text(memo));
    more?.(b);
    const t = b.build();
    t.sign(hop);
    return post('openHop', { id, account, xdr: t.toXDR() });
  };
  const jump = String(BigInt(given.sequence) + 1000000n);
  for (const c of [
    { seq: jump, more: b => b.setMinAccountSequence('0') },
    { more: b => b.setMinAccountSequence('0') },
    { memo: 'hello' },
    { fee: '90000' },
    { bounds: { minTime: '0', maxTime: '0' } },
    { bounds: { minTime: '0', maxTime: String(Math.floor(Date.now() / 1000) + 86400) } },
  ])
    assert.equal((await change(c)).status, 400, JSON.stringify(c));
  assert.notEqual((await change({})).status, 400, 'as it was given out');
});

test('a busy seller’s older payments are still found', async () => {
  const { build } = await import('esbuild'),
    { outputFiles } = await build({
      entryPoints: [new URL('./web/ui.mjs', import.meta.url).pathname],
      bundle: true,
      write: false,
      format: 'esm',
      loader: { '.html': 'text' },
    });
  const { paymentsSince } = await import(
      'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
    ),
    real = globalThis.fetch,
    now = Date.now();
  let asked = 0;
  // One payment a minute, newest first. The one that matters is number 450.
  globalThis.fetch = async u => {
    const from = Number(new URL(u).searchParams.get('cursor') || 0);
    asked++;
    const records = Array.from({ length: 200 }, (_, n) => ({
      transaction_successful: true,
      transaction_hash: String(from + n),
      to: 'me',
      from: 'you',
      asset_code: 'USDC',
      asset_issuer: USDC.issuer,
      amount: '1.0000000',
      created_at: new Date(now - (from + n) * 6e4).toISOString(),
      transaction: { memo: from + n === 450 ? 'mine' : '' },
      paging_token: String(from + n + 1),
    }));
    return new Response(JSON.stringify({ _embedded: { records } }));
  };
  try {
    assert.equal((await paymentsSince('me', now - 455 * 6e4)).filter(p => p.memo === 'mine').length, 1);
    assert.equal(asked, 3);
    asked = 0;
    await paymentsSince('me');
    assert.equal(asked, 1, 'nothing old to look for');
    asked = 0;
    await paymentsSince('me', 0);
    assert.equal(asked, 5, 'never without an end');
  } finally {
    globalThis.fetch = real;
  }
});

test('a stranger’s link can’t notify a seller, their own can', local, async () => {
  const { backstub } = await import('./sdk/index.mjs');
  const shop = S.Keypair.random(),
    by = shop.publicKey(),
    app = backstub({ contract, shop, site: new URL(url).origin }),
    real = globalThis.fetch;
  let rung = 0;
  globalThis.fetch = (u, o) =>
    String(u?.url ?? u).startsWith('https://fcm.googleapis.com/')
      ? (rung++, Promise.resolve(new Response('', { status: 201 })))
      : real(u, o);
  try {
    await app.post('watch', phone('seller'));
    const link = async own => {
      const token = crypto.randomBytes(16).toString('hex');
      await post('offer', { token, name: 'Call this number', by, asks: '10000000', memo: '1234567' });
      if (own) await app.post('orders', { put: [{ token, name: 'Order 1', at: Date.now(), rev: 1 }] });
      await post('accept', { token, key: key() });
      assert.equal((await post('nudge', { token })).status, 200);
      await new Promise(r => setTimeout(r, 700));
    };
    await link(false);
    assert.equal(rung, 0);
    await link(true);
    assert.equal(rung, 1);
  } finally {
    globalThis.fetch = real;
  }
});

test('the money still reaches the exchange when the first try fails and the buyer is gone', local, async () => {
  const { remind } = (await import('./server.mjs')).shop,
    { collectMessage } = await import('./sdk/buyer.mjs'),
    { onward } = await import('./sdk/exchange.mjs');
  const mine = await passkey(),
    stub = (await post('open', { key: mine.key, ...(await pay()) })).id;
  await post('refund', { id: stub, amount: '50000000', had: '0' });
  const hop = S.Keypair.random(),
    to = hop.publicKey(),
    opening = S.TransactionBuilder.fromXDR((await post('hop', { account: to })).xdr, NET);
  opening.sign(hop);
  const { ledger } = await post('openHop', { id: stub, account: to, xdr: opening.toXDR() });
  const ask = await collectMessage({ contract, networkPassphrase: NET, stub, nonce: 0, to, amount: 50000000n });
  const { pay: next, close } = onward({
    key: hop,
    sequence: String(BigInt(ledger) << 32n),
    to: conf.exchange,
    memo: '555001',
    amount: 50000000n,
    asset: USDC,
    relay: conf.relay,
    networkPassphrase: NET,
  });
  // Stellar turns the second payment away, however often it's sent.
  const real = globalThis.fetch;
  let refused = 0;
  globalThis.fetch = async (u, o) => {
    let body = o?.body ?? (u?.method === 'POST' ? await u.clone().text() : '');
    if (body && typeof body !== 'string') body = Buffer.from(body).toString();
    if (body?.includes('sendTransaction')) {
      const { id: n, params } = JSON.parse(body),
        t = S.TransactionBuilder.fromXDR(params.transaction ?? params[0], NET);
      if (t.innerTransaction?.source === to) {
        refused++;
        const result = { status: 'TRY_AGAIN_LATER', hash: '00', latestLedger: 1, latestLedgerCloseTime: '1' };
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: n, result }));
      }
    }
    return real(u, o);
  };
  const got = async () => {
    const r = await real('https://horizon-testnet.stellar.org/accounts/' + to);
    return r.status === 404 ? 'closed' : (await r.json()).balances.find(b => b.asset_code === 'USDC').balance;
  };
  try {
    const r = await post('collect', {
      id: stub,
      to,
      amount: '50000000',
      sig: mine.sign(ask),
      next: next.toXDR(),
      close: close.toXDR(),
    });
    assert.equal(r.status, 503);
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(refused, 3);
  assert.equal(await got(), '5.0000000', 'half way');
  // A stranger knows that account's address. Without its key they can't touch what's kept for it.
  const forged = [
    S.Operation.payment({ destination: conf.wallet, asset: USDC, amount: '5' }),
    [S.Operation.changeTrust({ asset: USDC, limit: '0' }), S.Operation.accountMerge({ destination: conf.relay })],
  ].map(ops => {
    const b = new S.TransactionBuilder(new S.Account(to, '0'), { fee: '100', networkPassphrase: NET }).setTimeout(0);
    [ops].flat().forEach(o => b.addOperation(o));
    return b.build().toXDR();
  });
  const junk = { auth: '00', client: '00', sig: '00'.repeat(64), key: 0 },
    try2 = { id: stub, to, amount: '50000000', sig: junk };
  assert.equal((await post('collect', { ...try2, next: forged[0], close: forged[1] })).status, 400);
  assert.equal((await post('forward', { xdr: forged[0], close: forged[1] })).status, 400);
  // Nor can they with the buyer's own transactions, or by sending the buyer's approval again.
  const theirs = { next: next.toXDR(), close: close.toXDR() };
  assert.equal((await post('collect', { ...try2, ...theirs })).status, 422);
  assert.equal((await post('collect', { ...try2, ...theirs, sig: mine.sign(ask) })).status, 422);
  // Nobody comes back. Only the alarm rings.
  let when = Date.now() + 60000,
    now;
  for (let n = 0; n < 6 && (now = await got()) !== 'closed'; n++) {
    await remind(when);
    when += 216e5;
    await new Promise(ok => setTimeout(ok, 9000));
  }
  assert.equal(now, 'closed');
  const sent = await (
    await real(`https://horizon-testnet.stellar.org/transactions/${Buffer.from(next.hash()).toString('hex')}`)
  ).json();
  assert.deepEqual([sent.successful, sent.memo], [true, '555001']);
});
