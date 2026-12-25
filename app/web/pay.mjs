// Paying from the page itself. Loaded only when someone does, because it needs the Stellar library.
import { Account, Memo, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import varial from '@stellar/varial-sdk';
import { USDC, horizon, testPayment } from '../testing.mjs';

const amount = n => `${n / 10000000n}.${String(n % 10000000n).padStart(7, '0')}`;
/** Free money from Stellar's test network. */
export const payTest = ({ to, units, memo }) => testPayment(to, amount(units), memo);
export async function payWallet({ to, units, memo }) {
  const no = m => {
    throw new Error(m);
  };
  if (!(await varial.isConnected()).isConnected)
    no('No Stellar wallet found in this browser. Pay from your exchange, or add Varial and reload.');
  const { address } = await varial.requestAccess();
  if (!address) no('The wallet didn’t share an address. Try again.');
  if ((await varial.getNetwork()).networkPassphrase !== Networks.TESTNET)
    no('Your wallet is on another network. Switch it to Testnet, then try again.');
  const { sequence } = await horizon
    .loadAccount(address)
    .catch(() => no('That account isn’t on the test network yet.'));
  const tx = new TransactionBuilder(new Account(address, sequence), {
    fee: '100000',
    networkPassphrase: Networks.TESTNET,
  })
    .setTimeout(240)
    .addMemo(Memo.text(memo))
    .addOperation(Operation.payment({ destination: to, asset: USDC, amount: amount(units) }))
    .build();
  const r = await varial.signTransaction(tx.toXDR(), { networkPassphrase: Networks.TESTNET, address });
  if (r.error || !r.signedTxXdr) no('You didn’t approve it. Nothing was sent.');
  await horizon
    .submitTransaction(TransactionBuilder.fromXDR(r.signedTxXdr, Networks.TESTNET))
    .catch(() => no('Stellar didn’t take the payment. Check that the wallet has enough USDC, then try again.'));
}
