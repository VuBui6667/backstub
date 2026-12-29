<a href="https://vubui6667.github.io/backstub/"><img src="docs/video.jpg" alt="Try to steal this refund: the Backstub demo video, 2 minutes 23 seconds" width="100%"></a>

# Backstub

**When a buyer pays with stablecoins from an exchange account, a refund sent back to that address
can get lost. Backstub lets the shop refund a stub instead, and only the buyer's passkey decides where the money goes.**

**Who needs a stub?** Only buyers who pay from an exchange. Saving one is an extra tap at checkout. Everyone else pays, and gets refunds, as they do now.

[**Try it live**](https://backstub.pages.dev) · [See it in another app](https://vubui6667.github.io/backstub/example/) · [Open the Refund Desk](https://backstub.pages.dev/desk) · [Watch the video](https://vubui6667.github.io/backstub/) · [See the contract on Stellar](https://testnet.steexp.com/contract/CBDP34FGDFJIB3DTXDX4U5F47REWHRDQO744TRULZO42S5KRVBUES4U4) · [See a refund with its memo](https://testnet.steexp.com/tx/72dc500782caff6fe811d246a68ed8fded66d65a75566741e752d03e4b653828)

[![Tests](https://github.com/VuBui6667/backstub/actions/workflows/test.yml/badge.svg)](https://github.com/VuBui6667/backstub/actions/workflows/test.yml)

> **Tried twice with real money:** [USDC went from Binance to a stub and back to Binance](#tried-with-a-real-exchange), the second time through the Refund Desk. The demo on the home page runs on Stellar's test network, where the money isn't real. The contract has not been audited.

## Check it yourself in two minutes

1. [Open the demo](https://backstub.pages.dev) on a device with a fingerprint, face or PIN lock. You don't need a wallet.
2. Buy the lamp, save the stub, then refund it as the shop.
3. **Try to steal the refund, three ways.** Your browser runs each attack against the live contract, and the contract refuses it.
4. Collect the refund to an exchange account and follow the link to the payment on Stellar.

| | |
|---|---|
| **Real, on testnet** | The USDC payments, the contract, the passkey check, and the payment to the exchange with its memo |
| **Real, with real money** | [Two refunds, of 7 and 5 USDC](#tried-with-a-real-exchange), paid from Binance and credited back there |
| **Stand-ins** | In the demo, the exchange is a test account we control, and the shops are made up. The attacks are simulations on Stellar's public server, so no transaction is sent. |
| **Not done yet** | An audit, other exchanges, and real shops |

Built for Stellar Hacks: Full Orbit. Where to look for each thing it's judged on:

| | |
|---|---|
| **Working product** | [The contract pays a refund](https://testnet.steexp.com/tx/91c8b63d447c18f9023355063e8db9e1c478df06078f31f40c5967f2609ce514), and five seconds later [it arrives with its memo](https://testnet.steexp.com/tx/72dc500782caff6fe811d246a68ed8fded66d65a75566741e752d03e4b653828). [The Refund Desk](https://backstub.pages.dev/desk) works with real USDC, up to 20 an order, and has a test account one click away. With real money, [a refund reached Binance](https://steexp.com/tx/c93db843c481925ec80ae47a736a9026fde428a03c3afb2e2240faf469ca469f). |
| **Innovation** | [How a refund reaches an exchange](#how-a-refund-reaches-an-exchange) when a contract can't add a memo itself |
| **Market fit** | [Why refunds get lost](#why-refunds-get-lost), and [what shops do today](#why-not-just-ask-for-an-address) |
| **Code quality** | [The contract](contract/src/lib.rs), [its tests](contract/src/test.rs), and [browser tests of whole journeys](.github/workflows/test.yml) that run on testnet |

## Tried with a real exchange

Twice we sent real USDC through the contract on Stellar's main network, from Binance and back. The first time, on 26 December 2026,
we used [a small page of our own](mainnet). The second time, a day later, the whole order went through the [Refund Desk](https://backstub.pages.dev/desk):

| | First, 7 USDC | Refund Desk, 5 USDC |
|---|---|---|
| 1. Binance pays the shop | [payment](https://steexp.com/tx/60420225a707fd5b85d1e99ed7fc1ab935bc9a09037af77ae7a2b13bc9a10fbb) | [payment](https://steexp.com/tx/f4b031cecfe81b704d36f58f2b8992ee4df85448eb83158846b520f85d8833a5) |
| 2. The shop refunds the stub, and the contract holds it | [refund](https://steexp.com/tx/d018b48efaf7ea1ed9c80d32657e8e9d0c6b7e221c048868dc5eeec583f03d1c) | [refund](https://steexp.com/tx/248dc5b66b1d89b3fc8bef58391a0db3c574ee0b3c354083927a145915dbd8f1) |
| 3. A passkey approves, and the stub pays a one-time account | [collected](https://steexp.com/tx/17dcafbc81106fee625b10457d652ec42c87174870d0b1345de5d8d61de09b3b) | [collected](https://steexp.com/tx/71e81b39e2807cd83a77fab74811752f66c7a4e1129d84d23842e6f8449f01b7) |
| 4. Seconds later, it reaches Binance's deposit address with the memo | [arrived](https://steexp.com/tx/c93db843c481925ec80ae47a736a9026fde428a03c3afb2e2240faf469ca469f) | [arrived](https://steexp.com/tx/4ba2eb24c8aeb632dfdde682211ba1e7754210d241de5bb477603741c8828c6a) |

<img src="docs/binance.png" alt="Binance's deposit page: +7 USDC, completed, with the same transaction ID as the first refund's step 4" width="300">

Binance credited both to the account that paid. The picture shows the first one, under the same transaction ID as step 4. [The contract there](https://steexp.com/contract/CDKRWA335STEGQRDYN4P5XGY7CVCFIEYJQHUXDWDWXZRMRWBOWXPFB5T) has the same code as the one on testnet.

We played both the buyer and the shop, so this shows that it works, not that anyone needs it. From the payment to step 4, the second order took under three minutes. It cost the shop 0.08 XLM and our relay 0.001 XLM.

## Why refunds get lost

About [70% of stablecoin checkout payments](https://www.getorbital.com/stablecoin-exchange-withdrawal-fees)
to Orbital's merchants came straight from exchange accounts in August to October 2026. That covers all
the networks they take, not Stellar alone. Such a
payment comes from a wallet the exchange shares between thousands of customers, so nothing says
whose refund it is. Stripe's docs warn shops about it:

> "If your customer paid from an exchange or omnibus wallet, they might not be able to recover refunded funds."
> [Stripe](https://docs.stripe.com/payments/deposit-mode-stablecoin-payments), about Base, Tempo and Solana. Exchanges on Stellar share wallets the same way.

On Stellar, [Kraken](https://blog.kraken.com/product/new-features/usdc-deposits-and-withdrawals-now-available-on-stellar) and [Coinbase](https://stellar.org/blog/coinbase-integrates-with-usdc-on-stellar) both announced
USDC deposits and withdrawals, so a buyer can pay from there and get a refund there.

Payment services such as BitPay ask the buyer for an address by email, some with a login on top.
The buyer then has to trust that nobody else is in that account, and that nobody at the shop or
the service changes the address. A stub has no address to change.

### Why not just ask for an address?

| Instead of a stub | What goes wrong |
|---|---|
| Send the buyer a link to type an address into, as [BVNK](https://docs.bvnk.com/bvnk/use-cases/stablecoin-payments-for-platforms/auto-refund-payments/) does, or confirm it by email, as [CoinGate](https://coingate.com/blog/post/how-crypto-refunds-work) does | This is easier, and fine for many shops. But whoever gets the link, or into the inbox or the shop's back office, can put in an address of their own. A stub was locked to the buyer's device when they paid. |
| Remind the shop to ask, as [Tillstone](https://github.com/3emshh/tillstone), a BTCPay Server plugin for Stellar, does when a customer paid from an exchange | This stops refunds to the exchange's shared address. But the shop still types in the address, so whoever controls the shop's account or the buyer's inbox can choose it. |
| Refund the address that paid, and let the buyer ask the exchange for it | BVNK says the money lands in "the exchange's pooled account", and the buyer "must submit the transaction hash to their exchange". The buyer has to know that, and the exchange has to help. |
| Ask for a refund address at checkout, as in Circle's [Refund Protocol](https://www.circle.com/blog/refund-protocol-non-custodial-dispute-resolution-for-stablecoin-payments) | Circle says this "may be more difficult than it seems", because the customer may not have a wallet of their own. A passkey needs neither a wallet nor an address. |
| Send the refund to a passkey wallet, as the [Stellar Disbursement Platform](https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/embedded-wallets) can | Those wallets "cannot send directly to exchanges". A stub can, with the memo. |
| Send USDC in a link, as [Ramp Network](https://rampnetwork.com/blog/send-usdc-without-wallet-address) does on Stellar | The buyer has to install Ramp's app to take the money, and has 7 days. A stub opens in the browser and pays an exchange. |
| Use Stellar's claimable balances | They need the buyer's account up front, and an exchange customer doesn't have one. |

**Why a contract, and not a passkey check on the shop's server?** Because the server is what an
insider or an intruder gets into. Once a refund is on a stub, nobody who controls the shop, the
payment company or the relay can send it somewhere else. The most they can do is wait 90 days and
take it back. The page the buyer approves on still has to be honest, as [Limits](#limits) explains.

A stub is an extra tap for a refund most buyers will never need. That's why a shop would offer it only
to people who pay from an exchange.

## How it works

| 1. The buyer pays, then saves a stub | 2. The shop refunds the stub |
|---|---|
| <img src="docs/1-save.jpg" alt="The shop has been paid from an address that an exchange shares between its customers"> | <img src="docs/2-refund.jpg" alt="The shop types an amount and refunds the stub, with no address field"> |
| Paid in USDC from a test exchange. The stub takes a fingerprint, face or device PIN, no wallet, and no crypto for fees. | Nobody asks for an address, so there is none to get wrong. |
| **3. Nobody else can take it** | **4. The buyer collects** |
| <img src="docs/3-attack.jpg" alt="Three attacks, each refused by the contract"> | <img src="docs/4-collect.jpg" alt="The refund has arrived, with its deposit memo"> |
| Try it yourself in the demo. The contract refuses all three attacks. Your browser runs them as simulations on Stellar's public server. | To an exchange account with its deposit memo, or to their own wallet. |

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

The relay writes that payment down before the stub pays out, and keeps trying to send it for about a
week, even if the buyer has closed the page. The buyer's browser can also sign it again and finish it,
right then or on the next visit. A stranger can't jam it by sending money to the one-time
account: the payment and the closing are separate transactions. `node e2e.mjs dust` tries.

The contract can also pay a muxed `M…` address directly, in one step. That is Stellar's
own recommendation for contract accounts, but the exchange has to support it.
[`proof/`](proof) runs both routes on testnet and prints what the receiving side sees.

## Use it in your app

An app that takes USDC on Stellar can add Backstub with the [`backstub` package](app/sdk). It keeps its own
account and its own checkout. Backstub does the passkey, the page where buyers collect, their
notification and the network fees.

```js
// in the browser: Backstub's window opens, and the buyer saves a stub with their device
const { key } = await saveStub({ name: 'Order 1042' });

// on your server
const paid = await stubs.received({ payment, asset, memo }); // the memo you gave this order
const { stub } = await stubs.open({ order: payment, paid, key });
await stubs.refund({ stub, amount: 60_0000000n, refunded: 0n });
await notifyBuyer(stub);

// buyers can ask for a refund from your app or from their stub, and your server answers
await requestRefund({ stub }); // in the browser
const { requests } = await stubs.requests();
await stubs.decline({ stub, answer: 'Please send a photo first.' });
```

The buyer's passkey signs each request, so nobody else can send one. Only the seller's account can read
what they wrote.

**[Side B](https://vubui6667.github.io/backstub/example/)** is a made-up record store on another website that does exactly this.
It can show the code for each step, and its [source](app/example/app.mjs) is one file. The [guide](app/sdk) has the rest.

### No app? Use the Refund Desk

The [Refund Desk](https://backstub.pages.dev/desk) is for people who sell for USDC without an app of their own. They connect
a Stellar wallet and send each buyer a payment link. The buyer saves a stub, then pays from an exchange
with the address and memo on the page. The desk finds the payment on Stellar. It says when one came in short,
twice or without its memo. A payment that has already arrived can get a stub too.

Buyers can ask for a refund from their stub, and the seller refunds or declines it under Requests. A
refund takes an amount and one approval in the wallet. Backstub never holds their key. A test account is
one click away for trying it.

#### With real money

The desk opens on mainnet and takes real USDC. To look around with test money, press **Try it with test money**, or
open [the test desk](https://backstub.pages.dev/desk?test). An order can be up to 20 USDC, because the
contract isn't audited. The seller's wallet pays about 0.1 XLM to open a stub and refund it. Our relay pays when the
buyer collects, which costs it about 0.001 XLM.

The relay holds only a few XLM, so it has limits. It pays for at most 10 transactions a day on one stub, and lends XLM
to a one-time account only after the buyer's passkey has approved that refund. When it runs low, refunds wait on their
stubs. Real and test money have separate servers, keys and lists. [`net.mjs`](app/net.mjs) has both sets of addresses.

### Underneath

The shop makes two contract calls:

| When | Call |
|---|---|
| Checkout | `open(shop, order_hash, amount, buyer_key)` returns the stub ID |
| Refund | `refund(stub_id, amount, refunded_before)`, as often as needed up to the order amount |

The shop should see the payment arrive before it opens a stub. The demo pays from a test exchange,
with an order memo. `shop.mjs` finds that payment on Stellar, takes the amount from it, and uses
its transaction hash as `order_hash`. The contract allows one stub per order hash, so one payment
can't open two.

`refunded_before` is what the shop has refunded on this stub so far. If an answer gets lost, send
the same call again: the contract refuses a refund that already went through.

## How to run

**Without installing anything:** open [the live demo](https://backstub.pages.dev). It runs on Stellar's
test network with the contract above. [The test Refund Desk](https://backstub.pages.dev/desk?test) has a
test account one click away.

**On your own computer** you need Node 22:

```sh
cd app
npm install
npm start        # http://localhost:4180
```

The first start makes its own test accounts, which takes about half a minute. It uses the
contract at the address in [`app/contract.json`](app/contract.json). To deploy a contract of
your own you also need [Rust](https://rustup.rs) and
[`stellar-cli`](https://developers.stellar.org/docs/tools/cli) 30.1.0:

```sh
cd contract && stellar contract build && cd ../app
npm run setup    # makes funded test accounts and deploys the contract
npm start
```

**To check that the contract on Stellar is this code,** run `stellar contract build` in `contract/`.
It prints the hash of the contract, which should be
`a05cabdcfd3c2dc31854bb5c17c33bf6449ea400473877bfe9ad48fca8a82769`. Use Rust 1.97.0 and
`stellar-cli` 30.1.0, because both versions are written into the file and another one gives another
hash. With rustup, [`rust-toolchain.toml`](contract/rust-toolchain.toml) picks the right Rust.

`npm run setup` writes the test accounts' secret keys to `app/.accounts.json`, which git
ignores.


### Environment variables

`npm start` needs none. All of these are optional:

| Variable | Used by | What it does |
|---|---|---|
| `PORT` | `npm start` | The local server's port. Default `4180`. |
| `BACKSTUB_SEED` | The server and the Cloudflare Worker | The seed the shop's test accounts come from. Without it, the first start makes one and keeps it in `app/.seed.local`, which git ignores. It's a secret: `npm run launch` stores it on Cloudflare. Never commit it. |
| `BACKSTUB_URL` | `npm test`, `npm run test:browser` | Tests a server that is already running, such as `https://backstub.pages.dev/`, instead of starting one. |
| `LIVE_REHEARSAL` | `npm run build`, the browser tests | Set to `1` to run the real-money pages with test money. The tests do this. |
| `SHOTS` | The browser tests | A folder to save screenshots in. |
| `EXAMPLE_URL` | The browser tests | Tests [Side B](app/example) at this address instead of a local copy. |
| `CONTRACT`, `WASM` | [`proof/`](proof), [`mainnet/`](mainnet) | A contract ID to use, or the `.wasm` file to deploy. |

<details>
<summary><b>Put it online</b></summary>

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

</details>

## Tests

```sh
cd contract && cargo test       # 27 contract tests
cd app && npm test              # talks to the server the way an attacker would
cd app && npm run test:browser  # whole journeys in Chromium, on testnet
```

The browser tests need Playwright, once: `npm install --no-save playwright && npx playwright install chromium`.
They cover the normal path, a connection lost while the money is moving, a buyer who gives up half
way, a stranger who tries to jam the transfer, a refund made on another computer, two stubs in two
tabs, refunds that arrive while the buyer is collecting, two devices collecting at once, notifications,
a lost first device, an app on another website, refund requests, payments that arrive short, twice or without a memo,
and the Refund Desk with a test account and with a wallet. One goes through the pages for real money, on testnet.
The wallet there is a stand-in that speaks the Varial extension's messages. The server tests send a notification through Mozilla's real push service. GitHub runs all of them on every push.

## Limits

- **Not audited, and tried only twice with real money.** Both were [our own refunds to Binance](#tried-with-a-real-exchange). Other exchanges may credit a refund differently. The demo runs on testnet. The Refund Desk works with real money, up to 20 USDC an order.
  One physical phone has been through the whole journey. The tests use Chromium's virtual passkeys.
- **The page has to be honest.** A passkey prompt doesn't show the destination, so whoever
  controls the page could show one address and ask for a signature on another. For real use
  the page belongs on Backstub's domain, not on each shop's. That's why other apps open Backstub's
  window instead of asking for the passkey themselves.
- **The Refund Desk's link is worth guarding.** The first device to open it can save the stub, and
  Backstub's server passes that device's public key to the seller.
- **Backstub's server keeps the Refund Desk's order list and the buyers' requests.** Only the seller's
  account can read them through the site, but they aren't encrypted, so whoever runs the server could.
  The stubs themselves are on Stellar.
- **A payment link shows the seller's address, not a name anyone has checked.** The buyer has to trust whoever sent the link.
- **The Refund Desk has been through two full orders with the real Varial extension**, by hand, one on testnet and one with real money: a payment, a stub, a refund and collecting it. The automated tests use a stand-in.
- **Clearing the browser at the wrong moment can lose a refund.** For the few seconds it
  spends in the one-time account, only that browser has the key. The payment is already
  signed by then, and the relay keeps trying to send it for days. If the exchange's account stops taking USDC in
  those seconds, only the browser can sign a new one.
- **The shop can enrol the wrong device.** Someone at the checkout could save the stub with
  their own passkey. The buyer has to do it on a device of theirs.
- **The relay can stall.** It can't redirect a refund, but it can refuse to submit one.
  `collect` accepts a submission from anyone, though this demo only offers its own relay.
- **Passkeys can be added, not removed.** A stub holds up to three.
- **An approval has no end date.** If the relay sits on one, it stays usable until the buyer
  approves something else on that stub. It still only pays the address and amount approved.
- **An exchange address without a memo is only caught if the account says it needs one**
  ([SEP-29](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0029.md)).
- **Memos are sent as text.** An exchange that only accepts number or hash memos may not credit them.
  A deposit address that starts with M has the memo inside and needs none. Kraken gives those out for XLM.
- **A stranger can make the relay lend out XLM.** Each one-time account borrows about 1 XLM until it's closed,
  and stub IDs are public. The relay opens at most 60 an hour before a passkey has signed, for all stubs together.
  With real money it opens none before that.
- **The demo has no button for the 90-day return.** The Refund Desk shows one after 90 days, and nobody
  has been able to press it yet. `reclaim` is covered by the contract's tests.
- **Notifications are optional, and don't work everywhere.** The buyer can ask their device for one
  when a refund comes in. An iPhone only allows that for a page on its home screen. Without one, they
  see the refund when they open their stub.
- **The contract takes the shop's word for the payment.** The demo shop checks it on Stellar
  first, but the contract itself can't.
- **It can't** force a shop to refund, settle a dispute, stop staff moving the shop's other
  money, or recover money already sent to the wrong wallet.
- In the demo, any visitor can play the shop. A real shop's refund call would sit behind
  its own login.

## What comes next

The first customers would be payment companies that already take stablecoins for shops. They answer the "where is my refund" emails today, and one integration covers all their shops. Sellers without an app come second, through the Refund Desk.

On testnet, Backstub's relay pays the fees, about 0.12 XLM per stub. With real money, the seller pays to open and refund, and our relay pays for collecting. Later the payment company or seller would pay all of it, with a small fee per stub on top. The buyer would never pay. No company has agreed to this yet.

Before shops use it with real money: an audit of the contract, small refunds to real accounts at Kraken and Coinbase, as we did with Binance, to see how each credits them, then a pilot with one payment company.

## Layout

| Folder | What's in it |
|---|---|
| `contract/` | The Soroban contract and its tests |
| `app/` | The server, the demo buyer's browser code and the tests |
| `app/sdk/` | The package for other apps |
| `app/example/` | An app on another website that uses it |
| `app/web/` | The site's pages: the demo, the buyer's stub, paying and saving, and the Refund Desk |
| `mainnet/` | The page we used to try it with real money |
| `proof/` | The test of the two routes to an exchange |
| `video/` | The source of the demo video |
| `docs/` | The pictures on this page |

<details>
<summary><b>Make the demo video again</b></summary>

It is recorded on the live site, with real testnet transactions. `video/scenes.json` holds the
narration. You need ffmpeg, Python and Playwright.

```sh
cd video && npm install
python3 -m venv .venv && .venv/bin/pip install edge-tts
npm run voice     # the narration, with a Microsoft Edge voice
npm run record    # clicks through https://backstub.pages.dev and records it
npm run render    # out/backstub-demo-1080p.mp4
```

</details>

## License

[MIT](LICENSE)
