// Film 5 "I'm a bug": vertical, one continuous world the camera drops, climbs and whips through. The hero is a small ink blot.
// 90 BPM swung; cut to audio/film5/words.json. Black and white; orange is danger. The interface is drawn as film shapes (DIRECTION-3, section 6).
import { clamp, lerp, E, prog, spring, ring, key, typist, h } from '../studio/studio.js';
import { flat, P } from '../studio/flat.js';

const W = 1080; const H = 1920; const { PI, sin, cos, max, abs, exp } = Math;
const L1 = 'Checkout button does'; const L2 = 'nothing on my phone.'; const SENT = `${L1} ${L2}`; const GREY = '#8C887F';
const Y = { home: 0, thread: 2200, compose: -2200, screens: 4400, approve: 6600, sea: 8600 };

// ---------------------------------------------------------------- the bug: one path, redrawn every frame
const rnd = (i) => { const x = sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const smooth = (p) => { const n = p.length; let d = ''; for (let i = 0; i < n; i++) { const a = p[(i - 1 + n) % n]; const b = p[i]; const c = p[(i + 1) % n]; const e = p[(i + 2) % n];
  if (i === 0) { d += `M${b[0].toFixed(2)} ${b[1].toFixed(2)}`; } d += `C${(b[0] + (c[0] - a[0]) / 6).toFixed(2)} ${(b[1] + (c[1] - a[1]) / 6).toFixed(2)} ${(c[0] - (e[0] - b[0]) / 6).toFixed(2)} ${(c[1] - (e[1] - b[1]) / 6).toFixed(2)} ${c[0].toFixed(2)} ${c[1].toFixed(2)}`; } return `${d}Z`; };
/** pose → path d in a 240 x 240 box, ground contact at (120, 190).
 *  sx, sy squash; lean skews with height; dir = which way it faces; phase = gait; legL leg length 0..1; rear raises the front pair; flat = lying down; shake = tremble; twitch = one leg */
const bugPath = ({ sx = 1, sy = 1, lean = 0, dir = 1, phase = 0, legL = 1, rear = 0, flat: fl = 0, wob = 0, shake = 0, twitch = 0 }) => {
  const rx = 46 * sx * (1 + 0.42 * fl); const ry = 37 * sy * (1 - 0.5 * fl); const lift = 13 * legL * (1 - fl) + 2; const N = 36; const pts = []; const th = ((-PI / 2 + dir * 0.95) + 2 * PI) % (2 * PI);
  for (let i = 0; i < N; i++) { const a = (i / N) * 2 * PI; const dth = abs((((a - th + PI) % (2 * PI)) + 2 * PI) % (2 * PI) - PI);
    const lump = 1 + 0.06 * sin(2 * a + 1.3 + wob) + 0.045 * sin(3 * a + 4.1 - wob * 1.3) + 0.03 * sin(5 * a + 0.7 + wob * 0.6) + 0.17 * (1 - fl * 0.6) * exp(-(dth * dth) / 0.2) + shake * 0.035 * sin(a * 7 + wob * 40);
    let x = rx * lump * cos(a); let y = -ry + ry * lump * sin(a); if (y > -3) { y = -3 + (y + 3) * 0.22; } x += lean * -y * 0.55; pts.push([120 + x, 190 - lift + y]); }
  let d = `${smooth(pts)}|`;
  if (legL > 0.02) { for (let k = 0; k < 6; k++) { const u = (k % 3) / 2 - 0.5; const side = k < 3 ? -1 : 1; const bx = 120 + rx * (side * 0.34 + u * 0.5) * 0.9 + lean * 4; const by = 190 - lift - 5;
    const sw = sin(phase + k * 2.1) * 8; const up = max(0, cos(phase + k * 2.1)) * 5 * legL; let fx = bx + sw + side * 5 * (1 + fl * 3) + rnd(k) * 3; let fy = 190 - up * (1 - fl) - fl * 3; const wdt = 3.4;
    const front = (side === dir && (k % 3) !== 0); if (front && rear > 0) { const wv = sin(phase * 1.7 + k) * 7; fx = lerp(fx, bx + dir * (19 + wv * 0.4), rear); fy = lerp(fy, by - 21 - wv, rear); }
    if (k === 5 && twitch) { fx += 16 * twitch; fy -= 12 * abs(twitch); }
    const nx = -(fy - by); const ny = fx - bx; const nl = Math.hypot(nx, ny) || 1; const ox = (nx / nl) * wdt; const oy = (ny / nl) * wdt;
    d += `M${(bx - ox).toFixed(2)} ${(by - oy).toFixed(2)}L${(bx + ox).toFixed(2)} ${(by + oy).toFixed(2)}L${(fx + ox * 0.28).toFixed(2)} ${(fy + oy * 0.28).toFixed(2)}L${(fx - ox * 0.28).toFixed(2)} ${(fy - oy * 0.28).toFixed(2)}Z`; } }
  return d; };
const makeBug = (stage, { base = 300, order = 5000, col = P.ink } = {}) => { const el = h('div'); el.innerHTML = `<svg viewBox="0 0 240 240" width="${base}" height="${base}" style="display:block;overflow:visible"><path fill="${col}"/><path fill="${col}"/></svg>`; const [path, legs] = el.querySelectorAll('path');
  const s = stage.sheet(el, { w: base, h: base, space: 'screen', order, anchor: [0.5, 190 / 240], visible: false }); let last = '';
  s.pose = (p) => { const d = bugPath(p); if (d !== last) { last = d; const [a, b] = d.split('|'); path.setAttribute('d', a); legs.setAttribute('d', b); } s.pos = [p.x, p.y, 0]; s.rot = [0, 0, p.rot ?? 0]; s.scale = p.sc ?? 1; s.visible = p.visible ?? true; }; return s; };

const FONT = 'font-family:Geist,system-ui,sans-serif;letter-spacing:-0.03em;color:#1C1B19';
const CHECK = '<svg viewBox="0 0 24 24" style="width:56%;height:56%"><path d="M4.5 12.8l4.8 4.8L19.5 6.8" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export default { width: W, height: H, fps: 60, duration: 49.33, bg: P.paper, setup: (stage) => {
  const F = flat(stage); F.backdrop(P.paper); const acts = [];
  const pop = (t, t0, f = 3.2, z = 0.5) => (t < t0 ? 0.001 : max(0.001, spring(t - t0, f, z)));
  const within = (t, a, b) => t >= a && t < b; const pulse = (t, t0, d = 0.3) => (t < t0 || t > t0 + d ? 0 : sin((PI * (t - t0)) / d));
  const hopY = (t, t0, d, hgt) => (t < t0 || t > t0 + d ? 0 : hgt * 4 * ((t - t0) / d) * (1 - (t - t0) / d));
  const dom = (html, w, hh, order) => { const s = stage.sheet(h('div', { html }), { w, h: hh, space: 'screen', order, visible: false }); return s; };
  const camY = (t) => key(t, [[0, Y.home], [9.62, Y.home], [10.02, Y.thread, E.io3], [16.9, Y.thread], [17.55, Y.compose, E.io4], [22.74, Y.compose], [23.12, Y.home, E.io4], [28.85, Y.home], [29.5, Y.screens, E.io4], [38.0, Y.screens], [38.5, Y.approve, E.io4], [39.55, Y.approve], [40.2, Y.sea, E.io4], [50, Y.sea]]);
  for (const [tw, d] of [[9.82, 0.4], [17.2, 0.6], [22.93, 0.4], [29.2, 0.6], [38.25, 0.5], [39.9, 0.6]]) { stage.cue(tw, 'whoosh', 0.7, 0.5, { dur: d }); }
  const say = (str, t0, t1, Yw, { x = W / 2, y = 500, size = 150, col = P.ink, anchor = [0.5, 0.5], order = 60, weight = 600 } = {}) => { const s = F.text(anchor[0] === 0.5 ? `<div style="text-align:center">${str}</div>` : str, { size, col, order, anchor, weight, html: true, visible: false, lh: 1.02 }); s.el.style.overflow = 'hidden';
    acts.push((t, cy) => { const on = within(t, t0, t1) && abs(Yw - cy) < 2000; s.visible = on; if (on) { s.pos = [x, y + Yw - cy, 0]; const u = prog(t, t0, 0.26, E.out4); const v = prog(t, t1 - 0.14, 0.14, E.in3); s.content.style.transform = `translateY(${((1 - u) * 110 - v * 110).toFixed(2)}%)`; } }); return s; };

  // ================================================================ HOME: the checkout button it lives in
  const TOP = 1240; const PILL = [540, 1340, 880, 200];
  const sheetBox = F.box({ order: 10 }); const pill = F.box({ order: 30 }); const pillT = F.text('Pay now', { size: 88, col: P.white, order: 31, anchor: [0.5, 0.5], visible: false }); const finger = F.box({ order: 40 }); const tap = F.box({ order: 39 });
  const rowA = F.text('Desk lamp', { size: 64, weight: 600, order: 11, anchor: [0, 0.5], visible: false }); const rowB = F.text('$48', { size: 64, weight: 600, order: 11, anchor: [1, 0.5], visible: false });
  const tally = [0, 1, 2].map(() => F.box({ order: 12 })); const TT = [5.78, 6.14, 6.46];
  say('Hi.', 1.3, 2.0, Y.home, { y: 800, size: 360 }); say('I’m a bug.', 2.04, 3.5, Y.home, { y: 800, size: 216 }); say('Quiet.', 8.79, 9.6, Y.home, { y: 800, size: 250 }); say('I live here.', 3.6, 5.5, Y.home, { y: 800, size: 180 }); say('Nice place.', 7.25, 8.7, Y.home, { y: 800, size: 180 }); say('Okay.', 26.5, 27.25, Y.home, { y: 505, size: 170 });
  stage.cue(1.0, 'pop', 0.8, 0.5); for (const tt of TT) { stage.cue(tt, 'tick', 0.6, 0.75); } for (const tt of [7.92, 8.24]) { stage.cue(tt, 'press', 0.6, 0.3); } stage.cue(4.8, 'land', 0.4, 0.7); stage.cue(5.02, 'land', 0.4, 0.7);
  acts.push((t, cy) => { const oy = Y.home - cy; const on = abs(oy) < 2000; for (const s of [sheetBox, pill, pillT, finger, tap, rowA, rowB, ...tally]) { s.visible = false; } if (!on) { return; }
    const jig = -16 * (pulse(t, 0.02, 0.22) + pulse(t, 0.5, 0.16) + pulse(t, 0.7, 0.2)) + 7 * (max(0, ring(t - 4.8, 3.4, 9)) + max(0, ring(t - 5.02, 3.4, 9))) + 9 * (pulse(t, 7.88, 0.2) + pulse(t, 8.2, 0.2)) + 8 * max(0, ring(t - 23.12, 3, 8));
    sheetBox.put({ x: 540, y: 905 + oy, w: 1000, h: 1310, r: 70, fill: P.white }); rowA.visible = rowB.visible = pillT.visible = true; rowA.pos = [110, 370 + oy, 0]; rowB.pos = [970, 370 + oy, 0];
    pill.put({ x: PILL[0], y: PILL[1] + oy + jig, w: PILL[2], h: PILL[3], r: 100, fill: P.ink }); pillT.pos = [PILL[0], PILL[1] + oy + jig, 0];
    tally.forEach((s, i) => { const g = prog(t, TT[i], 0.1, E.out3); s.put({ x: 850 + i * 38, y: 1120 + oy, w: 13, h: 92 * g, r: 7, fill: P.ink, rot: 6 - i * 5, visible: t >= TT[i] }); });
    if (within(t, 7.55, 8.75)) { const u = prog(t, 7.55, 0.3, E.out3); const v = prog(t, 8.45, 0.3, E.in2); const dn = pulse(t, 7.88, 0.2) + pulse(t, 8.2, 0.2); const fr = 64 * (1 - 0.15 * dn); finger.put({ x: 290 - 500 * (1 - u) - 500 * v, y: 1380 + oy + 600 * (1 - u) + 700 * v - 16 * (1 - dn), w: 2 * fr, h: 2 * fr, r: 2 * fr, fill: GREY });
      for (const tt of [7.92, 8.24]) { if (within(t, tt, tt + 0.3)) { const q = (t - tt) / 0.3; const rr = lerp(60, 150, E.out3(q)); tap.put({ x: 290, y: 1380 + oy, w: 2 * rr, h: 2 * rr, r: 2 * rr, fill: GREY, stroke: lerp(12, 2, q), opacity: 1 - q }); } } } });

  // ================================================================ THREAD: three people, one sentence
  const GT = 1560; const floorT = F.box({ order: 30 }); const sendT = F.box({ order: 31 });
  const WHO = [['Dana', '3 weeks ago', P.ink], ['Sam', '2 weeks ago', GREY], ['Priya', 'last week', P.ink]]; const CT = [11.7, 12.26, 12.98]; const CH = 300;
  const cards = WHO.map(([name, time, col]) => dom(`<div style="width:960px;height:${CH}px;background:#fff;border-radius:50px;display:flex;gap:34px;padding:42px 44px;box-sizing:border-box;${FONT}"><div style="width:96px;height:96px;border-radius:50%;background:${col};flex-shrink:0"></div><div><div style="font-size:56px;font-weight:650;line-height:1">${name} <span style="color:${GREY};font-weight:500">${time}</span></div><div style="font-size:64px;font-weight:550;line-height:1.1;margin-top:16px">We should really<br>look at that.</div></div></div>`, 960, CH, 20));
  const CYs = [GT - 70 - CH * 2.5 - 48, GT - 70 - CH * 1.5 - 24, GT - 70 - CH * 0.5]; CT.forEach((tt) => { stage.cue(tt, 'land', 0.6, 0.5); stage.cue(tt - 0.2, 'flyby', 0.4, 0.5); });
  acts.push((t, cy) => { const oy = Y.thread - cy; const on = abs(oy) < 2000 && t > 9; floorT.visible = sendT.visible = false; cards.forEach((c) => { c.visible = false; }); if (!on) { return; }
    floorT.put({ x: 540, y: GT + 150 + oy, w: 1000, h: 300, r: 70, fill: P.white }); sendT.put({ x: 930, y: GT + 150 + oy, w: 150, h: 150, r: 150, fill: P.ink });
    cards.forEach((c, i) => { const tt = CT[i]; if (t < tt - 0.3) { return; } c.visible = true; const u = prog(t, tt - 0.3, 0.3, E.in2); let below = 0; for (let j = i + 1; j < 3; j++) { below += 8 * max(0, ring(t - CT[j], 3, 8)); } c.pos = [540, lerp(-400, CYs[i], u) + oy + 12 * max(0, ring(t - tt, 3.2, 8)) + below, 0]; c.rot = [0, 0, (1 - u) * (i - 1) * 4 + 1.2 * ring(t - tt, 3, 8) * (i % 2 ? 1 : -1)]; }); });

  // ================================================================ COMPOSE: somebody types one line
  const CC = [540, 1010]; const CMH = 470; const GCm = CC[1] - CMH / 2; const cmp = dom(`<div style="width:980px;height:${CMH}px;background:#fff;border-radius:70px;box-sizing:border-box;padding:56px 60px;position:relative;${FONT};font-size:76px;font-weight:600;line-height:1.14"><div class="tx"></div><div class="sd" style="position:absolute;right:40px;bottom:40px;width:150px;height:150px;border-radius:50%;background:#1C1B19;display:grid;place-items:center"><svg viewBox="0 0 24 24" width="78" height="78"><path d="M12 19.5V5M5.5 11.5L12 5l6.5 6.5" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></div></div>`, 980, CMH, 30);
  const tx = cmp.el.querySelector('.tx'); const sd = cmp.el.querySelector('.sd'); const ty = typist(SENT, { t0: 18.9, t1: 20.8, seed: 11, stage, x: 0.5 }); const sentAt = 21.33; stage.cue(sentAt, 'press', 1, 0.8); stage.cue(21.7, 'stamp', 0.8, 0.5); let cKey = '';
  say('One.', 21.7, 22.74, Y.compose, { y: 1560, size: 400 }); say('I love that sentence.', 14.8, 16.85, Y.thread, { y: 372, size: 104 }); const fing2 = F.box({ order: 40 });
  acts.push((t, cy) => { const oy = Y.compose - cy; const on = abs(oy) < 2000 && within(t, 16.5, 23.5); cmp.visible = on; fing2.visible = false; if (!on) { return; } const pr = pulse(t, sentAt - 0.06, 0.2);
    const k = t >= sentAt + 0.05 ? 0 : ty.count(t); const car = t > 18.2 && t < sentAt && (k > 0 && t < 20.85 ? true : ((t / 0.6) % 1) < 0.55); const kk = `${k}|${car}|${pr.toFixed(2)}`;
    cmp.pos = [CC[0], CC[1] + oy + 8 * max(0, ring(t - sentAt, 3.4, 8)), 0]; cmp.scale = [1 + 0.012 * pulse(t, sentAt, 0.2), 1 - 0.03 * pulse(t, sentAt, 0.2)];
    if (kk !== cKey) { cKey = kk; const a = SENT.slice(0, k); const caret = `<span style="display:inline-block;width:9px;height:0.95em;vertical-align:-0.12em;margin-left:5px;border-radius:4px;background:${car ? '#1C1B19' : 'transparent'}"></span>`; tx.innerHTML = (k <= L1.length ? a : `${L1}<br>${a.slice(L1.length + 1)}`) + (t > 18.2 && t < sentAt ? caret : ''); sd.style.transform = `scale(${(1 - 0.18 * pr).toFixed(3)})`; }
    if (within(t, 20.95, 21.9)) { const u = prog(t, 20.95, 0.32, E.out3); const v = prog(t, sentAt + 0.2, 0.3, E.in2); const fr = 64 * (1 - 0.15 * pr); fing2.put({ x: 905 + 400 * (1 - u) + 400 * v, y: CC[1] + CMH / 2 - 100 + oy + 600 * (1 - u) + 700 * v - 14 * (1 - pr), w: 2 * fr, h: 2 * fr, r: 2 * fr, fill: GREY }); } });

  // ================================================================ the giants: the lens and the wrench
  const GS = 1500; const GU = GS / 116; const LR = 26.6;
  const INV = F.av('investigator', { size: GS, order: 4000, ink: P.ink, dab: P.orange, first: 'working', x: 0.5, dabOn: () => false }); const lensFill = F.box({ order: 3990 }); const big = makeBug(stage, { base: 1300, order: 3995 }); INV.s.visible = false;
  const lensU = (t) => { const d = INV.a.pose(t).d?.[0] ?? { x: 43, y: 42 }; return [43 + (d.x - 43) * 5, 41 + (d.y - 42) * 5]; };
  const FIX = F.av('fixer', { size: GS, order: 4000, ink: P.ink, dab: P.orange, first: 'working', x: 0.5 }); FIX.s.visible = false;
  const CAUGHT = 25.67; const lensAt = (t) => [key(t, [[23.3, 1350], [23.95, 800, E.out3], [24.25, 800], [24.75, 300, E.io3], [25.05, 300], [CAUGHT, 620, E.out4], [27.0, 620], [27.5, 1500, E.in3]]), key(t, [[23.3, -500], [23.95, 1040, E.out3], [24.25, 1040], [24.75, 1090, E.io3], [25.05, 1090], [CAUGHT, 1100, E.out4], [27.0, 1100], [27.5, -700, E.in3]])];
  stage.cue(23.6, 'lens', 0.8, 0.7, { dur: 0.7 }); stage.cue(24.5, 'lens', 0.6, 0.3, { dur: 0.5 }); stage.cue(CAUGHT, 'stamp', 0.9, 0.55); stage.cue(27.3, 'whoosh', 0.5, 0.6, { dur: 0.4 });
  const SNAP = [28.12, 28.46]; const jawAt = (t) => [key(t, [[27.45, -700], [27.95, 470, E.out3], [SNAP[0], 610, E.in3], [SNAP[0] + 0.12, 560, E.out3], [SNAP[1], 790, E.in3], [28.7, 760, E.out3], [29.1, -900, E.in3]]), key(t, [[27.45, 700], [27.95, 1050, E.out3], [SNAP[0], 1150, E.in3], [SNAP[0] + 0.12, 1080, E.out3], [SNAP[1], 1150, E.in3], [28.7, 1090, E.out3], [29.1, 900, E.in3]])];
  for (const s of SNAP) { stage.cue(s, 'wrench', 1, 0.6, { dur: 0.25 }); stage.cue(s, 'stamp', 0.7, 0.6); }
  acts.push((t, cy) => { const oy = Y.home - cy; INV.s.visible = lensFill.visible = big.visible = FIX.s.visible = false;
    if (within(t, 23.3, 27.5)) { const L = lensAt(t); const lu = lensU(t); const k = 1 + 0.04 * ring(t - CAUGHT, 3, 7); INV.draw(t); INV.s.visible = true; INV.s.scale = k; INV.s.pos = [L[0] - (lu[0] - 50) * GU * k, L[1] + oy - (lu[1] - 50) * GU * k, 0];
      if (t >= CAUGHT) { const R = 0.86 * LR * GU * k; lensFill.put({ x: L[0], y: L[1] + oy, w: 2 * R, h: 2 * R, r: 2 * R, fill: P.orange }); const low = prog(t, 26.5, 0.5, E.io3);
        big.pose({ x: L[0] - 10, y: L[1] + oy + 150, sx: 1 - 0.04 * low, sy: 1.02 - 0.2 * low + 0.1 * pop(t, CAUGHT, 5, 0.4), dir: 1, legL: 1, rear: 1 - low, phase: 1.2, shake: 1 - 0.7 * low, wob: t * (1 - low * 0.8), sc: 0.62, lean: -0.12 * (1 - low) }); } }
    if (within(t, 27.45, 29.1)) { const J = jawAt(t); const d = FIX.a.pose(t).d?.[0] ?? { x: 50, y: 30 }; let bite = 0; for (const s of SNAP) { bite += pulse(t, s - 0.1, 0.2); } FIX.draw(t); FIX.s.visible = true; FIX.s.rot = [0, 0, -24 + 24 * bite]; const r = (FIX.s.rot[2] * PI) / 180; const dx = (d.x - 50) * GU; const dy = (d.y - 50) * GU; FIX.s.pos = [J[0] - (dx * cos(r) - dy * sin(r)), J[1] + oy - (dx * sin(r) + dy * cos(r)), 0]; } });

  // ================================================================ SCREENS: smaller and smaller; then the sky comes down
  const FL = 1700; const device = (w, hh, order) => { const b = F.box({ order }); const fin = b.el.firstElementChild ?? b.el; fin.style.position = 'relative'; const r = Math.min(w, hh) * 0.16; const c = h('div'); c.style.cssText = `position:absolute;inset:14px;border-radius:${r - 12}px;background:#fff;display:grid;place-items:center`;
    c.innerHTML = `<div class="pl" style="position:absolute;left:12%;right:12%;bottom:9%;height:${Math.min(hh * 0.16, 90)}px;border-radius:99px;background:#1C1B19"></div><div class="th" style="position:absolute;left:12%;right:12%;top:10%;bottom:${hh > w ? 34 : 38}%;border-radius:${r * 0.5}px;background:#EFECE6"></div><div class="ok" style="display:none;width:100%;height:100%;place-items:center">${CHECK}</div>`; fin.append(c); let st = null;
    b.ok = (v) => { if (v !== st) { st = v; c.style.background = v ? P.orange : '#fff'; c.querySelector('.pl').style.display = c.querySelector('.th').style.display = v ? 'none' : ''; c.querySelector('.ok').style.display = v ? 'grid' : 'none'; } }; b.w0 = w; b.h0 = hh; b.r0 = r; b.payTop = hh / 2 - 14 - hh * 0.09 - Math.min(hh * 0.16, 90); return b; };
  const SCR = [[400, 520, 660, 500], [780, 1010, 400, 640], [280, 1330, 230, 370], [720, FL - 85, 150, 170]]; const scr = SCR.map(([x, y, w, hh]) => { const b = device(w, hh, 20); return { b, x, y, w, hh, payY: y + b.payTop }; });
  const QA = F.av('qa', { size: 1400, order: 15, ink: P.ink, dab: P.orange, first: 'working', x: 0.6 }); QA.s.visible = false; const floorS = F.box({ order: 18 });
  const PRESS = 36.33; const NH = 10; const HT = (k) => PRESS + k / 6; const TX = [720, 520, 320, 130, 560, 790, 970, 540, 320, 120]; const LEAP = [0, 0, 0, 1, 0, 0, 1, 0, 0, 0]; const SPLIT = 35.6;
  const SLOT = [[190, 300, 290, 380], [540, 280, 300, 400], [890, 300, 290, 380], [150, 715, 230, 310], [410, 700, 230, 310], [670, 715, 230, 310], [930, 700, 230, 310], [220, 1045, 330, 230], [540, 1060, 330, 230], [860, 1045, 330, 230]]; const DK = [5, 8, 1, 3, 9, 0, 6, 4, 7, 2];
  const DV = SLOT.map(([x, y, w, hh], k) => { const b = device(w, hh, 3000 + k); return { b, w, hh, x, y }; });
  stage.cue(PRESS, 'impact', 0.8, 0.65); for (let k = 0; k < NH; k++) { stage.cue(HT(k), 'press', 0.8, TX[k] / W); stage.cue(HT(k) + 0.03, 'tick', 0.7, TX[k] / W); } stage.cue(34.6, 'swell', 0.6, 0.5, { dur: 1.0 }); stage.cue(SPLIT, 'pop', 0.9, 0.5); 
  say('Nobody checks<br>small screens.', 32.16, 34.4, Y.screens, { x: 60, y: 960, size: 72, anchor: [0, 0.5] }); say('They check<br>small screens.', 34.75, 36.25, Y.screens, { y: 1340, size: 112 });
  const HOPS = [29.95, 30.72, 31.2, 32.2]; for (const tt of HOPS) { stage.cue(tt + 0.32, 'tick', 0.5, 0.5); }
  acts.push((t, cy) => { const oy = Y.screens - cy; const on = abs(oy) < 2000 && t > 28; QA.s.visible = floorS.visible = false; scr.forEach((s) => { s.b.visible = false; }); DV.forEach((d) => { d.b.visible = false; }); if (!on) { return; }
    let beat = 0; for (let k = 0; k < NH; k++) { beat += max(0, ring(t - HT(k), 5, 14)); }
    floorS.put({ x: 540, y: FL + 17 + oy + 5 * beat, w: 1000, h: 34, r: 17, fill: P.ink });
    scr.forEach((s, i) => { const sqz = i === 3 ? pulse(t, PRESS - 0.02, 0.4) : 0; const away = i < 3 ? prog(t, 34.62 + i * 0.1, 0.55, E.in2) : 0; if (away >= 1) { return; }
      s.b.put({ x: s.x + (i % 2 ? 500 : -500) * away, y: s.y + oy + s.hh * 0.2 * sqz + 2300 * away * away + (i === 3 ? 5 * beat : 0), w: s.w, h: s.hh, r: s.b.r0, fill: P.ink, rot: (i % 2 ? 50 : -50) * away + (i === 3 ? 5 * sin((t - 33.2) * 9) * prog(t, 33.2, 0.2) * (1 - prog(t, 33.95, 0.15)) : 0), scale: [1 + 0.14 * sqz, 1 - 0.4 * sqz] }); s.b.ok(i === 3 && t >= PRESS + 0.02); });
    if (within(t, 34.4, SPLIT + 0.12)) { const g = 1 - prog(t, SPLIT, 0.12, E.in2); QA.draw(t); QA.s.visible = true; QA.s.pos = [600, key(t, [[34.4, -900], [35.0, 620, E.out3], [SPLIT - 0.2, 640], [SPLIT, 560, E.io2]]) + oy, 0]; QA.s.scale = max(0.001, g) * (1 + 0.05 * pulse(t, SPLIT - 0.25, 0.25)); }
    // the sky of devices: QA bursts into a ceiling of screens, and they hammer down one by one, six to the second
    DV.forEach((d, i) => { if (t < SPLIT) { return; } const g = prog(t, SPLIT + i * 0.03, 0.34, E.back); let x = lerp(540, d.x, g); let y = lerp(600, d.y, g) + 12 * sin(t * 4 + i * 1.7); let hit = 0; let rot = 4 * sin(t * 2.6 + i * 2);
      for (let k = 0; k < NH; k++) { if (DK[k] !== i) { continue; } const ht = HT(k); if (t < ht - 0.3 || t > ht + 0.36) { continue; } const rest = FL - d.hh / 2 - (k === 0 ? 100 : 0); rot = 0;
        if (t < ht - 0.1) { const u = prog(t, ht - 0.3, 0.2, E.out3); x = lerp(d.x, TX[k], u); y = d.y - 70 * u; } else if (t < ht) { const u = E.in3((t - ht + 0.1) / 0.1); x = TX[k]; y = lerp(d.y - 70, rest, u); } else { const u = prog(t, ht + 0.06, 0.3, E.io3); x = lerp(TX[k], d.x, u); y = lerp(rest, d.y, u); hit = pulse(t, ht - 0.01, 0.14); } }
      const wave = 0.07 * pulse(t, 37.86 + 0.012 * i, 0.16); d.b.put({ x, y: y + oy + d.hh * 0.07 * hit, w: d.w, h: d.hh, r: d.b.r0, fill: P.ink, rot, scale: [g * (1 + 0.12 * hit + wave), g * (1 - 0.14 * hit + wave)] }); let ok = false; for (let k = 0; k < NH; k++) { if (DK[k] === i && t >= HT(k)) { ok = true; } } d.b.ok(ok); }); });

  // ================================================================ APPROVE: one question. No meeting.
  const GA = 1560; const floorA = F.box({ order: 18 }); const APH = 620; const GAP = 84; const AY = GA - GAP - APH / 2; const CLICK = 39.3;
  const apr = dom(`<div style="width:940px;height:${APH}px;background:#fff;border-radius:70px;box-sizing:border-box;padding:60px 64px;position:relative;${FONT}"><div style="font-size:176px;font-weight:650;line-height:1">Ship it?</div><div class="ab" style="position:absolute;left:60px;bottom:60px;width:560px;height:190px;border-radius:99px;background:#1C1B19;color:#fff;display:grid;place-items:center;font-size:88px;font-weight:650">Approve</div><div style="position:absolute;right:76px;bottom:112px;font-size:64px;font-weight:550;color:${GREY}">Deny</div></div>`, 940, APH, 40); const ab = apr.el.querySelector('.ab'); let aKey = '';
  const REL = F.av('release', { size: 760, order: 45, ink: P.ink, dab: P.orange, first: 'question', x: 0.7, dabOn: (t) => t < CLICK - 0.3 }); REL.s.visible = false; const adot = F.box({ order: 46 }); stage.cue(38.5, 'land', 0.8, 0.5); stage.cue(CLICK - 0.3, 'pop', 0.7, 0.6); stage.cue(CLICK, 'press', 1, 0.4); stage.cue(CLICK + 0.02, 'sub', 0.9, 0.5);
  const ABC = [540 - 470 + 60 + 280, AY + APH / 2 - 60 - 95];
  acts.push((t, cy) => { const oy = Y.approve - cy; const on = abs(oy) < 2000 && t > 37.5; apr.visible = REL.s.visible = adot.visible = floorA.visible = false; if (!on) { return; } floorA.put({ x: 540, y: GA + 17 + oy, w: 1000, h: 34, r: 17, fill: P.ink });
    const hit = pulse(t, CLICK, 0.3); const g = pop(t, 38.3, 3, 0.6); apr.visible = t >= 38.3; apr.pos = [540, AY + oy + APH * 0.5 * (1 - g) + 18 * hit, 0]; apr.scale = [g * (1 + 0.03 * hit), g * (1 - 0.05 * hit)]; const done = t >= CLICK; const ks = `${done}|${hit.toFixed(2)}`;
    if (ks !== aKey) { aKey = ks; ab.style.background = done ? P.orange : P.ink; ab.style.transform = `scale(${(1 + 0.04 * hit).toFixed(3)},${(1 - 0.16 * hit).toFixed(3)})`; ab.textContent = done ? 'Approved' : 'Approve'; }
    const rp = [820, 300 + oy - 900 * (1 - prog(t, 38.3, 0.35, E.out3))]; REL.draw(t); REL.s.visible = true; REL.s.pos = [rp[0], rp[1], 0]; REL.s.scale = 1 + 0.05 * ring(t - CLICK, 3, 7);
    if (within(t, CLICK - 0.3, CLICK)) { const u = (t - CLICK + 0.3) / 0.3; const d0 = REL.dab(CLICK - 0.31) ?? { x: 760, y: 520 + oy, r: 50 }; adot.put({ x: lerp(d0.x, ABC[0], u), y: lerp(d0.y, ABC[1] + oy, u * u) - 190 * u * (1 - u), w: 2 * d0.r, h: 2 * d0.r, r: 2 * d0.r, fill: P.orange }); } });

  // ================================================================ SEA: why is there a boat?
  const PIER = 1180; const SEA = 1330; const pier = F.box({ order: 20 }); const sea = F.box({ order: 4500 }); const post = F.box({ order: 19 }); const SWEEP = 43.67;
  const BS2 = 1100; const BU = BS2 / 116; const BOAT = F.av('release', { size: BS2, order: 4000, ink: P.ink, dab: P.orange, first: 'working', x: 0.5 }); BOAT.s.visible = false;
  const boatX = (t) => key(t, [[40.3, 1900], [41.1, 860, E.out3], [43.3, 790, E.lin], [SWEEP, 640, E.in3], [44.9, -900, E.lin]]); const boatY = (t) => SEA - (80 - 50) * BU + 12 + 9 * sin((2 * PI * t) / 1.3); stage.cue(40.5, 'boat', 0.8, 0.8, { dur: 3 }); stage.cue(SWEEP, 'impact', 0.7, 0.4); stage.cue(SWEEP + 0.1, 'whoosh', 0.8, 0.3, { dur: 0.7 });
  const END = F.av('handoff', { size: 330, order: 60, ink: P.ink, dab: P.orange, x: 0.5 }); END.s.visible = false; END.go('working', 48.45); END.go('idle', 48.95);
  say('Why is there<br>a boat?', 41.72, 43.55, Y.sea, { y: 430, size: 150 });
  const leg = F.box({ order: 4400 }); say('Handoff AI', 45.0, 60, Y.sea, { y: 800, size: 176 }); say('Bugs hate it.', 46.18, 60, Y.sea, { y: 968, size: 112, weight: 500 }); stage.cue(45.0, 'stamp', 0.7, 0.5); stage.cue(47.36, 'tick', 0.5, 0.6); stage.cue(47.66, 'tick', 0.4, 0.6);
  acts.push((t, cy) => { const oy = Y.sea - cy; const on = abs(oy) < 2000 && t > 39; pier.visible = sea.visible = post.visible = BOAT.s.visible = END.s.visible = leg.visible = false; if (!on) { return; }
    const dip = 10 * max(0, ring(t - SWEEP, 2.4, 5)); pier.put({ x: 200, y: PIER + 17 + oy + dip, w: 560, h: 34, r: 17, fill: P.ink, rot: 0.6 * ring(t - SWEEP, 2.4, 5) }); post.put({ x: 330, y: PIER + 34 + 140 + oy, w: 30, h: 290, r: 6, fill: P.ink });
    sea.put({ x: W / 2, y: SEA + 1000 + oy, w: W + 8, h: 2000, fill: P.ink });
    if (within(t, 40.3, 44.9)) { BOAT.draw(t); BOAT.s.visible = true; BOAT.s.pos = [boatX(t), boatY(t) + oy, 0]; BOAT.s.rot = [0, 0, 2 * sin((2 * PI * t) / 1.3 + 1)]; BOAT.s.scale = [-1, 1]; }
    if (within(t, 47.2, 48.6)) { const up = key(t, [[47.25, 0], [47.36, 1, E.out3], [48.45, 1], [48.55, 0, E.in3]]); const tw = pulse(t, 47.36, 0.16) + pulse(t, 47.66, 0.16) + 0.6 * pulse(t, 48.2, 0.2); leg.put({ x: 770 + 10 * tw, y: SEA + 30 - 58 * up + oy, w: 13, h: 120, r: 7, fill: P.ink, rot: -14 + 34 * tw }); }
    if (t >= 44.95) { END.draw(t); END.s.visible = true; END.s.pos = [540, 540 + oy, 0]; END.s.scale = pop(t, 44.95, 3, 0.5); } });

  // ================================================================ THE BUG: a performance to every line
  const bug = makeBug(stage, { base: 380, order: 5000 }); const BS = 0.76; const c3top = CYs[0] - CH / 2; const [S0, S1, S2, S3] = scr; const walk = (x) => x / 7.5;
  const pose = (t) => { const p = { sx: 1, sy: 1, lean: 0, dir: 1, phase: 0, legL: 1, rear: 0, flat: 0, rot: 0, sc: BS, wob: t * 1.6, shake: 0, twitch: 0, order: 5000, visible: true }; let x = 540; let wy = 0;
    if (t < 9.62) { // ---- home: hello, the tour, three weeks, the nap
      x = key(t, [[3.6, 540], [4.5, 800, E.io2], [7.25, 800], [7.85, 520, E.io2]]); p.phase = walk(x); p.dir = t < 6.9 ? 1 : (t < 7.9 ? -1 : 1);
      wy = TOP + key(t, [[0.9, 150], [1.08, -30, E.out3], [1.2, 0, E.in2]]); if (t < 1.1) { p.order = 25; }
      const mk = pulse(t, TT[0] - 0.1, 0.24) + pulse(t, TT[1] - 0.1, 0.24) + pulse(t, TT[2] - 0.1, 0.24);
      p.sy = 1 + 0.25 * ring(t - 1.2, 3, 7) + 0.14 * pulse(t, 1.3, 0.5) + 0.16 * pulse(t, 2.5, 0.4) + 0.5 * mk + 0.22 * pulse(t, 9.33, 0.26); p.sx = 1 + 0.2 * pulse(t, 2.5, 0.5) + 0.3 * pulse(t, 8.79, 0.5) - 0.1 * pulse(t, 9.33, 0.26);
      p.rear = max(pulse(t, 1.3, 0.6), mk); p.lean = 0.25 * pulse(t, 1.3, 0.6) + 0.18 * mk; if (p.rear > 0) { p.phase = t * 14; }
      wy -= hopY(t, 2.56, 0.3, 46) + hopY(t, 4.66, 0.16, 34) + hopY(t, 4.88, 0.16, 34) + 9 * (pulse(t, 7.9, 0.2) + pulse(t, 8.22, 0.2)); wy += 7 * (pulse(t, 7.88, 0.2) + pulse(t, 8.2, 0.2));
      p.flat = prog(t, 7.85, 0.3, E.io3) * (1 - prog(t, 9.25, 0.12)); p.legL = 1 - 0.3 * p.flat;
      if (t > 9.42) { p.sy *= 1 - 0.3 * pulse(t, 9.42, 0.1); x = lerp(520, 430, prog(t, 9.48, 0.14, E.out3)); p.dir = -1; wy -= hopY(t, 9.5, 0.24, 110); } }
    else if (t < 10.02) { const u = prog(t, 9.62, 0.4, E.io3); x = lerp(430, 300, u); wy = lerp(Y.home + TOP, Y.thread + GT, u) - Y.home; p.sy = 1.25; p.sx = 0.85; p.legL = 0.6; p.dir = -1; }
    else if (t < 16.95) { wy = Y.thread + GT; // ---- thread: it struts; the cards make it jump; it loves that sentence
      x = key(t, [[10.0, 300], [10.15, 300], [10.75, 610, E.io2], [13.45, 610], [14.0, 760, E.lin], [16.0, 760]]); p.phase = walk(x) * 0.8; p.dir = 1; p.sy = 1 - 0.3 * max(0, ring(t - 10.02, 3, 8)) + 0.1 * pulse(t, 10.2, 0.5) + 0.16 * pulse(t, 10.62, 0.36); p.sx = 1 + 0.16 * pulse(t, 10.62, 0.4);
      for (const tt of CT) { wy -= hopY(t, tt, 0.22, 30); p.sy += 0.2 * pulse(t, tt - 0.12, 0.2); if (within(t, tt - 0.3, tt + 0.3)) { p.dir = -1; p.lean = -0.2 * pulse(t, tt - 0.3, 0.6); } }
      if (t >= 13.45) { const u = prog(t, 13.45, 0.55); wy = lerp(Y.thread + GT, Y.thread + c3top, u) - hopY(t, 13.45, 0.55, 260); p.sy *= 1 + 0.3 * pulse(t, 13.45, 0.4); p.sx = 1 - 0.14 * pulse(t, 13.45, 0.4); } p.sy *= 1 - 0.25 * pulse(t, 13.3, 0.15);
      if (t >= 14.0) { wy = Y.thread + c3top; p.sy = 1 - 0.3 * max(0, ring(t - 14.0, 3, 8)); p.flat = prog(t, 14.7, 0.3, E.io3) * (1 - prog(t, 16.8, 0.12)); const sway = prog(t, 14.9, 0.3) * (1 - prog(t, 16.2, 0.4)); x += 16 * sin((t - 14.8) * 5) * sway; p.sx = 1 + 0.12 * pulse(t, 15.36, 0.5); p.sy *= 1 - 0.16 * pulse(t, 16.67, 0.4); p.legL = 1 - 0.5 * p.flat; p.lean = 0.2 * sin((t - 14.8) * 5) * p.flat * sway; }
      wy -= Y.home; }
    else if (t < 17.9) { return { ...p, visible: false, x: 0, y: -9000 }; }
    else if (t < 22.74) { // ---- compose: it reads the line as it is typed. Then it knows.
      const up = key(t, [[17.95, 130], [18.25, 52, E.out3], [18.8, 52], [19.0, 0, E.out3]]); x = key(t, [[18.9, 880], [19.2, 880], [20.3, 560, E.io2], [21.3, 560]]); p.dir = -1; p.phase = walk(x); wy = Y.compose + GCm + up - Y.home; if (t < 18.9) { p.order = 25; }
      const k = ty.count(t); const alarm = k >= 15 ? prog(t, 19.75, 0.12) : 0; p.lean = -0.3 * prog(t, 19.0, 0.3) * (1 - alarm) + 0.25 * alarm * (1 - prog(t, 20.4, 0.3)); p.sy = 1 + 0.3 * alarm * (1 - prog(t, 20.5, 0.4)) + 0.1 * pulse(t, 18.25, 0.3); p.sx = 1 - 0.12 * alarm * (1 - prog(t, 20.5, 0.4));
      if (t >= sentAt) { wy -= hopY(t, sentAt, 0.3, 120); const l = prog(t, sentAt + 0.3, 0.1); p.sy = 1 - 0.34 * l + 0.2 * pulse(t, 21.7, 0.2); p.sx = 1 + 0.16 * l; p.legL = 1 - 0.7 * l; p.shake = l; p.wob = t * 3; p.lean = 0; }
      if (t > 22.62) { const u = prog(t, 22.62, 0.12, E.in2); p.sy = 1.2; p.sx = 1; p.legL = 1; p.shake = 0; x = lerp(560, 760, u); p.dir = 1; p.phase = t * 60; } }
    else if (t < 23.12) { const u = prog(t, 22.74, 0.38, E.io4); x = lerp(760, 700, u); wy = lerp(Y.compose + GCm, Y.home + TOP, u) - Y.home; p.sy = 1.3; p.sx = 0.8; p.legL = 0.5; }
    else if (t < 28.85) { wy = TOP; // ---- home again: the lens, then the wrench
      x = key(t, [[23.12, 700], [23.35, 700], [23.9, 280, E.io2], [24.3, 280], [24.85, 800, E.io2], [25.1, 800], [25.5, 620, E.io2], [28.0, 620], [SNAP[0] + 0.14, 790, E.out3], [SNAP[1] - 0.08, 790], [SNAP[1] + 0.14, 950, E.out3], [28.66, 950], [28.85, 1010, E.in2]]); p.phase = walk(x) * 1.3;
      p.dir = t < 23.9 ? -1 : (t < 25.1 ? 1 : (t < 27.9 ? -1 : 1)); p.sy = 1 - 0.3 * max(0, ring(t - 23.12, 3, 8)) - 0.25 * prog(t, 25.5, 0.1) * (1 - prog(t, 27.4, 0.2)); p.shake = within(t, 24.0, 24.3) || within(t, 25.0, 25.1) ? 1 : 0; if (p.shake) { p.wob = t * 3; }
      if (t >= CAUGHT - 0.1 && t < 27.3) { p.visible = false; } if (within(t, 27.3, 27.9)) { p.sy = 0.8 + 0.2 * prog(t, 27.5, 0.3); }
      if (t > 27.55 && t < 28.0) { p.dir = -1; p.lean = 0.2 * prog(t, 27.6, 0.2); p.sy = 1 + 0.16 * prog(t, 27.6, 0.2); }
      for (const s of SNAP) { wy -= hopY(t, s - 0.08, 0.24, 150); p.sy += 0.25 * pulse(t, s - 0.08, 0.24); p.sx -= 0.1 * pulse(t, s - 0.08, 0.24); } if (t > 28.66) { wy -= hopY(t, 28.66, 0.19, 40); } }
    else if (t < 29.5) { const u = prog(t, 28.85, 0.65, E.io4); x = lerp(1010, S0.x, u); wy = lerp(Y.home + TOP, Y.screens + S0.y - S0.hh / 2, u) - Y.home; p.sy = 1.3; p.sx = 0.8; p.legL = 0.5; p.dir = -1; }
    else if (t < 38.0) { // ---- screens: into the tablet, the phone, the small phone, the watch; then the sky comes down
      const st = [[S0.x, S0.y - S0.hh / 2, 1], [S0.x + 60, S0.payY, 1], [S1.x, S1.payY, 0.9], [S2.x, S2.payY, 0.6], [S3.x, S3.payY + 2, 0.4]]; const tj = HOPS; const dj = [0.3, 0.36, 0.36, 0.5]; let i = 0; while (i < 4 && t >= tj[i] + dj[i]) { i++; }
      let a = st[i]; let b = st[i]; let u = 0; for (let j = 0; j < 4; j++) { if (within(t, tj[j], tj[j] + dj[j])) { a = st[j]; b = st[j + 1]; u = (t - tj[j]) / dj[j]; i = j; } }
      x = lerp(a[0], b[0], E.io2(u)); wy = Y.screens + lerp(a[1], b[1], u) - (u > 0 ? [90, 170, 150, 230][i] * 4 * u * (1 - u) : 0) - Y.home; p.sc = BS * lerp(a[2], b[2], u); p.dir = b[0] >= a[0] ? 1 : -1;
      p.sy = 1 - 0.28 * max(0, ring(t - 29.5, 3, 8)); for (let j = 0; j < 4; j++) { p.sy += 0.3 * pulse(t, tj[j] - 0.12, 0.2) - 0.25 * max(0, ring(t - tj[j] - dj[j], 3, 8)); }
      if (t >= tj[3] + dj[3]) { const sq = prog(t, 32.7, 0.25, E.io3); p.sx = 1 - 0.22 * sq + 0.07 * sin((t - 32.7) * 22) * (1 - prog(t, 33.0, 0.4)) * sq; p.sy += 0.12 * sq; p.legL = 1 - 0.8 * prog(t, 33.2, 0.3); p.dir = -1;
        const peek = prog(t, 33.95, 0.3, E.io3) * (1 - prog(t, 35.5, 0.12)); p.sy += 0.4 * peek; p.lean = -0.16 * peek * sin((t - 34) * 3); const fear = prog(t, 35.5, 0.12); p.sy -= 0.42 * fear; p.sx += 0.3 * fear; p.shake = fear; if (fear) { p.wob = t * 3; }
        if (t >= PRESS - 0.1) { p.shake = 0; p.legL = 1; p.sc = BS * 0.8; p.lean = 0;
          for (let k2 = 0; k2 < NH; k2++) { const t0 = HT(k2) - 0.1; if (t >= t0) { const to = k2 < NH - 1 ? TX[k2 + 1] : -260; const lp = LEAP[k2]; const d = k2 < NH - 1 ? (lp ? 0.16 : 0.15) : 0.3; const u2 = prog(t, t0, d, lp ? E.lin : E.out3); x = lerp(TX[k2], to, u2); wy = Y.screens + FL - Y.home - hopY(t, t0, d, lp ? 520 : (k2 ? 130 : 200)) - (k2 ? 0 : 85 * (1 - u2)); p.sc = BS * (k2 ? 0.8 : lerp(0.4, 0.8, u2)); p.dir = to > TX[k2] ? 1 : -1; p.phase = t * 60; p.sy = 1 + 0.32 * pulse(t, t0, d) - 0.25 * max(0, ring(t - t0 - d, 5, 14)); p.sx = 1 - 0.14 * pulse(t, t0, d); } } } } }
    else if (t < 38.5) { const u = prog(t, 38.0, 0.5, E.io4); x = u < 0.5 ? -260 : lerp(-100, 240, (u - 0.5) * 2); wy = lerp(Y.screens + FL, Y.approve + GA, u) - Y.home; p.sy = 1.3; p.sx = 0.8; p.legL = 0.5; p.dir = 1; p.sc = BS * lerp(0.8, 1, u); }
    else if (t < 39.55) { wy = Y.approve + GA - Y.home; // ---- approve: it slides under the question
      x = key(t, [[38.5, 240], [38.62, 240], [38.98, 560, E.out3], [CLICK + 0.03, 560], [39.55, 1250, E.in2]]); p.phase = walk(x) * 1.5; p.dir = 1; p.sy = 1 - 0.28 * max(0, ring(t - 38.5, 3, 8));
      const under = prog(t, 38.74, 0.2, E.io3) * (1 - prog(t, CLICK + 0.03, 0.08)); p.flat = under; p.sy *= 1 - 0.3 * under; p.legL = 1 - 0.2 * under; if (t > 38.74 && t < CLICK + 0.1) { p.order = 35; } p.lean = -0.4 * prog(t, 39.05, 0.15) * under;
      if (t >= CLICK) { p.sy = 1.15 + 0.3 * pulse(t, CLICK, 0.2); p.sx = 0.9; p.phase = t * 70; } }
    else if (t < 40.2) { const u = prog(t, 39.55, 0.65, E.io4); x = u < 0.4 ? 1250 : lerp(700, 330, (u - 0.4) / 0.6); wy = lerp(Y.approve + GA, Y.sea + PIER, u) - Y.home; p.sy = 1.3; p.sx = 0.8; p.legL = 0.5; p.dir = -1; }
    else if (t < SWEEP) { wy = Y.sea + PIER - Y.home; // ---- the pier: a boat. It protests.
      x = key(t, [[40.2, 330], [41.7, 330], [42.2, 270, E.io2], [42.7, 200, E.io2], [43.3, 140, E.io2]]); p.phase = walk(x); p.dir = t < 40.84 ? -1 : 1; p.sy = 1 - 0.28 * max(0, ring(t - 40.2, 3, 8)) + 0.22 * pulse(t, 40.84, 0.3) + 0.2 * pulse(t, 41.05, 0.4);
      p.lean = 0.2 * prog(t, 40.84, 0.15) * (1 - prog(t, 41.6, 0.1)); wy -= hopY(t, 41.02, 0.22, 46);
      if (t >= 41.72) { p.rear = 1; p.phase = t * 16; p.lean = -0.14; p.sy = 1.12; for (const tt of [41.72, 42.02, 42.34, 42.62, 42.82, 43.1, 43.36]) { wy -= hopY(t, tt, 0.22, 64); p.sy += 0.16 * pulse(t, tt, 0.22); } } }
    else if (t < 44.9) { x = boatX(t) - 640 + 140 + 60 * prog(t, SWEEP, 0.2); wy = Y.sea + PIER - 70 * prog(t, SWEEP, 0.15, E.out3) + (boatY(t) - boatY(SWEEP)) - Y.home; p.rear = 1; p.phase = t * 18; p.dir = 1; p.lean = -0.2; p.sy = 1.1; for (let tt = SWEEP + 0.1; tt < 44.9; tt += 0.26) { wy -= hopY(t, tt, 0.22, 50); } p.rot = -8 + 10 * sin(t * 9); }
    else { // ---- the end card: something in the sea. A leg. Then the rest of it, until Handoff looks round.
      const up = key(t, [[47.9, 0], [48.08, 1, E.out3], [48.45, 1], [48.55, 0, E.in3]]); x = 800; wy = Y.sea + SEA + 96 - 100 * up - Y.home; p.order = 4400; p.sc = BS; p.dir = -1; p.legL = 0.3; p.lean = -0.22 * up * prog(t, 48.15, 0.15); p.sy = 1 + 0.1 * up; p.visible = t > 47.85 && up > 0.01; }
    return { ...p, x, y: wy }; };
  acts.push((t, cy) => { const p = pose(t); bug.order = p.order; bug.pose({ ...p, y: p.y + Y.home - cy }); });
  for (const [tt, s] of [[1.2, 0.4], [10.02, 0.5], [14.0, 0.5], [23.12, 0.5], [29.5, 0.4], [38.5, 0.4], [40.2, 0.4]]) { stage.cue(tt, 'tick', s, 0.5); }

  return (t) => { const cy = camY(t); for (const a of acts) { a(t, cy); } };
} };
