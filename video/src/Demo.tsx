import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, Easing, Html5Audio, Img, interpolate, OffthreadVideo, Sequence, staticFile, useCurrentFrame } from 'remotion';
import voice from './voice.json';
import rec from './rec.json';
import tx from './tx.json';

const FPS = 30, LEAD = 8;
type Cue = { text: string; start: number; end: number; words: [string, number][] };
const V = voice as unknown as Record<string, { seconds: number; cues: Cue[] }>;
const C = { bg: '#e8e5df', card: '#f8f6f3', soft: '#dcd8d0', ink: '#121211', mute: '#5d5a54', line: '#cbc5ba', act: '#2138e6', lamp: '#e8743a', bad: '#a8201a', ok: '#176238' };
const ORDER = ['hook', 'stat', 'pay', 'save', 'refund', 'attack', 'collect', 'proof', 'link', 'how', 'who', 'outro'];
/** Seconds each scene stays after its last word. */
const TAIL: Record<string, number> = { collect: 2.2, proof: 1.4, outro: 3.2, how: 0.9 };
const len = (id: string) => LEAD + Math.ceil((V[id].seconds + (TAIL[id] ?? 0.35)) * FPS);
export const total = ORDER.reduce((n, id) => n + len(id), 0);

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const, ease = Easing.bezier(0.3, 0, 0.1, 1);
/** Seconds on the voice's clock. */
const useT = () => (useCurrentFrame() - LEAD) / FPS;
const on = (t: number, at: number, d = 0.45) => interpolate(t, [at, at + d], [0, 1], { ...clamp, easing: ease });
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const show = (t: number, at: number): CSSProperties => ({ opacity: on(t, at, 0.35), translate: `0 ${Math.round((1 - on(t, at)) * 18)}px` });
const sans = 'Geist, sans-serif', mono = '"Geist Mono", monospace';
const box = (x: number, y: number, w: number, h?: number): CSSProperties => ({ position: 'absolute', left: x, top: y, width: w, height: h });
const head: CSSProperties = { fontSize: 96, fontWeight: 600, letterSpacing: -4, lineHeight: 1.03 };

