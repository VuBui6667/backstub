// What Backstub's pages have in common: small pieces of HTML, and how to talk to the site.
import logoSvg from './logo.svg.html';

const PATHS = {
  bank: 'M4 9.500 12 5l8 4.500M5 19.500h14M7 10v6.500M12 10v6.500M17 10v6.500',
  wal: 'M4 8.500A2.500 2.500 0 0 1 6.500 6H18v3M4 8.500V17a2.500 2.500 0 0 0 2.500 2.500H20V9H5M16 14.200h.5',
  search: 'M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13ZM15.500 15.500 20 20',
  phone:
    'M8 3.500h8a1.500 1.500 0 0 1 1.500 1.500v14a1.500 1.500 0 0 1-1.500 1.500H8A1.500 1.500 0 0 1 6.500 19V5A1.500 1.500 0 0 1 8 3.500ZM11 17.500h2',
  right: 'm9.500 5.500 6.500 6.500-6.500 6.500',
  back: 'm14.500 5.500-6.500 6.500 6.500 6.500',
  ck: 'm5.500 12.500 4.500 4.500 9-10',
  x: 'M6 6l12 12M18 6 6 18',
  plus: 'M12 5v14M5 12h14',
  bell: 'M6.500 16.500V11a5.500 5.500 0 0 1 11 0v5.500l1.500 2H5l1.500-2ZM10.500 21h3',
  copy: 'M9 9h10v10H9zM15 9V5H5v10h4',
  down: 'm7 10 5 5 5-5',
  out: 'M8 16 16.500 7.500M9.500 7.500h7v7',
  ret: 'M5 10h9.500a4.500 4.500 0 0 1 0 9H10M9 6l-4 4 4 4',
  alert: 'M12 8v5M12 16.200v.1M12 20.500a8.500 8.500 0 1 0 0-17 8.500 8.500 0 0 0 0 17Z',
  clock: 'M12 7.500V12l3 2M12 20.500a8.500 8.500 0 1 0 0-17 8.500 8.500 0 0 0 0 17Z',
  user: 'M12 12a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM5 19.500c.8-3.600 3.500-5.500 7-5.500s6.200 1.900 7 5.500',
  shop: 'M4.500 9.500 6 5h12l1.500 4.500M4.500 9.500h15M6 9.500V19h12V9.500M10 19v-5h4v5',
  mask: 'M4 8.500c3-1.500 5-1 8 .5 3-1.500 5-2 8-.5 0 4-1.500 7-4 7-2 0-2.500-1.500-4-1.500s-2 1.500-4 1.500c-2.500 0-4-3-4-7Z',
  lock: 'M6.500 10.500h11a1.500 1.500 0 0 1 1.500 1.500v6.500a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 5 18.500V12a1.500 1.500 0 0 1 1.500-1.500ZM8.500 10.500V8a3.500 3.500 0 0 1 7 0v2.500',
};
export const icon = (k, x = '') =>
  `<svg class="i" aria-hidden="true" viewBox="0 0 24 24" ${x}><path d="${PATHS[k]}"/></svg>`;
export const esc = x => String(x).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const logo = (href = './') =>
  href
    ? `<a class="logo" href="${href}" aria-label="Backstub">${logoSvg}</a>`
    : `<span class="logo" role="img" aria-label="Backstub">${logoSvg}</span>`;

/** A button that calls an action, or a link. `kind` is s, w, k, d or on, then m or t for a smaller one. */
export const btn = (text, act, kind = '', { i, href, busy, off, v, say } = {}) => {
  const inside = (i && !busy ? icon(i) : '') + `<span>${busy ? (say ?? text) : text}</span>`;
  return href
    ? `<a class="b ${kind}" href="${esc(href)}" ${/^https:/.test(href) ? 'target="_blank" rel="noopener"' : ''} ${act ? `data-a="${act}"` : ''}>${inside}</a>`
    : `<button type="button" class="b ${kind} ${busy ? 'go' : ''}" data-a="${act}" ${v === undefined ? '' : `data-v="${esc(v)}"`} ${busy || off ? 'disabled' : ''}>${inside}</button>`;
};
export const ibtn = (i, label, act, kind = '', href) =>
  href
    ? `<a class="ib ${kind}" href="${esc(href)}" aria-label="${label}">${icon(i)}</a>`
    : `<button type="button" class="ib ${kind}" data-a="${act}" aria-label="${label}">${icon(i)}</button>`;
