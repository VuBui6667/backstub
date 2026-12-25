// The demo shop's back end. It opens stubs, pays refunds and covers network
// fees. It never holds the buyer's passkey, so it cannot collect a refund.
import http from 'http';
import fs from 'fs';
import crypto from 'crypto';
import * as S from '@stellar/stellar-sdk';

const here = new URL('./', import.meta.url);
const file = new URL('.accounts.json', here);
// A host only needs one random BACKSTUB_SEED. The test accounts come from it, and
// the server funds them the first time it starts.
const seed = process.env.BACKSTUB_SEED;
if (seed !== undefined && seed.length < 32) throw new Error('BACKSTUB_SEED needs at least 32 random characters.');
const keys = seed ? null : JSON.parse(process.env.BACKSTUB_ACCOUNTS ?? fs.readFileSync(file));
const [shop, relay, exchange, wallet] = ['shop', 'relay', 'exchange', 'wallet'].map(k => seed
  ? S.Keypair.fromRawEd25519Seed(crypto.createHmac('sha256', seed).update('backstub:' + k).digest())
  : S.Keypair.fromSecret(keys[k]));
const { contract: CONTRACT } = JSON.parse(fs.readFileSync(new URL('contract.json', here)));
const NET = S.Networks.TESTNET, PAID = 120_0000000n;
const USDC = new S.Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
const rpc = new S.rpc.Server('https://soroban-testnet.stellar.org');
const horizon = new S.Horizon.Server('https://horizon-testnet.stellar.org');
const contract = new S.Contract(CONTRACT);
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Say extends Error { constructor(m, code = 400) { super(m); this.code = code; } }