// ---------- the live site ----------
/** A stretch of the recording (its own seconds) that starts when the voice's clock reads `at`. */
type Part = { from: number; at: number };
/** The camera: how far in, and which point of the 1280 by 720 page is in the middle. */
type Look = { at: number; s: number; x: number; y: number };
const WIDE = { s: 1, x: 640, y: 360 }, E = rec.ev;
const LIVE: Record<string, { parts: Part[]; looks: Look[] }> = {
  pay: {
    parts: [{ from: E.pay - 4.2, at: -0.3 }, { from: E.paid - 0.2, at: 5.7 }],
    looks: [{ at: 2.2, s: 1.3, x: 500, y: 330 }, { at: 9.0, ...WIDE }],
  },
  save: {
    parts: [{ from: E.save - 1.3, at: -0.3 }, { from: E.saved - 0.2, at: 5.1 }],
    looks: [{ at: 1.1, s: 1.5, x: 640, y: 360 }, { at: 5.0, ...WIDE }],
  },
  refund: {
    parts: [{ from: E.refund - 2.5, at: -0.3 }, { from: E.refunded - 0.2, at: 3.0 }],
    looks: [{ at: 0.3, s: 1.3, x: 500, y: 350 }, { at: 2.9, ...WIDE }],
  },
  attack: { parts: [{ from: E.nv - 2.3, at: -0.3 }], looks: [{ at: 0.5, s: 1.4, x: 460, y: 425 }, { at: 7.4, ...WIDE }] },
  collect: {
    parts: [{ from: E.toCollect - 1.1, at: -0.3 }, { from: E.done - 0.2, at: E.approve - E.toCollect + 1.7 }],
    looks: [{ at: 0.9, s: 1.4, x: 470, y: 380 }, { at: E.sheet2 - E.toCollect + 0.7, s: 1.5, x: 640, y: 360 }, { at: E.approve - E.toCollect + 1.6, ...WIDE }],
  },
};
/** When a stretch ends, in the recording's seconds. */
const endOf = (id: string, i: number) => { const p = LIVE[id].parts, b = p[i + 1]?.at ?? len(id) / FPS - LEAD / FPS; return p[i].from + b - p[i].at; };
// Nothing may be shown twice: every stretch starts after the one before it, across scenes too.
let seen = 0;
for (const id of Object.keys(LIVE)) LIVE[id].parts.forEach((p, i) => { if (p.from < seen - 0.02) throw new Error(`${id} part ${i} repeats ${(seen - p.from).toFixed(2)} s`); seen = endOf(id, i); });
/** Where the pointer is at a second of the recording. It takes 0.45 s to reach each button. */
const pointer = (s: number) => rec.clicks.reduce((p, c) => { const k = interpolate(s, [E[c.name as keyof typeof E] - 0.6, E[c.name as keyof typeof E] - 0.15], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) }); return { x: mix(p.x, c.x, k), y: mix(p.y, c.y, k), down: p.down || Math.abs(s - E[c.name as keyof typeof E] - 0.03) < 0.09 }; }, { x: 700, y: 560, down: false });
const ST = { x: 160, y: 36, w: 1600, h: 900 };
function Live({ id }: { id: string }) {
  const t = useT(), { parts, looks } = LIVE[id];
  const part = [...parts].reverse().find((p) => t >= p.at) ?? parts[0], hand = pointer(part.from + t - part.at);
  let cam = WIDE;
  for (const l of looks) { const k = on(t, l.at, 0.8); cam = { s: mix(cam.s, l.s, k), x: mix(cam.x, l.x, k), y: mix(cam.y, l.y, k) }; }
  const k = (ST.w / 1280) * cam.s, vw = 1280 / cam.s, vh = 720 / cam.s;
  const x = Math.min(Math.max(cam.x - vw / 2, 0), 1280 - vw), y = Math.min(Math.max(cam.y - vh / 2, 0), 720 - vh);
  const f = (s: number) => Math.max(0, Math.round(s * FPS) + LEAD);
  return (
    <AbsoluteFill style={{ background: C.act }}>
      <div style={{ ...box(ST.x, ST.y, ST.w, ST.h), borderRadius: 20, overflow: 'hidden', background: C.bg }}>
        <div style={{ ...box(0, 0, 1280, 720), transformOrigin: '0 0', transform: `scale(${k}) translate(${-x}px,${-y}px)` }}>
          {parts.map((p, i) => (
            <Sequence key={i} from={f(p.at)} durationInFrames={(parts[i + 1] ? f(parts[i + 1].at) : len(id)) - f(p.at)} layout="none">
              <OffthreadVideo src={staticFile('rec/all.mp4')} trimBefore={Math.round(p.from * FPS)} muted style={{ width: 1280, height: 720, display: 'block' }} />
            </Sequence>
          ))}
          <svg viewBox="0 0 24 24" width={26} height={26} style={{ position: 'absolute', left: hand.x - 5, top: hand.y - 3, transformOrigin: '5px 3px', scale: hand.down ? '0.84' : '1', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.35))' }}><path d="M5 2.500l14 9.200-6.300 1.200 3.600 6.900-2.900 1.500-3.600-7L5 18.700z" fill="#111" stroke="#fff" strokeWidth="1.400" strokeLinejoin="round" /></svg>
        </div>
      </div>
      <div style={{ ...box(ST.x, 1034, ST.w), textAlign: 'right', fontSize: 22, color: '#c3caff' }}>Recorded on backstub.pages.dev. Waiting times are cut.</div>
    </AbsoluteFill>
  );
}

