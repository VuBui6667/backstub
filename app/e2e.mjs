// Clicks through the live demo in a real browser with virtual passkeys.
//   node e2e.mjs exchange   nothing goes wrong
//   node e2e.mjs muxed      an exchange address with the memo inside, in the demo and on the stub's own page
//   node e2e.mjs retry      the answer gets lost half way, and a retry finishes it
//   node e2e.mjs rescue     same, but the buyer gives up; the next visit finishes it
//   node e2e.mjs dust      a stranger sends money to the one-time account to jam it
//   node e2e.mjs apart     the shop refunds from its own computer; two stubs in two tabs
//   node e2e.mjs late      more refunds come in while the buyer is collecting
//   node e2e.mjs notify    a device asks to hear about refunds
//   node e2e.mjs race      two devices collect the same refund
//   node e2e.mjs spare      phone-sized; the first device is lost for good
import { createRequire } from 'module';
import { friendbot } from './friendbot.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const mode = process.argv[2] ?? 'exchange',
  shots = process.env.SHOTS,
  phone = mode === 'spare';
// Set BACKSTUB_URL to test a server that is already running.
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
const url = process.env.BACKSTUB_URL ?? `http://localhost:${server.address().port}/`;
const b = await chromium.launch(mode === 'notify' ? { channel: 'chromium' } : {});
const bad = [],
  t0 = Date.now(),
  say = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', mode, ...a);

async function person() {
  const ctx = await b.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    permissions: ['clipboard-read', 'clipboard-write', ...(mode === 'notify' ? ['notifications'] : [])],
  });
  const p = await ctx.newPage(),
    cdp = await ctx.newCDPSession(p);
  p.on('pageerror', e => bad.push(e.message));
  p.on('console', m => /Content Security Policy/.test(m.text()) && bad.push(m.text()));
  await cdp.send('WebAuthn.enable');
  const device = transport =>
    cdp
      .send('WebAuthn.addVirtualAuthenticator', {
        options: {
          protocol: 'ctap2',
          transport,
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      })
      .then(d => d.authenticatorId);
  return {
    p,
    cdp,
    device,
    ctx,
    shot: n => shots && p.waitForTimeout(500).then(() => p.screenshot({ path: `${shots}/${mode}-${n}.png` })),
    h1: t => p.locator('h1', { hasText: t }).waitFor({ timeout: 120000 }),
    tap: s => p.locator(s).click({ timeout: 90000 }),
    /** On the stub's own page, where a device without the demo's story lands. */
    async collectThere(to) {
      await this.h1('Your refund is here');
      await this.tap('[data-a=go][data-v=where]');
      await this.fill(to);
      await this.tap('[data-a=check]');
      await this.h1('Check it before');
    },
    async fill(to) {
      if (to) await this.tap(`[data-a=to][data-v=${to}]`);
      await this.tap('[data-a=fill], [data-a=sample]');
      await p.waitForFunction(() => document.getElementById('addr').value.length == 56);
    },
    async collect(to) {
      await this.fill(to);
      await this.tap('[data-a=claim]');
      await p.locator('.sheet').waitFor({ timeout: 30000 });
      await this.shot('approve');
      await this.tap('[data-a=yes]');
    },
  };
}

async function stranger() {
  const S = await import('@stellar/stellar-sdk'),
    key = S.Keypair.random(),
    hz = new S.Horizon.Server('https://horizon-testnet.stellar.org');
  const USDC = new S.Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
  await friendbot(key.publicKey());
  const send = async (...ops) => {
    const b = new S.TransactionBuilder(await hz.loadAccount(key.publicKey()), {
      fee: '10000',
      networkPassphrase: S.Networks.TESTNET,
    }).setTimeout(60);
    ops.forEach(o => b.addOperation(o));
    const t = b.build();
    t.sign(key);
    return hz.submitTransaction(t);
  };
  await send(
    S.Operation.changeTrust({ asset: USDC }),
    S.Operation.pathPaymentStrictSend({
      sendAsset: S.Asset.native(),
      sendAmount: '10',
      destination: key.publicKey(),
      destAsset: USDC,
      destMin: '0.0000001',
      path: [],
    }),
  );
  return { dust: to => send(S.Operation.payment({ destination: to, asset: USDC, amount: '0.0000001' })) };
}

