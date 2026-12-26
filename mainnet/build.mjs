// Makes dist/: the page, its code, the contract, and the headers it should be served with.
//   (cd ../contract && stellar contract build) && (cd ../app && npm ci) && node build.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { build } = createRequire(new URL('../app/', import.meta.url))('esbuild');
process.chdir(new URL('.', import.meta.url).pathname);
fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist');
await build({
  entryPoints: ['page.mjs'],
  bundle: true,
  minify: true,
  format: 'esm',
  outfile: 'dist/page.js',
  nodePaths: ['../app/node_modules'],
});
fs.copyFileSync('index.html', 'dist/index.html');
fs.copyFileSync(process.env.WASM ?? '../contract/target/wasm32v1-none/release/backstub.wasm', 'dist/backstub.wasm');
const talksTo = ['https://mainnet.sorobanrpc.com', 'https://horizon.stellar.org'];
const onTestnet = ['https://soroban-testnet.stellar.org', 'https://horizon-testnet.stellar.org'];
fs.writeFileSync(
  'dist/_headers',
  `/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self' ${[...talksTo, ...onTestnet].join(' ')}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  X-Robots-Tag: noindex
`,
);
