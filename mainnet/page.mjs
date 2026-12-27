// One round of Backstub with real money, in a small amount. The wallet's key stays in this browser.
import * as S from '@stellar/stellar-sdk';
import { backstub } from '../app/sdk/index.mjs';
import { createPasskey, approve, collectMessage } from '../app/sdk/buyer.mjs';
import { openAccount, onward } from '../app/sdk/exchange.mjs';

const TEST = new URLSearchParams(location.search).get('net') === 'test';
const C = TEST
  ? {
      net: S.Networks.TESTNET,
      rpc: 'https://soroban-testnet.stellar.org',
      hz: 'https://horizon-testnet.stellar.org',
      ex: 'testnet',
      usdc: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
    }
  : {
      net: S.Networks.PUBLIC,
      rpc: 'https://mainnet.sorobanrpc.com',
      hz: 'https://horizon.stellar.org',
      ex: 'public',
      usdc: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
    };
const WASM = 'a05cabdcfd3c2dc31854bb5c17c33bf6449ea400473877bfe9ad48fca8a82769';
const NEED = 27,
  CAP = 20_0000000n,
  MEMO = '2612';
const USDC = new S.Asset('USDC', C.usdc),
  rpc = new S.rpc.Server(C.rpc),
  horizon = new S.Horizon.Server(C.hz);
