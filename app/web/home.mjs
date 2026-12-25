// The home page: a demo where one person plays the buyer, the shop and the thief, with real
// transactions on the test network. client.mjs does the work.
import { live } from '../client.mjs';
import lamp from './lamp.svg.html';
import {
  TX,
  btn,
  esc,
  fault,
  field,
  ibtn,
  icon,
  listen,
  ln,
  paint,
  receipt,
  short,
  store,
  stored,
  whole,
  holdsMemo,
  wrongAddress,
} from './ui.mjs';

const $ = id => document.getElementById(id),
  T = 12000; // what the lamp costs, in cents
const fresh = () => ({
  bought: 0, pass: 0, ref: 0, got: 0, go: 0, came: 0, amt: '120.00', to: 'ex', kept: '', addr: '', memo: '',
  log: [], att: {}, done: [], payer: '', err: '', sheet: '', try: '', busy: '', say: '',
}); // prettier-ignore
let S = fresh(),
  was = -1,
  shown = 0;
const m = c => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2 });
const log = (text, amount, hash) => S.log.push([text, amount ?? '', hash ?? '']);
const left = () => S.ref - S.got;
const step = () => (!S.pass ? 0 : !S.ref ? 1 : left() && !S.go ? 2 : left() ? 3 : 4);
const ATK = [
  [
    'nv',
    'user',
    'Send it to your own wallet',
    'Sign with a passkey of yours',
    'Blocked. Only Maya’s passkey can approve.',
  ],
  [
    'em',
    'phone',
    'Add your own device',
    'So it can collect too',
    'Blocked. Only a device already on it can approve one.',
  ],
  ['hi', 'plus', 'Refund 1,200 on a 120 order', 'Get more out than she paid in', 'Blocked. It’s more than she paid.'],
];
const all3 = () => Object.keys(S.att).length === 3;
const WHO = [
  ['user', 'You’re Maya, the buyer'],
  ['shop', 'You’re the shop now'],
  ['mask', 'You’re the thief'],
  ['user', 'You’re Maya, the buyer'],
  ['user', 'You’re Maya, the buyer'],
];
/** [heading, text, what to do] for each step. */
const V = [
  () =>
    S.bought
      ? [
          'You paid from a shared wallet',
          `The shop only sees ${S.payer ? `<a href="${TX.replace('/tx/', '/account/') + esc(S.payer)}" target="_blank" rel="noopener">the exchange’s address</a>` : 'the exchange’s address'}, and thousands of customers share it. A refund sent there can get lost. Save a stub that only your device can collect.`,
          `<div class="acts">${btn('Save my refund stub', 'add', '', { busy: S.busy === 'add', say: S.say })}<p class="p sm mid">Asks for your fingerprint, face or PIN</p>${fault(S.err)}</div>`,
        ]
      : [
          'Crypto refunds that reach the buyer',
          'Pay from an exchange and a refund can get lost on its way back. Buy this lamp, return it, and see how a stub fixes that.',
          `<div class="acts">${btn('Pay 120.00 USDC', 'buy', '', { busy: S.busy === 'buy', say: 'Paying on Stellar…' })}<p class="p sm mid">A real transaction on Stellar’s test network. The money isn’t real.</p>${fault(S.err)}</div>`,
        ],
  () => [
    'Maya sent the lamp back',
    'Refund her stub. You never ask for an address, so there’s none to get wrong.',
    `<div class="askamt"><div class="gr"><label class="lb" for="amt">Refund in USDC</label><input id="amt" inputmode="decimal" autocomplete="off" value="${esc(S.amt)}"></div>${['60.00', '120.00'].map(v => btn(v === '60.00' ? 'Half' : 'Full', 'q', `t ${S.amt === v ? 'on' : 's'}`, { v })).join('')}</div>
<div class="acts">${btn(cents() ? `Refund ${m(cents())} USDC` : 'Refund', 'refund', '', { busy: S.busy === 'refund', say: 'Refunding on Stellar…' })}${fault(S.err)}<p class="p sm mid"><a href="stub?stub=${live.id()}">See her stub’s own page</a></p></div>`,
  ],
  () => [
    all3() ? 'You couldn’t steal it' : 'Now try to steal it',
    all3()
      ? `Three attacks, and all ${m(left())} USDC is still on the stub. Your browser ran each one against the live contract, as a simulation on Stellar’s public server, and it refused.`
      : 'The money is on the stub. Go after it.',
    `<ul class="atk">${ATK.map(([k, i, t, how, no]) => {
      const hit = S.att[k] && S.try !== k;
      return `<li><span class="sq ${hit ? 'k' : ''}">${icon(hit ? 'lock' : i)}</span><span class="gr"><b>${t}</b><span class="p" role="status">${S.try === k ? 'Trying it on Stellar…' : hit ? `${no} <span class="code">Contract error: ${esc(S.att[k])}</span>` : how}</span></span><button type="button" class="b s t" data-a="try" data-v="${k}" ${S.busy ? 'disabled' : ''} aria-label="${hit ? 'Try again' : 'Try it'}: ${t}">${hit ? 'Again' : 'Try it'}</button></li>`;
    }).join(
      '',
    )}</ul><div class="acts">${fault(S.err)}${btn(all3() ? 'Let Maya collect it' : 'Skip to collecting', 'go', all3() ? '' : 's', { off: S.busy })}${S.ref < T ? btn(`Refund the other ${m(T - S.ref)}`, 'rest', 's', { busy: S.busy === 'rest', off: S.busy, say: 'Refunding on Stellar…' }) : ''}</div>`,
  ],
  () => [
    S.came ? 'A refund is waiting' : 'Where should it go?',
    'Pick a place and approve it on your device. You have 90 days.',
    `<div class="pick">${[
      ['ex', 'bank', 'Exchange<span> account</span>'],
      ['wa', 'wal', 'My<span> own</span> wallet'],
    ]
      .map(
        ([k, i, t]) =>
          `<button type="button" data-a="to" data-v="${k}" aria-pressed="${S.to === k}">${icon(i)}<span>${t}</span></button>`,
      )
      .join('')}</div>
<div class="where ${S.to}">${field('addr', S.to === 'ex' ? 'Deposit address' : 'Wallet address', S.addr, { ph: S.to === 'ex' ? 'G… or M…' : 'G… or C…', mono: 1 })}${S.to !== 'ex' ? '' : holdsMemo(S.addr) ? '<p class="p sm">This address has your memo inside, so you don’t need another one.</p>' : field('memo', 'Memo', S.memo, { ph: '123456', mono: 1 })}</div>${S.sheet ? '' : fault(S.err)}
<div class="row wide">${btn('Review', 'claim', '', { busy: S.busy === 'claim', say: 'Checking…' })}${btn(S.to === 'ex' ? 'Use our test exchange' : 'Use our test wallet', 'fill', 's', { off: S.busy })}</div>`,
  ],
  () => [
    'You have your money back',
    S.done[2]
      ? 'It’s at your exchange’s deposit address, with your memo.'
      : S.done[1]
        ? holdsMemo(S.done[1])
          ? 'It’s at your exchange’s deposit address.'
          : 'It’s in your wallet.'
        : 'It left the stub.',
    `<dl class="rv">${S.done[1] ? `<div><dt>To</dt><dd class="mono">${esc(S.done[1])}</dd></div>` : ''}${S.done[2] ? `<div><dt>Memo</dt><dd class="mono">${esc(S.done[2])}</dd></div>` : ''}${S.done[3] ? `<div><dt>Proof</dt><dd><a href="${TX + esc(S.done[3])}" target="_blank" rel="noopener">See it on Stellar</a></dd></div>` : ''}</dl>
<div class="row wide"><a class="b" href="#use">Use it in your app</a>${btn('Start again', 'reset', 's')}</div>`,
  ],
];
const memoFor = () => (S.to === 'ex' && !holdsMemo(S.addr) ? S.memo.trim() : '');
const cents = () => {
  const x = S.amt.trim().replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.'); // prettier-ignore
  return /^\d+(\.\d{1,2})?$/.test(x) ? Math.round(+x * 100) : 0;
};

