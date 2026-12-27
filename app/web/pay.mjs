// Paying from the page itself. Loaded only when someone does, because it needs the Stellar library.
import { Account, Asset, Horizon, Memo, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import varial from '@stellar/varial-sdk';
import { NET } from '../net.mjs';
import { testPayment } from '../testing.mjs';

const USDC = new Asset('USDC', NET.issuer),
  horizon = new Horizon.Server(NET.horizon);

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
  if ((await varial.getNetwork()).networkPassphrase !== NET.passphrase)
    no(`Your wallet is on another network. Switch it to ${NET.live ? 'Mainnet' : 'Testnet'}, then try again.`);
  const { sequence } = await horizon
    .loadAccount(address)
    .catch(() => no('Stellar doesn’t know that account yet. It needs some XLM first.'));
  const tx = new TransactionBuilder(new Account(address, sequence), {
    fee: '100000',
    networkPassphrase: NET.passphrase,
  })
    .setTimeout(240)
    .addMemo(Memo.text(memo))
    .addOperation(Operation.payment({ destination: to, asset: USDC, amount: amount(units) }))
    .build();
  const r = await varial.signTransaction(tx.toXDR(), { networkPassphrase: NET.passphrase, address });
  if (r.error || !r.signedTxXdr) no('You didn’t approve it. Nothing was sent.');
  await horizon
    .submitTransaction(TransactionBuilder.fromXDR(r.signedTxXdr, NET.passphrase))
    .catch(() => no('Stellar didn’t take the payment. Check that the wallet has enough USDC, then try again.'));
}
