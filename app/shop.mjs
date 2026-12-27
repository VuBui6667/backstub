// The demo shop's back end. It opens stubs, pays refunds and covers network
// fees. It never holds the buyer's passkey, so it cannot collect a refund.
// server.mjs runs it on a computer, worker/ on Cloudflare.
import crypto from 'node:crypto';
import * as S from '@stellar/stellar-sdk';
import { calls, contractError } from './sdk/contract.mjs';
import { askMessage, collectMessage, watchMessage } from './sdk/buyer.mjs';
import { isOnward, openAccount } from './sdk/exchange.mjs';
import { passHash } from './sdk/requests.mjs';
import { friendbot } from './friendbot.mjs';
import { pushKey, ring, subscription } from './push.mjs';
import { TEST } from './net.mjs';

/**
 * Takes one random seed, or the accounts that setup.mjs made. `store` keeps requests, orders and who
 * wants to hear about refunds. `wake` has to call `remind` at the time it's given. `net` is one of
 * net.mjs's. With real money there's no demo: only the relay, for the Refund Desk and its buyers.
 */
export function openShop({ seed, accounts, store, wake, net = TEST }) {
  const { contract: CONTRACT, live: LIVE } = net;
  if (!accounts && !(seed?.length >= 32)) throw new Error('BACKSTUB_SEED needs at least 32 random characters.');
  const derive = (from, k) =>
    S.Keypair.fromRawEd25519Seed(
      crypto
        .createHmac('sha256', from)
        .update('backstub:' + k)
        .digest(),
    );
  const [shop, relay, exchange, wallet] = ['shop', 'relay', 'exchange', 'wallet'].map(k =>
    LIVE ? derive(seed ?? accounts.relay, 'live-' + k) : accounts ? S.Keypair.fromSecret(accounts[k]) : derive(seed, k),
  );
  const secret = seed ?? accounts.shop,
    bell = pushKey(secret);
  const m = new Map();
  const book = store ?? { get: async k => m.get(k), put: async (k, v) => void m.set(k, v) };
  const alarm = wake ?? (at => void setTimeout(remind, Math.min(at - Date.now(), 2e9)).unref?.());
  // An account can only have one transaction on its way. With several accounts
  // to send from, people using the shop at the same time don't wait for each other.
  const many = kind => [1, 2, 3, 4].map(n => derive(seed ?? accounts.relay, kind + n));
  // Every account ties up some XLM. With real money there are only as many as it needs.
  const lanes = (LIVE ? [relay] : many('lane')).map(k => ({ k, busy: 0 }));
  const hopLanes = LIVE ? [derive(seed ?? accounts.relay, 'live-hop')] : many('hop');
  const NET = net.passphrase,
    PAID = 120_0000000n;
  const USDC = new S.Asset('USDC', net.issuer);
  const rpc = new S.rpc.Server(net.rpc);
  const horizon = new S.Horizon.Server(net.horizon);
  const call = calls(CONTRACT);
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
    for (let i = 0, last = 18; i < last; i++) {
      await sleep(i < 10 ? 800 : 3000);
      // One lost answer says nothing about the transaction. Keep asking.
      const r = await rpc.getTransaction(hash).catch(() => ({}));
      if (r.status === 'SUCCESS') return r;
      if (r.status === 'FAILED') throw new Say('Something else changed at the same moment. Try again.', 502);
      // Now and then one gets dropped on the way. It's the same transaction, so it can't count twice.
      if (i % 5 !== 4) continue;
      const s = await rpc.sendTransaction(tx).catch(() => null);
      // Its sequence number is used up: it either happened just now, or another one took its place
      // and it never will. A few more looks tell which.
      if (s?.status === 'ERROR' && JSON.stringify(s.errorResult?.result ?? '').includes('bad_seq'))
        last = Math.min(last, i + 4);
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
  /** With `stub`, it counts as one that the relay pays for on that stub, once the contract would accept it. */
  const invoke = (op, stub) =>
    onLane([op], {
      finish: async tx => {
        const ready = await authorize(tx, op);
        if (stub) await allow(stub);
        return ready;
      },
    });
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
    const ready = S.rpc.assembleTransaction(tx, sim).build();
    if (LIVE && Number(ready.fee) > MOST) throw new Say('Stellar’s fees are unusually high. Try again later.', 503);
    return ready;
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
    const why = contractError(error);
    const e = new Say(CODES[why?.number] ?? 'The contract refused this.', 422);
    e.contract = why && (why.number ? `#${why.number}` : 'signature');
    if (!why) console.error(error.slice(0, 600));
    return e;
  }

  // ---- arguments ----
  const hex = (v, n) => {
    if (typeof v !== 'string' || !new RegExp(`^[0-9a-f]{${n * 2}}$`).test(v)) throw new Say('Bad request.');
    return v;
  };
  const blob = v => {
    if (typeof v !== 'string' || v.length > 4096 || !/^([0-9a-f]{2})+$/.test(v)) throw new Say('Bad request.');
    return v;
  };
  const amount = v => {
    if (typeof v !== 'string' || !/^[1-9]\d{0,17}$/.test(v)) throw new Say('Bad amount.');
    return BigInt(v);
  };
  const digits = v => {
    if (typeof v !== 'string' || !/^[1-9]\d{5,11}$/.test(v)) throw new Say('Bad memo.');
    return v;
  };
  const payee = v => {
    if (typeof v === 'string' && S.StrKey.isValidContract(v)) return v;
    return account(v);
  };
  const account = v => {
    if (typeof v !== 'string' || !S.StrKey.isValidEd25519PublicKey(v)) throw new Say('Bad address.');
    return v;
  };
  const signed = s => ({
    auth: blob(s?.auth),
    client: blob(s?.client),
    sig: hex(s?.sig, 64),
    key: [0, 1, 2].includes(s?.key) ? s.key : 0,
  });

  const anyStub = id => simulate(call.stub({ stub: id }));
  /** One of this demo's own. Buyers of other apps can use the relay too, but only their app refunds them. */
  async function stub(id) {
    const s = await anyStub(id);
    if (s.shop !== shop.publicKey()) throw new Say('That stub belongs to another shop.');
    return s;
  }

  /** Looks at a stub and notifies its buyer if there's news. It comes from Stellar, so anyone may ask. */
  const news = id =>
    inLine('news' + id, async () => {
      const s = await anyStub(id),
        total = String(s.refunded);
      await answered(id, s);
      if (s.refunded === s.collected || (await book.get('told:' + id)) === total) return;
      await book.put('told:' + id, total);
      if (((await book.get('watch:' + id)) ?? []).length) await later(id, s);
      await tell(id, { amount: (Number(s.refunded - s.collected) / 1e7).toFixed(2) });
    }).catch(e => console.error('news', e.message));
  async function tell(id, what) {
    try {
      const all = (await book.get('watch:' + id)) ?? [];
      const there = await Promise.all(
        all.map(d =>
          ring(d, { id, ...what }, bell, 'https://backstub.pages.dev').catch(e => {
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

  // A refund can be taken back after 90 days. A week before that, its buyer hears about it once more.
  const WARN = 83 * 864e5;
  const later = (id, s) =>
    inLine('due', async () => {
      const all = ((await book.get('due')) ?? []).filter(d => d[0] !== id);
      all.push([id, Number(s.last_refund) * 1000 + WARN]);
      await book.put('due', all.slice(-1000));
      await rouse();
    });
  /** There's one alarm for everything, so it's set for whatever comes first. */
  const rouse = (now = Date.now()) =>
    inLine('alarm', async () => {
      const due = ((await book.get('due')) ?? []).map(d => d[1]),
        trips = ((await book.get('trips')) ?? []).map(t => t.next);
      if (due.length + trips.length) alarm(Math.max(now + 1000, Math.min(...due, ...trips)));
    });
  /** The alarm: finishes trips to an exchange, and notifies whoever has a week left. */
  async function remind(now = Date.now()) {
    await carry(now).catch(e => console.error('carry', e.message));
    await warn(now).catch(e => console.error('warn', e.message));
    await rouse(now);
  }
  const warn = now =>
    inLine('due', async () => {
      // A few at a time, for the same reason as in carry. The next alarm takes the rest.
      const all = (await book.get('due')) ?? [],
        ready = all.filter(d => d[1] <= now).slice(0, 8),
        rest = all.filter(d => !ready.includes(d));
      for (const [id, , tries = 0] of ready)
        try {
          const s = await anyStub(id);
          // A later refund starts the 90 days again, and has a place on this list by itself.
          if (s.refunded > s.collected && Number(s.last_refund) * 1000 + WARN <= now)
            await tell(id, { amount: (Number(s.refunded - s.collected) / 1e7).toFixed(2), left: 7 });
        } catch (e) {
          console.error('remind', e.message);
          if (tries < 5) rest.push([id, now + 36e5, tries + 1]);
        }
      await book.put('due', rest);
    });

  // ---- the second hop to an exchange ----
  // Once a stub has paid a one-time account, that account's payment has to go out, even if the first
  // try fails and the buyer is gone. So what the buyer signed is written down before the stub pays.
  const bump = inner => {
    const b = S.TransactionBuilder.buildFeeBumpTransaction(relay, '100000', inner, NET);
    b.sign(relay);
    return b;
  };
  const changeTrips = job =>
    inLine('trips', async () => {
      await book.put('trips', job((await book.get('trips')) ?? []));
    });
  /**
   * Only for trips that the one-time account signed, and that a buyer approved or the relay opened that
   * account for. Nothing already on the list makes room for a new one: a trip without a place still goes
   * out now, and the buyer's browser looks after it.
   */
  async function keepTrip({ source, pay, shut }, stub) {
    const at = Date.now(),
      t = { source, stub, at, next: at + 45000, tries: 0, pay: pay.toXDR(), shut: shut.toXDR() };
    let had;
    await changeTrips(all => {
      had = all.some(x => x.source === source);
      const rest = all.filter(x => x.source !== source),
        full = !had && (rest.length >= 500 || (stub && rest.filter(x => x.stub === stub).length >= 3));
      return full ? all : [...rest, t];
    });
    await rouse();
    return async () => had || changeTrips(all => all.filter(x => x.source !== source || x.at !== at));
  }
  /** Sends whatever comes next for one trip. False once there's nothing left to do. */
  async function onTheWay(t, now) {
    const pay = parse(t.pay),
      shut = parse(t.shut),
      a = await horizon.loadAccount(t.source).catch(e => {
        if (e.response?.status === 404) return null;
        throw e;
      });
    if (!a) return false; // it's closed
    const has = Number(a.balances.find(b => b.asset_code === 'USDC' && b.asset_issuer === USDC.issuer)?.balance ?? 0),
      used = BigInt(a.sequence);
    if (used < BigInt(pay.sequence)) {
      // Not paid yet: the stub's own payment never happened, or it's this one's turn.
      if (has < Number(pay.operations[0].amount)) return now - t.at < 36e5;
      await rpc.sendTransaction(bump(pay));
      return true;
    }
    // Money that's still there needs a new signature, which only the buyer's browser can make.
    if (has || used >= BigInt(shut.sequence)) return false;
    await rpc.sendTransaction(bump(shut));
    return true;
  }
  async function carry(now) {
    // Cloudflare allows 50 outgoing requests per call. The rest wait for the next alarm.
    const ready = ((await book.get('trips')) ?? []).filter(t => t.next <= now).slice(0, 8);
    if (!ready.length) return;
    const after = new Map();
    await Promise.all(
      ready.map(async t => {
        const more = await onTheWay(t, now).catch(e => {
          console.error('trip', t.source, e.message);
          return true;
        });
        after.set(
          t.source + t.at,
          more && t.tries < 40 && { ...t, tries: t.tries + 1, next: now + Math.min(15000 * 2 ** t.tries, 216e5) },
        );
      }),
    );
    await changeTrips(all =>
      all.map(t => (after.has(t.source + t.at) ? after.get(t.source + t.at) : t)).filter(Boolean),
    );
  }

  // ---- requests for a refund ----
  // The buyer's passkey signs a request, so nobody else can make one. The seller's account
  // signs a pass to read them, because what a buyer writes is between the two of them.
  const REASONS = ['returned', 'missing', 'wrong', 'other'];
  const words = (v, max, what) => {
    if (typeof v !== 'string' || v.length > max) throw new Say(`Keep ${what} under ${max} characters.`);
    return v.trim();
  };
  /** Changes one request, and its line in the seller's list. */
  const setAsk = async (by, a) => {
    await book.put('ask:' + a.id, a);
    await inLine('asks' + by, async () => {
      const all = ((await book.get('asks:' + by)) ?? []).filter(x => x[0] !== a.id);
      if (a.state !== 'withdrawn') all.unshift([a.id, a.state, a.at]);
      all.sort((x, y) => y[2] - x[2]);
      await book.put('asks:' + by, all.slice(0, 1000));
    });
  };
  const onAsk = (id, job) => inLine('ask' + id, job);
  /** A refund that came after the request answers it, whoever sent it and from wherever. */
  const answered = (id, s) =>
    onAsk(id, async () => {
      const a = await book.get('ask:' + id);
      if (a && a.state !== 'refunded' && a.state !== 'withdrawn' && s.refunded > BigInt(a.had))
        await setAsk(s.shop, { ...a, state: 'refunded', refunded: String(s.refunded - BigInt(a.had)) });
    });
  async function seller({ by, until, pass }) {
    const who = account(by),
      end = Date.parse(until);
    const ok =
      typeof until === 'string' &&
      end > Date.now() &&
      end < Date.now() + 32 * 864e5 &&
      typeof pass === 'string' &&
      pass.length < 100 &&
      S.Keypair.fromPublicKey(who).verify(Buffer.from(await passHash(who, until)), Buffer.from(pass, 'base64'));
    if (!ok) throw new Say('Confirm that this is your account.', 401);
    return who;
  }
  const shown = ({ token, ...a }) => a;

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
      if (!(await friendbot(rich.publicKey()))) throw new Say('The demo is out of test money. Try again later.', 503);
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
      if (!(await friendbot(more.publicKey()))) throw new Error('friendbot is out');
      return void (await send(more, [S.Operation.accountMerge({ destination: k.publicKey() })]));
    }
  }
  const topUp = () => {
    if (LIVE) return;
    fuel().catch(e => console.error('fuel', e.message));
  };

  /** With real money, the relay's XLM comes from us by hand. It opens the one other account it needs. */
  async function prepareLive() {
    const there = k =>
      horizon.loadAccount(k.publicKey()).catch(e => {
        if (e.response?.status === 404) return null;
        throw e;
      });
    if (!(await there(relay))) throw new Say('Real money isn’t switched on yet. Try the desk with test money.', 503);
    const [lane] = hopLanes;
    if (!(await there(lane)))
      await send(relay, [S.Operation.createAccount({ destination: lane.publicKey(), startingBalance: '1.2' })]);
  }
  // The relay pays for what buyers send, and holds 1.5 XLM for every one-time account until it closes.
  // So one stub can only cost it so much a day, which is less than opening that stub cost its seller.
  const MOST = 1000000, // the highest fee for one transaction, 0.1 XLM
    DAILY = 10;
  async function allow(id) {
    if (!LIVE) return;
    await inLine('paid' + id, async () => {
      const day = Math.floor(Date.now() / 864e5),
        had = await book.get('paid:' + id),
        n = had?.day === day ? had.n : 0;
      if (n >= DAILY) throw new Say('Too many tries on this stub today. Come back tomorrow.', 429);
      await book.put('paid:' + id, { day, n: n + 1 });
    });
  }
  async function room() {
    const a = await horizon.loadAccount(relay.publicKey()),
      xlm = Number(a.balances.find(b => b.asset_type === 'native').balance);
    if (xlm - (2 + a.subentry_count + a.num_sponsoring - a.num_sponsored) / 2 < 1.7)
      throw new Say('Too many refunds are on their way right now. Try again in a few minutes.', 503);
  }

  async function prepare() {
    if (LIVE) return prepareLive();
    await Promise.all(
      [shop, relay, exchange, wallet, ...lanes.map(l => l.k), ...hopLanes].map(async k => {
        let a = await horizon.loadAccount(k.publicKey()).catch(e => {
          if (e.response?.status === 404) return null;
          throw e;
        });
        if (!a && !(await friendbot(k.publicKey()))) throw new Error('friendbot is out');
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
  const prepared = () =>
    (ready ??= prepare().catch(e => {
      ready = null;
      console.error('prepare', e);
      throw e instanceof Say ? e : new Say('The demo shop is still opening. Try again in a minute.', 503);
    }));

  const api = {
    async config() {
      return {
        relay: relay.publicKey(),
        exchange: exchange.publicKey(),
        wallet: wallet.publicKey(),
        push: bell.public,
        shop: shop.publicKey(),
      };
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
        r = await invoke(call.open({ shop: shop.publicKey(), order: hash, paid: got, key: k }));
      } catch (e) {
        // It may be open already: the answer got lost last time, or another tab was faster.
        // The buyer's browser checks whose it is.
        const id = Buffer.from(await simulate(call.stubId({ shop: shop.publicKey(), order: hash }))).toString('hex');
        await stub(id).catch(() => {
          throw e;
        });
        return { id, hash: null };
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
          const { hash } = await invoke(call.refund({ stub: sid, amount: n, refunded: before }));
          news(id); // nobody waits for this, and a refund never fails because of it
          return { hash };
        } catch (e) {
          if (await paid().catch(() => false)) {
            news(id);
            return { hash: null, already: true };
          }
          throw e;
        }
      });
    },
    /** Another app says it refunded a stub. */
    async refunded({ id }) {
      await news(hex(id, 32));
      return {};
    },
    // The Refund Desk sends the buyer a link. `token` is a secret in that link. It carries the
    // buyer's public key to the desk, and then the stub's ID back to the buyer.
    // With `asks`, the link asks for a payment first, and `memo` marks that payment.
    async offer({ token, name, by, paid, at, asks, memo }) {
      const k = 'offer:' + hex(token, 16);
      if (typeof name !== 'string' || !name.trim() || name.length > 60)
        throw new Say('Give the order a name of up to 60 characters.');
      if (LIVE && [paid, asks].some(n => n !== undefined && amount(n) > net.cap))
        throw new Say('For now, an order with real money can be up to 20 USDC.', 422);
      return inLine(k, async () => {
        if (await book.get(k)) throw new Say('That link is taken.', 409);
        await book.put(k, {
          name: name.trim(),
          by: account(by),
          ...(paid !== undefined && { paid: String(amount(paid)) }),
          ...(asks !== undefined && { asks: String(amount(asks)), memo: digits(memo) }),
          ...(Number.isSafeInteger(at) && { at }),
        });
        return {};
      });
    },
    async offered({ token }) {
      const o = await book.get('offer:' + hex(token, 16));
      if (!o) throw new Say('That link is broken. Ask for a new one.', 404);
      return o;
    },
    /** The first device to answer gets the stub. The link is no use after that. */
    async accept({ token, key }) {
      const k = 'offer:' + hex(token, 16);
      return inLine(k, async () => {
        const o = await api.offered({ token });
        if (o.key && o.key !== key) throw new Say('Another device already saved this stub.', 409);
        if (!o.key) await book.put(k, { ...o, key: hex(key, 65), saved: Date.now() });
        return {};
      });
    },
    async ready({ token, id }) {
      const k = 'offer:' + hex(token, 16),
        o = await api.offered({ token }),
        s = await anyStub(hex(id, 32));
      if (s.shop !== o.by || Buffer.from(s.keys[0]).toString('hex') !== o.key)
        throw new Say('That’s not the stub for this link.', 422);
      if (o.stub === id || o.more?.includes(id)) return {};
      // A buyer who paid twice has a second stub, for the second payment.
      await inLine(k, async () => {
        const now = await book.get(k);
        await book.put(k, now.stub ? { ...now, more: [...(now.more ?? []), id].slice(-9) } : { ...now, stub: id });
      });
      const waiting = await book.get('watch:' + token);
      // Anyone can make a link for a stub, so this adds devices and never takes one away.
      if (waiting && !o.stub)
        await inLine('watch' + id, async () => {
          const all = (await book.get('watch:' + id)) ?? [],
            more = waiting.filter(d => !all.some(x => x.endpoint === d.endpoint));
          await book.put('watch:' + id, [...all, ...more.map(({ mine, ...d }) => d)].slice(0, Math.max(5, all.length)));
        });
      if (waiting && !o.stub) tell(token, { ready: 1, id });
      if (o.stub) news(id);
      return {};
    },
    /** The buyer paid and waits for the seller to open the stub. Once a day at most. */
    async nudge({ token }) {
      const k = 'offer:' + hex(token, 16);
      return inLine(k, async () => {
        const o = await api.offered({ token });
        if (!o.key || o.stub) throw new Say('There’s nothing to remind the seller of.', 409);
        if (Date.now() - (o.nudged ?? 0) < 864e5) return { nudged: o.nudged };
        const nudged = Date.now();
        await book.put(k, { ...o, nudged });
        // Anyone can make a link with a seller's address on it. Only a link that the seller's own
        // account has on its list may reach them, and with the name that they gave it.
        const own = ((await book.get('orders:' + o.by)) ?? []).find(x => x.token === token);
        if (own) tell(o.by, { nudge: words(String(own.name), 60, 'the name') });
        return { nudged };
      });
    },
    /** A seller's own list of orders, so that it's there on their other computers too. */
    async orders({ put = [], ...who }) {
      const by = await seller(who);
      if (!Array.isArray(put) || put.length > 40) throw new Say('Bad request.');
      return inLine('orders' + by, async () => {
        const all = new Map(((await book.get('orders:' + by)) ?? []).map(o => [o.token, o]));
        for (const o of put) {
          hex(o?.token, 16);
          if (JSON.stringify(o).length > 4000 || !Number.isSafeInteger(o.at)) throw new Say('Bad request.');
          if (!(all.get(o.token)?.rev > o.rev)) all.set(o.token, o);
        }
        // One record holds up to 2 MB. The oldest orders give way, and stay in the seller's browser.
        let room = 6e5;
        const orders = [...all.values()]
          .sort((a, b) => b.at - a.at)
          .filter(o => (room -= JSON.stringify(o).length) > 0);
        if (put.length) await book.put('orders:' + by, orders);
        return { orders };
      });
    },
    /** The buyer asks for a refund, or takes the request back with an amount of 0. */
    async ask({ id, amount: a, reason, note = '', name = '', at, token, sig }) {
      const sid = hex(id, 32),
        back = a === '0',
        n = back ? 0n : amount(a);
      if (!back && !REASONS.includes(reason)) throw new Say('Say what happened.');
      if (!Number.isSafeInteger(at) || Math.abs(Date.now() - at) > 6e5)
        throw new Say('This took too long, or your device’s clock is off. Try again.', 422);
      const s = await anyStub(sid),
        left = s.paid - s.refunded;
      if (n > left)
        throw new Say(
          left ? 'That’s more than is left to refund on this order.' : 'This order is already refunded.',
          422,
        );
      const mine = await askMessage({
        contract: CONTRACT,
        networkPassphrase: NET,
        stub: sid,
        nonce: s.nonce,
        amount: a,
        reason,
        note,
        name,
        at,
      });
      if (!(await approved(s, mine, sig))) throw new Say('Only the device that saved this stub can ask.', 422);
      return onAsk(sid, async () => {
        const was = await book.get('ask:' + sid);
        if (was?.at >= at) throw new Say('This request was sent already.', 409);
        if (back && was?.state !== 'open') throw new Say('The seller already answered. Reload the page.', 409);
        await setAsk(s.shop, {
          ...(back
            ? { ...was, state: 'withdrawn', at }
            : {
                id: sid,
                amount: String(n),
                paid: String(s.paid),
                reason,
                note: words(note, 500, 'the note'),
                name: words(name, 60, 'the name'),
                at,
                had: String(s.refunded),
                token: hex(token, 16),
                state: 'open',
              }),
        });
        if (!back) tell(s.shop, { asked: (Number(n) / 1e7).toFixed(2), name: words(name, 60, 'the name') });
        return {};
      });
    },
    /** How a request stands. What was said is only for the device that asked, which has the token. */
    async asked({ id, token }) {
      const a = await book.get('ask:' + hex(id, 32));
      if (!a) return { state: 'none' };
      return a.token === token ? shown(a) : { state: a.state };
    },
    /** One page of a seller's requests. */
    async requests({ state = 'open', page = 0, size = 20, stub: only, ...who }) {
      const by = await seller(who),
        all = (await book.get('asks:' + by)) ?? [];
      const total = Object.fromEntries(
        ['open', 'refunded', 'declined'].map(k => [k, all.filter(x => x[1] === k).length]),
      );
      if (!Object.hasOwn(total, state)) throw new Say('Bad request.');
      const at = Number.isSafeInteger(page) && page > 0 ? page : 0,
        n = Number.isSafeInteger(size) && size > 0 && size <= 50 ? size : 20;
      const ids = only
        ? all.filter(x => x[0] === only).map(x => x[0])
        : all
            .filter(x => x[1] === state)
            .slice(at * n, at * n + n)
            .map(x => x[0]);
      const requests = (await Promise.all(ids.map(i => book.get('ask:' + i)))).filter(Boolean).map(shown);
      return { requests, total, page: at, open: all.filter(x => x[1] === 'open').map(x => x[0]) };
    },
    async decline({ id, answer = '', ...who }) {
      const by = await seller(who),
        sid = hex(id, 32),
        say = words(answer, 500, 'the answer');
      if ((await anyStub(sid)).shop !== by) throw new Say('That stub belongs to another seller.', 422);
      await onAsk(sid, async () => {
        const a = await book.get('ask:' + sid);
        if (a?.state !== 'open') throw new Say('This request isn’t open any more.', 409);
        await setAsk(by, { ...a, state: 'declined', answer: say });
      });
      tell(sid, { declined: 1 });
      return {};
    },
    /**
     * Remembers a device that wants to hear about a stub, about a link that has no stub yet, or, for a
     * seller with a pass, about requests. `off` forgets it.
     *
     * Stub IDs are public, so strangers can take the five places on one. Then the buyer's passkey
     * signs for a place (`sig`), and a device that didn't goes.
     */
    async watch({ id, token, by, until, pass, off, sig, ...device }) {
      const d = subscription(device);
      if (!d) throw new Say('This browser’s notifications aren’t supported.');
      const what = id ? hex(id, 32) : token ? hex(token, 16) : await seller({ by, until, pass });
      const s = id && (await anyStub(id));
      if (token && !id) await api.offered({ token });
      const where = { contract: CONTRACT, networkPassphrase: NET, stub: id, nonce: s?.nonce, endpoint: d.endpoint },
        mine = !!(s && sig) && (await approved(s, await watchMessage(where), sig));
      if (sig && !mine) throw new Say('Only a device on this stub can do that.', 422);
      await inLine('watch' + what, async () => {
        const before = (await book.get('watch:' + what)) ?? [],
          all = before.filter(x => x.endpoint !== d.endpoint),
          proven = mine || before.some(x => x.endpoint === d.endpoint && x.mine);
        if (all.length >= 5 && !off) {
          if (!mine) throw new Say('Enough devices already get these notifications.', id ? 423 : 422);
          // The latest unsigned one goes, because the buyer's own first device was probably early.
          const unsigned = all.findLastIndex(x => !x.mine);
          all.splice(Math.max(unsigned, 0), 1);
        }
        await book.put('watch:' + what, off ? all : [...all, { ...d, ...(proven && { mine: true }) }]);
      });
      if (s && s.refunded > s.collected && !off) await later(id, s);
      return {};
    },
    async addKey({ id, key, sig }) {
      return {
        hash: (await invoke(call.addKey({ stub: hex(id, 32), key: hex(key, 65), approval: signed(sig) }), id)).hash,
      };
    },
    // `next` is the buyer's second hop to an exchange, signed before the stub pays
    // out. It's kept until the exchange has the money, so a closed tab can't leave it half way.
    async collect({ id, to, amount: a, sig, next, close }) {
      const then = next === undefined ? null : onward(next, close);
      if (then && then.source !== to) throw new Say('Bad request.');
      const sid = hex(id, 32),
        op = call.collect({ stub: sid, to: payee(to), amount: amount(a), approval: signed(sig) });
      let forget;
      if (then?.pay) {
        // Only what a buyer approved gets a place on the list of trips to finish.
        const s = await anyStub(sid),
          ask = { contract: CONTRACT, networkPassphrase: NET, stub: sid, nonce: s.nonce, to, amount: a };
        if (!(await approved(s, await collectMessage(ask), sig))) throw new Say(CODES[7], 422);
        forget = await keepTrip(then, sid);
      }
      const r = await invoke(op, sid).catch(async e => {
        // The contract or the relay said no, so this trip never started.
        if (e.code === 422 || e.code === 429) await forget?.();
        throw e;
      });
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
      const lane = hopLanes.find(k => k.publicKey() === theirs.source);
      if (!lane || !ourOpening(theirs, h)) throw new Say('Bad request.');
      // Each one ties up some of the relay's XLM, so it has to be for a refund that is
      // waiting. The page asks for one while the buyer still reads what they'll approve,
      // which saves them a wait. Those few are first come, first served. A stranger can
      // use them up, but not the tries of a buyer whose passkey picked this very account.
      const sid = hex(id, 32),
        s = await anyStub(sid),
        left = s.refunded - s.collected;
      if (!left) throw new Say('There’s nothing left on this stub.', 422);
      if (
        sig !== undefined &&
        !(await approved(s, await simulate(call.collectMessage({ stub: sid, to: h, amount: left })), sig))
      )
        throw new Say(CODES[7], 422);
      // With real money, only a buyer who has approved the refund gets one.
      if (LIVE && sig === undefined) throw new Say('Bad request.');
      if (LIVE) await room();
      await allow(sid);
      const tries = sig === undefined ? id + ' early' : id;
      if (hops.get(tries) >= (sig === undefined ? 3 : 8)) throw new Say('Too many tries. Come back in an hour.', 429);
      // Counted before anything is awaited, so asking many times at once doesn't help.
      hops.set(tries, (hops.get(tries) ?? 0) + 1);
      let back;
      try {
        if (sig === undefined) back = await takeEarly();
        topUp();
        return await inLine(lane.publicKey(), async () => {
          theirs.sign(relay, lane);
          const { hash, result } = await push(theirs);
          return { hash, ledger: result.ledger };
        });
      } catch (e) {
        // The counts may have started again since, with a new hour.
        hops.set(tries, Math.max(0, (hops.get(tries) ?? 0) - 1));
        await back?.();
        throw e;
      }
    },
    async forward({ xdr, close }) {
      const then = onward(xdr, close),
        a = await horizon.loadAccount(then.source).catch(() => null);
      if (a?.sponsor !== relay.publicKey()) throw new Say('Bad request.');
      if (then.pay) await keepTrip(then);
      return finish(then);
    },
  };
  // These are the demo's.
  if (LIVE) for (const k of ['pay', 'open', 'refund']) delete api[k];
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
  // Stub IDs are public, so unsigned one-time accounts also have a limit for all stubs together. Past it,
  // a buyer only waits a little longer: the page asks again once their passkey has signed.
  async function takeEarly() {
    const now = Math.floor(Date.now() / 36e5);
    const change = by =>
      inLine('early', async () => {
        const e = await book.get('early'),
          n = e?.hour === now ? e.n : 0;
        if (by > 0 && n >= 60) throw new Say('Too many tries. Come back in an hour.', 429);
        if (by > 0 || e?.hour === now) await book.put('early', { hour: now, n: Math.max(0, n + by) });
      });
    await change(1);
    return () => change(-1);
  }
  /** Whether the account that a transaction comes from signed it. */
  function own(t) {
    try {
      const key = S.Keypair.fromPublicKey(t.source);
      return t.signatures.some(d => key.verify(t.hash(), d.signature.value));
    } catch {
      return false;
    }
  }
  /** Checks what a one-time account signed: a USDC payment, and closing itself into the relay. */
  function onward(xdr, close) {
    const pay = xdr === undefined ? null : parse(xdr),
      shut = parse(close);
    if (!isOnward({ pay, close: shut }, { relay: relay.publicKey(), asset: USDC })) throw new Say('Bad request.');
    if (![pay, shut].every(t => !t || own(t))) throw new Say('Bad request.');
    return { source: shut.source, pay, shut };
  }
  /** Pays the network fee for the payment, then closes the account behind it. */
  async function finish({ pay, shut }) {
    let r = null;
    for (let n = 1; pay && !r; n++)
      try {
        r = await push(bump(pay));
      } catch (e) {
        // Busy means it was never accepted. After this, the alarm takes over.
        if (!(e instanceof Busy) || n === 3) throw e;
        await sleep(1500 * n);
      }
    // Nobody waits for the closing. If it fails, the buyer's browser tries again on the next visit.
    // Stellar's server may need a moment to notice the payment, or be busy, hence the later tries.
    const send = () =>
      rpc.sendTransaction(bump(shut)).then(
        s => s.status,
        () => 'no answer',
      );
    const closing = (async () => {
      let said;
      for (const pause of [0, 3000, 5000, 8000]) {
        await sleep(pause);
        said = await send();
        if (said === 'PENDING' || said === 'DUPLICATE') return;
      }
      console.error('closing', shut.source, said);
    })();
    if (!pay) await closing;
    return { hash: r?.hash ?? null };
  }
  let turn = 0;
  const hops = new Map(); // one-time accounts per stub, this hour
  /** The contract checks this again, and more strictly, before any money moves. */
  async function approved(s, ask, sig) {
    const [auth, client, raw] = [blob(sig?.auth), blob(sig?.client), hex(sig?.sig, 64)].map(x => Buffer.from(x, 'hex')),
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
  /**
   * Whether this is a transaction that `hop` gave out. It's built again and compared as a whole, because
   * a field nobody looked at, such as a jump in the sequence number, could put our account out of use.
   */
  function ourOpening(tx, h) {
    const { minTime = '0', maxTime = '0' } = tx.timeBounds ?? {},
      left = Number(maxTime) - Date.now() / 1000;
    if (minTime !== '0' || left < 0 || left > 120) return false;
    const again = new S.TransactionBuilder(new S.Account(tx.source, String(BigInt(tx.sequence) - 1n)), {
      fee: '100000',
      networkPassphrase: NET,
      timebounds: { minTime, maxTime },
    });
    hopOps(h).forEach(o => again.addOperation(o));
    return Buffer.from(again.build().hash()).equals(Buffer.from(tx.hash()));
  }
  const hopOps = h => openAccount({ relay: relay.publicKey(), account: h, asset: USDC });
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
  async function answer(q, who) {
    const path = new URL(q.url).pathname;
    const out = (status, body) =>
      new Response(JSON.stringify(body), {
        status,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          // Other apps may say that they refunded a stub, and handle their own requests with a
          // pass that their account signed. Nothing else is open to other sites.
          ...(['/api/refunded', '/api/requests', '/api/decline'].includes(path) && {
            'access-control-allow-origin': '*',
          }),
        },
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
      // These cost the most.
      const count = k => {
        hits.set(k, (hits.get(k) ?? 0) + 1);
        return hits.get(k);
      };
      if (
        count(who) > 1500 ||
        ((name === 'open' || name === 'pay' || name === 'offer' || name === 'ask' || name === 'watch') &&
          count(who + ' ' + name) > 90)
      )
        throw new Say('Too many tries. Come back in an hour.', 429);
      const raw = await q.text();
      if (raw.length > 20000) throw new Say('Too large.', 413);
      let body;
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        throw new Say('Bad request.');
      }
      // These only read and write the book, so they don't wait for the accounts on Stellar.
      if (!['config', 'offer', 'offered', 'accept'].includes(name)) await prepared();
      return out(200, await api[name](body ?? {}));
    } catch (e) {
      if (e instanceof Say) return out(e.code, { error: e.message, contract: e.contract });
      console.error(path, e);
      return out(500, { error: 'Something went wrong. Try again.' });
    }
  }
  return { answer, remind, prepared };
}