function draw() {
  const n = step(),
    [h, p, todo] = V[n](),
    [i, who] = WHO[n],
    at = Math.min(5, n + 1 + (n ? 1 : S.bought));
  document.body.className = `n${n} ${S.bought || n ? 'paid' : ''} ${n === 2 ? 'dark' : ''}`;
  paint(
    $('L'),
    `<div class="who"><span class="sq">${icon(i)}</span><b>${who}</b><span class="pro" role="img" aria-label="Step ${at} of 5">${[1, 2, 3, 4, 5].map(k => `<i class="${k <= at ? 'y' : ''}"></i>`).join('')}</span></div><div class="mid3"><div class="hd"><h1 tabindex="-1">${h}</h1><p class="p">${p}</p></div>${todo}</div>`,
  );
  const lines = S.log.filter(x => x[1] !== 1),
    amount = m(n === 4 ? S.got : S.pass ? left() : T);
  $('R').innerHTML = receipt(
    ln('<b>Lumen Goods</b>', '<b>Order 1042</b>') +
      `<div class="pic">${lamp}</div><div class="ln item"><span>Dome table lamp</span><span>120.00</span></div>` +
      (lines.length ? '<hr>' : '') +
      lines
        .slice(-5)
        .map(
          ([t, a, hash]) =>
            `<div class="ln ev">${hash ? `<a href="${TX + esc(hash)}" target="_blank" rel="noopener">${esc(t)}</a>` : `<span>${esc(t)}</span>`}<span>${a ? esc(a) : ''}</span></div>`,
        )
        .join(''),
    n === 4
      ? 'You collected'
      : n === 2
        ? 'Still on this stub'
        : S.pass
          ? 'USDC on this stub'
          : S.bought
            ? 'USDC paid'
            : 'USDC to pay',
    amount,
    n === 4 ? 'Collected' : '',
    'am',
  );
  $('cta').innerHTML =
    n || S.bought
      ? btn('Restart', 'reset', 'k t', { off: S.busy })
      : btn('Open Refund Desk', '', 'k t', { href: 'desk' });
  paint(
    $('M'),
    S.sheet
      ? `<div class="scr keep sheet"><div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sh"><div class="dh"><h2 id="sh">Check it before you approve</h2>${S.busy ? '' : ibtn('x', 'Close', 'close')}</div><div class="big">${m(left())}<small>USDC</small></div>
<dl class="rv"><div><dt>To</dt><dd class="adr">${whole(S.addr.trim())}</dd></div>${S.to === 'ex' ? `<div><dt>Memo</dt><dd class="mono">${esc(memoFor() || 'Inside the address')}</dd></div>` : ''}</dl><div class="acts">${fault(S.err)}${btn('Approve and send', 'yes', '', { busy: S.busy === 'yes', say: S.say })}<p class="p sm mid">${S.busy ? 'This usually takes under 30 seconds, and up to a minute when Stellar’s test network is slow.' : 'Your device asks for this, not Backstub.'}</p></div></div></div>`
      : '',
  );
  $('page').inert = !!S.sheet;
  if (was >= 0 && n !== was && !S.sheet) {
    document.querySelector('h1').focus({ preventScroll: true });
    if (scrollY < innerHeight) scrollTo(0, 0);
  }
  // The number counts up when money lands on the stub.
  const now = left();
  if (now > shown && was >= 0 && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
    const from = shown,
      t0 = performance.now(),
      e = $('am'),
      go = t => {
        const q = Math.max(0, Math.min(1, (t - t0) / 600));
        if (!e.isConnected) return;
        e.textContent = m(Math.round(from + (now - from) * (1 - (1 - q) ** 3)));
        if (q < 1) requestAnimationFrame(go);
      };
    requestAnimationFrame(go);
  }
  shown = now;
  was = n;
  if (n || S.addr) live.keep({ ...S, try: '', busy: '', say: '', err: '', sheet: '' });
}
const say = text => {
  S.say = text;
  draw();
};

