// The shop's side, for a server. See README.md for a whole round.
import {
  Account,
  Networks,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  rpc,
  scValToNative,
} from '@stellar/stellar-sdk';
import { calls, contractError } from './contract.mjs';
import { requestBook } from './requests.mjs';

export { calls, contractError, ERRORS } from './contract.mjs';

const whole = s => ({ ...s, keys: s.keys.map(hex), waiting: s.refunded - s.collected });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

/**
 * `shop` is the Keypair that owns the stubs and pays the refunds. `payer` pays the
 * network fees and may be a different one. Instead of a Keypair, `shop` can be a wallet:
 * { publicKey: () => 'G…', signTransaction: async xdr => signedXdr, signMessage: async text => base64 }.
 * `contract` is the Backstub contract's address.
 */
export function backstub({
  contract,
  shop,
  payer = shop,
  rpcUrl = 'https://soroban-testnet.stellar.org',
  networkPassphrase = Networks.TESTNET,
  site,
  pass,
}) {
  const server = new rpc.Server(rpcUrl),
    call = calls(contract);
  // Someone has to read and approve it in a wallet, and that takes longer.
  const wallet = payer.signTransaction,
    EXPIRES = wallet ? 240 : 60;
  const build = (account, op, seconds = EXPIRES) =>
    new TransactionBuilder(account, { fee: '100000', networkPassphrase }).setTimeout(seconds).addOperation(op).build();
  async function rehearse(tx) {
    // A rehearsal changes nothing, so when a public server is busy it can simply be asked again.
    let sim;
    for (let n = 1; !sim; n++)
      sim = await server.simulateTransaction(tx).catch(async e => {
        if (n === 4) throw e;
        await sleep(600 * n);
      });
    if (!sim.error) return sim;
    const why = contractError(sim.error);
    throw Object.assign(new Error(why ? `The contract refused this: ${why.name}` : sim.error), { contract: why?.name });
  }
  const read = async op =>
    scValToNative((await rehearse(build(new Account(payer.publicKey(), '0'), op))).result.retval);

  async function send(op) {
    const account = await server.getAccount(payer.publicKey()),
      sequence = account.sequenceNumber();
    let tx = build(account, op),
      sim = await rehearse(tx);
    if (sim.result.auth.length && payer !== shop) {
      const auth = await Promise.all(
        sim.result.auth.map(e => authorizeEntry(e, shop, sim.latestLedger + 12, networkPassphrase)),
      );
      const func = op.body.invokeHostFunctionOp.hostFunction;
      tx = build(new Account(payer.publicKey(), sequence), Operation.invokeHostFunction({ func, auth }));
      sim = await rehearse(tx);
    }
    tx = rpc.assembleTransaction(tx, sim).build();
    if (wallet) tx = TransactionBuilder.fromXDR(await payer.signTransaction(tx.toXDR()), networkPassphrase);
    else tx.sign(payer);
    const { hash, status, errorResult } = await server.sendTransaction(tx);
    if (status === 'ERROR' || status === 'TRY_AGAIN_LATER')
      throw new Error(`Stellar didn’t take the transaction: ${errorResult?.result?.type ?? status}`);
    // It expires, so by the end of this it either happened or never will.
    for (let n = 0; n < EXPIRES + 15; n++) {
      await sleep(1000);
      const r = await server.getTransaction(hash).catch(() => ({}));
      if (r.status === 'SUCCESS') return { hash, value: r.returnValue && scValToNative(r.returnValue) };
      if (r.status === 'FAILED') throw Object.assign(new Error('The transaction failed.'), { hash });
    }
    throw Object.assign(new Error('Stellar didn’t answer. Read the stub before you try again.'), { hash });
  }
  // One at a time, or two transactions would get the same sequence number.
  let line = Promise.resolve();
  const queue = op => {
    const mine = line.then(() => send(op));
    line = mine.catch(() => {});
    return mine;
  };

  return {
    // Refund requests from buyers: requests(), decline() and pass(). See requests.mjs.
    ...requestBook({ shop, site, pass }),
    /** At checkout, once the payment is there. Its transaction hash is a good `order`: 32 bytes, used once. */
    async open({ order, paid, key }) {
      const { hash, value } = await queue(call.open({ shop: shop.publicKey(), order, paid, key }));
      return { hash, stub: hex(value) };
    },
    /**
     * What a payment brought to the shop, read from Stellar. Zero if it was for somebody else.
     * With `memo`, also zero if the payment came with another one.
     */
    async received({ horizonUrl = 'https://horizon-testnet.stellar.org', ...which }) {
      const { payment, asset, memo } = which;
      // An order without its memo must not count as one that needs none.
      if ('memo' in which && !String(memo ?? '')) throw new Error('The memo is empty. Leave it out to accept any.');
      const r = await fetch(`${horizonUrl}/transactions/${payment}/payments?limit=200&join=transactions`);
      if (r.status === 404 || r.status === 400) return 0n;
      if (!r.ok) throw new Error('Stellar didn’t answer. Try again.');
      return (await r.json())._embedded.records
        .filter(p => p.transaction_successful && p.to === shop.publicKey())
        .filter(p => !('memo' in which) || p.transaction.memo === String(memo))
        .filter(p => p.asset_code === asset.code && p.asset_issuer === asset.issuer)
        .reduce((n, p) => n + BigInt(p.amount.replace('.', '')), 0n);
    },
    /** `refunded` is the total before this one, so sending it again after a lost answer can't pay twice. */
    refund: ({ stub, amount, refunded }) => queue(call.refund({ stub, amount, refunded })),
    reclaim: ({ stub }) => queue(call.reclaim({ stub })),
    /** Submits what the buyer approved. Anyone may do this, and nobody can change it. */
    collect: ({ stub, to, amount, approval }) => queue(call.collect({ stub, to, amount, approval })),
    addKey: ({ stub, key, approval }) => queue(call.addKey({ stub, key, approval })),
    /** The ID a stub for this order has, whether it's open yet or not. */
    stubId: async order => hex(await read(call.stubId({ shop: shop.publicKey(), order }))),
    async read(stub) {
      return whole(await read(call.stub({ stub })));
    },
    /** Many stubs in one go. A stub that isn't there is undefined. */
    async readMany(stubs) {
      const found = {};
      for (let i = 0; i < stubs.length; i += 100) {
        const { entries } = await server.getLedgerEntries(...stubs.slice(i, i + 100).map(call.stubKey));
        for (const e of entries) {
          const d = e.val.contractData;
          found[hex(scValToNative(d.key)[1])] = whole(scValToNative(d.val));
        }
      }
      return stubs.map(s => found[s]);
    },
  };
}
