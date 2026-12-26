// Goes through the whole page on testnet, with a stand-in for the exchange. Needs Playwright.
//   node build.mjs && node test.mjs             the whole round
//   CUT=1 node test.mjs                         closes the page while the refund is on its way
//   STALE=1 node test.mjs                       Stellar refuses every other transaction as out of order
import http from 'node:http';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const S = createRequire(new URL('../app/', import.meta.url))('@stellar/stellar-sdk');
const { chromium } = createRequire(import.meta.url)('playwright');
const { CUT, STALE, PORT = 4290, SHOTS, HTTPS_PROXY: proxy } = process.env;
const horizon = new S.Horizon.Server('https://horizon-testnet.stellar.org'),
  RPC = 'https://soroban-testnet.stellar.org/**',
  USDC = new S.Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'),
  MEMO = '104455';

const dist = new URL('dist/', import.meta.url);
const headers = Object.fromEntries(
  fs
    .readFileSync(new URL('_headers', dist), 'utf8')
    .split('\n')
    .slice(1)
    .filter(Boolean)
    .map(l => l.trim().split(/: (.*)/)),
);
const types = { js: 'text/javascript', html: 'text/html', wasm: 'application/wasm' };
const server = http.createServer((req, res) => {
  const file = req.url.split('?')[0].slice(1) || 'index.html';
  if (!['index.html', 'page.js', 'backstub.wasm'].includes(file)) return res.writeHead(404).end();
  res
    .writeHead(200, { ...headers, 'content-type': types[file.split('.').pop()] })
    .end(fs.readFileSync(new URL(file, dist)));
});
await new Promise(r => server.listen(PORT, r));

const fund = async a => {
  const r = await fetch('https://friendbot.stellar.org/?addr=' + a);
  if (!r.ok) throw new Error('friendbot is out');
};
async function send(from, ops, memo) {
  const b = new S.TransactionBuilder(await horizon.loadAccount(from.publicKey()), {
    fee: '100000',
    networkPassphrase: S.Networks.TESTNET,
  }).setTimeout(60);
  ops.forEach(o => b.addOperation(o));
  if (memo) b.addMemo(S.Memo.text(memo));
  const tx = b.build();
  tx.sign(from);
  return horizon.submitTransaction(tx);
}
const exchange = S.Keypair.random();
await fund(exchange.publicKey());
await send(exchange, [
  S.Operation.changeTrust({ asset: USDC }),
  S.Operation.pathPaymentStrictReceive({
    sendAsset: S.Asset.native(),
    sendMax: '5000',
    destination: exchange.publicKey(),
    destAsset: USDC,
    destAmount: '20',
    path: [],
  }),
]);
const holds = async () =>
  (await horizon.loadAccount(exchange.publicKey())).balances.find(b => b.asset_code === 'USDC').balance;

const browser = await chromium.launch({ proxy: proxy ? { server: proxy, bypass: 'localhost' } : undefined });
const page = await (
  await browser.newContext({ ignoreHTTPSErrors: !!proxy, viewport: { width: 700, height: 900 } })
).newPage();
const cdp = await page.context().newCDPSession(page);
await cdp.send('WebAuthn.enable');
await cdp.send('WebAuthn.addVirtualAuthenticator', {
  options: {
    protocol: 'ctap2',
    transport: 'internal',
    hasResidentKey: true,
    hasUserVerification: true,
    isUserVerified: true,
    automaticPresenceSimulation: true,
  },
});
let sent = 0;
if (STALE)
  await page.route(RPC, route => {
    const { method, id } = route.request().postDataJSON() ?? {};
    if (method !== 'sendTransaction' || sent++ % 2) return route.continue();
    const badSeq = Buffer.alloc(16);
    badSeq.writeInt32BE(-5, 8);
    const result = {
      status: 'ERROR',
      hash: '00'.repeat(32),
      latestLedger: 1,
      latestLedgerCloseTime: '1',
      errorResultXdr: badSeq.toString('base64'),
    };
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { jsonrpc: '2.0', id, result },
    });
  });

const press = name => page.click(`[data-a=${name}]`);
async function title(text) {
  const seen = await page.waitForFunction(
    t =>
      document.querySelector('h1')?.textContent.includes(t) ||
      (document.querySelector('.err') && document.querySelector('.err').textContent),
    text,
    { timeout: 90000 },
  );
  const v = await seen.jsonValue();
  if (v !== true) throw new Error(`waiting for “${text}”, the page said: ${v}`);
  console.log('ok ', text);
}
async function refused(text) {
  const said = await page.textContent('.err');
  if (!said.includes(text)) throw new Error(`expected “${text}”, the page said: ${said}`);
  console.log('ok  refused:', said);
}
async function check(to, memo) {
  await page.fill('#to', to);
  await page.fill('#memo', memo);
  await press('check');
}
try {
  await page.goto(`http://localhost:${PORT}/?net=test`);
  await title('Make a wallet');
  await press('make');
  await title('Save the key');
  await Promise.all([page.waitForEvent('download'), press('backup')]);
  await title('Add 30 XLM');
  const shop = await page.locator('.cp code').first().textContent();
  await fund(shop);
  await title('Put the contract on testnet');
  await press('contract');
  await title('Save a stub');
  await press('key');
  await title('Pay from an exchange');
  await send(exchange, [S.Operation.payment({ destination: shop, asset: USDC, amount: '6' })], '2612');
  await title('Open the stub');
  await press('open');
  await title('Refund the stub');
  await page.fill('#amount', '5.5');
  await press('refund');
  await title('Choose where');
  await check('GABC', '9');
  await page.waitForSelector('.err');
  await refused('starts with G');
  await check(exchange.publicKey(), '');
  await page.waitForFunction(() => /memo of up to/.test(document.querySelector('.err')?.textContent));
  await refused('needs a memo');
  await check(exchange.publicKey(), MEMO);
  await title('Look at it once more');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/review.png' });
  await press('collect');
  await page.waitForSelector('.err');
  await refused('Tick the box');
  await page.check('#sure');
  const before = await holds();
  await press('collect');
  if (CUT) {
    await page.waitForFunction(() => /"took":1/.test(localStorage['backstub-mainnet-testnet']), null, {
      polling: 20,
      timeout: 90000,
    });
    await page.reload();
    await title('Send it on');
    await press('forward');
  }
  await title('Sent to the exchange');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/done.png', fullPage: true });
  for (let n = 0; n < 20 && (await holds()) === before; n++) await new Promise(r => setTimeout(r, 1000));
  const got = Number(await holds()) - Number(before);
  const [last] = (await horizon.transactions().forAccount(exchange.publicKey()).order('desc').limit(1).call()).records;
  if (got !== 5.5 || last.memo !== MEMO) throw new Error(`the exchange got ${got} USDC with memo ${last.memo}`);
  console.log('ok  the exchange got', got, 'USDC, once, with memo', last.memo);
} catch (e) {
  console.log('FAILED', e.message);
  process.exitCode = 1;
}
await browser.close();
server.close();