const K = 'backstub-mainnet-' + C.ex,
  $ = i => document.getElementById(i);
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha = async t =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', typeof t === 'string' ? new TextEncoder().encode(t) : t));
const esc = t => String(t ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const u = n => (n = String(BigInt(n)).padStart(8, '0')) && (n.slice(0, -7) + '.' + n.slice(-7)).replace(/\.?0+$/, '');
const dec = n => (n = String(BigInt(n)).padStart(8, '0')) && n.slice(0, -7) + '.' + n.slice(-7);
const units = t => {
  t = String(t).trim().replace(',', '.');
  if (!/^\d{1,9}(\.\d{1,7})?$/.test(t)) throw new Error('That isn’t an amount.');
  const [a, b = ''] = t.split('.');
  return BigInt(a + b.padEnd(7, '0'));
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

let st = JSON.parse(localStorage.getItem(K) || '{}'),
  acc = null,
  busy = '',
  err = '',
  form = {};
const save = p => {
  Object.assign(st, p);
  localStorage.setItem(K, JSON.stringify(st));
};
const me = () => S.Keypair.fromSecret(st.secret);
const hop = async () => S.Keypair.fromRawEd25519Seed(await sha(st.secret + ':one-time:' + (st.round ?? 0)));
const lib = () => backstub({ contract: st.contract, shop: me(), rpcUrl: C.rpc, networkPassphrase: C.net });
const load = a =>
  horizon.loadAccount(a).catch(e => {
    if (e?.response?.status === 404 || e?.name === 'NotFoundError') return null;
    throw new Error('Couldn’t read Stellar. Check your connection and try again.');
  });
const bal = (a, code = 'XLM') => {
  const b = a?.balances.find(b =>
    code === 'XLM' ? b.asset_type === 'native' : b.asset_code === 'USDC' && b.asset_issuer === C.usdc,
  );
  return b ? units(b.balance) : null;
};
const tx = (name, hash) => save({ tx: [...(st.tx ?? []), [name, hash]] });

async function settle(hash) {
  for (let i = 0; i < 90; i++) {
    const r = await rpc.getTransaction(hash).catch(() => ({}));
    if (r.status === 'SUCCESS') return r;
    if (r.status === 'FAILED') throw new Error('The transaction failed: ' + hash);
    await sleep(1000);
  }
  throw new Error('Stellar hasn’t answered. Wait a minute, then press it again.');
}
async function put(t) {
  const { hash, status, errorResult } = await rpc.sendTransaction(t);
  if (status === 'ERROR' || status === 'TRY_AGAIN_LATER')
    throw new Error('Stellar didn’t take the transaction: ' + (errorResult?.result?.type ?? status));
  await settle(hash);
  return hash;
}
/** Public servers sometimes answer with an old sequence number. The transaction is refused before it runs, so trying again is safe. */
async function again(f) {
  for (let n = 1; ; n++)
    try {
      return await f();
    } catch (e) {
      if (n === 8 || !/txBadSeq|txFeeBumpInnerFailed/.test(e.message)) throw e;
      await sleep(3000);
    }
}
/** `max` is the highest fee to accept, in XLM. */
const send = (ops, o) => again(() => sendOnce(ops, o));
async function sendOnce(ops, { max = 1, also = [], memo } = {}) {
  const k = me(),
    b = new S.TransactionBuilder(await rpc.getAccount(k.publicKey()), {
      fee: '100000',
      networkPassphrase: C.net,
    }).setTimeout(60);
  ops.forEach(o => b.addOperation(o));
  if (memo) b.addMemo(S.Memo.text(memo));
  let t = b.build();
  if (/invokeHostFunction/.test(t.operations[0].type)) t = await rpc.prepareTransaction(t);
  if (Number(t.fee) / 1e7 > max)
    throw new Error(`The fee is ${Number(t.fee) / 1e7} XLM, over the limit of ${max}. Stopped, nothing was spent.`);
  t.sign(k, ...also);
  return put(t);
}
async function bump(inner) {
  const t = S.TransactionBuilder.buildFeeBumpTransaction(me(), '100000', inner, C.net);
  t.sign(me());
  return again(() => put(t));
}

// ---- what each step does ----
const act = {
  make() {
    save({ secret: S.Keypair.random().secret() });
  },
  backup() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(st, null, 1)], { type: 'application/json' }));
    a.download = `backstub-${C.ex}-KEEP-SECRET.json`;
    a.click();
    save({ saved: 1 });
  },
  async contract() {
    if (!st.trust) {
      if (bal(acc, 'USDC') === null)
        tx('Set the account up for USDC', await send([S.Operation.changeTrust({ asset: USDC })]));
      save({ trust: 1 });
    }
    if (!st.up) {
      const wasm = new Uint8Array(await (await fetch('backstub.wasm')).arrayBuffer());
      if (hex(await sha(wasm)) !== WASM) throw new Error('This contract file isn’t the one that was tested.');
      tx('Upload the contract', await send([S.Operation.uploadContractWasm({ wasm })], { max: 22 }));
      save({ up: 1 });
    }
    const op = S.Operation.createCustomContract({
      address: S.Address.fromString(me().publicKey()),
      wasmHash: Uint8Array.from(WASM.match(/../g), x => parseInt(x, 16)),
      salt: await sha(st.secret + ':contract'),
      constructorArgs: [S.Address.fromString(USDC.contractId(C.net)).toScVal()],
    });
    const there = async id => {
      try {
        return (await tokenOf(id)) === USDC.contractId(C.net);
      } catch {
        return false;
      }
    };
    if (!(st.will && (await there(st.will)))) {
      const sim = await rpc.simulateTransaction(
        new S.TransactionBuilder(new S.Account(me().publicKey(), '0'), { fee: '100', networkPassphrase: C.net })
          .addOperation(op)
          .setTimeout(60)
          .build(),
      );
      if (sim.error) throw new Error(sim.error.slice(0, 200));
      save({ will: S.scValToNative(sim.result.retval) });
      tx('Create the contract', await send([op], { max: 3 }));
      if (!(await there(st.will))) throw new Error('The new contract can’t be read yet. Press it again.');
    }
    save({ contract: st.will });
  },
  async key() {
    save({ cred: await createPasskey({ name: 'Backstub, real money' }) });
  },
  async open() {
    const l = lib(),
      at = { order: st.pay.hash, paid: BigInt(st.pay.amount), key: st.cred.key };
    try {
      const r = await again(() => l.open(at));
      tx('Open the stub', r.hash);
      save({ stub: r.stub });
    } catch (e) {
      if (e.contract !== 'StubExists') throw e;
      save({ stub: await l.stubId(at.order) });
    }
  },
  async refund() {
    const n = units(form.amount ?? u(st.pay.amount)),
      s = await lib().read(st.stub);
    if (s.refunded > 0n) return save({ refunded: String(s.refunded) });
    if (n <= 0n || n > BigInt(st.pay.amount)) throw new Error('A refund can’t be more than what was paid.');
    if (n > CAP) throw new Error('This page is for small amounts, up to 20 USDC.');
    const r = await again(() => lib().refund({ stub: st.stub, amount: n, refunded: 0n }));
    tx('Refund the stub', r.hash);
    save({ refunded: String(n) });
  },
  async check() {
    const to = (form.to ?? '').trim(),
      memo = (form.memo ?? '').trim();
    await dest(to, memo, 'USDC');
    save({ to, memo });
  },
  edit() {
    form = { to: st.to, memo: st.memo };
    save({ to: null, memo: null });
  },
  async collect() {
    if (!$('sure')?.checked) throw new Error('Tick the box first.');
    await dest(st.to, st.memo, 'USDC');
    const l = lib(),
      h = await hop(),
      a = h.publicKey(),
      s = await l.read(st.stub),
      n = s.waiting;
    if (n > 0n) {
      // The passkey signs the one-time account's address. Its key comes from the wallet's key, so the money can still go on after the page was closed halfway.
      const sig = await approve(
        await collectMessage({
          contract: st.contract,
          networkPassphrase: C.net,
          stub: st.stub,
          nonce: s.nonce,
          to: a,
          amount: n,
        }),
        { keys: s.keys, passkeys: [st.cred] },
      );
      if (!(await load(a)))
        tx(
          'Open the one-time account',
          await send(openAccount({ relay: me().publicKey(), account: a, asset: USDC }), { also: [h] }),
        );
      const r = await again(() => l.collect({ stub: st.stub, to: a, amount: n, approval: sig }));
      tx('The contract pays', r.hash);
      save({ took: 1 });
    }
    await act.forward();
  },
  /** Sends what the one-time account holds on to the exchange. However often it runs, it pays once. */
  async forward() {
    const h = await hop();
    let a = await load(h.publicKey());
    // Horizon can be a few seconds behind the contract.
    for (let i = 0; i < 20 && !st.last && !(bal(a, 'USDC') > 0n); i++) {
      await sleep(1500);
      a = await load(h.publicKey());
    }
    if (!a) {
      if (!st.last)
        throw new Error('The one-time account isn’t there. Stop here and look at its transactions on Stellar.');
      return save({ done: 1 });
    }
    const n = bal(a, 'USDC') ?? 0n;
    if (!n && !st.last) save({ last: 'sent earlier' });
    const { pay, close } = onward({
      key: h,
      sequence: a.sequence,
      to: st.to,
      memo: st.memo,
      amount: n || undefined,
      asset: USDC,
      relay: me().publicKey(),
      networkPassphrase: C.net,
    });
    if (pay) {
      const hash = await bump(pay);
      tx('Reach the exchange, with the memo', hash);
      save({ last: hash });
      await bump(close);
    } else await bump(close);
    save({ done: 1 });
  },
  /** For when the exchange can't take it: brings the money back to this wallet. */
  async back() {
    const h = await hop(),
      a = await load(h.publicKey()),
      n = bal(a, 'USDC');
    if (!n) throw new Error('The one-time account holds nothing.');
    const { pay, close } = onward({
      key: h,
      sequence: a.sequence,
      to: me().publicKey(),
      amount: n,
      asset: USDC,
      relay: me().publicKey(),
      networkPassphrase: C.net,
    });
    tx('Back to this wallet', await bump(pay));
    await bump(close);
    save({ done: 1, home: 1 });
  },
  async sweep() {
    const to = (form.sto ?? '').trim(),
      memo = (form.smemo ?? '').trim(),
      code = form.scode ?? 'XLM';
    await dest(to, memo, code);
    const a = await load(me().publicKey()),
      n = code === 'USDC' ? bal(a, 'USDC') : bal(a) - BigInt(2 + a.subentry_count) * 5000000n - 2000000n;
    if (!n || n <= 0n) throw new Error('There is nothing left to send.');
    if (!confirm(`Send ${u(n)} ${code} to\n${to}\nmemo ${memo}?`)) return;
    tx(
      `Send the leftover ${code}`,
      await send(
        [S.Operation.payment({ destination: to, asset: code === 'USDC' ? USDC : S.Asset.native(), amount: dec(n) })],
        { memo },
      ),
    );
  },
};
const tokenOf = async id => {
  const r = await rpc.simulateTransaction(
    new S.TransactionBuilder(new S.Account(me().publicKey(), '0'), { fee: '100', networkPassphrase: C.net })
      .addOperation(new S.Contract(id).call('token'))
      .setTimeout(60)
      .build(),
  );
  if (r.error) throw new Error('none');
  return S.scValToNative(r.result.retval);
};
async function dest(to, memo, code) {
  if (!S.StrKey.isValidEd25519PublicKey(to))
    throw new Error('An address starts with G and has 56 characters. Copy it from the exchange again.');
  if (to === me().publicKey()) throw new Error('That is this page’s own wallet, not the exchange.');
  if (!memo || new TextEncoder().encode(memo).length > 28)
    throw new Error('It needs a memo of up to 28 characters. Without one the exchange can’t tell whose money it is.');
  const a = await load(to);
  if (!a) throw new Error('This address isn’t on Stellar. Check that you picked the Stellar network.');
  if (code === 'USDC' && bal(a, 'USDC') === null)
    throw new Error('This address can’t take USDC on Stellar. Pick USDC on the Stellar network at the exchange.');
}

