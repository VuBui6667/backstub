# backstub

Refund stubs for a shop that takes USDC on Stellar. This is the code the
[demo](https://backstub.pages.dev) runs on. It isn't on npm yet, so install it from a clone:

```sh
git clone https://github.com/VuBui6667/backstub
npm install --install-links ./backstub/app/sdk @stellar/stellar-sdk
```

**Not audited.** Tried on testnet, and [once with real money](../../README.md#tried-with-a-real-exchange).

| Import              | Runs in                | What it does                                              |
| ------------------- | ---------------------- | --------------------------------------------------------- |
| `backstub`          | the shop's server      | opens stubs, refunds them, reads refund requests          |
| `backstub/checkout` | the app's page, server | opens Backstub's window, links to a stub, tells the buyer |
| `backstub/buyer`    | the buyer's browser    | makes the passkey, works out what to approve, asks for it |
| `backstub/exchange` | both                   | the one-time account that adds an exchange memo           |
| `backstub/contract` | both                   | the bare contract calls, for your own transactions        |

## The short way

Backstub's own page makes the passkey, collects the refund, notifies the buyer and pays the fees.
Your app opens and refunds stubs. [Side B](https://vubui6667.github.io/backstub/example/) is a
working example on another website, in [one file](../example/app.mjs).

**1. In the browser**, once the buyer has paid, from a click on your own button:

```js
import { saveStub } from 'backstub/checkout';

const { key } = await saveStub({ name: 'Order 1042' }); // send it to your server
```

It opens Backstub's window, which shows the order's name and your website's address. It throws if
the buyer closes the window or the browser blocks it, so keep your button there.

**2. On your server**, look at the payment and open the stub:

```js
import { Asset, Keypair } from '@stellar/stellar-sdk';
import { backstub } from 'backstub';
import { notifyBuyer, stubLink } from 'backstub/checkout';

const stubs = backstub({
  contract: 'CBDP34FGDFJIB3DTXDX4U5F47REWHRDQO744TRULZO42S5KRVBUES4U4',
  shop: Keypair.fromSecret(process.env.SHOP_SECRET),
});
const paid = await stubs.received({
  payment, // the payment's transaction hash
  memo: order.memo, // the one you showed this buyer
  asset: new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'),
});
if (paid < order.price) throw new Error('Not paid yet'); // it's 0 when the memo is another one
const { stub } = await stubs.open({ order: payment, paid, key });
```

**Give each order its own memo, and check it.** Payments on Stellar are public. If your server takes
any transaction hash a browser sends, a stranger can send the hash of someone else's payment with
their own `key`, and that buyer's refund would go to the stranger. If you match payments another way, the
hash has to come from your own records and not from the browser. Take `key` only from the buyer who is
signed in to that order.

Save `stub` with the order, and put `stubLink(stub)` in the order confirmation.

**3. When you refund:**

```js
// Once, when someone decides on the refund. Save it before anything is sent.
const { refunded } = await stubs.read(stub);
await db.saveRefund({ id, stub, amount: 60_0000000n, refunded });

// This part is safe to run again, with the saved numbers.
await stubs.refund({ stub, amount, refunded });
await notifyBuyer(stub);
```

`refunded` is what was refunded before this one. It's how the contract tells a repeat from a second
refund. Don't read it again for a retry, or the same refund can be paid twice.

A repeat is refused with `AlreadyRefunded`. That says the total has moved, not who moved it, so check
before you mark this one as paid:

```js
const now = (await stubs.read(stub)).refunded;
const paid = now === refunded + amount; // this refund went through
```

Let each stub have one refund waiting at a time. If two people decide on one at once, only the first
goes through, and the second has to be decided again.

**4. When a buyer asks for a refund.** They can do it on their stub's page, or from a button in your app:

```js
import { requestRefund } from 'backstub/checkout';

await requestRefund({ stub, name: 'Order 1042' }); // in the browser, from a click
```

Your server reads the open requests, and refunds or declines them:

```js
const { requests, total } = await stubs.requests(); // [{ stub, amount, reason, note, … }]
await stubs.decline({ stub, answer: 'Please send a photo first.' });
```

The buyer's passkey signs each request. Only your shop's account can read them. A refund closes the
request by itself after `notifyBuyer(stub)`. `requests({ state: 'refunded' })` and `'declined'` list the older ones.

`shop` can also be a wallet: an object with `publicKey()`, an async `signTransaction(xdr)` that
gives back the signed XDR, and an async `signMessage(text)` for reading requests. The [Refund Desk](../web/desk.mjs) does that with the Varial extension.

## All of it yourself

The rest of this page is for an app that wants its own page for buyers.

### At checkout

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

### When the shop refunds

```js
const { refunded } = await shop.read(stub);
await shop.refund({ stub, amount: 60_0000000n, refunded });
```

Save `refunded` with the refund before you send it. If the answer gets lost, send the same call
again: a refund that already went through is refused with `AlreadyRefunded`.

### When the buyer collects

The server sends the browser what `shop.read(stub)` returns, with the BigInts as text.

```js
import { approve, collectMessage } from 'backstub/buyer';

const message = await collectMessage({
  contract,
  networkPassphrase,
  stub,
  nonce,
  to,
  amount, // the address and amount on the screen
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
