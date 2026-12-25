// An app that isn't Backstub, using Backstub. It holds its own account and calls the
// package. A real app keeps `seller` on its server; here it's a throwaway test account.
import { backstub } from '../sdk/index.mjs';
import { notifyBuyer, requestRefund, saveStub, stubLink } from '../sdk/checkout.mjs';
import { USDC, testPayment, testSeller } from '../testing.mjs';
import { contract } from '../contract.json';

const site = new URLSearchParams(location.search).get('site') ?? 'https://backstub.pages.dev';
const TX = 'https://stellar.expert/explorer/testnet/tx/';
const S = {};
const WHY = {
  returned: 'I sent it back',
  missing: 'It never arrived',
  wrong: 'It’s damaged or wrong',
  other: 'Something else',
};
const usdc = n => (Number(n) / 1e7).toFixed(2);
const esc = x => String(x).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const steps = [
  {
    title: 'You pay',
    text: 'It’s test money. Paying takes 15 seconds to a minute.',
    button: 'Buy it with USDC',
    server: `import { backstub } from 'backstub';

const stubs = backstub({
  contract, shop: seller,
});

const paid = await stubs.received({
  payment, // the transaction hash
  asset: USDC,
});`,
    async run() {
      const seller = await testSeller();
      S.payment = await testPayment(seller.publicKey(), '20');
      S.stubs = backstub({ contract, shop: seller, site });
      // Stellar's servers can take a moment to agree that it arrived.
      for (let i = 0; i < 6 && !S.paid; i++) {
        if (i) await new Promise(r => setTimeout(r, 1500));
        S.paid = await S.stubs.received({ payment: S.payment, asset: USDC });
      }
      if (!S.paid) throw new Error('Stellar hasn’t shown the payment yet. Try again in a moment.');
      return `Paid. <a href="${TX + S.payment}">See it on Stellar</a>`;
    },
  },
  {
    title: 'You save a refund stub',
    text: 'Backstub opens in a small window and asks for your fingerprint, face or PIN.',
    button: 'Save a refund stub',
    browser: `import { saveStub } from 'backstub/checkout';

const { key } = await saveStub({
  name: 'Slow Tides', paid,
});`,
    server: `const { stub } = await stubs.open({
  order: payment, paid, key,
});`,
    async run() {
      S.key ??= (await saveStub({ name: 'Slow Tides, order 77', paid: S.paid, site })).key;
      const { stub, hash } = await S.stubs.open({ order: S.payment, paid: S.paid, key: S.key });
      S.stub = stub;
      return `Stub opened. <a href="${TX + hash}">See it on Stellar</a>`;
    },
  },
  {
    title: 'You ask for a refund',
    text: 'The same small window asks how much and why. Your device signs it.',
    button: 'Ask for a refund',
    browser: `import { requestRefund } from 'backstub/checkout';

await requestRefund({ stub });`,
    server: `const { requests } = await stubs.requests();

// or say no, and why
await stubs.decline({ stub, answer });`,
    async run() {
      await requestRefund({ stub: S.stub, name: 'Slow Tides, order 77', site });
      const { requests } = await S.stubs.requests();
      S.asked = requests.find(r => r.stub === S.stub);
      return `You asked for ${usdc(S.asked.amount)} USDC. ${WHY[S.asked.reason]}.${S.asked.note ? ` “${esc(S.asked.note)}”` : ''}`;
    },
  },
  {
    title: 'Side B refunds you',
    text: 'Now you’re the seller. You don’t need the buyer’s address.',
    button: () => `Refund ${S.asked ? usdc(S.asked.amount) : '20.00'} USDC`,
    server: `import { notifyBuyer } from 'backstub/checkout';

await stubs.refund({
  stub, amount: request.amount, refunded: 0n,
});
await notifyBuyer(stub);`,
    async run() {
      const { hash } = await S.stubs.refund({ stub: S.stub, amount: S.asked.amount, refunded: 0n });
      await notifyBuyer(S.stub, site).catch(() => {}); // the refund is there either way
      return `Refunded. <a href="${TX + hash}">See it on Stellar</a>`;
    },
  },
  {
    title: 'You collect it on Backstub',
    text: 'Pick an exchange or a wallet, and approve it on your device.',
    server: `import { stubLink } from 'backstub/checkout';

// put this in the order confirmation
const link = stubLink(stub);`,
    link: () =>
      `<a class="go" id="collect" href="${stubLink(S.stub, site)}" target="_blank" rel="noopener">Collect ${usdc(S.asked.amount)} USDC</a>`,
  },
];
const CHECK =
  '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="m2.500 7.500 3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const paint = code =>
  esc(code).replace(/(\/\/.*)|(&#39;.*?&#39;)|\b(import|from|const|await)\b/g, (x, c, s) =>
    c ? `<span class="c">${x}</span>` : `<span class="${s ? 's' : 'k'}">${x}</span>`,
  );
const $ = id => document.getElementById(id);
let at = 0,
  busy = false,
  fault = '';
function action(s, big = '') {
  const text = typeof s.button === 'function' ? s.button() : s.button;
  return (
    (s.link
      ? s.link()
      : `<button class="go ${big}" ${busy ? 'disabled' : ''}>${busy ? '<i></i>Working on it…' : text}</button>`) +
    (fault ? `<p class="err" role="alert">${esc(fault)}</p>` : '')
  );
}
// The product page, until it's paid.
const product = () =>
  `<h1>Slow Tides</h1><p class="kind">Vinyl LP. Nine songs about the sea.</p>
<p class="price">20.00 USDC</p><p class="about">Pay from an exchange or a wallet.</p>
${action(steps[0], 'big')}<p class="small">${steps[0].text}</p>`;
const row = (s, i) =>
  `<li class="${s.done ? 'done' : i === at ? 'now' : ''}" ${i === at ? 'aria-current="step"' : ''}><span class="n">${s.done ? CHECK : i + 1}</span><h2>${s.title}</h2>${s.done ? `<p class="ok">${s.done}</p>` : i === at ? `<p>${s.text}</p>${action(s)}` : ''}</li>`;
const order = () => `<h1>Your order</h1><p class="kind">Slow Tides, order 77</p><ol>${steps.map(row).join('')}</ol>`;
function draw() {
  const had = document.activeElement?.classList.contains('go');
  const s = steps[at];
  $('a').classList.toggle('on', at > 0);
  $('a').innerHTML = at ? order() : product();
  $('c').innerHTML =
    `<h2>${s.title}</h2>` +
    (s.browser ? `<h3>In the browser, from a click</h3><pre tabindex="0">${paint(s.browser)}</pre>` : '') +
    `<h3>On your server</h3><pre tabindex="0">${paint(s.server)}</pre>`;
  // Drawing again drops the focus, so put it back.
  if (had) document.querySelector('.go')?.focus({ preventScroll: true });
}
async function next() {
  // The window has to open straight from the click, so start before drawing.
  const going = steps[at].run();
  busy = true;
  fault = '';
  draw();
  try {
    steps[at].done = await going;
    at++;
  } catch (e) {
    fault = e.message;
  }
  busy = false;
  draw();
}
document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b?.id === 'flip') {
    const open = $('c').hidden;
    $('c').hidden = !open;
    b.setAttribute('aria-expanded', open);
    b.textContent = open ? 'See the record' : 'See the code';
  } else if (b && !busy) next();
});
draw();
