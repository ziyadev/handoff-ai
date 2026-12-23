// Film 5b "I'm a bug", FAST CUT (films/film5-FASTCUT.md + MORE-AGENTS.md). Vertical, 33.6 s, 150 BPM: beat 0.4 s, bar 1.6 s, 21 bars.
// One continuous chase in hard cuts and whips on the beat; colour flips on bar lines. Screen space; every shot owns the whole phone.
import { clamp, lerp, E, prog, spring, ring, key, typist, h } from '../studio/studio.js';
import { flat, P } from '../studio/flat.js';
import { makeBug } from './bug.js';
import { CROWD, CROWD_NAMES } from '../studio/crowd.js';

const W = 1080; const H = 1920; const { PI, sin, cos, max, min, abs, floor } = Math; const GREY = '#8C887F'; const DARK = '#34322E';
const BT = 0.4; const bar = (n) => 1.6 * (n - 1); // bar(1) = 0
const LAMP = '<svg viewBox="0 0 100 120" style="display:block;height:100%"><path d="M30 8H70L88 58H12Z" fill="currentColor"/><rect x="46" y="58" width="8" height="46" fill="currentColor"/><rect x="26" y="102" width="48" height="10" rx="5" fill="currentColor"/><circle cx="50" cy="66" r="9" fill="#E2401F"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" style="height:70%"><path d="M4.5 12.8l4.8 4.8L19.5 6.8" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// timing: the 150 BPM grid, checked against audio/film5b/words.json (end card and cards follow the voice)
const T = { hi: 0.0, im: 0.8, page: 1.6, close: 3.2, rain: 4.8, flip5: 6.4, love: 8.0, topple: 8.8, type: 9.6, send: 11.2, one: 12.0, lens: 12.8, wrench: 14.4, dive: 16.0, d1: 16.8, d2: 17.6, d3: 18.4, hush: 20.4, drop: 20.8, wall: 21.2, appr: 24.0, click: 24.4, fly: 24.8, sea: 25.6, boat: 26.4, more: 27.2, end: 30.4, name: 30.5, tag: 32.0, gag: 32.36, D: 33.6 };