export const ln = (a, b = '') => `<div class="ln"><span>${a}</span><span>${b}</span></div>`;
export const receipt = (rows, label, amount, stamp = '', id = '') =>
  `<div class="rc"><div>${rows}${stamp ? `<span class="stamp">${stamp}</span>` : ''}<hr><div class="tot"><span>${label}</span><b ${id ? `id="${id}"` : ''} class="${amount.length > 9 ? 'long' : ''}">${amount}</b></div></div></div>`;
export const field = (id, label, value, { ph = '', paste, mono, mode, bad, max = 120 } = {}) =>
  `<div class="fld"><label for="${id}">${label}</label><div class="in ${paste ? 'pa' : ''}"><input id="${id}" class="${mono ? 'mono' : ''}" value="${esc(value)}" placeholder="${esc(ph)}" maxlength="${max}" autocomplete="off" autocapitalize="off" spellcheck="false" ${mode ? `inputmode="${mode}"` : ''} ${bad ? 'aria-invalid="true"' : ''}>${paste ? `<button type="button" data-a="paste" data-v="${id}">Paste</button>` : ''}</div></div>`;
export const fault = m => (m ? `<p class="err" role="alert">${icon('alert')}<span>${esc(m)}</span></p>` : '');
export const bad = (h, p) => `<div class="bad" role="alert">${icon('alert')}<span><b>${h}</b>${p}</span></div>`;
export const pager = (text, page, pages, before = 'Previous page', after = 'Next page') =>
  `<nav class="pg" aria-label="Pages"><span>${text}</span><button type="button" data-a="page" data-v="${page - 1}" aria-label="${before}" ${page ? '' : 'disabled'}>${icon('back')}</button><button type="button" data-a="page" data-v="${page + 1}" aria-label="${after}" ${page + 1 < pages ? '' : 'disabled'}>${icon('right')}</button></nav>`;
export const range = (page, size, n, what) =>
  n ? `${page * size + 1}–${Math.min(n, page * size + size)} of ${n}${what ? ' ' + what : ''}` : `None ${what}`;

// ---- numbers, dates, addresses ----
/** 1 USDC is 10000000n. Two decimals, or as many as it takes. */
export const usdc = n => {
  const t = String(BigInt(n)).padStart(8, '0'),
    whole = BigInt(t.slice(0, -7)).toLocaleString('en-US'),
    part = t.slice(-7).replace(/0+$/, '').padEnd(2, '0');
  return `${whole}.${part}`;
};
/** What someone typed, as units. Null if it isn't an amount. */
export const units = (text, digits = 7) => {
  const t = String(text)
    .trim()
    .replace(/,(?=\d{3}(\D|$))/g, '')
    .replace(',', '.');
  if (!new RegExp(`^\\d{1,10}(\\.\\d{1,${digits}})?$`).test(t)) return null;
  const [a, b = ''] = t.split('.');
  return BigInt(a + b.padEnd(7, '0')) || null;
};
/** What to say when units() finds nothing. */
export const noAmount = text =>
  /^\s*[\d,]{11,}(\.\d*)?\s*$/.test(text) ? 'That amount is too large.' : 'Enter an amount above 0.';
