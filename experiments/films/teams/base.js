// "One sentence" as a series: the same opening, question and ending for any kind of team; every field brings its own middle and finale.
// makeFilm({ lines, team: [[avatar, name, verb] x 5], ask, middle(c), finale(c) }). Same 100 BPM grid as film2arx.
import { clamp, lerp, mix, E, prog, spring, ring, key, typist, cursor, h } from '../studio/studio.js';
import { flat, P } from '../studio/flat.js';
import { CROWD } from '../studio/crowd.js';
const W = 1920; const H = 1080; const { PI, sin, max, min } = Math;
export const T = { wipe: 1.2, type0: 1.75, type1: 3.4, dot: 3.6, hop: 3.9, send: 4.8, ball: 5.5, catch: 6.0, split: 7.2, roll: 9.6, inv: 15.6, pupil: 17.4, zoom: 18.6, code: 19.2, hit: 20.4, fixer: 22.8, turn: 24.0, fixed: 25.2, qa: 26.4, squash: 27.6, press0: 28.2, holds: 31.2, slam: 33.6, card: 34.0, ship: 36.0, sail: 36.6, phone: 38.4, dabHop: 39.9, pay: 40.8, one: 41.58, grow: 43.2, crowd: 45.6, logo: 50.4, end: 52.8 };
export const GROW = T.pay + 0.22;

