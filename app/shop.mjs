// The demo shop's back end. It opens stubs, pays refunds and covers network
// fees. It never holds the buyer's passkey, so it cannot collect a refund.
// server.mjs runs it on a computer, worker/ on Cloudflare.
import crypto from 'node:crypto';
import * as S from '@stellar/stellar-sdk';
import { pushKey, ring, subscription } from './push.mjs';
import place from './contract.json' with { type: 'json' };

const CONTRACT = place.contract;
let shop, relay, exchange, wallet, lanes, hopLanes, secret, bell, book;
/** Takes one random seed, or the accounts that setup.mjs made. `store` keeps who wants to hear about refunds. */
export function openShop({ seed, accounts, store }) {
  if (!accounts && !(seed?.length >= 32)) throw new Error('BACKSTUB_SEED needs at least 32 random characters.');
  const derive = (from, k) =>
    S.Keypair.fromRawEd25519Seed(
      crypto
        .createHmac('sha256', from)
        .update('backstub:' + k)
        .digest(),
    );
  [shop, relay, exchange, wallet] = ['shop', 'relay', 'exchange', 'wallet'].map(k =>
    accounts ? S.Keypair.fromSecret(accounts[k]) : derive(seed, k),
  );
  secret = seed ?? accounts.shop;
  bell = pushKey(secret);
  const m = new Map();
  book = store ?? { get: async k => m.get(k), put: async (k, v) => void m.set(k, v) };
  // An account can only have one transaction on its way. With several accounts
  // to send from, people using the shop at the same time don't wait for each other.
  const many = kind => [1, 2, 3, 4].map(n => derive(seed ?? accounts.relay, kind + n));
  lanes = many('lane').map(k => ({ k, busy: 0 }));
  hopLanes = many('hop');
}
const NET = S.Networks.TESTNET,
  PAID = 120_0000000n;
const USDC = new S.Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
const rpc = new S.rpc.Server('https://soroban-testnet.stellar.org');
const horizon = new S.Horizon.Server('https://horizon-testnet.stellar.org');
const contract = new S.Contract(CONTRACT);
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Say extends Error {
  constructor(m, code = 400) {
    super(m);
    this.code = code;
  }
}

// ---- sending ----
// A transaction expires before we stop waiting for it (see settle), so when we
// say it didn't work, it can't still happen.
const EXPIRES = 30;
// One transaction at a time per account, so sequence numbers never collide.
const line = new Map();
const inLine = (k, job) => {
  const run = (line.get(k) ?? Promise.resolve()).then(job, job);
  line.set(
    k,
    run.catch(() => {}),
  );
  return run;
};
async function settle(tx, hash) {
  // Cloudflare allows 50 outgoing requests per call, so don't ask too often.
  for (let i = 0; i < 18; i++) {
    await sleep(i < 10 ? 800 : 3000);
    // One lost answer says nothing about the transaction. Keep asking.
    const r = await rpc.getTransaction(hash).catch(() => ({}));
    if (r.status === 'SUCCESS') return r;
    if (r.status === 'FAILED') throw new Say('Something else changed at the same moment. Try again.', 502);
    // Now and then one gets dropped on the way. It's the same transaction, so it can't count twice.
    if (i % 5 === 4) await rpc.sendTransaction(tx).catch(() => {});
  }
  throw new Say('Stellar is taking too long to answer. Try again in a moment.', 504);
}
// Right after a transaction, Stellar's servers can still give out the old sequence
// number. So remember the last one that was used.
const used = new Map();
async function next(k) {
  const a = await rpc.getAccount(k),
    mine = used.get(k);
  return mine > BigInt(a.sequenceNumber()) ? new S.Account(k, String(mine)) : a;
}
/** Tries a call without sending it. Stellar's public server is sometimes too busy, so ask a few times. */
async function rehearse(tx) {
  for (let n = 1; ; n++) {
    try {
      return await rpc.simulateTransaction(tx);
    } catch (e) {
      if (n === 4) throw new Say('Stellar is busy. Try again in a moment.', 503);
      await sleep(600 * n);
    }
  }
}
class Busy extends Say {}
async function push(tx) {
  const sent = await rpc.sendTransaction(tx);
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
    console.error('send', sent.status, JSON.stringify(sent.errorResult?.result ?? null)?.slice(0, 300));
    used.delete(tx.source);
    throw new Busy('Stellar is busy. Try again.', 503);
  }
  if (tx.source) used.set(tx.source, BigInt(tx.sequence));
  try {
    return { hash: sent.hash, result: await settle(tx, sent.hash) };
  } catch (e) {
    used.delete(tx.source);
    throw e;
  }
}
const send = (from, ops, { finish = tx => tx, memo } = {}) =>
  inLine(from.publicKey(), async () => {
    for (let n = 1; ; n++) {
      const b = new S.TransactionBuilder(await next(from.publicKey()), {
        fee: '100000',
        networkPassphrase: NET,
      }).setTimeout(EXPIRES);
      ops.forEach(o => b.addOperation(o));
      if (memo) b.addMemo(S.Memo.text(memo));
      const tx = await finish(b.build());
      tx.sign(from);
      // Busy means it was never accepted, so sending a new one can't do it twice.
      try {
        return await push(tx);
      } catch (e) {
        if (!(e instanceof Busy) || n === 3) throw e;
      }
      await sleep(1500 * n);
    }
  });