// ---- sending ----
// One transaction at a time per account, so sequence numbers never collide.
const line = new Map();
const inLine = (k, job) => {
  const run = (line.get(k) ?? Promise.resolve()).then(job, job);
  line.set(k, run.catch(() => {}));
  return run;
};
async function settle(hash) {
  for (let i = 0; i < 60; i++) {
    const r = await rpc.getTransaction(hash);
    if (r.status === 'SUCCESS') return r;
    if (r.status === 'FAILED') throw new Say('Stellar rejected the transaction.', 502);
    await sleep(700);
  }
  throw new Say('Stellar is taking too long to answer. Try again in a moment.', 504);
}
async function push(tx) {
  const sent = await rpc.sendTransaction(tx);
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
    console.error('send', sent.status, sent.errorResult?.result?.switch?.().name);
    throw new Say('Stellar is busy. Try again.', 503);
  }
  return { hash: sent.hash, result: await settle(sent.hash) };
}
const send = (from, ops, { soroban, signers = [] } = {}) => inLine(from.publicKey(), async () => {
  const b = new S.TransactionBuilder(await rpc.getAccount(from.publicKey()), { fee: soroban ? '100000' : '10000', networkPassphrase: NET }).setTimeout(60);
  ops.forEach(o => b.addOperation(o));
  let tx = b.build();
  if (soroban) {
    const sim = await rpc.simulateTransaction(tx);
    if (sim.error) throw refused(sim.error);
    tx = S.rpc.assembleTransaction(tx, sim).build();
  }
  tx.sign(from, ...signers);
  return push(tx);
});
async function simulate(op) {
  const tx = new S.TransactionBuilder(new S.Account(relay.publicKey(), '0'), { fee: '100', networkPassphrase: NET }).setTimeout(60).addOperation(op).build();
  const r = await rpc.simulateTransaction(tx);
  if (r.error) throw refused(r.error);
  return S.scValToNative(r.result.retval);
}
const CODES = { 2: 'That stub doesn’t exist.', 4: 'That’s more than the buyer paid.', 5: 'There’s nothing left on this stub.', 6: 'That passkey isn’t on this stub.', 7: 'The approval doesn’t match this request. Try again.', 10: 'The buyer still has time to collect.' };
function refused(error) {
  const n = /Error\(Contract, #(\d+)\)/.exec(error)?.[1];
  const e = new Say(CODES[n] ?? 'The contract refused this.', 422);
  e.contract = n ? `#${n}` : /Error\(Crypto/.test(error) ? 'signature' : null;
  if (!e.contract) console.error(error.slice(0, 600));
  return e;
}

// ---- arguments ----
const bytes = b => S.nativeToScVal(Buffer.from(b), { type: 'bytes' });
const i128 = n => S.nativeToScVal(n, { type: 'i128' });
const addr = a => S.Address.fromString(a).toScVal();
const hex = (v, n) => { if (typeof v !== 'string' || !new RegExp(`^[0-9a-f]{${n * 2}}$`).test(v)) throw new Say('Bad request.'); return Buffer.from(v, 'hex'); };
const blob = v => { if (typeof v !== 'string' || v.length > 4096 || !/^([0-9a-f]{2})+$/.test(v)) throw new Say('Bad request.'); return Buffer.from(v, 'hex'); };
const amount = v => { if (typeof v !== 'string' || !/^[1-9]\d{0,17}$/.test(v)) throw new Say('Bad amount.'); return BigInt(v); };
const account = v => { if (typeof v !== 'string' || !S.StrKey.isValidEd25519PublicKey(v)) throw new Say('Bad address.'); return v; };
const assertion = a => S.nativeToScVal(
  { auth_data: a.auth, client_data: a.client, key: a.key, signature: a.sig },
  { type: { auth_data: ['symbol', 'bytes'], client_data: ['symbol', 'bytes'], key: ['symbol', 'u32'], signature: ['symbol', 'bytes'] } });
const signed = s => assertion({ auth: blob(s?.auth), client: blob(s?.client), sig: hex(s?.sig, 64), key: [0, 1, 2].includes(s?.key) ? s.key : 0 });

async function stub(id) {
  const s = await simulate(contract.call('stub', bytes(id)));
  if (s.shop !== shop.publicKey()) throw new Say('That stub belongs to another shop.');
  return s;
}

// ---- test money goes round in a circle ----
const usdcOf = async k => Number((await horizon.loadAccount(k)).balances.find(b => b.asset_code === 'USDC' && b.asset_issuer === USDC.issuer)?.balance ?? 0);
export const refill = need => inLine('refill', async () => {
  if (await usdcOf(shop.publicKey()) >= need) return;
  for (const k of [exchange, wallet]) {
    const has = await usdcOf(k.publicKey());
    if (has > 0) await send(k, [S.Operation.payment({ destination: shop.publicKey(), asset: USDC, amount: has.toFixed(7) })]);
  }
  if (await usdcOf(shop.publicKey()) >= need) return;
  // Refunds nobody collects stay on their stubs, so now and then buy more with free test XLM.
  const k = S.Keypair.random();
  if (!(await fetch('https://friendbot.stellar.org?addr=' + k.publicKey())).ok) throw new Say('The demo shop is out of test money. Try again later.', 503);
  await send(k, [S.Operation.pathPaymentStrictSend({ sendAsset: S.Asset.native(), sendAmount: '9000', destination: shop.publicKey(), destAsset: USDC, destMin: String(need), path: [] })]);
});

async function prepare() {
  await Promise.all([shop, relay, exchange, wallet].map(async k => {
    let a = await horizon.loadAccount(k.publicKey()).catch(e => { if (e.response?.status === 404) return null; throw e; });
    if (!a) {
      const r = await fetch('https://friendbot.stellar.org?addr=' + k.publicKey());
      if (!r.ok) throw new Error('friendbot ' + r.status);
    }
    if (k !== relay && !a?.balances.some(b => b.asset_code === 'USDC' && b.asset_issuer === USDC.issuer)) await send(k, [S.Operation.changeTrust({ asset: USDC })]);
  }));
  await refill(120);
}
let ready;
const prepared = () => ready ??= prepare().catch(e => { ready = null; console.error('prepare', e); throw new Say('The demo shop is still opening. Try again in a minute.', 503); });

// Someone who isn't Maya makes a real passkey-style signature with their own key.
function forge(challenge) {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: Buffer.from(challenge).toString('base64url'), origin: 'https://thief.example' }));
  const auth = Buffer.concat([crypto.createHash('sha256').update('thief.example').digest(), Buffer.from([5, 0, 0, 0, 0])]);
  const N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
  const raw = crypto.sign('sha256', Buffer.concat([auth, crypto.createHash('sha256').update(client).digest()]), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  let s = BigInt('0x' + raw.subarray(32).toString('hex'));
  if (s > N / 2n) s = N - s;
  return { auth, client, sig: Buffer.concat([raw.subarray(0, 32), Buffer.from(s.toString(16).padStart(64, '0'), 'hex')]) };
}

