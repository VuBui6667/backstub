// The buyer's stub: ask for a refund, see it arrive, choose where it goes. /ask is the same page
// in a small window, opened by another app.
import { addKeyMessage, askMessage, createPasskey, watchMessage } from '../sdk/buyer.mjs';
import { NET } from '../net.mjs';
import { live, place, readStub, sign, use } from '../client.mjs';
import {
  DAYS90,
  KEYS,
  TX,
  bad,
  badLink,
  btn,
  canRing,
  copy,
  date,
  esc,
  fault,
  field,
  full,
  hero,
  icon,
  listen,
  ln,
  logo,
  offline,
  pager,
  paint,
  post,
  random,
  range,
  receipt,
  ring,
  short,
  split,
  store,
  stored,
  units,
  usdc,
  whole,
  holdsMemo,
  wrongAddress,
  noAmount,
} from './ui.mjs';

const root = document.getElementById('a'),
  popup = location.pathname.endsWith('/ask') && window.opener;
const id = new URLSearchParams(location.search).get('stub');
const S = {
  screen: 'load',
  busy: '',
  err: '',
  s: null,
  asked: {},
  page: 0,
  to: 'ex',
  addr: '',
  memo: '',
  reason: '',
  note: '',
  amount: '',
  n: 1,
};

// ---- what this device knows ----
const MINE = 'backstub-mine'; // stub -> { name, token, at, seen }
const known = () => stored(MINE, {})[id] ?? {};
const learn = x => store(MINE, { ...stored(MINE, {}), [id]: { at: Date.now(), ...known(), ...x } });
const keys = () => [...stored(KEYS, []), ...(stored('backstub-stubs', {})[id]?.creds ?? [])];
const here = () => keys().some(k => S.s?.keys.includes(k.key));
const name = () => known().name || keys().find(k => S.s?.keys.includes(k.key))?.name || '';
const waiting = s => s.refunded - s.collected;
const until = s => Number(s.last_refund) * 1000 + DAYS90;

const head = () => ln('<b>Refund stub</b>', `<b>${esc(name())}</b>`);
function paper(stamp = '') {
  const s = S.s,
    left = waiting(s);
  if (left)
    return receipt(
      head() +
        ln('You paid', usdc(s.paid)) +
        ln(
          'Refunded ' +
            date(Number(s.last_refund) * 1000)
              .toLowerCase()
              .replace(/ [a-z]/, x => x.toUpperCase()),
          usdc(s.refunded),
        ),
      S.other ? 'Waiting' : 'Yours to collect',
      usdc(left),
    );
  return receipt(
    head() +
      ln('Seller', short(s.shop)) +
      ln('You paid', usdc(s.paid)) +
      (S.asked.state === 'open' || S.asked.state === 'declined'
        ? ln('You asked for', S.asked.amount ? usdc(S.asked.amount) : '')
        : '') +
      (s.collected ? ln('Collected', usdc(s.collected)) : ''),
    'On this stub',
    '0.00',
    stamp,
  );
}
const bell = (text, kind = '') =>
  known().rung
    ? '<p class="p sm mid" role="status">This device gets a notification.</p>'
    : canRing()
      ? btn(text, 'bell', kind, { i: 'bell', busy: S.busy === 'bell', say: 'One moment…' })
      : '';
const SPARE = () =>
  S.s.keys.length < 3 && here()
    ? '<button type="button" class="ln-b" data-a="go" data-v="spare">Add a spare device</button>'
    : '';
const REASONS = [
  ['returned', 'I sent it back'],
  ['missing', 'It never arrived'],
  ['wrong', 'It’s damaged or wrong'],
  ['other', 'Something else'],
];
const other = () => {
  const more = (keys().find(k => S.s.keys.includes(k.key))?.more ?? []).filter(x => x !== id);
  return more.map(x => btn('You have another stub for this order', '', 's', { href: 'stub?stub=' + x })).join('');
};
const memoFor = () => (S.to === 'ex' && !holdsMemo(S.addr) ? S.memo : '');
const finish = () => (S.to === 'ex' ? 'your exchange' : 'your wallet');

