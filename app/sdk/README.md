# backstub

Refund stubs for a shop that takes USDC on Stellar. This is the code the
[demo](https://backstub.pages.dev) runs on. It isn't on npm yet, so install it from a clone:

```sh
git clone https://github.com/VuBui6667/backstub
npm install --install-links ./backstub/app/sdk @stellar/stellar-sdk
```

**Not audited, and only tried on testnet.**

| Import | Runs in | What it does |
|---|---|---|
| `backstub` | the shop's server | opens stubs, refunds them, reads them |
| `backstub/buyer` | the buyer's browser | makes the passkey, works out what to approve, asks for it |
| `backstub/exchange` | both | the one-time account that adds an exchange memo |
| `backstub/contract` | both | the bare contract calls, for your own transactions |

## At checkout

In the browser. Keep `passkey`, for example in `localStorage`. It holds no secret.

```js
import { createPasskey } from 'backstub/buyer';

const passkey = await createPasskey({ name: 'Order 1042' }); // { id, key }
```

On the server, once the payment has arrived:

```js
import { Keypair } from '@stellar/stellar-sdk';
import { backstub } from 'backstub';

const shop = backstub({
  contract: 'CBDP34FGDFJIB3DTXDX4U5F47REWHRDQO744TRULZO42S5KRVBUES4U4',
  shop: Keypair.fromSecret(process.env.SHOP_SECRET),
});
const { stub } = await shop.open({
  order: paymentHash, // the payment's transaction hash: 32 bytes, and used once
  paid: 120_0000000n, // 120 USDC
  key: passkey.key,
});
```

## When the shop refunds

```js
const { refunded } = await shop.read(stub);
await shop.refund({ stub, amount: 60_0000000n, refunded });
```

Save `refunded` with the refund before you send it. If the answer gets lost, send the same call
again: a refund that already went through is refused with `AlreadyRefunded`.

## When the buyer collects

The server sends the browser what `shop.read(stub)` returns, with the BigInts as text.

```js
import { approve, collectMessage } from 'backstub/buyer';

const message = await collectMessage({
  contract, networkPassphrase, stub, nonce, to, amount, // the address and amount on the screen
});
const approval = await approve(message, { keys, passkeys: [passkey] });
```

The server submits it with `shop.collect({ stub, to, amount, approval })`. It can't change the
address or the amount.

That pays a wallet. An exchange also needs a memo, which takes a one-time account in between:
[`exchange.mjs`](exchange.mjs) has the three steps, and the demo's [`shop.mjs`](../shop.mjs) and
[`client.mjs`](../client.mjs) show them with the retries they need.

## Errors

When the contract refuses a call, the error has its reason in `contract`, such as `MoreThanPaid`,
`NothingToCollect` or `TooEarly`. [`contract.mjs`](contract.mjs) lists them all.

`npm test` in `app/` runs a whole round with this package on testnet.
