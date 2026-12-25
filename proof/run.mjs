// The whole path on Stellar testnet, twice, to compare two ways of reaching an
// exchange deposit address that needs a memo.
//   npm run setup && WASM=../contract/target/wasm32v1-none/release/backstub.wasm npm start
// Set CONTRACT instead of WASM to use a contract that is already deployed. Needs Playwright.
import fs from 'fs';
import crypto from 'crypto';
import { S, NET, USDC, rpc, horizon, HZ, units, get, sleep, submit, classic, soroban, view, bytes, i128, addr, assertion, browser } from './lib.mjs';
const k = JSON.parse(fs.readFileSync('.testnet.json'));
const [shop, relay, exchange] = [k.shop, k.relay, k.exchange].map(s => S.Keypair.fromSecret(s));
const say = (...a) => console.log(...a), out = {};
const link = h => `https://stellar.expert/explorer/testnet/tx/${h}`;

let id = process.env.CONTRACT;
if (!id) {
  const up = await soroban(shop, S.Operation.uploadContractWasm({ wasm: fs.readFileSync(process.env.WASM) }));
  const hash = Buffer.isBuffer(up.value) || up.value instanceof Uint8Array ? Buffer.from(up.value) : crypto.createHash('sha256').update(fs.readFileSync(process.env.WASM)).digest();
  const mk = await soroban(shop, S.Operation.createCustomContract({ address: S.Address.fromString(shop.publicKey()), wasmHash: hash, salt: crypto.randomBytes(32), constructorArgs: [addr(USDC.contractId(NET))] }));
  id = mk.value; say('contract', id, link(mk.hash));
}
const c = new S.Contract(id);
const b = await browser();
const balance = async a => (await horizon.loadAccount(a)).balances.find(x => x.asset_code == 'USDC')?.balance;

async function stubWith(amount) {
  const cred = await b.create();
  const o = await soroban(shop, c.call('open', addr(shop.publicKey()), bytes(crypto.randomBytes(32)), i128(units(amount)), bytes(cred.key)));
  const stub = Buffer.from(o.value);
  const r = await soroban(shop, c.call('refund', bytes(stub), i128(units(amount)), i128(0n)));
  say(`stub ${stub.toString('hex').slice(0, 8)}: opened (fee ${o.fee}), refunded ${amount} (fee ${r.fee})`, link(r.hash));
  return { cred, stub, amount };
}
async function collect({ cred, stub, amount }, to, { signedFor = to, memo } = {}) {
  const ch = Buffer.from(await view(relay, c, 'collect_challenge', bytes(stub), addr(signedFor), i128(units(amount))));
  const sig = await b.sign(cred, ch);
  return soroban(relay, c.call('collect', bytes(stub), addr(to), i128(units(amount)), assertion(sig)), { memo });
}
const seen = async h => {
  await sleep(6000);
  const p = await get(`/accounts/${exchange.publicKey()}/payments?order=desc&limit=5&join=transactions`);
  const x = p._embedded.records.find(r => r.transaction_hash == h || r.transaction?.inner_transaction?.hash == h);
  return x && { type: x.type, from: x.from, to: x.to, amount: x.amount ?? x.asset_balance_changes, to_muxed_id: x.to_muxed_id, memo_type: x.transaction.memo_type, memo: x.transaction.memo };
};

try {
  // ---- Route A: the contract pays the deposit address directly ----
  const a = await stubWith(12);
  const muxed = new S.MuxedAccount(new S.Account(exchange.publicKey(), '0'), '555001').accountId();
  const thief = relay.publicKey();
  await collect(a, thief, { signedFor: muxed }).then(() => say('!! THEFT WORKED'), e => say('swapping the destination: blocked,', /Error\(Contract, #\d+\)/.exec(String(e.message))?.[0]));
  const before = await balance(exchange.publicKey());
  const ra = await collect(a, muxed);
  say('\nA. direct to M… address', link(ra.hash), 'fee', ra.fee);
  say('   exchange balance', before, '->', await balance(exchange.publicKey()));
  say('   what an exchange sees:', JSON.stringify(await seen(ra.hash)));

  // ---- Route B: through a one-time account whose only move is signed in advance ----
  const s = await stubWith(12);
  const hop = S.Keypair.random();
  await classic(relay, [
    S.Operation.beginSponsoringFutureReserves({ sponsoredId: hop.publicKey() }),
    S.Operation.createAccount({ destination: hop.publicKey(), startingBalance: '0' }),
    S.Operation.changeTrust({ source: hop.publicKey(), asset: USDC }),
    S.Operation.endSponsoringFutureReserves({ source: hop.publicKey() }),
  ], { signers: [hop] });
  const inner = new S.TransactionBuilder(await horizon.loadAccount(hop.publicKey()), { fee: '100', networkPassphrase: NET })
    .addOperation(S.Operation.payment({ destination: exchange.publicKey(), asset: USDC, amount: '12' }))
    .addOperation(S.Operation.changeTrust({ asset: USDC, limit: '0' }))
    .addOperation(S.Operation.accountMerge({ destination: relay.publicKey() }))
    .addMemo(S.Memo.text('555001')).setTimeout(0).build();
  inner.sign(hop);
  const rb = await collect(s, hop.publicKey());
  const bump = S.TransactionBuilder.buildFeeBumpTransaction(relay, '10000', inner, NET);
  bump.sign(relay);
  const pay = await submit(bump);
  say('\nB. through a one-time account', link(pay.hash), 'collect fee', rb.fee);
  say('   exchange balance', await balance(exchange.publicKey()));
  say('   what an exchange sees:', JSON.stringify(await seen(pay.hash)));
  say('   one-time account left behind:', (await fetch(HZ + '/accounts/' + hop.publicKey())).status == 404 ? 'no' : 'yes');
} finally { await b.close(); }