const screens = {
  load: () => '<main class="hero"><header></header></main>',
  offline,
  broken: badLink,
  // ---- the stub itself ----
  home() {
    const s = S.s,
      left = waiting(s),
      end = until(s),
      days = Math.ceil((end - Date.now()) / 864e5);
    if (left && S.other)
      return hero(
        'Saved on another device',
        'Open this link on the device you saved it with, or on your spare. Only they can collect it.',
        btn(S.copied ? 'Copied' : 'Copy the link', 'link', '', { i: 'copy' }) +
          `<p class="p sm mid">Lost them both? Ask the seller. They can take it back ${days > 0 ? 'after ' + full(end) : 'now'}.</p>`,
        paper(),
      );
    if (left)
      return hero(
        days <= 0
          ? 'Collect it now'
          : days <= 7
            ? `${days} ${days === 1 ? 'day' : 'days'} left to collect`
            : 'Your refund is here',
        days <= 0
          ? 'The 90 days are over, so the seller can take this refund back at any moment. It’s still yours until they do.'
          : days <= 7
            ? `From ${full(end)} the seller can take this refund back. Send it to your exchange or wallet now.`
            : `Send it to your exchange or your own wallet. You have until ${full(end)}.`,
        btn(`Collect ${usdc(left)} USDC`, 'go', '', { v: 'where' }) + SPARE() + other(),
        paper(),
      );
    if (S.asked.state === 'open')
      return hero(
        'The seller has your request',
        'They can refund it or tell you why not. Either way, the answer shows up here.',
        bell('Notify me when they answer') +
          (here()
            ? btn('Cancel request', 'cancel', 's', { busy: S.busy === 'cancel', say: 'Confirm on your device…' })
            : '') +
          fault(S.err),
        paper('Asked'),
      );
    if (S.asked.state === 'declined' && s.refunded < s.paid)
      return hero(
        'The seller declined',
        S.asked.answer ? `“${esc(S.asked.answer)}”` : 'They didn’t say why. You can ask them, or ask again.',
        btn('Ask again', 'go', '', { v: 'ask' }) + '<p class="p sm mid">Backstub can’t make a seller refund you.</p>',
        paper('Declined'),
      );
    if (s.refunded === s.paid)
      return hero(
        s.collected ? 'You collected your refund' : 'Nothing left on this stub',
        s.collected
          ? 'This order is fully refunded, and nothing is left on the stub.'
          : 'The seller took the refund back.',
        btn('See my stubs', '', 's', { href: 'stub' }) + other(),
        paper(s.collected ? 'Collected' : ''),
      );
    return hero(
      s.collected ? 'You collected your refund' : 'No refund yet',
      s.collected
        ? `If something’s still wrong, you can ask for the other ${usdc(s.paid - s.refunded)}.`
        : 'If something’s wrong with your order, ask the seller for your money back.',
      btn('Ask for a refund', 'go', '', { v: 'ask' }) + bell('Notify me', 's') + SPARE() + other() + fault(S.err),
      paper(),
    );
  },
  // ---- ask ----
  ask: () =>
    split(
      `<h1 tabindex="-1">Ask for a refund</h1>
<div class="askamt"><div class="gr"><label class="lb" for="amount">Amount in USDC</label><input id="amount" inputmode="decimal" autocomplete="off" value="${esc(S.amount)}"></div><span class="p">of ${usdc(S.s.paid)} paid</span></div>
<div class="stack"><div class="lb" id="why">What happened?</div><div class="chips" role="group" aria-labelledby="why">${REASONS.map(([k, t]) => `<button type="button" data-a="reason" data-v="${k}" aria-pressed="${S.reason === k}">${t}</button>`).join('')}</div></div>
<div class="fld"><label for="note">Tell the seller more (optional)</label><span class="p sm" id="nh">Only shown to the seller.</span><textarea id="note" maxlength="500" aria-describedby="nh">${esc(S.note)}</textarea></div>
<div class="acts">${fault(S.err)}<p class="p sm mid">Your device confirms it’s you. The seller decides.</p>${btn('Send request', 'send', '', { busy: S.busy === 'send', say: 'Confirm on your device…' })}</div>`,
      paper(),
      'step',
      popup ? '' : 'home',
    ),
  sent: () => hero('The seller has your request', 'You can close this window.', '', paper('Asked')),
  // ---- collect ----
  where: () =>
    split(
      `<h1 tabindex="-1">Where should it go?</h1>
<div class="stack two">${[
        ['ex', 'bank', 'My exchange account', 'To its deposit address'],
        ['wa', 'wal', 'My own wallet', 'A wallet with USDC turned on'],
      ]
        .map(
          ([k, i, t, d]) =>
            `<button type="button" class="opt" data-a="to" data-v="${k}" aria-pressed="${S.to === k}"><span class="sq">${icon(i)}</span><span class="gr"><b>${t}</b><span class="p">${d}</span></span>${icon('ck')}</button>`,
        )
        .join('')}</div>
<div class="stack">${field('addr', S.to === 'ex' ? 'Deposit address' : 'Wallet address', S.addr, { ph: S.to === 'ex' ? 'G… or M…' : 'G… or C…', paste: 1, mono: 1, bad: S.err && S.at !== 'memo' })}${S.to === 'ex' && !holdsMemo(S.addr) ? field('memo', 'Memo', S.memo, { ph: '123456', paste: 1, mono: 1, bad: S.err && S.at === 'memo' }) : ''}
${S.err ? fault(S.err) : S.to === 'ex' && holdsMemo(S.addr) ? '<p class="p">This address has your memo inside, so you don’t need another one.</p>' : S.to === 'ex' ? '<p class="p">In your exchange’s app, look under Deposit, USDC, Stellar. You need both, or the money can’t reach you.</p>' : ''}
${NET.live ? '' : `<div><button type="button" class="ln-b" data-a="sample">${S.to === 'ex' ? 'Use our test exchange' : 'Use our test wallet'}</button></div>`}</div>
<div class="acts">${btn('Continue', 'check', '', { busy: S.busy === 'check', say: 'Checking the address…' })}</div>`,
      paper(),
      'step',
      'home',
    ),
  review: () =>
    split(
      `<h1 tabindex="-1">Check it before you approve</h1><div class="big">${usdc(S.now)}<small>USDC</small></div>
<dl class="rv"><div><dt>To</dt><dd class="adr">${whole(S.addr)}</dd></div>${S.to === 'ex' ? `<div><dt>Memo</dt><dd class="mono">${esc(memoFor() || 'Inside the address')}</dd></div>` : ''}<div><dt>Fee</dt><dd>None</dd></div><div><dt>Takes</dt><dd>Usually under a minute</dd></div></dl>
<div class="acts">${S.err ? fault(S.err) : `<p class="p">Compare the address${S.to === 'ex' ? (memoFor() ? ' and memo' : '') + ' with your exchange' : ' with your wallet'}. Once it’s sent, nobody can bring it back.</p>`}${btn('Approve and send', 'approve', '', { busy: S.busy === 'approve', say: 'Approve on your device…' })}</div>`,
      paper(),
      'step',
      'where',
    ),
  sending: () =>
    split(
      `<h1 tabindex="-1">Sending ${usdc(S.now)} USDC</h1><ol class="st" role="status">${[
        'You approved it',
        'Leaving the stub',
        `Arriving at ${finish()}`,
      ]
        .map(
          (t, i) =>
            `<li class="${i < S.n ? 'was' : i === S.n ? 'now' : 'next'}"><i>${i < S.n ? icon('ck') : ''}</i>${t}</li>`,
        )
        .join(
          '',
        )}</ol><div class="acts"><p class="p">${S.slow ? 'This is taking longer than usual. We’re checking what happened to it.' : 'Keep this page open if you can. If it closes, open your stub again and it carries on.'}</p></div>`,
      paper(),
    ),
  failed: () =>
    split(
      S.halfway
        ? `<h1 tabindex="-1">Almost there</h1><p class="p">Your ${usdc(S.now)} USDC left the stub, and it’s waiting to be sent to ${finish()}. Only this device can send it on.</p>${bad('Stellar didn’t confirm the last step', 'Try again, or open your stub later and it carries on.')}<div class="acts">${btn('Try again', 'approve')}</div>`
        : `<h1 tabindex="-1">It didn’t go through</h1><p class="p">Your ${usdc(S.now)} USDC is still on the stub. Nothing was sent.</p>${bad(esc(S.why), 'We checked, and this payment can no longer go through on its own. It’s safe to try again.')}<div class="acts">${btn('Try again', 'approve')}${btn('Change where it goes', 'go', 's', { v: 'where' })}</div>`,
      paper(),
    ),
  done: () =>
    hero(
      'Your money is sent',
      S.done.memo
        ? 'It’s at your deposit address with your memo. Your exchange adds it to your balance.'
        : holdsMemo(S.done.addr)
          ? 'It’s at your deposit address. Your exchange adds it to your balance.'
          : 'It’s in your wallet.',
      btn('See it on Stellar', '', 's', { i: 'out', href: TX + S.done.hash }) + btn('Done', 'reload', 's'),
      receipt(
        head() + ln('To', short(S.done.addr)) + (S.done.memo ? ln('Memo', esc(S.done.memo)) : ''),
        'You collected',
        usdc(S.now),
        'Collected',
      ),
    ),
  // ---- a second device ----
  spare: () =>
    split(
      `<div class="hd"><h1 tabindex="-1">${S.added ? 'Either device can collect now' : 'Add a spare device'}</h1><p class="p">${S.added ? 'Open this stub’s link on your spare, so you can find it there.' : 'Lose this device and the spare can still collect your refund. Without one, the seller can take the money back after 90 days.'}</p></div>
<ul class="dv">${dev('This device', 'Can collect', 1)}${dev('Spare device', S.added ? 'Can collect' : 'Another phone, a laptop or a security key', S.added)}</ul>
<div class="acts">${fault(S.err)}${S.added ? btn(S.copied ? 'Copied' : 'Copy the stub’s link', 'link', '', { i: 'copy' }) + btn('Done', 'go', 's', { v: 'home' }) : '<p class="p sm mid">Your browser asks you to pick the other device. Then you approve it with this one.</p>' + btn('Add a spare device', 'addspare', '', { busy: S.busy === 'addspare', say: S.say })}</div>`,
      paper(),
      'step',
      'home',
    ),
  // ---- every stub on this device ----
  all() {
    const list = S.list,
      page = list.slice(S.page * 6, S.page * 6 + 6);
    if (!list.length)
      return `<main class="list"><header>${logo()}</header><div><div class="hd"><h1>No stubs yet</h1><p class="p">When a seller sends you a refund stub and you save it with this device, it shows up here. Opened a stub on another device? Open its link here once.</p></div></div></main>`;
    return `<main class="list"><header>${logo()}</header><div><div class="hd"><h1 tabindex="-1">My stubs</h1><p class="p">Saved on this device.</p></div>
<ul>${page.map(srow).join('')}</ul>${pager(range(S.page, 6, list.length), S.page, Math.ceil(list.length / 6))}</div></main>`;
  },
};
const dev = (t, d, on) =>
  `<li><span class="sq ${on ? 'on' : ''}">${icon('phone')}</span><span class="gr"><b>${t}</b><span class="p">${d}</span></span>${on ? icon('ck') : ''}</li>`;
