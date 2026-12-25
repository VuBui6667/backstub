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
    title: 'The customer pays',
    text: 'A kettle, 20 USDC. This makes two test accounts, so it takes about 15 seconds.',
    button: 'Pay 20 USDC',
    code: `import { backstub } from 'backstub';

const stubs = backstub({ contract, shop: seller });

const paid = await stubs.received({
  payment, // the transaction hash
  asset: USDC,
});`,
    async run() {
      const seller = await testSeller();
      S.payment = await testPayment(seller.publicKey(), '20');
      S.stubs = backstub({ contract, shop: seller, site });
      S.paid = await S.stubs.received({ payment: S.payment, asset: USDC });
      return `Paid. <a href="${TX + S.payment}">See it on Stellar</a>`;
    },
  },
  {
    title: 'They save a refund stub',
    text: 'Backstub opens in a small window and asks for their fingerprint, face or PIN.',
    button: 'Save a refund stub',
    code: `import { saveStub } from 'backstub/checkout';

// in the browser, from a click
const { key } = await saveStub({ name: 'Kettle', paid });

// on your server
const { stub } = await stubs.open({
  order: payment, paid, key,
});`,
    async run() {
      S.key ??= (await saveStub({ name: 'Kettle, order 77', paid: S.paid, site })).key;
      const { stub, hash } = await S.stubs.open({ order: S.payment, paid: S.paid, key: S.key });
      S.stub = stub;
      return `Stub opened. <a href="${TX + hash}">See it on Stellar</a>`;
    },
  },
  {
    title: 'They ask for a refund',
    text: 'The same small window asks how much and why, and their device signs it. Your server reads the request.',
    button: 'Ask for a refund',
    code: `import { requestRefund } from 'backstub/checkout';

// in the browser, from a click
await requestRefund({ stub });

// on your server
const { requests } = await stubs.requests();

// or say no, and why
await stubs.decline({ stub, answer });`,
    async run() {
      await requestRefund({ stub: S.stub, name: 'Kettle, order 77', site });
      const { requests } = await S.stubs.requests();
      S.asked = requests.find(r => r.stub === S.stub);
      return `They ask for ${usdc(S.asked.amount)} USDC: “${WHY[S.asked.reason]}”.${S.asked.note ? ` They wrote: “${esc(S.asked.note)}”` : ''}`;
    },
  },
  {
    title: 'You refund them',
    text: 'You need no address. If the customer asked for notifications, they get one now.',
    button: () => `Refund ${S.asked ? usdc(S.asked.amount) : '20.00'} USDC`,
    code: `import { notifyBuyer } from 'backstub/checkout';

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
    title: 'They collect it on Backstub',
    text: 'The customer picks an exchange or a wallet and approves it on their device. You have nothing to do.',
    code: `import { stubLink } from 'backstub/checkout';

// put this in the order confirmation
const link = stubLink(stub);`,
    link: () =>
      `<a class="b" id="collect" href="${stubLink(S.stub, site)}" target="_blank" rel="noopener">Open the customer’s stub</a>`,
  },
];
let at = 0,
  busy = false,
  fault = '';
function draw() {
  document.getElementById('a').innerHTML = steps
    .map((s, i) => {
      let end = '';
      if (s.done) end = `<p class="ok">${s.done}</p>`;
      else if (i === at && s.link) end = s.link();
      else if (s.button)
        end = `<button ${i !== at || busy ? 'disabled' : ''}>${i === at && busy ? 'Working on it…' : typeof s.button === 'function' ? s.button() : s.button}</button>`;
      if (i === at && fault) end += `<p class="err" role="alert">${esc(fault)}</p>`;
      return `<li><div class="${i > at ? 'off' : ''}"><h2>${s.title}</h2><p>${s.text}</p>${end}</div><pre><code>${esc(s.code)}</code></pre></li>`;
    })
    .join('');
}
document.addEventListener('click', async e => {
  if (e.target.tagName !== 'BUTTON' || busy) return;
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
});
draw();