// ---------- captions ----------
function Captions({ id }: { id: string }) {
  const t = useT(), live = !!LIVE[id];
  const lines = V[id].cues.flatMap((c, i, all) => {
    const words = c.text.split(' '), n = Math.ceil(c.text.length / 66), end = all[i + 1]?.start ?? c.end + 0.5, out: { text: string; from: number; to: number }[] = [];
    if (n < 2 || words.length !== c.words.length) return [{ text: c.text, from: c.start, to: end }];
    // Break a long sentence near its middle, after a comma when there is one close by.
    let best = 1, low = 1e9;
    for (let j = 1; j < words.length; j++) {
      const d = Math.abs(words.slice(0, j).join(' ').length - c.text.length / 2) - (/,$/.test(words[j - 1]) ? 14 : 0) + (/^(a|an|the|of|to|and)$/i.test(words[j - 1]) ? 12 : 0);
      if (d < low) { low = d; best = j; }
    }
    out.push({ text: words.slice(0, best).join(' '), from: c.start, to: c.words[best][1] }, { text: words.slice(best).join(' '), from: c.words[best][1], to: end });
    return out;
  });
  const now = lines.find((l) => t >= l.from - 0.08 && t < l.to - 0.08);
  return now ? <div style={{ ...box(0, 948, 1920, 120), display: 'grid', placeItems: 'center', fontSize: 42, fontWeight: 500, letterSpacing: -0.8, color: live ? '#fff' : C.ink }}>{now.text}</div> : null;
}

// ---------- drawn scenes ----------
const Card = ({ children, bg = C.bg }: { children: ReactNode; bg?: string }) => <AbsoluteFill style={{ background: bg }}>{children}</AbsoluteFill>;
const Zig = ({ w }: { w: number }) => <svg width={w} height={14} viewBox={`0 0 ${w} 14`} style={{ display: 'block' }}><path fill="#fff" d={`M0 0H${w}V0${Array.from({ length: Math.round(w / 20) }, (_, i) => `L${w - i * 20 - 10} 13L${w - i * 20 - 20} 0`).join('')}Z`} /></svg>;

