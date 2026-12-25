// The way to an exchange. A contract can't put a memo on a payment, and an exchange
// needs one, or an address with the memo inside (M…). So the stub pays a one-time account, and that account pays the exchange.
//
//   1. The relay opens the account with `openAccount`. The buyer's browser holds its key.
//   2. The browser signs `onward` before the stub pays out.
//   3. The relay checks it with `isOnward`, submits `collect`, then `pay`, then `close`.
import { Account, Memo, Operation, TransactionBuilder } from '@stellar/stellar-sdk';

/** Opens an account that holds nothing but the token. The relay lends the reserve and gets it back. */
export const openAccount = ({ relay, account, asset }) => [
  Operation.beginSponsoringFutureReserves({ source: relay, sponsoredId: account }),
  Operation.createAccount({ source: relay, destination: account, startingBalance: '0' }),
  Operation.changeTrust({ source: account, asset }),
  Operation.endSponsoringFutureReserves({ source: account }),
];

/**
 * Signs the payment to the exchange, and the closing of the account after it. They never
 * expire, and whoever submits them can't change them. Without an amount there's only a closing.
 */
export function onward({ key, sequence, to, memo, amount, asset, relay, networkPassphrase }) {
  const n = String(amount ?? 0n).padStart(8, '0'),
    from = new Account(key.publicKey(), sequence);
  const signed = (ops, note) => {
    const b = new TransactionBuilder(from, { fee: '100', networkPassphrase }).setTimeout(0);
    ops.forEach(o => b.addOperation(o));
    if (note) b.addMemo(Memo.text(note));
    const t = b.build();
    t.sign(key);
    return t;
  };
  const pay =
    amount && signed([Operation.payment({ destination: to, asset, amount: n.slice(0, -7) + '.' + n.slice(-7) })], memo);
  const close = signed([Operation.changeTrust({ asset, limit: '0' }), Operation.accountMerge({ destination: relay })]);
  return { pay: pay || null, close };
}

/** For the relay: is this what `onward` makes, and nothing else? Takes transactions. */
export function isOnward({ pay, close }, { relay, asset }) {
  const own = t => t.source === close.source && t.operations.every(o => !o.source);
  const [p] = pay?.operations ?? [],
    [drop, merge] = close.operations;
  return (
    close.source !== relay &&
    own(close) &&
    close.operations.length === 2 &&
    drop.type === 'changeTrust' &&
    merge.type === 'accountMerge' &&
    merge.destination === relay &&
    (!pay || (own(pay) && pay.operations.length === 1 && p.type === 'payment' && p.asset.equals(asset)))
  );
}
