// Film 2 "One sentence", second version: flat, graphic, one chain where each thing becomes the next. 100 BPM, beat 0.6 s.
import { clamp, lerp, mix, E, prog, spring, ring, key, typist, cursor, h } from '../studio/studio.js';
import { mount, tick } from '../studio/kit.js';
import { flat, P } from '../studio/flat.js';
import { CROWD } from '../studio/crowd.js';
import { app, composer, message, approval, diff } from '../studio/ui.js';

const W = 1920; const H = 1080; const { PI, sin, max, min } = Math;
const T = { wipe: 1.2, type0: 1.75, type1: 3.4, dot: 3.6, hop: 3.9, send: 4.8, ball: 5.5, catch: 6.0, split: 7.2, roll: 9.6, inv: 15.6, pupil: 17.4, zoom: 18.6, code: 19.2, hit: 20.4, fixer: 22.8, turn: 24.0, fixed: 25.2, qa: 26.4, squash: 27.6, press0: 28.2, holds: 31.2, slam: 33.6, card: 34.0, ship: 36.0, sail: 36.6, phone: 38.4, dabHop: 39.9, pay: 40.8, one: 41.58, grow: 43.2, crowd: 45.6, logo: 50.4, end: 52.8 };
const SENT = 'Checkout button does nothing on my phone';

