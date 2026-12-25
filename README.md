<img src="logo.svg" alt="Backstub" width="220">

# Backstub

**Crypto refunds that reach the buyer.**

About [70% of stablecoin checkout payments](https://www.prnewswire.com/news-releases/stablecoin-fees-could-add-10-to-a-20-purchase-research-finds-ahead-of-black-friday-302951697.html)
to Orbital's merchants came straight from exchange accounts in August to October 2026. Such a payment
comes from a wallet the exchange shares between thousands of customers, so a refund
sent back to it can get lost. Stripe's docs warn about it: ["If your customer paid from
an exchange or omnibus wallet, they might not be able to recover refunded
funds."](https://docs.stripe.com/payments/deposit-mode-stablecoin-payments)
That page is about Base, Tempo and Solana. Exchanges on Stellar share wallets the same way.

Payment services such as BitPay ask the buyer for an address by email when a refund comes up,
some with a login on top. The buyer then has to trust that nobody else is in that account, and
that nobody at the shop or the service changes the address. A stub has no address to change:
only the buyer's own device can pick one, and the contract checks it.

With Backstub, the shop refunds a **stub** instead of an address. The buyer saves the
stub at checkout with a fingerprint, face or device PIN. They need no wallet. When a
refund arrives, they choose where it goes and approve it on their device.

**[Try it](https://backstub.pages.dev)** · **[Demo video (1:52)](https://vubui6667.github.io/backstub/demo.mp4)**

It runs on Stellar's test network. The money isn't real.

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

You need Node 22.

```sh
cd app
npm install
npm start        # http://localhost:4180
```

The first start makes its own test accounts, which takes about half a minute. It uses the
contract at the address in [`app/contract.json`](app/contract.json). To deploy a contract of
your own you also need Rust and
[`stellar-cli`](https://developers.stellar.org/docs/tools/cli) 30:

```sh
cd contract && stellar contract build && cd ../app
npm run setup    # makes funded test accounts and deploys the contract
npm start
```

`npm run setup` writes the test accounts' secret keys to `app/.accounts.json`, which git
ignores.

### Put it online

It runs on Cloudflare's free plan. The page is a Pages site. The shop is a Worker with one
Durable Object, so its transactions wait in one line. For a copy of your own, change the
name `backstub` in `app/pages/wrangler.jsonc`, `app/worker/wrangler.jsonc` and `app/package.json`.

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
| Refund | `refund(stub_id, amount, refunded_before)`, as often as needed up to the order amount |

`refunded_before` is what the shop has refunded on this stub so far. If an answer gets lost, send
the same call again: the contract refuses a refund that already went through.

## Tests

```sh
cd contract && cargo test       # 27 contract tests
cd app && npm test              # talks to the server the way an attacker would
cd app && npm run test:browser  # whole journeys in Chromium, on testnet
```

The browser tests need Playwright. They cover the normal path, a connection lost while
the money is moving, a buyer who gives up half way, a stranger who tries to jam the
transfer, a refund made on another computer, two stubs in two tabs, and a lost first device.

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
- **An approval has no end date.** If the relay sits on one, it stays usable until the buyer
  approves something else on that stub. It still only pays the address and amount approved.
- **An exchange address without a memo is only caught if the account says it needs one**
  ([SEP-29](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0029.md)).
- **Nothing tells the buyer a refund has come in.** They see it when they open their stub.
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
| `video/` | The source of the demo video |

## The demo video

It is recorded on the live site, with real testnet transactions. `video/scenes.json` holds the
narration. You need ffmpeg, Python and Playwright.

```sh
cd video && npm install
python3 -m venv .venv && .venv/bin/pip install edge-tts
npm run voice     # the narration, with a Microsoft Edge voice
npm run record    # clicks through https://backstub.pages.dev and records it
npm run render    # out/backstub-demo-1080p.mp4
```

## License

[MIT](LICENSE)