function Hook() {
  const t = useT(), c = V.hook.cues.map((x) => x.start), move = on(t, c[2] - 0.2, 0.8), go = on(t, c[2] + 0.7, 1.3), lost = on(t, c[4], 0.6);
  const cols = 14, rows = 8, cell = 58, gx = 920, gy = 262, mine = { c: 4, r: 4 };
  const from = { x: 640, y: 640 }, to = { x: gx + 406, y: gy + 232 };
  return (
    <Card>
      <div style={{ ...box(144, 330, 800), ...head, opacity: 1 - on(t, c[2] - 0.5, 0.3) }}>
        <div style={show(t, 0)}>You paid from<br />your exchange.</div>
        <div style={{ ...show(t, c[1]), color: C.act, marginTop: 26 }}>Then you<br />sent it back.</div>
      </div>
      <div style={{ ...box(1180, 150, 500), transformOrigin: '0 0', transform: `translate(${mix(0, -1036, move)}px, ${mix(0, 60, move)}px)`, filter: 'drop-shadow(0 24px 34px rgba(60,50,35,.2))' }}>
        <div style={{ background: '#fff', padding: 34, fontFamily: mono, fontSize: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, marginBottom: 24 }}><span>Lumen Goods</span><span>Order 1042</span></div>
          <div style={{ position: 'relative' }}>
            <Img src={staticFile('lamp.svg')} style={{ width: 432, height: 270, display: 'block', objectFit: 'cover' }} />
            <div style={{ position: 'absolute', right: 14, top: 18, border: `4px solid ${C.act}`, color: C.act, background: '#fff', padding: '6px 14px', fontWeight: 700, rotate: '6deg', scale: String(mix(1.5, 1, on(t, c[1] + 0.5, 0.25))), opacity: on(t, c[1] + 0.5, 0.12) }}>Returned</div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '24px 0', borderBottom: '2px dashed #bbb' }}><span>Dome table lamp</span><span>120.00</span></div>
          <div style={{ padding: '20px 0 26px' }}>Paid from an exchange account</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'end' }}><span>USDC paid</span><span style={{ fontSize: 54, fontWeight: 700, letterSpacing: -3, lineHeight: 0.8 }}>120.00</span></div>
        </div>
        <Zig w={500} />
      </div>
      <div style={{ ...show(t, c[2] + 0.2) }}>
        <div style={{ ...box(gx - 44, 130, 900, 760), background: C.card, borderRadius: 28 }} />
        <div style={{ ...box(gx, 166, 812), display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}><span style={{ fontSize: 40, fontWeight: 600, letterSpacing: -1.2 }}>{t < c[3] - 0.1 ? 'The address that paid' : 'The exchange’s shared wallet'}</span></div>
        {Array.from({ length: cols * rows }, (_, i) => {
          const x = i % cols, y = Math.floor(i / cols), k = on(t, c[3] + 0.9 + (x + y) * 0.03, 0.25);
          return <svg key={i} viewBox="0 0 24 24" width={34} height={34} style={{ ...box(gx + x * cell + 10, gy + y * cell + 6, 34, 34), opacity: k * (x === mine.c && y === mine.r ? 1 : mix(1, 0.75, lost)) }}><circle cx="12" cy="7.5" r="5" fill={x === mine.c && y === mine.r ? C.lamp : '#b9b2a5'} /><path d="M2 23c0-6 4.500-9 10-9s10 3 10 9z" fill={x === mine.c && y === mine.r ? C.lamp : '#b9b2a5'} /></svg>;
        })}
        <div style={{ ...box(gx + mine.c * cell - 14, gy + mine.r * cell + 50, 90), textAlign: 'center', fontSize: 26, fontWeight: 600, color: C.lamp, background: C.card, opacity: on(t, c[4] - 0.3, 0.3) }}>You</div>
        <div style={{ ...box(gx, 766, 812), fontSize: 44, fontWeight: 600, letterSpacing: -1.4, ...show(t, c[4] + 0.6) }}>Whose refund is this?</div>
      </div>
      <div style={{ ...box(mix(from.x, to.x, go) - 120, mix(from.y, to.y, go) - 40, 240, 80), borderRadius: 40, background: C.act, color: '#fff', display: 'grid', placeItems: 'center', fontFamily: mono, fontSize: 30, fontWeight: 600, opacity: on(t, c[2] + 0.5, 0.2), boxShadow: '0 10px 26px rgba(33,56,230,.35)' }}>120 USDC</div>
    </Card>
  );
}

function Stat() {
  const t = useT(), c = V.stat.cues.map((x) => x.start), k = on(t, c[0] + 1.4, 1.1), q = on(t, c[1] - 0.35, 0.5);
  return (
    <Card>
      <div style={{ position: 'absolute', inset: 0, opacity: 1 - q }}>
        <div style={{ ...box(144, 120, 1000), fontSize: 330, fontWeight: 650, letterSpacing: -22, lineHeight: 0.95, color: C.act, opacity: on(t, c[0], 0.3) }}>{Math.round(70 * k)}%</div>
        <div style={{ ...box(144, 478, 1500), fontSize: 54, fontWeight: 550, letterSpacing: -1.8, lineHeight: 1.18, ...show(t, c[0] + 1.4) }}>of stablecoin checkout payments to Orbital’s merchants<br />came straight from an exchange account.</div>
        <div style={{ ...box(144, 668, 1632, 92), borderRadius: 14, background: C.soft, overflow: 'hidden', opacity: on(t, c[0], 0.3) }}><div style={{ width: `${70 * k}%`, height: '100%', background: C.act }} /></div>
        <div style={{ ...box(144, 790, 1632), fontSize: 27, color: C.mute, opacity: on(t, c[0] + 0.8) }}>Orbital, August to October 2026. “Around 70%” in its own words.</div>
      </div>
      <div style={{ position: 'absolute', inset: 0, opacity: q }}>
        <div style={{ ...box(144, 210, 1640), fontSize: 84, fontWeight: 600, letterSpacing: -3.2, lineHeight: 1.3 }}>“If your customer paid from an exchange or omnibus wallet, <span style={{ backgroundImage: `linear-gradient(${C.lamp}55,${C.lamp}55)`, backgroundSize: `${100 * on(t, c[1] + 1.6, 1.1)}% 100%`, backgroundRepeat: 'no-repeat', boxDecorationBreak: 'clone' }}>they might not be able to recover refunded funds.</span>”</div>
        <div style={{ ...box(144, 720, 1632), fontSize: 32, color: C.mute }}>Stripe’s documentation on stablecoin payments</div>
      </div>
    </Card>
  );
}

