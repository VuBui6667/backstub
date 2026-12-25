// Throwaway testnet accounts, for the Refund Desk's test mode and the example app.
import { Asset, Horizon, Keypair, Memo, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';

export const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
export const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');
const send = async (key, op, memo) => {
  const b = new TransactionBuilder(await horizon.loadAccount(key.publicKey()), {
    fee: '100000',
    networkPassphrase: Networks.TESTNET,
  });
  if (memo) b.addMemo(Memo.text(memo));
  const tx = b.setTimeout(60).addOperation(op).build();
  tx.sign(key);
  return (await horizon.submitTransaction(tx)).hash;
};
async function funded() {
  const key = Keypair.random();
  const r = await fetch('https://friendbot.stellar.org?addr=' + key.publicKey());
  if (!r.ok) throw new Error('Stellar’s test network has no free accounts right now. Try again in a minute.');
  return key;
}
/** A seller that can take USDC. */
export async function testSeller() {
  const key = await funded();
  await send(key, Operation.changeTrust({ asset: USDC }));
  return key;
}
/** A customer pays the seller. Gives back the payment's transaction hash. */
export async function testPayment(to, amount, memo) {
  return send(
    await funded(),
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: '5000',
      destination: to,
      destAsset: USDC,
      destAmount: amount,
      path: [],
    }),
    memo,
  );
}