/** Sends from whichever lane is free. */
async function onLane(ops, how) {
  const lane = lanes.reduce((a, b) => (b.busy < a.busy ? b : a));
  lane.busy++;
  try {
    return await send(lane.k, ops, how);
  } finally {
    lane.busy--;
  }
}
const invoke = op => onLane([op], { finish: tx => authorize(tx, op) });
/** Adds what the contract needs: the shop's approval, if it asks for one, and the resources. */
async function authorize(tx, op) {
  const from = t =>
    new S.TransactionBuilder(new S.Account(t.source, String(BigInt(t.sequence) - 1n)), {
      fee: '100000',
      networkPassphrase: NET,
    }).setTimeout(EXPIRES);
  let sim = await rehearse(tx);
  if (sim.error) throw refused(sim.error);
  if (sim.result.auth.length) {
    const auth = await Promise.all(sim.result.auth.map(e => S.authorizeEntry(e, shop, sim.latestLedger + 12, NET)));
    tx = from(tx)
      .addOperation(S.Operation.invokeHostFunction({ func: op.body.invokeHostFunctionOp.hostFunction, auth }))
      .build();
    sim = await rehearse(tx);
    if (sim.error) throw refused(sim.error);
  }
  return S.rpc.assembleTransaction(tx, sim).build();
}
async function simulate(op) {
  const tx = new S.TransactionBuilder(new S.Account(relay.publicKey(), '0'), { fee: '100', networkPassphrase: NET })
    .setTimeout(60)
    .addOperation(op)
    .build();
  const r = await rehearse(tx);
  if (r.error) throw refused(r.error);
  return S.scValToNative(r.result.retval);
}
const CODES = {
  2: 'That stub doesn’t exist.',
  4: 'That’s more than the buyer paid.',
  5: 'There’s nothing left on this stub.',
  6: 'That passkey isn’t on this stub.',
  7: 'The approval doesn’t match this request. Try again.',
  10: 'The buyer still has time to collect.',
  13: 'This stub has changed. Reload the page.',
};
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
const hex = (v, n) => {
  if (typeof v !== 'string' || !new RegExp(`^[0-9a-f]{${n * 2}}$`).test(v)) throw new Say('Bad request.');
  return Buffer.from(v, 'hex');
};
const blob = v => {
  if (typeof v !== 'string' || v.length > 4096 || !/^([0-9a-f]{2})+$/.test(v)) throw new Say('Bad request.');
  return Buffer.from(v, 'hex');
};
const amount = v => {
  if (typeof v !== 'string' || !/^[1-9]\d{0,17}$/.test(v)) throw new Say('Bad amount.');
  return BigInt(v);
};
const payee = v => {
  if (typeof v === 'string' && S.StrKey.isValidContract(v)) return v;
  return account(v);
};
const account = v => {
  if (typeof v !== 'string' || !S.StrKey.isValidEd25519PublicKey(v)) throw new Say('Bad address.');
  return v;
};
const assertion = a =>
  S.nativeToScVal(
    { auth_data: a.auth, client_data: a.client, key: a.key, signature: a.sig },
    {
      type: {
        auth_data: ['symbol', 'bytes'],
        client_data: ['symbol', 'bytes'],
        key: ['symbol', 'u32'],
        signature: ['symbol', 'bytes'],
      },
    },
  );
