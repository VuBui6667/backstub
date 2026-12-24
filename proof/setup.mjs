// Test accounts: a shop holding testnet USDC, a relay that pays fees, and a
// stand-in for an exchange's shared deposit address.
import fs from 'fs';
import { S, USDC, fund, classic, horizon } from './lib.mjs';
const [shop, relay, exchange] = [0, 1, 2].map(() => S.Keypair.random());
await fund(shop, relay, exchange);
const trust = S.Operation.changeTrust({ asset: USDC });
await Promise.all([
  classic(shop, [trust, S.Operation.pathPaymentStrictReceive({ sendAsset: S.Asset.native(), sendMax: '9000', destination: shop.publicKey(), destAsset: USDC, destAmount: '500', path: [] })]),
  classic(exchange, [trust]),
]);
fs.writeFileSync('.testnet.json', JSON.stringify({ shop: shop.secret(), relay: relay.secret(), exchange: exchange.secret() }, null, 1), { mode: 0o600 });
console.log('shop', shop.publicKey(), (await horizon.loadAccount(shop.publicKey())).balances.map(b => b.balance + ' ' + (b.asset_code ?? 'XLM')).join(', '));
console.log('exchange stand-in', exchange.publicKey());