export default { width: W, height: H, fps: 60, duration: T.end, bg: P.paper, setup: (stage) => {
  const F = flat(stage); const bg = F.backdrop(P.paper); const acts = []; const worlds = [];
  const pop = (t, t0, f = 3.2, z = 0.5) => (t < t0 ? 0.001 : max(0.001, spring(t - t0, f, z)));
  const within = (t, a, b) => t >= a && t < b;
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  /** a statement: big words that rise out of their own baseline and leave the same way */
  const say = (str, t0, t1, { col = P.ink, x = 120, y = 160, size = 96, order = 60, anchor = [0, 0.5], weight = 600 } = {}) => { const s = F.text(str, { size, col, order, anchor, weight, pos: [x, y, 0], html: true }); s.el.style.overflow = 'hidden';
    acts.push((t) => { const on = within(t, t0, t1); s.visible = on; if (on) { const u = prog(t, t0, 0.36, E.out4); const v = prog(t, t1 - 0.14, 0.14, E.in3); s.content.style.transform = `translateY(${((1 - u) * 110 - v * 110).toFixed(2)}%)`; } }); return s; };
  const locate = (host, el) => { host.style.position = 'absolute'; host.style.left = '0'; host.style.top = '0'; document.body.append(host); const a = host.getBoundingClientRect(); const r = el.getBoundingClientRect(); host.remove(); host.style.position = ''; return { x: r.left - a.left + r.width / 2 - a.width / 2, y: r.top - a.top + r.height / 2 - a.height / 2, w: r.width, h: r.height }; };
  /** one exact piece of the real app, flat on the colour */
  const piece = (node, { w, zoom = 3, pad = 0, radius = 0, order = 50, pos = [W / 2, H / 2, 0] }, find = {}) => { const host = app(node, { w, zoom, pad, radius }); const loc = {}; for (const [k, el] of Object.entries(find)) { loc[k] = Array.isArray(el) ? el.map((e) => locate(host, e)) : locate(host, el); }
    const s = mount(stage, host, { space: 'screen', order, pos, visible: false }); s.host = host; s.node = node; s.loc = loc; s.at = (l) => [s.pos[0] + l.x, s.pos[1] + l.y]; return s; };
  const hop = (t, t0, t1, a, b, hgt) => { const u = clamp((t - t0) / (t1 - t0)); return [lerp(a[0], b[0], u), lerp(a[1], b[1], u) - hgt * 4 * u * (1 - u)]; };
  /** show a sheet only inside a screen rectangle (the second, re-tinted copy of an avatar where it crosses onto another colour); handles scale and rotation */
  const clipRect = (s, size, x0, y0, x1, y1) => { const k = Array.isArray(s.scale) ? s.scale[0] : s.scale; const a = (-s.rot[2] * PI) / 180; const c = Math.cos(a); const sn = Math.sin(a);
    const f = (x, y) => { const dx = (x - s.pos[0]) / k; const dy = (y - s.pos[1]) / k; return `${(dx * c - dy * sn + size / 2).toFixed(1)}px ${(dx * sn + dy * c + size / 2).toFixed(1)}px`; };
    s.el.style.clipPath = `polygon(${f(x0, y0)},${f(x1, y0)},${f(x1, y1)},${f(x0, y1)})`; };
  const rotv = (x, y, deg) => { const a = (deg * PI) / 180; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; };
  const QUIET = '#8A867E';
  const LAMP = (col = P.ink) => `<svg viewBox="0 0 100 120" style="display:block;width:100%;height:100%"><path d="M30 8H70L88 58H12Z" fill="${col}"/><rect x="46" y="58" width="8" height="46" fill="${col}"/><rect x="26" y="102" width="48" height="10" rx="5" fill="${col}"/><circle cx="50" cy="66" r="9" fill="#E2401F"/></svg>`;

  // ================================================================ 1. paper: two giant lines; the caret wipes them away, leaves ink, and the composer stretches out of the caret
  const HA = F.text('You write', { size: 250, pos: [110, 400, 0], order: 20 }); const HB = F.text('one sentence.', { size: 250, pos: [110, 670, 0], order: 20 }); const ty1 = typist(HB.str, { t0: 0.22, t1: 0.92, seed: 3, stage, x: 0.4 });
  const caret = F.box({ order: 40 }); const inkW = F.box({ order: 12 }); stage.cue(0.04, 'stamp', 0.7, 0.1); stage.cue(T.wipe + 0.1, 'whoosh', 0.7, 0.5, { dur: 0.4 });
  // the composer, film version: one white shape, one sentence, one black round send button
  const LN = ['Checkout button', 'does nothing', 'on my phone']; const LB = [0, 16, 29]; const CSZ = 170; const LHT = 190; const PX0 = 60; const PW = 1800; const PADL = 84; const PADT = 66; const BB = 240; const BPAD = 56; const TX0 = PX0 + PADL; const CY = 540;
  const lines = LN.map((s) => F.text(s, { size: CSZ, weight: 620, order: 17, visible: false })); const pn = F.box({ order: 14 }); const ccar = F.box({ order: 18 }); const sbtn = F.box({ order: 16 }); const arr = [0, 1, 2].map(() => F.box({ order: 17 })); const bub = F.box({ order: 204 });
  const hN = (n) => max(2 * PADT + n * LHT, 2 * BPAD + BB); const H3 = hN(3);
  const ty2 = typist(SENT, { t0: T.type0, t1: T.type1, seed: 11, stage, x: 0.45 }); stage.cue(T.dot, 'key', 0.8, 0.6, { char: '.' }); stage.cue(T.dot + 0.02, 'pop', 0.6, 0.6);
  const keyT = ty2.times; const tL2 = keyT[LB[1] - 1]; const tL3 = keyT[LB[2] - 1]; const ST0 = T.wipe + 0.4; stage.cue(ST0 + 0.12, 'land', 0.6, 0.5); stage.cue(tL2, 'pop', 0.4, 0.3); stage.cue(tL3, 'pop', 0.4, 0.3);
  const lineY = (i, hh) => CY - hh / 2 + PADT + LHT * (i + 0.5); const SEND = [PX0 + PW - BPAD - BB / 2, CY + H3 / 2 - BPAD - BB / 2]; const RS = BB / 2;
  const R0 = 30; const BASE3 = lineY(2, H3) - lines[2].ch / 2 + lines[2].base; const P0 = [TX0 + lines[2].cw + R0 + 4, BASE3 - R0];
  const stops = [[T.hop, P0], [T.hop + 0.3, [P0[0] + 150, BASE3 - R0]], [T.hop + 0.6, [P0[0] + 290, BASE3 - R0]], [T.send, SEND]]; const hts = [140, 120, 250]; const NS = stops.length - 1;
  for (let i = 1; i < NS; i++) { stage.cue(stops[i][0], 'tick', 0.6, stops[i][1][0] / W); } stage.cue(T.send, 'swell', 0.9, 0.8, { dur: 1.3 }); stage.cue(T.send, 'click', 1, 0.85); stage.cue(T.send + 0.02, 'sub', 1, 0.5); stage.cue(T.send, 'press', 0.9, 0.85);
  const MS = 0.8; const MBW = max(...lines.map((l) => l.cw)) * MS; const MX = (W - MBW) / 2; const MW = MBW + 180; const MH = 3 * LHT * MS + 120;
  worlds.push([ST0, P.ink]);
  acts.push((t) => { const xe = 110 + HB.cw + 14;
    const wipeX = lerp(xe, -80, prog(t, T.wipe, 0.4, E.io3)); HA.visible = HB.visible = t < T.wipe + 0.42; let n = ty1.count(t); const cut1 = (S) => { let k = 0; while (k < S.str.length && 110 + S.xAt(k + 1) < wipeX - 8) { k++; } return k; }; HA.type(t >= T.wipe ? cut1(HA) : 99); if (t >= T.wipe) { n = cut1(HB); } HB.type(n);
    const grow = prog(t, T.wipe - 0.16, 0.16, E.in3); const hh0 = lerp(250, H + 80, grow); const cx = t < T.wipe ? 110 + HB.xAt(n) + 26 : wipeX;
    caret.put({ x: cx, y: lerp(660, 540, grow), w: lerp(22, 36, grow), h: hh0, fill: P.ink, visible: t < T.wipe + 0.42 });
    // the caret opens to the right into the ink that follows the wipe
    const rEdge = lerp(cx, W + 40, prog(t, T.wipe - 0.06, 0.2, E.io2)); inkW.put({ x: (cx + rEdge) / 2, y: H / 2, w: max(1, rEdge - cx), h: H + 80, fill: P.ink, visible: within(t, T.wipe - 0.06, ST0 + 0.02) });
    const on = within(t, ST0 - 0.12, T.send + 0.52); pn.visible = ccar.visible = sbtn.visible = bub.visible = false; for (const a of arr) { a.visible = false; } for (const l of lines) { l.visible = false; } if (!within(t, ST0 - 0.12, T.ball + 0.16)) { return; }
    const k = ty2.count(t); const nl = k >= LB[2] ? 2 : (k >= LB[1] ? 1 : 0);
    if (on) { let bump = 0; for (let i = 1; i < NS; i++) { bump += max(0, ring(t - stops[i][0], 3.4, 9)); } const dy = 9 * bump; let bulge = 0; for (const tk of keyT) { const d = t - tk; if (d >= 0 && d < 0.1) { bulge += (1 - d / 0.1) ** 2; } } bulge += 2 * max(0, ring(t - T.dot, 4, 9)) + 3 * bump;
      const g2 = t < tL2 ? 0 : spring(t - tL2, 3.2, 0.6); const g3 = t < tL3 ? 0 : spring(t - tL3, 3.2, 0.6); const hT = hN(1) + (hN(2) - hN(1)) * g2 + (H3 - hN(2)) * g3; const u = prog(t, ST0, 0.26, E.out4); const sw = t < ST0 ? 0 : spring(t - ST0, 3.4, 0.82);
      const seedH = lerp(560, 210, prog(t, ST0 - 0.12, 0.12, E.out3)); const hh = lerp(seedH, hT, u) + 6 * bulge; const left = lerp(TX0 - 13, PX0, u) - 5 * bulge; const right = lerp(TX0 + 13, PX0 + PW, sw) + 5 * bulge;
      pn.put({ x: (left + right) / 2, y: CY + dy, w: right - left, h: hh, r: lerp(13, 72, u), fill: P.white });
      // send button: black, round, big
      const bs = pop(t, ST0 + 0.2, 3.4, 0.5); const hit = max(0, ring(t - T.send + 0.02, 3, 12)); const by = CY + hT / 2 - BPAD - BB / 2 + dy; const bsc = [bs * (1 + 0.1 * bump + 0.2 * hit), bs * (1 - 0.1 * bump - 0.25 * hit)]; const bOn = t >= ST0 + 0.2 && t < T.send + 0.3;
      sbtn.put({ x: SEND[0], y: by, w: BB, h: BB, r: BB, fill: P.ink, scale: bsc, visible: bOn }); const TH = BB * 0.1;
      arr[0].put({ x: SEND[0], y: by + BB * 0.03 * bsc[1], w: TH, h: BB * 0.42, r: TH / 2, fill: P.white, scale: bsc, visible: bOn }); arr[1].put({ x: SEND[0] - BB * 0.085 * bsc[0], y: by - BB * 0.1 * bsc[1], w: TH, h: BB * 0.3, r: TH / 2, fill: P.white, rot: 45, scale: bsc, visible: bOn }); arr[2].put({ x: SEND[0] + BB * 0.085 * bsc[0], y: by - BB * 0.1 * bsc[1], w: TH, h: BB * 0.3, r: TH / 2, fill: P.white, rot: -45, scale: bsc, visible: bOn });
      // the caret: orange, in the sentence
      const li = lines[nl]; const nn = k - LB[nl]; const typing = k > 0 && t < T.type1 + 0.05; const blink = typing || ((t / 0.6) % 1) < 0.55; const cs = pop(t, ST0 + 0.1, 5, 0.6);
      ccar.put({ x: TX0 + li.xAt(clamp(nn, 0, li.str.length)) + 16, y: lineY(min(nl, g2 + g3), hT) + dy, w: 15, h: CSZ * 0.84 * cs, r: 5, fill: P.orange, visible: t >= ST0 + 0.1 && t < T.dot && blink });
      lines.forEach((l, i) => { const ni = clamp(k - LB[i], 0, l.str.length); l.order = 17; l.type(ni); l.visible = ni > 0; l.scale = 1; l.pos = [TX0, lineY(i, hT) + dy, 0]; }); }
    // sent: the world turns orange under the sentence; the sentence gathers in a white bubble, which closes into the ball
    if (t >= T.send) { const m = prog(t, T.send + 0.04, 0.4, E.io3); const c = prog(t, T.ball, 0.12, E.in3); const sc = lerp(1, MS, m) * (1 - prog(t, T.ball, 0.07, E.in2)); const rb = HD.r * 0.5; const cyb = lerp(CY, 380, c);
      lines.forEach((l, i) => { l.order = 205; l.type(99); l.visible = t < T.ball + 0.07; l.scale = sc; l.pos = [lerp(lerp(TX0, MX, m), W / 2, c), lerp(lerp(lineY(i, H3), CY + (i - 1) * LHT * MS, m), 380, c), 0]; });
      const bs = pop(t, T.send + 0.16, 3, 0.55) * (1 + 0.04 * max(0, ring(t - T.ball + 0.2, 3, 8))); bub.put({ x: W / 2, y: cyb, w: lerp(MW * bs, 2 * rb, c), h: lerp(MH * bs, 2 * rb, c), r: lerp(72, rb, c), fill: P.white, visible: t >= T.send + 0.16 && t < T.ball + 0.12 }); } });

  // ================================================================ 2. the full stop is the task: the caret closes into an orange ball, it bounces along the line and lands on send
  const dot = F.box({ order: 100 });
  acts.push((t) => { if (!within(t, T.dot, T.ball)) { dot.visible = false; return; }
    let p = P0; let r = R0; let sq = 0; let w = null; let hgt = null;
    if (t < T.hop) { const m = prog(t, T.dot, 0.1, E.out3); const o = 1 + 0.35 * max(0, ring(t - T.dot - 0.1, 4, 9)); w = lerp(15, 2 * R0 * o, m); hgt = lerp(CSZ * 0.84, 2 * R0 * o, m); p = [lerp(P0[0] - R0 + 8, P0[0], m), lerp(lineY(2, H3), P0[1], m)]; const an = prog(t, T.hop - 0.1, 0.1, E.io2); sq = 0.6 * an; }
    for (let i = 0; i < NS; i++) { if (t >= stops[i][0]) { p = hop(t, stops[i][0], stops[i + 1][0], stops[i][1], stops[i + 1][1], hts[i]); sq = max(0, ring(t - stops[i][0], 3.2, 9)) * (i > 0 ? 1 : 0); if (i === NS - 1) { r = lerp(R0, RS * 0.82, prog(t, stops[i][0], 0.3, E.in2)); } } }
    if (t >= T.send) { const u = prog(t, T.send, 0.5, E.out4); r = lerp(RS * 0.82, F.cover(SEND[0], SEND[1]), u); p = SEND; sq = 0; }
    dot.put({ x: p[0], y: p[1] + r * sq * 0.3, w: (w ?? 2 * r) * (1 + sq * 0.25), h: (hgt ?? 2 * r) * (1 - sq * 0.3), r: 2 * r, fill: P.orange }); });
  worlds.push([T.send + 0.5, P.orange]);

  // ================================================================ 3. orange: the message becomes the ball Handoff catches, and splits
  const HO = F.av('handoff', { size: 600, order: 220, ink: P.ink, dab: P.white, dabOn: (t) => t >= T.catch }); const HC = [W / 2, 450]; HO.s.pos = [HC[0], HC[1], 0]; HO.s.scale = 1; const HD = HO.dab(T.catch);
  HO.go('working', T.catch + 0.25); HO.go('idle', T.split - 0.15);
  const ball = F.box({ order: 230 }); stage.cue(T.send + 0.16, 'land', 0.6, 0.5); stage.cue(T.ball + 0.1, 'pop', 0.7, 0.5); stage.cue(T.catch, 'dab_catch', 0.9, 0.5);
  say('Handoff catches it.', T.catch, T.split - 0.08, { col: P.white, x: W / 2, y: 920, size: 150, anchor: [0.5, 0.5], order: 240 }); say('It splits the work.', T.split, T.roll - 0.05, { col: P.white, x: W / 2, y: 920, size: 150, anchor: [0.5, 0.5], order: 240 });
  const names = ['investigator', 'fixer', 'qa', 'release']; const X = [640, 1000, 1360, 1720]; const ROW = 440; const SZ = 300; const HX = 240;
  const AG = names.map((n, i) => { const land = T.split + 0.45 + i * 0.3; const a = F.av(n, { size: 300, order: 221 + i, ink: P.ink, dab: P.white, x: X[i] / W, dabOn: (t) => t >= land }); a.k = 1; a.land = land; a.s.pos = [X[i], ROW, 0]; a.s.scale = 1; a.D = a.dab(land);
    a.go('working', T.split + 1.8); stage.cue(land - 0.36, 'dab_throw', 0.6, 0.2); stage.cue(land, 'dab_land', 0.7, X[i] / W); return a; });
  const balls = names.map(() => F.box({ order: 231 }));
  for (const [nm, x, tn] of [['Handoff', HX, T.split + 0.4], ['Investigator', X[0], AG[0].land], ['Fixer', X[1], AG[1].land], ['QA', X[2], AG[2].land], ['Release', X[3], AG[3].land]]) { say(nm, tn + 0.08, T.roll - 0.02, { col: P.ink, x, y: 668, size: 50, anchor: [0.5, 0.5], order: 240 }); }
  acts.push((t) => {
    const bOn = within(t, T.ball + 0.12, T.catch); if (bOn) { const u = prog(t, T.ball + 0.12, T.catch - T.ball - 0.12); const p = hop(t, T.ball + 0.12, T.catch, [W / 2, 380], [HD.x, HD.y], 190); const r = HD.r * lerp(0.5, 1, E.out3(u)); ball.put({ x: p[0], y: p[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); } else { ball.visible = false; }
    const hv = within(t, T.catch - 0.2, T.roll + 0.3); HO.s.visible = hv; if (hv) { HO.draw(t); const m = prog(t, T.split, 0.42, E.io4); const kk = lerp(1, SZ / 600, m) * (0.55 + 0.45 * pop(t, T.catch - 0.2, 3, 0.5)) * (1 + 0.05 * ring(t - T.catch, 3, 7)) * (1 + 0.07 * ring(t - T.split - 1.8, 3, 7));
      HO.s.pos = [lerp(HC[0], HX, m), lerp(HC[1], ROW, m), 0]; HO.s.scale = kk; }
    AG.forEach((a, i) => { const on = t >= a.land - 0.06 && t < T.roll + 0.3; a.s.visible = on; const tb = a.land - 0.36; const bo = within(t, tb, a.land);
      if (bo) { const from = HO.dab(tb) ?? { x: HX, y: ROW, r: 30 }; const p = hop(t, tb, a.land, [from.x, from.y], [a.D.x, a.D.y], 170 + i * 36); const r = lerp(from.r, a.D.r, prog(t, tb, 0.36)); balls[i].put({ x: p[0], y: p[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); } else { balls[i].visible = false; }
      if (on) { a.draw(t); const tv = T.split + 1.8 + i * 0.08; a.s.scale = (0.5 + 0.5 * pop(t, a.land - 0.06, 3.4, 0.5)) * (1 + 0.09 * ring(t - tv, 2.6, 6)); a.s.pos = [X[i], ROW - 22 * max(0, ring(t - tv, 1.6, 5)), 0]; } }); });

  // ================================================================ 3b. roll call: each agent takes the whole screen for two beats, in its own colour
  const RC = [['handoff', 'Handoff', 'leads.', P.orange, [0, 1]], ['investigator', 'Investigator', 'finds.', P.ink, [1, 0]], ['fixer', 'Fixer', 'fixes.', P.paper, [0, 1]], ['qa', 'QA', 'tests.', P.ink, [-1, 0]], ['release', 'Release', 'ships.', P.orange, [1, 0]]]; const tr = (i) => T.roll + 1.2 * i;
  const roll = RC.map(([n, nm, vb, colr, dir], i) => { const left = i % 2 === 0; const onInk = colr === P.ink; const fg = colr === P.orange ? P.white : (onInk ? P.paper : P.ink); const acc = colr === P.orange ? P.ink : P.orange;
    const panel = F.box({ order: 400 + i * 10 }); const a = F.av(n, { size: 880, order: 402 + i * 10, ink: onInk ? P.paper : P.ink, dab: colr === P.orange ? P.white : P.orange, x: left ? 0.25 : 0.75 }); a.go('working', tr(i) + 0.3); a.s.visible = false;
    const w = F.text(vb, { size: 330, col: fg, order: 403 + i * 10, anchor: [left ? 1 : 0, 0.5], visible: false }); const l = F.text(nm, { size: 70, col: acc, order: 403 + i * 10, anchor: [left ? 1 : 0, 0.5], visible: false });
    stage.cue(tr(i), 'whoosh', 0.6, 0.5, { dur: 0.3 }); stage.cue(tr(i) + 0.2, 'stamp', 0.8, left ? 0.7 : 0.3); return { panel, a, w, l, left, colr, dir }; });
  acts.push((t) => { roll.forEach((r, i) => { const t0 = tr(i); const t1 = i < 4 ? tr(i + 1) + 0.34 : T.inv + 0.32; r.panel.visible = r.a.s.visible = r.w.visible = r.l.visible = false; if (!within(t, t0, t1)) { return; }
    const e = 1 - prog(t, t0, 0.3, E.out4); const out = i === 4 ? prog(t, T.inv, 0.3, E.in3) : 0; const ox = r.dir[0] * e * (W + 40) - out * (W + 300); const oy = r.dir[1] * e * (H + 40);
    r.panel.put({ x: W / 2 + ox, y: H / 2 + oy, w: W + 8, h: H + 8, fill: r.colr, visible: !(i === 4 && t >= T.inv) });
    r.a.draw(t); r.a.s.visible = true; r.a.s.pos = [(r.left ? 440 : 1480) + ox, 560 + oy, 0]; r.a.s.scale = 1 + 0.05 * ring(t - t0 - 0.25, 3, 7);
    const wx = r.left ? 1820 : 100; const k = lerp(0.86, 1, prog(t, t0 + 0.1, 0.24, E.out4)); r.w.visible = r.l.visible = true; r.w.pos = [wx + ox, 640 + oy, 0]; r.w.scale = k; r.l.pos = [wx + ox + (r.left ? -18 : 18), 400 + oy, 0]; }); });

  // ================================================================ 4. Investigator alone; its lens is the way into the code
  const INV = F.av('investigator', { size: 640, order: 221, ink: P.ink, dab: P.white, x: 0.7, dabOn: (t) => t < T.pupil }); INV.go('working', T.inv + 0.5); INV.s.visible = false;
  const U = 640 / 116; const LR = 26.6; const HS = 1.3; const IH = [1390, 600];
  say('Investigator', T.inv + 0.3, T.zoom + 0.2, { col: P.white, size: 150, y: 330, order: 240 }); say('looks for', T.inv + 0.4, T.zoom + 0.23, { col: P.white, size: 150, y: 500, order: 240 }); say('the cause.', T.inv + 0.5, T.zoom + 0.26, { col: P.white, size: 150, y: 670, order: 240 }); stage.cue(T.inv + 0.1, 'stamp', 0.7, 0.3);
  const lensU = (A, t) => { const d = A.a.pose(t).d?.[0] ?? { x: 43, y: 42 }; return [43 + (d.x - 43) * 5, 41 + (d.y - 42) * 5]; };
  const pupil = F.box({ order: 219 }); const bars = [0, 1, 2].map(() => F.box({ order: 219 })); const BW = [0.8, 1.04, 0.56]; stage.cue(T.pupil, 'lens', 0.8, 0.5, { dur: 0.7 }); stage.cue(T.code, 'whoosh', 1, 0.5, { dur: 0.6 });
  acts.push((t) => { if (!within(t, T.inv + 0.18, T.code)) { INV.s.visible = pupil.visible = false; for (const b of bars) { b.visible = false; } return; } INV.s.visible = true; INV.draw(t); const u = prog(t, T.zoom, T.code - T.zoom, E.in3); const Z = HS * pop(t, T.inv + 0.18, 3, 0.55) * Math.exp(Math.log(9) * u);
    const lu = lensU(INV, t); const lc0 = [IH[0] + (lu[0] - 50) * U * Z, IH[1] + (lu[1] - 50) * U * Z]; const tg = mix(lc0, [W / 2, H / 2], E.io2(prog(t, T.zoom, T.code - T.zoom)));
    INV.s.scale = Z; INV.s.pos = u > 0 ? [tg[0] - (lu[0] - 50) * U * Z, tg[1] - (lu[1] - 50) * U * Z, 0] : [IH[0], IH[1], 0];
    const pr = lerp(15 * U, LR * U, prog(t, T.pupil, 0.3, E.out3)) * Z; const pc = u > 0 ? tg : lc0; pupil.put({ x: pc[0], y: pc[1], w: 2 * pr, h: 2 * pr, r: 2 * pr, fill: P.ink, visible: t >= T.pupil });
    bars.forEach((b, i) => { const g = pop(t, T.pupil + 0.22 + i * 0.1, 3.4, 0.6); const q = LR * U * Z; b.put({ x: pc[0] - q * 0.52 + (q * BW[i] * g) / 2, y: pc[1] + (i - 1) * q * 0.36, w: q * BW[i] * g, h: q * 0.15, r: 99, fill: i === 1 ? P.orange : P.paper, visible: t >= T.pupil + 0.22 + i * 0.1 && t < T.code }); }); });
  worlds.push([T.code, P.ink]);

  // ================================================================ 5. ink: the real checkout screen. A cookie bar lands on the Pay button; the lens finds the button under it; the wrench unbolts the bar and it swings away
  const TF = 22.2; const KZ = 2.6; const V1 = [540, 500]; const V2 = [720, -528]; const BARY = 330; const BARH = 124; const BOLTX = 236; const HBTN = { x: 1340, y: 746, w: 370, h: 92 }; const FBTN = { x: 640, y: 440, w: 1000, h: 200 };
  const phB = F.box({ order: 300 }); const tileB = F.box({ order: 302 }); const lampS = stage.sheet(h('div', { html: LAMP() }), { w: 200, h: 240, space: 'screen', order: 303, visible: false });
  const tTitle = F.text('Checkout', { size: 58, order: 302, anchor: [0.5, 0.5], visible: false }); const tItem = F.text('Desk lamp', { size: 52, weight: 500, order: 302, anchor: [0, 0.5], visible: false }); const tPrice = F.text('$48', { size: 52, weight: 500, order: 302, anchor: [1, 0.5], visible: false });
  const payB = F.box({ order: 304 }); const payL = F.text('Pay now', { size: 150, col: P.paper, order: 305, anchor: [0.5, 0.5], visible: false });
  const barB = F.box({ order: 310 }); const barL = F.text('Cookies', { size: 156, col: P.white, order: 311, anchor: [0, 0.5], visible: false }); const washer = F.box({ order: 311 }); const hole = F.box({ order: 312 });
  const hexS = stage.sheet(h('div', { html: '<svg viewBox="-50 -50 100 100" style="display:block;width:100%;height:100%"><path d="M-46 0L-23 -40H23L46 0L23 40H-23Z" fill="#E2401F"/></svg>' }), { w: 180, h: 180, space: 'screen', order: 313, visible: false });
  const xr = h('div'); xr.style.cssText = `width:600px;height:${BARH}px;background:${P.paper};position:relative`; xr.innerHTML = `<div style="position:absolute;left:40px;top:12px;width:520px;height:100px;border-radius:50px;background:${P.ink};color:${P.paper};display:grid;place-items:center;font:600 ${150 / KZ}px Geist,system-ui,sans-serif;letter-spacing:-0.035em">Pay now</div>`;
  const XR = stage.sheet(xr, { w: 600, h: BARH, space: 'screen', order: 315, visible: false });
  const INV2 = F.av('investigator', { size: 640, order: 330, ink: P.paper, dab: P.orange, first: 'working', x: 0.4, dabOn: () => false }); const INVI = F.av('investigator', { size: 640, order: 331, ink: P.ink, dab: P.orange, first: 'working', dabOn: () => false }); INV2.s.visible = INVI.s.visible = false;
  const FP = [1540, 500]; const FSZ = 760; const FIX = F.av('fixer', { size: FSZ, order: 340, ink: P.paper, dab: P.orange, x: 0.8 }); const FIXI = F.av('fixer', { size: FSZ, order: 341, ink: P.ink, dab: P.orange, x: 0.8 }); for (const f of [FIX, FIXI]) { f.go('working', TF + 0.2); f.go('done', T.fixed); f.s.visible = false; }
  const F0 = [1602, 482]; const BARIN = 19.5; const TXT = { col: P.paper, size: 170, x: 990, order: 350 };
  say('Where is', BARIN + 0.14, T.hit - 0.06, { ...TXT, y: 440 }); say('Pay?', BARIN + 0.22, T.hit - 0.03, { ...TXT, y: 630 }); say('Under the', T.hit + 0.06, TF - 0.2, { ...TXT, y: 440 }); say('cookie bar.', T.hit + 0.14, TF - 0.17, { ...TXT, y: 630 });
  say('Fixer unbolts it.', TF + 0.34, T.turn + 0.3, { col: P.paper, size: 150, y: 930, order: 350 }); say('Fixed.', T.fixed, T.qa - 0.12, { col: P.ink, size: 250, y: 890, order: 440 });
  stage.cue(BARIN, 'land', 0.9, 0.3); stage.cue(BARIN + 0.02, 'stamp', 0.6, 0.3); for (const [tt, s] of [[19.8, 0.5], [20.1, 0.5]]) { stage.cue(tt, 'tick', s, 0.3); } stage.cue(T.hit, 'stamp', 0.9, 0.3); stage.cue(T.hit + 0.02, 'lens', 0.7, 0.3, { dur: 0.6 }); stage.cue(20.9, 'lens', 0.5, 0.3, { dur: 0.5 }); stage.cue(TF - 0.05, 'whoosh', 0.8, 0.5, { dur: 0.5 }); stage.cue(TF + 0.3, 'land', 0.6, 0.7);
  const CL = [T.turn - 0.6, T.turn - 0.3, T.turn]; for (const c of CL) { stage.cue(c, 'wrench', 0.9, 0.8, { dur: 0.2 }); stage.cue(c + 0.12, 'tick', 0.7, 0.4); } const BO = CL[2] + 0.16; const SW = CL[2] + 0.24; stage.cue(BO, 'pop', 0.8, 0.7); stage.cue(SW + 0.12, 'whoosh', 1, 0.3, { dur: 0.4 }); stage.cue(T.fixed, 'stamp', 0.9, 0.4); stage.cue(SW + 0.32, 'pop', 0.7, 0.35);
  acts.push((t) => { const on = within(t, T.code, T.qa + 0.2); for (const s of [phB, tileB, lampS, tTitle, tItem, tPrice, payB, payL, barB, barL, washer, hole, hexS, XR, INV2.s, INVI.s, FIX.s, FIXI.s]) { s.visible = false; } if (!on) { return; }
    // the view: the whole phB, then close on the bar
    const z = prog(t, TF - 0.1, 0.46, E.io3); const k0 = Math.exp(Math.log(KZ) * z); const kp = 0.9 + 0.1 * pop(t, T.code, 4, 0.7); const k = k0 * kp; const O = [lerp(V1[0], V2[0], (k0 - 1) / (KZ - 1)), lerp(V1[1], V2[1], (k0 - 1) / (KZ - 1))]; const S = (x, y) => [O[0] + k * x, O[1] + k * y];
    const g = prog(t, T.fixed, 0.26, E.out4); const pc = S(0, 0); const px = lerp(pc[0], W / 2, g); const py = lerp(pc[1], H / 2, g); const pw = lerp(600 * k, W + 8, g); const phh = lerp(980 * k, H + 8, g); phB.put({ x: px, y: py, w: pw, h: phh, r: lerp(64 * k, 0, g), fill: P.paper }); const PR = [px - pw / 2, py - phh / 2, px + pw / 2, py + phh / 2];
    if (t < T.fixed) { const p1 = S(0, -180); tileB.put({ x: p1[0], y: p1[1], w: 520 * k, h: 380 * k, r: 40 * k, fill: P.white }); lampS.visible = true; lampS.pos = [p1[0], p1[1], 0]; lampS.scale = k * 1.1; tTitle.visible = tItem.visible = tPrice.visible = true; const p2 = S(0, -420); tTitle.pos = [p2[0], p2[1], 0]; tTitle.scale = k; const p3 = S(-256, 86); tItem.pos = [p3[0], p3[1], 0]; tItem.scale = k; const p4 = S(256, 86); tPrice.pos = [p4[0], p4[1], 0]; tPrice.scale = k; }
    // the Pay button: buried, then free, then it goes on into the next scene
    const gb = prog(t, T.fixed, 0.32, E.io3); const g2 = prog(t, T.qa - 0.14, 0.3, E.io3); const b0 = S(0, BARY); const free = 1 + 0.08 * max(0, ring(t - SW - 0.3, 3, 6)) + 0.05 * max(0, ring(t - T.fixed, 3, 7));
    const bx = lerp(lerp(b0[0], FBTN.x, gb), HBTN.x, g2); const by = lerp(lerp(b0[1], FBTN.y, gb), HBTN.y, g2); const bw = lerp(lerp(520 * k, FBTN.w, gb), HBTN.w, g2); const bh = lerp(lerp(100 * k, FBTN.h, gb), HBTN.h, g2);
    payB.put({ x: bx, y: by, w: bw, h: bh, r: bh, fill: P.ink, scale: free, visible: t < T.qa + 0.16 }); payL.visible = t < T.qa + 0.16; payL.pos = [bx, by, 0]; payL.scale = (bw / (520 * KZ)) * free * lerp(1, 1.072, g2);
    // the cookie bar: slides up over the button, sags as the bolt turns, swings up like a barrier
    let ang = 0; CL.forEach((c, i) => { ang += [0.25, 0.3, 0.35][i] * prog(t, c + 0.06, 0.08, E.out3) + 0.3 * ring(t - c - 0.06, 5, 9); }); const swing = prog(t, SW, 0.4, E.io3); ang = lerp(ang, -108, swing);
    const rise = (1 - prog(t, BARIN - 0.14, 0.14, E.in2)) * 420 - 10 * max(0, ring(t - BARIN, 3.4, 9)); const pv = S(-300, BARY + rise); const at = (dx) => { const r = rotv(dx * k, 0, ang); return [pv[0] + r[0], pv[1] + r[1]]; }; const barOn = t >= BARIN - 0.14 && t < SW + 0.42;
    if (barOn) { const c = at(300); barB.put({ x: c[0], y: c[1], w: 600 * k, h: BARH * k, r: 0, fill: P.orange, rot: ang }); const l = at(40); barL.visible = true; barL.pos = [l[0], l[1], 0]; barL.rot = [0, 0, ang]; barL.scale = k / KZ;
      const w = at(300 + BOLTX); washer.put({ x: w[0], y: w[1], w: 84 * k, h: 84 * k, r: 99 * k, fill: P.ink }); hole.put({ x: w[0], y: w[1], w: 22 * k, h: 22 * k, r: 99, fill: P.orange, visible: t >= BO });
      if (t < TF + 0.1) { hexS.visible = true; hexS.pos = [w[0], w[1], 0]; hexS.scale = (k * 62) / 180; hexS.rot = [0, 0, ang]; } }
    // Investigator's lens reads down the screen and sees through the bar
    if (within(t, T.code + 0.25, TF + 0.1)) { const S2 = 1.05 * pop(t, T.code + 0.25, 3, 0.55) * (1 + 0.07 * ring(t - T.hit, 3, 7)); const off = 1500 * prog(t, TF - 0.3, 0.26, E.in3);
      const ty = key(t, [[19.5, 170], [19.68, 170], [19.8, 320, E.out3], [19.98, 320], [20.1, 586, E.out3], [20.26, 586], [T.hit, 830, E.out3]]); const tx = 540 + key(t, [[20.26, 0], [T.hit, -70, E.out3], [20.9, -70], [21.4, 120, E.io3], [21.85, 40, E.io3]]) + off; const U2 = (640 / 116) * S2;
      for (const A of [INV2, INVI]) { const lu = lensU(A, t); A.s.visible = true; A.draw(t); A.s.scale = S2; A.s.pos = [tx - (lu[0] - 50) * U2, ty + off * 0.4 - (lu[1] - 50) * U2, 0]; } clipRect(INVI.s, 640, ...PR);
      const R = 0.84 * LR * U2 - 6; const x0 = pv[0]; const y0 = pv[1] - (BARH * k) / 2; XR.visible = off === 0 && barOn && t >= BARIN && ty + R > y0; XR.pos = [x0 + 300 * k, pv[1], 0]; XR.scale = k; XR.el.style.clipPath = `circle(${(R / k).toFixed(1)}px at ${((tx - x0) / k).toFixed(1)}px ${((ty - y0) / k).toFixed(1)}px)`; }
    // Fixer: the wrench sits on the bolt, three turns, pulls it out; afterwards the check
    if (t >= TF + 0.1) { const done = t >= T.fixed; let wr = 0; for (const c of CL) { wr += -38 * (prog(t, c, 0.1, E.out3) - prog(t, c + 0.12, 0.16, E.io2)); } const pull = prog(t, BO, 0.16, E.out3); const flick = max(0, ring(t - SW + 0.05, 2.2, 7));
      const bolt = t < BO ? at(300 + BOLTX) : (() => { const q = S(BOLTX, BARY); return [q[0] + 190 * pull, q[1] + 60 * pull]; })(); const m = prog(t, T.fixed, 0.3, E.io3); const dropQ = 1300 * prog(t, T.qa - 0.14, 0.3, E.in3);
      for (const f of [FIX, FIXI]) { f.draw(t); f.s.visible = true; f.s.scale = done ? 1 + 0.06 * ring(t - T.fixed, 3, 7) : pop(t, TF + 0.1, 3, 0.55); f.s.rot = [0, 0, done ? 0 : wr - 14 * flick]; f.s.pos = [0, 0, 0]; const d = f.dab(t) ?? { x: 0, y: 0 }; const hp = [bolt[0] - d.x, bolt[1] - d.y]; f.s.pos = [done ? lerp(F0[0], FP[0], m) : hp[0], (done ? lerp(F0[1], FP[1], m) : hp[1]) + dropQ, 0]; }
      clipRect(FIXI.s, FSZ, ...PR); } });
  worlds.push([T.fixed + 0.26, P.paper]);

  // ================================================================ 6. paper: QA. One phone, then a wall of phones, tablets and laptops, hammered on every beat; it holds
  const QA = F.av('qa', { size: 640, order: 560, ink: P.ink, dab: P.orange, x: 0.22 }); QA.go('working', T.qa + 0.4); QA.go('done', T.holds); const QP = [400, 420]; const QC = [W / 2, H / 2]; const QH = [330, 400]; QA.s.visible = false;
  const FC = [1340, 440]; const TK = (s, c) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" style="display:block"><path d="M5.5 12.6 10 17 18.6 7.2" fill="none" stroke="${c}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const css = h('style'); css.textContent = `.hr{position:absolute;inset:0;background:#1C1B19;border-radius:58px;padding:12px;box-sizing:border-box;font-family:Geist,system-ui,sans-serif;letter-spacing:-0.03em;line-height:1;color:#1C1B19}
.hr-s{height:100%;background:#F5F3EF;border-radius:46px;display:flex;flex-direction:column;padding:28px 18px 16px;gap:22px;box-sizing:border-box}.hr-t{font-size:44px;font-weight:600;text-align:center}
.hr-tile{flex:1;min-height:0;background:#fff;border-radius:30px;display:grid;place-items:center}.hr-tile div{width:150px;height:180px}.hr-row{display:flex;justify-content:space-between;font-size:42px;font-weight:500;padding:0 8px}
.hr-pay{height:92px;border-radius:99px;background:#1C1B19;color:#F5F3EF;display:grid;place-items:center;font-size:44px;font-weight:600}.paid .hr-pay{background:#E2401F;color:#fff}
.ckb{position:absolute;border-radius:50%;background:#E2401F;display:grid;place-items:center;transform:scale(var(--ck,0))}.hr .ckb{right:-30px;top:-30px;width:116px;height:116px}
.dv{position:absolute;inset:0;--fr:#1C1B19;--sc:#F5F3EF;--tl:#fff;--bt:#1C1B19}.dv.dk{--fr:#F5F3EF;--sc:#1C1B19;--tl:#34322E;--bt:#F5F3EF}.dv.paid{--bt:#E2401F}
.dv-f{position:absolute;inset:0;background:var(--fr);border-radius:24px;padding:10px;box-sizing:border-box}.dv-l .dv-f{inset:0 12px 18px 12px;border-radius:16px 16px 6px 6px}.dv-t .dv-f{border-radius:20px}
.dv-s{width:100%;height:100%;background:var(--sc);border-radius:16px;display:flex;flex-direction:column;padding:10px;gap:8px;box-sizing:border-box}.dv-l .dv-s{border-radius:9px}.dv-t .dv-s{border-radius:12px}
.dv-h{height:12px;width:44%;border-radius:9px;background:var(--fr);flex-shrink:0}.dv-tl{flex:1;min-height:0;border-radius:10px;background:var(--tl);display:grid;place-items:center;color:var(--fr)}.dv-tl div{height:var(--lh);width:calc(var(--lh)*0.833)}
.dv-b{height:30px;border-radius:99px;background:var(--bt);flex-shrink:0}.dv-l .dv-b,.dv-t .dv-b{width:46%;align-self:flex-end}.dv-base{position:absolute;left:0;right:0;bottom:0;height:16px;border-radius:5px 5px 14px 14px;background:var(--fr)}
.dv .ckb{right:-16px;top:-16px;width:62px;height:62px}`; document.head.append(css);
  const hero = h('div'); hero.className = 'hr'; hero.innerHTML = `<div class="hr-s"><div class="hr-t">Checkout</div><div class="hr-tile"><div>${LAMP()}</div></div><div class="hr-row"><span>Desk lamp</span><span>$48</span></div><div class="hr-pay">Pay now</div></div><i class="ckb">${TK(78, '#fff')}</i>`;
  const HERO = stage.sheet(hero, { w: 430, h: 760, space: 'screen', order: 512, pos: [FC[0], FC[1], 0], visible: false }); const heroPay = hero.querySelector('.hr-pay'); const hfinger = F.box({ order: 520 }); let heroKey = '';
  // the wall: 8 x 4 cells, the middle 4 x 2 is QA's clearing
  const cellC = (c, r) => [120 + 240 * c, 135 + 270 * r]; const DIM = { p: [150, 262], t: [220, 190], l: [232, 184] }; const LH = { p: 118, t: 70, l: 54 }; const KIND = ['t', 'p', 'l']; const WS = 0.65; const WO = [652, 28]; const TW = 28.2; const SLAMS = [TW, 28.8, 29.4, 30.0, 30.6, T.holds]; const TD0 = 30.6;
  const pS = (t, t0, f = 3.4, z = 0.5) => (t < t0 ? 0 : spring(t - t0, f, z)); const devs = []; let nOut = 0; let nHole = 0;
  for (let r = 0; r < 4; r++) { for (let c = 0; c < 8; c++) { const kind = KIND[(c + 2 * r) % 3]; const holeD = c >= 2 && c <= 5 && r >= 1 && r <= 2; const p1 = c >= 4 && r <= 2; const lamp = `<svg viewBox="0 0 100 120" style="display:block;width:100%;height:100%"><path d="M30 8H70L88 58H12Z" fill="currentColor"/><rect x="46" y="58" width="8" height="46" fill="currentColor"/><rect x="26" y="102" width="48" height="10" rx="5" fill="currentColor"/><circle cx="50" cy="66" r="9" fill="#E2401F"/></svg>`;
    const el = h('div'); el.className = `dv dv-${kind}`; el.style.setProperty('--lh', `${LH[kind]}px`); el.innerHTML = `<div class="dv-f"><div class="dv-s"><i class="dv-h"></i><i class="dv-tl"><div>${lamp}</div></i><i class="dv-b"></i></div></div>${kind === 'l' ? '<i class="dv-base"></i>' : ''}<i class="ckb">${TK(42, '#fff')}</i>`;
    const [dw, dh] = DIM[kind]; const s = stage.sheet(el, { w: dw, h: dh, space: 'screen', order: holeD ? 516 : 514, visible: false }); const fg = F.box({ order: 530 }); const first = c === 5 && r === 1; const side = p1 && r === 1 && (c === 4 || c === 6);
    const born = first ? 27.74 : (side ? 27.66 : (p1 ? 27.9 + 0.018 * ((c * 3 + r * 5) % 7) : TW + 0.014 * ((c * 5 + r * 3) % 8))); const j = holeD ? nHole++ : nOut++; const back = T.holds + 0.1 + 0.045 * j;
    const ckT = holeD ? back + 0.1 : 28.35 + 0.15 * (((j * 7) % 24) % 18); const taps = [TW + 0.15 * Math.floor(c / 2) + 0.075 * (r % 2), 29.02 + 0.15 * ((c * 2 + r) % 3), 29.55 + 0.15 * ((c + r) % 3), TD0 + 0.075 + 0.15 * ((c * 3 + r) % 3), TD0 + 0.3 + 0.075 * ((c + r * 3) % 3)].filter((tt) => tt > born + 0.2);
    devs.push({ c, r, kind, el, s, fg, holeD, p1, first, side, born, back, ckT, taps, p: cellC(c, r), dw, dh, key: '' }); } }
  for (let i = 0; i < 19; i++) { const tt = 28.35 + 0.15 * i; if (Math.abs((tt - 28.8) / 0.6 - Math.round((tt - 28.8) / 0.6)) > 0.01) { stage.cue(tt, 'tick', 0.45, 0.15 + 0.7 * ((i * 5) % 7) / 6); } }
  for (const ts of SLAMS.slice(0, 5)) { stage.cue(ts, 'impact', 0.75, 0.5); stage.cue(ts + 0.01, 'press', 1, 0.5); } stage.cue(TW, 'swell', 0.8, 0.5, { dur: 1.1 }); stage.cue(28.82, 'whoosh', 0.6, 0.5, { dur: 0.3 }); stage.cue(27.0, 'press', 0.7, 0.7); stage.cue(27.12, 'tick', 0.7, 0.75); stage.cue(27.7, 'pop', 0.6, 0.7); stage.cue(27.9, 'pop', 0.7, 0.75);
  stage.cue(29.42, 'whoosh', 0.7, 0.5, { dur: 0.3 }); stage.cue(30.02, 'whoosh', 0.6, 0.5, { dur: 0.3 }); stage.cue(30.3, 'pop', 0.8, 0.5); stage.cue(TD0 + 0.02, 'sub', 0.9, 0.5); stage.cue(T.holds + 0.02, 'impact', 0.9, 0.5); stage.cue(T.holds + 0.2, 'pop', 0.6, 0.7); stage.cue(T.holds + 0.35, 'pop', 0.6, 0.75);
  const sQ = say('QA tries to break it.', T.qa + 0.3, 28.1, { size: 150, y: 950, order: 570 }); const sHold = say('It holds.', T.holds + 0.04, T.slam, { size: 210, y: 945, order: 570 }); stage.cue(T.holds, 'stamp', 0.8, 0.3); stage.cue(T.squash, 'impact', 0.8, 0.3); stage.cue(T.qa + 0.3, 'stamp', 0.6, 0.3);
  const slab = F.box({ order: 600 }); stage.cue(T.slam, 'swell', 1, 0.5, { dur: 1.1 }); stage.cue(T.slam, 'impact', 1, 0.5);
  const yb = (t) => key(t, [[32.5, 0], [32.95, 90, E.out3], [33.1, 90], [T.slam, H + 4, E.in4]]); const sq = [];
  worlds.push([TD0, P.ink]); worlds.push([T.holds, P.paper]);
  acts.push((t) => { const on = within(t, T.qa, T.slam); HERO.visible = hfinger.visible = false; QA.s.visible = on && t >= T.qa + 0.1; for (const d of devs) { d.s.visible = d.fg.visible = false; } if (!on) { slab.visible = false; return; }
    const dark = within(t, TD0, T.holds);
    // QA: presses the headline flat, then jumps into the middle of the wall and pounds it
    const qy = key(t, [[T.squash - 0.3, QP[1]], [T.squash - 0.14, QP[1] - 110, E.out3], [T.squash, 690, E.in4], [T.squash + 0.2, 690], [T.squash + 0.42, QP[1], E.out3]]); const kq = t < T.squash ? 1 : 0.3 - 0.06 * max(0, ring(t - T.squash, 4, 9)); sQ.scale = [1 + (1 - kq) * 0.1, kq]; sQ.pos = [120, 950 + (sQ.ch * (1 - kq)) / 2, 0];
    if (QA.s.visible) { QA.tint(dark ? P.paper : P.ink, P.orange); QA.draw(t); let nod = 0; for (const tn of [27.0]) { nod += max(0, ring(t - tn, 3.2, 9)); } let p = [QP[0], qy + 16 * nod]; let sc = 1;
      if (t >= TW - 0.2) { const u = prog(t, TW - 0.2, 0.2); p = hop(t, TW - 0.2, TW, [QP[0], QP[1]], QC, 230); sc = lerp(1, 0.875, u); let dy = 0; for (const ts of SLAMS.slice(1, 5)) { dy += key(t, [[ts - 0.26, 0], [ts - 0.08, -84, E.out3], [ts, 30, E.in3], [ts + 0.22, 0, E.out3]]); } dy += 30 * (1 - prog(t, TW, 0.22, E.out3)) * (t >= TW ? 1 : 0); p = [p[0], p[1] + dy]; }
      if (t >= T.holds - 0.2) { const u = prog(t, T.holds - 0.2, 0.2); p = hop(t, T.holds - 0.2, T.holds, QC, QH, 200); sc = lerp(0.875, 0.9, u); }
      QA.s.pos = [p[0], p[1], 0]; QA.s.scale = sc * pop(t, T.qa + 0.1, 3, 0.5) * (1 + 0.05 * ring(t - T.holds, 3, 7)); }
    // the first phone: the freed button is its button; one polite tap
    if (within(t, T.qa + 0.1, 27.76)) { const m = prog(t, 27.6, 0.15, E.io3); const tp = cellC(5, 1); HERO.visible = true; HERO.pos = [lerp(FC[0], tp[0], m), lerp(FC[1], tp[1], m) + 12 * max(0, ring(t - 27.0, 3.4, 9)), 0]; HERO.scale = lerp(1, 150 / 430, m); { const u = prog(t, T.qa + 0.1, 0.3, E.out4); hero.style.clipPath = u < 1 ? `inset(${lerp(640, 0, u).toFixed(1)}px ${lerp(30, 0, u).toFixed(1)}px ${lerp(28, 0, u).toFixed(1)}px ${lerp(30, 0, u).toFixed(1)}px round ${lerp(46, 58, u).toFixed(1)}px)` : 'none'; }
      const pk = t > 26.92 && t < 27.3 ? (t < 27.0 ? 1 + (t - 27.0) / 0.08 : 1 - E.out3((t - 27.0) / 0.3)) : 0; const paid = within(t, 27.0, 27.36); const ck = pop(t, 27.12, 4, 0.45); const kk = `${paid}|${pk.toFixed(3)}|${ck.toFixed(3)}`;
      if (kk !== heroKey) { heroKey = kk; hero.className = paid ? 'hr paid' : 'hr'; heroPay.textContent = paid ? 'Paid' : 'Pay now'; heroPay.style.transform = `scale(${(1 - 0.05 * pk).toFixed(4)},${(1 - 0.14 * pk).toFixed(4)})`; hero.style.setProperty('--ck', (t < 27.12 ? 0 : ck).toFixed(3)); }
      if (within(t, 26.6, 27.5)) { const u = prog(t, 26.6, 0.38, E.out3); const v = prog(t, 27.16, 0.3, E.in2); const fr = 38 * (1 - 0.2 * pk); hfinger.put({ x: HBTN.x + 60 + (1 - u) * 300 + v * 320, y: HBTN.y + 30 + (1 - u) * 460 + v * 520, w: 2 * fr, h: 2 * fr, r: 2 * fr, fill: P.ink }); } }
    // the wall
    const mW = pS(t, T.holds, 2.8, 0.72);
    for (const d of devs) { const gone = d.holeD && t >= TW && t < d.back; let born = d.born; if (d.holeD && t >= d.back) { born = d.back; } if (t < born || (d.holeD && !d.p1 && t < d.back)) { continue; }
      let [x, y] = d.p; let sx = pS(t, born, 3.6, 0.5); let sy = sx; let rot = 0; const dx = x - QC[0]; const dyc = y - QC[1]; const dist = Math.hypot(dx, dyc) || 1;
      if (d.side && t < T.holds) { const u = prog(t, d.born, 0.2, E.out4); const from = cellC(5, 1); x = lerp(from[0], x, u); y = lerp(from[1], y, u); sx = sy = 1; } if (d.first && t < T.holds) { sx = sy = 1; }
      if (gone) { if (!d.p1 || t > TW + 0.5) { continue; } const u = prog(t, TW, 0.45, E.out2); x += (dx / dist) * 1500 * u; y += (dyc / dist) * 1500 * u - 200 * sin(PI * u); rot = (dx > 0 ? 1 : -1) * 320 * u; }
      if (t >= TW && !gone) { for (const ts of SLAMS) { const j = 15 * ring(t - ts - dist / 6000, 3.5, 8); x += (dx / dist) * j; y += (dyc / dist) * j; }
        const dl = 0.02 * ((d.c + d.r) % 4); const a = pS(t, 29.4 + dl, 3.4, 0.5) - pS(t, 29.86, 3.4, 0.6); rot += (d.kind === 'p' ? 90 : (d.kind === 't' ? -90 : (d.c % 2 ? 14 : -14))) * a;
        if (t >= 28.8 && t < 29.4) { x += (d.r % 2 ? 1 : -1) * 64 * ring(t - 28.8, 5, 4.5); y += (d.c % 2 ? 1 : -1) * 16 * ring(t - 28.83, 6, 5); } if (t >= 29.4 && t < 30.0) { x += 11 * sin(t * 92 + d.c * 1.7 + d.r) * Math.exp(-5 * (t - 29.4)); } if (dark) { rot += 5 * sin(t * 21 + d.c * 2.1 + d.r * 1.3) * (1 - prog(t, T.holds - 0.1, 0.1)); }
        const st = pS(t, 30.0, 4, 0.45) - pS(t, 30.27, 4, 0.6); const tiny = pS(t, 30.3, 4, 0.55) - pS(t, 30.48, 3.6, 0.5); const wide = (d.c + d.r) % 2 === 0; sx *= (1 + 0.42 * st * (wide ? 1 : -0.4)) * (1 - 0.62 * tiny); sy *= (1 + 0.42 * st * (wide ? -0.4 : 1)) * (1 - 0.62 * tiny); }
      let paid = false; let tapN = null; for (const tt of d.taps) { if (gone) { break; } if (t >= tt - 0.11 && t < tt + 0.2) { tapN = tt; } if (t >= tt && t < tt + 0.24) { paid = true; y += 9 * max(0, ring(t - tt, 4, 10)); } }
      if (mW > 0) { x = lerp(x, WO[0] + x * WS, mW); y = lerp(y, WO[1] + y * WS, mW); const k = lerp(1, WS, mW); sx *= k; sy *= k; }
      const ck = t < d.ckT || gone ? (d.first && t < TW ? 1 : 0) : pop(t, d.ckT, 4, 0.45) * (1 + 0.35 * max(0, ring(t - T.holds - 0.02 - dist / 5000, 3, 7))); const kk = `${dark}|${paid}|${ck.toFixed(3)}`; if (kk !== d.key) { d.key = kk; d.el.className = `dv dv-${d.kind}${dark ? ' dk' : ''}${paid ? ' paid' : ''}`; d.el.style.setProperty('--ck', ck.toFixed(3)); }
      d.s.visible = true; d.s.pos = [x, y, 0]; d.s.scale = [sx, sy]; d.s.rot = [0, 0, rot];
      if (tapN !== null) { const u = 1 - prog(t, tapN - 0.11, 0.11, E.out2); const v = prog(t, tapN + 0.07, 0.13, E.in2); const b = rotv(d.kind === 'p' ? 0 : (d.dw - 44) * 0.27 * sx, (d.dh / 2 - (d.kind === 'l' ? 53 : 35)) * sy, rot); const fr = 19; d.fg.put({ x: x + b[0] + 30 * (u + v), y: y + b[1] - 190 * (u + v), w: 2 * fr, h: 2 * fr, r: 2 * fr, fill: dark ? P.paper : P.ink }); } }
    const y = yb(t); slab.put({ x: W / 2, y: y / 2 - 2, w: W + 8, h: y + 4, fill: P.orange, visible: y > 0 }); if (y > 0) { const f = 1 - y / H; for (const s of sq) { if (s.visible) { const sc = Array.isArray(s.scale) ? s.scale : [s.scale, s.scale]; s.pos = [s.pos[0], y + s.pos[1] * f, 0]; s.scale = [sc[0] * (1 + 0.25 * (1 - f)), sc[1] * f]; } } } });
  sq.push(QA.s, sHold, ...devs.map((d) => d.s));
  worlds.push([T.slam, P.orange]);
  const RSZ = 600;
  // ================================================================ 7. orange, quiet: one question. The button you press becomes the night the boat sails under
  const DOT = [377, 850]; const QK = 1; const RQ = [DOT[0] - (60.3 - 50) * (RSZ / 116), DOT[1] - 16 - (90.5 - 50) * (RSZ / 116)]; const REL = F.av('release', { size: RSZ, order: 740, ink: P.ink, dab: P.white, first: 'question', x: 0.2, dabOn: (t) => t < T.dabHop && !(t >= T.card && t < T.ship + 0.12) }); REL.go('working', T.ship + 0.1); const SL = 770; const UR = RSZ / 116; REL.s.visible = false;
  const RELP = F.av('release', { size: RSZ, order: 741, ink: P.paper, dab: P.orange, first: 'question', dabOn: (t) => t < T.dabHop && !(t >= T.card && t < T.ship + 0.12) }); RELP.go('working', T.ship + 0.1); RELP.s.visible = false;
  // the approval, film version: the question mark's dot opens into a white panel and is the dot of one giant Approve button
  const APX = [110, 1810]; const APY = [330, 1010]; const BR = 92; const DR = 50; const ABW = 1150; const OK = [DOT[0] - BR + ABW / 2, DOT[1]]; const APP = { loc: { ok: { w: ABW, h: 2 * BR } } };
  const apn = F.box({ order: 716 }); const adot = F.box({ order: 742 }); const abtn = F.box({ order: 718 }); const aLab = F.text('Approve', { size: 140, weight: 620, col: P.white, order: 719, visible: false }); const aDeny = F.text('Deny', { size: 84, weight: 600, col: QUIET, order: 719, anchor: [0.5, 0.5], visible: false });
  say('Ship the fix?', T.card + 0.2, T.ship + 0.5, { col: P.ink, size: 200, x: 580, y: 560, order: 719, weight: 620 }); stage.cue(T.card + 0.2, 'stamp', 0.5, 0.5); stage.cue(T.card + 0.34, 'pop', 0.5, 0.4);
  say('Then it asks you. Once.', T.slam + 0.12, T.ship + 0.1, { col: P.white, size: 130, y: 215, x: 110, order: 725 }); say('Release ships it.', T.sail, T.pay + 0.25, { col: P.paper, size: 130, y: 190, x: 110, order: 745 }); stage.cue(T.slam + 0.12, 'stamp', 0.6, 0.3);
  const cur = cursor(stage, { size: 190, start: [W + 160, H + 80] }); cur.sheet.order = 990; cur.shadow.order = 989; cur.move(34.7, 35.6, [OK[0] + 300, OK[1] + 24], { bow: 0.1 }); cur.click(T.ship, 1, 0.6); cur.move(36.08, 36.5, [OK[0] + 500, H + 260]);
  const sky = F.box({ order: 730 }); const burst = F.box({ order: 731 }); const sea = F.box({ order: 742 }); stage.cue(T.card, 'land', 0.6, 0.5); stage.cue(34.75, 'tick', 0.3, 0.5); stage.cue(T.ship + 0.02, 'sub', 1, 0.5); stage.cue(T.ship + 0.02, 'press', 1, 0.4); stage.cue(T.sail, 'boat', 0.8, 0.3, { dur: 2.4 });
  const PHX = 1570; const phone = F.box({ order: 735 }); const pTitle = F.text('Checkout', { size: 46, col: P.ink, order: 736, anchor: [0.5, 0.5] }); const pItem = F.text('Desk lamp', { size: 40, weight: 500, col: P.ink, order: 736, anchor: [0, 0.5] }); const pPrice = F.text('$48', { size: 40, weight: 500, col: P.ink, order: 736, anchor: [1, 0.5] }); const pRule = F.box({ order: 736 }); const pBtn = F.box({ order: 737 }); const pLab = F.text('Pay now', { size: 46, col: P.paper, order: 738, anchor: [0.5, 0.5] }); const pPaid = F.text('Paid', { size: 46, col: P.white, order: 738, anchor: [0.5, 0.5] });
  const rball = F.box({ order: 746 }); const finger = F.box({ order: 747 }); stage.cue(T.phone, 'whoosh', 0.6, 0.85, { dur: 0.4 }); stage.cue(T.phone + 0.25, 'land', 0.6, 0.85); stage.cue(T.dabHop, 'dab_throw', 0.7, 0.6); stage.cue(T.dabHop + 0.35, 'dab_land', 0.8, 0.82); stage.cue(T.pay, 'press', 1, 0.82); stage.cue(T.pay + 0.1, 'tick', 0.8, 0.82);
  // the ending's full stop: where the pay button goes
  const E1 = F.text('One sentence', { size: 230, order: 810, visible: false }); const ex = (W - E1.cw - 64) / 2; const EY = 520; E1.pos = [ex, EY, 0]; const ER = 27; const ED = [ex + E1.cw + 34, EY - E1.ch / 2 + E1.base - ER];
  const BY = 600; const GROW = T.pay + 0.22; const SKY0 = T.ship + 0.06;
  acts.push((t) => { const on = within(t, T.slam, GROW + 0.7); REL.s.visible = on && t >= T.slam + 0.03; const apOn = within(t, T.card, T.ship + 0.5); adot.visible = apn.visible = abtn.visible = aLab.visible = aDeny.visible = RELP.s.visible = false; sky.visible = burst.visible = sea.visible = phone.visible = pItem.visible = pPrice.visible = pRule.visible = pTitle.visible = pBtn.visible = pLab.visible = pPaid.visible = rball.visible = finger.visible = false; cur.update(t, { opacity: within(t, 34.65, 36.5) ? 1 : 0 }); cur.shadow.visible = false; if (!on) { return; }
    const pr = cur.press(t); if (apOn) { const dq = REL.a.pose(T.card - 0.01).d?.[0] ?? { x: 60.3, y: 90.5, r: 11.5 }; const dp = REL.pt(dq.x, dq.y); const d0 = { x: dp[0], y: dp[1], r: dq.r * REL.unit() }; const u = prog(t, T.card, 0.32, E.out4); const o = 1 + 0.03 * max(0, ring(t - T.card - 0.18, 3, 7)) + 0.012 * max(0, ring(t - 34.75, 3, 7)); const sy = 1 - 0.035 * pr + 0.02 * max(0, ring(t - T.ship - 0.06, 3.4, 8));
      const L = lerp(d0.x - d0.r, APX[0], u); const R = lerp(d0.x + d0.r, APX[1], u); const Tp = lerp(d0.y - d0.r, APY[0], u); const B = lerp(d0.y + d0.r, APY[1], u); const ph = (B - Tp) * sy * o;
      apn.put({ x: (L + R) / 2, y: B - ph / 2, w: (R - L) * o, h: ph, r: lerp(d0.r, 84, u), fill: P.white });
      const rr = BR * prog(t, T.card, 0.14, E.out3); const ub = t < T.card + 0.08 ? 0 : spring(t - T.card - 0.08, 2.8, 0.62); const bw = lerp(2 * rr, ABW, ub); const dn = 2 * BR * 0.1 * pr; const bsy = (1 - 0.28 * pr) * (1 + 0.05 * max(0, ring(t - 34.75, 3, 7)));
      abtn.put({ x: DOT[0] - rr + bw / 2, y: DOT[1] + dn, w: bw, h: 2 * rr, r: 2 * rr, fill: P.ink, scale: [1 + 0.02 * pr, bsy] });
      const ls = pop(t, T.card + 0.34, 3.6, 0.5); aLab.visible = t >= T.card + 0.34; aLab.pos = [DOT[0] + BR + 40, DOT[1] + dn, 0]; aLab.scale = [ls, ls * bsy];
      aDeny.visible = t >= T.card + 0.5; aDeny.pos = [(DOT[0] - BR + ABW + APX[1] - 20) / 2, DOT[1], 0]; aDeny.scale = pop(t, T.card + 0.5, 3.6, 0.55);
      if (t < T.ship + 0.12) { const m = prog(t, T.card, 0.14, E.out3); const dr = lerp(d0.r, DR, m) * (1 + 0.12 * max(0, ring(t - 34.75, 3, 7))); const dz = REL.a.pose(T.ship + 0.125).d?.[0] ?? dq; const pz = REL.pt(dz.x, dz.y); const mz = prog(t, T.ship + 0.03, 0.09, E.io2); adot.put({ x: lerp(lerp(d0.x, DOT[0], m), pz[0], mz), y: lerp(lerp(d0.y, DOT[1], m) + dn, pz[1], mz), w: 2 * dr * (1 + 0.1 * pr), h: 2 * dr * (1 - 0.2 * pr), r: 2 * dr, fill: t >= SKY0 ? P.orange : P.white }); } }
    // the Approve button grows into the sky
    const su = prog(t, SKY0, 0.4, E.out4); const eL = lerp(OK[0] - APP.loc.ok.w / 2, -200, su); const eR = lerp(OK[0] + APP.loc.ok.w / 2, W + 200, su); const eT = lerp(OK[1] - APP.loc.ok.h / 2, -300, su); const eB = lerp(OK[1] + APP.loc.ok.h / 2, H + 200, su); const sw = eR - eL; const sx = (eL + eR) / 2; const sy = (eT + eB) / 2; const sh = eB - eT;
    if (t >= SKY0) { sky.put({ x: sx, y: sy, w: sw, h: sh, r: lerp(BR, 0, su), fill: P.ink }); const st = lerp(H + 10, SL, prog(t, T.ship + 0.3, 0.3, E.out4)); sea.put({ x: W / 2, y: st + 200, w: W + 8, h: 400, fill: P.orange, visible: t > T.ship + 0.3 }); }
    if (within(t, T.ship + 0.03, T.ship + 0.25)) { const u = (t - T.ship - 0.03) / 0.22; const rr = lerp(70, 210, E.out3(u)); burst.put({ x: OK[0], y: OK[1], w: 2 * rr, h: 2 * rr, r: 2 * rr, fill: P.orange, stroke: lerp(34, 8, u), opacity: 1 - u * u * u }); }
    // Release: the question, then the boat
    if (REL.s.visible) { const d = prog(t, T.ship + 0.12, 0.46, E.io3); const s = prog(t, T.sail, 3.0, E.io2); const w = t > T.sail ? 1 : 0; const dock = max(0, ring(t - T.sail - 3.0, 1.6, 4)); const px = lerp(RQ[0], 330, d) + (960 - 330) * s - 18 * dock; const py = lerp(RQ[1], SL - (80 - 50) * UR + 16, d) + w * 7 * sin((2 * PI * t) / 1.2);
      const skyOver = t >= SKY0 && Math.abs(px - sx) < sw / 2 - 100 && Math.abs(py - sy) < sh / 2 - 60; const grow = within(t, SKY0, SKY0 + 0.45); REL.tint(skyOver && !grow ? P.paper : P.ink, skyOver && !grow ? P.orange : P.white); REL.draw(t);
      REL.s.pos = [px, py, 0]; REL.s.rot = [0, 0, w * 2.6 * sin((2 * PI * t) / 1.2 + 1) - 5 * dock]; REL.s.scale = lerp(QK, 1, d) * pop(t, T.slam + 0.03, 3.4, 0.5) * (1 + 0.06 * ring(t - T.ship, 3, 7)) * (1 + 0.05 * max(0, ring(t - 34.75, 3, 7))); }
      if (within(t, SKY0, SKY0 + 0.45)) { RELP.draw(t); RELP.s.visible = true; RELP.s.pos = REL.s.pos; RELP.s.rot = REL.s.rot; RELP.s.scale = REL.s.scale; clipRect(RELP.s, RSZ, sx - sw / 2, sy - sh / 2, sx + sw / 2, sy + sh / 2); }
    // the phone it sails to
    if (t >= T.phone) { const g = prog(t, GROW, 0.6, E.io3); const px = lerp(W + 260, PHX, pop(t, T.phone, 2.2, 0.62)) + 9 * max(0, ring(t - T.sail - 3.0, 3, 6)); phone.order = g > 0 ? 760 : 735;
      phone.put({ x: lerp(px, W / 2, g), y: lerp(440, H / 2, g), w: lerp(400, W + 8, g), h: lerp(760, H + 8, g), r: lerp(56, 0, g), fill: P.paper }); pTitle.visible = pItem.visible = pPrice.visible = g === 0; pTitle.pos = [px, 160, 0]; pItem.pos = [px - 150, 300, 0]; pPrice.pos = [px + 150, 300, 0]; pRule.put({ x: px, y: 372, w: 300, h: 3, fill: P.ink, opacity: 0.14, visible: g === 0 });
      const got = t >= T.dabHop + 0.35; const pk = t > T.pay - 0.08 && t < T.pay + 0.3 ? (t < T.pay ? 1 + (t - T.pay) / 0.08 : 1 - E.out3((t - T.pay) / 0.3)) : 0; const paid = t >= T.pay + 0.06; const gd = prog(t, GROW, 0.62, E.io3); pBtn.order = g > 0 ? 800 : 737;
      const bp = gd > 0 ? hop(GROW + 0.62 * gd, GROW, GROW + 0.62, [px, BY], ED, 120) : [px, BY]; pBtn.put({ x: bp[0], y: bp[1], w: lerp(300 * (1 - 0.05 * pk), 2 * ER, gd), h: lerp(100 * (1 - 0.1 * pk), 2 * ER, gd), r: 60, fill: got ? P.orange : P.ink, scale: 1 + 0.08 * max(0, ring(t - T.dabHop - 0.35, 3, 7)) });
      pLab.visible = !paid && g === 0; pLab.pos = [px, BY, 0]; pLab.col(got ? P.white : P.paper); pPaid.visible = paid && g === 0; pPaid.pos = [px, BY, 0]; pPaid.scale = pop(t, T.pay + 0.06, 4, 0.5);
      if (within(t, T.dabHop, T.dabHop + 0.35)) { const f = REL.dab(T.dabHop) ?? { x: 1100, y: 600, r: 40 }; const p = hop(t, T.dabHop, T.dabHop + 0.35, [f.x, f.y], [px, BY], 230); rball.put({ x: p[0], y: p[1], w: 2 * f.r, h: 2 * f.r, r: 2 * f.r, fill: P.orange }); }
      if (within(t, T.pay - 0.5, T.pay + 0.5)) { const u = prog(t, T.pay - 0.5, 0.46, E.out3); const v = prog(t, T.pay + 0.16, 0.3, E.in2); const fr = 34 * (1 - 0.2 * pk); finger.put({ x: px + 40 + (1 - u) * 260 + v * 300, y: BY + 34 + (1 - u) * 420 + v * 500, w: 2 * fr, h: 2 * fr, r: 2 * fr, fill: P.ink }); } } });
  worlds.push([GROW + 0.62, P.paper]);

  // ================================================================ 8. paper: "One sentence." The full stop gathers itself and takes the whole screen; white on orange; the logo
  const ty3 = typist(E1.str, { t0: T.one, t1: T.one + 0.55, seed: 5, stage, x: 0.5 }); const edot = F.box({ order: 900 });
  const W1 = say('That was', T.grow + 0.16, T.crowd - 0.06, { col: P.white, x: W / 2, y: 420, size: 230, anchor: [0.5, 0.5], order: 910 }); const W2 = say('the whole job.', T.grow + 0.26, T.crowd - 0.03, { col: P.white, x: W / 2, y: 680, size: 230, anchor: [0.5, 0.5], order: 910 });
  stage.cue(T.grow - 0.42, 'tick', 0.5, 0.7); stage.cue(T.grow, 'swell', 1, 0.5, { dur: 1.3 }); stage.cue(T.grow + 0.02, 'sub', 1, 0.5); stage.cue(T.grow, 'impact', 0.9, 0.5); stage.cue(T.grow + 0.26, 'stamp', 0.8, 0.5); stage.cue(T.logo, 'land', 0.8, 0.5);
  const END = F.av('handoff', { size: 230, order: 950, ink: P.ink, dab: P.white, x: 0.4 }); const nm = say('Handoff AI', T.logo + 0.1, T.end + 1, { col: P.white, size: 156, order: 950 }); const gw = 230 + 30 + nm.cw; nm.pos = [(W - gw) / 2 + 260, 480, 0]; END.s.visible = false;
  say('Write one sentence. Your AI team does the rest.', T.logo + 0.5, T.end + 1, { col: P.white, size: 54, weight: 500, x: W / 2, y: 690, anchor: [0.5, 0.5], order: 950 });
  // ================================================================ 9. these five are only the start: the dot splits, every piece becomes a new agent, the poster fills; then all the dots flow back into the one behind the logo
  const CC = [W / 2, 640]; const KC = 240 / 230; const ELP = [(W - gw) / 2 + 115, 480]; END.s.pos = [CC[0], CC[1], 0]; END.s.scale = KC; const HD2 = END.dab(0) ?? { x: CC[0], y: CC[1], r: 20 }; END.s.scale = 1;
  const cells = []; for (let r = 0; r < 3; r++) { const n = r === 1 ? 5 : 6; for (let c = 0; c < n; c++) { if (!(r === 1 && c === 2)) { cells.push([((r === 1 ? 380 : 235) + 290 * c), 420 + 220 * r]); } } }
  cells.sort((a, b) => (Math.hypot(a[0] - CC[0], (a[1] - CC[1]) * 1.3) - Math.hypot(b[0] - CC[0], (b[1] - CC[1]) * 1.3)) || (a[0] - b[0]) || (a[1] - b[1]));
  const NM = ['megaphone', 'investigator', 'pen', 'heart', 'fixer', 'calendar', 'coins', 'qa', 'envelope', 'chart', 'release', 'book', 'headset', 'scissors', 'suitcase', 'camera']; const TG = T.crowd + 2.5; const TB = T.crowd + 4.08;
  const CR = cells.map((p, i) => { const land = T.crowd + 0.75 + 1.65 * (i / 15) ** 0.8; const ret = TB + 0.012 * i; const a = F.av(CROWD[NM[i]] ?? NM[i], { size: 240, order: 930, ink: P.ink, dab: P.white, x: p[0] / W, dabOn: (t) => t >= land && t < ret }); a.s.pos = [p[0], p[1], 0]; a.s.scale = 1; a.D = a.dab(land) ?? { x: p[0], y: p[1], r: 16 }; a.s.visible = false;
    a.go('working', TG + 0.03 * i); a.go('idle', TG + 1.0); a.go('working', T.crowd + 3.6); const b = F.box({ order: 960 }); if (i % 2 === 0) { stage.cue(land, 'dab_land', 0.45, p[0] / W); } return { a, b, p, land, ret }; });
  const seed = F.box({ order: 961 }); stage.cue(T.crowd, 'pop', 0.8, 0.5); stage.cue(T.crowd + 0.3, 'stamp', 0.6, 0.5); stage.cue(T.crowd + 0.42, 'dab_throw', 0.6, 0.5); stage.cue(T.crowd + 2.4, 'impact', 0.7, 0.5); stage.cue(T.crowd + 3.6, 'stamp', 0.8, 0.5); stage.cue(TB, 'whoosh', 0.9, 0.5, { dur: 0.45 }); stage.cue(TB + 0.4, 'dab_catch', 0.9, 0.5);
  const CT = { col: P.white, x: W / 2, y: 165, size: 130, anchor: [0.5, 0.5], order: 940 }; say('Need another agent?', T.crowd + 0.12, T.crowd + 2.34, CT); say('Build it.', T.crowd + 2.4, T.crowd + 3.54, CT); say('Any job.', T.crowd + 3.6, TB + 0.1, CT);
  const crowdAct = (t) => { seed.visible = false; for (const c of CR) { c.a.s.visible = c.b.visible = false; } END.s.visible = t >= T.crowd + 0.3; if (t < T.crowd) { return; }
    if (t < T.crowd + 0.3) { const r = HD2.r * pop(t, T.crowd, 3.4, 0.45); seed.put({ x: HD2.x, y: HD2.y, w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); }
    let pulse = 0; for (const c of CR) { pulse += 0.05 * max(0, ring(t - c.land + 0.34, 4, 12)) + 0.035 * max(0, ring(t - c.ret - 0.3, 4, 12)); }
    if (END.s.visible) { const m = prog(t, T.logo - 0.3, 0.3, E.io3); END.draw(t); END.s.pos = [lerp(CC[0], ELP[0], m), lerp(CC[1], ELP[1], m), 0]; END.s.scale = lerp(KC, 1, m) * (0.6 + 0.4 * pop(t, T.crowd + 0.3, 3.2, 0.5)) * (1 + pulse) * (1 + 0.07 * ring(t - T.logo, 3, 7)); }
    if (t >= T.logo) { return; }
    CR.forEach((c, i) => { const a = c.a; const on = t >= c.land - 0.05 && t < c.ret + 0.26; if (on) { a.s.visible = true; a.draw(t); a.s.pos = [c.p[0], c.p[1] - 16 * max(0, ring(t - TG - 0.03 * i, 2.2, 6)) - 22 * max(0, ring(t - T.crowd - 3.6, 2.4, 6)), 0]; a.s.scale = (0.4 + 0.6 * pop(t, c.land - 0.05, 3.6, 0.48)) * (1 - prog(t, c.ret + 0.04, 0.22, E.in3)); }
      if (within(t, c.land - 0.34, c.land)) { const q = hop(t, c.land - 0.34, c.land, [HD2.x, HD2.y], [a.D.x, a.D.y], 110 + 14 * (i % 4)); const r = lerp(HD2.r * 0.7, a.D.r, prog(t, c.land - 0.34, 0.34)); c.b.put({ x: q[0], y: q[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); }
      if (within(t, c.ret, c.ret + 0.3)) { const u = E.in2(prog(t, c.ret, 0.3)); const r = lerp(a.D.r, HD2.r * 0.7, u); c.b.put({ x: lerp(a.D.x, HD2.x, u), y: lerp(a.D.y, HD2.y, u) - 60 * 4 * u * (1 - u), w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); } }); };
  acts.push((t) => { E1.visible = within(t, T.one, T.grow + 0.5); E1.type(ty3.count(t)); const sh = t >= T.grow ? 26 * (1 - prog(t, T.grow, 0.3, E.out3)) * sin((t - T.grow) * 70) : -10 * prog(t, T.grow - 0.2, 0.2, E.in2); E1.pos = [ex + sh - 60 * prog(t, T.grow, 0.3, E.out4), EY, 0];
    // gather (swell a little), squash small, then go
    const a1 = prog(t, T.grow - 0.48, 0.26, E.out3); const a2 = prog(t, T.grow - 0.2, 0.2, E.in3); const g = prog(t, T.grow, 0.5, E.out4); const k = (1 + 0.25 * max(0, ring(t - T.one - 0.6, 3, 7))) * (1 + 0.7 * a1) * (1 - 0.62 * a2);
    const r = lerp(ER * k, F.cover(ED[0], ED[1]) * 1.03, g); const sqz = a2 * (1 - g); edot.put({ x: ED[0] + 14 * sqz, y: ED[1] + r * 0.2 * sqz, w: 2 * r * (1 + 0.35 * sqz), h: 2 * r * (1 - 0.3 * sqz), r: 4 * r, fill: P.orange, visible: t >= GROW + 0.62 && t < T.grow + 0.52 });
    crowdAct(t); });
  worlds.push([T.grow + 0.5, P.orange]);

  // ---------------------------------------------------------------- the frame
  return (t) => { let c = P.paper; for (const [tw, col] of worlds) { if (t >= tw) { c = col; } } bg.fill(c); for (const a of acts) { a(t); } };
} };