function srow(x) {
  const s = x.s,
    left = s && waiting(s),
    text = !x.stub
      ? 'Not open yet'
      : !s
        ? S.off
          ? 'Can’t reach Stellar'
          : 'Reading it…'
        : left
          ? 'Refund to collect'
          : s.collected
            ? 'Collected'
            : x.asked
              ? 'You asked for a refund'
              : 'No refund yet';
  const amount = s ? usdc(left || s.collected || s.paid) : x.paid ? usdc(x.paid) : '';
  return `<li class="${left ? 'hot' : ''}"><a href="${x.stub ? 'stub?stub=' + x.stub : 'save?for=' + x.token}"><span class="gr"><b>${esc(x.name || 'Refund stub')}</b><span class="p">${text}</span></span><span class="r num"><b>${amount}</b>${date(x.at)}</span>${icon('right')}</a></li>`;
}

let was = '';
function draw() {
  paint(root, screens[S.screen]());
  document.title = (root.querySelector('h1')?.textContent ?? 'Your refund stub') + ' · Backstub';
  if (was && was !== S.screen && was !== 'load') {
    scrollTo(0, 0);
    root.querySelector('h1')?.focus({ preventScroll: true });
  }
  was = S.screen;
}

// ---- actions ----
async function request(amount, reason, note) {
  const s = await readStub(id),
    said = { amount: String(amount), reason, note, name: name(), at: Date.now() };
  const sig = await sign(await askMessage({ ...place(id, s), ...said }), s);
  const token = known().token ?? random();
  await post('ask', { id, token, sig, ...said });
  learn({ token, asked: amount > 0n ? 1 : 0 });
  S.asked = amount > 0n ? { state: 'open', ...said } : {};
}
const acts = {
  reload: () => location.assign(location.pathname + location.search),
  go(v) {
    if (v === 'ask') S.amount ||= usdc(S.s.paid - S.s.refunded).replaceAll(',', '');
    S.screen = v;
    if (v === 'home') S.added = 0;
  },
  home: () => acts.go('home'),
  where: () => acts.go('where'),
  page: v => (S.page = Number(v)),
  reason: v => (S.reason = v),
  to(v) {
    if (S.to === v) return;
    [S.addr, S.kept] = [S.kept ?? '', S.addr];
    S.to = v;
  },
  async bell() {
    await ring({ id }, undefined, async endpoint => {
      const s = await readStub(id);
      return sign(await watchMessage({ ...place(id, s), endpoint }), s);
    });
    learn({ rung: 1 });
  },
  async link() {
    await copy(`${location.origin}${location.pathname}?stub=${id}`);
    S.copied = 1;
  },
  async sample() {
    Object.assign(S, await live.sample(S.to));
  },
  async send() {
    const n = units(S.amount),
      left = S.s.paid - S.s.refunded;
    if (!n) throw new Error(noAmount(S.amount));
    if (n > left) throw new Error(`You can ask for up to ${usdc(left)} USDC.`);
    if (!S.reason) throw new Error('Pick what happened.');
    await request(n, S.reason, S.note.trim());
    S.screen = popup ? 'sent' : 'home';
    if (popup) {
      S.reply();
      setTimeout(() => close(), 1200);
    }
  },
  cancel: () => request(0n, '', ''),
  async check() {
    S.addr = S.addr.trim().replace(/\s/g, '');
    S.memo = S.memo.trim();
    S.at = '';
    if (!S.addr) throw new Error('Paste the address first.');
    const wrong = wrongAddress(S.addr, S.to === 'ex');
    if (wrong) throw new Error(wrong.replace('“Exchange account”', '“My exchange account”'));
    if (S.to === 'ex' && !S.memo && !holdsMemo(S.addr)) {
      S.at = 'memo';
      throw new Error('Add your memo, or the exchange can’t tell the money is yours.');
    }
    await live.check(S.addr, memoFor()).catch(e => {
      throw new Error(e.message.replace('“Exchange account”', '“My exchange account”'));
    });
    S.s = await readStub(id);
    S.now = waiting(S.s);
    if (!S.now) throw new Error('There’s nothing left on this stub.');
    S.screen = 'review';
  },
  async approve() {
    const before = S.s,
      say = (_, n) => {
        if (!n) return;
        S.n = n;
        S.screen = 'sending';
        draw();
      };
    const go = () => live.collect({ addr: S.addr, memo: memoFor(), cents: S.now / 100000n }, say);
    S.halfway = S.slow = 0;
    try {
      S.done = await go();
    } catch (e) {
      if (e.other) return void ((S.s = await readStub(id)), (S.screen = 'home'), (S.err = e.message));
      if (S.screen !== 'sending') {
        if (S.screen === 'failed') S.screen = 'review';
        // This device has no passkey for it. Say where to look instead.
        if (!here() && /^(Not approved|That passkey)/.test(e.message)) return void ((S.other = 1), (S.screen = 'home'));
        throw e;
      }
      // The answer may be lost while the payment is still on its way. It expires after 30
      // seconds, so by the end of this it either happened or never will.
      S.slow = 1;
      draw();
      const quiet = e.status !== 422,
        end = Date.now() + (quiet ? 45000 : 0);
      do {
        const s = await readStub(id).catch(() => null);
        if (s && s.collected > before.collected) {
          S.s = s;
          try {
            S.done = await go();
          } catch {
            S.halfway = 1;
          }
          break;
        }
        await new Promise(r => setTimeout(r, 3000));
      } while (Date.now() < end);
      if (!S.done) {
        S.why = e.message;
        S.screen = 'failed';
        return;
      }
    }
    S.screen = 'done';
  },
  async addspare() {
    const tell = t => {
      S.say = t;
      draw();
    };
    tell('Pick your other device…');
    const mine = keys().filter(k => S.s.keys.includes(k.key));
    const extra = (S.extra ??= await createPasskey({ name: (name() || 'Refund stub') + ' (spare)', known: mine }));
    const s = await readStub(id);
    if (!s.keys.includes(extra.key)) {
      tell('Now approve it with this one…');
      const sig = await sign(await addKeyMessage({ ...place(id, s), key: extra.key }), s);
      tell('Adding it on Stellar…');
      await post('addKey', { id, key: extra.key, sig });
    }
    store(KEYS, [...stored(KEYS, []), { ...extra, name: name(), stub: id, at: Date.now() }]);
    S.extra = null;
    S.s = await readStub(id);
    S.added = 1;
  },
};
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
document.addEventListener('input', e => {
  const k = e.target.id;
  if (!(k in S)) return;
  const turned = k === 'addr' && holdsMemo(e.target.value) !== holdsMemo(S.addr);
  S[k] = e.target.value;
  if (S.err || turned) {
    S.err = '';
    draw();
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && ['addr', 'memo'].includes(e.target.id)) run('check');
});