const pay = tx._embedded.records[0], short = (a: string) => `${a.slice(0, 6)}…${a.slice(-6)}`;
function Proof() {
  const t = useT(), c = V.proof.cues.map((x) => x.start), hit = on(t, c[1] + 1.6, 0.5);
  const rows: [string, string][] = [['From', `${short(pay.from)}, the one-time account`], ['To', `${short(pay.to)}, our test exchange`], ['Memo', pay.transaction.memo], ['Ledger', pay.transaction.ledger.toLocaleString('en-US')], ['Closed', `${pay.transaction.created_at.slice(0, 16).replace('T', ', ')} UTC`]];
  return (
    <Card>
      <div style={{ ...box(144, 130, 1632), ...head, ...show(t, 0) }}>The same payment, on Stellar</div>
      <div style={{ ...box(144, 290, 1632), background: C.card, borderRadius: 28, padding: '30px 48px 24px', ...show(t, 0.3) }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 22 }}><span style={{ fontSize: 40, fontWeight: 600, letterSpacing: -1 }}>Payment</span><span style={{ fontFamily: mono, fontSize: 62, fontWeight: 650, letterSpacing: -3 }}>{(+pay.amount).toFixed(2)} {pay.asset_code}</span></div>
        {rows.map(([a, b]) => {
          const m = a === 'Memo';
          return <div key={a} style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'center', height: 76, borderTop: `2px solid ${C.line}`, fontSize: 31 }}>
            {m && <i style={{ position: 'absolute', inset: '0 -24px', background: C.act, borderRadius: 14, opacity: hit }} />}
            <span style={{ position: 'relative', color: m && hit > 0.5 ? '#fff' : C.mute }}>{a}</span><span style={{ position: 'relative', fontFamily: mono, fontWeight: m ? 700 : 450, color: m && hit > 0.5 ? '#fff' : C.ink }}>{b}</span></div>;
        })}
      </div>
      <div style={{ ...box(144, 862, 1632), fontFamily: mono, fontSize: 25, color: C.mute, ...show(t, 0.6) }}>Transaction {pay.transaction_hash}</div>
    </Card>
  );
}