export const makeFilm = (cfg) => ({ width: W, height: H, fps: 60, duration: T.end, bg: P.paper, setup: async (stage) => {
  const ff = new FontFace('HAr', `url(${new URL('../arfonts/files/readex-pro-arabic-wght-normal.woff2', import.meta.url)}) format('woff2')`, { weight: '160 700', unicodeRange: 'U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFF' }); document.fonts.add(await ff.load()); await document.fonts.load('650 100px HAr', 'جملة'); await document.fonts.load('500 100px HAr', 'جملة'); await document.fonts.ready;
  const ARF = 'HAr,Geist,system-ui,sans-serif'; const SEG = new Intl.Segmenter('ar', { granularity: 'grapheme' }); const LTR = (x) => `<bdi dir="ltr">${x}</bdi>`;
  /** Arabic text: right to left, joined, loose line. .type(n) shows the first n graphemes (the string is reshaped as it grows, the right edge stays), .xAt(n) = width of the first n, .clipStart(px) shows only the first px from the right */
  const AT = (str, { size = 96, weight = 650, col = P.ink, anchor = [1, 0.5], order = 10, lh = 1.5, html = false, ...props } = {}) => { const el = h('div'); el.style.cssText = `font-family:${ARF};font-size:${size}px;font-weight:${weight};letter-spacing:0;line-height:${lh};white-space:pre;direction:rtl;text-align:right;color:${col};position:absolute;left:0;top:0;font-feature-settings:normal`;
    if (html) { el.innerHTML = str; } else { el.textContent = str; } document.body.append(el); const r = el.getBoundingClientRect(); const w = Math.ceil(r.width) + 2; const hh = Math.ceil(r.height); const bl = h('span'); bl.style.cssText = 'display:inline-block;width:0;height:0'; el.append(bl); const base = bl.getBoundingClientRect().bottom - r.top; bl.remove();
    const gs = html ? [] : [...SEG.segment(str)].map((g) => g.segment); const xs = [0]; let acc = ''; for (const g of gs) { acc += g; el.textContent = acc; xs.push(el.getBoundingClientRect().width); } el.remove(); el.style.position = 'static'; el.style.width = `${w}px`; el.style.height = `${hh}px`;
    const s = stage.sheet(el, { w, h: hh, space: 'screen', anchor, order, ...props }); s.cw = w; s.ch = hh; s.base = base; s.n = gs.length; s.str = str; s.plain = gs.map((g) => [...g][0]).join(''); let cc = col; s.col = (c2) => { if (c2 !== cc) { cc = c2; el.style.color = c2; } return s; };
    let shown = gs.length; s.type = (n) => { const k = clamp(Math.floor(n), 0, gs.length); if (k !== shown) { shown = k; el.textContent = gs.slice(0, k).join(''); } return s; }; s.xAt = (n) => xs[clamp(n, 0, gs.length)]; let cl = ''; s.clipStart = (px) => { const v = px >= w ? 'none' : `inset(-60px 0 -60px ${max(0, w - px).toFixed(1)}px)`; if (v !== cl) { cl = v; el.style.clipPath = v; } return s; }; return s; };
  const fl = (o) => ({ ...o, x: W - o.x, rot: -(o.rot ?? 0) });
  const F = flat(stage); const bg = F.backdrop(P.paper); const acts = []; const worlds = [];
  const pop = (t, t0, f = 3.2, z = 0.5) => (t < t0 ? 0.001 : max(0.001, spring(t - t0, f, z)));
  const within = (t, a, b) => t >= a && t < b;
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  /** a statement: big words that rise out of their own baseline and leave the same way */
  const say = (str, t0, t1, { col = P.ink, x = W - 120, y = 160, size = 96, order = 60, anchor = [1, 0.5], weight = 650, latin = false } = {}) => { const s = latin ? F.text(str, { size, col, order, anchor, weight: 600, pos: [x, y, 0], html: true }) : AT(str, { size, col, order, anchor, weight, pos: [x, y, 0], html: true }); const MASK = true; const mk = `inset(${(-0.4 * size).toFixed(0)}px -120px ${(-0.65 * size).toFixed(0)}px)`; let mc = '';
    acts.push((t) => { const on = within(t, t0, t1); s.visible = on; if (on) { const u = prog(t, t0, 0.36, E.out4); const v = prog(t, t1 - 0.14, 0.14, E.in3); s.content.style.transform = `translateY(${((1 - u) * 175 - v * 175).toFixed(2)}%)`; const m2 = MASK && (u < 1 || v > 0) ? mk : 'none'; if (m2 !== mc) { mc = m2; s.el.style.clipPath = m2; } } }); return s; };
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
  /** the size at which `str` is at most `maxW` wide */
  const fit = (str, size, maxW) => { const s = AT(str, { size, visible: false }); return Math.min(size, (size * maxW) / s.cw); };
  // ================================================================ 1. paper: two giant lines; the caret wipes them away, leaves ink, and the composer stretches out of the caret
  const HA = AT('تكتب', { size: 250, pos: [W - 110, 380, 0], order: 20 }); const HB = AT('جملة واحدة.', { size: 250, pos: [W - 110, 680, 0], order: 20 }); const ty1 = typist(HB.plain, { t0: 0.22, t1: 0.92, seed: 3, stage, x: 0.4 });
  const caret = F.box({ order: 40 }); const inkW = F.box({ order: 12 }); stage.cue(0.04, 'stamp', 0.7, 0.1); stage.cue(T.wipe + 0.1, 'whoosh', 0.7, 0.5, { dur: 0.4 });
  // the composer, film version: one white shape, one sentence, one black round send button
  const LN = cfg.lines; const CSZ = 165; const LHT = 232; const PX0 = 60; const PW = 1800; const PADL = 84; const PADT = 66; const BB = 240; const BPAD = 56; const TX0 = PX0 + PADL; const CY = 540;
  const lines = LN.map((s) => AT(s, { size: CSZ, weight: 650, order: 17, visible: false })); const LB = [0, lines[0].n + 1, lines[0].n + lines[1].n + 2]; const SENT = lines.map((l) => l.plain).join(' '); const pn = F.box({ order: 14 }); const ccar = F.box({ order: 18 }); const sbtn = F.box({ order: 16 }); const arr = [0, 1, 2].map(() => F.box({ order: 17 })); const bub = F.box({ order: 204 });
  const hN = (n) => max(2 * PADT + n * LHT, 2 * BPAD + BB); const H3 = hN(3);
  const ty2 = typist(SENT, { t0: T.type0, t1: T.type1, seed: 11, stage, x: 0.45 }); stage.cue(T.dot, 'key', 0.8, 0.6, { char: '.' }); stage.cue(T.dot + 0.02, 'pop', 0.6, 0.6);
  const keyT = ty2.times; const tL2 = keyT[LB[1] - 1]; const tL3 = keyT[LB[2] - 1]; const ST0 = T.wipe + 0.4; stage.cue(ST0 + 0.12, 'land', 0.6, 0.5); stage.cue(tL2, 'pop', 0.4, 0.3); stage.cue(tL3, 'pop', 0.4, 0.3);
  const lineY = (i, hh) => CY - hh / 2 + PADT + LHT * (i + 0.5); const SEND = [PX0 + PW - BPAD - BB / 2, CY + H3 / 2 - BPAD - BB / 2]; const RS = BB / 2;
  const R0 = 30; const BASE3 = lineY(2, H3) - lines[2].ch / 2 + lines[2].base; const P0 = [TX0 + lines[2].cw + R0 + 4, BASE3 - R0];
  const stops = [[T.hop, P0], [T.hop + 0.3, [P0[0] + 190, BASE3 - R0]], [T.hop + 0.6, [P0[0] + 370, BASE3 - R0]], [T.send, SEND]]; const hts = [140, 120, 250]; const NS = stops.length - 1;
  for (let i = 1; i < NS; i++) { stage.cue(stops[i][0], 'tick', 0.6, stops[i][1][0] / W); } stage.cue(T.send, 'swell', 0.9, 0.8, { dur: 1.3 }); stage.cue(T.send, 'click', 1, 0.85); stage.cue(T.send + 0.02, 'sub', 1, 0.5); stage.cue(T.send, 'press', 0.9, 0.85);
  const MS = 0.8; const MBW = max(...lines.map((l) => l.cw)) * MS; const MX = (W - MBW) / 2; const MW = MBW + 180; const MH = 3 * LHT * MS + 120;
  worlds.push([ST0, P.ink]);
  acts.push((t) => { const xe = 110 + HB.cw + 14;
    const wipeX = lerp(xe, -80, prog(t, T.wipe, 0.4, E.io3)); HA.visible = HB.visible = t < T.wipe + 0.42; const n = t >= T.wipe ? 99 : ty1.count(t); const cutAt = t >= T.wipe ? wipeX - 8 - 110 : 1e5; HA.clipStart(cutAt); HB.clipStart(cutAt); HB.type(n);
    const grow = prog(t, T.wipe - 0.16, 0.16, E.in3); const hh0 = lerp(250, H + 80, grow); const cx = t < T.wipe ? 110 + HB.xAt(n) + 26 : wipeX;
    caret.put(fl({ x: cx, y: lerp(690, 540, grow), w: lerp(22, 36, grow), h: hh0, fill: P.ink, visible: t < T.wipe + 0.42 }));
    // the caret opens to the right into the ink that follows the wipe
    const rEdge = lerp(cx, W + 40, prog(t, T.wipe - 0.06, 0.2, E.io2)); inkW.put(fl({ x: (cx + rEdge) / 2, y: H / 2, w: max(1, rEdge - cx), h: H + 80, fill: P.ink, visible: within(t, T.wipe - 0.06, ST0 + 0.02) }));
    const on = within(t, ST0 - 0.12, T.send + 0.52); pn.visible = ccar.visible = sbtn.visible = bub.visible = false; for (const a of arr) { a.visible = false; } for (const l of lines) { l.visible = false; } if (!within(t, ST0 - 0.12, T.ball + 0.16)) { return; }
    const k = ty2.count(t); const nl = k >= LB[2] ? 2 : (k >= LB[1] ? 1 : 0);
    if (on) { let bump = 0; for (let i = 1; i < NS; i++) { bump += max(0, ring(t - stops[i][0], 3.4, 9)); } const dy = 9 * bump; let bulge = 0; for (const tk of keyT) { const d = t - tk; if (d >= 0 && d < 0.1) { bulge += (1 - d / 0.1) ** 2; } } bulge += 2 * max(0, ring(t - T.dot, 4, 9)) + 3 * bump;
      const g2 = t < tL2 ? 0 : spring(t - tL2, 3.2, 0.6); const g3 = t < tL3 ? 0 : spring(t - tL3, 3.2, 0.6); const hT = hN(1) + (hN(2) - hN(1)) * g2 + (H3 - hN(2)) * g3; const u = prog(t, ST0, 0.26, E.out4); const sw = t < ST0 ? 0 : spring(t - ST0, 3.4, 0.82);
      const seedH = lerp(560, 210, prog(t, ST0 - 0.12, 0.12, E.out3)); const hh = lerp(seedH, hT, u) + 6 * bulge; const left = lerp(TX0 - 13, PX0, u) - 5 * bulge; const right = lerp(TX0 + 13, PX0 + PW, sw) + 5 * bulge;
      pn.put(fl({ x: (left + right) / 2, y: CY + dy, w: right - left, h: hh, r: lerp(13, 72, u), fill: P.white }));
      // send button: black, round, big
      const bs = pop(t, ST0 + 0.2, 3.4, 0.5); const hit = max(0, ring(t - T.send + 0.02, 3, 12)); const by = CY + hT / 2 - BPAD - BB / 2 + dy; const bsc = [bs * (1 + 0.1 * bump + 0.2 * hit), bs * (1 - 0.1 * bump - 0.25 * hit)]; const bOn = t >= ST0 + 0.2 && t < T.send + 0.3;
      sbtn.put(fl({ x: SEND[0], y: by, w: BB, h: BB, r: BB, fill: P.ink, scale: bsc, visible: bOn })); const TH = BB * 0.1;
      arr[0].put(fl({ x: SEND[0], y: by + BB * 0.03 * bsc[1], w: TH, h: BB * 0.42, r: TH / 2, fill: P.white, scale: bsc, visible: bOn })); arr[1].put(fl({ x: SEND[0] - BB * 0.085 * bsc[0], y: by - BB * 0.1 * bsc[1], w: TH, h: BB * 0.3, r: TH / 2, fill: P.white, rot: 45, scale: bsc, visible: bOn })); arr[2].put(fl({ x: SEND[0] + BB * 0.085 * bsc[0], y: by - BB * 0.1 * bsc[1], w: TH, h: BB * 0.3, r: TH / 2, fill: P.white, rot: -45, scale: bsc, visible: bOn }));
      // the caret: orange, in the sentence
      const li = lines[nl]; const nn = k - LB[nl]; const typing = k > 0 && t < T.type1 + 0.05; const blink = typing || ((t / 0.6) % 1) < 0.55; const cs = pop(t, ST0 + 0.1, 5, 0.6);
      ccar.put(fl({ x: TX0 + li.xAt(clamp(nn, 0, li.n)) + 16, y: lineY(min(nl, g2 + g3), hT) + dy, w: 15, h: CSZ * 0.84 * cs, r: 5, fill: P.orange, visible: t >= ST0 + 0.1 && t < T.dot && blink }));
      lines.forEach((l, i) => { const ni = clamp(k - LB[i], 0, l.n); l.order = 17; l.type(ni); l.visible = ni > 0; l.scale = 1; l.pos = [W - TX0, lineY(i, hT) + dy, 0]; }); }
    // sent: the world turns orange under the sentence; the sentence gathers in a white bubble, which closes into the ball
    if (t >= T.send) { const m = prog(t, T.send + 0.04, 0.4, E.io3); const c = prog(t, T.ball, 0.12, E.in3); const sc = lerp(1, MS, m) * (1 - c); const rb = HD.r * 0.5; const cyb = lerp(CY, 380, c);
      lines.forEach((l, i) => { l.order = 205; l.type(99); l.visible = t < T.ball + 0.115; l.scale = sc; l.pos = [W / 2 + (W / 2 - lerp(TX0, MX, m)) * (1 - c), lerp(lerp(lineY(i, H3), CY + (i - 1) * LHT * MS, m), 380, c), 0]; });
      const bs = pop(t, T.send + 0.16, 3, 0.55) * (1 + 0.04 * max(0, ring(t - T.ball + 0.2, 3, 8))); bub.put({ x: W / 2, y: cyb, w: lerp(MW * bs, 2 * rb, c), h: lerp(MH * bs, 2 * rb, c), r: lerp(72, rb, c), fill: P.white, visible: t >= T.send + 0.16 && t < T.ball + 0.12 }); } });

  // ================================================================ 2. the full stop is the task: the caret closes into an orange ball, it bounces along the line and lands on send
  const dot = F.box({ order: 100 });
  acts.push((t) => { if (!within(t, T.dot, T.ball)) { dot.visible = false; return; }
    let p = P0; let r = R0; let sq = 0; let w = null; let hgt = null;
    if (t < T.hop) { const m = prog(t, T.dot, 0.1, E.out3); const o = 1 + 0.35 * max(0, ring(t - T.dot - 0.1, 4, 9)); w = lerp(15, 2 * R0 * o, m); hgt = lerp(CSZ * 0.84, 2 * R0 * o, m); p = [lerp(P0[0] - R0 + 8, P0[0], m), lerp(lineY(2, H3), P0[1], m)]; const an = prog(t, T.hop - 0.1, 0.1, E.io2); sq = 0.6 * an; }
    for (let i = 0; i < NS; i++) { if (t >= stops[i][0]) { p = hop(t, stops[i][0], stops[i + 1][0], stops[i][1], stops[i + 1][1], hts[i]); sq = max(0, ring(t - stops[i][0], 3.2, 9)) * (i > 0 ? 1 : 0); if (i === NS - 1) { r = lerp(R0, RS * 0.82, prog(t, stops[i][0], 0.3, E.in2)); } } }
    if (t >= T.send) { const u = prog(t, T.send, 0.5, E.out4); r = lerp(RS * 0.82, F.cover(W - SEND[0], SEND[1]), u); p = SEND; sq = 0; }
    dot.put(fl({ x: p[0], y: p[1] + r * sq * 0.3, w: (w ?? 2 * r) * (1 + sq * 0.25), h: (hgt ?? 2 * r) * (1 - sq * 0.3), r: 2 * r, fill: P.orange })); });
  worlds.push([T.send + 0.5, P.orange]);

  // ================================================================ 3. orange: the message becomes the ball Handoff catches, and splits
  const HO = F.av('handoff', { size: 600, order: 220, ink: P.ink, dab: P.white, dabOn: (t) => t >= T.catch }); const HC = [W / 2, 450]; HO.s.pos = [HC[0], HC[1], 0]; HO.s.scale = 1; const HD = HO.dab(T.catch);
  HO.go('working', T.catch + 0.25); HO.go('idle', T.split - 0.15);
  const ball = F.box({ order: 230 }); stage.cue(T.send + 0.16, 'land', 0.6, 0.5); stage.cue(T.ball + 0.1, 'pop', 0.7, 0.5); stage.cue(T.catch, 'dab_catch', 0.9, 0.5);
  say(`يلتقطها ${LTR('Handoff')}.`, T.catch, T.split - 0.08, { col: P.white, x: W / 2, y: 920, size: 150, anchor: [0.5, 0.5], order: 240 }); say('ويوزّع العمل.', T.split, T.roll - 0.05, { col: P.white, x: W / 2, y: 920, size: 150, anchor: [0.5, 0.5], order: 240 });
  const names = cfg.team.map((m) => m[0]); const X = [1395, 1105, 815, 525, 235]; const ROW = 440; const SZ = 250; const HX = 1685;
  const AG = names.map((n, i) => { const land = T.split + 0.45 + i * 0.3; const a = F.av(CROWD[n] ?? n, { size: 250, order: 221 + i, ink: P.ink, dab: P.white, x: X[i] / W, dabOn: (t) => t >= land }); a.k = 1; a.land = land; a.s.pos = [X[i], ROW, 0]; a.s.scale = 1; a.D = a.dab(land);
    a.go('working', T.split + 1.8); stage.cue(land - 0.36, 'dab_throw', 0.6, 0.2); stage.cue(land, 'dab_land', 0.7, X[i] / W); return a; });
  const balls = names.map(() => F.box({ order: 231 }));
  for (const [nm, x, tn] of [['Handoff', HX, T.split + 0.4], ...cfg.team.map((m, i) => [m[1], X[i], AG[i].land])]) { say(nm, tn + 0.08, T.roll - 0.02, { col: P.ink, x, y: 650, size: 44, anchor: [0.5, 0.5], order: 240, latin: nm === 'Handoff' }); }
  acts.push((t) => {
    const bOn = within(t, T.ball + 0.12, T.catch); if (bOn) { const u = prog(t, T.ball + 0.12, T.catch - T.ball - 0.12); const p = hop(t, T.ball + 0.12, T.catch, [W / 2, 380], [HD.x, HD.y], 190); const r = HD.r * lerp(0.5, 1, E.out3(u)); ball.put({ x: p[0], y: p[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); } else { ball.visible = false; }
    const hv = within(t, T.catch - 0.2, T.roll + 0.3); HO.s.visible = hv; if (hv) { HO.draw(t); const m = prog(t, T.split, 0.42, E.io4); const kk = lerp(1, SZ / 600, m) * (0.55 + 0.45 * pop(t, T.catch - 0.2, 3, 0.5)) * (1 + 0.05 * ring(t - T.catch, 3, 7)) * (1 + 0.07 * ring(t - T.split - 1.8, 3, 7));
      HO.s.pos = [lerp(HC[0], HX, m), lerp(HC[1], ROW, m), 0]; HO.s.scale = kk; }
    AG.forEach((a, i) => { const on = t >= a.land - 0.06 && t < T.roll + 0.3; a.s.visible = on; const tb = a.land - 0.36; const bo = within(t, tb, a.land);
      if (bo) { const from = HO.dab(tb) ?? { x: HX, y: ROW, r: 30 }; const p = hop(t, tb, a.land, [from.x, from.y], [a.D.x, a.D.y], 170 + i * 36); const r = lerp(from.r, a.D.r, prog(t, tb, 0.36)); balls[i].put({ x: p[0], y: p[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); } else { balls[i].visible = false; }
      if (on) { a.draw(t); const tv = T.split + 1.8 + i * 0.08; a.s.scale = (0.5 + 0.5 * pop(t, a.land - 0.06, 3.4, 0.5)) * (1 + 0.09 * ring(t - tv, 2.6, 6)); a.s.pos = [X[i], ROW - 22 * max(0, ring(t - tv, 1.6, 5)), 0]; } }); });
  // ================================================================ 3b. roll call: each agent takes the whole screen for two beats, in its own colour
  const RC = cfg.team.map(([n, nm, vb], i) => [CROWD[n] ?? n, nm, vb, [P.orange, P.ink, P.paper, P.ink, P.orange][i], [[0, 1], [-1, 0], [0, 1], [1, 0], [-1, 0]][i]]); const tr = (i) => T.roll + 1.2 * i;
  const roll = RC.map(([n, nm, vb, colr, dir], i) => { const left = i % 2 === 1; const onInk = colr === P.ink; const fg = colr === P.orange ? P.white : (onInk ? P.paper : P.ink); const acc = colr === P.orange ? P.ink : P.orange;
    const panel = F.box({ order: 400 + i * 10 }); const a = F.av(n, { size: 880, order: 402 + i * 10, ink: onInk ? P.paper : P.ink, dab: colr === P.orange ? P.white : P.orange, x: left ? 0.25 : 0.75 }); a.go('working', tr(i) + 0.3); a.s.visible = false;
    const w = AT(vb, { size: fit(vb, 270, 900), col: fg, order: 403 + i * 10, anchor: [left ? 1 : 0, 0.5], visible: false }); const l = (nm === 'Handoff' ? F.text : AT)(nm, { size: 70, col: acc, order: 403 + i * 10, anchor: [left ? 1 : 0, 0.5], visible: false });
    stage.cue(tr(i), 'whoosh', 0.6, 0.5, { dur: 0.3 }); stage.cue(tr(i) + 0.2, 'stamp', 0.8, left ? 0.7 : 0.3); return { panel, a, w, l, left, colr, dir }; });
  acts.push((t) => { roll.forEach((r, i) => { const t0 = tr(i); const t1 = i < 4 ? tr(i + 1) + 0.34 : T.inv + 0.32; r.panel.visible = r.a.s.visible = r.w.visible = r.l.visible = false; if (!within(t, t0, t1)) { return; }
    const e = 1 - prog(t, t0, 0.3, E.out4); const out = i === 4 ? prog(t, T.inv, 0.3, E.in3) : 0; const ox = r.dir[0] * e * (W + 40) + out * (W + 300); const oy = r.dir[1] * e * (H + 40);
    r.panel.put({ x: W / 2 + ox, y: H / 2 + oy, w: W + 8, h: H + 8, fill: r.colr, visible: !(i === 4 && t >= T.inv) });
    r.a.draw(t); r.a.s.visible = true; r.a.s.pos = [(r.left ? 420 : 1500) + ox, 560 + oy, 0]; r.a.s.scale = 1 + 0.05 * ring(t - t0 - 0.25, 3, 7);
    const wx = r.left ? 1820 : 100; const k = lerp(0.86, 1, prog(t, t0 + 0.1, 0.24, E.out4)); r.w.visible = r.l.visible = true; r.w.pos = [wx + ox, 640 + oy, 0]; r.w.scale = k; r.l.pos = [wx + ox + (r.left ? -18 : 18), 400 + oy, 0]; }); });

  // ================================================================ 4 to 6. the field's own story, 15.6 to 33.6
  /** a sheet of vector art, viewBox 0 0 vw vh, drawn at w px wide */
  const art = (html, vw, vh, w, order, props = {}) => { const el = h('div', { html: `<svg viewBox="0 0 ${vw} ${vh}" style="display:block;width:100%;height:100%;overflow:visible">${html}</svg>` }); const s = stage.sheet(el, { w, h: (w * vh) / vw, space: 'screen', order, visible: false, ...props }); s.svg = el.firstChild; return s; };
  /** an agent that belongs to one scene */
  const actor = (name, { size = 600, x, y, ink = P.ink, dab = P.orange, order, t0, t1, work = [], flip = false, move = null, dabOn }) => { const a = F.av(CROWD[name] ?? name, { size, order, ink, dab, x: x / W, ...(dabOn ? { dabOn } : {}) }); for (const [a0, st] of work) { a.go(st, a0); } a.s.visible = false; if (flip) { a.a.el.style.transform = 'scaleX(-1)'; }
    a.at = (t) => { const d = a.dab(t); if (d && flip) { d.x = 2 * a.s.pos[0] - d.x; } return d; };
    acts.push((t) => { const on = within(t, t0, t1); a.s.visible = on; if (!on) { return; } a.s.pos = [x, y, 0]; a.s.scale = pop(t, t0, 3, 0.52); a.s.rot = [0, 0, 0]; if (move) { move(a.s, t, a); } a.draw(t); }); return a; };
  /** a full-screen colour that slides in over the old scene and becomes the world */
  const wipe = (t0, col, dir, order, dur = 0.3) => { const b = F.box({ order }); stage.cue(t0 + 0.06, 'whoosh', 0.7, 0.5, { dur: 0.34 }); worlds.push([t0 + dur, col]); acts.push((t) => { b.visible = within(t, t0, t0 + dur + 0.02); if (b.visible) { const e = 1 - prog(t, t0, dur, E.out4); b.put({ x: W / 2 + dir[0] * e * (W + 20), y: H / 2 + dir[1] * e * (H + 20), w: W + 8, h: H + 8, fill: col }); } }); return b; };
  /** a shape that grows into the whole screen and becomes the world; from(t) = {x, y, w, h, r} */
  const flood = (t0, col, from, order, dur = 0.34) => { const b = F.box({ order }); stage.cue(t0, 'whoosh', 0.9, 0.5, { dur: 0.45 }); stage.cue(t0 + 0.02, 'sub', 0.6, 0.5); worlds.push([t0 + dur, col]); acts.push((t) => { b.visible = within(t, t0, t0 + dur + 0.02); if (b.visible) { const u = prog(t, t0, dur, E.io3); const f = from(t0); b.put({ x: lerp(f.x, W / 2, u), y: lerp(f.y, H / 2, u), w: lerp(f.w, W + 8, u), h: lerp(f.h, H + 8, u), r: lerp(f.r ?? 0, 0, u), fill: col }); } }); return b; };
  /** the first agent alone on orange, three lines beside it, then its ink takes the screen from the point `pt` of its drawing */
  const alone = (name, words, pt, size, work = 'working') => { const A = actor(name, { size: 700, x: 480, y: 560, dab: P.white, order: 221, t0: T.inv + 0.18, t1: T.code + 0.02, work: [[T.inv + 0.5, work]] }); words.forEach((w, i) => { say(w, T.inv + 0.3 + 0.1 * i, T.zoom + 0.2 + 0.03 * i, { col: P.white, size: 150, y: 300 + 200 * i, order: 240 }); }); stage.cue(T.inv + 0.1, 'stamp', 0.7, 0.3); stage.cue(T.zoom + 0.2, 'swell', 0.6, 0.5, { dur: 0.6 });
    flood(T.code - 0.36, P.ink, (t) => { const p = A.pt(pt[0], pt[1]); const u = A.unit(); return { x: p[0], y: p[1], w: size[0] * u, h: size[1] * u, r: 10 }; }, 260, 0.36); return A; };
  /** a tick mark in a disc */
  const tickArt = (order, col = P.orange, line = '#fff', w = 80) => art(`<circle cx="12" cy="12" r="12" fill="${col}"/><path d="M6.4 12.5 10.4 16.4 17.8 8.2" fill="none" stroke="${line}" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>`, 24, 24, w, order);
  // the slab that ends every middle on 33.6
  const slab = F.box({ order: 600 }); stage.cue(T.slam, 'swell', 1, 0.5, { dur: 1.1 }); stage.cue(T.slam, 'impact', 1, 0.5); worlds.push([T.slam, P.orange]);
  const slabY = (t) => key(t, [[32.75, 0], [33.05, 80, E.out3], [33.2, 80], [T.slam, H + 4, E.in4]]); acts.push((t) => { const y = t < T.slam ? slabY(t) : 0; slab.put({ x: W / 2, y: y / 2 - 2, w: W + 8, h: y + 4, fill: P.orange, visible: y > 0 }); });
  /** under the slab things get pushed down and squeezed */
  const press = (s, t) => { const y = slabY(t); if (y > 0 && s.visible) { const f = 1 - y / H; const k = Array.isArray(s.scale) ? s.scale : [s.scale, s.scale]; s.pos = [s.pos[0], y + s.pos[1] * f, 0]; s.scale = [k[0] * (1 + 0.25 * (1 - f)), k[1] * f]; } };
  const LAMPS = (col = P.ink, dab = P.orange) => `<path d="M30 8H70L88 58H12Z" fill="${col}"/><rect x="46" y="58" width="8" height="46" fill="${col}"/><rect x="26" y="102" width="48" height="10" rx="5" fill="${col}"/><circle cx="50" cy="66" r="9" fill="${dab}"/>`;
  const CUP = (col = P.ink, dab = P.orange) => `<path d="M18 40H86V76a28 28 0 0 1-28 28H46A28 28 0 0 1 18 76Z" fill="${col}"/><path d="M84 50h8a14 14 0 0 1 0 28h-9" fill="none" stroke="${col}" stroke-width="9"/><circle cx="52" cy="25" r="9" fill="${dab}"/>`;
  const HEARTP = 'M50 88C20 64 8 50 8 33A21 21 0 0 1 50 26A21 21 0 0 1 92 33C92 50 80 64 50 88Z';
  const c = { stage, F, AT, say, acts, worlds, within, pop, hop, W, H, T, GROW, LTR, QUIET, clipRect, rotv, fl, art, actor, wipe, flood, alone, tickArt, press, slabY, fit, LAMPS, CUP, HEARTP, CROWD, cursor: (o) => cursor(stage, o) };
  cfg.middle(c);

  const RSZ = 600;
  // ================================================================ 7. orange, quiet: one question. The button you press becomes the night the boat sails under
  const DOT = [377, 850]; const QK = 1; const RQ = [W - DOT[0] - (39.7 - 50) * (RSZ / 116), DOT[1] - 42 - (90.5 - 50) * (RSZ / 116)]; const REL = F.av('release', { size: RSZ, order: 740, ink: P.ink, dab: P.white, first: 'question', x: 0.8, dabOn: (t) => t < T.card }); const SL = 770; const UR = RSZ / 116; REL.s.visible = false;
  const RELP = F.av('release', { size: RSZ, order: 741, ink: P.paper, dab: P.orange, first: 'question', dabOn: (t) => t < T.card }); RELP.s.visible = false;
  // the approval, film version: the question mark's dot opens into a white panel and is the dot of one giant Approve button
  const APX = [110, 1810]; const APY = [330, 1010]; const BR = 92; const DR = 50; const ABW = 1150; const OK = [DOT[0] - BR + ABW / 2, DOT[1]]; const APP = { loc: { ok: { w: ABW, h: 2 * BR } } };
  const apn = F.box({ order: 716 }); const adot = F.box({ order: 742 }); const abtn = F.box({ order: 718 }); const aLab = AT('موافقة', { size: 130, weight: 650, col: P.white, order: 719, visible: false }); const aDeny = AT('رفض', { size: 80, weight: 600, col: QUIET, order: 719, anchor: [0.5, 0.5], visible: false }); const OKs = W - OK[0];
  say(cfg.ask, T.card + 0.2, T.ship + 0.5, { col: P.ink, size: fit(cfg.ask, 180, 1090), x: W - 590, y: 540, order: 719 }); stage.cue(T.card + 0.2, 'stamp', 0.5, 0.5); stage.cue(T.card + 0.34, 'pop', 0.5, 0.4);
  say('ثم يسألك. مرة واحدة.', T.slam + 0.12, T.ship + 0.1, { col: P.white, size: 120, y: 190, x: W - 110, order: 725 }); stage.cue(T.slam + 0.12, 'stamp', 0.6, 0.3);
  const cur = cursor(stage, { size: 190, start: [-160, H + 80] }); cur.sheet.order = 990; cur.shadow.order = 989; cur.move(34.7, 35.6, [OKs - 260, OK[1] + 24], { bow: -0.1 }); cur.click(T.ship, 1, 0.4); cur.move(36.1, 36.5, [OKs - 500, H + 260]);
  const sky = F.box({ order: 730 }); const burst = F.box({ order: 731 }); stage.cue(T.card, 'land', 0.6, 0.5); stage.cue(34.75, 'tick', 0.3, 0.5); stage.cue(T.ship + 0.02, 'sub', 1, 0.5); stage.cue(T.ship + 0.02, 'press', 1, 0.4);
  const rball = F.box({ order: 746 });
  // the ending's full stop: where the pay button goes
  const E1 = AT('جملة واحدة', { size: 230, order: 810, visible: false }); const ex = (W - E1.cw - 64) / 2; const EY = 520; E1.pos = [W - ex, EY, 0]; const ER = 27; const ED = [W - (ex + E1.cw + 34), EY - E1.ch / 2 + E1.base - ER];
  let relFx = ''; const BY = 600; const SKY0 = T.ship + 0.1; const FLIP = T.ship + 0.12;
  acts.push((t) => { const on = within(t, T.slam, T.ship + 1); REL.s.visible = on && t >= T.slam + 0.03 && t < T.ship + 0.34; const apOn = within(t, T.card, T.ship + 0.5); adot.visible = apn.visible = abtn.visible = aLab.visible = aDeny.visible = RELP.s.visible = false; sky.visible = burst.visible = false; cur.update(t, { opacity: within(t, 34.65, 36.5) ? 1 : 0 }); cur.shadow.visible = false; if (!on) { return; }
    const pr = cur.press(t); if (apOn) { const dq = REL.a.pose(T.card - 0.01).d?.[0] ?? { x: 60.3, y: 90.5, r: 11.5 }; const dp = REL.pt(100 - dq.x, dq.y); const d0 = { x: W - dp[0], y: dp[1], r: dq.r * REL.unit() }; const u = prog(t, T.card, 0.32, E.out4); const o = 1 + 0.03 * max(0, ring(t - T.card - 0.18, 3, 7)) + 0.012 * max(0, ring(t - 34.75, 3, 7)); const sy = 1 - 0.035 * pr + 0.02 * max(0, ring(t - T.ship - 0.06, 3.4, 8));
      const L = lerp(d0.x - d0.r, APX[0], u); const R = lerp(d0.x + d0.r, APX[1], u); const Tp = lerp(d0.y - d0.r, APY[0], u); const B = lerp(d0.y + d0.r, APY[1], u); const ph = (B - Tp) * sy * o;
      apn.put(fl({ x: (L + R) / 2, y: B - ph / 2, w: (R - L) * o, h: ph, r: lerp(d0.r, 84, u), fill: P.white }));
      const rr = BR * prog(t, T.card, 0.14, E.out3); const ub = t < T.card + 0.08 ? 0 : spring(t - T.card - 0.08, 2.8, 0.62); const bw = lerp(2 * rr, ABW, ub); const dn = 2 * BR * 0.1 * pr; const bsy = (1 - 0.28 * pr) * (1 + 0.05 * max(0, ring(t - 34.75, 3, 7)));
      abtn.put(fl({ x: DOT[0] - rr + bw / 2, y: DOT[1] + dn, w: bw, h: 2 * rr, r: 2 * rr, fill: P.ink, scale: [1 + 0.02 * pr, bsy] }));
      const ls = pop(t, T.card + 0.34, 3.6, 0.5); aLab.visible = t >= T.card + 0.34; aLab.pos = [W - (DOT[0] + BR + 40), DOT[1] + dn - 6, 0]; aLab.scale = [ls, ls * bsy];
      aDeny.visible = t >= T.card + 0.5; aDeny.pos = [W - (DOT[0] - BR + ABW + APX[1] - 20) / 2, DOT[1] - 4, 0]; aDeny.scale = pop(t, T.card + 0.5, 3.6, 0.55);
      if (t < T.ship + 0.12) { const m = prog(t, T.card, 0.14, E.out3); const dr = lerp(d0.r, DR, m) * (1 + 0.12 * max(0, ring(t - 34.75, 3, 7))); const dz = REL.a.pose(T.ship + 0.125).d?.[0] ?? dq; const pzs = REL.pt(100 - dz.x, dz.y); const pz = [W - pzs[0], pzs[1]]; const mz = prog(t, T.ship + 0.03, 0.09, E.io2); adot.put(fl({ x: lerp(lerp(d0.x, DOT[0], m), pz[0], mz), y: lerp(lerp(d0.y, DOT[1], m) + dn, pz[1], mz), w: 2 * dr * (1 + 0.1 * pr), h: 2 * dr * (1 - 0.2 * pr), r: 2 * dr, fill: t >= SKY0 ? P.orange : P.white })); } }
    // the Approve button grows into the sky
    const su = prog(t, SKY0, 0.4, E.io2); const eL = lerp(OK[0] - APP.loc.ok.w / 2, -200, su); const eR = lerp(OK[0] + APP.loc.ok.w / 2, W + 200, su); const eT = lerp(OK[1] - APP.loc.ok.h / 2, -300, su); const eB = lerp(OK[1] + APP.loc.ok.h / 2, H + 200, su); const sw = eR - eL; const sx = W - (eL + eR) / 2; const sy = (eT + eB) / 2; const sh = eB - eT;
    if (t >= SKY0) { sky.put({ x: sx, y: sy, w: sw, h: sh, r: lerp(BR, 0, su), fill: P.ink }); }
    // Release: the question, then the boat
    if (REL.s.visible) { const px = RQ[0]; if (relFx !== '-1') { relFx = '-1'; REL.a.el.style.transform = RELP.a.el.style.transform = 'scaleX(-1)'; } const py = RQ[1];
      const skyOver = t >= SKY0 && Math.abs(px - sx) < sw / 2 - 100 && Math.abs(py - sy) < sh / 2 - 60; const grow = within(t, SKY0, SKY0 + 0.45); REL.tint(skyOver && !grow ? P.paper : P.ink, skyOver && !grow ? P.orange : P.white); REL.draw(t);
      REL.s.pos = [px, py, 0];  REL.s.scale = (1 - prog(t, T.ship + 0.1, 0.22, E.in3)) * pop(t, T.slam + 0.03, 3.4, 0.5) * (1 + 0.06 * ring(t - T.ship, 3, 7)) * (1 + 0.05 * max(0, ring(t - 34.75, 3, 7))); }
      if (within(t, SKY0, T.ship + 0.34)) { RELP.draw(t); RELP.s.visible = true; RELP.s.pos = REL.s.pos; RELP.s.rot = REL.s.rot; RELP.s.scale = REL.s.scale; clipRect(RELP.s, RSZ, sx - sw / 2, sy - sh / 2, sx + sw / 2, sy + sh / 2); } });
  worlds.push([T.ship + 0.5, P.ink]);
  // ================================================================ 7b. the field's own payoff, 36.0 to 41.6
  if (cfg.done) { say(cfg.done, T.sail, T.phone - 0.02, { col: P.paper, size: 120, y: 160, x: W - 110, order: 745 }); }
  /** the round or long button that becomes the full stop of "one sentence": from {x, y, w, h}, call every frame from GROW on */
  const stopB = F.box({ order: 800 }); acts.push((t) => { stopB.visible = false; if (!within(t, GROW, GROW + 0.62) || !c.last) { return; } const g = prog(t, GROW, 0.62, E.io3); const p = hop(GROW + 0.62 * g, GROW, GROW + 0.62, [c.last.x, c.last.y], ED, 120); stopB.put({ x: p[0], y: p[1], w: lerp(c.last.w, 2 * ER, g), h: lerp(c.last.h, 2 * ER, g), r: 200, fill: P.orange }); });
  /** a paper panel that grows into the paper world: from {x, y, w, h, r} */
  const endP = F.box({ order: 760 }); acts.push((t) => { endP.visible = false; if (!within(t, GROW, GROW + 0.64) || !c.panel) { return; } const g = prog(t, GROW, 0.6, E.io3); endP.put({ x: lerp(c.panel.x, W / 2, g), y: lerp(c.panel.y, H / 2, g), w: lerp(c.panel.w, W + 8, g), h: lerp(c.panel.h, H + 8, g), r: lerp(c.panel.r, 0, g), fill: P.paper }); });
  cfg.finale(c);
  worlds.push([GROW + 0.62, P.paper]);

  // ================================================================ 8. paper: "One sentence." The full stop gathers itself and takes the whole screen; white on orange; the logo
  const ty3 = typist(E1.plain, { t0: T.one, t1: T.one + 0.55, seed: 5, stage, x: 0.5 }); const edot = F.box({ order: 900 });
  const W1 = say('وهذا كل', T.grow + 0.16, T.crowd - 0.06, { col: P.white, x: W / 2, y: 390, size: 220, anchor: [0.5, 0.5], order: 910 }); const W2 = say('ما عليك.', T.grow + 0.26, T.crowd - 0.03, { col: P.white, x: W / 2, y: 690, size: 220, anchor: [0.5, 0.5], order: 910 });
  stage.cue(T.grow - 0.42, 'tick', 0.5, 0.7); stage.cue(T.grow, 'swell', 1, 0.5, { dur: 1.3 }); stage.cue(T.grow + 0.02, 'sub', 1, 0.5); stage.cue(T.grow, 'impact', 0.9, 0.5); stage.cue(T.grow + 0.26, 'stamp', 0.8, 0.5); stage.cue(T.logo, 'land', 0.8, 0.5);
  const END = F.av('handoff', { size: 230, order: 950, ink: P.ink, dab: P.white, x: 0.4 }); const nm = say('Handoff AI', T.logo + 0.1, T.end + 1, { col: P.white, size: 156, order: 950, latin: true, anchor: [0, 0.5] }); const gw = 230 + 30 + nm.cw; nm.pos = [(W - gw) / 2 + 260, 480, 0]; END.s.visible = false;
  say('اكتب جملة واحدة، وفريق الذكاء الاصطناعي يُكمل الباقي.', T.logo + 0.5, T.end + 1, { col: P.white, size: 54, weight: 500, x: W / 2, y: 690, anchor: [0.5, 0.5], order: 950 });
  // ================================================================ 9. these five are only the start: the dot splits, every piece becomes a new agent, the poster fills; then all the dots flow back into the one behind the logo
  const CC = [W / 2, 640]; const KC = 240 / 230; const ELP = [(W - gw) / 2 + 115, 480]; END.s.pos = [CC[0], CC[1], 0]; END.s.scale = KC; const HD2 = END.dab(0) ?? { x: CC[0], y: CC[1], r: 20 }; END.s.scale = 1;
  const cells = []; for (let r = 0; r < 3; r++) { const n = r === 1 ? 5 : 6; for (let c = 0; c < n; c++) { if (!(r === 1 && c === 2)) { cells.push([W - ((r === 1 ? 380 : 235) + 290 * c), 420 + 220 * r]); } } }
  cells.sort((a, b) => (Math.hypot(a[0] - CC[0], (a[1] - CC[1]) * 1.3) - Math.hypot(b[0] - CC[0], (b[1] - CC[1]) * 1.3)) || (b[0] - a[0]) || (a[1] - b[1]));
  const NM = ['megaphone', 'investigator', 'pen', 'heart', 'fixer', 'calendar', 'coins', 'qa', 'envelope', 'chart', 'release', 'book', 'headset', 'scissors', 'suitcase', 'camera']; const TG = T.crowd + 2.5; const TB = T.crowd + 4.08;
  const CR = cells.map((p, i) => { const land = T.crowd + 0.75 + 1.65 * (i / 15) ** 0.8; const ret = TB + 0.012 * i; const a = F.av(CROWD[NM[i]] ?? NM[i], { size: 240, order: 930, ink: P.ink, dab: P.white, x: p[0] / W, dabOn: (t) => t >= land && t < ret }); a.s.pos = [p[0], p[1], 0]; a.s.scale = 1; a.D = a.dab(land) ?? { x: p[0], y: p[1], r: 16 }; a.s.visible = false;
    a.go('working', TG + 0.03 * i); a.go('idle', TG + 1.0); a.go('working', T.crowd + 3.6); const b = F.box({ order: 960 }); if (i % 2 === 0) { stage.cue(land, 'dab_land', 0.45, p[0] / W); } return { a, b, p, land, ret }; });
  const seed = F.box({ order: 961 }); stage.cue(T.crowd, 'pop', 0.8, 0.5); stage.cue(T.crowd + 0.3, 'stamp', 0.6, 0.5); stage.cue(T.crowd + 0.42, 'dab_throw', 0.6, 0.5); stage.cue(T.crowd + 2.4, 'impact', 0.7, 0.5); stage.cue(T.crowd + 3.6, 'stamp', 0.8, 0.5); stage.cue(TB, 'whoosh', 0.9, 0.5, { dur: 0.45 }); stage.cue(TB + 0.4, 'dab_catch', 0.9, 0.5);
  const CT = { col: P.white, x: W / 2, y: 165, size: 130, anchor: [0.5, 0.5], order: 940 }; say('تحتاج وكيلاً آخر؟', T.crowd + 0.12, T.crowd + 2.34, CT); say('ابنِه.', T.crowd + 2.4, T.crowd + 3.54, CT); say('لأي مهمة.', T.crowd + 3.6, TB + 0.1, CT);
  const crowdAct = (t) => { seed.visible = false; for (const c of CR) { c.a.s.visible = c.b.visible = false; } END.s.visible = t >= T.crowd + 0.3; if (t < T.crowd) { return; }
    if (t < T.crowd + 0.3) { const r = HD2.r * pop(t, T.crowd, 3.4, 0.45); seed.put({ x: HD2.x, y: HD2.y, w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); }
    let pulse = 0; for (const c of CR) { pulse += 0.05 * max(0, ring(t - c.land + 0.34, 4, 12)) + 0.035 * max(0, ring(t - c.ret - 0.3, 4, 12)); }
    if (END.s.visible) { const m = prog(t, T.logo - 0.3, 0.3, E.io3); END.draw(t); END.s.pos = [lerp(CC[0], ELP[0], m), lerp(CC[1], ELP[1], m), 0]; END.s.scale = lerp(KC, 1, m) * (0.6 + 0.4 * pop(t, T.crowd + 0.3, 3.2, 0.5)) * (1 + pulse) * (1 + 0.07 * ring(t - T.logo, 3, 7)); }
    if (t >= T.logo) { return; }
    CR.forEach((c, i) => { const a = c.a; const on = t >= c.land - 0.05 && t < c.ret + 0.26; if (on) { a.s.visible = true; a.draw(t); a.s.pos = [c.p[0], c.p[1] - 16 * max(0, ring(t - TG - 0.03 * i, 2.2, 6)) - 22 * max(0, ring(t - T.crowd - 3.6, 2.4, 6)), 0]; a.s.scale = (0.4 + 0.6 * pop(t, c.land - 0.05, 3.6, 0.48)) * (1 - prog(t, c.ret + 0.04, 0.22, E.in3)); }
      if (within(t, c.land - 0.34, c.land)) { const q = hop(t, c.land - 0.34, c.land, [HD2.x, HD2.y], [a.D.x, a.D.y], 110 + 14 * (i % 4)); const r = lerp(HD2.r * 0.7, a.D.r, prog(t, c.land - 0.34, 0.34)); c.b.put({ x: q[0], y: q[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); }
      if (within(t, c.ret, c.ret + 0.3)) { const u = E.in2(prog(t, c.ret, 0.3)); const r = lerp(a.D.r, HD2.r * 0.7, u); c.b.put({ x: lerp(a.D.x, HD2.x, u), y: lerp(a.D.y, HD2.y, u) - 60 * 4 * u * (1 - u), w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); } }); };
  acts.push((t) => { E1.visible = within(t, T.one, T.grow + 0.5); E1.type(ty3.count(t)); const sh = t >= T.grow ? 26 * (1 - prog(t, T.grow, 0.3, E.out3)) * sin((t - T.grow) * 70) : -10 * prog(t, T.grow - 0.2, 0.2, E.in2); E1.pos = [W - ex + sh + 60 * prog(t, T.grow, 0.3, E.out4), EY, 0];
    // gather (swell a little), squash small, then go
    const a1 = prog(t, T.grow - 0.48, 0.26, E.out3); const a2 = prog(t, T.grow - 0.2, 0.2, E.in3); const g = prog(t, T.grow, 0.5, E.out4); const k = (1 + 0.25 * max(0, ring(t - T.one - 0.6, 3, 7))) * (1 + 0.7 * a1) * (1 - 0.62 * a2);
    const r = lerp(ER * k, F.cover(ED[0], ED[1]) * 1.03, g); const sqz = a2 * (1 - g); edot.put({ x: ED[0] - 14 * sqz, y: ED[1] + r * 0.2 * sqz, w: 2 * r * (1 + 0.35 * sqz), h: 2 * r * (1 - 0.3 * sqz), r: 4 * r, fill: P.orange, visible: t >= GROW + 0.62 && t < T.grow + 0.52 });
    crowdAct(t); });
  worlds.push([T.grow + 0.5, P.orange]);

  // the frame. A film's scenes add their worlds in any order
  worlds.sort((a, b) => a[0] - b[0]);
  return (t) => { let col = P.paper; for (const [tw, wc] of worlds) { if (t >= tw) { col = wc; } } bg.fill(col); for (const a of acts) { a(t); } };
} });