// ---- start ----
async function look() {
  const s = await readStub(id);
  const asked = await post('asked', { id, token: known().token }).catch(() => S.asked);
  const same = JSON.stringify([s, asked], (_, v) => (typeof v === 'bigint' ? String(v) : v));
  if (same === S.same) return;
  S.same = same;
  S.s = s;
  S.asked = asked.state === 'none' || asked.state === 'withdrawn' ? {} : asked;
  learn({ name: name(), asked: S.asked.state === 'open' ? 1 : 0 });
}
async function start() {
  if (!id) {
    const seen = stored(MINE, {}),
      list = Object.entries(seen).map(([stub, x]) => ({ ...x, stub }));
    for (const k of stored(KEYS, [])) if (k.stub ? !seen[k.stub] : k.token) list.push(k);
    S.list = list.sort((a, b) => b.at - a.at);
    S.screen = 'all';
    draw();
    await Promise.all(
      S.list.map(async x => {
        if (!x.stub && x.token) x.stub = (await post('offered', { token: x.token }).catch(() => ({}))).stub;
        if (x.stub) x.s = await readStub(x.stub).catch(() => void (S.off = 1));
      }),
    );
    // Money to collect comes first.
    S.list.sort((a, b) => !!(b.s && waiting(b.s)) - !!(a.s && waiting(a.s)) || b.at - a.at);
    return draw();
  }
  if (!/^[0-9a-f]{64}$/.test(id)) return ((S.screen = 'broken'), draw());
  try {
    await look();
  } catch (e) {
    S.screen = e.gone ? 'broken' : 'offline';
    return draw();
  }
  use(id);
  // A stub that a seller linked to this device may have a second one, if the order was paid twice.
  const k = stored(KEYS, []).find(k => k.token && S.s.keys.includes(k.key));
  if (k)
    post('offered', { token: k.token }).then(
      o => {
        store(
          KEYS,
          stored(KEYS, []).map(x => (x.key === k.key ? { ...x, stub: o.stub, more: o.more } : x)),
        );
        if (o.more && S.screen === 'home') draw();
      },
      () => {},
    );
  live.rescue().catch(() => {});
  if (location.pathname.endsWith('/ask')) acts.go('ask');
  else S.screen = 'home';
  draw();
  const again = () => {
    if (S.screen !== 'home' || S.busy || document.hidden) return;
    const before = S.same;
    look().then(
      () => S.same !== before && S.screen === 'home' && !S.busy && draw(),
      () => {},
    );
  };
  setInterval(again, 8000);
  addEventListener('focus', again);
  document.addEventListener('visibilitychange', again);
}
draw();
if (popup) {
  addEventListener('message', e => {
    if (e.source !== window.opener || e.data?.backstub !== 'go' || S.reply) return;
    S.reply = () => e.source.postMessage({ backstub: 'done' }, e.origin);
    if (e.data.name && !name()) learn({ name: String(e.data.name).slice(0, 60) });
    if (S.screen === 'ask') draw();
  });
  window.opener.postMessage({ backstub: 'ready' }, '*');
}
start();