let me = await person();
try {
  const { p, tap, h1, shot, cdp } = me;
  const first = await me.device('internal');
  await p.goto(url);
  await tap('[data-a=buy]');
  await h1('You paid from a shared wallet');
  say('paid from the exchange');
  await shot('paid');
  await p.reload();
  await h1('You paid from a shared wallet');
  await tap('[data-a=add]');
  await h1('Maya sent');
  say('stub opened');
  if (phone) await tap('[data-a=q][data-v="60.00"]');
  if (mode === 'apart') {
    const one = p.url(),
      id = new URL(one).searchParams.get('stub');
    const api = (n, body) =>
      fetch(url + 'api/' + n, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json());
    // Another tab gets a stub of its own, and the first tab keeps to its own.
    const tab = await me.ctx.newPage(),
      c2 = await me.ctx.newCDPSession(tab);
    await c2.send('WebAuthn.enable');
    await c2.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    await tab.goto(url);
    await tab.locator('h1', { hasText: 'Maya sent' }).waitFor({ timeout: 30000 });
    await tab.locator('#cta [data-a=reset]').click();
    await tab.locator('[data-a=buy]').click();
    await tab.locator('[data-a=add]').click();
    await tab.locator('h1', { hasText: 'Maya sent' }).waitFor({ timeout: 120000 });
    const two = tab.url();
    if (one === two) throw new Error('same stub twice');
    say('second tab, second stub');
    await tap('[data-a=q][data-v="60.00"]');
    await tap('[data-a=refund]');
    await h1('steal');
    await tab.waitForTimeout(9000);
    if (!(await tab.locator('h1').innerText()).includes('Maya sent'))
      throw new Error('the refund went to the other tab’s stub');
    say('first tab refunded its own stub');
    // The shop refunds from somewhere else. The buyer's page notices.
    const { hash } = await api('refund', { id: new URL(two).searchParams.get('stub'), amount: '1200000000', had: '0' });
    if (!hash) throw new Error('no refund');
    await tab.locator('h1', { hasText: 'A refund is waiting' }).waitFor({ timeout: 30000 });
    say('the open page noticed the refund');
    await tab.reload();
    await tab.locator('h1', { hasText: 'A refund is waiting' }).waitFor({ timeout: 30000 });
    await api('refund', { id, amount: '600000000', had: '600000000' });
    await p.reload();
    await h1('A refund is waiting');
    if ((await p.locator('#am').innerText()) !== '120.00')
      await p.waitForFunction(() => document.getElementById('am').textContent === '120.00', null, { timeout: 5000 });
    say('so did the other one after a reload');
    await shot('waiting');
    // An exchange address without a memo is stopped before anyone approves anything.
    const { exchange } = await api('config');
    await tap('[data-a=to][data-v=wa]');
    await p.fill('#addr', exchange);
    await tap('[data-a=claim]');
    await p.locator('.err', { hasText: 'needs a memo' }).waitFor({ timeout: 20000 });
    say('exchange address without a memo refused');
    await tap('[data-a=to][data-v=ex]');
    await me.collect();
    await h1('You have your money back');
    say('OK');
    await b.close();
    server?.close();
    server?.closeAllConnections();
    process.exit(bad.length ? 1 : 0);
  }
  if (mode === 'notify') {
    await tap('a[href^="stub?"]');
    await h1('No refund yet');
    // A test browser has no push service, so its answer is made up here. api.test.mjs uses a real one.
    await p.evaluate(() => {
      const b = n => btoa(String.fromCharCode(...new Uint8Array(n))).replaceAll('=', '');
      PushManager.prototype.subscribe = async () => ({
        toJSON: () => ({
          endpoint: 'https://fcm.googleapis.com/fcm/send/nobody',
          keys: { p256dh: b(65), auth: b(16) },
        }),
      });
    });
    await tap('[data-a=bell]');
    await p.locator('.acts', { hasText: 'gets a notification' }).waitFor({ timeout: 30000 });
    await me.shot('bell');
    const id = new URL(p.url()).searchParams.get('stub');
    const seen = await me.ctx.serviceWorkers()[0].evaluate(
      async data => {
        let shown;
        const e = Object.assign(new PushEvent('push', { data: JSON.stringify(data) }), { waitUntil: x => (shown = x) });
        self.dispatchEvent(e);
        await shown;
        const [x] = await self.registration.getNotifications();
        return [x?.title, x?.body, x?.data].join(' | ');
      },
      { id, amount: '60.00' },
    );
    say(seen);
    if (!seen.includes('60.00 USDC') || !seen.includes(id)) throw new Error('the notification is missing or wrong');
    await p.reload();
    await p.locator('.acts', { hasText: 'gets a notification' }).waitFor({ timeout: 30000 });
    say('OK');
    await b.close();
    server?.close();
    server?.closeAllConnections();
    process.exit(bad.length ? 1 : 0);
  }
  if (mode === 'race') {
    // Two devices with the same passkey try to collect one refund. Only one can.
    await tap('[data-a=refund]');
    await h1('steal');
    const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId: first });
    for (const [mine, theirs] of [
      ['wa', 'ex'],
      ['ex', 'wa'],
    ]) {
      if (mine === 'ex') {
        await p.goto(url);
        await tap('#cta [data-a=reset]');
        await tap('[data-a=buy]');
        await tap('[data-a=add]');
        await h1('Maya sent');
        await tap('[data-a=refund]');
        await h1('steal');
      }
      const creds =
        mine === 'ex'
          ? (await cdp.send('WebAuthn.getCredentials', { authenticatorId: first })).credentials.filter(
              x => !credentials.some(y => y.credentialId === x.credentialId),
            )
          : credentials;
      const other = await person(),
        key = await other.device('internal');
      for (const credential of creds)
        await other.cdp.send('WebAuthn.addCredential', { authenticatorId: key, credential });
      await tap('[data-a=go]');
      await me.fill(mine);
      await tap('[data-a=claim]');
      await p.locator('.sheet').waitFor({ timeout: 30000 });
      await other.p.goto(p.url());
      await other.collectThere(theirs);
      await other.tap('[data-a=approve]');
      await other.h1('Your money is sent');
      await tap('[data-a=yes]');
      await p.locator('.sheet .err').waitFor({ timeout: 120000 });
      const no = await p.locator('.sheet .err').innerText();
      say(mine, 'was slower:', no);
      if (!no.startsWith('Another device collected this refund first'))
        throw new Error('the slower device must say where the money went');
      await other.ctx.close();
      await tap('[data-a=close]');
      await h1('You have your money back');
      say('and its page catches up');
      if (await p.locator('.rv', { hasText: 'To' }).count()) throw new Error('shows an address the money didn’t go to');
    }
    say('OK');
    await b.close();
    server?.close();
    server?.closeAllConnections();
    process.exit(bad.length ? 1 : 0);
  }
  if (mode === 'late') {
    const id = new URL(p.url()).searchParams.get('stub');
    const more = (amount, had) =>
      fetch(url + 'api/refund', { method: 'POST', body: JSON.stringify({ id, amount, had }) })
        .then(r => r.json())
        .then(r => {
          if (!r.hash) throw new Error('no refund');
        });
    await p.fill('#amt', '30');
    await tap('[data-a=refund]');
    await h1('steal');
    await tap('[data-a=go]');
    await tap('[data-a=to][data-v=wa]');
    await tap('[data-a=fill]');
    await p.waitForFunction(() => document.getElementById('addr').value.length == 56);
    let sent;
    p.on('request', r => {
      if (r.url().endsWith('/api/collect')) sent = r.postDataJSON().amount;
    });
    await more('300000000', '300000000');
    await tap('[data-a=claim]');
    await p.locator('.sheet').waitFor({ timeout: 30000 });
    const asks = await p.locator('.sheet .big').innerText();
    if (!asks.includes('60.00')) throw new Error('the page asks to approve an old amount: ' + asks);
    // One more comes in while the buyer reads. They approve what they see, and the rest waits.
    await more('600000000', '600000000');
    await tap('[data-a=yes]');
    await h1('You have your money back');
    if (sent !== '600000000') throw new Error('signed another amount: ' + sent);
    say('signed exactly what the page showed');
    await p.reload();
    await h1('A refund is waiting');
    await p.waitForFunction(() => document.getElementById('am').textContent === '60.00', null, { timeout: 9000 });
    say('the rest is still there', 'OK');
    await b.close();
    server?.close();
    server?.closeAllConnections();
    process.exit(bad.length ? 1 : 0);
  }
  if (mode === 'muxed') await p.fill('#amt', '60');
  await tap('[data-a=refund]');
  await h1('steal');
  say('refunded');
  if (phone) {
    await tap('[data-a=rest]');
    await p.waitForFunction(() => document.getElementById('am').textContent === '120.00', null, { timeout: 120000 });
    say('second half refunded');
  }
  for (const k of ['nv', 'em', 'hi']) await tap(`[data-a=try][data-v=${k}]`);
  await h1('couldn’t');
  say('three attacks blocked');
  await shot('blocked');
  await p.reload();
  await h1('couldn’t');
  say('survives a reload');
  await tap('[data-a=go]');

  if (phone) {
    const link = new URL('stub' + new URL(p.url()).search, url).href;
    await p.goto(link);
    await h1('Your refund is here');
    const key = await me.device('usb');
    await tap('[data-a=go][data-v=spare]');
    await tap('[data-a=addspare]');
    // The virtual key touches itself and answers for the first device, so the approval
    // fails once. Hands off the key, and the second try carries on.
    await p.locator('.err').waitFor({ timeout: 30000 });
    await cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId: key, enabled: false });
    await tap('[data-a=addspare]');
    await h1('Either device can collect');
    say('spare device added');
    await tap('[data-a=link]');
    await p.locator('[data-a=link]', { hasText: 'Copied' }).waitFor();
    await shot('spare');
    if ((await p.evaluate(() => navigator.clipboard.readText())) !== link) throw new Error('copied the wrong link');
    const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId: key });

    // A stranger with the link gets nowhere.
    const thief = await person();
    await thief.device('internal');
    await thief.p.goto(link);
    await thief.collectThere('wa');
    await thief.tap('[data-a=approve]');
    await thief.h1('Saved on another device');
    await thief.shot('stranger');
    say('a stranger with the link gets nothing');
    await me.ctx.close();
    say('first device gone, browser data too');

    // Only the spare and the link are left.
    me = await person();
    const spare = await me.device('internal');
    for (const credential of credentials)
      await me.cdp.send('WebAuthn.addCredential', { authenticatorId: spare, credential });
    await me.p.goto(link);
    await me.collectThere('wa');
    await me.shot('review');
    await me.tap('[data-a=approve]');
    await me.h1('Your money is sent');
    await me.shot('sent');
    say('collected with the spare:', await me.p.locator('.acts a').getAttribute('href'));
    await me.p.reload();
    await me.h1('You collected your refund');
    if (bad.length) throw new Error('page errors: ' + bad);
    say('OK');
    await b.close();
    server?.close();
    server?.closeAllConnections();
    process.exit();
  } else if (mode === 'muxed') {
    const S = await import('@stellar/stellar-sdk'),
      api = (n, body = {}) =>
        fetch(url + 'api/' + n, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json()),
      // Its own number, so payments from an earlier run aren't counted.
      memoId = String(Date.now()),
      { exchange } = await api('config'),
      id = new URL(p.url()).searchParams.get('stub'),
      to = S.encodeMuxedAccountToAddress(S.encodeMuxedAccount(exchange, memoId));
    const shown = async () => {
      const text = (await p.locator('.adr').innerText()).replace(/\s/g, '');
      if (text !== to) throw new Error('the whole address isn’t shown: ' + text);
    };
    await tap('[data-a=to][data-v=wa]');
    await p.fill('#addr', to);
    await tap('[data-a=claim]');
    await p.locator('.err', { hasText: 'Pick “Exchange account”' }).waitFor({ timeout: 20000 });
    await tap('[data-a=to][data-v=ex]');
    await p.fill('#addr', to);
    await p.locator('#memo').waitFor({ state: 'detached' });
    await shot('typed');
    await tap('[data-a=claim]');
    await p.locator('.sheet').waitFor({ timeout: 30000 });
    await shown();
    await shot('review');
    await tap('[data-a=yes]');
    await h1('You have your money back');
    say('collected in the demo');
    if (!(await api('refund', { id, amount: '600000000', had: '600000000' })).hash) throw new Error('no refund');
    await p.goto(url + 'stub?stub=' + id);
    await h1('Your refund is here');
    await tap('[data-a=go][data-v=where]');
    await tap('[data-a=to][data-v=ex]');
    await p.fill('#addr', to);
    await p.locator('#memo').waitFor({ state: 'detached' });
    await tap('[data-a=check]');
    await h1('Check it before');
    await shown();
    await shot('there');
    await tap('[data-a=approve]');
    await h1('Your money is sent');
    const { _embedded } = await (
      await fetch(`https://horizon-testnet.stellar.org/accounts/${exchange}/payments?order=desc&limit=20`)
    ).json();
    const got = _embedded.records.filter(r => r.to_muxed === to && r.to_muxed_id === memoId);
    if (got.length !== 2 || got.some(r => r.type !== 'payment')) throw new Error('payments seen: ' + got.length);
    if (bad.length) throw new Error('page errors: ' + bad);
    say('both arrived as ordinary payments. OK');
    await b.close();
    server?.close();
    server?.closeAllConnections();
    process.exit();
  } else if (mode === 'exchange') await me.collect();
  else if (mode === 'dust') {
    const { dust } = await stranger();
    let hop;
    // First the money doesn't leave the stub at all. Dust alone must not look like a refund.
    await p.route('**/api/collect', async r => {
      await dust(r.request().postDataJSON().to);
      await r.abort();
    });
    await me.collect();
    await p.locator('.sheet .err').waitFor({ timeout: 120000 });
    say('dust alone:', await p.locator('.sheet .err').innerText());
    await p.unroute('**/api/collect');
    await tap('[data-a=close]');
    await p.route('**/api/collect', async r => {
      hop = r.request().postDataJSON().to;
      await dust(hop);
      say('stranger sent 0.0000001 USDC to', hop);
      await r.continue();
    });
    await me.collect();
    await h1('You have your money back');
    say('collected all the same');
    const there = () => fetch('https://horizon-testnet.stellar.org/accounts/' + hop).then(r => r.status);
    if ((await there()) !== 200) throw new Error('the dust should have kept the account open');
    await p.reload();
    for (let i = 0; i < 40 && (await there()) === 200; i++) await p.waitForTimeout(1500);
    if ((await there()) !== 404) throw new Error('one-time account still open');
    say('next visit closed the one-time account');
    await p.reload();
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('backstub-trips')).every(t => !t.done), null, {
      timeout: 15000,
    });
  } else {
    // The stub pays out, then everything after that is cut off.
    let cut = true;
    await p.route('**/api/forward', r => (cut ? r.abort() : r.continue()));
    await p.route('**/api/collect', async r => {
      if (!cut) return r.continue();
      const { next, close, ...body } = r.request().postDataJSON();
      await fetch(url + 'api/collect', { method: 'POST', body: JSON.stringify(body) });
      await r.abort();
    });
    await me.collect();
    await p.locator('.sheet .err').waitFor({ timeout: 150000 });
    say('cut off:', await p.locator('.sheet .err').innerText());
    cut = false;
    if (mode === 'rescue') {
      await tap('[data-a=close]');
      await tap('#cta [data-a=reset]');
      await h1('Crypto refunds');
      const left = () =>
        p.evaluate(() => JSON.parse(localStorage.getItem('backstub-trips') ?? '[]').filter(t => !t.done).length);
      say('gave up and restarted; refunds still on the way:', await left());
      const sent = p.waitForResponse(r => r.url().endsWith('/api/forward'), { timeout: 120000 });
      await p.reload();
      say('next visit finishes it:', (await (await sent).json()).hash);
      await p.waitForTimeout(500);
      if (await left()) throw new Error('trip not cleared');
    } else await tap('[data-a=yes]');
  }
  if (mode !== 'rescue') {
    await me.h1('You have your money back');
    say('collected');
    await me.shot('done');
    say(
      (await me.p.locator('.rv').allInnerTexts()).join(' | ').replace(/\n/g, ' '),
      await me.p.locator('.rv a').getAttribute('href'),
    );
    await me.p.reload();
    await me.h1('You have your money back');
    say('still there after a reload');
  }
  if (bad.length) throw new Error('page errors: ' + bad);
  say('OK');
} catch (e) {
  say(
    'FAILED',
    e.message.split('Call log')[0],
    '|',
    await me.p
      .locator('.err')
      .allInnerTexts()
      .catch(() => ''),
    await me.p
      .locator('h1')
      .innerText()
      .catch(() => ''),
  );
  await me.shot('failed')?.catch?.(() => {});
  process.exitCode = 1;
}
await b.close();
server?.close();
server?.closeAllConnections();
