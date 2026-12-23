// Film 2 "One sentence", second version: flat, graphic, one chain where each thing becomes the next. 100 BPM, beat 0.6 s.
import { clamp, lerp, mix, E, prog, spring, ring, key, typist, cursor, h } from '../studio/studio.js';
import { mount, tick } from '../studio/kit.js';
import { flat, P } from '../studio/flat.js';
import { app, composer, message, approval, diff } from '../studio/ui.js';

const W = 1920; const H = 1080; const { PI, sin, max, min } = Math;
const T = { wipe: 2.4, type0: 3.1, type1: 6.2, dot: 6.6, hop: 7.2, send: 9.6, ball: 10.3, catch: 10.8, split: 12.0, verbs: 14.4, inv: 16.8, pupil: 18.0, zoom: 18.6, code: 19.2, hit: 20.4, fixer: 22.8, turn: 24.0, fixed: 25.2, qa: 26.4, press0: 27.6, holds: 31.2, slam: 33.6, card: 34.2, ship: 36.0, sail: 36.6, phone: 38.4, dabHop: 39.9, pay: 40.8, one: 42.0, whole: 44.4, grow: 45.6, end: 48 };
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

  // ================================================================ 1. paper: "You write one sentence." and the caret that wipes it away
  const H1 = F.text('You write one sentence.', { size: 152, pos: [120, 540, 0], order: 20 }); const ty1 = typist(H1.str, { t0: 0.32, t1: 1.42, seed: 3, stage, x: 0.4 });
  const caret = F.box({ order: 40 }); stage.cue(0.04, 'stamp', 0.7, 0.1); stage.cue(T.wipe + 0.18, 'whoosh', 0.7, 0.5, { dur: 0.4 });
  const cNode = composer({ text: '' }); cNode.field.innerHTML = `${SENT}<span id="p">.</span><span id="b" style="display:inline-block;width:0;height:0"></span>`;
  const btns = [...cNode.querySelectorAll('button')];
  const CMP = piece(cNode, { w: 442, zoom: 3.8, order: 15, pos: [W / 2, 600, 0] }, { p: cNode.querySelector('#p'), b: cNode.querySelector('#b'), send: cNode.send, l1: btns[1], l2: btns[2], l3: btns[3] }); cNode.typed('');
  const ty2 = typist(SENT, { t0: T.type0, t1: T.type1, seed: 11, stage, x: 0.45 }); stage.cue(T.dot, 'key', 0.8, 0.6, { char: '.' }); stage.cue(T.dot + 0.02, 'pop', 0.6, 0.6);
  let cmpKey = '';
  acts.push((t) => { const xe = 120 + H1.cw + 8;
    const wipeX = lerp(xe, -60, prog(t, T.wipe, 0.42, E.io3)); H1.visible = t < T.wipe + 0.45; let n = ty1.count(t); if (t >= T.wipe) { n = 0; while (n < H1.str.length && 120 + H1.xAt(n + 1) < wipeX - 6) { n++; } } H1.type(n);
    const grow = prog(t, T.wipe - 0.16, 0.16, E.in3); const hh = lerp(176 * pop(t, 0.02, 4, 0.5), H + 80, grow); const blink = t > 1.5 && t < T.wipe - 0.2 && ((t / 0.6) % 1) > 0.6;
    caret.put({ x: t < T.wipe ? 120 + H1.xAt(n) + 16 : wipeX, y: 540, w: lerp(15, 30, grow), h: hh, fill: P.ink, visible: t < T.wipe + 0.45 && !blink });
    // the real composer is what the caret leaves behind
    CMP.visible = within(t, T.wipe, T.send + 0.5); if (CMP.visible) { let bump = 0; for (const tb of [T.hop + 0.6, T.hop + 1.2, T.hop + 1.8]) { bump += max(0, ring(t - tb, 3.4, 9)); } CMP.pos = [W / 2, 600 + 7 * bump, 0]; const cut = clamp((wipeX + 15 - (CMP.pos[0] - CMP.w / 2)) / CMP.w); CMP.el.style.clipPath = cut > 0 ? `inset(0 0 0 ${(cut * 100).toFixed(2)}%)` : 'none';
      const k = ty2.count(t); const full = t >= T.dot; const car = t > T.wipe + 0.4 && t < T.dot && (k > 0 && t < T.type1 + 0.05 ? true : ((t / 0.6) % 1) < 0.55); const kk = `${k}|${full}|${car}`;
      if (kk !== cmpKey) { cmpKey = kk; cNode.typed(SENT.slice(0, k) + (full ? '.' : '')); if (t > T.wipe + 0.4 && t < T.dot) { cNode.field.insertAdjacentHTML(k === 0 ? 'afterbegin' : 'beforeend', `<span style="display:inline-block;width:1.5px;height:1.15em;vertical-align:-0.2em;margin:0 1px 0 ${k === 0 ? -2.5 : 1}px;background:${car ? 'var(--foreground)' : 'transparent'}"></span>`); } } } });

  // ================================================================ 2. the full stop is the task: it hops along the composer and presses send
  const R0 = 18; const P0 = [CMP.pos[0] + CMP.loc.p.x + 12, CMP.pos[1] + CMP.loc.b.y + CMP.loc.b.h / 2 - 18]; const SEND = CMP.at(CMP.loc.send); const RS = CMP.loc.send.w / 2;
  const lands = [CMP.loc.l1, CMP.loc.l2, CMP.loc.l3].map((l) => [CMP.pos[0] + l.x, CMP.pos[1] + l.y - l.h / 2 - R0 + 4]); const stops = [[T.hop, P0], [T.hop + 0.6, lands[0]], [T.hop + 1.2, lands[1]], [T.hop + 1.8, lands[2]], [T.send, SEND]]; const hts = [150, 130, 130, 340];
  for (let i = 1; i < 4; i++) { stage.cue(stops[i][0], 'tick', 0.6, stops[i][1][0] / W); } stage.cue(T.send, 'swell', 0.9, 0.8, { dur: 1.3 }); stage.cue(T.send, 'click', 1, 0.85); stage.cue(T.send + 0.02, 'sub', 1, 0.5);
  const dot = F.box({ order: 100 });
  acts.push((t) => { if (!within(t, T.dot, T.ball)) { dot.visible = false; return; }
    let p = P0; let r = R0 * pop(t, T.dot, 4, 0.4); let sq = 0;
    for (let i = 0; i < 4; i++) { if (t >= stops[i][0]) { p = hop(t, stops[i][0], stops[i + 1][0], stops[i][1], stops[i + 1][1], hts[i]); sq = max(0, ring(t - stops[i][0], 3.2, 9)) * (i > 0 ? 1 : 0); if (i === 3) { r = lerp(R0, RS * 0.82, prog(t, stops[3][0], 0.6, E.in2)); } } }
    if (t >= T.send) { const u = prog(t, T.send, 0.5, E.out4); r = lerp(RS * 0.82, F.cover(SEND[0], SEND[1]), u); p = SEND; sq = 0; }
    dot.put({ x: p[0], y: p[1] + r * sq * 0.3, w: 2 * r * (1 + sq * 0.25), h: 2 * r * (1 - sq * 0.3), r: 2 * r, fill: P.orange }); });
  worlds.push([T.send + 0.5, P.orange]);

  // ================================================================ 3. orange: the message becomes the ball Handoff catches, and splits
  const MSG = piece(message({ agent: null, name: 'Dana Lee', role: '', time: '9:41 AM', text: `${SENT}.` }), { w: 380, zoom: 3.4, pad: 16, radius: 12, order: 210, pos: [W / 2, 540, 0] });
  const HO = F.av('handoff', { size: 560, order: 220, ink: P.ink, dab: P.white, dabOn: (t) => t >= T.catch }); HO.s.pos = [W / 2, 660, 0]; HO.s.scale = 1; const HD = HO.dab(T.catch);
  HO.go('working', T.catch + 0.25); HO.go('idle', T.split - 0.15);
  const ball = F.box({ order: 230 }); stage.cue(T.send + 0.16, 'land', 0.6, 0.5); stage.cue(T.ball + 0.1, 'pop', 0.7, 0.5); stage.cue(T.catch, 'dab_catch', 0.9, 0.5);
  say('Handoff catches it', T.catch, T.inv - 0.15, { col: P.white, order: 240 }); say('and splits the work.', T.split, T.inv - 0.2, { col: P.white, y: 270, order: 240 });
  const names = ['investigator', 'fixer', 'qa', 'release']; const X = [590, 960, 1330, 1700]; const ROW = 610; const SZ = 320; const HX = 220;
  const AG = names.map((n, i) => { const land = T.split + 0.6 + i * 0.3; const size = i === 0 ? 640 : 300; const a = F.av(n, { size, order: 221 + i, ink: P.ink, dab: P.white, x: X[i] / W, dabOn: (t) => t >= land && (i > 0 || t < T.pupil) }); a.k = SZ / size; a.land = land; a.s.pos = [X[i], ROW, 0]; a.s.scale = a.k; a.D = a.dab(land);
    a.go('working', T.verbs + i * 0.6 - 0.3); stage.cue(land - 0.42, 'dab_throw', 0.6, 0.2); stage.cue(land, 'dab_land', 0.7, X[i] / W); return a; });
  const balls = names.map(() => F.box({ order: 231 }));
  const LAB = [['Handoff', 'leads', HX, T.split + 0.55, T.split + 1.8], ['Investigator', 'finds it', X[0], AG[0].land, T.verbs], ['Fixer', 'fixes it', X[1], AG[1].land, T.verbs + 0.6], ['QA', 'tests it', X[2], AG[2].land, T.verbs + 1.2], ['Release', 'ships it', X[3], AG[3].land, T.verbs + 1.8]];
  const labs = LAB.map(([nm, vb, x, tn, tv]) => [say(nm, tn + 0.1, T.inv - 0.1, { col: P.ink, x, y: 828, size: 46, anchor: [0.5, 0.5], order: 240 }), say(vb, tv, T.inv - 0.1, { col: P.white, x, y: 902, size: 74, anchor: [0.5, 0.5], order: 240 }), tv]);
  for (const l of labs.slice(1)) { stage.cue(l[2], 'stamp', 0.6, l[0].pos[0] / W); }
  acts.push((t) => { MSG.visible = within(t, T.send + 0.2, T.ball + 0.32); if (MSG.visible) { MSG.scale = lerp(0.8, 1, pop(t, T.send + 0.2, 3, 0.55)) * (1 - prog(t, T.ball, 0.3, E.in3)); MSG.pos = [W / 2, lerp(540, 470, prog(t, T.ball, 0.3, E.in2)), 0]; }
    // the white ball
    const bOn = within(t, T.ball + 0.12, T.catch); if (bOn) { const u = prog(t, T.ball + 0.12, T.catch - T.ball - 0.12); const p = hop(t, T.ball + 0.12, T.catch, [W / 2, 470], [HD.x, HD.y], 210); const r = HD.r * lerp(0.5, 1, E.out3(u)); ball.put({ x: p[0], y: p[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); } else { ball.visible = false; }
    // Handoff: huge, then first in the row
    const drop = prog(t, T.inv - 0.32, 0.3, E.in3) * 1300; const hv = within(t, T.catch - 0.2, T.inv + 0.05); HO.s.visible = hv; if (hv) { HO.draw(t); const m = prog(t, T.split, 0.5, E.io4); const kk = lerp(1, SZ / 560, m) * (0.55 + 0.45 * pop(t, T.catch - 0.2, 3, 0.5)) * (1 + 0.05 * ring(t - T.catch, 3, 7));
      HO.s.pos = [lerp(W / 2, HX, m), lerp(660, ROW, m) + drop, 0]; HO.s.scale = kk; }
    AG.forEach((a, i) => { const on = t >= a.land - 0.06 && (i === 0 ? t < T.code : t < T.inv + 0.05); a.s.visible = on; const tb = a.land - 0.42; const bo = within(t, tb, a.land);
      if (bo) { const from = HO.dab(tb) ?? { x: HX, y: ROW, r: 30 }; const p = hop(t, tb, a.land, [from.x, from.y], [a.D.x, a.D.y], 200 + i * 40); const r = lerp(from.r, a.D.r, prog(t, tb, 0.42)); balls[i].put({ x: p[0], y: p[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); } else { balls[i].visible = false; }
      if (on && (i > 0 || t < T.inv - 0.12)) { a.draw(t); const tv = T.verbs + i * 0.6; a.s.scale = a.k * (0.5 + 0.5 * pop(t, a.land - 0.06, 3.4, 0.5)) * (1 + 0.09 * ring(t - tv, 2.6, 6)); a.s.pos = [X[i], ROW - 26 * max(0, ring(t - tv, 1.6, 5)) + (i > 0 ? prog(t, T.inv - 0.3 + i * 0.03, 0.3, E.in3) * 1300 : 0), 0]; } }); });

  // ================================================================ 4. Investigator alone; its lens is the way into the code
  const INV = AG[0]; const U = 640 / 116; const LR = 26.6; const HS = 1.32; say('Investigator looks for the cause.', T.inv + 0.05, T.zoom + 0.25, { col: P.white, order: 240 });
  const lensU = (t) => { const d = INV.a.pose(t).d?.[0] ?? { x: 43, y: 42 }; return [43 + (d.x - 43) * 5, 41 + (d.y - 42) * 5]; };
  const pupil = F.box({ order: 219 }); const bars = [0, 1, 2].map(() => F.box({ order: 219 })); const BW = [0.8, 1.04, 0.56]; stage.cue(T.pupil, 'lens', 0.8, 0.5, { dur: 0.7 }); stage.cue(T.code, 'whoosh', 1, 0.5, { dur: 0.6 });
  acts.push((t) => { if (!within(t, T.inv - 0.12, T.code)) { pupil.visible = false; for (const b of bars) { b.visible = false; } return; } INV.draw(t); const m = prog(t, T.inv - 0.12, 0.6, E.io4); const u = prog(t, T.zoom, T.code - T.zoom, E.in3); const Z = lerp(INV.k, HS, m) * Math.exp(Math.log(9) * u);
    const home = [lerp(X[0], W / 2 + 60, m), lerp(ROW, 640, m)]; const lu = lensU(t); const lc0 = [home[0] + (lu[0] - 50) * U * Z, home[1] + (lu[1] - 50) * U * Z]; const tg = mix(lc0, [W / 2, H / 2], E.io2(prog(t, T.zoom, T.code - T.zoom)));
    INV.s.scale = Z; INV.s.pos = u > 0 ? [tg[0] - (lu[0] - 50) * U * Z, tg[1] - (lu[1] - 50) * U * Z, 0] : [home[0], home[1], 0];
    const pr = lerp(15 * U, LR * U, prog(t, T.pupil, 0.3, E.out3)) * Z; const pc = u > 0 ? tg : lc0; pupil.put({ x: pc[0], y: pc[1], w: 2 * pr, h: 2 * pr, r: 2 * pr, fill: P.ink, visible: t >= T.pupil });
    bars.forEach((b, i) => { const g = pop(t, T.pupil + 0.22 + i * 0.1, 3.4, 0.6); const q = LR * U * Z; b.put({ x: pc[0] - q * 0.52 + (q * BW[i] * g) / 2, y: pc[1] + (i - 1) * q * 0.36, w: q * BW[i] * g, h: q * 0.15, r: 99, fill: i === 1 ? P.orange : P.paper, visible: t >= T.pupil + 0.22 + i * 0.1 && t < T.code }); }); });
  worlds.push([T.code, P.ink]);

  // ================================================================ 5. ink: the one wrong line; Fixer turns the whole screen and it is fixed
  const L = (x) => [[41, '.cookie-bar {'], [42, '  position: fixed;'], x, [44, '  z-index: 50;'], [45, '}']];
  const dA = diff({ file: 'checkout.css', lines: L([43, '  bottom: 0;']) }); const rowsA = [...dA.querySelectorAll('[data-k]')]; const CP = [790, 620, 0];
  const DA = piece(dA, { w: 290, zoom: 4.6, order: 320, pos: CP }, { rows: rowsA, num: rowsA[2].children[0] }); const DB = piece(diff({ file: 'checkout.css', lines: L([43, '  top: 0;', '+']), note: '+1 −1' }), { w: 290, zoom: 4.6, order: 320, pos: CP });
  const PV = [1665, 620]; const INV2 = F.av('investigator', { size: 370, order: 330, ink: P.paper, dab: P.orange, first: 'working', x: 0.84 }); INV2.go('done', T.hit + 0.05);
  const FIX = F.av('fixer', { size: 370, order: 331, ink: P.paper, dab: P.orange, x: 0.84 }); FIX.go('working', T.fixer + 0.1); FIX.go('done', T.fixed);
  const scan = F.box({ order: 340 }); const rowY = DA.loc.rows.map((r) => CP[1] + r.y); const gx = CP[0] + DA.loc.num.x - 9;
  for (const [tt, s] of [[19.5, 0.4], [19.8, 0.4], [20.1, 0.4]]) { stage.cue(tt, 'tick', s, 0.2); } stage.cue(T.hit, 'stamp', 0.9, 0.3); stage.cue(T.turn + 0.1, 'wrench', 1, 0.8, { dur: 0.55 }); stage.cue(T.fixed, 'stamp', 0.7, 0.4);
  say('One wrong line.', T.hit + 0.08, T.fixer - 0.08, { col: P.paper, order: 350 }); const sFix = say('Fixer rewrites it.', T.fixer + 0.08, T.qa - 0.12, { col: P.paper, order: 350 });
  const ANG = (t) => 180 * prog(t, T.turn, 0.6, E.io4); const SWAP = T.turn + 0.3; let hitOn = null;
  const spin = (s, base, a) => { const r = (a * PI) / 180; const dx = base[0] - PV[0]; const dy = base[1] - PV[1]; s.pos = [PV[0] + dx * Math.cos(r) - dy * sin(r), PV[1] + dx * sin(r) + dy * Math.cos(r), 0]; s.rot = [0, 0, a]; };
  acts.push((t) => { const a = ANG(t); const out = prog(t, T.qa - 0.1, 0.26, E.in3);
    DA.visible = within(t, T.code, SWAP); DB.visible = within(t, SWAP, T.qa + 0.16); if (DA.visible) { spin(DA, CP, a); DA.scale = 0.92 + 0.08 * pop(t, T.code, 2.6, 0.6); const hit = t >= T.hit; if (hit !== hitOn) { hitOn = hit; rowsA[2].style.background = hit ? 'color-mix(in srgb,var(--red) 11%,transparent)' : ''; rowsA[2].children[1].textContent = hit ? '-' : ''; rowsA[2].children[1].className = `w-4 shrink-0 ${hit ? 'text-red' : ''}`; } }
    if (DB.visible) { spin(DB, CP, a - 180); DB.scale = 1 - out; if (out > 0) { DB.pos = mix(CP, [1340, 600, 0], out); } }
    const sy = key(t, [[19.5, rowY[0]], [19.7, rowY[0]], [19.8, rowY[1], E.out3], [20.0, rowY[1]], [20.1, rowY[2], E.out3]]); const sr = 42 * pop(t, 19.45, 3.4, 0.5) * (1 + 0.3 * max(0, ring(t - T.hit, 3, 8)));
    scan.put({ x: gx, y: sy, w: 2 * sr, h: 2 * sr, r: 2 * sr, fill: t >= T.hit ? P.orange : P.ink, stroke: 9, visible: within(t, 19.45, SWAP) }); if (scan.visible && t >= T.turn) { spin(scan, [gx, rowY[2]], a); }
    INV2.s.visible = within(t, T.code + 0.2, T.fixer); if (INV2.s.visible) { INV2.draw(t); INV2.s.pos = [PV[0], PV[1], 0]; INV2.s.scale = pop(t, T.code + 0.2, 3, 0.5) * (1 - prog(t, T.fixer - 0.14, 0.14, E.in3)) * (1 + 0.06 * ring(t - T.hit, 3, 7)); }
    FIX.s.visible = within(t, T.fixer, T.qa + 0.2); if (FIX.s.visible) { FIX.tint(t < SWAP ? P.paper : P.ink, P.orange); FIX.draw(t); FIX.s.pos = [PV[0], PV[1] + prog(t, T.qa - 0.12, 0.3, E.in3) * 1100, 0]; FIX.s.scale = pop(t, T.fixer, 3, 0.5) * (1 + 0.07 * ring(t - T.turn, 2.4, 5)); FIX.s.rot = [0, 0, 14 * ring(t - T.turn, 1.7, 4.5)]; }
    sFix.col(t < SWAP ? P.paper : P.ink); });
  worlds.push([SWAP, P.paper]);

  // ================================================================ 6. paper: QA presses the button on every screen; its last press flattens the picture
  const QA = F.av('qa', { size: 700, order: 520, ink: P.ink, dab: P.orange, x: 0.22 }); QA.go('working', T.qa + 0.4); QA.go('done', T.holds); const QP = [440, 610];
  const SIZES = [[400, 740, 54], [470, 840, 60], [840, 470, 54], [700, 860, 44], [940, 620, 30], [1010, 650, 24]]; const FC = [1385, 565]; const NP = SIZES.length; const tp = (i) => T.press0 + i * 0.6;
  const frame = F.box({ order: 510 }); const cbar = F.box({ order: 510 }); const pay = F.box({ order: 511 }); const payT = F.text('Pay now', { size: 50, col: P.paper, order: 512, anchor: [0.5, 0.5] }); const rip = F.box({ order: 513 });
  const ticks = SIZES.map((_, i) => { const s = stage.sheet(h('div', { html: tick(70, P.ink, 3.6) }), { w: 70, h: 70, space: 'screen', order: 515, pos: [212 + i * 84, 978, 0], visible: false }); stage.cue(tp(i), 'press', 0.7, 0.7); stage.cue(tp(i) + 0.15, 'tick', 0.7, 0.2 + i * 0.03); return s; });
  say('QA tries to break it.', T.qa + 0.4, T.holds - 0.05, { order: 530 }); const sHold = say('It holds.', T.holds, T.slam, { order: 530 }); stage.cue(T.holds, 'stamp', 0.8, 0.3);
  const slab = F.box({ order: 600 }); stage.cue(T.slam, 'swell', 1, 0.5, { dur: 1.1 }); stage.cue(T.slam, 'impact', 1, 0.5);
  const yb = (t) => key(t, [[32.5, 0], [32.95, 90, E.out3], [33.1, 90], [T.slam, H + 4, E.in4]]); const sq = [];
  acts.push((t) => { const on = within(t, T.qa, T.slam); frame.visible = cbar.visible = pay.visible = payT.visible = rip.visible = false; QA.s.visible = on && t >= T.qa + 0.3; for (const s of ticks) { s.visible = false; } if (!on) { slab.visible = false; return; }
    let i = 0; while (i < NP - 1 && t >= tp(i) + 0.28) { i++; } const a = SIZES[max(0, i - 1)]; const b = SIZES[i]; const m = i === 0 ? 1 : E.back(prog(t, tp(i - 1) + 0.28, 0.26, E.out3), 1.1); const fw = lerp(a[0], b[0], m); const fh = lerp(a[1], b[1], m); const fr = lerp(a[2], b[2], m); const ks = pop(t, T.qa + 0.12, 3, 0.55);
    frame.put({ x: FC[0], y: FC[1], w: fw * ks, h: fh * ks, r: fr, fill: P.ink, stroke: 9 }); cbar.put({ x: FC[0], y: FC[1] - (fh / 2 - 62) * ks, w: (fw - 70) * ks, h: 46 * ks, r: 14, fill: '#DAD6CD' });
    let pk = 0; let last = -1; for (let j = 0; j < NP; j++) { const d = t - tp(j); if (d > -0.08 && d < 0.3) { pk = d < 0 ? 1 + d / 0.08 : 1 - E.out3(d / 0.3); } if (d >= 0) { last = j; } }
    const bw = min(360, fw - 110); const by = FC[1] + fh / 2 - 104; pay.put({ x: FC[0], y: by, w: bw * (1 - 0.05 * pk) * ks, h: 104 * (1 - 0.1 * pk) * ks, r: 60, fill: P.ink }); payT.visible = true; payT.pos = [FC[0], by, 0]; payT.scale = (1 - 0.06 * pk) * ks;
    if (last >= 0 && t - tp(last) < 0.34) { const u = (t - tp(last)) / 0.34; const rr = lerp(40, 150, E.out3(u)); rip.put({ x: FC[0], y: by, w: 2 * rr, h: 2 * rr, r: 2 * rr, fill: P.orange, stroke: lerp(16, 1, u), opacity: 1 - u * u }); }
    ticks.forEach((s, j) => { s.visible = t >= tp(j) + 0.15; s.scale = pop(t, tp(j) + 0.15, 4, 0.45) * (1 + 0.25 * max(0, ring(t - T.holds - j * 0.04, 3, 7))); });
    if (QA.s.visible) { QA.draw(t); QA.s.pos = [QP[0], QP[1], 0]; QA.s.scale = pop(t, T.qa + 0.3, 3, 0.5) * (1 + 0.05 * ring(t - T.holds, 3, 7)); }
    // the slab: QA's own press, as big as the screen
    const y = yb(t); slab.put({ x: W / 2, y: y / 2 - 2, w: W + 8, h: y + 4, fill: P.orange, visible: y > 0 }); if (y > 0) { const f = 1 - y / H; for (const s of sq) { if (s.visible) { const sc = Array.isArray(s.scale) ? s.scale : [s.scale, s.scale]; s.pos = [s.pos[0], y + s.pos[1] * f, 0]; s.scale = [sc[0] * (1 + 0.25 * (1 - f)), sc[1] * f]; } } } });
  sq.push(frame, cbar, pay, payT, QA.s, sHold, ...ticks);
  worlds.push([T.slam, P.orange]);

  const RSZ = 600;
  // ================================================================ 7. orange, quiet: one question. The button you press becomes the night the boat sails under
  const REL = F.av('release', { size: RSZ, order: 740, ink: P.ink, dab: P.white, first: 'question', x: 0.2, dabOn: (t) => t < T.dabHop }); REL.go('working', T.ship - 0.15); const SL = 770; const UR = RSZ / 116;
  const aNode = approval({ purpose: 'ship the fix', title: 'Ship the fix?', detail: 'One line changed. QA passed on every screen size.', by: 'Release' });
  const APP = piece(aNode, { w: 352, zoom: 3.6, order: 720, pos: [1225, 610, 0] }, { ok: aNode.approve }); const OK = APP.at(APP.loc.ok);
  say('Then it asks you. Once.', T.slam + 0.3, T.ship + 0.12, { col: P.white, order: 725 }); say('Release ships it.', T.sail, T.pay + 0.25, { col: P.paper, order: 745 });
  const cur = cursor(stage, { size: 76, start: [W + 120, H + 60] }); cur.sheet.order = 990; cur.shadow.order = 989; cur.move(34.75, 35.72, [OK[0] + 14, OK[1] + 10], { bow: 0.1 }); cur.click(T.ship, 1, 0.6); cur.move(36.05, 36.6, [OK[0] + 380, H + 160]);
  const sky = F.box({ order: 730 }); const sea = F.box({ order: 742 }); stage.cue(T.card, 'land', 0.6, 0.65); stage.cue(34.8, 'tick', 0.3, 0.5); stage.cue(T.ship + 0.02, 'sub', 1, 0.5); stage.cue(T.sail, 'boat', 0.8, 0.3, { dur: 2.4 });
  const PHX = 1570; const phone = F.box({ order: 735 }); const pTitle = F.text('Checkout', { size: 46, col: P.ink, order: 736, anchor: [0.5, 0.5] }); const pItem = F.text('Desk lamp', { size: 40, weight: 500, col: P.ink, order: 736, anchor: [0, 0.5] }); const pPrice = F.text('$48', { size: 40, weight: 500, col: P.ink, order: 736, anchor: [1, 0.5] }); const pRule = F.box({ order: 736 }); const pBtn = F.box({ order: 737 }); const pLab = F.text('Pay now', { size: 46, col: P.paper, order: 738, anchor: [0.5, 0.5] }); const pPaid = F.text('Paid', { size: 46, col: P.white, order: 738, anchor: [0.5, 0.5] });
  const rball = F.box({ order: 746 }); const finger = F.box({ order: 747 }); stage.cue(T.phone, 'whoosh', 0.6, 0.85, { dur: 0.4 }); stage.cue(T.phone + 0.25, 'land', 0.6, 0.85); stage.cue(T.dabHop, 'dab_throw', 0.7, 0.6); stage.cue(T.dabHop + 0.35, 'dab_land', 0.8, 0.82); stage.cue(T.pay, 'press', 1, 0.82); stage.cue(T.pay + 0.1, 'tick', 0.8, 0.82);
  // the ending's full stop: where the pay button goes
  const E1 = F.text('One sentence', { size: 176, order: 810, visible: false }); const ex = (W - E1.cw - 52) / 2; const EY = 470; E1.pos = [ex, EY, 0]; const ER = 20; const ED = [ex + E1.cw + 26, EY - E1.ch / 2 + E1.base - ER];
  const BY = 600; const GROW = T.pay + 0.22;
  acts.push((t) => { const on = within(t, T.slam, GROW + 0.7); REL.s.visible = on && t >= T.slam + 0.1; APP.visible = within(t, T.card, T.ship + 0.45); sky.visible = sea.visible = phone.visible = pItem.visible = pPrice.visible = pRule.visible = pTitle.visible = pBtn.visible = pLab.visible = pPaid.visible = rball.visible = finger.visible = false; cur.update(t, { opacity: within(t, 34.7, 36.6) ? 1 : 0 }); if (!on) { return; }
    if (APP.visible) { APP.scale = (0.8 + 0.2 * pop(t, T.card, 3, 0.55)) * (1 + 0.012 * max(0, ring(t - 34.8, 2, 6))); aNode.press(cur.press(t)); APP.pos = [1225, 610 + 900 * prog(t, T.ship + 0.06, 0.3, E.in3), 0]; }
    // the Approve button grows into the sky
    if (t >= T.ship) { const u = prog(t, T.ship + 0.03, 0.45, E.out4); sky.put({ x: lerp(OK[0], W / 2, u), y: lerp(OK[1], SL / 2 - 4, u), w: lerp(APP.loc.ok.w, W + 8, u), h: lerp(APP.loc.ok.h, SL + 8, u), r: lerp(18, 0, u), fill: P.ink }); sea.put({ x: W / 2, y: SL + 14 + 200, w: W + 8, h: 400, fill: P.orange, visible: t > T.ship + 0.3 }); }
    // Release: the question, then the boat
    if (REL.s.visible) { const skyOver = t >= T.ship + 0.03 && lerp(OK[0] - APP.loc.ok.w / 2, -4, prog(t, T.ship + 0.03, 0.45, E.out4)) < 330; REL.tint(skyOver ? P.paper : P.ink, skyOver ? P.orange : P.white); REL.draw(t); const d = prog(t, T.ship + 0.2, 0.4, E.io3); const s = prog(t, T.sail, 3.0, E.io2); const w = t > T.sail ? 1 : 0; const dock = max(0, ring(t - T.sail - 3.0, 1.6, 4));
      REL.s.pos = [lerp(330, 960, s) - 18 * dock, lerp(610, SL - (80 - 50) * UR + 16, d) + w * 7 * sin((2 * PI * t) / 1.2), 0]; REL.s.rot = [0, 0, w * 2.6 * sin((2 * PI * t) / 1.2 + 1) - 5 * dock]; REL.s.scale = pop(t, T.slam + 0.1, 3, 0.5) * (1 + 0.05 * ring(t - T.ship, 3, 7)); }
    // the phone it sails to
    if (t >= T.phone) { const g = prog(t, GROW, 0.6, E.io3); const px = lerp(W + 260, PHX, pop(t, T.phone, 2.2, 0.62)) + 9 * max(0, ring(t - T.sail - 3.0, 3, 6)); phone.order = g > 0 ? 760 : 735;
      phone.put({ x: lerp(px, W / 2, g), y: lerp(440, H / 2, g), w: lerp(400, W + 8, g), h: lerp(760, H + 8, g), r: lerp(56, 0, g), fill: P.paper }); pTitle.visible = pItem.visible = pPrice.visible = g === 0; pTitle.pos = [px, 160, 0]; pItem.pos = [px - 150, 300, 0]; pPrice.pos = [px + 150, 300, 0]; pRule.put({ x: px, y: 372, w: 300, h: 3, fill: P.ink, opacity: 0.14, visible: g === 0 });
      const got = t >= T.dabHop + 0.35; const pk = t > T.pay - 0.08 && t < T.pay + 0.3 ? (t < T.pay ? 1 + (t - T.pay) / 0.08 : 1 - E.out3((t - T.pay) / 0.3)) : 0; const paid = t >= T.pay + 0.06; const gd = prog(t, GROW, 0.62, E.io3); pBtn.order = g > 0 ? 800 : 737;
      const bp = gd > 0 ? hop(GROW + 0.62 * gd, GROW, GROW + 0.62, [px, BY], ED, 120) : [px, BY]; pBtn.put({ x: bp[0], y: bp[1], w: lerp(300 * (1 - 0.05 * pk), 2 * ER, gd), h: lerp(100 * (1 - 0.1 * pk), 2 * ER, gd), r: 60, fill: got ? P.orange : P.ink, scale: 1 + 0.08 * max(0, ring(t - T.dabHop - 0.35, 3, 7)) });
      pLab.visible = !paid && g === 0; pLab.pos = [px, BY, 0]; pLab.col(got ? P.white : P.paper); pPaid.visible = paid && g === 0; pPaid.pos = [px, BY, 0]; pPaid.scale = pop(t, T.pay + 0.06, 4, 0.5);
      if (within(t, T.dabHop, T.dabHop + 0.35)) { const f = REL.dab(T.dabHop) ?? { x: 1100, y: 600, r: 40 }; const p = hop(t, T.dabHop, T.dabHop + 0.35, [f.x, f.y], [px, BY], 230); rball.put({ x: p[0], y: p[1], w: 2 * f.r, h: 2 * f.r, r: 2 * f.r, fill: P.orange }); }
      if (within(t, T.pay - 0.5, T.pay + 0.5)) { const u = prog(t, T.pay - 0.5, 0.46, E.out3); const v = prog(t, T.pay + 0.16, 0.3, E.in2); const fr = 34 * (1 - 0.2 * pk); finger.put({ x: px + 40 + (1 - u) * 260 + v * 300, y: BY + 34 + (1 - u) * 420 + v * 500, w: 2 * fr, h: 2 * fr, r: 2 * fr, fill: P.ink }); } } });

  worlds.push([GROW + 0.62, P.paper]);

  // ================================================================ 8. paper: the two lines; the full stop takes the whole screen; the logo
  const ty3 = typist(E1.str, { t0: T.one, t1: T.one + 0.8, seed: 5, stage, x: 0.5 }); const edot = F.box({ order: 900 });
  say('That was the whole job.', T.whole, T.grow + 0.5, { x: W / 2, y: 650, size: 100, anchor: [0.5, 0.5], order: 810 }); stage.cue(T.whole, 'stamp', 0.6, 0.5); stage.cue(T.grow, 'swell', 0.9, 0.5, { dur: 1.2 }); stage.cue(T.grow + 0.05, 'sub', 0.8, 0.5); stage.cue(T.grow + 0.62, 'land', 0.7, 0.5);
  const END = F.av('handoff', { size: 230, order: 950, ink: P.ink, dab: P.white, x: 0.4 }); const nm = say('Handoff AI', T.grow + 0.7, T.end + 1, { col: P.white, size: 156, order: 950 }); const gw = 230 + 30 + nm.cw; nm.pos = [(W - gw) / 2 + 260, 480, 0];
  say('Write one sentence. Your AI team does the rest.', T.grow + 1.1, T.end + 1, { col: P.white, size: 54, weight: 500, x: W / 2, y: 690, anchor: [0.5, 0.5], order: 950 });
  acts.push((t) => { E1.visible = within(t, T.one, T.grow + 0.6); E1.type(ty3.count(t)); const g = prog(t, T.grow, 0.62, E.io4); const r = lerp(ER * (1 + 0.25 * max(0, ring(t - T.one - 0.85, 3, 7)) + 0.2 * max(0, ring(t - 43.8, 3, 7)) + 0.2 * max(0, ring(t - 45.0, 3, 7))), F.cover(ED[0], ED[1]), g);
    edot.put({ x: ED[0], y: ED[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.orange, visible: t >= GROW + 0.62 }); END.s.visible = t >= T.grow + 0.55; if (END.s.visible) { END.draw(t); END.s.pos = [(W - gw) / 2 + 115, 480, 0]; END.s.scale = pop(t, T.grow + 0.55, 3, 0.5); } });

  // ---------------------------------------------------------------- the frame
  return (t) => { let c = P.paper; for (const [tw, col] of worlds) { if (t >= tw) { c = col; } } bg.fill(c); for (const a of acts) { a(t); } };
} };
