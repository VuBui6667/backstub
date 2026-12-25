// The demo's three attacks. They run in the visitor's own browser, against the live contract on
// Stellar's public server, so nobody has to take Backstub's word for the answer.
import { Account, Networks, TransactionBuilder, rpc, scValToNative } from '@stellar/stellar-sdk';
import { calls, contractError } from './sdk/contract.mjs';
import { rawSignature } from './sdk/buyer.mjs';

const chain = new rpc.Server('https://soroban-testnet.stellar.org');
const NOBODY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  HOW = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha = async b => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
const join = (a, b) => new Uint8Array([...a, ...b]);

/** What the contract would do with this call. Nothing is sent, so a refusal costs nothing and has no hash. */
async function rehearse(op) {
  const tx = new TransactionBuilder(new Account(NOBODY, '0'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .setTimeout(60)
    .addOperation(op)
    .build();
  for (let n = 1; ; n++)
    try {
      return await chain.simulateTransaction(tx);
    } catch {
      if (n === 4) throw new Error('Stellar is busy. Try again in a moment.');
      await new Promise(r => setTimeout(r, 600 * n));
    }
}
const ask = async op => {
  const r = await rehearse(op);
  if (r.error) throw new Error('Stellar didn’t answer. Try again.');
  return scValToNative(r.result.retval);
};
const pair = () => crypto.subtle.generateKey(HOW, true, ['sign', 'verify']);
/** A correct passkey signature, from a passkey that isn't on the stub. */
async function forge(challenge) {
  const enc = new TextEncoder(),
    b64 = btoa(String.fromCharCode(...challenge))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, ''),
    client = enc.encode(JSON.stringify({ type: 'webauthn.get', challenge: b64, origin: 'https://thief.example' })),
    auth = join(await sha(enc.encode('thief.example')), [5, 0, 0, 0, 0]);
  const sig = new Uint8Array(await crypto.subtle.sign(HOW, (await pair()).privateKey, join(auth, await sha(client))));
  // rawSignature takes what passkeys give, which is DER.
  const part = x => [2, 33, 0, ...x];
  const der = new Uint8Array([48, 70, ...part(sig.subarray(0, 32)), ...part(sig.subarray(32))]);
  return { auth: hex(auth), client: hex(client), sig: rawSignature(der) };
}

/** `kind`: nv sends the refund to `to`, em adds a device, hi refunds ten times the order. */
export async function attack(contract, stub, kind, to) {
  const call = calls(contract),
    s = await ask(call.stub({ stub }));
  let op;
  if (kind === 'nv') {
    const amount = s.refunded - s.collected;
    op = call.collect({
      stub,
      to,
      amount,
      approval: await forge(await ask(call.collectMessage({ stub, to, amount }))),
    });
  } else if (kind === 'em') {
    const key = hex(await crypto.subtle.exportKey('raw', (await pair()).publicKey));
    op = call.addKey({ stub, key, approval: await forge(await ask(call.addKeyMessage({ stub, key }))) });
  } else op = call.refund({ stub, amount: s.paid * 10n, refunded: s.refunded });
  const { error } = await rehearse(op);
  if (!error) return { blocked: false };
  const why = contractError(error);
  if (!why) throw new Error('Stellar didn’t answer. Try again.');
  return { blocked: true, error: why.name };
}