export const short = a => a.slice(0, 4) + '…' + a.slice(-4);
/** Every character, in groups of four, so two addresses can be compared. */
export const whole = a => {
  const g = a.match(/.{1,4}/g);
  return [0, 4, 8, 12, 16]
    .filter(i => i < g.length)
    .map(i => g.slice(i, i + 4).join(' '))
    .join('<br>');
};
/** An exchange's deposit address with the memo already inside (SEP-23). */
export const holdsMemo = a => a.trim()[0] === 'M';
/** What's wrong with a destination, before Stellar is asked. */
export function wrongAddress(a, exchange) {
  if (!/^([GC][A-Z2-7]{55}|M[A-Z2-7]{68})$/.test(a))
    return 'Check the address. It starts with G or C and has 56 characters, or starts with M and has 69.';
  if (exchange && a[0] === 'C')
    return 'Exchange deposit addresses start with G or M. For a smart wallet, pick “My own wallet”.';
  if (!exchange && a[0] === 'M') return 'An address that starts with M is an exchange’s. Pick “Exchange account”.';
}
const day = (d, o) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...o });
const nth = d => Math.floor((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5 + 0.5);
export const date = d => (nth(d) === 0 ? 'Today' : nth(d) === -1 ? 'Yesterday' : day(d));
export const full = d => day(d, { month: 'long' });
export const time = d =>
  `${date(d)}, ${new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
export const DAYS90 = 90 * 864e5;
export const TX = 'https://stellar.expert/explorer/testnet/tx/';

// ---- this browser, and the site ----
export const stored = (k, or) => {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? or;
  } catch {
    return or;
  }
};
export const store = (k, v) => localStorage.setItem(k, JSON.stringify(v));
/** The passkeys made on this device: { id, key, name, token, stub, at }. */
export const KEYS = 'backstub-keys';
export async function post(name, body = {}) {
  const r = await fetch('api/' + name, { method: 'POST', body: JSON.stringify(body) }).catch(() => {
    throw Object.assign(new Error('Can’t reach Backstub. Check your connection.'), { offline: true });
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error ?? 'Something went wrong. Try again.'), { status: r.status });
  return j;
}
export const random = () =>
  [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
export async function copy(text) {
  await navigator.clipboard.writeText(text).catch(() => {
    throw new Error('Couldn’t copy. Here’s the link: ' + text);
  });
}
/** On an iPhone this only exists once the page is on the home screen. */
export const canRing = () =>
  !!(self.PushManager && navigator.serviceWorker && self.Notification && Notification.permission !== 'denied');
/**
 * Asks for notifications, then tells the site where to send them. `about` says about what. If strangers
 * took all the places, `prove` gets the endpoint and gives back the buyer's approval.
 */
export async function ring(about, off, prove) {
  if (!off && (await Notification.requestPermission()) !== 'granted')
    throw new Error('Notifications are off for this site. You can turn them on in your browser’s settings.');
  await navigator.serviceWorker.register('sw.js');
  const { pushManager } = await navigator.serviceWorker.ready,
    { push } = await post('config');
  const s = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: push }).catch(() => {
    throw new Error('This browser couldn’t turn on notifications. The page still shows the news when you open it.');
  });
  const { endpoint, keys } = s.toJSON();
  const mine = { ...about, off, endpoint, ...keys };
  await post('watch', mine).catch(async e => {
    if (e.status !== 423 || !prove) throw e;
    await post('watch', { ...mine, sig: await prove(endpoint) });
  });
}
/** USDC payments to an account, newest first, with the memo each came with. */
export async function payments(to, { cursor = '', limit = 100 } = {}) {
  const r = await fetch(
    `https://horizon-testnet.stellar.org/accounts/${to}/payments?order=desc&limit=${limit}&join=transactions&cursor=${cursor}`,
  ).catch(() => {
    throw Object.assign(new Error('Can’t reach Stellar. Check your connection.'), { offline: true });
  });
  if (r.status === 404) return { list: [], next: null };
  if (!r.ok) throw new Error('Stellar didn’t answer. Try again.');
  const { records } = (await r.json())._embedded;
  const list = records
    .filter(p => p.transaction_successful && p.to === to && p.from !== to)
    .filter(p => p.asset_code === 'USDC' && p.asset_issuer === USDC_ISSUER)
    .map(p => ({
      hash: p.transaction_hash,
      from: p.from,
      amount: BigInt(p.amount.replace('.', '')),
      at: Date.parse(p.created_at),
      memo: p.transaction?.memo ?? '',
    }));
  const last = records.at(-1);
  return { list, next: records.length === limit ? last.paging_token : null, back: Date.parse(last?.created_at) };
}
/** The latest payments, and further back on a busy account until `since`. A thousand at most. */
export async function paymentsSince(to, since = Date.now()) {
  const all = [];
  for (let n = 0, cursor = ''; n < 5; n++) {
    const { list, next, back } = await payments(to, { cursor, limit: 200 });
    all.push(...list);
    // An hour's margin, because `since` comes from someone's own clock.
    if (!next || back < since - 36e5) break;
    cursor = next;
  }
  return all;
}
const USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