const api = {
  async config() {
    return { relay: relay.publicKey(), exchange: exchange.publicKey(), wallet: wallet.publicKey() };
  },
  async open({ key }) {
    const k = hex(key, 65);
    const r = await send(shop, [contract.call('open', addr(shop.publicKey()), bytes(crypto.randomBytes(32)), i128(PAID), bytes(k))], { soroban: true });
    return { id: Buffer.from(S.scValToNative(r.result.returnValue)).toString('hex'), hash: r.hash };
  },
  async refund({ id, amount: a }) {
    const sid = hex(id, 32), n = amount(a);
    await stub(sid);
    if (n <= PAID) await refill(Number(n) / 1e7);
    return { hash: (await send(shop, [contract.call('refund', bytes(sid), i128(n))], { soroban: true })).hash };
  },
  // The attacks run against the live contract. A refused call never becomes a
  // transaction, so there is no hash to show, only the contract's own error.
  async attack({ id, kind }) {
    const sid = hex(id, 32), s = await stub(sid), left = s.refunded - s.collected, to = relay.publicKey();
    let op;
    if (kind === 'hi') op = contract.call('refund', bytes(sid), i128(PAID * 10n));
    else if (kind === 'nv' || kind === 'em') {
      const ask = await simulate(contract.call('collect_challenge', bytes(sid), addr(to), i128(left)));
      op = contract.call('collect', bytes(sid), addr(to), i128(left), assertion({ ...forge(ask), key: kind === 'nv' ? 0 : 1 }));
    } else throw new Say('Bad request.');
    try { await simulate(op); } catch (e) { if (e.contract) return { blocked: true, error: e.contract }; throw e; }
    return { blocked: false };
  },
  async addKey({ id, key, sig }) {
    return { hash: (await send(relay, [contract.call('add_key', bytes(hex(id, 32)), bytes(hex(key, 65)), signed(sig))], { soroban: true })).hash };
  },
  // `next` is the buyer's second hop to an exchange, signed before the stub pays
  // out. Sending both here means a closed tab can't leave the money half way.
  async collect({ id, to, amount: a, sig, next }) {
    const then = next === undefined ? null : onward(next);
    if (then && then.source !== to) throw new Say('Bad request.');
    const r = await send(relay, [contract.call('collect', bytes(hex(id, 32)), addr(account(to)), i128(amount(a)), signed(sig))], { soroban: true });
    return then ? pass(then) : { hash: r.hash };
  },
  // A one-time account that carries the memo to an exchange. The buyer's browser
  // holds its key; the relay only pays for it.
  async hop({ account: a }) {
    const h = account(a);
    const tx = new S.TransactionBuilder(await rpc.getAccount(relay.publicKey()), { fee: '10000', networkPassphrase: NET }).setTimeout(60);
    hopOps(h).forEach(o => tx.addOperation(o));
    return { xdr: tx.build().toXDR() };
  },
  async openHop({ account: a, xdr }) {
    const h = account(a), theirs = parse(xdr);
    const want = JSON.stringify(hopOps(h).map(o => o.toXDR('base64')));
    if (theirs.source !== relay.publicKey() || Number(theirs.fee) > 40000 || JSON.stringify(theirs.toEnvelope().v1.tx.operations.map(o => o.toXDR('base64'))) !== want) throw new Say('Bad request.');
    return inLine(relay.publicKey(), async () => { theirs.sign(relay); return { hash: (await push(theirs)).hash }; });
  },
  forward: ({ xdr }) => pass(onward(xdr)),
};
function onward(xdr) {
  const inner = parse(xdr), [pay, drop, close] = inner.operations;
  const ok = inner.operations.length === 3 && pay.type === 'payment' && pay.asset.equals(USDC) && drop.type === 'changeTrust'
    && close.type === 'accountMerge' && close.destination === relay.publicKey() && inner.operations.every(o => !o.source);
  if (!ok) throw new Say('Bad request.');
  return inner;
}
const pass = inner => inLine(relay.publicKey(), async () => {
  const bump = S.TransactionBuilder.buildFeeBumpTransaction(relay, '10000', inner, NET);
  bump.sign(relay);
  return { hash: (await push(bump)).hash };
});
const hopOps = h => [
  S.Operation.beginSponsoringFutureReserves({ sponsoredId: h }),
  S.Operation.createAccount({ destination: h, startingBalance: '0' }),
  S.Operation.changeTrust({ source: h, asset: USDC }),
  S.Operation.endSponsoringFutureReserves({ source: h }),
];
function parse(xdr) {
  if (typeof xdr !== 'string' || xdr.length > 8000) throw new Say('Bad request.');
  try { const t = S.TransactionBuilder.fromXDR(xdr, NET); if (t instanceof S.Transaction) return t; } catch {}
  throw new Say('Bad request.');
}