const signed = s =>
  assertion({
    auth: blob(s?.auth),
    client: blob(s?.client),
    sig: hex(s?.sig, 64),
    key: [0, 1, 2].includes(s?.key) ? s.key : 0,
  });

async function stub(id) {
  const s = await simulate(contract.call('stub', bytes(id)));
  if (s.shop !== shop.publicKey()) throw new Say('That stub belongs to another shop.');
  return s;
}

/** Nobody waits for this, and a refund never fails because of it. */
async function tell(id, n) {
  try {
    const all = (await book.get('watch:' + id)) ?? [];
    const amount = (Number(n) / 1e7).toFixed(2);
    const there = await Promise.all(
      all.map(d =>
        ring(d, { id, amount }, bell, 'https://backstub.pages.dev').catch(e => {
          console.error(e.message);
          return true;
        }),
      ),
    );
    if (there.includes(false))
      await inLine('watch' + id, async () => {
        const gone = all.filter((_, i) => !there[i]).map(d => d.endpoint);
        await book.put(
          'watch:' + id,
          ((await book.get('watch:' + id)) ?? []).filter(d => !gone.includes(d.endpoint)),
        );
      });
  } catch (e) {
    console.error('tell', e.message);
  }
}

// ---- test money goes round in a circle ----
const usdcOf = async k =>
  Number(
    (await horizon.loadAccount(k)).balances.find(b => b.asset_code === 'USDC' && b.asset_issuer === USDC.issuer)
      ?.balance ?? 0,
  );
/** Waits only if this account can't pay right now. Running low, it tops up while nobody waits. */
async function stock(k, need) {
  const has = await usdcOf(k.publicKey());
  if (has < need) return refill(k, need);
  if (has < ENOUGH) refill(k, ENOUGH).catch(e => console.error('refill', e.message));
}
const ENOUGH = 600;
const refill = (k, need) =>
  inLine('refill', async () => {
    const to = k.publicKey();
    if ((await usdcOf(to)) >= need) return;
    for (const other of [wallet, shop, exchange]) {
      if (other === k) continue;
      const spare = (await usdcOf(other.publicKey())) - (other === wallet ? 0 : ENOUGH);
      if (spare > 0)
        await send(other, [S.Operation.payment({ destination: to, asset: USDC, amount: spare.toFixed(7) })]);
    }
    if ((await usdcOf(to)) >= need) return;
    // Refunds nobody collects stay on their stubs, so now and then buy more with free test XLM.
    const rich = S.Keypair.random();
    if (!(await fetch('https://friendbot.stellar.org?addr=' + rich.publicKey())).ok)
      throw new Say('The demo is out of test money. Try again later.', 503);
    await send(rich, [
      S.Operation.pathPaymentStrictSend({
        sendAsset: S.Asset.native(),
        sendAmount: '9000',
        destination: to,
        destAsset: USDC,
        destMin: String(need),
        path: [],
      }),
    ]);
  });

// Opening stubs and one-time accounts uses up XLM. Top up long before it runs out.
let fuelled = 0;
async function fuel() {
  if (Date.now() - fuelled < 6e5) return;
  fuelled = Date.now();
  for (const k of [relay, shop]) {
    const a = await horizon.loadAccount(k.publicKey()),
      xlm = Number(a.balances.find(b => b.asset_type === 'native').balance);
    if (xlm - (2 + a.subentry_count + a.num_sponsoring - a.num_sponsored) / 2 > 2000) continue;
    const more = S.Keypair.random();
    if (!(await fetch('https://friendbot.stellar.org?addr=' + more.publicKey())).ok)
      throw new Error('friendbot is out');
    return void (await send(more, [S.Operation.accountMerge({ destination: k.publicKey() })]));
  }
}
const topUp = () => {
  fuel().catch(e => console.error('fuel', e.message));
};

