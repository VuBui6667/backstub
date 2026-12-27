// Refund Desk: for someone who sells for USDC and has no app of their own. It works with their
// wallet, so Backstub never holds their keys. Orders stay in this browser, and in their account
// at Backstub once the wallet has confirmed whose it is.
import { Asset, Keypair } from '@stellar/stellar-sdk';
import varial from '@stellar/varial-sdk';
import qrcode from 'qrcode-generator';
import { backstub } from '../sdk/index.mjs';
import { notifyBuyer, stubLink } from '../sdk/checkout.mjs';
import { testPayment, testSeller } from '../testing.mjs';
import { NET, ns } from '../net.mjs';
import {
  DAYS90,
  TX,
  bad,
  btn,
  canRing,
  copy,
  date,
  esc,
  fault,
  field,
  full,
  ibtn,
  icon,
  listen,
  ln,
  logo,
  pager,
  paint,
  paymentsSince,
  post,
  random,
  range,
  receipt,
  ring,
  short,
  store,
  stored,
  time,
  units,
  usdc,
  noAmount,
} from './ui.mjs';

const $ = id => document.getElementById(id),
  site = location.origin + (NET.live ? '/live' : ''),
  USDC = new Asset('USDC', NET.issuer),
  SIZE = 6;
const WHY = {
  StubExists: 'This payment already has a stub.',
  MoreThanPaid: 'That’s more than the buyer paid.',
  AlreadyRefunded: 'This order changed a moment ago. Check it and try again.',
  TooEarly: 'The buyer still has time to collect.',
  NothingToCollect: 'The buyer already collected it.',
};
const REASON = {
  returned: 'I sent it back',
  missing: 'It never arrived',
  wrong: 'It’s damaged or wrong',
  other: 'Something else',
};
let me, desk;
const S = {
  view: 'orders', // or requests
  filter: 'all',
  page: 0,
  at: null, // the order that's open
  open: false, // on a phone, whether it covers the list
  find: null,
  dlg: null,
  busy: '',
  err: '',
  orders: [],
  pays: [],
  asks: { requests: [], total: { open: 0, refunded: 0, declined: 0 }, open: [] },
  rstate: 'open',
  rpage: 0,
  rat: null,
  balance: null,
  read: 0,
  off: 0,
};
const place = () => 'backstub-desk-' + me.address;
const text = o =>
  JSON.stringify(o, (k, v) => (k === 'now' || k === 'ask' ? undefined : typeof v === 'bigint' ? String(v) : v));
function save(...changed) {
  const have = new Map(S.orders.map(o => [o.token, o]));
  for (const o of changed) {
    o.rev = Date.now();
    have.set(o.token, o);
  }
  S.orders = [...have.values()];
  // Another tab may have saved something since. Writing only what this one knows would lose it.
  merge(stored(place(), []));
  localStorage.setItem(ns(place()), text(S.orders));
  if (changed.length) sync(changed);
}
/** Takes in orders from elsewhere. The latest copy of each one stays. */
function merge(orders) {
  const have = new Map(S.orders.map(o => [o.token, o]));
  for (const o of orders) {
    const old = have.get(o.token);
    if (!old || (o.rev ?? 0) > (old.rev ?? 0)) have.set(o.token, { ...o, now: old?.now });
  }
  S.orders = [...have.values()].sort((a, b) => b.at - a.at);
}
addEventListener('storage', e => {
  if (!me || e.key !== ns(place())) return;
  merge(stored(place(), []));
  draw();
});
const note = (o, t, h) => (o.log = [...(o.log ?? []), [t, Date.now(), h ?? '']].slice(-30));

// ---- who is here ----
function enter(signer, test) {
  me = { address: signer.publicKey(), test };
  const pass = 'backstub-pass-' + me.address;
  desk = backstub({
    contract: NET.contract,
    rpcUrl: NET.rpc,
    networkPassphrase: NET.passphrase,
    shop: signer,
    site,
    pass: stored(pass, undefined),
  });
  S.orders = stored(place(), []).map(o => ({ ...o, at: o.at ?? Date.now() }));
  sessionStorage.setItem(ns('backstub-desk'), test ? 'test' : 'wallet');
  S.view = location.hash === '#requests' ? 'requests' : 'orders';
  S.read = 0;
  S.dlg = null;
  S.asks = { requests: [], total: { open: 0, refunded: 0, declined: 0 }, open: [] };
  draw();
  if (test) desk.pass().catch(() => {});
  sync(S.orders).then(look);
}
async function wallet() {
  const phone = matchMedia('(max-width: 860px)').matches;
  if (!(await varial.isConnected()).isConnected) return void (S.dlg = { kind: phone ? 'nophone' : 'nowallet' });
  const { address, error } = await varial.requestAccess();
  if (error || !address) throw new Error('The wallet didn’t share an address. Try again.');
  if ((await varial.getNetwork()).networkPassphrase !== NET.passphrase) return void (S.dlg = { kind: 'network' });
  const refused = () => Object.assign(new Error('You didn’t approve it'), { refused: 1 });
  enter({
    publicKey: () => address,
    async signTransaction(xdr) {
      const r = await varial.signTransaction(xdr, { networkPassphrase: NET.passphrase, address });
      if (r.error || !r.signedTxXdr) throw refused();
      signed();
      return r.signedTxXdr;
    },
    async signMessage(message) {
      const r = await varial.signMessage(message, { networkPassphrase: NET.passphrase, address });
      if (r.error || !r.signedMessage) throw refused();
      const m = r.signedMessage;
      return typeof m === 'string' ? m : btoa(String.fromCharCode(...new Uint8Array(m.data ?? m)));
    },
  });
}
async function testAccount() {
  const old = localStorage.getItem('backstub-desk-test'),
    key = old ? Keypair.fromSecret(old) : await testSeller();
  localStorage.setItem('backstub-desk-test', key.secret());
  enter(key, true);
}
/** Orders go to the seller's account at Backstub, and orders from their other computers come back. */
async function sync(changed) {
  if (!desk?.hasPass()) return;
  const mine = me;
  try {
    for (let i = 0; i < changed.length || !i; i += 20) {
      const { orders } = await desk.post('orders', { put: JSON.parse(text(changed.slice(i, i + 20))) });
      if (me !== mine) return;
      merge(orders);
    }
    save();
  } catch (e) {
    console.warn('orders not saved to the account:', e.message);
  }
}
async function confirmPass() {
  const pass = await desk.pass();
  await sync(S.orders);
  if (!desk.hasPass())
    throw new Error('Your wallet signed with another account. Pick this one in the wallet and try again.');
  store('backstub-pass-' + me.address, pass);
  await loadAsks();
}

// ---- what's up with an order ----
const came = o =>
  o.asks ? S.pays.filter(p => p.memo === o.memo || o.claimed?.includes(p.hash)).sort((a, b) => a.at - b.at) : [];