// ---- http ----
const hits = new Map();
setInterval(() => hits.clear(), 3600_000).unref();
const page = () => fs.readFileSync(new URL('index.html', here), 'utf8').replace('<script>{', '<script>self.live=1</script><script type="module" src="live.js"></script>\n<script>{');
export const server = http.createServer(async (q, r) => {
  const path = new URL(q.url, 'http://x').pathname;
  const out = (code, body, type = 'application/json') => r.writeHead(code, { 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': "frame-ancestors 'none'" }).end(body);
  try {
    if (q.method === 'GET' && path === '/') return out(200, page(), 'text/html; charset=utf-8');
    if (q.method === 'GET' && path === '/live.js') return out(200, fs.readFileSync(new URL('dist/live.js', here)), 'text/javascript');
    const name = path.match(/^\/api\/(\w+)$/)?.[1];
    if (q.method !== 'POST' || !Object.hasOwn(api, name ?? '')) return out(404, '{"error":"Not found."}');
    // Easy to fake behind a proxy. It only slows down casual abuse of test money.
    const ip = (process.env.TRUST_PROXY && q.headers['x-forwarded-for']?.split(',')[0].trim()) || q.socket.remoteAddress, n = (hits.get(ip) ?? 0) + 1;
    hits.set(ip, n);
    if (n > 600) throw new Say('Too many tries. Come back in an hour.', 429);
    let raw = '';
    for await (const c of q) if ((raw += c).length > 20000) throw new Say('Too large.', 413);
    let body;
    try { body = JSON.parse(raw || '{}'); } catch { throw new Say('Bad request.'); }
    if (name !== 'config') await prepared();
    out(200, JSON.stringify(await api[name](body ?? {})));
  } catch (e) {
    if (!(e instanceof Say)) console.error(path, e);
    out(e instanceof Say ? e.code : 500, JSON.stringify({ error: e instanceof Say ? e.message : 'Something went wrong. Try again.', contract: e.contract }));
  }
});
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  server.listen(process.env.PORT ?? 4180, () => console.log('Backstub on http://localhost:' + server.address().port));
  prepared().then(() => console.log('Accounts ready'), () => {});
}
