// The buyer's side. The contract is built in, the stub is read straight from
// Stellar and the message to sign is worked out here, so the relay that submits a
// refund cannot redirect it. This page itself has to be honest, because a passkey
// prompt doesn't show the destination. That is why it belongs on Backstub's own
// domain and not on each shop's.
import {
  Account,
  Asset,
  Contract,
  Keypair,
  Memo,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from '@stellar/stellar-sdk';
import { contract as CONTRACT } from './contract.json';

const NET = Networks.TESTNET;
const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
const PAID = 120_0000000n;
const HZ = 'https://horizon-testnet.stellar.org';
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const un = h => Uint8Array.from(h.match(/../g), x => parseInt(x, 16));
const join = (...p) => {
  const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of p) {
    o.set(x, i);
    i += x.length;
  }
  return o;
};
const sha = async b => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
const big = (n, len) => {
  const o = new Uint8Array(len);
  for (let i = len - 1; i >= 0; i--) {
    o[i] = Number(n & 255n);
    n >>= 8n;
  }
  return o;
};

// What this browser knows, stub by stub. Each tab works on the stub in its address,
// so two tabs never mix. Until a stub is open, the draft holds its new passkey.
const read = (k, or) => {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? or;
  } catch {
    return or;
  }
};
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const STUBS = 'backstub-stubs',
  DRAFT = 'backstub-draft',
  LAST = 'backstub-last';
let cur = null;
const load = () => (cur ? read(STUBS, {})[cur] : read(DRAFT)) ?? {};
const save = x =>
  cur ? write(STUBS, { ...read(STUBS, {}), [cur]: { ...load(), ...x } }) : write(DRAFT, { ...load(), ...x });
function use(id) {
  cur = id;
  write(LAST, id);
  history.replaceState(null, '', '?stub=' + id);
}
function startAfresh() {
  cur = null;
  localStorage.removeItem(DRAFT);
  localStorage.removeItem(LAST);
  history.replaceState(null, '', location.pathname);
}