async function prepare() {
  await Promise.all(
    [shop, relay, exchange, wallet, ...lanes.map(l => l.k), ...hopLanes].map(async k => {
      let a = await horizon.loadAccount(k.publicKey()).catch(e => {
        if (e.response?.status === 404) return null;
        throw e;
      });
      if (!a) {
        const r = await fetch('https://friendbot.stellar.org?addr=' + k.publicKey());
        if (!r.ok) throw new Error('friendbot ' + r.status);
      }
      if (
        [shop, exchange, wallet].includes(k) &&
        !a?.balances.some(b => b.asset_code === 'USDC' && b.asset_issuer === USDC.issuer)
      )
        await send(k, [S.Operation.changeTrust({ asset: USDC })]);
    }),
  );
  // The way Stellar accounts say "payments to me need a memo" (SEP-29), as exchanges do.
  const flag = 'config.memo_required',
    ex = await horizon.loadAccount(exchange.publicKey());
  if (!ex.data_attr[flag]) await send(exchange, [S.Operation.manageData({ name: flag, value: '1' })]);
  await refill(exchange, 120);
  await refill(shop, 120);
}
let ready;
export const prepared = () =>
  (ready ??= prepare().catch(e => {
    ready = null;
    console.error('prepare', e);
    throw new Say('The demo shop is still opening. Try again in a minute.', 503);
  }));

// Someone who isn't Maya makes a real passkey-style signature with their own key.
async function forge(challenge) {
  const { subtle } = globalThis.crypto,
    how = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
  const { privateKey } = await subtle.generateKey(how, false, ['sign']);
  const client = Buffer.from(
    JSON.stringify({
      type: 'webauthn.get',
      challenge: Buffer.from(challenge).toString('base64url'),
      origin: 'https://thief.example',
    }),
  );
  const auth = Buffer.concat([
    crypto.createHash('sha256').update('thief.example').digest(),
    Buffer.from([5, 0, 0, 0, 0]),
  ]);
  const N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
  const raw = Buffer.from(
    await subtle.sign(how, privateKey, Buffer.concat([auth, crypto.createHash('sha256').update(client).digest()])),
  );
  let s = BigInt('0x' + raw.subarray(32).toString('hex'));
  if (s > N / 2n) s = N - s;
  return {
    auth,
    client,
    sig: Buffer.concat([raw.subarray(0, 32), Buffer.from(s.toString(16).padStart(64, '0'), 'hex')]),
  };
}

