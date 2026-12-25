<img src="logo.svg" alt="Backstub" width="220">

# Backstub

**Crypto refunds that reach the buyer.**

Plenty of people pay with stablecoins straight from an exchange account. The payment
comes from a wallet the exchange shares between thousands of customers, so a refund
sent back to it can get lost. Stripe's docs warn about it: ["If your customer paid from
an exchange or omnibus wallet, they might not be able to recover refunded
funds."](https://docs.stripe.com/payments/deposit-mode-stablecoin-payments)

Some payment services email the buyer a link to type an address into. That works until
someone else opens the email, or someone at the shop changes the address.

With Backstub, the shop refunds a **stub** instead of an address. The buyer saves the
stub at checkout with a fingerprint, face or device PIN. They need no wallet. When a
refund arrives, they choose where it goes and approve it on their device.

**[Try it](https://backstub.pages.dev).** It runs on Stellar's test network. The money isn't real.

## The rules

A [Soroban contract](contract/src/lib.rs) enforces them. It has no admin and no upgrade
function.

1. **Only the buyer picks the destination.** Their passkey signs the exact address
   the contract pays, and the amount. A refund to an exchange takes one more step, described below.
2. **Never more than was paid.** Partial refunds add up, and the total stops at the order amount.
3. **Each refund is collected once.** Every signature works for one stub, one time.

If nobody collects a refund for 90 days, the shop can take it back. Without that, the
money would be stuck for good when a buyer loses every device.

## How a refund reaches an exchange

Exchanges tell customers apart by a memo on the payment, and a contract can't write one.
So the money takes two hops:

```mermaid
sequenceDiagram
    participant B as Buyer's browser
    participant R as Relay (pays fees)
    participant C as Backstub contract
    participant O as One-time account
    participant X as Exchange
    B->>B: Passkey approves a one-time account
    R->>O: Opens it (its key stays in the browser)
    B->>B: Its key signs "all of it to the exchange, with this memo", then "close"
    B->>R: Both signatures
    R->>C: collect
    C->>O: USDC
    R->>O: Submits the signed payment
    O->>X: USDC with memo, then the account closes
```

On this route the passkey signs the one-time account, and that account's key signs the
exchange address and memo. Both happen in the buyer's browser. The second payment is signed
before the stub pays out and never expires, so the relay can finish the trip but can't
change where it goes. To an exchange it is an ordinary USDC payment with a memo.

If something fails half way, the buyer's browser signs the payment again and finishes it,
right then or on the next visit. A stranger can't jam it by sending money to the one-time
account: the payment and the closing are separate transactions. `node e2e.mjs dust` tries.

The contract can also pay a muxed `M…` address directly, in one step. That is Stellar's
own recommendation for contract accounts, but the exchange has to support it.
[`proof/`](proof) runs both routes on testnet and prints what the receiving side sees.

## Try it

You need Node 22. The contract is already deployed, at the address in
[`app/contract.json`](app/contract.json). To run your own copy you also need Rust and
[`stellar-cli`](https://developers.stellar.org/docs/tools/cli) 30.

```sh
cd contract && stellar contract build && cd ../app
npm install
npm run setup    # makes funded test accounts and deploys the contract
npm start        # http://localhost:4180
```

`npm run setup` writes the test accounts' secret keys to `app/.accounts.json`, which git
ignores.

### Put it online

It runs on Cloudflare's free plan. The page is a Pages site. The shop is a Worker with one
Durable Object, so its transactions wait in one line. Change the name `backstub` in
`app/pages/wrangler.jsonc`, `app/worker/wrangler.jsonc` and `app/package.json` for a copy
of your own.

```sh
cd app
npm install
npx wrangler login   # once
npm run launch
```

`npm run launch` makes a random seed in `app/.seed`, funds the test accounts that come from
it, stores the seed as a secret on Cloudflare and puts both parts online. After that,
`npm run deploy` is enough for a change.

## Use it from a shop

The shop makes two contract calls. [`app/shop.mjs`](app/shop.mjs) shows both.

| When | Call |
|---|---|
| Checkout | `open(shop, order_hash, amount, buyer_key)` returns the stub ID |
| Refund | `refund(stub_id, amount)`, as often as needed up to the order amount |

The contract pays every `refund` it gets, up to the order amount. If an answer gets lost,
read the stub before you ask again, as `shop.mjs` does.

## Tests

```sh
cd contract && cargo test       # 26 contract tests
cd app && npm test              # talks to the server the way an attacker would
cd app && npm run test:browser  # whole journeys in Chromium, on testnet
```

The browser tests need Playwright. They cover the normal path, a connection lost while
the money is moving, a buyer who gives up half way, a stranger who tries to jam the
transfer, and a lost first device.

## Limits

- **Not audited, and testnet only.** It has not been tried with a real exchange, or with
  passkeys on physical devices. The tests use Chromium's virtual ones.
- **The page has to be honest.** A passkey prompt doesn't show the destination, so whoever
  controls the page could show one address and ask for a signature on another. For real use
  the page belongs on Backstub's domain, not on each shop's.
- **Clearing the browser at the wrong moment can lose a refund.** For the few seconds it
  spends in the one-time account, only that browser has the key. The payment is already
  signed and with the relay by then, so both would have to fail.
- **The shop can enrol the wrong device.** Someone at the checkout could save the stub with
  their own passkey. The buyer has to do it on a device of theirs.
- **The relay can stall.** It can't redirect a refund, but it can refuse to submit one.
  `collect` accepts a submission from anyone, though this demo only offers its own relay.
- **Passkeys can be added, not removed.** A stub holds up to three.
- **The shop declares the order amount.** The contract can't see the original payment.
- **It can't** force a shop to refund, settle a dispute, stop staff moving the shop's other
  money, or recover money already sent to the wrong wallet.
- In the demo, any visitor can play the shop. A real shop's refund call would sit behind
  its own login.

## Layout

| Folder | What's in it |
|---|---|
| `contract/` | The Soroban contract and its tests |
| `app/` | The demo: page, buyer's browser code, shop server |
| `proof/` | The test of the two routes to an exchange |

[MIT](LICENSE)