async function post(name, body = {}) {
  let r;
  try {
    r = await fetch('api/' + name, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Can’t reach the shop. Check your connection.');
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? 'Something went wrong. Try again.');
  return j;
}
const configured = post('config');
configured.catch(() => {});
const config = () => configured.catch(() => post('config'));

async function acct(id) {
  const r = await fetch(`${HZ}/accounts/${id}`).catch(() => {
    throw new Error('Can’t reach Stellar. Check your connection.');
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('Stellar didn’t answer. Try again.');
  return r.json();
}
const chain = new rpc.Server('https://soroban-testnet.stellar.org');
async function readStub(id) {
  const tx = new TransactionBuilder(new Account('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', '0'), {
    fee: '100',
    networkPassphrase: NET,
  })
    .setTimeout(60)
    .addOperation(new Contract(CONTRACT).call('stub', nativeToScVal(un(id), { type: 'bytes' })))
    .build();
  let r;
  for (let n = 1; !r; n++) {
    r = await chain.simulateTransaction(tx).catch(() => null);
    if (!r && n === 4) throw new Error('Can’t reach Stellar. Check your connection.');
    if (!r) await new Promise(ok => setTimeout(ok, 600 * n));
  }
  if (r.error) throw Object.assign(new Error('Stellar can’t find this stub.'), { gone: /#2\)/.test(r.error) });
  const s = scValToNative(r.result.retval);
  return { ...s, keys: s.keys.map(hex) };
}
/** Asks one of the buyer's passkeys to sign, and says which one did. */
async function approve(challenge, s) {
  // On a spare device this list is empty, and the device offers what it has.
  const mine = (load().creds ?? []).filter(c => s.keys.includes(c.key));
  const a = await navigator.credentials
    .get({
      publicKey: {
        challenge,
        allowCredentials: mine.map(c => ({ type: 'public-key', id: un(c.id) })),
        userVerification: 'required',
      },
    })
    .catch(e => {
      throw asked(e);
    });
  const auth = new Uint8Array(a.response.authenticatorData),
    client = new Uint8Array(a.response.clientDataJSON),
    sig = rawSig(new Uint8Array(a.response.signature));
  const signed = join(auth, await sha(client));
  for (const [key, k] of s.keys.entries()) {
    const pub = await crypto.subtle
      .importKey('raw', un(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
      .catch(() => null);
    if (pub && (await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, un(sig), signed)))
      return { key, auth: hex(auth), client: hex(client), sig };
  }
  throw new Error('That passkey isn’t on this stub.');
}
async function newPasskey(name, known = []) {
  if (!self.PublicKeyCredential) throw new Error('This browser doesn’t support passkeys.');
  const c = await navigator.credentials
    .create({
      publicKey: {
        rp: { name: 'Backstub' },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name, displayName: name },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        excludeCredentials: known.map(k => ({ type: 'public-key', id: un(k.id) })),
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      },
    })
    .catch(e => {
      throw e?.name === 'InvalidStateError'
        ? new Error('That device is already on this stub. Pick another one.')
        : asked(e);
    });
  const spki = c.response.getPublicKey?.();
  if (!spki || c.response.getPublicKeyAlgorithm() !== -7)
    throw new Error('This device made a type of passkey we can’t use.');
  return { id: hex(c.rawId), key: hex(spki).slice(-130) };
}
const message = async (tag, s, id, ...rest) =>
  sha(
    join(enc.encode(tag), await sha(enc.encode(NET)), enc.encode(CONTRACT), un(id), big(BigInt(s.nonce), 4), ...rest),
  );
const usdc = a => a?.balances.find(b => b.asset_code === 'USDC' && b.asset_issuer === USDC.issuer)?.balance;

// Refunds on their way to an exchange. Each has a one-time account whose key is
// only here, so an entry is dropped only once that account is gone. `sent` lists
// every payment we signed for it, because any of them may be the one that landed.
const TK = 'backstub-trips';
const trips = () => read(TK, []);
const saveTrip = t => localStorage.setItem(TK, JSON.stringify([...trips().filter(x => x.key !== t.key), t]));
const dropTrip = t => localStorage.setItem(TK, JSON.stringify(trips().filter(x => x.key !== t.key)));

const asked = e => (e?.name === 'NotAllowedError' ? new Error('Not approved. Try again when you’re ready.') : e);

const PAIDLOG = p => ['Paid from an exchange account', 0, p.hash];
const live = {
  keep: page => cur && save({ page }),
  forget: startAfresh,
  link: () => `${location.origin}${location.pathname}?stub=${cur}`,

  /** What this page should show: the stub in the address, or the last one used here. */
  async resume() {
    tidy();
    const asked = new URLSearchParams(location.search).get('stub'),
      id = asked ?? read(LAST);
    if (!id) {
      const { paid } = load();
      return paid && { bought: 1, payer: paid.from, log: [PAIDLOG(paid)] };
    }
    if (!/^[0-9a-f]{64}$/.test(id)) throw new Error('That stub link is broken. Copy it again.');
    let news;
    try {
      news = await live.look(id);
    } catch (e) {
      if (e.gone) startAfresh();
      if (e.gone && !asked) return;
      if (e.gone || !read(STUBS, {})[id]?.page) throw e;
    }
    use(id);
    return { ...load().page, ...news };
  },

  /** Asks Stellar what is on the stub. A refund may have come in from anywhere. */
  async look(id = cur, s) {
    s ??= await readStub(id);
    const page = read(STUBS, {})[id]?.page,
      cents = n => Number(n / 100000n);
    const at = { pass: 1, ref: cents(s.refunded), got: cents(s.collected), two: s.keys.length > 1 ? 1 : 0 };
    if (!page) {
      return {
        ...at,
        linked: 1,
        go: 1,
        log: [
          ['Opened from a stub link', 0, ''],
          ...(at.ref ? [[`Refunded ${(at.ref / 100).toFixed(2)} to the stub`, 0, '']] : []),
        ],
        done: [(at.got / 100).toFixed(2)],
      };
    }
    // Collected, but still on its way to the exchange: leave it to be finished.
    if (trips().some(t => t.stub === id && !t.done)) at.got = page.got;
    const log = [...page.log];
    if (at.ref > page.ref) {
      at.go = at.came = 1;
      log.push([`Refunded ${((at.ref - page.ref) / 100).toFixed(2)} to the stub`, 0, '']);
    }
    if (at.ref < page.ref) log.push(['The shop took it back after 90 days', 0, '']);
    if (at.got > page.got) {
      const t = read(STUBS, {})[id].trip,
        way = t?.sent?.[0] ?? (t?.hash && { ...t, memo: '' });
      at.done = [
        ((at.got - page.got) / 100).toFixed(2),
        ...(way ? [way.addr.slice(0, 6) + '…' + way.addr.slice(-6), way.memo, way.hash] : []),
      ];
      log.push([`Buyer collected ${at.done[0]}`, 0, '']);
    }
    return { ...at, log };
  },

  /** Finishes any refund that got stuck on its way to an exchange, and closes the accounts left behind. */
  async rescue() {
    for (const t of trips())
      try {
        const hop = Keypair.fromSecret(t.key),
          a = await acct(hop.publicKey()),
          old = Date.now() - t.at > 6e5;
        if (t.early && !old) continue; // someone may be about to use it
        if (!a) {
          if (t.done || old) dropTrip(t);
          continue;
        }
        const has = units(a);
        if (has < BigInt(t.amount) && !t.done && !old) continue; // the stub may be paying right now
        const next = { ...t, ...onward(hop, a, { addr: t.addr, memo: t.memo, amount: has }, await config(), t.sent) };
        saveTrip(next);
        await post('forward', { xdr: next.xdr, close: next.close });
        saveTrip({ ...next, done: 1 });
      } catch {
        /* tidy tries again, and so does the next visit */
      }
  },
  async sample(to) {
    const c = await config();
    return { addr: to === 'ex' ? c.exchange : c.wallet, memo: to === 'ex' ? '555001' : '' };
  },

  /** Pays for the order from the test exchange. Asking again for the same order pays once. */
  async pay() {
    if (!load().order) save({ order: hex(crypto.getRandomValues(new Uint8Array(16))) });
    const paid = await post('pay', { order: load().order });
    save({ paid });
    return { bought: 1, payer: paid.from, log: [PAIDLOG(paid)] };
  },

  async open(say) {
    let { creds, order, paid } = load(),
      stub = cur;
    if (!creds) {
      say('Confirm on your device.');
      creds = [await newPasskey('Lumen Goods, order 1042')];
      save({ creds });
    }
    say('Opening the stub on Stellar…');
    if (!stub) {
      const r = await post('open', { key: creds[0].key, order, payment: paid.hash });
      stub = r.id;
      // Don't trust the shop: the stub has to be locked to this passkey, and only this one.
      const s = await readStub(stub);
      if (!r.hash && s.keys[0] !== creds[0].key)
        throw new Error('Another tab already saved the stub for this payment. Reload the page to see it.');
      if (s.keys.join() !== creds[0].key || s.paid !== PAID)
        throw new Error('The shop opened the wrong stub. Don’t use it.');
      use(stub);
      save({ creds, opened: r.hash });
      localStorage.removeItem(DRAFT);
    }
    return { hash: load().opened };
  },

  /** A second device, approved by the first, so losing one doesn't matter. */
  async spare(say) {
    const { creds = [] } = load(),
      stub = cur;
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

  /** `had` is what the stub held before, so asking twice can't pay twice. */
  refund: (cents, had) =>
    post('refund', { id: cur, amount: String(BigInt(cents) * 100000n), had: String(BigInt(had) * 100000n) }),
  /** Asks this browser to show a notification when the stub gets a refund. */
  async bell() {
    const { push } = await config();
    if ((await Notification.requestPermission()) !== 'granted')
      throw new Error('Notifications are off for this site. You can turn them on in your browser’s settings.');
    await navigator.serviceWorker.register('sw.js');
    const { pushManager } = await navigator.serviceWorker.ready;
    const s = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: push }).catch(() => {
      throw new Error('This browser couldn’t turn on notifications. The page still shows the refund when you open it.');
    });
    const { endpoint, keys } = s.toJSON();
    await post('watch', { id: cur, endpoint, ...keys });
  },
  attack: kind => post('attack', { id: cur, kind }),

  /** Checks the destination before anyone is asked to approve anything, and says what is on the stub now. */
  async check(addr, memo) {
    if (StrKey.isValidContract(addr)) {
      // A smart wallet. The stub can pay it straight away, as long as it's there.
      if ([CONTRACT, USDC.contractId(NET)].includes(addr))
        throw new Error('That’s not a wallet. The money would be lost there.');
      const r = await chain.getLedgerEntries(new Contract(addr).getFootprint()).catch(() => {
        throw new Error('Can’t reach Stellar. Check your connection.');
      });
      if (!r.entries.length) throw new Error('No smart wallet exists at that address yet.');
      await config();
      return live.look(cur, (live.now = await readStub(cur)));
    }
    if (!StrKey.isValidEd25519PublicKey(addr)) throw new Error('That address has a typo. Copy it again.');
    if (enc.encode(memo).length > 28) throw new Error('That memo is too long. Stellar allows 28 characters.');
    const a = await acct(addr);
    if (!a) throw new Error('No Stellar account exists at that address yet.');
    if (usdc(a) === undefined) throw new Error('That account can’t receive USDC yet. Add USDC in the wallet first.');
    // Accounts that share one address between customers can say so (SEP-29).
    if (!memo && a.data?.['config.memo_required'] === 'MQ==')
      throw new Error('That’s an exchange address. It needs a memo, or the money gets lost. Pick “Exchange account”.');
    const c = await config();
    live.now = await readStub(cur);
    if (memo && live.now.refunded > live.now.collected) openEarly(cur, c);
    return live.look(cur, live.now);
  },

  /** `cents` is what the page says is being sent. Anything else isn't signed. */
  async collect({ addr, memo, cents }, say) {
    const { trip } = load(),
      stub = cur,
      c = await config();
    const s = live.now ?? (await readStub(stub));
    live.now = null;
    const left = s.refunded - s.collected;
    // Nothing left, but we did try: the money went out and only the answer got lost.
    if (left === 0n && trip && paidOut(trip, s))
      return trip.key ? live.finish(trip, { addr, memo }, c, say) : ours(trip);
    if (left === 0n) throw new Error('There’s nothing left on this stub.');
    if (left / 100000n !== BigInt(cents))
      throw new Error('The amount on this stub has changed. Go back and review it again.');

    if (early?.stub !== stub || Date.now() - early.at > 3e5) early = null;
    const hop = memo ? (early?.hop ?? Keypair.random()) : null,
      to = hop?.publicKey() ?? addr;
    const ask = await message('backstub:collect:v1', s, stub, big(left, 16), enc.encode(to));
    say('Approve on your device.');
    const sig = await approve(ask, s);
    if (!hop) {
      const trip = { stub, addr, base: String(s.collected), amount: String(left), at: Date.now() };
      save({ trip });
      say('Collecting from the stub…');
      try {
        const { hash } = await post('collect', { id: stub, to, amount: String(left), sig });
        save({ trip: { ...trip, hash } });
        return { hash, addr, memo: '' };
      } catch (e) {
        if (paidOut(trip, await readStub(stub).catch(() => s))) return ours(trip);
        throw e;
      }
    }
    say('Preparing the transfer…');
    const there = (await early?.there) ?? (await openHop(stub, hop, c, sig));
    early = null;
    // Signed before the stub pays out. It fits this address, memo and amount only,
    // and never expires, so whoever submits it can finish the trip but not change it.
    // Closing the account is a second transaction: money sent here by a stranger
    // can hold up the closing, but not the payment.
    const t = {
      ...onward(hop, there, { addr, memo, amount: left }, c),
      stub,
      base: String(s.collected),
      amount: String(left),
    };
    saveTrip(t);
    save({ trip: t });
    say('Step 1 of 2: leaving the stub…');
    let waiting = true;
    (async () => {
      while (waiting) {
        await new Promise(r => setTimeout(r, 1200));
        if (units(await acct(to).catch(() => null)) >= left && waiting)
          return say('Step 2 of 2: arriving at the exchange…');
      }
    })();
    try {
      const { hash } = await post('collect', { id: stub, to, amount: String(left), sig, next: t.xdr, close: t.close });
      return arrived(t, { hash, addr, memo });
    } catch (e) {
      // The money may have left the stub all the same. Then take it from there.
      waiting = false;
      try {
        return await live.finish(t, { addr, memo }, c, say);
      } catch (f) {
        throw f.other ? f : e;
      }
    } finally {
      waiting = false;
    }
  },

  async finish(t, { addr, memo }, c, say) {
    say('Sending it with your memo…');
    const hop = Keypair.fromSecret(t.key);
    // Whatever a stranger put on that account, it only counts once the stub has paid.
    if (!paidOut(t, await readStub(t.stub))) throw new Error('The stub hasn’t paid out yet. Try again.');
    if (!t.done) await ours(t);
    for (let n = 1; ; n++) {
      for (const s of t.sent) if (await landed(s.hash)) return arrived(t, s);
      const a = await acct(hop.publicKey()),
        has = units(a);
      if (!has) throw new Error('Stellar didn’t answer. Try again.');
      // Signed afresh for whatever is there now: a payment that failed can't be sent again.
      if (has < BigInt(t.amount)) throw new Error('Stellar didn’t answer. Try again.');
      t = { ...t, ...onward(hop, a, { addr, memo, amount: has }, c, t.sent) };
      saveTrip(t);
      save({ trip: t });
      try {
        return arrived(t, { hash: (await post('forward', { xdr: t.xdr, close: t.close })).hash, addr, memo });
      } catch (e) {
        if (n === 3) throw e;
      }
      await new Promise(r => setTimeout(r, 1500));
    }
  },
};

// The one-time account takes a few seconds to open, so it starts when the buyer
// asks to review. If that doesn't work, it opens after they approve.
let early = null;
function openEarly(stub, c) {
  if (early?.stub === stub && Date.now() - early.at < 2e5) return;
  const hop = Keypair.random();
  // Written down as finished, so it gets closed later if the buyer never goes on.
  saveTrip({ key: hop.secret(), stub, amount: '0', sent: [], done: 1, early: 1, at: Date.now() });
  early = { stub, hop, at: Date.now(), there: openHop(stub, hop, c).catch(() => null) };
}
async function openHop(id, hop, c, sig) {
  const to = hop.publicKey();
  // The shop's sequence number may move on while we sign, so allow a few tries.
  for (let n = 1; ; n++) {
    const tx = TransactionBuilder.fromXDR((await post('hop', { account: to })).xdr, NET);
    const whose = { [c.relay]: 'relay', [to]: 'mine' },
      all = tx.operations.map(o => whose[o.source] + ' ' + o.type);
    if (
      all.join() !==
      'relay beginSponsoringFutureReserves,relay createAccount,mine changeTrust,mine endSponsoringFutureReserves'
    )
      throw new Error('The shop sent something unexpected. Nothing was signed.');
    tx.sign(hop);
    try {
      const { ledger } = await post('openHop', { id, account: to, xdr: tx.toXDR(), sig });
      // A new account's sequence number starts at its ledger, shifted by 32 bits.
      return { id: to, sequence: String(BigInt(ledger) << 32n) };
    } catch (e) {
      const there = await acct(to);
      if (there) return there;
      if (!sig || n === 5) throw e;
    }
  }
}
/** The stub is empty, but another device may have emptied it. Only Stellar knows where the money went. */
async function ours(t) {
  if (t.hash) return { hash: t.hash, addr: t.addr, memo: '' };
  const mine = t.key ? Keypair.fromSecret(t.key).publicKey() : t.addr;
  const { sequence } = await chain.getLatestLedger(),
    age = Math.ceil((Date.now() - (t.at ?? 0)) / 4000) + 60;
  const { events } = await chain
    .getEvents({
      startLedger: sequence - Math.min(age, 9000),
      limit: 100,
      filters: [
        {
          type: 'contract',
          contractIds: [CONTRACT],
          topics: [
            [
              nativeToScVal('collected', { type: 'symbol' }).toXDR('base64'),
              nativeToScVal(un(t.stub), { type: 'bytes' }).toXDR('base64'),
            ],
          ],
        },
      ],
    })
    .catch(() => {
      throw new Error('Can’t reach Stellar. Check your connection.');
    });
  const paid = events.map(e => ({ hash: e.txHash, to: scValToNative(e.value).to })),
    hit = paid.findLast(e => e.to === mine);
  if (hit) return { hash: hit.hash, addr: t.addr, memo: '' };
  if (t.key && !paid.length) return; // too long ago to look up; what's in the one-time account decides
  if (t.key) saveTrip({ ...t, done: 1 }); // nothing will come, so close that account
  save({ trip: null });
  throw Object.assign(
    new Error(
      paid.length
        ? 'Another device collected this refund first. Nothing was sent to this address.'
        : 'This refund was collected a while ago. Look up the stub on Stellar to see where it went.',
    ),
    { other: true },
  );
}
const paidOut = (t, s) => s.collected >= BigInt(t.base) + BigInt(t.amount);
const units = a => BigInt((usdc(a) ?? '0').replace('.', ''));
async function landed(hash) {
  const r = await fetch(`${HZ}/transactions/${hash}`).catch(() => {
    throw new Error('Can’t reach Stellar. Check your connection.');
  });
  if (r.status === 404) return false;
  if (!r.ok) throw new Error('Stellar didn’t answer. Try again.');
  return (await r.json()).successful;
}
let tidying;
/** Looks after unfinished trips for a minute or so. */
function tidy(n = 6) {
  clearTimeout(tidying);
  live
    .rescue()
    .catch(() => {})
    .then(() => {
      if (n > 1 && trips().length) tidying = setTimeout(tidy, 8000, n - 1);
    });
}
/** The money is there. The entry stays until the one-time account is closed too. */
function arrived(t, { hash, addr, memo }) {
  t = { ...t, done: 1, sent: [{ hash, addr, memo }, ...t.sent] };
  saveTrip(t);
  save({ trip: t });
  clearTimeout(tidying);
  tidying = setTimeout(tidy, 8000);
  return { hash, addr, memo };
}

function onward(hop, account, { addr, memo, amount }, c, before = []) {
  const n = amount.toString().padStart(8, '0'),
    from = new Account(account.id, account.sequence);
  const tx = (ops, note) => {
    const b = new TransactionBuilder(from, { fee: '100', networkPassphrase: NET }).setTimeout(0);
    ops.forEach(o => b.addOperation(o));
    if (note) b.addMemo(Memo.text(note));
    const t = b.build();
    t.sign(hop);
    return t;
  };
  const pay = amount
    ? tx([Operation.payment({ destination: addr, asset: USDC, amount: n.slice(0, -7) + '.' + n.slice(-7) })], memo)
    : null;
  const close = tx([
    Operation.changeTrust({ asset: USDC, limit: '0' }),
    Operation.accountMerge({ destination: c.relay }),
  ]);
  return {
    key: hop.secret(),
    addr,
    memo,
    xdr: pay?.toXDR(),
    close: close.toXDR(),
    sent: pay ? [{ hash: hex(pay.hash()), addr, memo }, ...before] : before,
    at: Date.now(),
  };
}

function rawSig(der) {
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

self.liveReady(live);