const sum = l => l.reduce((n, p) => n + p.amount, 0n);
const extra = o => (o.stub ? came(o).filter(p => !o.used?.includes(p.hash) && !o.kept?.includes(p.hash)) : []);
const taken = () => new Set(S.orders.flatMap(o => [o.payment, ...(o.used ?? []), ...(o.claimed ?? [])]));
/** A payment that fits an unpaid order, but came without its memo. */
const maybe = o =>
  S.pays.find(
    p =>
      p.amount === BigInt(o.asks) &&
      p.at > o.at - 6e4 &&
      !taken().has(p.hash) &&
      !o.not?.includes(p.hash) &&
      !S.orders.some(x => x.memo && x.memo === p.memo),
  );
const back = s => s.waiting && Date.now() > Number(s.last_refund) * 1000 + DAYS90;
/** [kind, what the list says]. `todo` is for the seller to act on, `wait` for the buyer. */
function state(o) {
  const s = o.now;
  if (!o.stub) {
    if (o.asks) {
      const got = sum(came(o)),
        asks = BigInt(o.asks);
      if (got >= asks)
        return o.key ? ['todo', 'Paid. Open the stub.', 'open'] : ['wait', 'Paid, stub not saved yet', 'link'];
      if (got) return ['todo', `${usdc(got)} of ${usdc(asks)} arrived`, 'short'];
      if (o.key && maybe(o)) return ['todo', 'Is this its payment?', 'maybe'];
      return ['wait', o.key ? 'Stub saved, not paid yet' : 'Link sent, not paid yet', 'link'];
    }
    return o.key ? ['todo', 'Buyer saved it. Open the stub.', 'open'] : ['wait', 'Link sent, not saved yet', 'link'];
  }
  if (!s) return ['idle', S.off ? 'Can’t reach Stellar' : 'Reading it from Stellar…', 'load'];
  if (extra(o).length) return ['todo', `Paid twice. ${usdc(sum(extra(o)))} extra.`, 'twice'];
  if (S.asks.open.includes(o.stub)) return ['todo', 'Buyer asked for a refund', 'refund'];
  if (back(s)) return ['todo', 'Not collected. You can take it back.', 'back'];
  if (s.waiting) return ['wait', `${usdc(s.waiting)} waiting for the buyer`, 'refund'];
  if (s.refunded)
    return [
      'done',
      s.refunded === s.paid ? 'Refunded and collected' : `${usdc(s.refunded)} refunded and collected`,
      'refund',
    ];
  return ['idle', 'Ready if you need to refund', 'refund'];
}
const price = o => (o.now ? o.now.paid : BigInt(o.paid ?? o.asks));
const link = o => (o.stub ? stubLink(o.stub, site) : `${site}/${o.asks ? 'pay' : 'save'}?for=${o.token}`);
const nextName = () =>
  'Order ' + (1 + Math.max(1000, ...S.orders.map(o => Number(/(\d{1,9})\s*$/.exec(o.name)?.[1] ?? 0))));
function events(o) {
  const l = [...(o.log ?? [])];
  l.push([o.asks ? 'You created the payment link' : 'You added the order', o.at, '']);
  if (o.saved) l.push(['The buyer saved the stub', o.saved, '']);
  if (o.nudged && !o.stub) l.push(['The buyer asked you to open the stub', o.nudged, '']);
  if (o.ask) l.push([`The buyer asked for a refund of ${usdc(o.ask.amount)}`, +o.ask.at, '']);
  came(o).forEach((p, i) =>
    l.push([i ? `Another ${usdc(p.amount)} USDC arrived` : `Paid ${usdc(p.amount)} USDC`, p.at, p.hash]),
  );
  if (!o.asks) l.push([`Paid ${usdc(o.paid)} USDC`, o.paidAt ?? o.at - 1, o.payment]);
  return l.sort((a, b) => b[1] - a[1]);
}

// ---- screen ----
const mark = k => `<span class="mk">${k === 'done' ? icon('ck') : k === 'wait' ? icon('clock') : ''}</span>`;
const row = (id, name, sub, amount, when, k, on, act) =>
  `<li class="is-${k}"><button type="button" data-a="${act}" data-v="${id}" aria-current="${on}">${mark(k)}<span class="gr"><b>${esc(name)}</b><span>${esc(sub)}</span></span><span class="r num">${amount}<span>${when}</span></span></button></li>`;
const tabs = (all, on, act) =>
  `<div class="seg" role="group" aria-label="Show">${all.map(([k, t]) => `<button type="button" data-a="${act}" data-v="${k}" aria-pressed="${on === k}">${t}</button>`).join('')}</div>`;
const nav = cls => {
  const n = S.asks.total.open;
  return `<nav class="${cls}" aria-label="Refund Desk">${[
    ['orders', 'Orders'],
    ['requests', 'Requests'],
  ]
    .map(
      ([k, t]) =>
        `<button type="button" data-a="view" data-v="${k}" ${S.view === k ? 'aria-current="page"' : ''}>${t}${k === 'requests' && n ? ` <span class="n">${n}</span>` : ''}</button>`,
    )
    .join('')}</nav>`;
};
const bar = () =>
  `<header class="bar">${logo()}<b>Refund Desk</b>${NET.live ? '' : '<span class="net">Test money</span>'}${me ? nav('tabs2') : ''}<div class="end">${me ? `<button type="button" class="acc" data-a="dlg" data-v="account" aria-label="Your account, ${short(me.address)}">${icon('wal').replace('class="i"', 'class="i ph"')}<span>${short(me.address)}</span>${icon('down')}</button>` : '<a href="' + (NET.live ? '../' : './') + '">About Backstub</a>'}</div></header>`;
const money = (n, sub) => `<div><div class="big">${usdc(n)}<small>USDC</small></div><p class="p">${sub}</p></div>`;
const activity = l =>
  `<div class="log"><h3>Activity</h3><ol>${l.map(([t, at, h]) => `<li><span>${esc(t)}${h ? `. <a href="${TX + esc(h)}" target="_blank" rel="noopener">See it on Stellar</a>` : ''}</span><span class="num">${time(at)}</span></li>`).join('')}</ol></div>`;
const top = (o, more = '') =>
  `<div class="dh"><button type="button" class="ib bk" data-a="list" aria-label="Back">${icon('back')}</button><h2>${esc(o.name)}</h2>${more}</div>`;