/** Sends clicks to `acts`, by the button's data-a. Keeps what was typed and where the focus was. */
export function listen(run) {
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-a]');
    if (!b || b.disabled || (b.tagName === 'A' && b.dataset.a === '')) return;
    if (b.tagName === 'A') e.preventDefault();
    if (b.dataset.a === 'paste')
      return navigator.clipboard
        .readText()
        .then(t => {
          const f = document.getElementById(b.dataset.v);
          f.value = t.trim();
          f.dispatchEvent(new Event('input', { bubbles: true }));
        })
        .catch(() => document.getElementById(b.dataset.v).focus());
    run(b.dataset.a, b.dataset.v);
  });
}
/** Puts HTML in place without losing what someone is typing. */
export function paint(el, html) {
  const at = document.activeElement,
    id = at?.id,
    act = at?.dataset?.a,
    sel = at?.selectionStart,
    end = at?.selectionEnd;
  el.innerHTML = html;
  const same = id
    ? document.getElementById(id)
    : act && el.querySelector(`[data-a="${act}"]${at.dataset.v ? `[data-v="${CSS.escape(at.dataset.v)}"]` : ''}`);
  if (!same || !el.contains(same)) return;
  same.focus({ preventScroll: true });
  if (id && sel != null) try { same.setSelectionRange(sel, end); } catch {} // prettier-ignore
}

// ---- the buyer's pages: a stub on blue, and one thing to do next to it ----
export const hero = (h, p, acts, rc) =>
  split(
    `<div class="hd"><h1 tabindex="-1">${h}</h1><p class="p">${p}</p></div><div class="acts">${acts}</div>`,
    rc,
    'hero',
  );
export const split = (left, rc, kind = 'step', back) =>
  `<main class="${kind}"><header>${logo()}<a href="stub">My stubs</a></header><div class="paper">${rc}</div><section>${back ? `<div class="bk">${ibtn('back', 'Back', back)}</div>` : ''}<div class="in2">${left}</div></section></main>`;
export const note = (i, h, p, acts = '') =>
  `<main class="note"><header>${logo()}</header><div class="mid2"><span class="sq2">${icon(i)}</span><h1 tabindex="-1">${h}</h1><p class="p">${p}</p></div><div class="acts">${acts}</div></main>`;
export const offline = () =>
  note(
    'alert',
    'Can’t reach your stub',
    'Check your connection. Your refund is on Stellar, not on this device, so nothing is lost.',
    btn('Try again', 'reload'),
  );
export const badLink = () =>
  note(
    'alert',
    'This link doesn’t work',
    'Part of it may be missing. Ask the seller to send it again. Stubs you’ve already saved are safe.',
    btn('See my stubs', '', '', { href: 'stub' }),
  );
/** Browsers inside other apps can't make passkeys, or lose them. */
export const inApp = () =>
  /FBAN|FBAV|Instagram|MicroMessenger|Telegram|Zalo|\bLine\/|TikTok|; wv\)/i.test(navigator.userAgent) ||
  !self.PublicKeyCredential;
export const openOutside = copied =>
  note(
    'out',
    'Open this in your browser',
    'You’re inside another app, and it can’t save a refund stub. Copy the link and open it in Safari or Chrome.',
    btn(copied ? 'Copied' : 'Copy the link', 'link', '', { i: 'copy' }),
  );