const api = {
  async config() {
    return { relay: relay.publicKey(), exchange: exchange.publicKey(), wallet: wallet.publicKey(), push: bell.public };
  },
  // The test exchange pays for the order from the wallet all its customers share. The
  // buyer's browser makes up `order` and tells only the shop, which turns it into the
  // memo to pay with. So nobody else can claim this payment as theirs.
  async pay({ order }) {
    const memo = orderMemo(order);
    if (!orders.has(order)) {
      const paying = stock(exchange, Number(PAID) / 1e7).then(() =>
        onLane(
          [
            S.Operation.payment({
              source: exchange.publicKey(),
              destination: shop.publicKey(),
              asset: USDC,
              amount: '120',
            }),
          ],
          {
            memo,
            finish: tx => {
              tx.sign(exchange);
              return tx;
            },
          },
        ),
      );
      orders.set(order, paying);
      paying.catch(() => orders.delete(order));
    }
    return { hash: (await orders.get(order)).hash, from: exchange.publicKey(), memo };
  },
  // The payment's own hash is the order hash, so a payment can only open one stub.
  async open({ key, order, payment }) {
    const k = hex(key, 65),
      hash = hex(payment, 32),
      got = await received(payment, orderMemo(order));
    topUp();
    let r;
    try {
      r = await invoke(contract.call('open', addr(shop.publicKey()), bytes(hash), i128(got), bytes(k)));
    } catch (e) {
      // It may be open already: the answer got lost last time, or another tab was faster.
      // The buyer's browser checks whose it is.
      const id = Buffer.from(await simulate(contract.call('stub_id', addr(shop.publicKey()), bytes(hash))));
      await stub(id).catch(() => {
        throw e;
      });
      return { id: id.toString('hex'), hash: null };
    }
    return { id: Buffer.from(S.scValToNative(r.result.returnValue)).toString('hex'), hash: r.hash };
  },
  // `had` is the total the caller last saw refunded. The contract refuses a refund
  // that doesn't build on it, so asking again after a lost answer can't pay twice.
  refund({ id, amount: a, had }) {
    const sid = hex(id, 32),
      n = amount(a);
    const before = had === '0' ? 0n : amount(had);
    return inLine('refund' + id, async () => {
      const paid = async () => (await stub(sid)).refunded === before + n;
      if (await paid()) return { hash: null, already: true };
      if (n <= PAID) await stock(shop, Number(n) / 1e7);
      try {
        const { hash } = await invoke(contract.call('refund', bytes(sid), i128(n), i128(before)));
        tell(id, n);
        return { hash };
      } catch (e) {
        if (await paid().catch(() => false)) {
          tell(id, n);
          return { hash: null, already: true };
        }
        throw e;
      }
    });
  },
  /** Remembers a device that wants to hear when this stub is refunded. */
  async watch({ id, ...device }) {
    const d = subscription(device);
    if (!d) throw new Say('This browser’s notifications aren’t supported.');
    await stub(hex(id, 32));
    return inLine('watch' + id, async () => {
      const all = ((await book.get('watch:' + id)) ?? []).filter(x => x.endpoint !== d.endpoint);
      if (all.length >= 5) throw new Say('Enough devices already get notifications for this stub.', 422);
      await book.put('watch:' + id, [...all, d]);
      return {};
    });
  },
  // The attacks run against the live contract. A refused call never becomes a
  // transaction, so there is no hash to show, only the contract's own error.
  async attack({ id, kind }) {
    const sid = hex(id, 32),
      s = await stub(sid),
      left = s.refunded - s.collected,
      to = relay.publicKey();
    let op;
    if (kind === 'hi') op = contract.call('refund', bytes(sid), i128(PAID * 10n), i128(s.refunded));
    else if (kind === 'nv') {
      // send it to a staff wallet, with a signature of their own
      const ask = await simulate(contract.call('collect_challenge', bytes(sid), addr(to), i128(left)));
      op = contract.call('collect', bytes(sid), addr(to), i128(left), assertion({ ...(await forge(ask)), key: 0 }));
    } else if (kind === 'em') {
      // add a phone of their own to the stub
      const phone = bytes(crypto.createECDH('prime256v1').generateKeys());
      const ask = await simulate(contract.call('add_key_challenge', bytes(sid), phone));
      op = contract.call('add_key', bytes(sid), phone, assertion({ ...(await forge(ask)), key: 0 }));
    } else throw new Say('Bad request.');
    try {
      await simulate(op);
    } catch (e) {
      if (e.contract) return { blocked: true, error: e.contract };
      throw e;
    }
    return { blocked: false };
  },
  async addKey({ id, key, sig }) {
    return {
      hash: (await invoke(contract.call('add_key', bytes(hex(id, 32)), bytes(hex(key, 65)), signed(sig)))).hash,
    };
  },
  // `next` is the buyer's second hop to an exchange, signed before the stub pays
  // out. Sending both here means a closed tab can't leave the money half way.
  async collect({ id, to, amount: a, sig, next, close }) {
    const then = next === undefined ? null : onward(next, close);
    if (then && then.source !== to) throw new Say('Bad request.');
    const r = await invoke(contract.call('collect', bytes(hex(id, 32)), addr(payee(to)), i128(amount(a)), signed(sig)));
    return then ? finish(then) : { hash: r.hash };
  },
  // A one-time account that carries the memo to an exchange. The buyer's browser
  // holds its key; the relay only pays for it.
  async hop({ account: a }) {
    const h = account(a);
    const lane = hopLanes[turn++ % hopLanes.length];
    const tx = new S.TransactionBuilder(await next(lane.publicKey()), {
      fee: '100000',
      networkPassphrase: NET,
    }).setTimeout(60);
    hopOps(h).forEach(o => tx.addOperation(o));
    return { xdr: tx.build().toXDR() };
  },
  async openHop({ id, account: a, xdr, sig }) {
    const h = account(a),
      theirs = parse(xdr);
    const want = JSON.stringify(hopOps(h).map(o => o.toXDR('base64')));
    const lane = hopLanes.find(k => k.publicKey() === theirs.source);
    if (
      !lane ||
      Number(theirs.fee) > 400000 ||
      JSON.stringify(theirs.toEnvelope().v1.tx.operations.map(o => o.toXDR('base64'))) !== want
    )
      throw new Say('Bad request.');
    // Each one ties up some of the relay's XLM, so it has to be for a refund that is
    // waiting. The page asks for one while the buyer still reads what they'll approve,
    // which saves them a wait. Those few are first come, first served. A stranger can
    // use them up, but not the tries of a buyer whose passkey picked this very account.
    const sid = hex(id, 32),
      s = await stub(sid),
      left = s.refunded - s.collected;
    if (!left) throw new Say('There’s nothing left on this stub.', 422);
    if (
      sig !== undefined &&
      !(await approved(s, await simulate(contract.call('collect_challenge', bytes(sid), addr(h), i128(left))), sig))
    )
      throw new Say(CODES[7], 422);
    const tries = sig === undefined ? id + ' early' : id;
    if (hops.get(tries) >= (sig === undefined ? 3 : 8)) throw new Say('Too many tries. Come back in an hour.', 429);
    // Counted before anything is awaited, so asking many times at once doesn't help.
    hops.set(tries, (hops.get(tries) ?? 0) + 1);
    topUp();
    return inLine(lane.publicKey(), async () => {
      theirs.sign(relay, lane);
      const { hash, result } = await push(theirs);
      return { hash, ledger: result.ledger };
    }).catch(e => {
      hops.set(tries, hops.get(tries) - 1);
      throw e;
    });
  },
  async forward({ xdr, close }) {
    const then = onward(xdr, close),
      a = await horizon.loadAccount(then.source).catch(() => null);
    if (a?.sponsor !== relay.publicKey()) throw new Say('Bad request.');
    return finish(then);
  },
};
const orders = new Map(); // payments made this hour, so asking twice pays once
const orderMemo = order =>
  'LG-' +
  crypto
    .createHmac('sha256', secret)
    .update('order:' + hex(order, 16).toString('hex'))
    .digest('hex')
    .slice(0, 12);