function detail(o) {
  const [, , what] = state(o),
    s = o.now,
    t = o.token,
    got = sum(came(o)),
    busy = a => ({ busy: S.busy === a, say: S.phase ?? 'Approve it in your wallet…', v: t });
  const buyers = btn(S.copied === t ? 'Copied' : 'Buyer’s link', 'copy', 'w t', { i: 'copy', v: t });
  let main,
    head = buyers,
    more = '';
  const err = S.dlg
    ? ''
    : S.err && S.errAt === t
      ? S.refused
        ? bad('You didn’t approve it', 'Your wallet closed without signing, so nothing was sent.')
        : fault(S.err)
      : '';
  const nt = x => `<p class="p nt">${x}</p>`;
  if (what === 'load')
    main = `<p class="p" role="status">${S.off ? 'Can’t reach Stellar. This order is safe.' : 'Reading it from Stellar…'}</p>`;
  else if (what === 'link')
    main =
      money(price(o), o.asks ? (o.key ? 'to pay. The buyer has saved their stub.' : 'to pay') : 'paid by the buyer') +
      `<div class="stack">${err}<div class="row">${btn('Show the link', 'share', 'm', { v: t })}</div></div>` +
      nt(
        o.key
          ? 'The order turns to paid when the money is in your wallet.'
          : o.asks
            ? 'The buyer opens your link, saves a refund stub and pays.'
            : 'The buyer opens your link and saves the stub with their own device. Then it shows up under To do.',
      );
  else if (what === 'open') {
    head = '';
    main =
      money(
        o.asks ? got : price(o),
        o.asks ? 'paid by the buyer, who is waiting for their stub' : 'paid by the buyer, who has saved their stub',
      ) +
      `<div class="stack">${err}<div class="row">${btn('Open the stub', 'open', 'm', busy('open'))}</div></div>` +
      nt(
        o.asks
          ? 'Until you open it, this buyer has nowhere to get a refund. Your wallet asks you to approve it once.'
          : 'You do this once per order. It locks the stub to the buyer’s device, so a refund has somewhere to go. Your wallet asks you to approve it.',
      );
  } else if (what === 'short')
    main =
      money(got, `arrived, ${usdc(BigInt(o.asks) - got)} less than you asked for`) +
      `<div class="stack">${err}<div class="row">${o.key ? btn(`Accept ${usdc(got)} and open the stub`, 'open', 'm', busy('open')) : ''}</div></div>` +
      nt('The buyer sees how much is missing and how to send it. If you accept, refunds go up to ' + usdc(got) + '.');
  else if (what === 'maybe') {
    const p = maybe(o);
    main =
      money(o.asks, 'to pay, and nothing has arrived with its memo') +
      `<div class="said"><b>A payment of ${usdc(p.amount)} came in without this order’s memo</b><span class="p">${time(p.at)}, from <span class="mono">${short(p.from)}</span></span><div class="row">${btn('It’s for this order', 'claim', 't', { v: t })}${btn('It’s not', 'notit', 'w t', { v: t })}</div></div>` +
      nt('Check with your buyer if you aren’t sure. Whoever saved this order’s stub gets its refunds.');
  } else {
    const end = full(Number(s.last_refund) * 1000 + DAYS90),
      left = s.paid - s.refunded;
    if (what === 'twice') {
      const x = sum(extra(o));
      main =
        money(x, 'arrived after this order was paid') +
        `<div class="stack">${err}<div class="row">${btn(`Refund the extra ${usdc(x)}`, 'extra', 'm', { ...busy('extra'), i: 'ret' })}${btn('Keep it for now', 'keep', 'w m', { v: t, off: S.busy })}</div></div>` +
        nt(
          'The extra goes to the same buyer’s device. Your wallet asks twice for each payment: once to open a stub for it, once to refund it.',
        );
    } else {
      main = s.waiting
        ? money(
            s.waiting,
            back(s) ? `refunded, and not collected in 90 days` : `waiting for the buyer to collect, until ${end}`,
          )
        : money(
            s.refunded || s.paid,
            s.refunded ? 'refunded, and the buyer has collected it' : 'paid, and ready if you need to refund',
          );
      if (s.refunded)
        main += `<div><div class="pb" role="img" aria-label="${usdc(s.refunded)} of ${usdc(s.paid)} USDC refunded"><div style="width:${Number((s.refunded * 1000n) / s.paid) / 10}%"></div></div><div class="figs num"><div>Paid<b>${usdc(s.paid)}</b></div><div>Refunded<b>${usdc(s.refunded)}</b></div><div>Collected<b>${usdc(s.collected)}</b></div></div></div>`;
      const asked = o.ask?.state === 'open' && S.asks.open.includes(o.stub);
      if (asked) main += words(o.ask);
      main += `<div class="stack">${err}<div class="row">${back(s) ? btn(`Take back ${usdc(s.waiting)} USDC`, 'reclaim', 'm', busy('reclaim')) : ''}${left ? btn(asked ? `Refund ${usdc(o.ask.amount)} USDC` : s.refunded ? 'Refund more' : 'Refund', 'refund', back(s) ? 'w m' : 'm', { i: 'ret', v: o.stub, off: S.busy }) : ''}${asked ? btn('Decline', 'ask-no', 'w m', { v: o.stub }) : ''}</div></div>`;
      if (back(s)) main += nt('It returns to your wallet. Until you take it back, the buyer can still collect it.');
      else if (!s.refunded) main += nt('A refund goes to the buyer’s stub. They have 90 days to collect it.');
    }
  }
  return `<div>${top(o, head)}${main}${more}</div>${activity(events(o))}`;
}
const words = r =>
  `<div class="said"><b>${REASON[r.reason]}</b>${esc(r.note) || '<span class="p">They didn’t write more.</span>'}</div>` +
  (r.state === 'declined'
    ? `<div class="said"><b>You answered</b>${esc(r.answer) || '<span class="p">Nothing.</span>'}</div>`
    : '');