export default { width: W, height: H, fps: 60, duration: T.D, bg: P.ink, setup: (stage) => {
  const F = flat(stage); const all = []; const shots = []; let shx = 0; let shy = 0; const HITS = [];
  const hit = (t, a = 30, kind = 'impact', g = 0.8) => { HITS.push([t, a]); if (kind) { stage.cue(t, kind, g, 0.5); } };
  const within = (t, a, b) => t >= a && t < b; const pop = (t, t0, f = 4, z = 0.45) => (t < t0 ? 0 : max(0, spring(t - t0, f, z)));
  const beatOf = (t, t0 = 0) => { const u = (t - t0) / BT; return [floor(u), u - floor(u)]; }; const bounce = (f) => 4 * f * (1 - f);
  const B = (order = 10) => { const b = F.box({ order }); all.push(b); b.at = (o) => b.put({ ...o, x: o.x + shx, y: o.y + shy }); return b; };
  const Tx = (str, { center = true, ...o } = {}) => { const s = F.text(center ? `<div style="text-align:center">${str}</div>` : str, { html: true, anchor: [0.5, 0.5], lh: 1.0, visible: false, order: 50, ...o }); all.push(s); s.at = (x, y, k = 1, rot = 0) => { s.pos = [x + shx, y + shy, 0]; s.scale = k; s.rot = [0, 0, rot]; s.visible = true; }; return s; };
  const AV = (name, o) => { const a = F.av(name, o); all.push(a.s); a.s.visible = false; a.at = (x, y, k = 1, rot = 0) => { a.s.pos = [x + shx, y + shy, 0]; a.s.scale = k; a.s.rot = [0, 0, rot]; a.s.visible = true; }; return a; };
  const SH = (el, w, hh, order) => { const s = stage.sheet(el, { w, h: hh, space: 'screen', order, visible: false }); all.push(s); s.at = (x, y, k = 1, rot = 0) => { s.pos = [x + shx, y + shy, 0]; s.scale = k; s.rot = [0, 0, rot]; s.visible = true; }; return s; };
  const bg = F.box({ order: -1000 }); const fillBg = (c) => bg.put({ x: W / 2, y: H / 2, w: W + 200, h: H + 200, fill: c });
  const bug = makeBug(stage, { base: 1300, order: 900 }); let bp = null; const BUG = (p) => { bp = p; };
  // word cards: stamp in with overshoot, leave by a quick squash. At least 0.7 s, at most four words.
  const card = (str, t0, t1, { x = W / 2, y = 400, size = 240, col = P.white, rot = 0, order = 950 } = {}) => { const s = Tx(str, { size, col, order, weight: 650 }); stage.cue(t0, 'stamp', 0.6, 0.5);
    shots.push([t0, t1, (t) => { const k = 0.3 + 0.7 * pop(t, t0, 5, 0.42); const out = prog(t, t1 - 0.08, 0.08, E.in3); s.at(x, y, [k * (1 + 0.3 * out), k * (1 - out)], rot + 4 * (1 - prog(t, t0, 0.12))); }]); return s; };
  const shot = (t0, t1, col, fn) => shots.push([t0, t1, (t) => { fillBg(typeof col === 'function' ? col(t) : col); fn(t); }]);
  // the running bug: a panic cycle, legs a blur, antennae whipping
  const run = (t, dir = 1, o = {}) => ({ dir, phase: t * 62, lean: 0.42 * dir, sx: 1.16, sy: 0.86 + 0.05 * sin(t * 62), ant: -0.8 + 0.5 * sin(t * 37), spread: 0.6 + 0.3 * sin(t * 29), legL: 1, ...o });
  const stand = (t, o = {}) => ({ dir: 1, phase: 0, ant: 0.6 + 0.3 * sin(t * 9), spread: 1, ...o });
  const thumbA = B(800); const thumbB = B(801); const thumb = (x, y, rot = -24, w = 300) => { thumbA.at({ x: x + 240, y: y + 520, w: w + 44, h: 1300 + 44, r: (w + 44) / 2, fill: P.ink, rot }); thumbB.at({ x: x + 240, y: y + 520, w, h: 1300, r: w / 2, fill: P.paper, rot }); };
  const lampEl = (col, bgc) => { const el = h('div'); el.style.cssText = `width:100%;height:100%;display:grid;place-items:center;color:${col};background:${bgc};border-radius:70px`; el.innerHTML = `<div style="height:70%">${LAMP}</div>`; return el; };

  // ================================================================ bar 1: in motion on frame 1. It slams into the lens. "Hi!"  "I'm a bug."
  hit(0.22, 46, 'impact', 1); stage.cue(0.0, 'whoosh', 0.9, 0.5, { dur: 0.3 }); const crack = [0, 1, 2, 3, 4, 5].map(() => B(880));
  shot(T.hi, T.im, P.ink, (t) => { const fly = prog(t, 0, 0.22, E.in2); const sq = t < 0.22 ? 0 : ring(t - 0.22, 5, 9); const slide = prog(t, 0.45, 0.35, E.in2);
    BUG({ x: 540 + 30 * sq, y: lerp(900, 1560, fly) + 150 * slide, sc: lerp(0.4, 1.75, fly) * (1 + 0.1 * sq), sx: 1 + 0.3 * (t >= 0.22 ? 1 : 0) * (0.4 + sq), sy: 1 - 0.22 * (t >= 0.22 ? 1 : 0) * (0.4 + sq), col: P.white, dir: 1, shake: t >= 0.22 ? 0.7 * (1 - slide) : 0, wob: t, legL: 1, phase: t >= 0.22 ? 2 + 14 * slide : t * 50, ant: t >= 0.22 ? -1 : 1, spread: 1.6, rot: 6 * sq });
    if (t >= 0.22) { crack.forEach((c, i) => { const a = (i * 60 + 20) * PI / 180; const r = 380 + 620 * prog(t, 0.22, 0.1, E.out3); c.at({ x: 540 + cos(a) * r, y: 1150 + sin(a) * r, w: 150, h: 14, r: 7, fill: P.orange, rot: i * 60 + 20, opacity: 1 - prog(t, 0.4, 0.25) }); }); } });
  card('Hi!', 0.2, T.im, { y: 330, size: 470 });
  const floor1 = B(20); hit(T.im, 16, 'land', 0.8); stage.cue(1.2, 'pop', 0.7, 0.6);
  shot(T.im, T.page, P.white, (t) => { const j = pop(t, T.im, 4.5, 0.4); const fl = pop(t, 1.2, 5, 0.4); floor1.at({ x: 540, y: 1700 + 30 * (1 - j), w: 1300, h: 640, fill: P.ink });
    BUG(stand(t, { x: 540, y: 1380 + 30 * (1 - j), sc: 1.05, sy: 0.7 + 0.42 * j - 0.08 * fl + 0.1 * fl, sx: 1.25 - 0.3 * j, lean: -0.14 * fl, rear: fl, phase: t * 9, ant: 1, col: P.ink, dir: t < 1.2 ? 1 : -1, spread: 1 + fl })); });
  card('I’m a bug.', T.im + 0.02, T.page, { y: 420, size: 236, col: P.ink });

  // ================================================================ bars 2-3: whip out to the page; a thumb jabs the dead button on every beat. Whip in: it dances. "Rent free!"
  const pic = SH(lampEl(P.ink, P.paper), 960, 860, 20); const tItem = Tx('Desk lamp', { size: 92, col: P.ink, order: 21, center: false, anchor: [0, 0.5], weight: 550 }); const tPrice = Tx('$48', { size: 92, col: P.ink, order: 21, center: false, anchor: [1, 0.5], weight: 550 });
  const pay = B(22); const payT = Tx('Pay now', { size: 150, col: P.white, order: 23, center: false, anchor: [0, 0.5] }); stage.cue(T.page, 'whoosh', 0.8, 0.5, { dur: 0.25 });
  for (let i = 0; i < 4; i++) { hit(T.page + BT * i + (i === 0 ? 0.2 : 0), 24, 'press', 0.9); }
  shot(T.page, T.close, P.white, (t) => { const z = lerp(2.6, 1, prog(t, T.page, 0.16, E.out4)); const zo = prog(t, T.close - 0.1, 0.1, E.in3); const Z = z * (1 + 1.6 * zo); const px = 760; const py = 1500; const X = (x) => px + (x - px) * Z; const Y = (y) => py + (y - py) * Z;
    const [n, f] = beatOf(t, T.page + (t < T.page + 0.4 ? 0.2 : 0)); const jab = t < T.page + 0.2 ? 0 : max(0, 1 - f * 5) ; const pre = t < T.page + 0.2 ? 0 : (f > 0.7 ? (f - 0.7) / 0.3 : 0);
    pic.at(X(540), Y(520), Z); tItem.at(X(70), Y(1090), Z); tPrice.at(X(1010), Y(1090), Z); pay.at({ x: X(540), y: Y(1480 + 30 * jab), w: 960 * Z * (1 + 0.05 * jab), h: 330 * Z * (1 - 0.2 * jab), r: 165 * Z, fill: P.ink }); payT.at(X(360), Y(1480 + 30 * jab), [Z, Z * (1 - 0.2 * jab)]);
    thumb(X(40) + 500 * (1 - pop(t, T.page + 0.05, 4, 0.6)) + 150 * (1 - jab) * (1 - pre), Y(1530) + 330 * (1 - jab) * (1 - pre) + 420 * pre * (1 - pre) * 0 - 120 * pre, -24, 280 * Z);
    const hop = bounce(clamp(f * 1.4, 0, 1)); BUG(stand(t, { x: X(600 + (n % 2 ? 90 : -90) * (1 - hop * 0.5)), y: Y(1318 + 40 * jab - 300 * hop * (t > T.page + 0.2 ? 1 : 0)), sc: 0.42 * Z, col: P.ink, rot: (n % 2 ? 1 : -1) * 360 * (n === 2 ? clamp(f * 1.4, 0, 1) : 0), dir: n % 2 ? 1 : -1, sy: 1 + 0.25 * hop - 0.2 * jab, sx: 1 - 0.1 * hop + 0.2 * jab, phase: t * 20, ant: 1 })); });
  const payBig = Tx('Pay now', { size: 280, col: DARK, order: 12 }); const edge = B(14);
  for (let i = 0; i < 4; i++) { hit(T.close + BT * i, 22, 'press', 1); } stage.cue(T.close, 'whoosh', 0.8, 0.5, { dur: 0.25 });
  shot(T.close, T.rain, P.ink, (t) => { const [n, f] = beatOf(t, T.close); const jab = max(0, 1 - f * 4); const z = 1 + 0.5 * (1 - prog(t, T.close, 0.14, E.out4)); payBig.at(540, 640 + 30 * jab, z, 0); edge.at({ x: 540, y: 1800 + 30 * jab, w: 1300, h: 320, fill: P.white });
    const hop = bounce(f); const side = n % 2 ? 1 : -1; const xx = 540 + side * 170 * (1 - 2 * abs(f - 0.5)) + side * 60; { const tx = n % 2 ? 800 : 280; const tip = 170 + 250 * jab + 140 * max(0, (f - 0.75) / 0.25) * -1; thumbA.at({ x: tx, y: tip - 700, w: 404, h: 1444, r: 202, fill: P.white }); thumbB.at({ x: tx, y: tip - 700, w: 360, h: 1400, r: 180, fill: P.paper }); }
    BUG(stand(t, { x: xx, y: 1640 + 30 * jab - 210 * hop, sc: 1.0, col: P.white, dir: side, sy: 1 + 0.3 * hop - 0.28 * jab, sx: 1 - 0.12 * hop + 0.25 * jab, lean: 0.3 * side * hop, phase: t * 24, rear: n % 2, ant: 1 - 2 * jab, spread: 1 + hop, shake: n === 3 ? hop * 0.6 : 0, wob: t })); });
  card('Rent free!', T.close + 0.42, T.rain, { y: 930, size: 236, rot: -5 });

  // ================================================================ bars 4-6: comment bubbles rain on the beat; it surfs up the tower; the tower topples
  const NB = 8; const BH = 350; const bub = Array.from({ length: NB }, () => ({ b: B(30), tail: B(29), tx: Tx('We should really<br>look at that.', { size: 112, order: 31, weight: 600 }) })); const Tb = (i) => T.rain + BT * i;
  for (let i = 0; i < NB; i++) { hit(Tb(i), 14 + 2 * i, 'land', 0.7); stage.cue(Tb(i) - 0.12, 'whoosh', 0.4, i % 2 ? 0.3 : 0.7, { dur: 0.2 }); } hit(T.topple + 0.75, 40, 'impact', 0.9); stage.cue(T.topple, 'swell', 0.7, 0.5, { dur: 0.8 });
  shot(T.rain, T.type, (t) => (within(t, T.flip5, T.love) ? P.ink : P.white), (t) => { const inv = within(t, T.flip5, T.love); const cb = inv ? P.white : P.ink; const ct = inv ? P.ink : P.white; const n = clamp(floor((t - T.rain) / BT), 0, NB - 1);
    const topI = (tt) => clamp((tt - T.rain) / BT, 0, NB - 1); const camI = clamp((t - T.rain) / BT - 0.5, 0, NB - 1.4); const sway = prog(t, T.love, 0.8, E.in2) * sin(t * 9) * 0.5; const fall = prog(t, T.topple + 0.2, 0.6, E.in3);
    const baseY = 1560 + (camI - min(camI, 0.9)) * BH; const slotY = (i) => baseY - i * BH + min(camI, 2.4) * 0 + (camI > 2.4 ? 0 : 0);
    let topX = 540; let topY = 0; let topR = 0;
    bub.forEach((o, i) => { if (t < Tb(i) - 0.14) { return; } const d = prog(t, Tb(i) - 0.14, 0.14, E.in2); const sq = t >= Tb(i) ? ring(t - Tb(i), 5, 10) : 0; const lean = (sway * i * 9) + fall * i * i * 15; const rot = sway * i * 0.9 + fall * i * 7; const y = slotY(i) + 16 * sq + fall * i * i * 10; const x = 540 + lean + (i % 2 ? 26 : -26) + (i % 2 ? 1 : -1) * 1400 * (1 - d);
      o.b.at({ x, y, w: 960 * (1 + 0.04 * sq), h: (BH - 24) * (1 - 0.07 * sq), r: 110, fill: cb, rot }); o.tail.at({ x: x + (i % 2 ? 300 : -300), y: y + BH / 2 - 30, w: 70, h: 70, fill: cb, rot: 45 + rot, r: 8 }); o.tx.col(ct); o.tx.at(x, y, 1, rot); if (i === n) { topX = x; topY = y - (BH - 24) / 2 + 16 * sq; topR = rot; } });
    const f = (t - Tb(n)) / BT; const side = n % 2 ? 1 : -1; let p;
    if (t < T.love && n < NB - 1) { const jump = clamp((f - 0.3) / 0.7, 0, 1); const land = max(0, 1 - f * 5); const run01 = clamp(f / 0.3, 0, 1); const xx = topX - side * 220 + side * 160 * run01 + side * 280 * jump; const yy = topY - BH * jump - 280 * bounce(jump);
      p = jump > 0 ? stand(t, { x: xx, y: yy, sc: 0.5, dir: side, sy: 1.3, sx: 0.82, lean: 0.3 * side, legL: 0.6, ant: -1, spread: 0.4, phase: t * 30 }) : run(t, side, { x: xx, y: yy, sc: 0.5, sy: 0.86 - 0.3 * land, sx: 1.16 + 0.3 * land }); }
    else if (t < T.topple) { const lie = prog(t, Tb(NB - 1) + 0.1, 0.16, E.out3); p = stand(t, { x: topX + 60, y: topY, sc: 0.56, flat: 0.92 * lie, phase: t * 14, ant: 0.4, rot: topR, twitch: sin(t * 16) > 0.6 ? 1 : 0 }); }
    else { const fl = prog(t, T.topple, 0.8, E.in3); const pan = prog(t, T.topple, 0.12); p = run(t, -1, { x: topX - 200 * fl + 30, y: topY - 30 * abs(sin(t * 30)), sc: 0.56, rot: topR, shake: pan, wob: t }); if (t > T.topple + 0.62) { const up = prog(t, T.topple + 0.62, 0.18, E.out3); p.y -= 900 * up; p.x -= 200 * up; p.sy = 1.4; p.sx = 0.8; } }
    BUG({ ...p, col: inv ? P.white : P.ink, order: 60 }); });
  card('Everybody’s<br>seen me!', T.rain + 0.05, T.flip5, { y: 250, size: 160, col: P.ink }); card('Ha!', T.love - 0.26, T.love + 0.1, { y: 300, size: 400, col: P.ink, rot: -6 }); card('I love<br>that sentence.', T.love + 0.12, T.type, { y: 290, size: 150, col: P.ink });

  // ================================================================ bars 7-8: one line, typed in one bar. Send. Orange swallows the frame. "ONE!"
  const LNS = ['Checkout', 'button', 'does', 'nothing', 'on my', 'phone.']; const SENT = LNS.join(' '); const ty = typist(SENT, { t0: T.type + 0.1, t1: T.send - 0.2, seed: 11, stage, x: 0.5 });
  const tyEl = h('div'); tyEl.style.cssText = 'width:1000px;height:1440px;font-family:Geist,system-ui,sans-serif;letter-spacing:-0.035em;color:#fff;font-size:215px;font-weight:600;line-height:1.1;white-space:pre'; const tySh = SH(tyEl, 1000, 1440, 30); let tyKey = '';
  const brk = (k) => { let out = ''; let n = 0; let li = 0; let col = 0; LNS.forEach((ln, i) => { if (k > n) { out += (n ? '<br>' : '') + ln.slice(0, k - n); li = i; col = min(ln.length, k - n); } n += ln.length + 1; }); return [out, li, col]; };
  const sendB = B(40); const arrow = Tx('<svg viewBox="0 0 24 24" width="150" height="150" style="display:block"><path d="M12 19V6M6 11.5l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>', { size: 20, col: P.ink, order: 41 }); const flood = B(35);
  hit(T.send, 26, 'press', 1); stage.cue(T.send + 0.02, 'sub', 0.8, 0.5); hit(T.one, 50, 'impact', 1); stage.cue(T.one - 0.4, 'swell', 0.8, 0.5, { dur: 0.4 });
  shot(T.type, T.lens, (t) => (t >= T.one ? P.orange : P.ink), (t) => { const sent = t >= T.send; const k = ty.count(t); const [html, li, col] = brk(k); const kk = `${k}|${sent}`; if (kk !== tyKey) { tyKey = kk; tyEl.innerHTML = html + (sent ? '' : '<span style="display:inline-block;width:16px;height:0.9em;vertical-align:-0.1em;margin-left:8px;border-radius:8px;background:#fff"></span>'); }
    const inn = pop(t, T.type, 5, 0.5); if (t < T.one) { tySh.at(550, 830 + 200 * (1 - inn), 1); const pr = sent ? ring(t - T.send, 5, 9) : 0; const fl = prog(t, T.send, 0.8, E.in2); if (sent) { flood.at({ x: 880, y: 1640, w: 260 + 4600 * fl, h: 260 + 4600 * fl, r: 3000, fill: P.orange }); flood.order = 25; }
      sendB.at({ x: 880, y: 1640, w: 260 * (1 - 0.12 * pr), h: 260 * (1 - 0.12 * pr), r: 130, fill: sent ? P.orange : P.white }); arrow.col(sent ? P.white : P.ink); arrow.at(880, 1640, 1 - 0.12 * pr); const tp = prog(t, T.send - 0.3, 0.3, E.in3); const tb = prog(t, T.send + 0.1, 0.25, E.out3); if (t > T.send - 0.3 && tb < 1) { thumb(700 + 500 * (1 - tp) + 500 * tb, 1620 + 300 * (1 - tp) + 300 * tb, -24, 300); }
      // the bug is shoved along by the caret, line by line
      const cx = 50 + col * 112 + 190; const cy = 110 + (li + 1) * 236 - 30; const sp = sent ? prog(t, T.send, 0.14, E.out3) : 0; BUG(sent ? stand(t, { x: min(cx, 960), y: cy - 260 * bounce(min(1, (t - T.send) / 0.5)), sc: 0.4, col: P.white, shake: 1, wob: t, sy: 1.25, sx: 0.85, ant: 1, spread: 1.8, dir: -1, legL: 1 - 0.4 * sp }) : run(t, 1, { x: min(cx, 960), y: cy, sc: 0.4, col: P.white })); }
    else { const u = t - T.one; const a = prog(t, T.one + 0.36, 0.3, E.in3); const sq = ring(u, 5, 9); BUG(u < 0.36 ? stand(t, { x: 540, y: 1700, sc: 0.9, col: P.ink, sy: 0.72 + 0.1 * sq, sx: 1.22, shake: 1, wob: t, ant: 1, spread: 2, dir: 1 }) : run(t, 1, { x: 540 - 90 * sin(PI * min(1, (u - 0.36) / 0.14)) + 900 * a, y: 1700, sc: 0.9, col: P.ink })); } });
  card('ONE!', T.one, T.lens, { y: 820, size: 400 });

  // ================================================================ bars 9-10: the chase. Investigator enters like a boss; then Fixer hammers down
  const ground = B(15); const dash = [0, 1, 2, 3, 4, 5].map(() => B(16)); const streak = [0, 1, 2, 3, 4].map(() => B(12));
  const INV = AV('investigator', { size: 1700, order: 300, ink: P.ink, dab: P.white, first: 'working', x: 0.5 }); const FIX = AV('fixer', { size: 1700, order: 300, ink: P.ink, dab: P.orange, first: 'working', x: 0.5 });
  const scenery = (t, gcol, dcol, scol, sp = 2600) => { ground.at({ x: 540, y: 1760, w: 1300, h: 420, fill: gcol }); dash.forEach((d, i) => { const x = ((((i * 260 - t * sp) % 1560) + 1560) % 1560) - 240; d.at({ x, y: 1640, w: 150, h: 22, r: 11, fill: dcol }); }); streak.forEach((s, i) => { const x = ((((i * 437 - t * sp * 1.6) % 1900) + 1900) % 1900) - 400; s.at({ x, y: 240 + i * 250 + (i % 2) * 60, w: 300 + 90 * (i % 3), h: 16, r: 8, fill: scol }); }); };
  stage.cue(T.lens, 'whoosh', 1, 0.3, { dur: 0.4 }); hit(T.lens + 0.1, 30, 'impact', 0.9); for (let i = 1; i < 4; i++) { hit(T.lens + BT * i, 16, 'lens', 0.7); }
  shot(T.lens, T.lens + 0.8, P.orange, (t) => { scenery(t, P.ink, P.orange, P.ink); const [n, f] = beatOf(t, T.lens); const lunge = n > 0 ? max(0, 1 - f * 2.5) : 0; const ent = pop(t, T.lens, 3.2, 0.5);
    INV.at(lerp(-1100, 40, ent) + 240 * lunge + 30 * sin(t * 22), 760 + 26 * sin(t * 44), 1 + 0.06 * lunge, -8 + 10 * lunge);
    BUG(run(t, 1, { x: 720 + 30 * n + 90 * lunge + 14 * sin(t * 40), y: 1550 - 60 * abs(sin(t * 31)) * lunge, sc: 0.62, col: P.ink, shake: lunge, wob: t, order: 400 })); });
  const lring = B(310); const lhand = B(309); hit(T.lens + 0.8, 36, 'lens', 1);
  shot(T.lens + 0.8, T.wrench, P.orange, (t) => { const u = t - T.lens - 0.8; const k = 1 + 0.25 * (1 - prog(t, T.lens + 0.8, 0.14, E.out4)); const [, f] = beatOf(t, T.lens); const th = max(0, 1 - f * 3); const cx = 520 + 30 * sin(t * 9); const cy = 900 + 20 * sin(t * 13);
    streak.forEach((sk, i) => { const x = ((((i * 437 - t * 5200) % 1900) + 1900) % 1900) - 400; sk.at({ x, y: 500 + i * 190, w: 420, h: 20, r: 10, fill: P.white, opacity: 0.9 }); });
    lhand.at({ x: cx + 640 * k, y: cy + 760 * k, w: 150, h: 900, r: 40, fill: P.ink, rot: -40 }); lring.at({ x: cx, y: cy, w: 1260 * k, h: 1260 * k, r: 700 * k, fill: P.ink, stroke: 120 });
    BUG(run(t, 1, { x: cx + 40 * sin(t * 26), y: cy + 300 - 50 * abs(sin(t * 31)), sc: 1.5 + 0.1 * th, col: P.ink, shake: 1, wob: t, order: 305 })); void u; });
  card('Whoa!', T.lens + 0.1, T.lens + 0.9, { x: 620, y: 230, size: 270, rot: 5 });
  const SL = [T.wrench, T.wrench + 0.8, T.wrench + 1.2]; const SLX = [760, 300, 800]; for (const ts of SL) { hit(ts, 44, 'impact', 1); stage.cue(ts - 0.14, 'wrench', 0.8, 0.5, { dur: 0.3 }); }
  shot(T.wrench, T.dive, P.white, (t) => { scenery(t, P.ink, P.white, P.ink, 2000); let k = 0; for (let i = 0; i < SL.length; i++) { if (t >= SL[i] - 0.16) { k = i; } } const ts = SL[k]; const dn = prog(t, ts - 0.16, 0.16, E.in3); const up = prog(t, ts + 0.14, 0.4, E.out3); const sq = t >= ts ? ring(t - ts, 6, 10) : 0;
    FIX.at(SLX[k] + 20 * sq, lerp(-900, 880, dn) - 520 * up * (k < SL.length - 1 ? 1 : 0.3), 1, (k % 2 ? -14 : 14) + 10 * sq);
    // dodge: skid away from each slam, bounce off the shock
    const bx = key(t, [[T.wrench - 0.01, 700], [T.wrench + 0.02, 320, E.out4], [SL[1] - 0.2, 260, E.lin], [SL[1] + 0.02, 760, E.out4], [SL[2] - 0.15, 820, E.lin], [SL[2] + 0.04, 300, E.out4], [T.dive, 220, E.lin]]); const dir = t < SL[1] - 0.2 ? -1 : (t < SL[2] - 0.12 ? 1 : -1);
    const air = t >= ts ? bounce(clamp((t - ts) / 0.34, 0, 1)) : 0; const skid = t >= ts + 0.34 ? max(0, 1 - (t - ts - 0.34) * 4) : 0;
    BUG(run(t, dir, { x: bx, y: 1550 - 330 * air, sc: 0.62, col: P.ink, lean: dir * (0.42 - 0.9 * skid), rot: -dir * 200 * air * 0 + dir * 14 * air, shake: air, wob: t, sy: 0.86 + 0.3 * air, order: 400 })); });
  card('WRENCH?!', T.wrench + 0.42, T.dive, { y: 1800, size: 176, col: P.white, rot: -2 });

  // ================================================================ bars 11-13: screen to screen, each smaller. Hides. One beat of real silence
  const dcss = h('style'); dcss.textContent = `.d5{position:absolute;inset:0;background:#F5F3EF;border-radius:1.7em;padding:.6em;box-sizing:border-box}.d5s{width:100%;height:100%;background:#1C1B19;border-radius:1.15em;display:flex;flex-direction:column;padding:.75em;gap:.6em;box-sizing:border-box;overflow:hidden}
.d5h{height:.7em;width:44%;border-radius:9em;background:#F5F3EF;flex-shrink:0}.d5t{flex:1;min-height:0;border-radius:.8em;background:#34322E;display:grid;place-items:center;color:#F5F3EF}.d5t div{height:74%}.d5b{height:2em;border-radius:9em;background:#F5F3EF;flex-shrink:0}
.d5.ok .d5s{background:#E2401F}.d5.ok .d5h,.d5.ok .d5b{background:#fff}.d5.ok .d5t{background:transparent}`; document.head.append(dcss);
  const device = (order, w, hh) => { const el = h('div'); el.className = 'd5'; const fs = min(w, hh) / 12.5; el.style.fontSize = `${fs}px`; el.innerHTML = `<div class="d5s"><i class="d5h"></i><i class="d5t"><div>${LAMP}</div></i><i class="d5b"></i></div>`; const tile = el.querySelector('.d5t'); const s = SH(el, w, hh, order); let st = null;
    s.ok = (v) => { if (v !== st) { st = v; el.classList.toggle('ok', v); tile.innerHTML = v ? CHECK : `<div>${LAMP}</div>`; } }; s.w0 = w; s.h0 = hh; s.payTop = hh / 2 - 1.35 * fs - 2 * fs; return s; };
  // world: [cx, cy, width]; all authored 880 wide and scaled down
  const DEV = [device(30, 1040, 730), device(30, 820, 1090), device(30, 560, 1000), device(30, 440, 500)]; const DSC = [0.62, 0.5, 0.37, 0.27]; const DY = [820, 900, 940, 960]; const DT = [T.dive, T.d1, T.d2, T.d3]; const lbase = B(31); const strap = [B(28), B(28)];
  for (let i = 0; i < 4; i++) { stage.cue(DT[i] - 0.1, 'whoosh', 0.8, 0.5, { dur: 0.25 }); hit(DT[i] + 0.12, 22 - 3 * i, 'land', 0.8); hit(DT[i], 14, 'tick', 0.5); } [[T.d3 + 0.8, 12], [T.d3 + 1.2, 20], [T.d3 + 1.6, 30]].forEach(([ts, a]) => { hit(ts, a, 'sub', 0.4 + a / 60); });
  shot(T.dive, T.drop, P.ink, (t) => { let n = 0; for (let i = 0; i < 4; i++) { if (t >= DT[i]) { n = i; } } const d = DEV[n]; const f = t - DT[n]; const hush = t >= T.hush; const punch = 1 + 0.22 * (1 - prog(t, DT[n], 0.12, E.out4)); const sq = f > 0.12 ? ring(f - 0.12, 5, 9) : 0; const tiny = hush ? 0.26 : 1; const k = punch * tiny; const cx = 540; const cy = DY[n] + 12 * sq;
    d.ok(false); d.at(cx, cy, k, (n % 2 ? 3 : -3) * (1 - prog(t, DT[n], 0.2)) + 2 * sq); if (n === 0) { lbase.at({ x: cx, y: cy + 408 * k, w: 1240 * k, h: 64 * k, r: 22, fill: P.paper }); }
    if (n === 3) { strap[0].at({ x: cx, y: cy - 690 * k, w: 290 * k, h: 900 * k, r: 40 * k, fill: DARK }); strap[1].at({ x: cx, y: cy + 690 * k, w: 290 * k, h: 900 * k, r: 40 * k, fill: DARK }); }
    const gy = cy + d.payTop * k; const span = d.w0 * 0.3; const sc = DSC[n] * tiny; const dir = n % 2 ? -1 : 1; const drop = prog(t, DT[n], 0.12, E.in2); let p;
    if (n < 3) { const dur = DT[n + 1] - DT[n]; const leave = prog(t, DT[n + 1] - 0.2, 0.2, E.in2); const r01 = clamp((f - 0.12) / (dur - 0.32), 0, 1); const xx = cx - dir * span + dir * 2 * span * r01 + dir * 120 * leave; const land = max(0, 1 - (f - 0.12) * 6);
      p = drop < 1 ? stand(t, { x: xx, y: lerp(-200, gy, drop), sc, sy: 1.4, sx: 0.74, legL: 0.5, ant: -1, dir }) : run(t, dir, { x: xx, y: gy - 260 * bounce(min(1, leave * 2)) * (leave < 0.5 ? 1 : 0) + (leave > 0.5 ? (leave - 0.5) * 2 * (1300 - gy + 900) : 0) - (leave > 0.5 ? 260 * 0 : 0), sc: sc * (1 - 0.25 * leave), sy: 0.86 - 0.3 * land + 0.5 * leave, sx: 1.16 + 0.25 * land - 0.4 * leave }); }
    else { const scr = within(t, T.d3 + 0.12, T.d3 + 0.6) ? sin((t - T.d3 - 0.12) * 26) : 0; const hide = prog(t, T.d3 + 0.6, 0.16, E.io3); const peek = within(t, T.d3 + 1.1, T.hush) ? pop(t, T.d3 + 1.1, 4, 0.5) : 0; const xx = cx + (20 - 70 * hide + 90 * scr) * tiny;
      p = drop < 1 ? stand(t, { x: xx, y: lerp(-200, gy, drop), sc, sy: 1.4, sx: 0.74, legL: 0.5, ant: -1 }) : stand(t, { x: xx, y: gy, sc: sc * (1 - 0.1 * hide), sx: 1 - 0.3 * hide, sy: 1 + 0.14 * hide, legL: 1 - 0.75 * hide, ant: hush ? -1 : -1 + 1.8 * peek, spread: 0.5 + peek, dir: -1, shake: hush ? 0 : 0.5, wob: t, phase: scr ? t * 60 : 0 }); }
    BUG({ ...p, col: P.white, order: 60 }); });
  card('Okay, okay!', T.dive + 0.02, T.dive + 0.5, { y: 1600, size: 190 }); card('Small screens!', T.dive + 0.53, T.d2 - 0.1, { y: 1640, size: 150 }); card('Hide!', T.d2 + 0.14, T.d3 + 0.5, { y: 1700, size: 300 }); card('Nobody checks<br>small screens.', T.d3 + 0.6, T.hush, { y: 1560, size: 146 });

  // ================================================================ bars 14-15: the drop. QA lands like a boss; the whole wall of screens goes to orange checks in waves; the bug is a pinball
  const QA = AV('qa', { size: 1800, order: 300, ink: P.paper, dab: P.orange, first: 'working', x: 0.6 }); hit(T.drop, 60, 'impact', 1); stage.cue(T.drop, 'sub', 1, 0.5);
  shot(T.drop, T.wall, P.ink, (t) => { const d = prog(t, T.drop - 0.02, 0.1, E.in3); const sq = ring(t - T.drop - 0.08, 5, 8) * (t > T.drop + 0.08 ? 1 : 0); QA.at(540, lerp(-700, 800, d) + 40 * sq, [1 + 0.08 * sq, 1 - 0.08 * sq], 3 * sq); ground.at({ x: 540, y: 1850, w: 1300, h: 300, fill: P.paper });
    BUG(stand(t, { x: 540 + 8 * sin(t * 70), y: 1700, sc: 0.6, col: P.paper, sy: 0.55 + 0.2 * prog(t, T.drop + 0.2, 0.2), sx: 1.4, shake: 1, wob: t, ant: 1, spread: 2, order: 400 })); });
  const GR = [2, 4, 8].map((n) => { const cw = 1080 / n; const chh = 1920 / n; const fs = Math.min(cw * 0.86, chh * 0.88) / 12.5; const el = h('div'); el.style.cssText = `width:1080px;height:1920px;display:grid;grid-template-columns:repeat(${n},1fr);grid-template-rows:repeat(${n},1fr)`; const cells = [];
    for (let r = 0; r < n; r++) { for (let c = 0; c < n; c++) { const w = h('div'); w.style.cssText = `position:relative;margin:${chh * 0.06}px ${cw * 0.07}px;font-size:${fs}px;transform:rotate(${(((r * 3 + c * 5) % 5) - 2) * 1.2}deg)`; w.innerHTML = `<div class="d5"><div class="d5s"><i class="d5h"></i><i class="d5t"><div>${LAMP}</div></i><i class="d5b"></i></div></div>`; el.append(w); cells.push({ r, c, d: w.firstChild, tile: w.querySelector('.d5t'), st: false }); } }
    const sh = SH(el, 1080, 1920, 40); const setOk = (cell, v) => { if (cell.st !== v) { cell.st = v; cell.d.classList.toggle('ok', v); cell.tile.innerHTML = v ? CHECK : `<div>${LAMP}</div>`; } }; return { n, cells, sh, setOk }; });
  const GT = [T.wall, T.wall + 0.8, T.wall + 1.6]; const GOK = [T.wall + 0.4, T.wall + 1.2, T.wall + 2.0]; const BOOM = T.wall + 2.4; GT.forEach((tg, i) => { hit(tg, 30 + 8 * i, 'impact', 0.85); stage.cue(tg - 0.1, 'whoosh', 0.7, 0.5, { dur: 0.2 }); }); GOK.forEach((tg, i) => { hit(tg, 40 + 8 * i, 'impact', 1); stage.cue(tg + 0.01, 'press', 1, 0.5); for (let c = 0; c < 5; c++) { stage.cue(tg + 0.03 + 0.03 * c, 'stamp', 0.6, 0.15 + 0.17 * c); } }); hit(BOOM, 50, 'impact', 1);
  const plate = B(940); const trail = Array.from({ length: 12 }, () => B(985));
  const PIN = [[T.wall, 540, 2100], [T.wall + 0.2, 180, 1300], [GOK[0], 900, 420], [GOK[0] + 0.2, 150, 240], [GT[1], 940, 1180], [GT[1] + 0.2, 140, 1700], [GOK[1], 930, 1560], [GOK[1] + 0.2, 560, 180], [GT[2], 120, 700], [GT[2] + 0.2, 950, 300], [GOK[2], 160, 1500], [GOK[2] + 0.2, 940, 1750], [BOOM, 540, 500], [T.appr, 300, -400]];
  const pinAt = (t) => { let i = 0; while (i < PIN.length - 2 && t >= PIN[i + 1][0]) { i++; } const a = PIN[i]; const b = PIN[i + 1]; const u = clamp((t - a[0]) / (b[0] - a[0]), 0, 1); return [lerp(a[1], b[1], u), lerp(a[2], b[2], u), i, max(0, 1 - (t - a[0]) * 9)]; };
  shot(T.wall, T.appr, P.ink, (t) => { let g = 0; for (let i = 0; i < 3; i++) { if (t >= GT[i]) { g = i; } } const G = GR[g]; const ok = t >= GOK[g]; const ex = prog(t, BOOM, 0.4, E.in2); const punch = 1 + 0.3 * (1 - prog(t, GT[g], 0.12, E.out4));
    for (const d of G.cells) { G.setOk(d, t >= GOK[g] + 0.02 * (d.r + d.c) * (4 / G.n)); } const sq = ok ? ring(t - GOK[g], 5, 9) : 0; G.sh.at(540, 960 + 14 * sq, [punch * (1 + 0.05 * sq) * (1 + 3 * ex), punch * (1 - 0.05 * sq) * (1 + 3 * ex)], 14 * ex);
    if (within(t, T.wall + 0.42, T.appr)) { plate.at({ x: 540, y: 960, w: 940, h: 500, r: 90, fill: P.ink, rot: -2 }); }
    const [bx, by, bi, hq] = pinAt(t); trail.forEach((tr, i) => { const tt = t - 0.014 * (i + 1); if (tt < T.wall) { return; } const [x, y] = pinAt(tt); const sz = 54 * (1 - i / 13); tr.at({ x, y: y - 30, w: sz, h: sz, r: sz, fill: P.white, opacity: 0.9 - i * 0.06 }); });
    BUG({ x: bx, y: by + 50, sc: 0.5, col: P.white, rot: t * 900 * (bi % 2 ? 1 : -1), sx: 1 + 0.35 * hq, sy: 1 - 0.3 * hq, shake: 1, wob: t, phase: t * 50, ant: sin(t * 40), spread: 1.6, legL: 1, dir: 1, order: 990 }); });
  card('ALL the<br>screens!', T.wall + 0.36, 22.42, { y: 960, size: 205, rot: -2 }); card('ALL<br>of them!', 22.46, 23.2, { y: 960, size: 205, rot: 2 }); card('TWICE!', 23.24, T.appr, { y: 960, size: 300, rot: -3 });

  // ================================================================ bar 16: Approve. It is launched
  const ship = Tx('Ship it', { size: 250, col: P.ink, order: 30, weight: 650 }); const REL = AV('release', { size: 520, order: 31, ink: P.ink, dab: P.orange, first: 'question', x: 0.7 }); const apill = B(32); const aT = Tx('Approve', { size: 190, col: P.white, order: 33, weight: 650 }); const aT2 = Tx('Approved', { size: 190, col: P.white, order: 33, weight: 650 }); const deny = Tx('Deny', { size: 130, col: GREY, order: 30, weight: 550 }); const ar = [0, 1].map(() => B(28));
  hit(T.appr, 26, 'land', 0.9); hit(T.click, 56, 'impact', 1); stage.cue(T.click + 0.01, 'press', 1, 0.5); stage.cue(T.click - 0.4, 'swell', 0.7, 0.5, { dur: 0.4 }); stage.cue(T.click + 0.1, 'whoosh', 0.8, 0.5, { dur: 0.4 });
  shot(T.appr, T.fly, P.white, (t) => { const ent = pop(t, T.appr, 5, 0.5); const ok = t >= T.click; const sq = ok ? ring(t - T.click, 5, 8) : 0; const pre = prog(t, T.click - 0.3, 0.3, E.in3); const py = 1100 + 26 * pre * (ok ? 0 : 1) + 40 * sq;
    ship.at(400, 330 - 300 * (1 - ent), 1); REL.at(900, 320 - 300 * (1 - ent), 1, 6 * sin(t * 8)); apill.at({ x: 540, y: py, w: 1000 * (1 + 0.05 * sq), h: 440 * (1 - 0.1 * sq), r: 220, fill: ok ? P.orange : P.ink }); (ok ? aT2 : aT).at(540, py, 1 - 0.06 * sq); deny.at(540, 1560 + 300 * (1 - ent), 1);
    if (ok) { ar.forEach((rb, i) => { const u = (t - T.click - 0.1 * i) / 0.55; if (u > 0 && u < 1) { rb.at({ x: 540, y: 1100, w: 900 + 2600 * u, h: 400 + 2600 * u, r: 2000, fill: P.orange, stroke: 40 * (1 - u), opacity: 1 - u }); } }); }
    const tp = prog(t, T.click - 0.34, 0.34, E.in3); const tb = prog(t, T.click + 0.05, 0.16, E.out3); thumb(760 + 600 * (1 - tp) + 700 * tb, 1180 + 500 * (1 - tp) + 500 * tb, -24, 340);
    const land = prog(t, T.appr, 0.12, E.in2); const skid = clamp((t - T.appr - 0.12) / 0.4, 0, 1); const gy = py - 220; let p;
    if (!ok) { const look = t > T.appr + 0.26; p = land < 1 ? stand(t, { x: 240, y: lerp(-300, gy, land), sc: 0.6, sy: 1.3, sx: 0.8, rot: 40 }) : (look ? stand(t, { x: 240 + 330, y: gy, sc: 0.6, dir: 1, lean: -0.3 * pre, sy: 1 - 0.2 * pre, sx: 1 + 0.2 * pre, ant: 1, spread: 1.8, shake: pre, wob: t }) : run(t, 1, { x: 240 + 330 * E.out3(min(1, skid * 2.6)), y: gy, sc: 0.6, lean: 0.42 - 0.9 * skid, sy: 0.8, sx: 1.25 })); }
    else { const u = (t - T.click) / 0.5; p = { x: 570 + 260 * u, y: gy - 2600 * u, sc: 0.6, rot: 900 * u, sy: 1.4, sx: 0.8, shake: 1, wob: t, ant: -1, spread: 2, phase: t * 50, legL: 1, dir: 1 }; }
    BUG({ ...p, col: P.ink, order: 60 }); });

  hit(T.fly, 20, 'whoosh', 0.8);
  shot(T.fly, T.sea, (t) => (t < T.fly + 0.4 ? P.white : P.orange), (t) => { const late = t >= T.fly + 0.4; streak.forEach((sk, i) => { const y = ((((i * 437 + t * 5600 * (late ? -1 : 1)) % 1500) + 1500) % 1500) + 640; sk.at({ x: 130 + i * 205, y, w: 22, h: 300, r: 11, fill: late ? P.white : P.ink }); });
    const u = (t - T.fly) / 0.8; BUG({ x: 540 + 120 * sin(t * 7), y: lerp(1640, 1420, bounce(u)), sc: 1.1 + 0.4 * bounce(u), rot: t * 1100, col: P.ink, sy: 1.1, sx: 0.95, shake: 1, wob: t, phase: t * 55, legL: 1, ant: sin(t * 40), spread: 2, dir: 1, order: 400 }); });
  card('No meeting?!', T.fly + 0.02, T.sea, { y: 300, size: 146, col: P.ink });
  // ================================================================ bar 17: the boat sweeps it off
  const sea = B(20); const waves = [0, 1, 2, 3, 4, 5, 6].map(() => B(19)); const pier = B(22); const post = B(21); const BOAT = AV('release', { size: 1500, order: 300, ink: P.ink, dab: P.white, first: 'working', x: 0.5 });
  hit(T.sea + 0.2, 20, 'land', 0.8); stage.cue(T.boat - 0.3, 'boat', 0.9, 0.7, { dur: 0.9 }); hit(T.boat + 0.12, 36, 'impact', 0.8); stage.cue(T.boat, 'whoosh', 0.9, 0.5, { dur: 0.5 });
  shot(T.sea, T.more, P.orange, (t) => { sea.at({ x: 540, y: 1700, w: 1300, h: 720, fill: P.ink }); waves.forEach((wv, i) => { const x = ((((i * 190 - t * 240) % 1330) + 1330) % 1330) - 120; wv.at({ x, y: 1345 + 8 * sin(t * 6 + i), w: 210, h: 90, r: 45, fill: P.ink }); });
    pier.at({ x: 200, y: 1215, w: 760, h: 50, r: 25, fill: P.ink }); post.at({ x: 430, y: 1330, w: 46, h: 220, fill: P.ink }); const bx = key(t, [[T.boat - 0.3, 2000], [T.boat + 0.12, 1040, E.in2], [T.more, -150, E.lin]]); BOAT.at(bx, 900 + 14 * sin(t * 7), [-1, 1], -3 + 2 * sin(t * 7));
    const land = prog(t, T.sea, 0.2, E.in2); const hitT = T.boat + 0.12; let p;
    if (t < T.sea + 0.2) { p = { x: 330, y: lerp(-200, 1190, land), sc: 0.6, rot: 500 * (1 - land), sy: 1.3, sx: 0.8, shake: 1, wob: t, dir: 1 }; }
    else if (t < hitT) { const sq = ring(t - T.sea - 0.2, 5, 9); const see = prog(t, T.sea + 0.5, 0.12); const back = prog(t, T.boat - 0.25, 0.37, E.in2); p = stand(t, { x: 330 - 150 * back, y: 1190, sc: 0.6, sy: 1 - 0.3 * sq + 0.14 * see, sx: 1 + 0.3 * sq - 0.08 * see, lean: -0.3 * see - 0.3 * back, ant: 1, spread: 1 + see, shake: back, wob: t, phase: t * 40 * back, dir: 1 }); }
    else { p = { x: bx - 330, y: 1190 - 60 * abs(sin(t * 20)), sc: 0.6, flat: 0.9, rot: -20, phase: t * 50, legL: 1, dir: -1, ant: -1, spread: 2, shake: 1, wob: t }; }
    BUG({ ...p, col: P.ink, order: 400 }); });
  card('A BOAT?!', T.sea + 0.86, T.more - 0.05, { y: 360, size: 240, rot: -4 });

  // ================================================================ 2 bars: soaked, it sees the crowd. New agents pop up all around until the frame is full (studio/crowd.js plus the known ones)
  const CN = [...CROWD_NAMES.map((n) => CROWD[n]), 'investigator', 'fixer', 'reviewer', 'qa', 'security', 'tests']; const CS = ['idle', 'done', 'thinking', 'working']; const SPOT = [[150, 190], [420, 150], [690, 200], [940, 160], [110, 880], [975, 870], [540, 1540], [230, 1230], [120, 1000], [960, 980], [140, 1420], [950, 1400], [200, 1740], [470, 1780], [740, 1750], [960, 1760], [330, 1560], [760, 1570]];
  const CR = SPOT.map(([x, y], i) => ({ a: AV(CN[(i * 5) % 18], { size: 330, order: 200 + i, ink: P.paper, dab: P.orange, first: 'idle', x: 0.5 }), x, y, t0: T.more + 0.4 + 0.12 * i })); for (const c of CR) { c.a.go('working', c.t0 + 0.25); } void CS; for (const c of CR) { stage.cue(c.t0, 'pop', 0.6, c.x / 1080); } const drops = [0, 1, 2, 3, 4].map(() => B(390));
  hit(T.more, 24, 'land', 0.8); stage.cue(T.end - 0.3, 'swell', 0.9, 0.5, { dur: 0.3 });
  shot(T.more, T.end, P.ink, (t) => { const col = prog(t, T.end - 0.28, 0.28, E.in3); const land = prog(t, T.more, 0.12, E.in2); const sq = t > T.more + 0.12 ? ring(t - T.more - 0.12, 5, 9) : 0;
    CR.forEach((c, i) => { if (t < c.t0) { return; } const k = pop(t, c.t0, 5, 0.4) * (1 - col); const [, f] = beatOf(t, T.more); const bop = 0.05 * max(0, 1 - f * 3) * (i % 2 ? 1 : -1); c.a.at(lerp(c.x, 540, col), lerp(c.y, 640, col) - 20 * abs(bop) * 10, (0.2 + 0.8 * k) * (k > 0 ? 1 : 0) + bop, ((i * 37) % 30) - 15 + 20 * bop); });
    const look = floor((t - T.more) / 0.4) % 2 ? 1 : -1; const pan = prog(t, T.more + 0.8, 0.2);
    drops.forEach((d, i) => { const u = (((t - T.more) * 1.7 + i * 0.23) % 1); if (t < T.end - 0.3) { d.at({ x: 540 + (i - 2) * 62, y: 1140 + 240 * u * u, w: 20, h: 36 * (1 - u * 0.5), r: 10, fill: P.white, opacity: 1 - u }); } });
    BUG(stand(t, { x: 540, y: lerp(-200, 1250, land) + 500 * col, sc: 0.8 * (1 - 0.5 * col), col: P.white, sy: 1 - 0.3 * sq - 0.08 * pan, sx: 1 + 0.3 * sq + 0.06 * pan, ant: pan ? 1 : -1, spread: pan ? 2 : 0.4, dir: pan ? look : 1, shake: pan, wob: t, phase: 0, order: 400 })); });
  card('Wait.', T.more + 0.06, T.more + 0.8, { y: 560, size: 300 }); card('MORE<br>of them?!', T.more + 0.82, T.end - 0.3, { y: 560, size: 180 });

  // ================================================================ bars 18-19: end card on the downbeat; one last tiny gag
  const END = AV('handoff', { size: 760, order: 60, ink: P.white, dab: P.ink, x: 0.5 }); const nameT = Tx('Handoff AI', { size: 216, col: P.white, order: 61 }); const tagT = Tx('Bugs hate it.', { size: 150, col: P.white, order: 61, weight: 550 }); const base = B(10); void base; const lineT = Tx('Build an agent for any job.', { size: 74, col: P.white, order: 61, weight: 550 }); stage.cue(T.tag + 0.5, 'tick', 0.6, 0.5);
  hit(T.end, 40, 'impact', 1); hit(T.name, 20, 'stamp', 0.9); hit(T.tag, 14, 'stamp', 0.8); hit(T.gag + 0.16, 10, 'land', 0.6); stage.cue(T.gag + 0.92, 'whoosh', 0.5, 0.7, { dur: 0.3 });
  END.go('working', T.name); END.go('idle', T.tag + 0.2);
  shot(T.end, T.D + 0.1, P.orange, (t) => { const a = pop(t, T.end, 4.5, 0.42); const b = pop(t, T.name, 5, 0.45); const c = pop(t, T.tag, 5, 0.45); const [, f] = beatOf(t, T.end); const bop = t < T.gag ? max(0, 1 - f * 3.5) : 0; const lean = prog(t, T.gag + 0.45, 0.14, E.out3) * (1 - prog(t, T.gag + 0.95, 0.2, E.io3)); const hop = t >= T.gag + 1.0 ? bounce(clamp((t - T.gag - 1.0) / 0.24, 0, 1)) : 0;
    END.at(540 + 60 * lean, 640 - 30 * bop - 90 * hop + 40 * lean, [(0.3 + 0.7 * a) * (1 + 0.05 * bop), (0.3 + 0.7 * a) * (1 - 0.05 * bop + 0.06 * hop)], 8 * (1 - a) + 14 * lean - 4 * bop * (floor((t - T.end) / BT) % 2 ? 1 : -1));
    if (t >= T.name) { nameT.at(540, 1180 + 10 * bop, 0.4 + 0.6 * b, 0); } if (t >= T.tag) { tagT.at(540, 1420, 0.4 + 0.6 * c, 0); } if (t >= T.tag + 0.5) { lineT.at(540, 1640 + 40 * (1 - pop(t, T.tag + 0.5, 5, 0.6)), 1, 0); }
    if (t >= T.gag) { const u = t - T.gag; const fall = prog(t, T.gag, 0.16, E.in2); const sq = u > 0.16 ? ring(u - 0.16, 5, 9) : 0; const seen = u > 0.5; const go = prog(t, T.gag + 0.92, 0.3, E.in3); const ant = prog(t, T.gag + 0.87, 0.05);
      const p = go > 0 ? run(t, 1, { x: 800 - 70 * sin(PI * ant) * (go < 0.2 ? 1 : 0) + 900 * go, y: 1098 }) : stand(t, { x: 800, y: lerp(-200, 1098, fall), rot: 300 * (1 - fall), sy: 1 - 0.3 * sq + (seen ? 0.12 : 0), sx: 1 + 0.3 * sq - (seen ? 0.08 : 0), ant: seen ? 1 : 0.2, spread: seen ? 2 : 1, dir: seen ? -1 : 1, shake: seen ? 0.5 : 0, wob: t, phase: 0 }); BUG({ ...p, sc: 0.46, col: P.ink, order: 400 }); } });

  return (t) => { shx = 0; shy = 0; for (const [ht, a] of HITS) { if (t >= ht && t < ht + 0.5) { const r = ring(t - ht, 6, 14); shy += a * r; shx += a * 0.4 * r * (ht * 10 % 2 > 1 ? 1 : -1); } }
    for (const s of all) { s.visible = false; } bp = null; for (const [t0, t1, fn] of shots) { if (t >= t0 && t < t1) { fn(t); } }
    if (bp) { bug.order = bp.order ?? 900; bug.pose({ ...bp, x: bp.x + shx, y: bp.y + shy }); } else { bug.visible = false; } };
} };
