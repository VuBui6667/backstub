import * as S from '@stellar/stellar-sdk';
import { createRequire } from 'module';
import http from 'http';
export { S };
export const NET = S.Networks.TESTNET;
export const rpc = new S.rpc.Server('https://soroban-testnet.stellar.org');
export const HZ = 'https://horizon-testnet.stellar.org';
export const horizon = new S.Horizon.Server(HZ);
export const USDC = new S.Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
export const units = n => BigInt(Math.round(n * 1e7));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const get = async p => (await fetch(p.startsWith('http') ? p : HZ + p)).json();

export async function fund(...keys) {
  await Promise.all(keys.map(async k => {
    const r = await fetch('https://friendbot.stellar.org?addr=' + k.publicKey());
    if (!r.ok) throw new Error('friendbot ' + r.status + ' ' + (await r.text()).slice(0, 200));
  }));
}

export async function classic(source, ops, { signers = [], memo } = {}) {
  const acc = await horizon.loadAccount(source.publicKey());
  const b = new S.TransactionBuilder(acc, { fee: '10000', networkPassphrase: NET }).setTimeout(60);
  ops.forEach(o => b.addOperation(o));
  if (memo) b.addMemo(memo);
  const tx = b.build();
  [source, ...signers].forEach(k => tx.sign(k));
  return submit(tx);
}

export async function submit(tx) {
  try { return await horizon.submitTransaction(tx); }
  catch (e) { throw new Error('horizon: ' + JSON.stringify(e.response?.data?.extras?.result_codes ?? e.message)); }
}

export async function soroban(source, op, { memo } = {}) {
  const acc = await rpc.getAccount(source.publicKey());
  const b = new S.TransactionBuilder(acc, { fee: '1000000', networkPassphrase: NET }).setTimeout(60).addOperation(op);
  if (memo) b.addMemo(memo);
  const tx = await rpc.prepareTransaction(b.build());
  tx.sign(source);
  const sent = await rpc.sendTransaction(tx);
  if (sent.status === 'ERROR') throw new Error('send: ' + sent.errorResult?.toXDR('base64'));
  for (let i = 0; i < 40; i++) {
    const r = await rpc.getTransaction(sent.hash);
    if (r.status === 'SUCCESS') return { hash: sent.hash, value: r.returnValue && S.scValToNative(r.returnValue), fee: Number(r.resultXdr.feeCharged) / 1e7 };
    if (r.status === 'FAILED') throw new Error('failed ' + sent.hash);
    await sleep(1000);
  }
  throw new Error('timeout ' + sent.hash);
}

export async function view(source, contract, fn, ...args) {
  const acc = await rpc.getAccount(source.publicKey());
  const tx = new S.TransactionBuilder(acc, { fee: '100', networkPassphrase: NET }).setTimeout(60).addOperation(contract.call(fn, ...args)).build();
  const r = await rpc.simulateTransaction(tx);
  if (r.error) throw new Error(r.error);
  return S.scValToNative(r.result.retval);
}

export const bytes = b => S.nativeToScVal(Buffer.from(b), { type: 'bytes' });
export const i128 = n => S.nativeToScVal(n, { type: 'i128' });
export const addr = a => S.Address.fromString(a).toScVal();
export const assertion = a => S.nativeToScVal(
  { auth_data: a.authData, client_data: a.clientData, key: a.key, signature: a.signature },
  { type: { auth_data: ['symbol', 'bytes'], client_data: ['symbol', 'bytes'], key: ['symbol', 'u32'], signature: ['symbol', 'bytes'] } });

// ---- a real browser with a passkey ----
const N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
export function rawSig(der) {
  der = Buffer.from(der); let i = 2; const out = [];
  for (let k = 0; k < 2; k++) { const len = der[i + 1]; out.push(BigInt('0x' + der.subarray(i + 2, i + 2 + len).toString('hex'))); i += 2 + len; }
  if (out[1] > N / 2n) out[1] = N - out[1];
  return Buffer.from(out.map(v => v.toString(16).padStart(64, '0')).join(''), 'hex');
}
export async function browser() {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const srv = http.createServer((q, r) => r.setHeader('content-type', 'text/html').end('<title>Backstub</title>'));
  await new Promise(r => srv.listen(0, r));
  const b = await chromium.launch();
  const page = await b.newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto(`http://localhost:${srv.address().port}/`);
  const create = () => page.evaluate(async () => {
    const c = await navigator.credentials.create({ publicKey: { rp: { name: 'Backstub' }, user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'Order 1042', displayName: 'Order 1042' }, challenge: crypto.getRandomValues(new Uint8Array(32)), pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { residentKey: 'required', userVerification: 'required' } } });
    return { id: [...new Uint8Array(c.rawId)], spki: [...new Uint8Array(c.response.getPublicKey())] };
  }).then(c => ({ id: c.id, key: Buffer.from(c.spki).subarray(-65) }));
  const sign = (cred, challenge) => page.evaluate(async ([id, ch]) => {
    const a = await navigator.credentials.get({ publicKey: { challenge: new Uint8Array(ch), allowCredentials: [{ type: 'public-key', id: new Uint8Array(id) }], userVerification: 'required' } });
    return [a.response.authenticatorData, a.response.clientDataJSON, a.response.signature].map(x => [...new Uint8Array(x)]);
  }, [cred.id, [...challenge]]).then(([a, c, s]) => ({ key: 0, authData: Buffer.from(a), clientData: Buffer.from(c), signature: rawSig(s) }));
  return { create, sign, close: async () => { await b.close(); srv.close(); } };
}
