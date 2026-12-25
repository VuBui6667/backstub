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

export { calls, contractError, ERRORS } from './contract.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const hex = b => Buffer.from(b).toString('hex');

/**
 * `shop` is the Keypair that owns the stubs and pays the refunds. `payer` pays the
 * network fees and may be a different one. `contract` is the Backstub contract's address.
 */
export function backstub({
  contract,
  shop,
  payer = shop,
  rpcUrl = 'https://soroban-testnet.stellar.org',
  networkPassphrase = Networks.TESTNET,
}) {
  const server = new rpc.Server(rpcUrl),
    call = calls(contract);
  const build = (account, op, seconds = 60) =>
    new TransactionBuilder(account, { fee: '100000', networkPassphrase }).setTimeout(seconds).addOperation(op).build();
  async function rehearse(tx) {
    const sim = await server.simulateTransaction(tx);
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
    tx.sign(payer);
    const { hash, status, errorResult } = await server.sendTransaction(tx);
    if (status === 'ERROR' || status === 'TRY_AGAIN_LATER')
      throw new Error(`Stellar didn’t take the transaction: ${errorResult?.result?.type ?? status}`);
    // It expires after 60 seconds, so by the end of this it either happened or never will.
    for (let n = 0; n < 75; n++) {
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
    /** At checkout, once the payment is there. Its transaction hash is a good `order`: 32 bytes, used once. */
    async open({ order, paid, key }) {
      const { hash, value } = await queue(call.open({ shop: shop.publicKey(), order, paid, key }));
      return { hash, stub: hex(value) };
    },
    /** `refunded` is the total before this one, so sending it again after a lost answer can't pay twice. */
    refund: ({ stub, amount, refunded }) => queue(call.refund({ stub, amount, refunded })),
    reclaim: ({ stub }) => queue(call.reclaim({ stub })),
    /** Submits what the buyer approved. Anyone may do this, and nobody can change it. */
    collect: ({ stub, to, amount, approval }) => queue(call.collect({ stub, to, amount, approval })),
    addKey: ({ stub, key, approval }) => queue(call.addKey({ stub, key, approval })),
    async read(stub) {
      const s = await read(call.stub({ stub }));
      return { ...s, keys: s.keys.map(hex), waiting: s.refunded - s.collected };
    },
  };
}