function reqDetail(r) {
  const o = S.orders.find(o => o.stub === r.stub),
    sub = {
      open: `asked for, out of ${usdc(r.paid)} paid`,
      declined: 'asked for, and you declined',
      refunded: 'refunded',
    }[r.state];
  const n = r.state === 'refunded' ? r.refunded : r.amount;
  const l = o ? events(o) : [[`The buyer asked for a refund of ${usdc(r.amount)}`, +r.at, '']];
  return `<div>${top({ name: r.name || o?.name || 'Order' })}${money(n, sub)}${words(r)}<div class="row">${
    r.state === 'open'
      ? btn(`Refund ${usdc(r.amount)} USDC`, 'refund', 'm', { i: 'ret', v: r.stub }) +
        btn('Decline', 'ask-no', 'w m', { v: r.stub })
      : r.state === 'declined'
        ? btn('Refund anyway', 'refund', 'w m', { i: 'ret', v: r.stub })
        : o
          ? btn('Open the order', 'order', 'w m', { v: o.token })
          : ''
  }</div></div>${activity(l)}`;
}
const shownOrders = () => {
  const q = S.find?.trim().toLowerCase();
  if (q)
    return S.orders.filter(o =>
      [o.name, usdc(price(o)), o.payment, o.memo, o.stub, o.from, ...came(o).flatMap(p => [p.from, p.hash])].some(x =>
        x?.toLowerCase().includes(q),
      ),
    );
  return S.filter === 'all' ? S.orders : S.orders.filter(o => state(o)[0] === S.filter);
};
function ordersView() {
  if (!S.orders.length)
    return `${nav('mnav')}<main class="full"><div class="rc" aria-hidden="true"><div>${ln('<b>Refund stub</b>')}<hr><div class="tot"><span>USDC</span><b>0.00</b></div></div></div><h1 tabindex="-1">Add your first order</h1><p class="p">Send a buyer a payment link, or pick a payment you’ve already received. They save a stub, and you can refund it any time.</p>${btn('Add order', 'dlg', '', { i: 'plus', v: 'new' })}</main>`;
  const all = shownOrders(),
    pages = Math.max(1, Math.ceil(all.length / SIZE));
  S.page = Math.min(S.page, pages - 1);
  const cur = S.orders.find(o => o.token === S.at) ?? all[0] ?? S.orders[0];
  const label = { all: '', todo: 'to do', wait: 'waiting', done: 'done' }[S.filter];
  const find = S.find !== null;
  const count = S.asks.total.open;
  return `<main class="two"><section class="side" aria-label="Orders"><div class="sh">${
    find
      ? `<div class="find">${icon('search')}<input id="find" aria-label="Search orders" placeholder="Name, amount or address" value="${esc(S.find)}" autocomplete="off">${ibtn('x', 'Clear the search', 'nofind')}</div>`
      : `<h1 tabindex="-1">Orders</h1><button type="button" class="ph" data-a="view" data-v="requests">Requests${count ? ` <span class="n">${count}</span>` : ''}</button>${ibtn('search', 'Search orders', 'find', 'c')}`
  }${btn('Add order', 'dlg', 'k t', { i: 'plus', v: 'new' })}</div>
<div class="box">${
    find
      ? ''
      : tabs(
          [
            ['all', 'All'],
            ['todo', 'To do'],
            ['wait', 'Waiting'],
            ['done', 'Done'],
          ],
          S.filter,
          'filter',
        )
  }${
    all.length
      ? `<ul class="or">${all
          .slice(S.page * SIZE, S.page * SIZE + SIZE)
          .map(o => {
            const [k, t] = state(o);
            return row(o.token, o.name, t, usdc(price(o)), date(o.at), k, o === cur, 'order');
          })
          .join('')}</ul>`
      : `<p class="p none">${find ? 'No order matches that.' : 'Nothing here right now.'}</p>`
  }${all.length ? pager(range(S.page, SIZE, all.length, find ? 'found' : label), S.page, pages) : ''}</div></section>
<section class="det" aria-label="${esc(cur.name)}">${detail(cur)}</section></main>`;
}
function requestsView() {
  const full = (i, h, p, a = '') =>
    `${nav('mnav')}<main class="full"><span class="sq on">${icon(i)}</span><h1 tabindex="-1">${h}</h1><p class="p">${p}</p>${a}</main>`;
  if (!desk.hasPass())
    return full(
      'lock',
      'See who’s asking for a refund',
      'Buyers write to you in private, so your wallet confirms that this account is yours. It moves no money and lasts 30 days.',
      (S.err ? fault(S.err) : '') +
        btn('Confirm with wallet', 'pass', '', { busy: S.busy === 'pass', say: 'Confirm it in your wallet…' }),
    );
  const { requests: list, total } = S.asks,
    any = total.open + total.refunded + total.declined;
  if (!any)
    return full(
      'ck',
      'No one is asking for a refund',
      'When a buyer asks from their stub, or from your own app, it shows up here.',
    );
  const n = total[S.rstate],
    cur = list.find(r => r.stub === S.rat) ?? list[0];
  return `<main class="two"><section class="side" aria-label="Requests"><div class="sh"><h1 tabindex="-1">Requests${total.open ? ` <span class="n ph">${total.open}</span>` : ''}</h1><button type="button" class="ph one" data-a="view" data-v="orders">Orders</button></div>
<div class="box">${tabs(
    [
      ['open', 'Open'],
      ['refunded', 'Refunded'],
      ['declined', 'Declined'],
    ],
    S.rstate,
    'rstate',
  )}${
    list.length
      ? `<ul class="or">${list
          .map(r =>
            row(
              r.stub,
              r.name || 'Order',
              REASON[r.reason],
              usdc(r.state === 'refunded' ? r.refunded : r.amount),
              date(r.at),
              { open: 'todo', refunded: 'done', declined: 'idle' }[r.state],
              r === cur,
              'request',
            ),
          )
          .join('')}</ul>${pager(range(S.rpage, SIZE, n, S.rstate), S.rpage, Math.ceil(n / SIZE))}`
      : '<p class="p none">Nothing here right now.</p>'
  }</div></section><section class="det" aria-label="Request">${cur ? reqDetail(cur) : ''}</section></main>`;
}
const START = () =>
  `<main class="start"><div><h1 tabindex="-1">Refunds that find the buyer</h1><p class="p">When someone pays you from an exchange, the address that paid isn’t theirs. Send refunds to a stub that only they can open.</p><div class="acts">${btn('Connect wallet', 'wallet', '', { busy: S.busy === 'wallet', off: S.busy, say: 'Connecting…' })}${NET.live ? btn('Try it with test money', '', 's', { href: '../desk?test=go' }) : btn('Try it with a test account', 'test', 's', { busy: S.busy === 'test', off: S.busy, say: 'Making an account…' })}${S.dlg ? '' : fault(S.err)}</div><p class="p sm">${NET.live ? 'This is real USDC, up to 20 per order, because the contract isn’t audited yet. Opening a stub and refunding it costs your wallet about 0.12 XLM.' : 'Runs on Stellar’s test network, so the money isn’t real.'} Your wallet approves every refund. Backstub never sees its key.</p>${NET.live ? '' : '<p class="p sm"><a href="live/desk">Use it with real money</a></p>'}</div><div class="blue">${receipt(ln('<b>Refund stub</b>', '<b>Order 1042</b>') + ln('Paid from an exchange', '120.00') + '<hr>' + ln('Saved by the buyer') + ln('Refunded by you', '60.00'), 'USDC waiting', '60.00')}</div></main>`;

// ---- dialogs ----
const dh = t => `<div class="dh"><h2 id="dt">${t}</h2>${ibtn('x', 'Close', 'close')}</div>`;
const kinds = on =>
  tabs(
    [
      ['new', 'Not paid yet'],
      ['paid', 'Already paid'],
    ],
    on,
    'dlg',
  );
