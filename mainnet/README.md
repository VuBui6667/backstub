# One round with real money

The page we used to [send 7 USDC from Binance to a stub and back](../README.md#tried-with-a-real-exchange).
It puts the contract on Stellar's main network, then lets one person play the shop and the buyer.
Ours was in Vietnamese. This is the same code, translated.

It is a test tool, not a product. **The contract is not audited, so use a small amount.**
The page won't refund more than 20 USDC.

```sh
(cd ../contract && stellar contract build)   # stellar-cli 30.1.0
(cd ../app && npm ci)
node build.mjs
node test.mjs     # the whole round on testnet. Needs Playwright.
```

Serve `dist/` and open it. Add `?net=test` to use testnet, where the money isn't real.

- **The wallet's key stays in the browser.** The page asks you to save it to a file before you add money.
- **The page only accepts the contract we tested,** by its hash.
- **Closing the page halfway is safe.** It picks up where it stopped, and pays the exchange once.
