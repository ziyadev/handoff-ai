// Film 2 "One sentence", second version: flat, graphic, one chain where each thing becomes the next. 100 BPM, beat 0.6 s.
import { clamp, lerp, mix, E, prog, spring, ring, key, typist, cursor, h } from '../studio/studio.js';
import { mount, tick } from '../studio/kit.js';
import { flat, P } from '../studio/flat.js';
import { app, composer, message, approval, diff } from '../studio/ui.js';

const W = 1920; const H = 1080; const { PI, sin, max, min } = Math;
const T = { wipe: 1.2, type0: 1.75, type1: 3.4, dot: 3.6, hop: 3.9, send: 4.8, ball: 5.5, catch: 6.0, split: 7.2, roll: 9.6, inv: 15.6, pupil: 17.4, zoom: 18.6, code: 19.2, hit: 20.4, fixer: 22.8, turn: 24.0, fixed: 25.2, qa: 26.4, squash: 27.6, press0: 28.2, holds: 31.2, slam: 33.6, card: 34.0, ship: 36.0, sail: 36.6, phone: 38.4, dabHop: 39.9, pay: 40.8, one: 41.58, grow: 43.2, logo: 45.6, end: 48 };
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

  // ================================================================ 1. paper: two giant lines; the caret wipes them away and leaves the real composer
  const HA = F.text('You write', { size: 250, pos: [110, 400, 0], order: 20 }); const HB = F.text('one sentence.', { size: 250, pos: [110, 670, 0], order: 20 }); const ty1 = typist(HB.str, { t0: 0.22, t1: 0.92, seed: 3, stage, x: 0.4 });
  const caret = F.box({ order: 40 }); stage.cue(0.04, 'stamp', 0.7, 0.1); stage.cue(T.wipe + 0.1, 'whoosh', 0.7, 0.5, { dur: 0.4 });
  const cNode = composer({ text: '' }); cNode.field.innerHTML = `${SENT}<span id="p">.</span><span id="b" style="display:inline-block;width:0;height:0"></span>`;
  const btns = [...cNode.querySelectorAll('button')]; const CZ = 4.5;
  const CMP = piece(cNode, { w: 410, zoom: CZ, order: 15, pos: [W / 2, 560, 0] }, { p: cNode.querySelector('#p'), b: cNode.querySelector('#b'), send: cNode.send, l1: btns[1], l2: btns[2], l3: btns[3] }); cNode.typed('');
  const ty2 = typist(SENT, { t0: T.type0, t1: T.type1, seed: 11, stage, x: 0.45 }); stage.cue(T.dot, 'key', 0.8, 0.6, { char: '.' }); stage.cue(T.dot + 0.02, 'pop', 0.6, 0.6);
  let cmpKey = '';
  acts.push((t) => { const xe = 110 + HB.cw + 14;
    const wipeX = lerp(xe, -80, prog(t, T.wipe, 0.4, E.io3)); HA.visible = HB.visible = t < T.wipe + 0.42; let n = ty1.count(t); const cut1 = (S) => { let k = 0; while (k < S.str.length && 110 + S.xAt(k + 1) < wipeX - 8) { k++; } return k; }; HA.type(t >= T.wipe ? cut1(HA) : 99); if (t >= T.wipe) { n = cut1(HB); } HB.type(n);
    const grow = prog(t, T.wipe - 0.16, 0.16, E.in3); const hh = lerp(250, H + 80, grow);
    caret.put({ x: t < T.wipe ? 110 + HB.xAt(n) + 26 : wipeX, y: lerp(660, 540, grow), w: lerp(22, 36, grow), h: hh, fill: P.ink, visible: t < T.wipe + 0.42 });
    CMP.visible = within(t, T.wipe, T.send + 0.5); if (CMP.visible) { let bump = 0; for (const tb of [T.hop + 0.3, T.hop + 0.6]) { bump += max(0, ring(t - tb, 3.4, 9)); } CMP.pos = [W / 2, 560 + 8 * bump, 0]; const cut = clamp((wipeX + 18 - (CMP.pos[0] - CMP.w / 2)) / CMP.w); CMP.el.style.clipPath = cut > 0 ? `inset(0 0 0 ${(cut * 100).toFixed(2)}%)` : 'none';
      const k = ty2.count(t); const full = t >= T.dot; const car = t > T.wipe + 0.35 && t < T.dot && (k > 0 && t < T.type1 + 0.05 ? true : ((t / 0.6) % 1) < 0.55); const kk = `${k}|${full}|${car}`;
      if (kk !== cmpKey) { cmpKey = kk; cNode.typed(SENT.slice(0, k) + (full ? '.' : '')); if (t > T.wipe + 0.35 && t < T.dot) { cNode.field.insertAdjacentHTML(k === 0 ? 'afterbegin' : 'beforeend', `<span style="display:inline-block;width:1.5px;height:1.15em;vertical-align:-0.2em;margin:0 1px 0 ${k === 0 ? -2.5 : 1}px;background:${car ? 'var(--foreground)' : 'transparent'}"></span>`); } } } });

  // ================================================================ 2. the full stop is the task: it hops along the composer and presses send
  const ZK = CZ / 3.8; const R0 = 18 * ZK; const P0 = [CMP.pos[0] + CMP.loc.p.x + 12 * ZK, CMP.pos[1] + CMP.loc.b.y + CMP.loc.b.h / 2 - 18 * ZK]; const SEND = CMP.at(CMP.loc.send); const RS = CMP.loc.send.w / 2;
  const lands = [CMP.loc.l1, CMP.loc.l2, CMP.loc.l3].map((l) => [CMP.pos[0] + l.x, CMP.pos[1] + l.y - l.h / 2 - R0 + 4]); const stops = [[T.hop, P0], [T.hop + 0.3, lands[1]], [T.hop + 0.6, lands[2]], [T.send, SEND]]; const hts = [150, 110, 300]; const NS = stops.length - 1;
  for (let i = 1; i < NS; i++) { stage.cue(stops[i][0], 'tick', 0.6, stops[i][1][0] / W); } stage.cue(T.send, 'swell', 0.9, 0.8, { dur: 1.3 }); stage.cue(T.send, 'click', 1, 0.85); stage.cue(T.send + 0.02, 'sub', 1, 0.5);
  const dot = F.box({ order: 100 });
  acts.push((t) => { if (!within(t, T.dot, T.ball)) { dot.visible = false; return; }
    let p = P0; let r = R0 * pop(t, T.dot, 4, 0.4); let sq = 0;
    for (let i = 0; i < NS; i++) { if (t >= stops[i][0]) { p = hop(t, stops[i][0], stops[i + 1][0], stops[i][1], stops[i + 1][1], hts[i]); sq = max(0, ring(t - stops[i][0], 3.2, 9)) * (i > 0 ? 1 : 0); if (i === NS - 1) { r = lerp(R0, RS * 0.82, prog(t, stops[i][0], 0.3, E.in2)); } } }
    if (t >= T.send) { const u = prog(t, T.send, 0.5, E.out4); r = lerp(RS * 0.82, F.cover(SEND[0], SEND[1]), u); p = SEND; sq = 0; }
    dot.put({ x: p[0], y: p[1] + r * sq * 0.3, w: 2 * r * (1 + sq * 0.25), h: 2 * r * (1 - sq * 0.3), r: 2 * r, fill: P.orange }); });
  worlds.push([T.send + 0.5, P.orange]);

  // ================================================================ 3. orange: the message becomes the ball Handoff catches, and splits
  const MSG = piece(message({ agent: null, name: 'Dana Lee', role: '', time: '9:41 AM', text: `${SENT}.` }), { w: 380, zoom: 3.8, pad: 16, radius: 12, order: 210, pos: [W / 2, 540, 0] });
  const HO = F.av('handoff', { size: 600, order: 220, ink: P.ink, dab: P.white, dabOn: (t) => t >= T.catch }); const HC = [W / 2, 450]; HO.s.pos = [HC[0], HC[1], 0]; HO.s.scale = 1; const HD = HO.dab(T.catch);
  HO.go('working', T.catch + 0.25); HO.go('idle', T.split - 0.15);
  const ball = F.box({ order: 230 }); stage.cue(T.send + 0.16, 'land', 0.6, 0.5); stage.cue(T.ball + 0.1, 'pop', 0.7, 0.5); stage.cue(T.catch, 'dab_catch', 0.9, 0.5);
  say('Handoff catches it.', T.catch, T.split - 0.08, { col: P.white, x: W / 2, y: 920, size: 150, anchor: [0.5, 0.5], order: 240 }); say('It splits the work.', T.split, T.roll - 0.05, { col: P.white, x: W / 2, y: 920, size: 150, anchor: [0.5, 0.5], order: 240 });
  const names = ['investigator', 'fixer', 'qa', 'release']; const X = [640, 1000, 1360, 1720]; const ROW = 440; const SZ = 300; const HX = 240;
  const AG = names.map((n, i) => { const land = T.split + 0.45 + i * 0.3; const a = F.av(n, { size: 300, order: 221 + i, ink: P.ink, dab: P.white, x: X[i] / W, dabOn: (t) => t >= land }); a.k = 1; a.land = land; a.s.pos = [X[i], ROW, 0]; a.s.scale = 1; a.D = a.dab(land);
    a.go('working', T.split + 1.8); stage.cue(land - 0.36, 'dab_throw', 0.6, 0.2); stage.cue(land, 'dab_land', 0.7, X[i] / W); return a; });
  const balls = names.map(() => F.box({ order: 231 }));
  for (const [nm, x, tn] of [['Handoff', HX, T.split + 0.4], ['Investigator', X[0], AG[0].land], ['Fixer', X[1], AG[1].land], ['QA', X[2], AG[2].land], ['Release', X[3], AG[3].land]]) { say(nm, tn + 0.08, T.roll - 0.02, { col: P.ink, x, y: 668, size: 50, anchor: [0.5, 0.5], order: 240 }); }
  acts.push((t) => { MSG.visible = within(t, T.send + 0.2, T.ball + 0.32); if (MSG.visible) { MSG.scale = lerp(0.8, 1, pop(t, T.send + 0.2, 3, 0.55)) * (1 - prog(t, T.ball, 0.3, E.in3)); MSG.pos = [W / 2, lerp(540, 380, prog(t, T.ball, 0.3, E.in2)), 0]; }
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

  // ================================================================ 5. ink: the lens enlarges the real code; Fixer's wrench turns the wrong line itself
  const L = (x) => [[41, '.cookie-bar {'], [42, '  position: fixed;'], x, [44, '  z-index: 50;'], [45, '}']];
  const mk = () => { const d = diff({ file: 'checkout.css', lines: L([43, '  bottom: 0;']) }); const rows = [...d.querySelectorAll('[data-k]')]; for (const r of rows) { r.style.paddingLeft = '8px'; } return [d, rows]; };
  const [dA, rowsA] = mk(); const [dM, rowsM] = mk(); const CP = [720, 390, 0]; const MZ = 1.75; const DZ = 4.2;
  const DA = piece(dA, { w: 300, zoom: DZ, order: 320, pos: CP }, { rows: rowsA, txt: rowsA[2].children[2] }); const DM = piece(dM, { w: 300, zoom: DZ * MZ, order: 325, pos: CP });
  const INV2 = F.av('investigator', { size: 640, order: 330, ink: P.paper, dab: P.orange, first: 'working', x: 0.4, dabOn: () => false }); INV2.s.visible = false;
  const rowY = DA.loc.rows.map((r) => CP[1] + r.y); const TX = CP[0] + DA.loc.txt.x - DA.loc.txt.w / 2 + 150;
  for (const [tt, s] of [[19.5, 0.4], [19.8, 0.4], [20.1, 0.4]]) { stage.cue(tt, 'tick', s, 0.3); } stage.cue(T.hit, 'stamp', 0.9, 0.3);
  say('One wrong line.', T.hit + 0.08, T.fixer - 0.1, { col: P.paper, size: 190, y: 945, order: 350 });
  const setHit = (rows, hit) => { rows[2].style.background = hit ? 'color-mix(in srgb,var(--red) 11%,transparent)' : ''; rows[2].children[1].textContent = hit ? '-' : ''; rows[2].children[1].className = `w-4 shrink-0 ${hit ? 'text-red' : ''}`; }; let hitOn = null;
  const GC = [680, 490]; const GS = 170; const GL1 = F.text('bottom: 0;', { size: GS, mono: true, col: P.paper, order: 430, anchor: [0.5, 0.5], visible: false }); const GL2 = F.text('top: 0;', { size: GS, mono: true, col: P.paper, order: 430, anchor: [0.5, 0.5], visible: false });
  const FP = [1540, 500]; const FSZ = 760; const FIX = F.av('fixer', { size: FSZ, order: 422, ink: P.paper, dab: P.orange, x: 0.8 }); const FIXI = F.av('fixer', { size: FSZ, order: 432, ink: P.ink, dab: P.orange, x: 0.8 }); for (const f of [FIX, FIXI]) { f.go('working', T.fixer + 0.2); f.go('done', T.fixed); f.s.visible = false; }
  say('Fixer rewrites it.', T.fixer + 0.32, T.turn - 0.06, { col: P.paper, size: 150, y: 930, order: 350 }); say('Fixed.', T.fixed, T.qa - 0.12, { col: P.ink, size: 250, y: 890, order: 440 });
  const CL = [T.turn, T.turn + 0.3, T.turn + 0.6]; for (const c of CL) { stage.cue(c, 'wrench', 0.9, 0.8, { dur: 0.2 }); stage.cue(c + 0.12, 'tick', 0.7, 0.4); } stage.cue(T.fixed, 'stamp', 0.9, 0.4); stage.cue(T.fixed - 0.3, 'whoosh', 0.6, 0.5, { dur: 0.3 });
  const band = F.box({ order: 425 }); const BT = CL[2] + 0.16; const BH = 300;
  acts.push((t) => { const on = within(t, T.code, T.qa + 0.2); DA.visible = DM.visible = INV2.s.visible = GL1.visible = GL2.visible = FIX.s.visible = FIXI.s.visible = band.visible = false; if (!on) { return; }
    const hit = t >= T.hit; if (hit !== hitOn) { hitOn = hit; setHit(rowsA, hit); setHit(rowsM, hit); }
    if (t < T.fixer + 0.3) { DA.visible = true; DA.scale = 0.9 + 0.1 * pop(t, T.code, 4, 0.7); DA.pos = [CP[0], CP[1] + 1200 * prog(t, T.fixer - 0.24, 0.26, E.in3), 0]; }
    // the lens reads the lines one by one and shows them larger
    if (within(t, T.code + 0.25, T.fixer + 0.1)) { const S2 = pop(t, T.code + 0.25, 3, 0.55) * (1 + 0.06 * ring(t - T.hit, 3, 7)); const off = 1500 * prog(t, T.fixer - 0.3, 0.26, E.in3);
      const ty = key(t, [[19.5, rowY[0]], [19.7, rowY[0]], [19.8, rowY[1], E.out3], [20.0, rowY[1]], [20.1, rowY[2], E.out3]]); const tx = TX + key(t, [[21.0, 0], [21.5, 150, E.io3], [22.0, -40, E.io3]]) + off; const lu = lensU(INV2, t); const U2 = (640 / 116) * S2;
      INV2.s.visible = true; INV2.draw(t); INV2.s.scale = S2; INV2.s.pos = [tx - (lu[0] - 50) * U2, ty + off * 0.4 - (lu[1] - 50) * U2, 0];
      const c = [tx, ty + off * 0.4]; const R = 0.84 * LR * U2; DM.visible = off === 0 && S2 > 0.6; DM.pos = [c[0] - MZ * (c[0] - CP[0]), c[1] - MZ * (c[1] - CP[1]), 0]; DM.el.style.clipPath = `circle(${R.toFixed(1)}px at ${(c[0] - DM.pos[0] + DM.w / 2).toFixed(1)}px ${(c[1] - DM.pos[1] + DM.h / 2).toFixed(1)}px)`; }
    // the line leaves the card, giant; the wrench turns it in three clicks
    let ang = 0; for (const c of CL) { ang += 60 * prog(t, c, 0.15, E.out3) + 5 * max(0, ring(t - c - 0.15, 4, 10)); } const banded = t >= BT; const done = t >= T.fixed; const dropQ = 1300 * prog(t, T.qa - 0.14, 0.3, E.in3);
    if (t >= T.fixer - 0.05) { const g = prog(t, T.fixer - 0.05, 0.42, E.out4); const first = t < CL[2]; const G = first ? GL1 : GL2; G.visible = true; G.pos = [lerp(TX - 60, GC[0], g), lerp(rowY[2], GC[1], g) + dropQ, 0]; G.scale = lerp(0.24, 1, g); G.rot = [0, 0, first ? ang : ang - 180]; G.col(banded ? P.ink : P.paper); }
    if (banded && !done) { const hb = lerp(BH * (0.6 + 0.4 * pop(t, BT, 4, 0.5)), H + 8, prog(t, T.fixed - 0.3, 0.3, E.io4)); band.put({ x: W / 2, y: GC[1], w: W + 8, h: hb, fill: P.paper });
      const top = GC[1] - hb / 2 - (FP[1] - FSZ / 2); const bot = (FP[1] + FSZ / 2) - (GC[1] + hb / 2); FIXI.s.visible = true; FIXI.s.el.style.clipPath = `inset(${max(0, top).toFixed(1)}px 0 ${max(0, bot).toFixed(1)}px 0)`; } else if (done) { FIXI.s.visible = true; FIXI.s.el.style.clipPath = 'none'; }
    if (t >= T.fixer + 0.1) { let kick = 0; for (const c of CL) { if (t >= c) { kick += max(0, 1 - (t - c) / 0.22) ** 2; } } const sc = banded ? 1 : pop(t, T.fixer + 0.1, 3, 0.55); const rot = banded ? 0 : -16 * kick;
      for (const f of [FIX, FIXI]) { f.draw(t); f.s.pos = [FP[0], FP[1] + dropQ, 0]; f.s.scale = done ? 1 + 0.06 * ring(t - T.fixed, 3, 7) : sc; f.s.rot = [0, 0, rot]; } FIX.s.visible = !done; } });
  worlds.push([T.fixed, P.paper]);

  // ================================================================ 6. paper: QA squashes the headline, then presses Pay on five real screens; its last press flattens the picture
  const QA = F.av('qa', { size: 640, order: 520, ink: P.ink, dab: P.orange, x: 0.22 }); QA.go('working', T.qa + 0.4); QA.go('done', T.holds); const QP = [400, 420]; QA.s.visible = false;
  const SIZES = [[430, 760, 58], [560, 760, 58], [920, 520, 46], [760, 740, 40], [1040, 680, 30]]; const FC = [1340, 440]; const NP = SIZES.length; const tp = (i) => T.press0 + i * 0.6;
  const frame = F.box({ order: 510 }); const rip = F.box({ order: 513 }); const fin = frame.el.firstElementChild ?? frame.el; fin.style.position = 'relative';
  const ck = h('div'); ck.className = 'ck'; ck.innerHTML = `<style>.ck{position:absolute;inset:9px;background:#fff;overflow:hidden;display:flex;flex-direction:column;container-type:size;font-family:Geist,system-ui,sans-serif;color:#1C1B19;letter-spacing:-0.025em;line-height:1}
.ck-cookie{height:68px;background:#EFECE6;display:flex;align-items:center;justify-content:space-between;padding:0 26px;font-size:32px;font-weight:500;color:#5B5953;flex-shrink:0}.ck-ok{background:#1C1B19;color:#fff;border-radius:99px;padding:8px 20px;font-size:26px;font-weight:600}
.ck-hd{height:92px;display:flex;align-items:center;justify-content:space-between;padding:0 28px;border-bottom:2px solid #E9E7E2;font-size:40px;font-weight:650;flex-shrink:0}.ck-cart{width:50px;height:50px;border-radius:50%;border:3px solid #1C1B19;display:grid;place-items:center;font-size:26px;font-weight:650;box-sizing:border-box}
.ck-bd{flex:1;min-height:0;display:flex;flex-direction:column;padding:24px 28px;gap:22px}.ck-th{flex:1;min-height:0;min-width:0;background:#F1EFEA;border-radius:18px;display:grid;place-items:center}.ck-th svg{height:72%;max-width:80%}
.ck-in{display:flex;justify-content:space-between;align-items:baseline;font-size:44px;font-weight:600;flex-shrink:0}.ck-in span+span{font-weight:500}
.ck-ft{padding:0 28px 28px;flex-shrink:0}.ck-pay{height:100px;border-radius:99px;background:#1C1B19;color:#fff;display:grid;place-items:center;font-size:42px;font-weight:600}.ck-pay.paid{background:#E2401F}
@container (min-width:700px){.ck-bd{flex-direction:row;gap:36px}.ck-in{flex:1;flex-direction:column;justify-content:center;align-items:flex-start;gap:18px;font-size:60px}}</style>
<div class="ck-cookie"><span>Cookies</span><span class="ck-ok">OK</span></div><div class="ck-hd"><span>acme store</span><span class="ck-cart">1</span></div>
<div class="ck-bd"><div class="ck-th"><svg viewBox="0 0 100 120"><path d="M30 8H70L88 58H12Z" fill="#1C1B19"/><rect x="46" y="58" width="8" height="46" fill="#1C1B19"/><rect x="26" y="102" width="48" height="10" rx="5" fill="#1C1B19"/><circle cx="50" cy="66" r="9" fill="#E2401F"/></svg></div><div class="ck-in"><span>Desk lamp</span><span>$48</span></div></div>
<div class="ck-ft"><div class="ck-pay">Pay now</div></div>`; fin.append(ck); const payEl = ck.querySelector('.ck-pay'); let payKey = '';
  const ticks = SIZES.map((_, i) => { const s = stage.sheet(h('div', { html: tick(76, P.ink, 3.6) }), { w: 76, h: 76, space: 'screen', order: 515, pos: [150 + i * 96, 770, 0], visible: false }); stage.cue(tp(i), 'press', 0.7, 0.7); stage.cue(tp(i) + 0.15, 'tick', 0.7, 0.2 + i * 0.03); return s; });
  const sQ = say('QA tries to break it.', T.qa + 0.3, T.holds - 0.05, { size: 150, y: 950, order: 530 }); const sHold = say('It holds.', T.holds, T.slam, { size: 210, y: 945, order: 530 }); stage.cue(T.holds, 'stamp', 0.8, 0.3); stage.cue(T.squash, 'impact', 0.8, 0.3); stage.cue(T.qa + 0.3, 'stamp', 0.6, 0.3);
  const slab = F.box({ order: 600 }); stage.cue(T.slam, 'swell', 1, 0.5, { dur: 1.1 }); stage.cue(T.slam, 'impact', 1, 0.5);
  const yb = (t) => key(t, [[32.5, 0], [32.95, 90, E.out3], [33.1, 90], [T.slam, H + 4, E.in4]]); const sq = [];
  acts.push((t) => { const on = within(t, T.qa, T.slam); frame.visible = rip.visible = false; QA.s.visible = on && t >= T.qa + 0.1; for (const s of ticks) { s.visible = false; } if (!on) { slab.visible = false; return; }
    // the press on the headline
    const qy = key(t, [[T.squash - 0.3, QP[1]], [T.squash - 0.14, QP[1] - 110, E.out3], [T.squash, 690, E.in4], [T.squash + 0.2, 690], [T.squash + 0.42, QP[1], E.out3]]); const kq = t < T.squash ? 1 : (t < T.squash + 0.2 ? 0.3 : 0.3 + 0.7 * pop(t, T.squash + 0.2, 3.5, 0.4)); sQ.scale = [1 + (1 - kq) * 0.1, kq]; sQ.pos = [120, 950 + (sQ.ch * (1 - kq)) / 2, 0];
    if (t >= T.squash + 0.3) { let i = 0; while (i < NP - 1 && t >= tp(i) + 0.3) { i++; } const a = SIZES[max(0, i - 1)]; const b = SIZES[i]; const m = i === 0 ? 1 : E.back(prog(t, tp(i - 1) + 0.3, 0.22, E.out3), 1.3); const fw = lerp(a[0], b[0], m); const fh = lerp(a[1], b[1], m); const fr = lerp(a[2], b[2], m); const ks = pop(t, T.squash + 0.3, 3.4, 0.6);
      frame.put({ x: FC[0], y: FC[1], w: fw, h: fh, r: fr, fill: P.ink, scale: ks }); ck.style.borderRadius = `${(fr - 9).toFixed(1)}px`;
      let pk = 0; let last = -1; for (let j = 0; j < NP; j++) { const d = t - tp(j); if (d > -0.08 && d < 0.3) { pk = d < 0 ? 1 + d / 0.08 : 1 - E.out3(d / 0.3); } if (d >= 0) { last = j; } } const paid = last >= 0 && t - tp(last) < 0.3; const pkS = `${paid}|${pk.toFixed(3)}`;
      if (pkS !== payKey) { payKey = pkS; payEl.className = paid ? 'ck-pay paid' : 'ck-pay'; payEl.textContent = paid ? 'Paid' : 'Pay now'; payEl.style.transform = `scale(${(1 - 0.05 * pk).toFixed(4)},${(1 - 0.12 * pk).toFixed(4)})`; }
      const by = FC[1] + fh / 2 - 9 - 28 - 50; if (paid) { const u = (t - tp(last)) / 0.3; const rr = lerp(50, 190, E.out3(u)); rip.put({ x: FC[0], y: by, w: 2 * rr, h: 2 * rr, r: 2 * rr, fill: P.orange, stroke: lerp(18, 1, u), opacity: 1 - u * u }); }
      ticks.forEach((s, j) => { s.visible = t >= tp(j) + 0.15; s.scale = pop(t, tp(j) + 0.15, 4, 0.45) * (1 + 0.25 * max(0, ring(t - T.holds - j * 0.04, 3, 7))); }); }
    if (QA.s.visible) { QA.draw(t); let nod = 0; for (let j = 0; j < NP; j++) { nod += max(0, ring(t - tp(j), 3.2, 9)); } QA.s.pos = [QP[0], qy + 16 * nod, 0]; QA.s.scale = pop(t, T.qa + 0.1, 3, 0.5) * (1 + 0.05 * ring(t - T.holds, 3, 7)); }
    sHold.pos = [120, 945, 0]; sHold.scale = 1; ticks.forEach((s, j) => { s.pos = [150 + j * 96, 770, 0]; });
    const y = yb(t); slab.put({ x: W / 2, y: y / 2 - 2, w: W + 8, h: y + 4, fill: P.orange, visible: y > 0 }); if (y > 0) { const f = 1 - y / H; for (const s of sq) { if (s.visible) { const sc = Array.isArray(s.scale) ? s.scale : [s.scale, s.scale]; s.pos = [s.pos[0], y + s.pos[1] * f, 0]; s.scale = [sc[0] * (1 + 0.25 * (1 - f)), sc[1] * f]; } } } });
  sq.push(frame, QA.s, sHold, ...ticks);
  worlds.push([T.slam, P.orange]);

  const RSZ = 600;
  // ================================================================ 7. orange, quiet: one question. The button you press becomes the night the boat sails under
  const RQ = [1700, 215]; const QK = 0.6; const REL = F.av('release', { size: RSZ, order: 740, ink: P.ink, dab: P.white, first: 'question', x: 0.2, dabOn: (t) => t < T.dabHop }); REL.go('working', T.ship + 0.1); const SL = 770; const UR = RSZ / 116; REL.s.visible = false;
  const aNode = approval({ purpose: 'ship the fix', title: 'Ship the fix?', detail: 'One line changed. QA passed on every screen size.', by: 'Release' });
  const AP = [W / 2, 690]; const APP = piece(aNode, { w: 520, zoom: 3.3, order: 720, pos: [AP[0], AP[1], 0] }, { ok: aNode.approve }); const OK = APP.at(APP.loc.ok);
  say('Then it asks you. Once.', T.slam + 0.12, T.ship + 0.1, { col: P.white, size: 130, y: 215, x: 110, order: 725 }); say('Release ships it.', T.sail, T.pay + 0.25, { col: P.paper, size: 130, y: 190, x: 110, order: 745 }); stage.cue(T.slam + 0.12, 'stamp', 0.6, 0.3);
  const cur = cursor(stage, { size: 124, start: [W + 160, H + 80] }); cur.sheet.order = 990; cur.shadow.order = 989; cur.move(34.7, 35.6, [OK[0] + 20, OK[1] + 14], { bow: 0.1 }); cur.click(T.ship, 1, 0.6); cur.move(36.08, 36.5, [OK[0] + 500, H + 260]);
  const sky = F.box({ order: 730 }); const burst = F.box({ order: 731 }); const sea = F.box({ order: 742 }); stage.cue(T.card, 'land', 0.6, 0.5); stage.cue(34.75, 'tick', 0.3, 0.5); stage.cue(T.ship + 0.02, 'sub', 1, 0.5); stage.cue(T.ship + 0.02, 'press', 1, 0.4); stage.cue(T.sail, 'boat', 0.8, 0.3, { dur: 2.4 });
  const PHX = 1570; const phone = F.box({ order: 735 }); const pTitle = F.text('Checkout', { size: 46, col: P.ink, order: 736, anchor: [0.5, 0.5] }); const pItem = F.text('Desk lamp', { size: 40, weight: 500, col: P.ink, order: 736, anchor: [0, 0.5] }); const pPrice = F.text('$48', { size: 40, weight: 500, col: P.ink, order: 736, anchor: [1, 0.5] }); const pRule = F.box({ order: 736 }); const pBtn = F.box({ order: 737 }); const pLab = F.text('Pay now', { size: 46, col: P.paper, order: 738, anchor: [0.5, 0.5] }); const pPaid = F.text('Paid', { size: 46, col: P.white, order: 738, anchor: [0.5, 0.5] });
  const rball = F.box({ order: 746 }); const finger = F.box({ order: 747 }); stage.cue(T.phone, 'whoosh', 0.6, 0.85, { dur: 0.4 }); stage.cue(T.phone + 0.25, 'land', 0.6, 0.85); stage.cue(T.dabHop, 'dab_throw', 0.7, 0.6); stage.cue(T.dabHop + 0.35, 'dab_land', 0.8, 0.82); stage.cue(T.pay, 'press', 1, 0.82); stage.cue(T.pay + 0.1, 'tick', 0.8, 0.82);
  // the ending's full stop: where the pay button goes
  const E1 = F.text('One sentence', { size: 230, order: 810, visible: false }); const ex = (W - E1.cw - 64) / 2; const EY = 520; E1.pos = [ex, EY, 0]; const ER = 27; const ED = [ex + E1.cw + 34, EY - E1.ch / 2 + E1.base - ER];
  const BY = 600; const GROW = T.pay + 0.22; const SKY0 = T.ship + 0.06;
  acts.push((t) => { const on = within(t, T.slam, GROW + 0.7); REL.s.visible = on && t >= T.slam + 0.03; APP.visible = within(t, T.card, T.ship + 0.4); sky.visible = burst.visible = sea.visible = phone.visible = pItem.visible = pPrice.visible = pRule.visible = pTitle.visible = pBtn.visible = pLab.visible = pPaid.visible = rball.visible = finger.visible = false; cur.update(t, { opacity: within(t, 34.65, 36.5) ? 1 : 0 }); cur.shadow.visible = false; if (!on) { return; }
    const pr = cur.press(t); if (APP.visible) { APP.scale = (0.8 + 0.2 * pop(t, T.card, 3, 0.55)) * (1 - 0.03 * pr + 0.02 * max(0, ring(t - T.ship - 0.06, 3.4, 8))); aNode.press(pr);  }
    // the Approve button grows into the sky
    const su = prog(t, SKY0, 0.4, E.out4); const eL = lerp(OK[0] - APP.loc.ok.w / 2, -200, su); const eR = lerp(OK[0] + APP.loc.ok.w / 2, W + 200, su); const eT = lerp(OK[1] - APP.loc.ok.h / 2, -300, su); const eB = lerp(OK[1] + APP.loc.ok.h / 2, H + 200, su); const sw = eR - eL; const sx = (eL + eR) / 2; const sy = (eT + eB) / 2; const sh = eB - eT;
    if (t >= SKY0) { sky.put({ x: sx, y: sy, w: sw, h: sh, r: lerp(20, 0, su), fill: P.ink }); const st = lerp(H + 10, SL, prog(t, T.ship + 0.3, 0.3, E.out4)); sea.put({ x: W / 2, y: st + 200, w: W + 8, h: 400, fill: P.orange, visible: t > T.ship + 0.3 }); }
    if (within(t, T.ship + 0.03, T.ship + 0.25)) { const u = (t - T.ship - 0.03) / 0.22; const rr = lerp(70, 210, E.out3(u)); burst.put({ x: OK[0], y: OK[1], w: 2 * rr, h: 2 * rr, r: 2 * rr, fill: P.orange, stroke: lerp(34, 8, u), opacity: 1 - u * u * u }); }
    // Release: the question, then the boat
    if (REL.s.visible) { const d = prog(t, T.ship + 0.12, 0.46, E.io3); const s = prog(t, T.sail, 3.0, E.io2); const w = t > T.sail ? 1 : 0; const dock = max(0, ring(t - T.sail - 3.0, 1.6, 4)); const px = lerp(RQ[0], 330, d) + (960 - 330) * s - 18 * dock; const py = lerp(RQ[1], SL - (80 - 50) * UR + 16, d) + w * 7 * sin((2 * PI * t) / 1.2);
      const skyOver = t >= SKY0 && Math.abs(px - sx) < sw / 2 - 100 && Math.abs(py - sy) < sh / 2 - 60; REL.tint(skyOver ? P.paper : P.ink, skyOver ? P.orange : P.white); REL.draw(t);
      REL.s.pos = [px, py, 0]; REL.s.rot = [0, 0, w * 2.6 * sin((2 * PI * t) / 1.2 + 1) - 5 * dock]; REL.s.scale = lerp(QK, 1, d) * pop(t, T.slam + 0.03, 3.4, 0.5) * (1 + 0.06 * ring(t - T.ship, 3, 7)) * (1 + 0.05 * max(0, ring(t - 34.75, 3, 7))); }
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
  const W1 = say('That was', T.grow + 0.16, T.logo - 0.06, { col: P.white, x: W / 2, y: 420, size: 230, anchor: [0.5, 0.5], order: 910 }); const W2 = say('the whole job.', T.grow + 0.26, T.logo - 0.03, { col: P.white, x: W / 2, y: 680, size: 230, anchor: [0.5, 0.5], order: 910 });
  stage.cue(T.grow - 0.42, 'tick', 0.5, 0.7); stage.cue(T.grow, 'swell', 1, 0.5, { dur: 1.3 }); stage.cue(T.grow + 0.02, 'sub', 1, 0.5); stage.cue(T.grow, 'impact', 0.9, 0.5); stage.cue(T.grow + 0.26, 'stamp', 0.8, 0.5); stage.cue(T.logo, 'land', 0.8, 0.5);
  const END = F.av('handoff', { size: 230, order: 950, ink: P.ink, dab: P.white, x: 0.4 }); const nm = say('Handoff AI', T.logo + 0.1, T.end + 1, { col: P.white, size: 156, order: 950 }); const gw = 230 + 30 + nm.cw; nm.pos = [(W - gw) / 2 + 260, 480, 0]; END.s.visible = false;
  say('Write one sentence. Your AI team does the rest.', T.logo + 0.5, T.end + 1, { col: P.white, size: 54, weight: 500, x: W / 2, y: 690, anchor: [0.5, 0.5], order: 950 });
  acts.push((t) => { E1.visible = within(t, T.one, T.grow + 0.5); E1.type(ty3.count(t)); const sh = t >= T.grow ? 26 * (1 - prog(t, T.grow, 0.3, E.out3)) * sin((t - T.grow) * 70) : -10 * prog(t, T.grow - 0.2, 0.2, E.in2); E1.pos = [ex + sh - 60 * prog(t, T.grow, 0.3, E.out4), EY, 0];
    // gather (swell a little), squash small, then go
    const a1 = prog(t, T.grow - 0.48, 0.26, E.out3); const a2 = prog(t, T.grow - 0.2, 0.2, E.in3); const g = prog(t, T.grow, 0.5, E.out4); const k = (1 + 0.25 * max(0, ring(t - T.one - 0.6, 3, 7))) * (1 + 0.7 * a1) * (1 - 0.62 * a2);
    const r = lerp(ER * k, F.cover(ED[0], ED[1]) * 1.03, g); const sqz = a2 * (1 - g); edot.put({ x: ED[0] + 14 * sqz, y: ED[1] + r * 0.2 * sqz, w: 2 * r * (1 + 0.35 * sqz), h: 2 * r * (1 - 0.3 * sqz), r: 4 * r, fill: P.orange, visible: t >= GROW + 0.62 && t < T.grow + 0.52 });
    END.s.visible = t >= T.logo - 0.02; if (END.s.visible) { END.draw(t); END.s.pos = [(W - gw) / 2 + 115, 480, 0]; END.s.scale = pop(t, T.logo - 0.02, 3, 0.5); } });
  worlds.push([T.grow + 0.5, P.orange]);

  // ---------------------------------------------------------------- the frame
  return (t) => { let c = P.paper; for (const [tw, col] of worlds) { if (t >= tw) { c = col; } } bg.fill(c); for (const a of acts) { a(t); } };
} };
