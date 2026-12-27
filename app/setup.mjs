// Makes the demo's test accounts and deploys the contract. Testnet only.
// Run again after changing the contract: the accounts are kept.
import fs from 'fs';
import crypto from 'crypto';
import * as S from '@stellar/stellar-sdk';
import { friendbot } from './friendbot.mjs';
import place from './contract.json' with { type: 'json' };

const out = new URL('.accounts.json', import.meta.url);
const old = fs.existsSync(out) && JSON.parse(fs.readFileSync(out));
const wasm = fs.readFileSync(new URL('../contract/target/wasm32v1-none/release/backstub.wasm', import.meta.url));
const NET = S.Networks.TESTNET,
  USDC = new S.Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
const rpc = new S.rpc.Server('https://soroban-testnet.stellar.org');
const [shop, relay, exchange, wallet] = ['shop', 'relay', 'exchange', 'wallet'].map(k =>
  old ? S.Keypair.fromSecret(old[k]) : S.Keypair.random(),
);
if (!old)
  await Promise.all(
    [shop, relay, exchange, wallet].map(async k => {
      if (!(await friendbot(k.publicKey()))) throw new Error('friendbot is out');
    }),
  );
async function send(from, ops, soroban) {
  const b = new S.TransactionBuilder(await rpc.getAccount(from.publicKey()), {
    fee: '1000000',
    networkPassphrase: NET,
  }).setTimeout(60);
  ops.forEach(o => b.addOperation(o));
  let tx = b.build();
  if (soroban) tx = await rpc.prepareTransaction(tx);
  tx.sign(from);
  const s = await rpc.sendTransaction(tx);
  for (let i = 0; i < 60; i++) {
    const r = await rpc.getTransaction(s.hash);
    if (r.status === 'SUCCESS') return r;
    if (r.status === 'FAILED') break;
    await new Promise(r => setTimeout(r, 700));
  }
  throw new Error('failed ' + s.hash);
}
if (!old) {
  const trust = S.Operation.changeTrust({ asset: USDC });
  await Promise.all([
    send(shop, [
      trust,
      S.Operation.pathPaymentStrictReceive({
        sendAsset: S.Asset.native(),
        sendMax: '9000',
        destination: shop.publicKey(),
        destAsset: USDC,
        destAmount: '700',
        path: [],
      }),
    ]),
    send(exchange, [trust]),
    send(wallet, [trust]),
  ]);
  fs.writeFileSync(
    out,
    JSON.stringify(
      { shop: shop.secret(), relay: relay.secret(), exchange: exchange.secret(), wallet: wallet.secret() },
      null,
      1,
    ),
    { mode: 0o600 },
  );
}
await send(relay, [S.Operation.uploadContractWasm({ wasm })], true);
const made = await send(
  relay,
  [
    S.Operation.createCustomContract({
      address: S.Address.fromString(relay.publicKey()),
      wasmHash: crypto.createHash('sha256').update(wasm).digest(),
      salt: crypto.randomBytes(32),
      constructorArgs: [S.Address.fromString(USDC.contractId(NET)).toScVal()],
    }),
  ],
  true,
);
const contract = S.scValToNative(made.returnValue);
fs.writeFileSync(new URL('contract.json', import.meta.url), JSON.stringify({ ...place, contract }, null, 2) + '\n');
console.log('contract', contract);
