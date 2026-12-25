// Records the live site and the example app, once, with real testnet transactions.
//   node scripts/record.mjs [sale] [home] [app]
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const { chromium } = createRequire(import.meta.url)('playwright');
const R = new URL('..', import.meta.url).pathname,
  SITE = 'https://backstub.pages.dev/',
  EXAMPLE = 'https://vubui6667.github.io/backstub/example/',
  K = 2;
const want = process.argv.length > 2 ? process.argv.slice(2) : ['sale', 'home', 'app'];
const b = await chromium.launch({ args: ['--hide-scrollbars', `--force-device-scale-factor=${K}`] });
const wait = ms => new Promise(r => setTimeout(r, ms));
const context = (width = 1280, height = 720) =>
  b.newContext({ viewport: { width, height }, deviceScaleFactor: K, colorScheme: 'light' });
async function device(p, keys = []) {
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  for (const credential of keys) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential });
  return () => cdp.send('WebAuthn.getCredentials', { authenticatorId }).then(r => r.credentials);
}
/** Films a page. `cut` writes the clip and gives back when things happened, in its own seconds. Two films can share a clock. */
async function film(p, name, ev = {}) {
  const dir = `${R}.frames/${name}`, frames = [], clicks = [];
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const { width: w, height: h } = p.viewportSize(), cdp = await p.context().newCDPSession(p);
  const keep = (data, t) => {
    const f = `${dir}/${String(frames.length).padStart(5, '0')}.jpg`;
    fs.writeFileSync(f, Buffer.from(data, 'base64'));
    frames.push({ f, t });
  };
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    keep(data, metadata.timestamp);
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 93, maxWidth: w * K, maxHeight: h * K, everyNthFrame: 1 });
  const on = n => {
    ev[n] = Date.now() / 1000;
    console.log(name, n);
  };
  if (!ev.start) on('start');
  return {
    on,
    /** Clicks at a set time after an earlier event. The pointer itself is drawn in the video. */
    async press(s, n, after, gap) {
      const l = p.locator(s).first();
      await l.waitFor({ timeout: 60000 });
      await wait((ev[after] + gap - 0.15) * 1000 - Date.now());
      const q = await l.boundingBox(), x = q.x + q.width / 2, y = q.y + q.height / 2;
      await p.mouse.move(x, y);
      await wait(130);
      on(n);
      clicks.push({ name: n, x, y });
      await p.mouse.down();
      await wait(60);
      await p.mouse.up().catch(() => {});
    },
    cut() {
      if (!ev.end) on('end');
      const t0 = ev.start;
      let fr = frames.filter((x, i) => !frames[i + 1] || frames[i + 1].t > t0);
      // While a new window opens, the browser dims the page behind a "Paused in debugger" note: leave those frames out.
      const light = dir => execFileSync('ffmpeg', ['-loglevel', 'error', '-start_number', '0', '-i', `${dir}/%05d.jpg`, '-vf', 'scale=160:-1,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-'], { maxBuffer: 1e8 }).toString().match(/(?<=YAVG=)[\d.]+/g).map(Number);
      if (name === 'app') {
        const y = light(dir), top = Math.max(...y), dim = new Set(frames.filter((x, i) => y[i] < top * 0.8).map(x => x.f));
        console.log(name, 'dimmed', dim.size);
        fr = fr.filter(x => !dim.has(x.f));
      }
      const list = fr.map((x, i) => `file '${x.f}'\nduration ${Math.max(0.001, (fr[i + 1]?.t ?? ev.end) - Math.max(x.t, t0)).toFixed(4)}\n`).join('') + `file '${fr.at(-1).f}'\n`;
      fs.writeFileSync(`${dir}/list.txt`, list);
      fs.mkdirSync(R + 'public/rec', { recursive: true });
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${dir}/list.txt`, '-vf', `fps=30,scale=${w * K}:${h * K},format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-g', '15', `${R}public/rec/${name}.mp4`]);
      const mine = Object.fromEntries(Object.entries(ev).map(([k, v]) => [k, +(v - t0).toFixed(2)]));
      console.log(name, frames.length, 'frames', JSON.stringify(mine));
      return { ev: mine, clicks };
    },
  };
}
const h1 = (p, t) => p.locator('h1', { hasText: t }).waitFor({ timeout: 60000 });