/** What a payment brought in for this order. */
async function received(hash, memo) {
  const r = await rpc.getTransaction(hash);
  if (r.status !== 'SUCCESS') throw new Say('Stellar can’t find that payment. Restart the demo and pay again.', 422);
  const tx = S.TransactionBuilder.fromXDR(r.envelopeXdr.toXDR('base64'), NET),
    said = Buffer.from(tx.memo?.value ?? '').toString();
  const sum = (tx.operations ?? [])
    .filter(o => o.type === 'payment' && o.destination === shop.publicKey() && o.asset.equals(USDC))
    .reduce((n, o) => n + BigInt(o.amount.replace('.', '')), 0n);
  if (said !== memo || !sum) throw new Say('That payment isn’t for this order.', 422);
  return sum;
}
/** Checks what a one-time account signed: a USDC payment, and closing itself into the relay. */
function onward(xdr, close) {
  const pay = xdr === undefined ? null : parse(xdr),
    shut = parse(close),
    source = shut.source;
  const own = t => t.source === source && t.operations.every(o => !o.source);
  const [p] = pay?.operations ?? [],
    [drop, merge] = shut.operations;
  if (
    source === relay.publicKey() ||
    !own(shut) ||
    shut.operations.length !== 2 ||
    drop.type !== 'changeTrust' ||
    merge.type !== 'accountMerge' ||
    merge.destination !== relay.publicKey() ||
    (pay && (!own(pay) || pay.operations.length !== 1 || p.type !== 'payment' || !p.asset.equals(USDC)))
  )
    throw new Say('Bad request.');
  return { source, pay, shut };
}
/** Pays the network fee for the payment, then closes the account behind it. */
async function finish({ pay, shut }) {
  const bump = inner => {
    const b = S.TransactionBuilder.buildFeeBumpTransaction(relay, '100000', inner, NET);
    b.sign(relay);
    return b;
  };
  const r = pay ? await push(bump(pay)) : null;
  // Nobody waits for the closing. If it fails, the buyer's browser tries again on the next visit.
  // Stellar's server may need a moment to notice the payment, hence the second try.
  const send = () =>
    rpc.sendTransaction(bump(shut)).then(
      s => s.status !== 'ERROR',
      () => false,
    );
  const closing = send().then(ok => ok || sleep(3000).then(send));
  if (!pay) await closing;
  return { hash: r?.hash ?? null };
}
let turn = 0;
const hops = new Map(); // one-time accounts per stub, this hour
/** The contract checks this again, and more strictly, before any money moves. */
async function approved(s, ask, sig) {
  const auth = blob(sig?.auth),
    client = blob(sig?.client),
    raw = hex(sig?.sig, 64),
    key = s.keys[sig.key];
  let said;
  try {
    said = JSON.parse(client);
  } catch {
    return false;
  }
  if (!key || said?.challenge !== Buffer.from(ask).toString('base64url')) return false;
  const { subtle } = globalThis.crypto,
    how = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
  const pub = await subtle.importKey('raw', key, how, false, ['verify']).catch(() => null);
  return (
    !!pub && subtle.verify(how, pub, raw, Buffer.concat([auth, crypto.createHash('sha256').update(client).digest()]))
  );
}
const hopOps = h => [
  S.Operation.beginSponsoringFutureReserves({ source: relay.publicKey(), sponsoredId: h }),
  S.Operation.createAccount({ source: relay.publicKey(), destination: h, startingBalance: '0' }),
  S.Operation.changeTrust({ source: h, asset: USDC }),
  S.Operation.endSponsoringFutureReserves({ source: h }),
];
function parse(xdr) {
  if (typeof xdr !== 'string' || xdr.length > 8000) throw new Say('Bad request.');
  try {
    const t = S.TransactionBuilder.fromXDR(xdr, NET);
    if (t instanceof S.Transaction) return t;
  } catch {}
  throw new Say('Bad request.');
}

