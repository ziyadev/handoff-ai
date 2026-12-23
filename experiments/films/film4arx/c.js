// Bars 10 to 16: the run on one real thread, the stop, "And you?", the approval, the end card.
import { filmui } from '../studio/filmui.js';
import { crowdBeat, TB, CENTRE } from '../film4x/crowdbeat.js';
import { AR, FONT } from './film.js';
export const scenesC = (K) => { const { stage, F, acts, worlds, W, H, P, pop, within, hop, line, slam, actor, clamp, lerp, E, prog, spring, ring, cursor, typist, h, mount } = K; const { PI, sin, cos, max, min, floor, atan2, hypot } = Math;
  const cue = (t, kind, s = 0.6, x = 0.5, extra = {}) => stage.cue(t, kind, s, x, extra);
  const measure = (host, els) => { host.style.position = 'absolute'; host.style.left = '0'; host.style.top = '0'; document.body.append(host); const a = host.getBoundingClientRect(); const out = els.map((el) => { const r = el.getBoundingClientRect(); return { x: r.left - a.left, y: r.top - a.top, w: r.width, h: r.height }; }); const size = { w: a.width, h: a.height }; host.remove(); host.style.position = ''; return [out, size]; };
  const SENT = 'أضف الوضع الداكن.'; const RX = W - 56; const STG = [540, 600]; const SHEET = 880; const Z = 3.1; const AW = W / Z;

  // ================================================================ 10. one message in. The composer grows out of Handoff's dab; its send button is the ball.
  const U = filmui(stage, F, { rtl: true, font: AR, lh: FONT.lh, wt: FONT.wt, lead: 1.3 }); const HO2 = actor('handoff', 760, { ink: P.paper, dab: P.orange, order: 1030 }); HO2.go('working', 19.02);
  const CP = U.composer({ text: SENT, size: 96, order: 1040 }); const CXY = [540, 1240]; const CWH = [1040, 440]; CP.put({ x: CXY[0], y: CXY[1], w: CWH[0], h: CWH[1] }); const SEND = [CP.send.x, CP.send.y]; CP.hide();
  const ty = typist(SENT, { t0: 18.22, t1: 18.74, seed: 5 }); cue(18.22, 'typing', 0.7, 0.5, { dur: 0.52, n: 9 }); cue(18.0, 'pop', 0.8, 0.5);
  const cur = cursor(stage, { size: 92, start: [-140, 1750] }); cur.sheet.order = 1990; cur.shadow.order = 1989;
  cur.move(18.4, 18.9, [SEND[0] + 10, SEND[1] + 14], { bow: 0.12 }); cur.click(19, 1, 0.85); cur.move(19.08, 19.5, [-160, 1500]);
  const ball = F.box({ order: 1062 });

  // ================================================================ 11. the run: one huge line at a time, thrown in by its avatar, knocked off by the next world
  const WCOL = { ink: { bg: P.ink, av: P.paper, dab: P.orange, tx: P.paper, tag: P.orange }, paper: { bg: P.paper, av: P.ink, dab: P.orange, tx: P.ink, tag: P.orange }, orange: { bg: P.orange, av: P.ink, dab: P.white, tx: P.white, tag: P.ink } };
  const MS = [['handoff', 'Handoff', ['حاضر.'], 19.5, 'ink'], ['investigator', 'المحقّق', ['كل', 'الألوان.'], 20, 'paper'], ['fixer', 'المُصلِح', ['تم', 'التبديل.'], 21, 'orange'], ['reviewer', 'المُراجِع', ['قرأته.', 'نعم.'], 22, 'ink'],
    ['security', 'الأمن', ['آمن.'], 22.5, 'paper'], ['qa', 'الفاحص', ['كل شاشة.', 'مرتين.'], 23, 'orange'], ['tests', 'كاتب الاختبارات', ['يبقى', 'داكناً.'], 23.5, 'ink'], ['release', 'الإطلاق', ['جاهز.'], 24, 'paper']];
  const TPR = 24.5; const MSG = MS.map(([agent, name, lines, t0, wn], i) => { const c = WCOL[wn]; const m = { t0, t1: i < MS.length - 1 ? MS[i + 1][3] : TPR, c, A: i === 0 ? HO2 : actor(agent, 760, { first: 'working', ink: c.av, dab: c.dab, order: 1030 }) };
    m.tag = line(name, 62, W - 60, 1040, { col: c.tag, order: 1045, weight: 620 }); m.L = lines.map((l, k) => { const s = line(l, 220, RX, 1310 + k * 300, { col: c.tx, order: 1046 }); s.fit = min(1, 968 / s.cw); return s; });
    if (i > 0) { worlds.push([t0, c.bg]); cue(t0, 'dab_land', 0.8, 0.5); cue(t0 + 0.02, 'state', 0.7, 0.5, { agent: m.A.a.agent.name, state: 'working' }); cue(t0 - 0.1, 'whoosh', 0.5, 0.7, { dur: 0.1 }); } return m; });
  worlds.push([TPR, P.ink]); const wipe = F.box({ order: 1068 }); cue(19.5, 'stamp', 0.7, 0.4); cue(19.02, 'whoosh', 0.7, 0.5, { dur: 0.3 });
  const NAMES = ['handoff', 'investigator', 'fixer', 'reviewer', 'security', 'qa', 'tests', 'release']; const GRID = NAMES.map((n, i) => { const A = actor(n, 272, { first: 'working', ink: P.paper, dab: P.orange, order: 1030, x: 0.15 + (i % 4) * 0.23 }); A.home = [150 + (i % 4) * 260, 420 + floor(i / 4) * 300]; A.t0 = 24.5 + i * 0.021; A.go('done', 24.75 + i * 0.125); return A; });
  const rd1 = line('جاهز', 230, RX, 1160, { col: P.paper, order: 1046 }); const rd2 = line('للإطلاق.', 230, RX, 1480, { col: P.paper, order: 1046 });
  cue(TPR, 'stamp', 0.9, 0.5); cue(25.5, 'tick', 0.8, 0.3); cue(26, 'swell', 1, 0.5, { dur: 1.2 });
  acts.push((t) => { const on = within(t, 18, 26); cur.update(t, { opacity: within(t, 18.35, 19.5) || within(t, 28.5, 30.5) ? 1 : 0 }); CP.hide(); ball.visible = false; wipe.visible = false; HO2.s.visible = within(t, 18, 20);
    for (const m of MSG) { const liv = within(t, m.t0, m.t1); if (m.A !== HO2) { m.A.s.visible = liv; } m.tag.visible = liv; for (const s of m.L) { s.visible = liv; } }
    for (const A of GRID) { A.s.visible = within(t, A.t0, 26); if (A.s.visible) { A.draw(t); A.s.pos = [A.home[0], A.home[1], 0]; A.s.scale = (0.5 + 0.5 * pop(t, A.t0, 4.2, 0.45)) * (1 + 0.12 * max(0, ring(t - (24.75 + GRID.indexOf(A) * 0.125) - 0.5, 3.5, 8))); } }
    slam(rd1, t, TPR, 26, 0.1); slam(rd2, t, TPR + 0.25, 26, 0.1); if (t >= 25.5 && t < 26) { rd2.col(P.orange); } else { rd2.col(P.paper); }
    if (!on) { return; }
    if (t < 19.5) { HO2.draw(t); HO2.place([50, 50], STG, 0, (0.72 + 0.28 * pop(t, 18, 3.6, 0.5)) * (1 + 0.06 * ring(t - 19.4, 3, 8))); }
    if (t < 19.02) { const u = min(1.04, pop(t, 18.0, 4.2, 0.62)); const typing = within(t, 18.22, 18.76); const bl = typing ? Math.abs(sin(PI * ((t - 18.22) / 0.52) * 7)) : 0; const k = cur.press(t);
      CP.put({ x: CXY[0], y: CXY[1], w: CWH[0], h: CWH[1], u: min(1, u), from: [STG[0], STG[1] + 90], dot: 60, sx: (u > 1 ? u : 1) * (1 + 0.012 * bl) * (1 + 0.02 * k), sy: (u > 1 ? u : 1) * (1 + 0.03 * bl) * (1 - 0.03 * k), n: ty.count(t), k, caret: t < 18.95 }); }
    else if (t < 19.42) { const u = 1 - prog(floor(t * 60 + 1e-6) / 60, 19.02, 0.14, E.in2); if (u > 0.02) { CP.put({ x: CXY[0], y: CXY[1], w: CWH[0], h: CWH[1], u, from: SEND, dot: 75, caret: false, n: 0, fill: u > 0.6 ? P.white : P.orange }); }
      else { const p = hop(t, 19.16, 19.42, SEND, [STG[0], STG[1] + 60], 200); const r = lerp(75, 56, prog(t, 19.16, 0.26)); ball.put({ x: p[0], y: p[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.orange }); } }
    MSG.forEach((m, i) => { if (!within(t, m.t0, m.t1)) { return; } const out = prog(t, m.t1 - 0.1, 0.1, E.in2); const ox = W * 1.05 * out; const tau = t - m.t0; const sc = 0.72 + 0.28 * pop(t, m.t0, 4, 0.5);
      if (m.A === HO2) { HO2.draw(t); HO2.s.visible = true; } else { m.A.draw(tau + 0.1); } m.A.place([50, 50], [STG[0] + ox, STG[1]], 10 * out, m.A === HO2 ? 1 : sc);
      const th = min(1.06, pop(t, m.t0 + 0.02, 5, 0.55)); m.tag.pos = [W - 60 + ox, 1040, 0]; m.tag.visible = tau > 0.06; m.L.forEach((s, k) => { const hx = RX; const hy = 1310 + k * 300; const e = min(1, th); s.pos = [lerp(STG[0] + 200, hx, e) + ox, lerp(STG[1], hy, e), 0]; s.scale = s.fit * max(0.05, th) * (1 + 0.04 * ring(tau - 0.1 * k, 3, 8)); s.rot = [0, 0, 7 * out - 10 * (1 - e)]; });
      const nx = i < MSG.length - 1 ? MSG[i + 1].c.bg : P.ink; if (out > 0) { const wd = W * 1.02 * out; wipe.put({ x: wd / 2 - 2, y: H / 2, w: wd + 4, h: H + 4, fill: nx }); } }); });
  worlds.push([26, P.paper]); worlds.push([30, P.ink]);

  // ================================================================ 14. the stop. "And you?" Handoff's question mark drops its dot: the dot becomes the approval. It waits, impatient.
  const TP = 27.5; const TA = 30; const TO = 33.78; const TE = 34.0;
  const Q = actor('handoff', 1120, { first: 'question', ink: P.ink, dab: P.orange, order: 1236, dabOn: (tau) => tau < 1.5 || tau >= 3.9 }); Q.go('done', 3.62);
  const a1 = line('وأنت', 280, RX, 540, { col: P.ink, order: 1140 }); const a2 = a1; const A2X = RX; const a3 = line('؟', 280, 0, 540, { col: P.ink, order: 1140 }); const A3X = RX - a1.cw - 16;
  const AP = U.approval({ lines: ['نُطلق الوضع', 'الداكن؟'], approve: 'موافقة', deny: 'رفض', size: 136, order: 1240 }); const AXY = [540, 1300]; const AWH = [968, 840]; AP.put({ x: AXY[0], y: AXY[1], w: AWH[0], h: AWH[1] }); const OK = [AP.btn.x - 330, AP.btn.y + 10]; const SPOT = [AP.spot.x, AP.spot.y, AP.spot.r]; AP.hide(); const QDOT = [W - 560, 1626]; const QH = [280, 700];
  cur.move(28.55, 29.7, [OK[0] + 14, OK[1] + 12], { bow: -0.14 }); cur.click(TA, 1, 0.3); cur.move(30.3, 30.5, [OK[0] - 300, H + 200]); cue(TP, 'pop', 0.9, 0.5); cue(TA + 0.02, 'sub', 1, 0.5); cue(TA + 0.03, 'stamp', 1, 0.5); cue(TO, 'whoosh', 1, 0.5, { dur: 0.18 });
  const CREW = ['investigator', 'fixer', 'reviewer', 'security', 'qa', 'tests', 'release'].map((n, i) => { const A = actor(n, 250, { first: 'done', ink: P.paper, dab: P.orange, order: 1232, x: 0.2 + 0.1 * i }); A.home = [[930, 190], [670, 190], [410, 190], [150, 190], [930, 450], [670, 450], [930, 710]][i]; A.t0 = TA + 0.06 + i * 0.06; cue(A.t0, 'pop', 0.6, 0.15 + 0.1 * i); return A; });
  const flood = F.box({ order: 1300 });
  const CTX = [[['وهذه مجرد', 'البداية.'], 210, [800, 1085], P.paper, TB, 32], [['ابنِ', 'فريقك.'], 210, [800, 1085], P.white, 32, 33], [['لأي', 'مهمة.'], 210, [800, 1085], P.ink, 33, 33.5]].map(([ls, size, ys, col, t0, t1]) => ({ t0, t1, L: ls.map((l, k) => { const s = line(l, size, RX, ys[k], { col, order: 1250 }); s.fit = min(1, 968 / s.cw); return s; }) }));
  const CB = crowdBeat(K, { known: [{ A: Q, draw: (t) => Q.draw(t - 26) }, ...CREW.map((A) => ({ A, draw: (t) => A.draw(t - A.t0 + 1.2) }))], texts: CTX });
  acts.push((t) => { const on = within(t, 26, TE); Q.s.visible = on; const up = prog(t, TP, 0.3, E.io3); const yb = lerp(540, 380, up); slam(a1, t, 26, TA, 0.06); slam(a2, t, 26, TA, 0.06); slam(a3, t, TP + 0.12, TA, 0.1); AP.hide(); flood.visible = false; for (const A of CREW) { A.s.visible = within(t, A.t0, TE); } if (!on) { return; }
    a1.pos = [RX, yb, 0]; a3.pos = [A3X, yb, 0]; const dk = t >= TA;
    { const g = prog(t, TP, 0.34, E.io3); const beat = t > 28 && t < TA ? Math.abs(sin(PI * (t - 28) / 0.5)) : 0; const lean = t < TA ? -14 * g + 5 * g * sin(2 * PI * (t - TP) / 0.5) : -4; Q.tint(dk ? P.paper : P.ink, P.orange); Q.draw(t - 26);
      Q.place([50, 50], [lerp(W - 560, QH[0], g), lerp(1230, QH[1], g) - 34 * beat * g], -lean, lerp(1, 0.47, g) * (dk ? 1 + 0.1 * min(1.1, pop(t, TA, 4, 0.5)) : 1));  if (!dk) { const q = Q.s.scale; Q.s.scale = [-q, q]; } }
    for (const A of CREW) { if (A.s.visible) { A.draw(t - A.t0 + 1.2); A.s.pos = [A.home[0], A.home[1], 0]; A.s.scale = max(0.01, pop(t, A.t0, 4.5, 0.45)); } }
    if (t >= TP) { const u = min(1.03, pop(t, TP, 3.6, 0.62)); const k = cur.press(t); const bump = 1 + 0.04 * ring(t - TA, 4, 9); const o = u > 1 ? u : 1; const nudge = t > 28 && t < TA ? 0.012 * Math.abs(sin(PI * (t - 28) / 0.5)) : 0;
      const sh = 1 - prog(t, TB - 0.14, 0.14, E.in2); if (sh > 0.02) { AP.put({ x: AXY[0], y: AXY[1], w: AWH[0], h: AWH[1], u: min(1, u) * sh, from: sh < 1 ? [CB.first.x, CB.first.y] : QDOT, dot: sh < 1 ? 2 * CB.SEED : 105, k, sx: o * bump * (1 + nudge), sy: o * (2 - bump) * (1 - nudge), panel: dk ? P.white : P.ink, ink: dk ? P.ink : P.paper, button: dk ? P.ink : P.white, label: dk ? P.white : P.ink, quiet: '#8A867E' }); } }
    if (t >= TO) { const r = lerp(0, F.cover(CENTRE[0], CENTRE[1]), prog(t, TO, TE - TO, E.in3)); flood.put({ x: CENTRE[0], y: CENTRE[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.orange }); } });
  { const i = acts.length - 2; const [cb] = acts.splice(i, 1); acts.push(cb); }
  worlds.push([TE, P.orange]);

  // ================================================================ 16. "You get the good part." and the mark
  const e1 = line('لك', 240, RX, 440, { col: P.white, order: 1340 }); const e2 = line('الجزء', 240, RX, 770, { col: P.white, order: 1340 }); const e3 = line('الممتع.', 240, RX, 1100, { col: P.white, order: 1340 }); const e4 = line('فريقك من وكلاء الذكاء الاصطناعي.', 60, W - 60, 1620, { col: P.white, order: 1340, weight: 560 });
  const MK = actor('handoff', 230, { first: 'working', ink: P.ink, dab: P.white, order: 1340 }); MK.go('idle', 0.62); MK.go('working', 1.45); MK.go('idle', 2.1); for (let i = stage.cues.length - 1; i >= 0; i--) { const c = stage.cues[i]; if (c.kind === 'state' && c.t < 3) { stage.cues.splice(i, 1); } } cue(TE + 1.85, 'pop', 0.4, 0.2); { const i = stage.cues.findIndex((c) => c.kind === 'state' && c.t < 1.2 && c.state === 'idle'); if (i >= 0) { stage.cues.splice(i, 1); } } const nm = line('Handoff AI', 124, 0, 1440, { col: P.ink, order: 1340, weight: 650, ax: 0 }); const LW = 200 + 26 + nm.cw; const LX = W - 56 - LW;
  cue(TE, 'stamp', 0.8, 0.4); cue(TE + 0.4, 'land', 0.6, 0.4);
  acts.push((t) => { const T0 = TE; slam(e1, t, T0, 99, 0.08); slam(e2, t, T0 + 0.08, 99, 0.08); slam(e3, t, T0 + 0.16, 99, 0.08); MK.s.visible = t >= TE + 0.4; nm.visible = t >= TE + 0.4; e4.visible = t >= TE + 0.5; if (t >= TE + 0.5) { e4.el.style.clipPath = `inset(-30% 0 -30% ${(100 * (1 - prog(t, TE + 0.5, 0.25, E.out3))).toFixed(1)}%)`; } if (t < TE + 0.4) { return; }
    MK.draw(t - TE + 0.4 + 0.12); const k = pop(t, TE + 0.4, 3.6, 0.5); MK.s.pos = [LX + 100, 1440 - 44, 0]; MK.s.scale = k; nm.pos = [LX + 226, 1440, 0]; nm.scale = 0.9 + 0.1 * pop(t, TE + 0.45, 3.6, 0.55); });
};
