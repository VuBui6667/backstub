// A whole round with the package alone, on testnet: node --test sdk/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as S from '@stellar/stellar-sdk';
import { backstub } from './index.mjs';
import { addKeyMessage, collectMessage, rawSignature } from './buyer.mjs';
import { isOnward, onward } from './exchange.mjs';
import place from '../contract.json' with { type: 'json' };
import { friendbot } from '../friendbot.mjs';

const NET = S.Networks.TESTNET,
  USDC = new S.Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
const horizon = new S.Horizon.Server('https://horizon-testnet.stellar.org');

/** Signs like a device does. */
function device() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    key: publicKey.export({ type: 'spki', format: 'der' }).subarray(-65).toString('hex'),
    approve(message, n = 0) {
      const challenge = Buffer.from(message).toString('base64url');
      const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin: 'https://test.example' }));
      const auth = Buffer.concat([
        crypto.createHash('sha256').update('test.example').digest(),
        Buffer.from([5, 0, 0, 0, 0]),
      ]);
      const signed = Buffer.concat([auth, crypto.createHash('sha256').update(client).digest()]);
      const sig = rawSignature(new Uint8Array(crypto.sign('sha256', signed, privateKey)));
      return { key: n, auth: auth.toString('hex'), client: client.toString('hex'), sig };
    },
  };
}
async function account(want) {
  const k = S.Keypair.random();
  assert.ok(await friendbot(k.publicKey()), 'friendbot');
  if (want === undefined) return k;
  const b = new S.TransactionBuilder(await horizon.loadAccount(k.publicKey()), {
    fee: '10000',
    networkPassphrase: NET,
  });
  b.setTimeout(60).addOperation(S.Operation.changeTrust({ asset: USDC }));
  if (want)
    b.addOperation(
      S.Operation.pathPaymentStrictReceive({
        sendAsset: S.Asset.native(),
        sendMax: '1000',
        destination: k.publicKey(),
        destAsset: USDC,
        destAmount: want,
        path: [],
      }),
    );
  const tx = b.build();
  tx.sign(k);
  await horizon.submitTransaction(tx);
  return k;
}
const usdc = async k => (await horizon.loadAccount(k.publicKey())).balances.find(b => b.asset_code === 'USDC').balance;

test('a shop refunds a stub, and only the passkey can collect it', { timeout: 110000 }, async () => {
  const [shop, payer, wallet, thief] = await Promise.all([account('3'), account(), account(''), account('')]);
  const b = backstub({ contract: place.contract, shop, payer });
  const phone = device(),
    spare = device(),
    order = crypto.randomBytes(32).toString('hex');
  const { stub } = await b.open({ order, paid: 2_0000000n, key: phone.key });
  await assert.rejects(b.open({ order, paid: 2_0000000n, key: phone.key }), { contract: 'StubExists' });

  await b.refund({ stub, amount: 1_5000000n, refunded: 0n });
  await assert.rejects(b.refund({ stub, amount: 1_5000000n, refunded: 0n }), { contract: 'AlreadyRefunded' });
  await assert.rejects(b.refund({ stub, amount: 1_0000000n, refunded: 1_5000000n }), { contract: 'MoreThanPaid' });
  await assert.rejects(b.reclaim({ stub }), { contract: 'TooEarly' });

  const where = async () => ({
    contract: place.contract,
    networkPassphrase: NET,
    stub,
    nonce: (await b.read(stub)).nonce,
  });
  const more = phone.approve(await addKeyMessage({ ...(await where()), key: spare.key }));
  await b.addKey({ stub, key: spare.key, approval: more });
  assert.deepEqual((await b.read(stub)).keys, [phone.key, spare.key]);

  const { waiting: amount } = await b.read(stub),
    to = wallet.publicKey();
  assert.equal(amount, 1_5000000n);
  const approval = spare.approve(await collectMessage({ ...(await where()), to, amount }), 1);
  await assert.rejects(b.collect({ stub, to: thief.publicKey(), amount, approval }), { contract: 'WrongRequest' });
  await b.collect({ stub, to, amount, approval });
  assert.equal((await b.read(stub)).waiting, 0n);
  assert.equal(await usdc(wallet), '1.5000000');
});

test('a relay can tell what it is asked to pay for', () => {
  const key = S.Keypair.random(),
    relay = S.Keypair.random().publicKey(),
    to = S.Keypair.random().publicKey();
  const all = { key, sequence: '1', to, memo: '42', amount: 5n, asset: USDC, relay, networkPassphrase: NET };
  const good = onward(all);
  assert.equal(good.pay.operations[0].amount, '0.0000005');
  assert.equal(Buffer.from(good.pay.memo.value).toString(), '42');
  assert.ok(isOnward(good, { relay, asset: USDC }));
  assert.ok(isOnward(onward({ ...all, amount: undefined }), { relay, asset: USDC }));
  assert.ok(!isOnward(good, { relay: to, asset: USDC }));
  assert.ok(!isOnward(good, { relay, asset: S.Asset.native() }));
  assert.ok(!isOnward({ pay: good.close, close: good.close }, { relay, asset: USDC }));
});