// ---- what the page shows ----
async function watch() {
  if (!st.secret || busy) return;
  try {
    acc = await load(me().publicKey());
    if (st.contract && st.cred && !st.pay) {
      const r = await (
        await fetch(`${C.hz}/accounts/${me().publicKey()}/payments?order=desc&limit=50&join=transactions`)
      ).json();
      const l = (r._embedded?.records ?? []).filter(
        p =>
          p.type === 'payment' &&
          p.transaction_successful &&
          p.to === me().publicKey() &&
          p.asset_code === 'USDC' &&
          p.asset_issuer === C.usdc,
      );
      const p = l.find(p => p.transaction?.memo === MEMO) ?? l[0];
      if (p) {
        save({
          pay: {
            hash: p.transaction_hash,
            amount: String(units(p.amount)),
            from: p.from,
            memo: p.transaction?.memo ?? '',
          },
        });
        tx('The exchange pays the shop', p.transaction_hash);
      }
    }
  } catch (e) {
    console.warn(e.message);
  }
  draw();
}
const btn = (a, t, cls = '') =>
  `<button class="b ${cls}" data-a="${a}" ${busy ? 'disabled' : ''}>${busy === a ? 'Working, keep this page open…' : t}</button>`;
const copy = (l, v) =>
  `<div class="cp"><small>${l}</small><code>${esc(v)}</code><button data-c="${esc(v)}">Copy</button></div>`;
