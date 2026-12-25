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
before(async () => {
  // Set BACKSTUB_URL to test a server that is already running.
  if (!process.env.BACKSTUB_URL) { ({ server } = await import('./server.mjs')); await new Promise(r => server.listen(0, r)); }
  url = (process.env.BACKSTUB_URL ?? `http://localhost:${server.address().port}/`) + 'api/';
  conf = await post('config');
  id = (await post('open', { key: key() })).id;
});
after(() => { server?.close(); server?.closeAllConnections(); });

test('config gives out public keys only', () => assert.ok(!JSON.stringify(conf).match(/"S[A-Z2-7]{55}"/)));
test('nonsense is turned away', async () => {
  for (const [n, b] of [['open', {}], ['open', { key: '04' }], ['open', { key: 'zz'.repeat(65) }], ['refund', { id, amount: '-5' }], ['refund', { id, amount: '1e9' }], ['refund', { id, amount: 5 }], ['refund', { id: '../x', amount: '1' }], ['collect', { id, to: 'GABC', amount: '1' }], ['attack', { id, kind: 'x' }], ['hop', { account: 'CAFFNAZC7PCFF3VK24LV5GQZGSR6E6GAIJONA2ZNTX6DTZDCI22DYBE2' }], ['forward', { xdr: 'AAAA' }]])
    assert.equal((await post(n, b)).status, 400, n + JSON.stringify(b));
  assert.equal((await post('open', 0, '{')).status, 400);
  assert.equal((await post('open', 0, 'null')).status, 400);
  assert.equal((await post('open', 0, 'x'.repeat(30000))).status, 413);
  for (const n of ['constructor', 'toString', 'nope']) assert.equal((await post(n)).status, 404);
  assert.equal((await fetch(url.replace('/api/', '/.accounts.json'))).status, 404);
});
test('a stub that doesn’t exist can’t be refunded', async () => assert.equal((await post('refund', { id: 'ab'.repeat(32), amount: '1' })).status, 422));
test('the contract, not the server, caps the refund', async () => {
  const r = await post('refund', { id, amount: '1200000001' });
  assert.equal(r.contract, '#4');
});
test('the relay only opens the one-time account it was asked for', async () => {
  const h = S.Keypair.random();
  const { xdr } = await post('hop', { account: h.publicKey() });
  const good = S.TransactionBuilder.fromXDR(xdr, NET);
  const evil = new S.TransactionBuilder(new S.Account(conf.relay, String(BigInt(good.sequence) - 1n)), { fee: '10000', networkPassphrase: NET }).setTimeout(60)
    .addOperation(S.Operation.payment({ destination: h.publicKey(), asset: S.Asset.native(), amount: '5000' })).build();
  assert.equal((await post('openHop', { account: h.publicKey(), xdr: evil.toXDR() })).status, 400);
  assert.equal((await post('openHop', { account: S.Keypair.random().publicKey(), xdr })).status, 400);
});
test('the relay won’t pay for just any transaction', async () => {
  const k = S.Keypair.random(), b = () => new S.TransactionBuilder(new S.Account(k.publicKey(), '1'), { fee: '100', networkPassphrase: NET }).setTimeout(60);
  const pay = S.Operation.payment({ destination: k.publicKey(), asset: USDC, amount: '1' }), drop = S.Operation.changeTrust({ asset: USDC, limit: '0' });
  const spam = b().addOperation(S.Operation.bumpSequence({ bumpTo: '9' })).build();
  const elsewhere = b().addOperation(pay).addOperation(drop).addOperation(S.Operation.accountMerge({ destination: k.publicKey() })).build();
  const relayPays = b().addOperation(S.Operation.payment({ source: conf.relay, destination: k.publicKey(), asset: USDC, amount: '1' })).addOperation(drop).addOperation(S.Operation.accountMerge({ destination: conf.relay })).build();
  const asRelay = new S.TransactionBuilder(new S.Account(conf.relay, '1'), { fee: '100', networkPassphrase: NET }).setTimeout(60).addOperation(pay).addOperation(drop).addOperation(S.Operation.accountMerge({ destination: conf.relay })).build();
  for (const [n, t] of Object.entries({ spam, elsewhere, relayPays, asRelay })) assert.notEqual((await post('forward', { xdr: t.toXDR() })).status, 200, n);
});
test('all three attacks are refused by the contract', async () => {
  await post('refund', { id, amount: '10000000' });
  const got = await Promise.all(['nv', 'em', 'hi'].map(kind => post('attack', { id, kind })));
  assert.deepEqual(got.map(g => [g.blocked, g.error]), [[true, 'signature'], [true, '#6'], [true, '#4']]);
});
