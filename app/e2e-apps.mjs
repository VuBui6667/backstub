// Backstub used by others, in a real browser with virtual passkeys.
//   node e2e-apps.mjs app      an app on another website, with the package
//   node e2e-apps.mjs desk     the Refund Desk with a test account
//   node e2e-apps.mjs link     a payment link: too little arrives, or it comes without its memo
//   node e2e-apps.mjs wallet   the Refund Desk with a wallet extension (a stand-in that speaks the same messages)
//   node e2e-apps.mjs live     the pages for real money, on the test network: build with LIVE_REHEARSAL=1
// BACKSTUB_URL tests a server that is already running, and EXAMPLE_URL an example app that is.
import http from 'node:http';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'module';
const { chromium } = createRequire(import.meta.url)('playwright');
const mode = process.argv[2] ?? 'app',
  shots = process.env.SHOTS;
const server = process.env.BACKSTUB_URL ? null : (await import('./server.mjs')).server;
if (server) await new Promise(r => server.listen(0, r));
// A new server asks Stellar's test network for money first, which can take minutes on a slow day.
for (let i = 0; server && i < 4; i++)
  if (
    await (await import('./server.mjs')).shop.prepared().then(
      () => 1,
      () => 0,
    )
  )
    break;
const base = process.env.BACKSTUB_URL ?? `http://localhost:${server.address().port}/`,
  live = mode === 'live',
  url = base + (live ? 'live/' : '');
const b = await chromium.launch(),
  bad = [],
  t0 = Date.now(),
  say = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', mode, ...a);
