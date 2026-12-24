// The buyer's side. The contract is built in, the stub is read straight from
// Stellar and the message to sign is worked out here, so the relay that submits a
// refund cannot redirect it. This page itself has to be honest, because a passkey
// prompt doesn't show the destination. That is why it belongs on Backstub's own
// domain and not on each shop's.
import { Account, Asset, Contract, Keypair, Memo, Networks, Operation, StrKey, TransactionBuilder, nativeToScVal, rpc, scValToNative } from '@stellar/stellar-sdk';
import { contract as CONTRACT } from './contract.json';

const NET = Networks.TESTNET;
const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
const PAID = 120_0000000n;
const HZ = 'https://horizon-testnet.stellar.org';
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const un = h => Uint8Array.from(h.match(/../g), x => parseInt(x, 16));
const join = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
const sha = async b => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
const big = (n, len) => { const o = new Uint8Array(len); for (let i = len - 1; i >= 0; i--) { o[i] = Number(n & 255n); n >>= 8n; } return o; };

const K = 'backstub';
const load = () => { try { return JSON.parse(localStorage.getItem(K)) ?? {}; } catch { return {}; } };
const save = x => localStorage.setItem(K, JSON.stringify({ ...load(), ...x }));

async function post(name, body = {}) {
  let r;
  try { r = await fetch('api/' + name, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw new Error('Can’t reach the shop. Check your connection.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? 'Something went wrong. Try again.');
  return j;
}
const configured = post('config');
configured.catch(() => {});
const config = () => configured.catch(() => post('config'));

async function acct(id) {
  const r = await fetch(`${HZ}/accounts/${id}`).catch(() => { throw new Error('Can’t reach Stellar. Check your connection.'); });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('Stellar didn’t answer. Try again.');
  return r.json();
}
const chain = new rpc.Server('https://soroban-testnet.stellar.org');
async function readStub(id) {
  const tx = new TransactionBuilder(new Account('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', '0'), { fee: '100', networkPassphrase: NET }).setTimeout(60)
    .addOperation(new Contract(CONTRACT).call('stub', nativeToScVal(un(id), { type: 'bytes' }))).build();
  const r = await chain.simulateTransaction(tx).catch(() => { throw new Error('Can’t reach Stellar. Check your connection.'); });
  if (r.error) throw new Error('Stellar can’t find this stub.');
  const s = scValToNative(r.result.retval);
  return { ...s, keys: s.keys.map(hex) };
}
/** Asks one of the buyer's passkeys to sign, and says which one did. */
async function approve(challenge, s) {
  // On a spare device this list is empty, and the device offers what it has.
  const mine = load().creds.filter(c => s.keys.includes(c.key));
  const a = await navigator.credentials.get({ publicKey: { challenge, allowCredentials: mine.map(c => ({ type: 'public-key', id: un(c.id) })), userVerification: 'required' } }).catch(e => { throw asked(e); });
  const auth = new Uint8Array(a.response.authenticatorData), client = new Uint8Array(a.response.clientDataJSON), sig = rawSig(new Uint8Array(a.response.signature));
  const signed = join(auth, await sha(client));
  for (const [key, k] of s.keys.entries()) {
    const pub = await crypto.subtle.importKey('raw', un(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']).catch(() => null);
    if (pub && await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, un(sig), signed)) return { key, auth: hex(auth), client: hex(client), sig };
  }
  throw new Error('That passkey isn’t on this stub.');
}
async function newPasskey(name, known = []) {
  if (!self.PublicKeyCredential) throw new Error('This browser doesn’t support passkeys.');
  const c = await navigator.credentials.create({ publicKey: {
    rp: { name: 'Backstub' },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name, displayName: name },
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    excludeCredentials: known.map(k => ({ type: 'public-key', id: un(k.id) })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  } }).catch(e => { throw e?.name === 'InvalidStateError' ? new Error('That device is already on this stub. Pick another one.') : asked(e); });
  const spki = c.response.getPublicKey?.();
  if (!spki || c.response.getPublicKeyAlgorithm() !== -7) throw new Error('This device made a type of passkey we can’t use.');
  return { id: hex(c.rawId), key: hex(spki).slice(-130) };
}
const message = async (tag, s, id, ...rest) => sha(join(enc.encode(tag), await sha(enc.encode(NET)), enc.encode(CONTRACT), un(id), big(BigInt(s.nonce), 4), ...rest));
const usdc = a => a?.balances.find(b => b.asset_code === 'USDC' && b.asset_issuer === USDC.issuer)?.balance;

// Refunds on their way to an exchange. Each has a one-time account whose key is
// only here, so an entry is dropped only once that account is gone.
const TK = 'backstub-trips';
const trips = () => { try { return JSON.parse(localStorage.getItem(TK)) ?? []; } catch { return []; } };
const saveTrip = t => localStorage.setItem(TK, JSON.stringify([...trips().filter(x => x.key !== t.key), t]));
const dropTrip = t => localStorage.setItem(TK, JSON.stringify(trips().filter(x => x.key !== t.key)));

const asked = e => e?.name === 'NotAllowedError' ? new Error('Not approved. Try again when you’re ready.') : e;

const live = {
  keep: page => save({ page }),
  forget() { localStorage.removeItem(K); history.replaceState(null, '', location.pathname); },
  link: () => `${location.origin}${location.pathname}?stub=${load().stub}`,

  /** What this page should show: where we left off, or the stub in the link. */
  async resume() {
    live.rescue().catch(() => {});
    const id = new URLSearchParams(location.search).get('stub');
    if (!id || id === load().stub) return load().page;
    if (!/^[0-9a-f]{64}$/.test(id)) throw new Error('That stub link is broken. Copy it again.');
    const s = await readStub(id);
    localStorage.removeItem(K);
    save({ stub: id, creds: [] });
    const cents = n => Number(n / 100000n);
    return { linked: 1, pass: 1, ref: cents(s.refunded), got: cents(s.collected), go: 1, two: s.keys.length > 1 ? 1 : 0, log: [['Opened from a stub link', 0, '']], done: [(cents(s.collected) / 100).toFixed(2)] };
  },

  /** Finishes any refund that got stuck between the stub and an exchange. */
  async rescue() {
    for (const t of trips()) {
      const a = await acct(Keypair.fromSecret(t.key).publicKey());
      if (Number(usdc(a)) > 0) await post('forward', { xdr: t.xdr }).then(() => dropTrip(t), () => {});
      else if (!a && Date.now() - t.at > 864e5) dropTrip(t);
    }
  },
  async sample(to) { const c = await config(); return { addr: to === 'ex' ? c.exchange : c.wallet, memo: to === 'ex' ? '555001' : '' }; },

  async open(say) {
    let { creds, stub } = load();
    if (!creds) {
      say('Confirm on your device.');
      creds = [await newPasskey('Lumen Goods, order 1042')];
      save({ creds });
    }
    say('Opening the stub on Stellar…');
    if (!stub) {
      const r = await post('open', { key: creds[0].key });
      stub = r.id;
      // Don't trust the shop: the stub has to be locked to this passkey, and only this one.
      const s = await readStub(stub);
      if (s.keys.join() !== creds[0].key || s.paid !== PAID) throw new Error('The shop opened the wrong stub. Don’t use it.');
      save({ stub, opened: r.hash });
      history.replaceState(null, '', '?stub=' + stub);
    }
    return { hash: load().opened };
  },

  /** A second device, approved by the first, so losing one doesn't matter. */
  async spare(say) {
    const { stub, creds } = load();
    let extra = load().extra;
    if (!extra) {
      say('Pick your other device.');
      extra = await newPasskey('Lumen Goods, order 1042 (spare)', creds);
      save({ extra });
    }
    const s = await readStub(stub);
    if (!s.keys.includes(extra.key)) {
      say('Now approve it with the first one.');
      const sig = await approve(await message('backstub:add_key:v1', s, stub, un(extra.key)), s);
      say('Adding it on Stellar…');
      const { hash } = await post('addKey', { id: stub, key: extra.key, sig });
      save({ creds: [...creds, extra], extra: null });
      return { hash };
    }
    save({ creds: [...creds, extra], extra: null });
    return {};
  },

  refund: cents => post('refund', { id: load().stub, amount: String(BigInt(cents) * 100000n) }),
  attack: kind => post('attack', { id: load().stub, kind }),

  /** Checks the destination before anyone is asked to approve anything. */
  async check(addr, memo) {
    if (!StrKey.isValidEd25519PublicKey(addr)) throw new Error('That address has a typo. Copy it again.');
    if (enc.encode(memo).length > 28) throw new Error('That memo is too long. Stellar allows 28 characters.');
    const a = await acct(addr);
    if (!a) throw new Error('No Stellar account exists at that address yet.');
    if (usdc(a) === undefined) throw new Error('That account can’t receive USDC yet. Add USDC in the wallet first.');
    await config();
    live.now = await readStub(load().stub);
  },

  async collect({ addr, memo }, say) {
    const { stub, trip } = load(), c = await config();
    const s = live.now ?? await readStub(stub);
    live.now = null;
    const left = s.refunded - s.collected;
    // Nothing left, but we did try: the money went out and only the answer got lost.
    if (left === 0n && trip) return trip.key ? live.finish(trip, { addr, memo }, c, say) : { hash: trip.hash, addr: trip.addr, memo: '' };
    if (left === 0n) throw new Error('There’s nothing left on this stub.');

    const hop = memo ? Keypair.random() : null, to = hop?.publicKey() ?? addr;
    const ask = await message('backstub:collect:v1', s, stub, big(left, 16), enc.encode(to));
    say('Approve on your device.');
    const sig = await approve(ask, s);
    if (!hop) {
      save({ trip: { addr } });
      say('Collecting from the stub…');
      const { hash } = await post('collect', { id: stub, to, amount: String(left), sig });
      save({ trip: { addr, hash } });
      return { hash, addr, memo: '' };
    }
    say('Preparing the transfer…');
    // The shop's sequence number may move on while we sign, so allow a few tries.
    for (let n = 1; ; n++) {
      const tx = TransactionBuilder.fromXDR((await post('hop', { account: to })).xdr, NET);
      const mine = tx.operations.map(o => o.type + (o.source ? '*' : ''));
      if (tx.source !== c.relay || mine.join() !== 'beginSponsoringFutureReserves,createAccount,changeTrust*,endSponsoringFutureReserves*') throw new Error('The shop sent something unexpected. Nothing was signed.');
      tx.sign(hop);
      try { await post('openHop', { account: to, xdr: tx.toXDR() }); break; } catch (e) { if (await acct(to)) break; if (n === 3) throw e; }
    }
    let there;
    for (let i = 0; !there && i < 20; i++) { if (i) await new Promise(r => setTimeout(r, 700)); there = await acct(to); }
    if (!there) throw new Error('Stellar didn’t answer. Try again.');
    // Signed before the stub pays out. It fits this address, memo and amount only,
    // and never expires, so whoever submits it can finish the trip but not change it.
    const t = onward(hop, there, { addr, memo, amount: left }, c);
    saveTrip(t); save({ trip: t });
    say('Sending it with your memo…');
    const { hash } = await post('collect', { id: stub, to, amount: String(left), sig, next: t.xdr });
    dropTrip(t); save({ trip: { ...t, hash } });
    return { hash, addr, memo };
  },

  async finish(t, { addr, memo }, c, say) {
    say('Sending it with your memo…');
    const hop = Keypair.fromSecret(t.key), a = await acct(hop.publicKey());
    if (a) {
      if (!(Number(usdc(a)) > 0)) throw new Error('Stellar didn’t answer. Try again.');
      if (addr !== t.addr || memo !== t.memo) saveTrip(t = onward(hop, a, { addr, memo, amount: BigInt(usdc(a).replace('.', '')) }, c));
      t.hash = (await post('forward', { xdr: t.xdr })).hash;
      save({ trip: t });
    }
    dropTrip(t);
    return t;
  },
};

function onward(hop, account, { addr, memo, amount }, c) {
  const n = amount.toString().padStart(8, '0');
  const b = new TransactionBuilder(new Account(account.id, account.sequence), { fee: '100', networkPassphrase: NET })
    .addOperation(Operation.payment({ destination: addr, asset: USDC, amount: n.slice(0, -7) + '.' + n.slice(-7) }))
    .addOperation(Operation.changeTrust({ asset: USDC, limit: '0' }))
    .addOperation(Operation.accountMerge({ destination: c.relay }))
    .setTimeout(0);
  if (memo) b.addMemo(Memo.text(memo));
  const tx = b.build();
  tx.sign(hop);
  return { key: hop.secret(), addr, memo, xdr: tx.toXDR(), hash: tx.hash().toString('hex'), at: Date.now() };
}

function rawSig(der) {
  const N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'), out = [];
  let i = 2;
  for (let k = 0; k < 2; k++) { const len = der[i + 1]; out.push(BigInt('0x' + hex(der.slice(i + 2, i + 2 + len)))); i += 2 + len; }
  if (out[1] > N / 2n) out[1] = N - out[1];
  return out.map(v => v.toString(16).padStart(64, '0')).join('');
}

self.liveReady(live);