const acts = {
  async buy() {
    Object.assign(S, await live.pay());
  },
  async add() {
    const { hash } = await live.open(say);
    S.pass = 1;
    log('Stub saved by Maya', '', hash);
    const mine = 'backstub-mine';
    store(mine, { ...stored(mine, {}), [live.id()]: { name: 'Lumen Goods, 1042', at: Date.now() } });
  },
  q: v => (S.amt = v),
  refund() {
    if (!cents()) throw new Error('Enter an amount above 0, with up to two decimals.');
    return pay(cents());
  },
  rest: () => pay(T - S.ref),
  async try(k) {
    S.try = k;
    draw();
    try {
      const r = await live.attack(k);
      if (!r.blocked) throw new Error('This attack wasn’t blocked. Please tell us.');
      S.att[k] = r.error;
    } finally {
      S.try = '';
    }
  },
  go: () => (S.go = 1),
  to(v) {
    if (S.to === v) return;
    [S.addr, S.kept] = [S.kept ?? '', S.addr];
    S.to = v;
  },
  async fill() {
    Object.assign(S, await live.sample(S.to));
  },
  async claim() {
    const a = S.addr.trim(),
      memo = memoFor();
    if (!a) throw new Error(`Enter an address, or use our test ${S.to === 'ex' ? 'exchange' : 'wallet'}.`);
    const wrong = wrongAddress(a, S.to === 'ex');
    if (wrong) throw new Error(wrong);
    if (S.to === 'ex' && !memo && !holdsMemo(a))
      throw new Error('Add your memo, or the exchange can’t tell the money is yours.');
    const d = await live.check(a, memo);
    // A refund may have come in since this page last looked.
    if (d.ref !== S.ref || d.got !== S.got) Object.assign(S, d);
    if (step() === 3) S.sheet = 1;
  },
  async yes() {
    const c = left();
    S.say = 'Approve on your device…';
    draw();
    const r = await live.collect({ addr: S.addr.trim(), memo: memoFor(), cents: c }, say);
    S.sheet = '';
    S.done = [m(c), short(r.addr), r.memo, r.hash];
    S.got += c;
    log('Collected by Maya', m(c), r.hash);
  },
  close: () => (S.sheet = ''),
  reset() {
    S = fresh();
    shown = 0;
    live.forget();
    scrollTo(0, 0);
  },
};
async function pay(c) {
  const { hash } = await live.refund(c, S.ref);
  S.ref += c;
  log('Refunded to the stub', m(c), hash);
}
async function run(act, v) {
  if (act === 'menu') return menu();
  if (S.busy) return;
  S.busy = act;
  S.say = 'Confirm on your device…';
  S.err = '';
  draw();
  try {
    await acts[act](v);
  } catch (e) {
    S.err = e.message;
  }
  S.busy = '';
  draw();
  if (act === 'claim' && S.sheet) document.querySelector('.sheet [data-a=yes]').focus();
  if (act === 'try')
    document.querySelector(all3() ? '[data-a=go]' : `[data-a=try][data-v=${v}]`)?.focus({ preventScroll: true });
}
listen(run);
document.addEventListener('input', e => {
  const { id, value } = e.target;
  if (!['amt', 'addr', 'memo'].includes(id)) return;
  const turned = id === 'addr' && holdsMemo(value) !== holdsMemo(S.addr);
  S[id] = value;
  if (id === 'amt' || turned) draw();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && S.sheet && !S.busy) run('close');
  if (e.key === 'Enter' && e.target.tagName === 'INPUT') run(e.target.id === 'amt' ? 'refund' : 'claim');
});

