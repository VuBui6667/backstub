// Where a buyer saves a stub for someone else's order. Another app opens this in a small window,
// or a seller sends a link to it, before the buyer pays or after. Only the public key leaves it.
import { createPasskey } from '../sdk/buyer.mjs';
import { NET } from '../net.mjs';
import {
  KEYS,
  TX,
  badLink,
  btn,
  canRing,
  copy,
  date,
  esc,
  hero,
  icon,
  inApp,
  fault,
  listen,
  ln,
  note,
  offline,
  openOutside,
  paint,
  paymentsSince,
  post,
  receipt,
  ring,
  short,
  split,
  store,
  stored,
  time,
  usdc,
  whole,
} from './ui.mjs';

const token = new URLSearchParams(location.search).get('for');
const root = document.getElementById('a');
const S = { screen: 'load', busy: '', err: '', o: null, got: 0n, extra: {} };
const kept = () => stored(KEYS, []);
const mine = () => kept().find(k => k.token === token);
const keep = k => store(KEYS, [...kept().filter(x => x.key !== k.key), k]);

/** Makes the passkey, or finds the one this device already made for the same order. */
async function passkey(name, paid) {
  const old = token && mine();
  if (old) return old;
  const made = { ...(await createPasskey({ name })), name, token, paid, by: S.o.by, at: Date.now() };
  keep(made);
  return made;
}
const rows = (...more) => ln('<b>Refund stub</b>', `<b>${esc(S.o.name)}</b>`) + more.join('');
const bill = (...more) => ln('<b>Payment</b>', `<b>${esc(S.o.name)}</b>`) + ln('Seller', short(S.o.by)) + more.join('');
const paper = () => {
  const o = S.o;
  if (o.asks) return receipt(bill(), 'To pay', usdc(o.asks));
  const from = o.app ? ln('App', esc(o.app)) : ln('Seller', short(o.by)) + (o.at ? ln('Paid', date(o.at)) : '');
  return o.paid ? receipt(rows(from), 'You paid', usdc(o.paid)) : receipt(rows(from), 'Refunds', '0.00');
};
const FINGER = '<p class="p sm mid">Asks for your fingerprint, face or PIN. Use your own device, not the seller’s.</p>';
const bell = text =>
  S.rung
    ? `<p class="p mid" role="status">This device gets a notification.</p>`
    : canRing()
      ? btn(text, 'bell', '', { i: 'bell', busy: S.busy === 'bell', say: 'One moment…' })
      : '';