const amount = (value, more = '') =>
  `<div class="amt ${value.length > 8 ? 'long' : ''}"><label class="lb" for="amount">Amount in USDC</label><input id="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(value)}">${more}</div>`;
const nameField = () => field('name', 'Order name, so your buyer recognises it', S.dlg.name, { max: 60 });
const free = () => {
  const t = taken();
  return S.pays.filter(p => !t.has(p.hash) && !S.orders.some(o => o.memo && o.memo === p.memo));
};
const TRY = kind =>
  NET.live
    ? btn('Try it with test money', '', kind, { href: '../desk?test=go' })
    : btn('Try it with a test account', 'test', kind, { busy: S.busy === 'test', say: 'Making an account…' });
const DLG = {
  new: () =>
    dh('Add an order') +
    kinds('new') +
    amount(S.dlg.amount) +
    nameField() +
    `<div class="acts">${fault(S.err)}${btn('Create payment link', 'create', '', { busy: S.busy === 'create', say: 'Making the link…' })}<p class="p sm mid">The buyer saves a refund stub, then pays.</p></div>`,
  paid() {
    const all = free(),
      page = S.dlg.page ?? 0,
      list = all.slice(page * 4, page * 4 + 4);
    return (
      dh('Add an order') +
      kinds('paid') +
      `<p class="p">Which payment is it? USDC you’ve received that isn’t on an order yet.</p>` +
      (all.length
        ? `<div class="pays"><ul class="or">${list.map(p => `<li><button type="button" data-a="pick" data-v="${p.hash}" aria-pressed="${S.dlg.pick === p.hash}"><span class="ra"></span><span class="gr"><b class="num">${usdc(p.amount)} USDC</b><span>${time(p.at)}</span></span><span class="r">${short(p.from)}</span></button></li>`).join('')}</ul>${all.length > 4 ? pager(range(page, 4, all.length), page, Math.ceil(all.length / 4), 'Newer payments', 'Older payments') : ''}</div>`
        : `<div class="said">${S.read ? 'No payments yet. When USDC reaches your account, it shows up here.' : 'Looking for payments…'}</div>`) +
      (me.test
        ? `<div>${btn('Make a test payment of 20 USDC', 'testpay', 's t', { busy: S.busy === 'testpay', say: 'Paying on Stellar…' })}</div>`
        : '') +
      nameField() +
      `<div class="acts">${fault(S.err)}${btn('Continue', 'add', '', { busy: S.busy === 'add', off: !S.dlg.pick || S.busy })}<button type="button" class="ln-b" data-a="dlg" data-v="hash">It’s not in this list</button></div>`
    );
  },
  hash: () =>
    dh('Find the payment') +
    `<p class="p">Paste its transaction hash. Your buyer’s exchange or wallet shows it with the withdrawal.</p>` +
    field('hash', 'Transaction hash', S.dlg.hash ?? '', { mono: 1, paste: 1 }) +
    nameField() +
    `<div class="acts">${fault(S.err)}${btn('Continue', 'byhash', '', { busy: S.busy === 'byhash', say: 'Checking the payment…' })}</div>`,
  share() {
    const o = S.dlg.o,
      q = qrcode(0, 'M');
    q.addData(link(o));
    q.make();
    const n = q.getModuleCount();
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
    return (
      dh('Send this to your buyer') +
      `<div class="sheet2"><svg class="qr" role="img" aria-label="QR code with the buyer’s link" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path d="${d}"/></svg><div><b>${esc(o.name)}</b><div class="p num">${usdc(price(o))} USDC${o.asks && !o.stub ? ' to pay' : ''}</div></div></div>
<p class="p">${o.asks ? 'They scan it or open the link, save a stub and pay. The order turns to paid when the money is in your wallet.' : 'They scan it or open the link, and save the stub with their own device. The order then shows up under To do.'}</p>
<div class="acts">${fault(S.err)}<div class="row half">${btn(S.copied === o.token ? 'Copied' : 'Copy link', 'copy', 'm', { i: 'copy', v: o.token })}${btn('Done', 'close', 's m')}</div></div>`
    );
  },
  refund() {
    const { o, r, now } = S.dlg,
      left = now.paid - now.refunded,
      n = units(S.dlg.amount),
      over = n > left,
      poor = !over && S.balance !== null && n && n > S.balance,
      name = esc(o.name);
    const chip = (t, v) => btn(t, 'amount', `t ${n === v ? 'on' : 's'}`, { v: usdc(v).replaceAll(',', '') });
    const half = ((r?.amount ?? left) / 200000n) * 100000n;
    return (
      dh('Refund ' + name) +
      amount(
        S.dlg.amount,
        `<div class="row">${half ? chip('Half', half) : ''}${chip(r ? 'What they asked for' : 'All that’s left', r?.amount ?? left)}</div>`,
      ) +
      (S.refused
        ? bad('You didn’t approve it', 'Your wallet closed without signing, so nothing was sent.')
        : S.err || over
          ? fault(S.err || `That’s more than the buyer paid. You can refund up to ${usdc(left)}.`)
          : poor
            ? bad(
                `Your wallet has ${usdc(S.balance)} USDC`,
                `Add at least ${usdc(n - S.balance)}, or refund a smaller amount now and the rest later.`,
              )
            : `<div class="facts num">${r ? ln('They asked for', `${usdc(r.amount)} of ${usdc(now.paid)}`) : ''}${ln('Left of what they paid', `${usdc(left)} of ${usdc(now.paid)}`)}${S.balance === null ? '' : ln('In your wallet', usdc(S.balance))}${ln('Time to collect', '90 days')}</div>`) +
      `<div class="acts">${
        poor && S.balance >= 100000n
          ? btn(`Refund ${usdc((S.balance / 100000n) * 100000n)} instead`, 'amount', '', {
              v: usdc((S.balance / 100000n) * 100000n).replaceAll(',', ''),
            })
          : btn(S.refused ? 'Try again' : n ? `Refund ${usdc(n)} USDC` : 'Refund', 'pay', '', {
              off: !n || over || poor,
            })
      }${me.test ? '' : '<p class="p sm mid">Your wallet asks you to approve it next.</p>'}</div>`
    );
  },
  going: () =>
    dh('Refunding ' + esc(S.dlg.o.name)) +
    `<div class="sheet2"><span class="spin"></span><div class="big" style="font-size:40px">${usdc(S.dlg.n)} USDC</div><p class="p" role="status">${S.dlg.sent ? 'Waiting for Stellar to confirm it' : 'Approve it in your wallet'}</p></div>
<p class="p">${S.dlg.slow ? 'This is taking longer than usual. You can close this, and the order updates by itself. The same refund can’t be paid twice.' : 'It usually takes a few seconds.'}</p><div class="acts">${btn('Close', 'close', 's')}</div>`,
  decline: () =>
    dh(`Decline ${esc(S.dlg.r.name || S.dlg.o?.name || 'this request')}?`) +
    `<p class="p">The buyer sees your answer on their stub. They can ask again.</p><div class="fld"><label for="answer">Tell them why</label><textarea id="answer" maxlength="500">${esc(S.dlg.answer)}</textarea></div><div class="acts">${fault(S.err)}<div class="row half">${btn('Decline request', 'decline', 'k m', { busy: S.busy === 'decline', say: 'Sending…' })}${btn('Cancel', 'close', 's m')}</div></div>`,
  account: () =>
    dh('Your account') +
    `<ul class="me"><li><span class="gr"><b class="mono">${short(me.address)}</b><span class="p sm num">${me.test ? 'Test account. ' : ''}${S.balance === null ? '' : usdc(S.balance) + ' USDC in this wallet'}</span></span>${ibtn(S.copied === 'me' ? 'ck' : 'copy', 'Copy the address', 'copyme')}</li>
${canRing() ? `<li><span class="mute">${icon('bell')}</span><span class="gr"><b>Notify me about requests</b><span class="p sm">Even with this page closed</span></span><button type="button" class="sw" role="switch" data-a="bell" aria-checked="${!!localStorage.getItem(ns('backstub-ring-' + me.address))}" aria-label="Notify me about requests"></button></li>` : ''}
<li><span class="mute">${icon(desk.hasPass() ? 'ck' : 'lock')}</span><span class="gr"><b>${desk.hasPass() ? 'Orders saved to your account' : 'Orders are only in this browser'}</b><span class="p sm">${desk.hasPass() ? (me.test ? 'This test account lives in this browser' : 'Connect on any computer to see them') : 'Confirm once to see them on any computer'}</span></span>${desk.hasPass() ? '' : btn('Confirm', 'pass', 's t', { busy: S.busy === 'pass', say: 'In your wallet…' })}</li></ul><div class="acts">${fault(S.err)}${btn('Disconnect', 'out', 's m')}</div>`,
  nowallet: () =>
    dh('No Stellar wallet found') +
    `<p class="p">Add Varial to this browser, then come back and connect. You can also look around first with a test account.</p><div class="acts">${btn('Get Varial', '', '', { i: 'out', href: 'https://varialwallet.com' })}${TRY('s')}${fault(S.err)}</div>`,
  nophone: () =>
    dh('Connect on a computer') +
    `<p class="p">Refund Desk doesn’t connect to phone wallets yet. Open this page on a computer that has Varial, or look around here with a test account.</p><div class="acts">${TRY('')}${btn(S.copied === 'page' ? 'Copied' : 'Copy the link', 'copypage', 's', { i: 'copy' })}${fault(S.err)}</div>`,
  network: () =>
    dh('Your wallet is on another network') +
    `<p class="p">${NET.live ? 'This page works with real money. Switch the network in Varial to Mainnet, then try again.' : 'Refund Desk runs on Stellar’s test network, where the money isn’t real. Switch the network in Varial, then try again.'}</p><div class="acts">${btn('Try again', 'wallet', '', { busy: S.busy === 'wallet', say: 'Connecting…' })}${TRY('s')}${fault(S.err)}</div>`,
};
let was = '';
function draw() {
  document.body.className = me ? (S.open ? 'in1' : '') : 'at0';
  paint($('a'), bar() + (!me ? START() : S.view === 'orders' ? ordersView() : requestsView()));
  const small = ['account', 'nowallet', 'nophone', 'network', 'going'].includes(S.dlg?.kind);
  paint(
    $('d'),
    S.dlg
      ? `<div class="scr ${small ? 'keep' : ''}"><div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dt">${DLG[S.dlg.kind]()}</div></div>`
      : '',
  );
  $('a').inert = !!S.dlg;
  document.body.style.overflow = S.dlg ? 'hidden' : '';
  $('t').innerHTML =
    me && S.off
      ? `<div class="toast"><span>Can’t reach Stellar.${S.read ? ` This is from ${new Date(S.read).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.` : ''}</span>${btn('Try again', 'look', 'd t')}</div>`
      : S.toast
        ? `<div class="toast"><span>${esc(S.toast)}</span>${ibtn('x', 'Close', 'untoast')}</div>`
        : '';
  const now = (S.dlg?.kind ?? '') + S.view + !!me + S.open;
  if (was && now !== was)
    (S.dlg ? $('d').querySelector('.dlg input, .dlg .b, .dlg .ib') : document.querySelector('h1'))?.focus({
      preventScroll: true,
    });
  was = now;
}

// ---- actions ----
const signed = () => {
  S.phase = 'Waiting for Stellar…';
  if (S.dlg?.kind === 'going') S.dlg.sent = 1;
  draw();
};
const by = t => S.orders.find(o => o.token === t);
async function openStub(o, order, paid) {
  try {
    const { stub, hash } = await desk.open({ order, paid, key: o.key });
    return { stub, hash };
  } catch (e) {
    // The stub may be there already, if the answer got lost last time.
    if (e.contract !== 'StubExists') throw e;
    const stub = await desk.stubId(order);
    if ((await desk.read(stub)).keys[0] !== o.key) throw e;
    return { stub };
  }
}
function begin(o) {
  S.orders.unshift(o);
  S.at = o.token;
  S.filter = 'all';
  S.page = 0;
  S.find = null;
  S.dlg = { kind: 'share', o };
  save(o);
}
async function addPaid(p) {
  const name = S.dlg.name.trim();
  if (!name) throw new Error('Give the order a name.');
  const o = {
    token: random(),
    name,
    at: Date.now(),
    payment: p.hash,
    paid: String(p.amount),
    paidAt: p.at,
    from: p.from,
  };
  await post('offer', { token: o.token, name, by: me.address, paid: o.paid, at: p.at ?? o.at });
  begin(o);
}
const acts = {
  wallet,
  test: testAccount,
  look: () => look(),
  untoast: () => (S.toast = ''),
  out() {
    sessionStorage.removeItem(ns('backstub-desk'));
    me = S.dlg = null;
    S.open = false;
  },
  view(v) {
    S.view = v;
    S.open = false;
    S.find = null;
    history.replaceState(null, '', v === 'requests' ? '#requests' : location.pathname + location.search);
    if (v === 'requests' && desk.hasPass()) loadAsks().then(draw, () => {});
  },
  list: () => (S.open = false),
  async order(v) {
    S.view = 'orders';
    S.at = v;
    S.open = true;
    scrollTo(0, 0);
    await story(by(v));
  },
  async request(v) {
    S.rat = v;
    S.open = true;
    scrollTo(0, 0);
  },
  filter(v) {
    S.filter = v;
    S.page = 0;
    S.at = null;
  },
  async rstate(v) {
    S.rstate = v;
    S.rpage = 0;
    S.rat = null;
    await loadAsks();
  },
  async page(v) {
    if (S.dlg) return void (S.dlg.page = Number(v));
    if (S.view === 'orders') return void (S.page = Number(v));
    S.rpage = Number(v);
    S.rat = null;
    await loadAsks();
  },
  find() {
    S.find = '';
    S.page = 0;
    draw();
    $('find').focus();
  },
  nofind: () => (S.find = null),
  dlg(v) {
    const old = S.dlg ?? {};
    S.dlg = { amount: '', name: nextName(), ...(['new', 'paid', 'hash'].includes(old.kind) ? old : {}), kind: v };
  },
  close: () => (S.dlg = null),
  amount(v) {
    S.dlg.amount = v;
    S.refused = 0;
  },
  pick: v => (S.dlg.pick = v),
  async create() {
    const asks = units(S.dlg.amount),
      name = S.dlg.name.trim();
    if (!asks) throw new Error(noAmount(S.dlg.amount));
    if (!name) throw new Error('Give the order a name.');
    if (S.closed) throw new Error('Your wallet can’t receive USDC yet. Add USDC in it first, then try again.');
    const o = {
      token: random(),
      name,
      at: Date.now(),
      asks: String(asks),
      memo: String(10000000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 90000000)),
    };
    await post('offer', { token: o.token, name, by: me.address, asks: o.asks, memo: o.memo, at: o.at });
    begin(o);
  },
  async testpay() {
    const hash = await testPayment(me.address, '20');
    await new Promise(r => setTimeout(r, 1500));
    await look(1);
    S.dlg.pick = hash;
  },
  add: () => addPaid(S.pays.find(p => p.hash === S.dlg.pick)),
  async byhash() {
    const hash = (S.dlg.hash ?? '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('A transaction hash has 64 characters, 0 to 9 and a to f.');
    if (taken().has(hash)) throw new Error('This payment is already on your list.');
    const amount = await desk.received({ payment: hash, asset: USDC, horizonUrl: NET.horizon });
    if (!amount) throw new Error('That transaction didn’t pay USDC to your account.');
    await addPaid(S.pays.find(p => p.hash === hash) ?? { hash, amount });
  },
  share: v => (S.dlg = { kind: 'share', o: by(v) }),
  async copy(v) {
    await copy(link(by(v)));
    S.copied = v;
  },
  async copyme() {
    await copy(me.address);
    S.copied = 'me';
  },
  async copypage() {
    await copy(location.href);
    S.copied = 'page';
  },
  async open(v) {
    const o = by(v);
    // The rest may have come in since the screen was drawn. The stub has to cover it too.
    if (o.asks) S.pays = await paymentsSince(me.address, o.at);
    const all = came(o);
    // The first payment's hash names the stub. Anything that came with it counts as paid.
    const order = o.asks ? (o.order ??= all[0].hash) : o.payment,
      paid = o.asks ? sum(all) : BigInt(o.paid);
    const { stub, hash } = await openStub(o, order, paid);
    Object.assign(o, { stub, paid: String(paid), used: o.asks ? all.map(p => p.hash) : [] });
    note(o, 'You opened the stub', hash);
    save(o);
    o.now = await desk.read(stub);
    await post('ready', { token: o.token, id: stub }).then(
      () => (o.told = 1),
      () => {},
    );
    save(o);
  },
  claim(v) {
    const o = by(v);
    o.claimed = [...(o.claimed ?? []), maybe(o).hash];
    save(o);
  },
  notit(v) {
    const o = by(v);
    o.not = [...(o.not ?? []), maybe(o).hash];
    save(o);
  },
  keep(v) {
    const o = by(v);
    o.kept = [...(o.kept ?? []), ...extra(o).map(p => p.hash)];
    save(o);
  },
  /** A second payment gets a stub of its own, on the same buyer's device, and is refunded there. */
  async extra(v) {
    const o = by(v);
    for (const p of extra(o)) {
      const { stub } = await openStub(o, p.hash, p.amount);
      S.phase = undefined;
      const { refunded } = await desk.read(stub);
      const hash = refunded ? '' : (await desk.refund({ stub, amount: p.amount, refunded: 0n })).hash;
      o.used = [...(o.used ?? []), p.hash];
      note(o, `You refunded the extra ${usdc(p.amount)}`, hash);
      save(o);
      await post('ready', { token: o.token, id: stub }).catch(() => {});
      notifyBuyer(stub, site).catch(() => {});
      S.phase = undefined;
    }
  },
  async refund(v) {
    const o = S.orders.find(o => o.stub === v),
      r = [...S.asks.requests, o?.ask].find(
        r =>
          r?.stub === v &&
          r.state !== 'refunded' &&
          S.asks.open.concat(S.rstate === 'declined' && S.view === 'requests' ? [v] : []).includes(v),
      );
    const now = await desk.read(v);
    const left = now.paid - now.refunded,
      ask = r && (r.amount < left ? r : { ...r, amount: left });
    if (!left) throw new Error('This order is already fully refunded.');
    S.dlg = {
      kind: 'refund',
      o: o ?? { name: r?.name || 'the order', stub: v },
      r: ask,
      now,
      amount: usdc(ask?.amount ?? left).replaceAll(',', ''),
    };
    funds().then(draw, () => {});
  },
  async pay() {
    const d = S.dlg,
      { o, now } = d,
      n = units(d.amount);
    if (n > now.paid - now.refunded) throw new Error(WHY.MoreThanPaid);
    const going = (S.dlg = { kind: 'going', o, n, sent: me.test });
    const slow = setTimeout(() => {
      going.slow = 1;
      if (S.dlg === going) draw();
    }, 15000);
    draw();
    try {
      let hash = '';
      try {
        ({ hash } = await desk.refund({ stub: o.stub, amount: n, refunded: now.refunded }));
      } catch (e) {
        if (e.refused || e.contract === 'MoreThanPaid') throw e;
        // The answer may be lost. The stub says whether it happened.
        const s = await desk.read(o.stub).catch(() => null);
        if (s?.refunded !== now.refunded + n) throw e;
      }
      notifyBuyer(o.stub, site)
        .then(loadAsks)
        .then(draw, () => {});
      if (o.token) {
        note(o, `You refunded ${usdc(n)}`, hash);
        save(o);
        o.now = await desk.read(o.stub).catch(() => o.now);
      }
      if (S.dlg === going) S.dlg = null;
      S.toast = `${usdc(n)} USDC is on the buyer’s stub.`;
      funds().then(draw, () => {});
    } catch (e) {
      if (S.dlg === going) S.dlg = d;
      else S.toast = `The refund of ${usdc(n)} didn’t go through. ${WHY[e.contract] ?? ''}`;
      throw e;
    } finally {
      clearTimeout(slow);
    }
  },
  async reclaim(v) {
    const o = by(v),
      n = o.now.waiting,
      { hash } = await desk.reclaim({ stub: o.stub });
    note(o, `You took back ${usdc(n)}`, hash);
    save(o);
    o.now = await desk.read(o.stub);
  },
  'ask-no'(v) {
    const o = S.orders.find(o => o.stub === v);
    S.dlg = { kind: 'decline', o, r: S.asks.requests.find(r => r.stub === v) ?? o.ask, answer: '' };
  },
  async decline() {
    const { r, o, answer } = S.dlg;
    if (!answer.trim()) throw new Error('Write a short answer, so the buyer knows what to do.');
    await desk.decline({ stub: r.stub, answer: answer.trim() });
    if (o) {
      note(o, 'You declined the request');
      save(o);
    }
    S.dlg = null;
    S.toast = 'The buyer sees your answer on their stub.';
    await loadAsks();
  },
  pass: confirmPass,
  async bell() {
    const k = ns('backstub-ring-' + me.address),
      on = localStorage.getItem(k);
    if (!desk.hasPass()) await confirmPass();
    await ring({ by: me.address, ...(await desk.pass()) }, on ? true : undefined);
    if (on) localStorage.removeItem(k);
    else localStorage.setItem(k, '1');
  },
};
// These only change what's on the screen, so they work while something else is going on.
const LIGHT = [
  'view',
  'list',
  'order',
  'request',
  'filter',
  'page',
  'find',
  'nofind',
  'close',
  'untoast',
  'amount',
  'pick',
  'copy',
  'copyme',
  'copypage',
  'share',
];
async function run(act, v) {
  if (S.busy && !LIGHT.includes(act)) return;
  const light = LIGHT.includes(act);
  if (!light) {
    S.busy = act;
    S.phase = me?.test ? 'Waiting for Stellar…' : undefined;
    S.toast = '';
  }
  S.err = '';
  S.refused = 0;
  if (!light) draw();
  try {
    const going = acts[act](v);
    if (light) draw();
    await going;
  } catch (e) {
    S.err = e.offline ? e.message : (WHY[e.contract] ?? e.message);
    S.errAt = v;
    S.refused = e.refused;
  }
  if (!light) S.busy = '';
  if (S.copied) {
    clearTimeout(S.fade);
    S.fade = setTimeout(() => {
      S.copied = '';
      draw();
    }, 2500);
  }
  draw();
}
listen(run);
document.addEventListener('input', e => {
  const { id, value } = e.target;
  if (id === 'find') {
    S.find = value;
    S.page = 0;
    return draw();
  }
  if (!S.dlg) return;
  S.dlg[id] = value;
  if (id === 'amount' && S.dlg.kind === 'refund') {
    S.err = '';
    S.refused = 0;
    draw();
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && S.dlg) run('close');
  else if (e.key === 'Escape' && S.find !== null) run('nofind');
  const go = { new: 'create', paid: 'add', hash: 'byhash', refund: 'pay' }[S.dlg?.kind];
  if (
    e.key === 'Enter' &&
    e.target.tagName === 'INPUT' &&
    go &&
    $('d').querySelector(`[data-a="${go}"]:not(:disabled)`)
  )
    run(go);
});
$('d').addEventListener('pointerdown', e => {
  if (e.target.classList.contains('scr')) run('close');
});

// ---- news ----
async function funds() {
  const r = await fetch(`${NET.horizon}/accounts/${me.address}`);
  S.closed = r.status === 404;
  if (!r.ok) return;
  const b = (await r.json()).balances.find(b => b.asset_code === USDC.code && b.asset_issuer === USDC.issuer);
  S.closed = !b;
  S.balance = BigInt((b?.balance ?? '0').replace('.', ''));
}
async function loadAsks() {
  if (!desk.hasPass()) return;
  S.asks = await desk.requests({ state: S.rstate, page: S.rpage, size: SIZE });
  if (me.test) return;
  store('backstub-pass-' + me.address, await desk.pass());
}
/** What the buyer wrote, for the order on the screen. */
async function story(o) {
  if (!o?.stub || !desk.hasPass()) return;
  const [r] = (await desk.requests({ stub: o.stub }).catch(() => ({ requests: [] }))).requests;
  o.ask = r;
}
let looking;
/** Reads payments, stubs and requests. */
async function look(now) {
  if (!me || (looking && !now)) return;
  const mine = me;
  looking = 1;
  try {
    // Back to the oldest order that still waits for its payment.
    const since = Math.min(Date.now(), ...S.orders.filter(o => o.asks && !o.stub).map(o => o.at));
    const [list] = await Promise.all([paymentsSince(me.address, since), funds(), loadAsks().catch(() => {})]);
    if (me !== mine) return;
    S.pays = list;
    const fresh = S.orders.filter(o => !o.stub && !o.key).slice(0, 12);
    const wait = S.orders.filter(o => !o.stub && o.key && !(o.nudged > Date.now() - 864e5)).slice(0, 6);
    const changed = [];
    await Promise.all(
      [...fresh, ...wait].map(async o => {
        const { key, saved, nudged } = await post('offered', { token: o.token }).catch(() => ({}));
        if (key === o.key && nudged === o.nudged) return;
        Object.assign(o, { key, saved, nudged });
        changed.push(o);
      }),
    );
    const open = S.orders.filter(o => o.stub);
    if (open.length) {
      const got = await desk.readMany(open.map(o => o.stub));
      open.forEach((o, i) => (o.now = got[i] ?? o.now));
      await Promise.all(
        open
          .filter(o => !o.told)
          .slice(0, 5)
          .map(o =>
            post('ready', { token: o.token, id: o.stub }).then(
              () => ((o.told = 1), changed.push(o)),
              () => {},
            ),
          ),
      );
    }
    const cur = S.orders.find(o => o.token === S.at) ?? shownOrders()[0];
    if (cur && S.view === 'orders' && S.asks.open.includes(cur.stub)) await story(cur);
    if (me !== mine) return;
    if (changed.length) save(...changed);
    S.off = 0;
    S.read = Date.now();
  } catch (e) {
    if (me === mine) S.off = 1;
    console.warn(e.message);
  } finally {
    looking = 0;
  }
  if (me === mine) draw();
}
setInterval(() => !document.hidden && !['pay', 'open', 'extra', 'reclaim'].includes(S.busy) && look(), 6000);
document.addEventListener('visibilitychange', () => !document.hidden && look());
const last = sessionStorage.getItem(ns('backstub-desk'));
draw();
// From the desk for real money, one click makes the test account.
const go = !NET.live && !last && /[?&]test=go/.test(location.search);
if (go) history.replaceState(null, '', '?test');
if (go) run('test');
if (!NET.live && last === 'test' && localStorage.getItem('backstub-desk-test')) run('test');
if (last === 'wallet') run('wallet');