// ---- the rest of the page ----
const nav = document.querySelector('.top nav'),
  links = [...nav.querySelectorAll('a[href^="#"]')];
function menu(open = !nav.classList.contains('on')) {
  nav.classList.toggle('on', open);
  document.querySelector('[data-a=menu]').setAttribute('aria-expanded', open);
}
nav.addEventListener('click', () => menu(false));
const spy = () => {
  let c = links[0];
  for (const a of links) if ($(a.hash.slice(1)).getBoundingClientRect().top < innerHeight * 0.4) c = a;
  if (scrollY + innerHeight >= document.documentElement.scrollHeight - 4) c = links.at(-1);
  for (const a of links) a === c ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current');
  document.documentElement.classList.toggle('off', c !== links[0]);
};
addEventListener('scroll', spy, { passive: true });
addEventListener('resize', spy);
spy();

const start = d => {
  S = { ...fresh(), ...(d?.log ? d : {}), busy: '', sheet: '', err: '' };
  shown = left();
  was = -1;
  draw();
};
const asked = new URLSearchParams(location.search).get('stub');
if (asked && !live.known(asked)) location.replace('stub?stub=' + encodeURIComponent(asked));
else {
  draw();
  live.resume().then(
    d => d?.log && !step() && !S.busy && start(d),
    e => {
      S.err = e.message;
      draw();
    },
  );
  // A refund can come in from somewhere else while this page is open.
  const peek = async () => {
    if (document.hidden || S.busy || S.sheet || !S.pass || step() === 4) return;
    const z = S,
      before = S.ref + '/' + S.got;
    const d = await live.look().catch(() => null);
    if (!d || S !== z || S.busy || S.sheet || before !== S.ref + '/' + S.got || (d.ref === S.ref && d.got === S.got))
      return;
    Object.assign(S, d, { came: d.ref > S.ref ? 1 : S.came });
    draw();
  };
  setInterval(() => step() % 2 && peek(), 8000);
  addEventListener('focus', peek);
  document.addEventListener('visibilitychange', peek);
}