const screens = {
  load: () => `<main class="hero"><header></header></main>`,
  offline,
  broken: badLink,
  app: () => openOutside(S.copied),
  lost: () =>
    note(
      'lock',
      'Nothing to save here',
      'This page opens from a checkout, or from a link that a seller sends you.',
      btn('See my stubs', '', '', { href: 'stub' }),
    ),
  save: () =>
    S.failed
      ? hero(
          'Not saved yet',
          esc(S.failed),
          btn('Try again', 'save', '', { busy: S.busy === 'save', say: 'Confirm on your device…' }) +
            '<p class="p sm mid">No fingerprint or face? Your device’s PIN works too.</p>',
          paper(),
        )
      : hero(
          S.o.asks ? 'Save a refund stub, then pay' : 'Save your refund stub',
          S.o.asks
            ? 'If this order is ever refunded, the money comes to the stub, and only your devices can collect it.'
            : 'Money sent back to an exchange can get lost. If this order is refunded, it comes here, and only your devices can collect it.',
          btn('Save with this device', 'save', '', { busy: S.busy === 'save', say: 'Confirm on your device…' }) +
            FINGER,
          paper(),
        ),
  // the app's window closes by itself
  closing: () =>
    hero(
      'Your stub is saved',
      'You can close this window.',
      '',
      receipt(rows(ln('App', esc(S.o.app))), 'Stub', 'Saved'),
    ),
  saved: () =>
    hero(
      'Your stub is saved',
      'The seller opens it next. After that, any refund comes here.',
      bell('Notify me') + btn(S.copied ? 'Copied' : 'Copy the link', 'link', 's', { i: 'copy' }) + fault(S.err),
      receipt(
        rows(S.o.paid ? ln('You paid', usdc(S.o.paid)) : ln('Seller', short(S.o.by))),
        'Stub',
        'Not open',
        'Saved',
      ),
    ),
  taken: () =>
    hero(
      'Saved on another device',
      'Open this link on the device you saved it with. If that wasn’t you, tell the seller before you pay or ask for a refund.',
      btn(S.copied ? 'Copied' : 'Copy the link', 'link', '', { i: 'copy' }),
      paper(),
    ),
  send: () => {
    const left = BigInt(S.o.asks) - S.got;
    return split(
      `<div class="hd"><h1 tabindex="-1">Now pay from your exchange</h1><p class="p">Withdraw USDC on the <b>Stellar</b> network, with these details.</p></div>
<div class="cp">${line('Amount that arrives', `${usdc(left)} USDC`, usdc(left).replaceAll(',', ''))}${line('Address', `<span class="adr">${whole(S.o.by)}</span>`, S.o.by)}${line('Memo', `<span class="mono">${S.o.memo}</span>`, S.o.memo, 'Don’t leave it out. It marks your order.')}</div>
<div class="acts"><div class="wait" role="status">${icon('clock')}<span>${S.busy === 'test' ? 'Paying on Stellar. This takes a few seconds.' : 'Waiting for your payment. You can close this page.'}</span></div>
${NET.live ? '' : btn('Pay with test money', 'test', 's', { busy: S.busy === 'test', off: S.busy, say: 'Paying…' })}<button type="button" class="ln-b" data-a="wallet" ${S.busy ? 'disabled' : ''}>${S.busy === 'wallet' ? 'Approve it in your wallet…' : 'Pay from a Stellar wallet'}</button>${NET.live ? '<p class="p sm mid">This is real money. The contract behind the stub isn’t audited yet.</p>' : ''}${fault(S.err)}</div>`,
      receipt(bill(S.got ? ln('Arrived', usdc(S.got)) : ''), S.got ? 'Still to pay' : 'To pay', usdc(left)),
    );
  },
  short: () =>
    hero(
      `${usdc(BigInt(S.o.asks) - S.got)} USDC is missing`,
      'Your exchange may have taken its fee from the amount. Send the rest with the same address and memo.',
      btn('Show the payment details', 'details') + '<p class="p sm mid">Or ask the seller to accept what arrived.</p>',
      receipt(
        bill(ln('Arrived', usdc(S.got)), ln('To pay', usdc(S.o.asks))),
        'Still to pay',
        usdc(BigInt(S.o.asks) - S.got),
      ),
    ),
  paid: () => {
    const old = Date.now() - S.last.at > 36e5,
      proof = btn('See your payment on Stellar', '', 's', { i: 'out', href: TX + S.last.hash });
    return hero(
      old ? 'Your stub isn’t open yet' : 'Paid. The seller opens your stub next',
      old
        ? 'Until the seller opens it, they can’t refund you here. Your payment is on Stellar either way.'
        : 'They approve it once in their wallet. After that, any refund comes here.',
      (old
        ? S.o.nudged > Date.now() - 864e5
          ? `<p class="p mid" role="status">You reminded the seller. ${time(S.o.nudged)}.</p>`
          : btn('Remind the seller', 'nudge', '', { i: 'bell', busy: S.busy === 'nudge' })
        : bell('Notify me when it’s ready')) +
        proof +
        fault(S.err),
      receipt(bill(ln('You paid', usdc(S.got)), ln('Paid at', time(S.last.at))), 'Stub', 'Not open', old ? '' : 'Paid'),
    );
  },
};
const line = (label, shown, text, more = '') =>
  `<div><span class="gr"><span class="p sm">${label}</span><span class="v num">${shown}</span>${more ? `<span class="p sm">${more}</span>` : ''}</span><button type="button" class="ib" data-a="copy" data-v="${esc(text)}" aria-label="Copy the ${label.toLowerCase()}">${icon(S.copied === text ? 'ck' : 'copy')}</button></div>`;
let was = '';
function draw() {
  paint(root, screens[S.screen]());
  document.title = (root.querySelector('h1')?.textContent ?? 'Your refund stub') + ' · Backstub';
  if (was && was !== S.screen && was !== 'load') root.querySelector('h1')?.focus({ preventScroll: true });
  was = S.screen;
}
const show = screen => {
  S.screen = screen;
  draw();
};