// ---- the demo ----
async function home() {
  const p = await (await context()).newPage();
  await device(p);
  await p.goto(SITE);
  await wait(2500);
  const f = await film(p, 'home');
  await f.press('[data-a=buy]', 'pay', 'start', 5);
  await h1(p, 'You paid from a shared'); f.on('paid');
  await f.press('[data-a=add]', 'save', 'paid', 11);
  await h1(p, 'Maya sent'); f.on('saved');
  await f.press('[data-a=refund]', 'refund', 'saved', 5.2);
  await h1(p, 'steal'); f.on('refunded');
  await f.press('[data-a=try][data-v=nv]', 'nv', 'refunded', 3.6);
  await f.press('[data-a=try][data-v=em]', 'em', 'nv', 1.7);
  await f.press('[data-a=try][data-v=hi]', 'hi', 'em', 1.7);
  await h1(p, 'couldn’t'); f.on('blocked');
  await wait(6000);
  return { home: f.cut() };
}

// ---- an app on another website ----
async function app() {
  const c = await context(), p = await c.newPage(), done = n => p.locator('.ok').nth(n).waitFor({ timeout: 90000 });
  await p.goto(EXAMPLE, { waitUntil: 'networkidle' });
  await p.mouse.move(700, 600);
  await wait(500);
  const f = await film(p, 'app');
  await f.press('.go', 'buy', 'start', 2.5);
  await done(0); f.on('paid');
  let [w] = await Promise.all([p.waitForEvent('popup'), p.locator('.go').click()]);
  const keysOf = await device(w), closed = w.waitForEvent('close');
  await w.locator('[data-a=save]').click();
  await h1(w, 'Your stub is saved');
  const keys = await keysOf();
  await closed;
  await done(1); f.on('saved');
  const opened = p.waitForEvent('popup');
  await f.press('.go', 'ask', 'saved', 3);
  w = await opened;
  await w.setViewportSize({ width: 440, height: 640 });
  await device(w, keys);
  await w.locator('[data-a=send]').waitFor({ timeout: 60000 });
  await wait(500);
  const g = await film(w, 'window');
  await g.press('[data-a=reason][data-v=wrong]', 'why', 'start', 1.2);
  await g.press('[data-a=send]', 'send', 'why', 1.1);
  const gone = w.waitForEvent('close');
  await h1(w, 'The seller has'); g.on('sent');
  await wait(900);
  const r = g.cut();
  await gone;
  await done(2); f.on('heard');
  await wait(4000);
  return { window: r, app: f.cut() };
}