function Link() {
  const t = useT(), c = V.link.cues.map((x) => x.start), hers = 'GDMAYA7Q…4KXW2R', his = 'GTHIEF9P…8ZLQ3M';
  const typed = (s: string, at: number) => s.slice(0, Math.round(s.length * interpolate(t, [at, at + 0.9], [0, 1], clamp)));
  const bad = on(t, c[1] + 0.5, 0.3), locked = on(t, c[2] + 0.9, 0.35);
  const card = (x: number): CSSProperties => ({ ...box(x, 340, 780, 410), boxSizing: 'border-box', borderRadius: 28, padding: '44px 48px' });
  const title: CSSProperties = { fontSize: 46, fontWeight: 600, letterSpacing: -1.6 }, note: CSSProperties = { fontSize: 32, lineHeight: 1.35, marginTop: 30 };
  return (
    <Card>
      <div style={{ ...box(144, 130, 1632), ...head, ...show(t, 0) }}>Why not just send a link?</div>
      <div style={{ ...card(144), background: C.card, ...show(t, c[0] + 0.5) }}>
        <div style={title}>A link asks for an address</div>
        <div style={{ fontSize: 28, color: C.mute, margin: '44px 0 12px' }}>Refund address</div>
        <div style={{ height: 96, borderRadius: 16, background: '#fff', border: `3px solid ${bad > 0.5 ? C.bad : C.line}`, display: 'flex', alignItems: 'center', padding: '0 28px', fontFamily: mono, fontSize: 38, color: bad > 0.5 ? C.bad : C.ink }}>{t < c[1] + 0.5 ? typed(hers, c[0] + 1.9) : typed(his, c[1] + 0.6)}</div>
        <div style={{ ...note, color: C.bad, opacity: on(t, c[1] + 1.2) }}>Whoever gets the link can fill it in.</div>
      </div>
      <div style={{ ...card(996), background: C.act, color: '#fff', ...show(t, c[2] - 0.1) }}>
        <div style={title}>A stub already has a lock</div>
        <div style={{ height: 96, marginTop: 88, borderRadius: 16, background: '#ffffff22', display: 'flex', alignItems: 'center', gap: 22, padding: '0 28px', fontSize: 38, fontWeight: 550 }}>
          <svg width={48} height={48} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="11" width="14" height="9.500" rx="2.500" fill="#fff" fillOpacity={0.25 * locked} /><path d="M8 11V8a4 4 0 0 1 8 0v3" style={{ translate: `0 ${mix(-2.6, 0, locked)}px` }} /></svg>
          The buyer’s passkey
        </div>
        <div style={{ ...note, opacity: on(t, c[2] + 1.5) }}>Set when they paid, so nobody else can pick the address.</div>
      </div>
    </Card>
  );
}

function How() {
  const t = useT(), c = V.how.cues.map((x) => x.start), last = on(t, c[4] - 0.1);
  const nodes: [string, string, number][] = [['Shop', 'refunds the stub', c[1]], ['Stub', 'holds the money in the contract', c[1] + 0.4], ['One-time account', 'adds the memo', c[3] + 0.9], ['Exchange', 'credits the buyer', c[3] + 2.4]];
  const X = [144, 584, 1024, 1464], w = 312, y = 520;
  return (
    <Card>
      <div style={{ ...box(144, 110, 1632), ...head, ...show(t, 0) }}>The contract checks the passkey</div>
      <div style={{ ...box(X[1] - 60, 272, w + 520, 128), borderRadius: 24, background: C.act, color: '#fff', padding: '0 34px', display: 'flex', alignItems: 'center', gap: 26, ...show(t, c[1] + 2.4) }}>
        <svg width={62} height={62} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={1.7} strokeLinecap="round"><circle cx="8" cy="12" r="4.500" /><path d="M12.500 12H22M18.500 12v3.500M22 12v3" /></svg>
        <div><div style={{ fontSize: 35, fontWeight: 600, letterSpacing: -1 }}>The buyer’s passkey signs</div><div style={{ fontSize: 29, opacity: on(t, c[2] + 0.3) }}>this address, and this amount</div></div>
      </div>
      <i style={{ ...box(X[1] + w / 2 - 3, 400, 6, 120 * on(t, c[1] + 2.9, 0.4)), background: C.act }} />
      {nodes.map(([a, b, at], i) => (
        <div key={a}>
          {i > 0 && <><i style={{ ...box(X[i] - 128, y + 96, 122 * on(t, at - 0.35, 0.35), 6), background: C.ink }} /><svg style={{ ...box(X[i] - 32, y + 80, 32, 38), opacity: on(t, at - 0.05, 0.15) }} viewBox="0 0 32 38"><path d="M6 4l20 15L6 34" fill="none" stroke={C.ink} strokeWidth="6" /></svg></>}
          <div style={{ ...box(X[i], y, w, 198), borderRadius: 24, background: i === 1 ? '#fff' : C.card, border: i === 1 ? `6px solid ${C.act}` : `2px solid ${C.line}`, boxSizing: 'border-box', padding: i === 1 ? 24 : 28, ...show(t, at) }}><div style={{ fontSize: 34, fontWeight: 600, letterSpacing: -1.4, whiteSpace: 'nowrap' }}>{a}</div><div style={{ fontSize: 28, lineHeight: 1.3, color: C.mute, marginTop: 10 }}>{b}</div></div>
        </div>
      ))}
      <div style={{ ...box(144, 796, 1632), fontSize: 62, fontWeight: 600, letterSpacing: -2.2, color: C.act, display: 'flex', gap: 60, opacity: last }}><span>No admin.</span><span style={{ opacity: on(t, c[4] + 0.8) }}>No upgrade key.</span></div>
    </Card>
  );
}

