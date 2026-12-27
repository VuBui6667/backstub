// The two networks. The site works with test money. The same pages under /live/ work with real USDC,
// in small amounts, because the contract isn't audited. Each has a shop and a store of its own.
import place from './contract.json' with { type: 'json' };

export const TEST = {
  contract: place.contract,
  passphrase: 'Test SDF Network ; September 2015',
  rpc: 'https://soroban-testnet.stellar.org',
  horizon: 'https://horizon-testnet.stellar.org',
  issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  explorer: 'https://stellar.expert/explorer/testnet/tx/',
};
export const REAL = {
  live: true,
  cap: 20_0000000n, // the most that one order can be
  contract: place.live,
  passphrase: 'Public Global Stellar Network ; September 2015',
  rpc: 'https://mainnet.sorobanrpc.com',
  horizon: 'https://horizon.stellar.org',
  issuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
  explorer: 'https://stellar.expert/explorer/public/tx/',
};
/** Everything /live/ does, but with test money, so the tests can go through it. */
export const REHEARSAL = { ...TEST, live: true, cap: REAL.cap };
export const LIVE = process.env.LIVE_REHEARSAL ? REHEARSAL : REAL;

/** In a browser: the network of the page that's open, and where it keeps its things. */
export const NET = globalThis.location?.pathname.includes('/live/') ? LIVE : TEST;
export const ns = k => (NET.live ? k.replace(/^backstub-/, 'backstub-live-') : k);
