// Clicks through the live demo in a real browser with virtual passkeys.
//   node e2e.mjs exchange   nothing goes wrong
//   node e2e.mjs retry      the answer gets lost half way, and a retry finishes it
//   node e2e.mjs rescue     same, but the buyer gives up; the next visit finishes it
//   node e2e.mjs spare      phone-sized; the first device is lost for good
import { createRequire } from 'module';
const { chromium } = createRequire(import.meta.url)('playwright');
const mode = process.argv[2] ?? 'exchange', shots = process.env.SHOTS, phone = mode === 'spare';
// Set BACKSTUB_URL to test a server that is already running.
const server = process.env.BACKSTUB_URL ? null : (await import('./server.mjs')).server;
if (server) await new Promise(r => server.listen(0, r));
const url = process.env.BACKSTUB_URL ?? `http://localhost:${server.address().port}/`;
const b = await chromium.launch();
const bad = [], t0 = Date.now(), say = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', mode, ...a);

async function person() {
  const ctx = await b.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage(), cdp = await ctx.newCDPSession(p);
  p.on('pageerror', e => bad.push(e.message));
  await cdp.send('WebAuthn.enable');
  const device = transport => cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport, hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } }).then(d => d.authenticatorId);
  return {
    p, cdp, device, ctx,
    shot: n => shots && p.waitForTimeout(500).then(() => p.screenshot({ path: `${shots}/${mode}-${n}.png` })),
    h1: t => p.locator('h1', { hasText: t }).waitFor({ timeout: 60000 }),
    tap: s => p.locator(s).click({ timeout: 40000 }),
    async collect(to) {
      if (to) await this.tap(`[data-to=${to}]`);
      await this.tap('[data-a=fill]'); await p.waitForFunction(() => document.getElementById('addr').value.length == 56);
      await this.tap('[data-a=claim]'); await p.locator('.sheet').waitFor({ timeout: 30000 }); await this.shot('approve');
      await this.tap('[data-a=yes]');
    },
  };
}

let me = await person();
try {
  const { p, tap, h1, shot, cdp } = me;
  const first = await me.device('internal');
  await p.goto(url);
  await tap('.do [data-a=add]'); await tap('[data-a=yes]'); await h1('Maya returns'); say('stub opened');
  if (phone) await tap('[data-q="60.00"]');
  await tap('[data-a=refund]'); await h1('steal'); say('refunded');
  if (phone) { await tap('[data-a=rest]'); await p.locator('.ln', { hasText: 'Refunded' }).nth(1).waitFor({ timeout: 60000 }); say('second half refunded'); }
  for (const k of ['nv', 'em', 'hi']) await tap(`[data-k=${k}]`);
  await h1('couldn’t'); say('three attacks blocked'); await shot('blocked');
  await p.reload(); await h1('couldn’t'); say('survives a reload');
  await tap('[data-a=go]');

  if (phone) {
    const key = await me.device('usb');
    await tap('[data-a=spare]'); await tap('[data-a=yes]');
    // The virtual key touches itself and answers for the first device, so the approval
    // fails once. Hands off the key, and the second try carries on.
    await p.locator('.sheet .err').waitFor({ timeout: 30000 });
    await cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId: key, enabled: false });
    await tap('[data-a=yes]'); await p.locator('[data-a=copy]').waitFor({ timeout: 60000 }); say('spare device added');
    await tap('[data-a=copy]'); await p.locator('.spare', { hasText: 'copied' }).waitFor(); await shot('spare');
    const link = await p.evaluate(() => navigator.clipboard.readText());
    const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId: key });

    // A stranger with the link gets nowhere.
    const thief = await person(); await thief.device('internal');
    await thief.p.goto(link); await thief.h1('Now Maya'); await thief.collect('wa');
    await thief.p.locator('.sheet .err').waitFor({ timeout: 70000 }); say('stranger with the link:', await thief.p.locator('.sheet .err').innerText());
    await me.ctx.close(); say('first device gone, browser data too');

    // Only the spare and the link are left.
    me = await person();
    const spare = await me.device('internal');
    for (const credential of credentials) await me.cdp.send('WebAuthn.addCredential', { authenticatorId: spare, credential });
    await me.p.goto(link); await me.h1('Now Maya'); await me.shot('linked'); await me.collect('wa');
  } else if (mode === 'exchange') await me.collect();
  else {
    // The stub pays out, then everything after that is cut off.
    let cut = 1;
    await p.route('**/api/collect', async r => {
      if (cut-- <= 0) return r.continue();
      const { next, ...body } = r.request().postDataJSON();
      await fetch(url + 'api/collect', { method: 'POST', body: JSON.stringify(body) });
      await r.abort();
    });
    await me.collect();
    await p.locator('.sheet .err').waitFor({ timeout: 90000 }); say('cut off:', await p.locator('.sheet .err').innerText());
    if (mode === 'rescue') {
      await tap('[data-a=close]'); await tap('#cta'); await h1('Crypto refunds');
      const left = () => p.evaluate(() => JSON.parse(localStorage.getItem('backstub-trips') ?? '[]').length);
      say('gave up and restarted; refunds still on the way:', await left());
      const sent = p.waitForResponse(r => r.url().endsWith('/api/forward'), { timeout: 60000 });
      await p.reload(); say('next visit finishes it:', (await (await sent).json()).hash);
      await p.waitForTimeout(500); if (await left()) throw new Error('trip not cleared');
    } else await tap('[data-a=yes]');
  }
  if (mode !== 'rescue') {
    await me.h1('has her money'); say('collected'); await me.shot('done');
    say((await me.p.locator('.kv').allInnerTexts()).join(' | ').replace(/\n/g, ' '), await me.p.locator('.kv a').getAttribute('href'));
    await me.p.reload(); await me.h1('has her money'); say('still there after a reload');
  }
  if (bad.length) throw new Error('page errors: ' + bad);
  say('OK');
} catch (e) { say('FAILED', e.message.split('\n')[0], '|', await me.p.locator('.err').allInnerTexts().catch(() => ''), await me.p.locator('h1').innerText().catch(() => '')); await me.shot('failed')?.catch?.(() => {}); process.exitCode = 1; }
await b.close(); server?.close(); server?.closeAllConnections();