function Who() {
  const t = useT(), c = V.who.cues.map((x) => x.start);
  const calls: [string, string, string, number][] = [['At checkout', 'open', '(shop, order, paid, passkey)', c[1] + 0.8], ['For each refund', 'refund', '(stub, amount, refunded_before)', c[1] + 2.0]];
  return (
    <Card>
      <div style={{ ...box(144, 150, 1632), ...head, ...show(t, 0) }}>For payment companies that let<br />shops take stablecoins</div>
      {calls.map(([a, f, args, at], i) => (
        <div key={a} style={{ ...box(144, 440 + i * 210, 1632, 180), borderRadius: 26, background: C.card, padding: '0 48px', display: 'flex', alignItems: 'center', ...show(t, at) }}><span style={{ width: 400, fontSize: 40, fontWeight: 600, letterSpacing: -1.2 }}>{a}</span><span style={{ fontFamily: mono, fontSize: 38 }}><b style={{ color: C.act }}>{f}</b><span style={{ color: C.mute }}>{args}</span></span></div>
      ))}
    </Card>
  );
}

function Outro() {
  const t = useT(), c = V.outro.cues.map((x) => x.start), o = (at: number): CSSProperties => ({ opacity: on(t, at) });
  return (
    <Card bg={C.act}>
      <Img src={staticFile('logo.svg')} style={{ ...box(110, 190, 600), ...o(-0.1) }} />
      <div style={{ ...box(144, 552, 1632), ...head, fontSize: 100, letterSpacing: -4.6, whiteSpace: 'nowrap', color: '#fff', ...o(c[1]) }}>Crypto refunds that reach the buyer</div>
      <div style={{ ...box(144, 706, 1632), fontSize: 50, fontWeight: 550, letterSpacing: -1.4, color: '#fff', ...o(c[1] + 0.9) }}>backstub.pages.dev</div>
      <div style={{ ...box(144, 940, 1632), fontSize: 28, color: '#d5dafc', ...o(c[1] + 1.2) }}>Live on Stellar testnet, where the money isn’t real. Not audited yet.</div>
    </Card>
  );
}

const DRAWN: Record<string, () => ReactNode> = { hook: Hook, stat: Stat, proof: Proof, link: Link, how: How, who: Who, outro: Outro };
export function Demo() {
  let at = 0;
  return (
    <AbsoluteFill style={{ background: C.bg, color: C.ink, fontFamily: sans }}>
      <style>{`@font-face{font-family:Geist;src:url(${staticFile('fonts/geist-latin-wght-normal.woff2')});font-weight:100 900}@font-face{font-family:"Geist Mono";src:url(${staticFile('fonts/geist-mono-latin-wght-normal.woff2')});font-weight:100 900}`}</style>
      {ORDER.map((id) => {
        const from = at, View = DRAWN[id]; at += len(id);
        return <Sequence key={id} name={id} from={from} durationInFrames={len(id)}>{View ? <View /> : <Live id={id} />}{id !== 'outro' && <Captions id={id} />}<Sequence from={LEAD} layout="none"><Html5Audio src={staticFile(`vo/${id}.wav`)} /></Sequence></Sequence>;
      })}
    </AbsoluteFill>
  );
}