// ---- http ----
const hits = new Map();
let hour = 0;
/** Answers POST /api/<name>. `who` is the caller's address, to slow down abuse. */
export async function answer(q, who) {
  const path = new URL(q.url).pathname;
  const out = (status, body) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    });
  try {
    const name = path.match(/^\/api\/(\w+)$/)?.[1];
    if (q.method !== 'POST' || !Object.hasOwn(api, name ?? '')) return out(404, { error: 'Not found.' });
    const now = Math.floor(Date.now() / 36e5);
    if (now !== hour) {
      hits.clear();
      hops.clear();
      orders.clear();
      hour = now;
    }
    // These two cost the most.
    const count = k => {
      hits.set(k, (hits.get(k) ?? 0) + 1);
      return hits.get(k);
    };
    if (count(who) > 600 || ((name === 'open' || name === 'pay') && count(who + ' ' + name) > 90))
      throw new Say('Too many tries. Come back in an hour.', 429);
    const raw = await q.text();
    if (raw.length > 20000) throw new Say('Too large.', 413);
    let body;
    try {
      body = JSON.parse(raw || '{}');
    } catch {
      throw new Say('Bad request.');
    }
    if (name !== 'config') await prepared();
    return out(200, await api[name](body ?? {}));
  } catch (e) {
    if (e instanceof Say) return out(e.code, { error: e.message, contract: e.contract });
    console.error(path, e);
    return out(500, { error: 'Something went wrong. Try again.' });
  }
}