const inp = (id, l, v = '', x = '') =>
  `<label>${l}<input id="${id}" data-f="${id}" value="${esc(form[id] ?? v)}" autocomplete="off" spellcheck="false" ${x}></label>`;
function step() {
  if (!st.secret)
    return [
      1,
      'Make a wallet for this round',
      `<p>It pays the fees and plays the shop. Its key stays in this browser.</p><p>Use a normal window, not a private one, and do every step on this device.</p>${btn('make', 'Make the wallet')}<label>Or bring one back from its key file<input type="file" id="file" accept=".json"></label>`,
    ];
  const A = me().publicKey();
  if (!st.saved)
    return [
      1,
      'Save the key before you add money',
      `<p>Losing the key loses the money. Download this file and show it to nobody.</p>${btn('backup', 'Download the key file')}`,
    ];
  const x = bal(acc) ?? 0n;
  if (!st.contract)
    return x < BigInt(NEED) * 10000000n
      ? [
          2,
          'Add 30 XLM for the fees',
          `<p>Send <b>XLM</b> on the <b>Stellar</b> network to this address. It needs no memo.</p>${copy('XLM address', A)}<p class="w">It has ${u(x)} XLM and needs at least ${NEED}. This page checks by itself.</p>`,
        ]
      : [
          3,
          'Put the contract on ' + (TEST ? 'testnet' : 'mainnet'),
          `<p>The wallet has ${u(x)} XLM. This took about 16 XLM on 26 December 2026. It stops by itself if the fee is much higher.</p>${btn('contract', 'Put the contract up')}`,
        ];
  if (!st.cred)
    return [
      4,
      'Save a stub with a passkey',
      `<p>Now you’re the buyer. Only this passkey can collect from the stub.</p>${btn('key', 'Save the stub')}`,
    ];
  if (!st.pay)
    return [
      5,
      'Pay from an exchange',
      `<p>At the exchange, withdraw <b>USDC</b> on the <b>Stellar</b> network to this address and memo. About 6 USDC is enough. Don’t send more than 20.</p>${copy('USDC address', A)}${copy('Memo', MEMO)}<p class="w">Waiting for the payment. This page checks by itself.</p>`,
    ];
  if (!st.stub)
    return [
      6,
      'Open the stub for that payment',
      `<p><b>${u(st.pay.amount)} USDC</b> came from ${esc(st.pay.from.slice(0, 6))}…${esc(st.pay.from.slice(-4))}${st.pay.memo ? `, memo ${esc(st.pay.memo)}` : ''}.</p>${btn('open', 'Open the stub')}`,
    ];
  if (!st.refunded)
    return [
      7,
      'Refund the stub',
      `<p>Now you’re the shop. Refund at least the exchange’s minimum deposit.</p>${inp('amount', 'USDC to refund', u(st.pay.amount), 'inputmode="decimal"')}${btn('refund', 'Refund the stub')}`,
    ];
  if (st.took && !st.done)
    return [
      9,
      'Send it on to the exchange',
      `<p>The contract has paid, but the money is still in the one-time account. Pressing this twice still pays once.</p>${btn('forward', 'Send it on')}${btn('back', 'Bring it back to this wallet', 's')}`,
    ];
  if (!st.done && !st.to)
    return [
      8,
      'Choose where the money goes',
      `<p>At the exchange, open <b>Deposit</b>, then <b>USDC</b> on the <b>Stellar</b> network. Copy the address and the memo.</p>${inp('to', 'USDC deposit address')}${inp('memo', 'Memo')}${btn('check', 'Check it')}`,
    ];
  if (!st.done)
    return [
      9,
      'Look at it once more',
      `<p>One wrong character can lose the money. Compare each line with the exchange’s page.</p><dl><dt>Send</dt><dd>${u(st.refunded)} USDC</dd><dt>To</dt><dd><code>${esc(st.to)}</code></dd><dt>Memo</dt><dd><code>${esc(st.memo)}</code></dd></dl><label class="ck"><input type="checkbox" id="sure"> I compared the address and memo</label>${btn('collect', 'Approve and send')}${btn('edit', 'Change the address', 's')}`,
    ];
  return [
    10,
    st.home ? 'The money is back in this wallet' : 'Sent to the exchange',
    `<p>${st.home ? '' : 'Look for it in the exchange’s deposit history.'}</p><button class="b" data-c="${esc((st.contract ? 'Contract: ' + st.contract + '\n' : '') + (st.tx ?? []).map(t => t.join(': ')).join('\n'))}">Copy the list of transactions</button><h3>Send the leftovers back</h3><p>${u(bal(acc) ?? 0n)} XLM and ${u(bal(acc, 'USDC') ?? 0n)} USDC are left. Each has a deposit address of its own.</p><label>Asset<select id="scode" data-f="scode"><option ${form.scode !== 'USDC' ? 'selected' : ''}>XLM</option><option ${form.scode === 'USDC' ? 'selected' : ''}>USDC</option></select></label>${inp('sto', 'Deposit address')}${inp('smemo', 'Memo')}${btn('sweep', 'Send it back', 's')}`,
  ];
}
let last = '';
function draw() {
  const [n, h, body] = step();
  const html = `<div class="net ${TEST ? 't' : ''}">${TEST ? 'TESTNET, not real money' : 'REAL MONEY. The contract is not audited, so use a small amount'}</div><p class="n">Step ${n} of 10</p><h1>${h}</h1>${body}${err ? `<p class="err" role="alert">${esc(err)}</p>` : ''}${st.tx?.length ? `<h3>Done so far</h3><ul>${st.tx.map(([t, x]) => `<li>${esc(t)} <a href="https://${TEST ? 'testnet.' : ''}steexp.com/tx/${x}" target="_blank" rel="noopener">see it</a></li>`).join('')}</ul>` : ''}${st.saved ? `<button class="l" data-a="backup">Download the key file again</button>` : ''}`;
  if (html === last) return;
  const at = document.activeElement?.id,
    a = document.activeElement?.selectionStart,
    z = document.activeElement?.selectionEnd,
    ck = $('sure')?.checked;
  $('a').innerHTML = last = html;
  if (ck && $('sure')) $('sure').checked = true;
  if (at && $(at)) {
    $(at).focus();
    try {
      $(at).setSelectionRange(a, z);
    } catch {}
  }
}
addEventListener('change', async e => {
  if (e.target.id !== 'file' || st.secret) return;
  try {
    const o = JSON.parse(await e.target.files[0].text());
    S.Keypair.fromSecret(o.secret);
    save(o);
    err = '';
  } catch {
    err = 'That isn’t a key file from this page.';
  }
  draw();
  watch();
});
addEventListener('input', e => {
  if (e.target.dataset.f) form[e.target.dataset.f] = e.target.value;
});
addEventListener('click', async e => {
  const c = e.target.closest('[data-c]'),
    b = e.target.closest('[data-a]');
  if (c) {
    await navigator.clipboard.writeText(c.dataset.c);
    const t = c.textContent;
    c.textContent = 'Copied';
    setTimeout(() => (c.textContent = t), 1200);
    return;
  }
  if (!b || busy) return;
  const sure = $('sure')?.checked,
    a = b.dataset.a;
  err = '';
  busy = a;
  draw();
  if (sure && $('sure')) $('sure').checked = true;
  try {
    await act[a]();
  } catch (x) {
    err = x.message;
  }
  busy = '';
  draw();
  watch();
});
addEventListener('beforeunload', e => {
  if (busy) e.preventDefault();
});
// Two tabs would get in each other's way.
navigator.locks.request(K, { ifAvailable: true }, async l => {
  if (!l) return void ($('a').innerHTML = '<h1>This page is open in another tab</h1><p>Go on there.</p>');
  draw();
  watch();
  setInterval(watch, 5000);
  return new Promise(() => {});
});
