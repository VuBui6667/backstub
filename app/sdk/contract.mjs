// The Backstub contract's calls. Bytes are hex strings, amounts are BigInts in
// the token's smallest unit (for USDC on Stellar, 1 USDC is 10000000n).
import { Address, Contract, nativeToScVal, xdr } from '@stellar/stellar-sdk';

const bytes = h =>
  nativeToScVal(
    Uint8Array.from(h.match(/../g), x => parseInt(x, 16)),
    { type: 'bytes' },
  );
const i128 = n => nativeToScVal(n, { type: 'i128' });
const addr = a => Address.fromString(a).toScVal();
const assertion = ({ auth, client, sig, key = 0 }) =>
  nativeToScVal(
    { auth_data: bytes(auth), client_data: bytes(client), key, signature: bytes(sig) },
    { type: { auth_data: ['symbol'], client_data: ['symbol'], key: ['symbol', 'u32'], signature: ['symbol'] } },
  );

/** Operations for the contract at `id`. Put one in a transaction, or give it to `rehearse`. */
export function calls(id) {
  const call = (name, ...args) => new Contract(id).call(name, ...args);
  return {
    /** At checkout. `order` is 32 bytes that are different for every order. `key` is the buyer's passkey. */
    open: ({ shop, order, paid, key }) => call('open', addr(shop), bytes(order), i128(paid), bytes(key)),
    /** `refunded` is the total before this refund, so the same refund can't be paid twice. */
    refund: ({ stub, amount, refunded }) => call('refund', bytes(stub), i128(amount), i128(refunded)),
    collect: ({ stub, to, amount, approval }) =>
      call('collect', bytes(stub), addr(to), i128(amount), assertion(approval)),
    addKey: ({ stub, key, approval }) => call('add_key', bytes(stub), bytes(key), assertion(approval)),
    /** Takes a refund back that nobody collected for 90 days. */
    reclaim: ({ stub }) => call('reclaim', bytes(stub)),
    stub: ({ stub }) => call('stub', bytes(stub)),
    /** Where a stub is in the ledger, for reading many at once. */
    stubKey: stub =>
      xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: new Address(id).toScAddress(),
          key: xdr.ScVal.scvVec([nativeToScVal('Stub', { type: 'symbol' }), bytes(stub)]),
          durability: xdr.ContractDataDurability.persistent,
        }),
      ),
    stubId: ({ shop, order }) => call('stub_id', addr(shop), bytes(order)),
    collectMessage: ({ stub, to, amount }) => call('collect_challenge', bytes(stub), addr(to), i128(amount)),
    addKeyMessage: ({ stub, key }) => call('add_key_challenge', bytes(stub), bytes(key)),
  };
}

export const ERRORS = {
  1: 'StubExists',
  2: 'NoStub',
  3: 'BadAmount',
  4: 'MoreThanPaid',
  5: 'NothingToCollect',
  6: 'WrongKey',
  7: 'WrongRequest',
  8: 'NotApproved',
  9: 'TooManyKeys',
  10: 'TooEarly',
  11: 'BadKey',
  12: 'BadDestination',
  13: 'AlreadyRefunded',
};
/** Reads the contract's own error out of a failed simulation. */
export function contractError(text) {
  const n = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  if (n) return { number: Number(n), name: ERRORS[n] ?? 'Unknown' };
  return /Error\(Crypto/.test(text) ? { number: null, name: 'BadSignature' } : null;
}