/** Every picture is taken twice, as a computer and as a phone. */
async function shot(p, n) {
  if (!shots) return;
  const was = p.viewportSize();
  for (const [kind, size] of [
    ['', was],
    ['-m', { width: 390, height: 844 }],
  ]) {
    await p.setViewportSize(size);
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${shots}/${mode}-${n}${kind}.png` });
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) say('TOO WIDE', n + kind);
  }
  await p.setViewportSize(was);
}
const h1 = (p, t) => p.locator('h1', { hasText: t }).waitFor({ timeout: 120000 });
const person = () =>
  b.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
async function device(p) {
  p.on('pageerror', e => bad.push(e.message));
  p.on('console', m => /Content Security Policy/.test(m.text()) && bad.push(m.text()));
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return {
    keys: async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials,
    add: credential => cdp.send('WebAuthn.addCredential', { authenticatorId, credential }),
  };
}
/** The buyer collects from the stub's own page. */
async function collect(p, amount) {
  await h1(p, 'Your refund is here');
  await p.locator('.tot b', { hasText: amount }).waitFor({ timeout: 9000 });
  await shot(p, 'waiting');
  await p.locator('[data-a=go][data-v=where]').click();
  // An exchange address needs its memo.
  if (live) {
    if (await p.locator('[data-a=sample]').count()) throw new Error('offers a test exchange for real money');
    await p.fill('#addr', (await (await fetch(base + 'api/config', { method: 'POST' })).json()).exchange);
  } else await p.locator('[data-a=sample]').click();
  await p.waitForFunction(() => document.getElementById('addr').value.length === 56);
  await p.fill('#memo', '');
  await p.locator('[data-a=check]').click();
  await p.locator('.err', { hasText: 'Add your memo' }).waitFor();
  await shot(p, 'where-error');
  await p.fill('#memo', '555001');
  await p.locator('[data-a=check]').click();
  await h1(p, 'Check it before');
  await shot(p, 'review');
  await p.locator('[data-a=approve]').click();
  await h1(p, 'Sending');
  await shot(p, 'sending');
  await h1(p, 'Your money is sent');
  await shot(p, 'collected');
  say('collected', amount);
}
async function ask(p, amount, note) {
  await h1(p, 'Ask for a refund');
  await p.fill('#amount', '999');
  await p.locator('[data-a=reason]').first().click();
  await p.locator('[data-a=send]').click();
  await p.locator('.err', { hasText: 'up to' }).waitFor();
  await p.fill('#amount', amount);
  await p.fill('#note', note);
  await shot(p, 'askform');
  await p.locator('[data-a=send]').click();
  await h1(p, 'The seller has your request');
}

try {
  if (mode === 'app') {
    let home = process.env.EXAMPLE_URL;
    if (!home) {
      const site = http.createServer((q, r) => {
        const js = q.url.startsWith('/app.js');
        r.writeHead(200, { 'content-type': js ? 'text/javascript' : 'text/html' });
        r.end(fs.readFileSync(new URL('dist/example/' + (js ? 'app.js' : 'index.html'), import.meta.url)));
      });
      await new Promise(r => site.listen(0, '127.0.0.1', r));
      site.unref();
      home = `http://127.0.0.1:${site.address().port}/`;
    }
    const ctx = await person(),
      p = await ctx.newPage();
    p.on('pageerror', e => bad.push(e.message));
    p.on('console', m => /Content Security Policy/.test(m.text()) && bad.push(m.text()));
    await p.goto(`${home}?site=${encodeURIComponent(url)}`);
    const step = n => p.locator('li').nth(n);
    await p.locator('.go').click();
    await step(0).locator('.ok').waitFor({ timeout: 150000 });
    say('paid');
    // A buyer who closes the window can try again.
    let [w] = await Promise.all([p.waitForEvent('popup'), p.locator('.go').click()]);
    await h1(w, 'Save your refund stub');
    await w.close();
    await p.locator('.err', { hasText: 'closed before' }).waitFor({ timeout: 9000 });
    [w] = await Promise.all([p.waitForEvent('popup'), p.locator('.go').click()]);
    const phone = await device(w);
    await h1(w, 'Save your refund stub');
    const from = await w.locator('.rc').innerText();
    if (!from.includes(new URL(home).host)) throw new Error('the window doesn’t say which app asks: ' + from);
    await shot(w, 'save');
    const closed = w.waitForEvent('close');
    await w.locator('[data-a=save]').click();
    await h1(w, 'Your stub is saved');
    const keys = await phone.keys();
    await closed;
    await step(1).locator('.ok').waitFor({ timeout: 150000 });
    say('stub saved in Backstub’s window and opened by the app');
    [w] = await Promise.all([p.waitForEvent('popup'), p.locator('.go').click()]);
    const again = await device(w);
    for (const k of keys) await again.add(k);
    const gone = w.waitForEvent('close');
    await ask(w, '15', 'It arrived with a dent.');
    await gone;
    await step(2).locator('.ok', { hasText: '15.00 USDC' }).waitFor({ timeout: 150000 });
    say('asked for a refund in Backstub’s window, and the app read it');
    await p.locator('.go').click();
    await step(3).locator('.ok').waitFor({ timeout: 150000 });
    say('refunded');
    await shot(p, 'example');
    const buyer = await ctx.newPage(),
      same = await device(buyer);
    for (const k of keys) await same.add(k);
    await buyer.goto(await p.locator('#collect').getAttribute('href'));
    await collect(buyer, '15.00');
  } else {
    const p = await (await person()).newPage();
    p.on('pageerror', e => bad.push(e.message));
    p.on('console', m => /Content Security Policy/.test(m.text()) && bad.push(m.text()));
    let approved = 0,
      signed = 0;
    if (mode === 'wallet' || live) {
      const { testSeller } = await import('./testing.mjs'),
        { Networks, TransactionBuilder } = await import('@stellar/stellar-sdk');
      const key = await testSeller();
      await p.exposeFunction('walletSays', m => {
        if (m.type === 'SUBMIT_TRANSACTION') {
          approved++;
          const tx = TransactionBuilder.fromXDR(m.transactionXdr, Networks.TESTNET);
          tx.sign(key);
          return { signedTransaction: tx.toXDR(), signerAddress: key.publicKey() };
        }
        if (m.type === 'SUBMIT_BLOB') {
          signed++;
          const hash = createHash('sha256')
            .update('Stellar Signed Message:\n' + m.blob)
            .digest();
          return { signedBlob: Buffer.from(key.sign(hash)).toString('base64'), signerAddress: key.publicKey() };
        }
        return {
          publicKey: key.publicKey(),
          isConnected: true,
          isAllowed: true,
          network: 'TESTNET',
          networkPassphrase: Networks.TESTNET,
          networkDetails: { network: 'TESTNET', networkPassphrase: Networks.TESTNET },
        };
      });
      await p.addInitScript(() => {
        window.freighter = true;
        addEventListener('message', async e => {
          if (e.data?.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') return;
          const said = await window.walletSays(e.data);
          postMessage({ source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE', messagedId: e.data.messageId, ...said }, '*');
        });
      });
      p.key = key.publicKey();
    }
    await p.goto(url + (live ? 'desk' : 'desk?test'));
    await shot(p, 'start');
    if (mode === 'desk') {
      // The desk opens with real money. The test account is one click away from there.
      const three = await (await person()).newPage();
      await three.goto(url + 'desk');
      if (!three.url().endsWith('/live/desk')) throw new Error('opens ' + three.url());
      await shot(three, 'real');
      await three.locator('a', { hasText: 'Try it with test money' }).click();
      await h1(three, 'Add your first order');
      say('real money first, a test account in one click');
      await three.close();
    }
    const tap = (a, v) =>
      p
        .locator(`[data-a="${a}"]${v ? `[data-v="${v}"]` : ''}`)
        .first()
        .click({ timeout: 90000 });
    const row = t => p.locator('.or', { hasText: t }).waitFor({ timeout: 120000 });
    const det = t => p.locator('.det', { hasText: t }).waitFor({ timeout: 150000 });
    const link = async () => {
      await p.locator('.dlg', { hasText: 'Send this to your buyer' }).waitFor({ timeout: 90000 });
      await shot(p, 'share');
      await p.locator('.dlg [data-a=copy]').click();
      await p.locator('.dlg', { hasText: 'Copied' }).waitFor();
      await p.locator('.dlg [data-a=close]').last().click();
      return p.evaluate(() => navigator.clipboard.readText());
    };
    await tap(mode === 'wallet' || live ? 'wallet' : 'test');
    await h1(p, 'Add your first order');
    await shot(p, 'first');
    const { testPayment, horizon } = await import('./testing.mjs');
    let relay;
    if (live) {
      // Someone has to put XLM on the relay first. Until then the pages say so.
      const about = async name => (await fetch(url + 'api/' + name, { method: 'POST', body: '{}' })).json();
      relay = (await about('config')).relay;
      const { friendbot } = await import('./friendbot.mjs');
      if (!(await horizon.loadAccount(relay).catch(() => null))) {
        if (!/switched on/.test((await about('ready')).error)) throw new Error('works without a relay');
        await friendbot(relay);
      }
      if (!/Not found/.test((await about('pay')).error)) throw new Error('the demo works with real money');
      await tap('dlg', 'new');
      await p.fill('#amount', '20.01');
      await p.fill('#name', 'Order 8');
      await tap('create');
      await p.locator('.err', { hasText: 'up to 20 USDC' }).waitFor({ timeout: 20000 });
      await shot(p, 'cap');
      await tap('close');
    }
    const other = await person(),
      buyer = await other.newPage();
    await device(buyer);
    if (mode === 'desk') {
      await tap('dlg', 'new');
      await tap('dlg', 'paid');
      // A payment to somebody else gets nowhere.
      await tap('dlg', 'hash');
      await p.fill('#hash', 'ab'.repeat(32));
      await tap('byhash');
      await p.locator('.err', { hasText: 'didn’t pay USDC to your account' }).waitFor({ timeout: 20000 });
      await tap('close');
      await tap('dlg', 'new');
      await tap('dlg', 'paid');
      await tap('testpay');
      await p.locator('.dlg [data-a=pick][aria-pressed=true]').waitFor({ timeout: 120000 });
      await p.fill('#name', 'Order 7');
      await shot(p, 'addpaid');
      await tap('add');
      const to = await link();
      say('order added, link copied');
      await buyer.goto(to);
      await h1(buyer, 'Save your refund stub');
      await shot(buyer, 'link');
      await buyer.locator('[data-a=save]').click();
      await h1(buyer, 'Your stub is saved');
      await shot(buyer, 'saved');
      // The link works once. Whoever finds it later gets nothing.
      const thief = await (await person()).newPage();
      await thief.goto(to);
      await h1(thief, 'Saved on another device');
      await tap('order');
      await tap('open');
      await det('ready if you need to refund');
      await h1(buyer, 'No refund yet');
      await shot(buyer, 'empty');
      say('stub opened, and the buyer sees it');
      await buyer.locator('[data-a=go][data-v=ask]').click();
      await ask(buyer, '12.5', 'The box was empty.');
      await shot(buyer, 'asked');
      await det('The box was empty.');
      await shot(p, 'asked-order');
      await tap('view', 'requests');
      await det('The box was empty.');
      await shot(p, 'requestlist');
      await tap('request');
      await shot(p, 'requests');
      await tap('ask-no');
      await p.fill('#answer', 'Please send a photo first.');
      await shot(p, 'decline');
      await tap('decline');
      await h1(buyer, 'The seller declined');
      await shot(buyer, 'declined');
      await buyer.locator('[data-a=go][data-v=ask]').click();
      await ask(buyer, '12.50', 'Photo sent by email.');
      await det('Photo sent by email.');
      await tap('refund');
      await p.fill('#amount', '25');
      await p.locator('.dlg .err', { hasText: 'more than the buyer paid' }).waitFor({ timeout: 30000 });
      // Typed over the selected amount, after the page has drawn itself again under it.
      await p.locator('#amount').press('ControlOrMeta+a');
      await p.evaluate(() => (document.getElementById('amount').dataset.old = 1));
      await p.waitForFunction(() => !document.getElementById('amount').dataset.old, null, { timeout: 30000 });
      await p.keyboard.type('12.50');
      const typed = await p.locator('#amount').inputValue();
      if (typed !== '12.50') throw new Error('typed over the amount and got ' + typed);
      await shot(p, 'refund');
      await tap('pay');
      await p.locator('.toast', { hasText: 'on the buyer’s stub' }).waitFor({ timeout: 150000 });
      say('refunded');
      await collect(buyer, '12.50');
      await tap('view', 'orders');
      await det('the buyer has collected it');
      await shot(p, 'refunded');
      await p.reload();
      await row('12.50 refunded and collected');
      await tap('refund');
      if ((await p.locator('#amount').inputValue()) !== '7.50') throw new Error('wrong amount left');
      // The same account in a clean browser gets its orders back.
      const secret = await p.evaluate(() => localStorage.getItem('backstub-desk-test'));
      const two = await (await person()).newPage();
      await two.goto(url + 'desk?test');
      await two.evaluate(s => {
        localStorage.setItem('backstub-desk-test', s);
        sessionStorage.setItem('backstub-desk', 'test');
      }, secret);
      await two.reload();
      await two.locator('.or', { hasText: 'Order 7' }).waitFor({ timeout: 90000 });
      say('another browser shows the same orders');
    } else {
      await tap('dlg', 'new');
      await p.fill('#amount', '20');
      await p.fill('#name', 'Order 8');
      await shot(p, 'neworder');
      await tap('create');
      const to = await link();
      const seller =
        p.key ??
        (await p.evaluate(() =>
          Object.keys(localStorage)
            .find(k => k.startsWith('backstub-desk-G'))
            .slice(14),
        ));
      await buyer.goto(to);
      await h1(buyer, 'Save a refund stub, then pay');
      await shot(buyer, 'pay');
      await buyer.locator('[data-a=save]').click();
      await h1(buyer, 'Now pay from your exchange');
      await shot(buyer, 'send');
      const memo = await buyer.locator('[data-a=copy]').last().getAttribute('data-v');
      if (mode === 'link') {
        // An exchange took its fee from the amount.
        await testPayment(seller, '15', memo);
        await h1(buyer, '5.00 USDC is missing');
        await shot(buyer, 'short');
        await det('15.00');
        await shot(p, 'short-order');
        say('both see what’s missing');
        await buyer.locator('[data-a=details]').click();
      }
      if (live) {
        if (await buyer.locator('[data-a=test]').count()) throw new Error('offers test money for real money');
        await testPayment(seller, '20', memo);
      } else await buyer.locator('[data-a=test]').click();
      await h1(buyer, 'Paid. The seller opens');
      // The desk may still show the short amount here. The stub has to cover all of it anyway.
      if (mode === 'link') await tap('open');
      await shot(buyer, 'paid');
      if (mode !== 'link') {
        await det('Open the stub');
        await shot(p, 'openpaid');
        await tap('order');
        await tap('open');
      }
      await det(/20\.00\s*USDC\s*paid, and ready if you need to refund/);
      await h1(buyer, 'No refund yet');
      say('paid through the link, and the stub is open');
      if (live) {
        await tap('refund');
        await p.fill('#amount', '12.5');
        await tap('pay');
        await p.locator('.toast', { hasText: 'on the buyer’s stub' }).waitFor({ timeout: 150000 });
        await collect(buyer, '12.50');
        await det('the buyer has collected it');
        await shot(p, 'refunded');
        // The one-time account closes, and the XLM it held comes back.
        for (let n = 0; (await horizon.loadAccount(relay)).num_sponsoring; n++) {
          if (n === 30) throw new Error('the relay still holds XLM for a one-time account');
          await new Promise(r => setTimeout(r, 1000));
        }
        // Nothing of this shows up between the things for test money.
        await buyer.goto(base + 'stub');
        await buyer.locator('h1').waitFor();
        if (/Order 8/.test(await buyer.locator('body').innerText())) throw new Error('mixes the networks');
      } else if (mode === 'wallet') {
        // The buyer pays again by mistake.
        await testPayment(seller, '20', memo);
        await det('Refund the extra 20.00');
        await shot(p, 'twice');
        await tap('extra');
        await det('You refunded the extra 20.00');
        say('the second payment went back to the buyer');
        if (approved !== 3) throw new Error('the wallet was asked ' + approved + ' times');
        await buyer.reload();
        await buyer.locator('a', { hasText: 'another stub for this order' }).click({ timeout: 90000 });
        await collect(buyer, '20.00');
        await tap('view', 'requests');
        await h1(p, 'See who’s asking');
        await shot(p, 'locked');
        await tap('pass');
        await h1(p, 'No one is asking');
        await shot(p, 'norequests');
        await p.reload();
        await tap('view', 'requests');
        await h1(p, 'No one is asking');
        if (signed !== 1) throw new Error('the wallet confirmed ' + signed + ' times');
        await tap('dlg', 'account');
        await shot(p, 'account');
      } else {
        // This time the memo got left out.
        await tap('dlg', 'new');
        await p.fill('#amount', '7');
        await p.fill('#name', 'Order 9');
        await tap('create');
        await buyer.goto(await link());
        await buyer.locator('[data-a=save]').click();
        await h1(buyer, 'Now pay from your exchange');
        await testPayment(seller, '7');
        await det('without this order’s memo');
        await shot(p, 'nomemo');
        await tap('claim');
        await tap('open');
        await det('ready if you need to refund');
        say('a payment without its memo found its order');
        await buyer.goto(url + 'stub');
        await buyer.locator('li', { hasText: 'Order 9' }).waitFor();
        await buyer.locator('li', { hasText: 'Order 8' }).waitFor();
        await buyer.locator('li', { hasText: 'No refund yet' }).first().waitFor({ timeout: 20000 });
        await shot(buyer, 'mystubs');
      }
    }
  }
  if (bad.length) throw new Error(bad.join('\n'));
  say('OK');
} catch (e) {
  console.error(e.message, bad);
  for (const c of b.contexts())
    for (const [i, p] of c.pages().entries()) {
      console.error(
        'PAGE',
        p.url(),
        (
          await p
            .locator('body')
            .innerText()
            .catch(() => '')
        ).slice(0, 700),
      );
      await shot(p, 'failed-' + i).catch(() => {});
    }
  process.exitCode = 1;
}
await b.close();
server?.close();
server?.closeAllConnections();
process.exit();