// ---- what a link is for, right now ----
async function look() {
  let o;
  try {
    o = await post('offered', { token });
  } catch (e) {
    if (S.o) return; // keep what's there, and try again later
    return show(e.offline ? 'offline' : 'broken');
  }
  S.o = o;
  const me = mine();
  if (o.stub && (!o.key || me?.key === o.key)) {
    if (me) keep({ ...me, stub: o.stub, more: o.more });
    return location.replace('stub?stub=' + o.stub);
  }
  if (o.stub) return location.replace('stub?stub=' + o.stub);
  if (o.key && o.key !== me?.key) return show('taken');
  // The answer got lost after the passkey was made: hand the key over now.
  if (!o.key && me) await post('accept', { token, key: me.key }).catch(() => {});
  if (!o.key && !me) return show(inApp() ? 'app' : 'save');
  if (!o.asks) return show('saved');
  try {
    const came = (await paymentsSince(o.by, o.at)).filter(p => p.memo === o.memo);
    // Payments don't go away. If they're too far back to see now, this page still knows.
    if (S.got && !came.length) return show(S.screen);
    S.got = came.reduce((n, p) => n + p.amount, 0n);
    S.last = came[0];
  } catch {
    if (S.screen !== 'load') return;
  }
  show(S.got >= BigInt(o.asks) ? 'paid' : S.got && !S.details ? 'short' : 'send');
}

const acts = {
  reload: () => location.reload(),
  async save() {
    try {
      const { name, app, asks, paid } = S.o,
        k = await passkey(name, asks ?? paid);
      S.failed = '';
      if (app) {
        S.reply(k.key);
        S.screen = 'closing';
        return void setTimeout(() => close(), 900);
      }
      await post('accept', { token, key: k.key });
      await look();
    } catch (e) {
      if (e.status === 409) return look();
      S.failed = /^Not approved/.test(e.message)
        ? 'Your device didn’t confirm it was you. Try again when you’re ready.' +
          (token ? ' The link keeps working.' : '')
        : e.message;
    }
  },
  async bell() {
    await ring({ token });
    S.rung = 1;
  },
  async link() {
    await copy(location.href);
    S.copied = 1;
  },
  async copy(text) {
    await copy(text);
    S.copied = text;
  },
  details() {
    S.details = 1;
    S.screen = 'send';
  },
  async nudge() {
    S.o.nudged = (await post('nudge', { token })).nudged;
  },
  test: () => pay('payTest'),
  wallet: () => pay('payWallet'),
};
async function pay(how) {
  const m = await import(new URL(document.querySelector('[data-pay]').dataset.pay, location.href).href);
  await m[how]({ to: S.o.by, units: BigInt(S.o.asks) - S.got, memo: S.o.memo });
  await new Promise(r => setTimeout(r, 1500));
  await look();
}
async function run(act, v) {
  if (S.busy) return;
  S.busy = act;
  S.err = '';
  draw();
  try {
    await acts[act](v);
  } catch (e) {
    S.err = e.message;
  }
  S.busy = '';
  draw();
}
listen(run);

draw();
if (token) {
  look();
  // The payment arrives, or the seller opens the stub, while this page is open.
  let n = 0;
  setInterval(() => {
    if (!['saved', 'send', 'short', 'paid'].includes(S.screen) || S.busy || (document.hidden && ++n % 4)) return;
    look();
  }, 5000);
} else if (window.opener) {
  addEventListener('message', e => {
    if (e.source !== window.opener || e.data?.backstub !== 'go' || S.o) return;
    S.o = {
      name: String(e.data.name).slice(0, 60),
      app: new URL(e.origin).host,
      paid: /^[1-9]\d{0,17}$/.test(e.data.paid) ? e.data.paid : undefined,
    };
    S.reply = key => e.source.postMessage({ backstub: 'done', key }, e.origin);
    show(self.PublicKeyCredential ? 'save' : 'app');
  });
  // The app's address isn't known yet, and this says nothing worth hiding.
  window.opener.postMessage({ backstub: 'ready' }, '*');
} else show('lost');