// ---- one sale: the Refund Desk and the buyer's phone, on one clock ----
async function sale() {
  const { testPayment, testSeller } = await import('../../app/testing.mjs'),
    { backstub } = await import('../../app/sdk/index.mjs');
  const { contract } = JSON.parse(fs.readFileSync(R + '../app/contract.json'));
  const seller = await testSeller(), stubs = backstub({ contract, shop: seller }), orders = [];
  // A few earlier orders, so that the desk looks like one in use.
  for (const [n, [name, usd, ago, back]] of [['Notebook, order 217', 12, 5], ['Tote bag, order 216', 14, 26, 5], ['Print, order 215', 20, 30, 0]].entries()) {
    const o = { token: crypto.randomBytes(16).toString('hex'), name, at: Date.now() - ago * 36e5, log: [], rev: 1 }, paid = BigInt(usd) * 10000000n;
    if (back === undefined) { orders.push({ ...o, asks: String(paid), memo: String(3120481 + n) }); continue; }
    const key = crypto.createECDH('prime256v1').generateKeys('hex'), payment = await testPayment(seller.publicKey(), String(usd));
    const { stub } = await stubs.open({ order: payment, paid, key });
    if (back) await stubs.refund({ stub, amount: BigInt(back) * 10000000n, refunded: 0n });
    orders.push({ ...o, payment, paid: String(paid), stub, key, told: 1 });
  }
  const c = await context(1120, 776);
  await c.grantPermissions(['clipboard-read', 'clipboard-write']);
  const p = await c.newPage(), q = await (await context(390, 730)).newPage();
  await p.addInitScript(([s, k, o]) => {
    localStorage.setItem('backstub-desk-test', s);
    localStorage.getItem('backstub-desk-' + k) ?? localStorage.setItem('backstub-desk-' + k, o);
    sessionStorage.setItem('backstub-desk', 'test');
  }, [seller.secret(), seller.publicKey(), JSON.stringify(orders)]);
  await device(q);
  await Promise.all([p.goto(SITE + 'desk'), q.goto(SITE + 'stub')]);
  await p.locator('.or', { hasText: 'waiting for the buyer' }).waitFor({ timeout: 60000 });
  await wait(1500);
  const ev = {}, d = await film(p, 'seller', ev), m = await film(q, 'buyer', ev);
  const det = t => p.locator('.det', { hasText: t }).waitFor({ timeout: 90000 });
  await d.press('[data-a=dlg][data-v=new]', 'add', 'start', 5);
  await p.locator('#amount').waitFor();
  await p.locator('#amount').fill('');
  await wait(300);
  await p.locator('#amount').pressSequentially('20', { delay: 130 });
  await p.locator('#name').fill('');
  await p.locator('#name').pressSequentially('Desk mat, order 218', { delay: 45 });
  await d.press('[data-a=create]', 'create', 'add', 2.9);
  await d.press('.dlg [data-a=copy]', 'copy', 'create', 1.8);
  await wait(1700);
  const link = await p.evaluate(() => navigator.clipboard.readText());
  await p.locator('.dlg [data-a=close]').last().click();
  await q.goto(link);
  await h1(q, 'Save a refund'); d.on('opened');
  await m.press('[data-a=save]', 'save', 'opened', 5);
  await h1(q, 'Now pay from'); d.on('details');
  const memo = /\n(\d{6,})\n/.exec(await q.locator('main').innerText())[1];
  await wait(5000);
  await testPayment(seller.publicKey(), '19', memo);
  await Promise.all([h1(q, 'is missing'), det('19.00')]); d.on('missing');
  await wait(6000);
  await testPayment(seller.publicKey(), '1', memo);
  await Promise.all([h1(q, 'Paid. The seller'), p.locator('.or', { hasText: 'Paid. Open the stub.' }).waitFor({ timeout: 90000 })]); d.on('paid');
  await d.press('.det [data-a=open]', 'open', 'paid', 4);
  await Promise.all([h1(q, 'No refund yet'), det('ready if you need')]); d.on('ready');
  await m.press('[data-a=go][data-v=ask]', 'ask', 'ready', 3);
  await m.press('[data-a=reason][data-v=wrong]', 'why', 'ask', 1.2);
  await m.press('#note', 'note', 'why', 0.7);
  await q.locator('#note').pressSequentially('One corner is torn.', { delay: 40 });
  await m.press('[data-a=send]', 'send', 'note', 1.3);
  await Promise.all([h1(q, 'The seller has'), p.locator('[data-v=requests] .n').first().waitFor({ timeout: 60000 })]); d.on('asked');
  await d.press('[data-a=view][data-v=requests]', 'requests', 'asked', 2.5);
  await d.press('.det [data-a=refund]', 'refund', 'requests', 1.7);
  await p.locator('.dlg #amount').waitFor();
  await d.press('.dlg button:has-text("Refund 20.00")', 'confirm', 'refund', 1.5);
  await Promise.all([h1(q, 'Your refund is here'), p.locator('.dlg').waitFor({ state: 'detached', timeout: 90000 })]); d.on('arrived');
  await d.press('[data-a=view][data-v=orders]', 'orders', 'arrived', 1.3);
  await m.press('[data-a=go][data-v=where]', 'collect', 'arrived', 5.5);
  await m.press('[data-a=sample]', 'sample', 'collect', 1.9);
  await m.press('[data-a=check]', 'check', 'sample', 1.8);
  await h1(q, 'Check it before');
  await m.press('[data-a=approve]', 'approve', 'check', 1.7);
  await Promise.all([h1(q, 'Your money is sent'), det('has collected it')]); d.on('sent');
  await wait(6000);
  const tx = await q.locator('a[href*="/tx/"]').last().getAttribute('href');
  const r = { seller: d.cut(), buyer: m.cut() };
  const ops = await fetch(`https://horizon-testnet.stellar.org/transactions/${tx.split('/').pop()}/operations?join=transactions`);
  fs.writeFileSync(`${R}src/tx.json`, JSON.stringify(await ops.json(), null, 1));
  return r;
}

const file = R + 'src/rec.json', old = want.length < 3 ? JSON.parse(fs.readFileSync(file)) : {};
for (const n of want) Object.assign(old, await { sale, home, app }[n]());
fs.writeFileSync(file, JSON.stringify(old, null, 1) + '\n');
await b.close();
