// Bars 10 to 16: the run on one real thread, the stop, "And you?", the approval, the end card.
import { filmui } from '../studio/filmui.js';
export const scenesC = (K) => { const { stage, F, acts, worlds, W, H, P, pop, within, hop, line, slam, actor, clamp, lerp, E, prog, spring, ring, cursor, typist, h, mount } = K; const { PI, sin, cos, max, min, floor, atan2, hypot } = Math;
  const cue = (t, kind, s = 0.6, x = 0.5, extra = {}) => stage.cue(t, kind, s, x, extra);
  const measure = (host, els) => { host.style.position = 'absolute'; host.style.left = '0'; host.style.top = '0'; document.body.append(host); const a = host.getBoundingClientRect(); const out = els.map((el) => { const r = el.getBoundingClientRect(); return { x: r.left - a.left, y: r.top - a.top, w: r.width, h: r.height }; }); const size = { w: a.width, h: a.height }; host.remove(); host.style.position = ''; return [out, size]; };
  const SENT = 'Add dark mode.'; const STG = [540, 450]; const SHEET = 880; const Z = 3.1; const AW = W / Z;

  // ================================================================ 10. one message in. The composer grows out of Handoff's dab; its send button is the ball.
  const U = filmui(stage, F); const HO2 = actor('handoff', 760, { ink: P.paper, dab: P.orange, order: 1030 }); HO2.go('working', 19.02);
  const CP = U.composer({ text: SENT, size: 112, order: 1040 }); const CXY = [540, 1240]; const CWH = [968, 440]; CP.put({ x: CXY[0], y: CXY[1], w: CWH[0], h: CWH[1] }); const SEND = [CP.send.x, CP.send.y]; CP.hide();
  const ty = typist(SENT, { t0: 18.22, t1: 18.74, seed: 5 }); cue(18.22, 'typing', 0.7, 0.5, { dur: 0.52, n: 9 }); cue(18.0, 'pop', 0.8, 0.5);
  const cur = cursor(stage, { size: 92, start: [W + 140, 1750] }); cur.sheet.order = 1990; cur.shadow.order = 1989;
  cur.move(18.4, 18.9, [SEND[0] + 10, SEND[1] + 14], { bow: -0.12 }); cur.click(19, 1, 0.85); cur.move(19.08, 19.5, [W + 160, 1500]);
  const sheetBox = F.box({ order: 1035 }); const ball = F.box({ order: 1062 });

  // ================================================================ 11. the thread: the work is split, each agent says one thing, done
  const MS = [[null, 'You', SENT, 19.0], ['handoff', 'Handoff', 'On it. Splitting it up.', 19.5], ['investigator', 'Investigator', '212 colours to change.', 20], ['fixer', 'Fixer', 'Switched. One toggle.', 21], ['reviewer', 'Reviewer', 'Read every line. Yes.', 22],
    ['security', 'Security', 'Nothing risky.', 22.5], ['qa', 'QA', '40 screens. Twice.', 23], ['tests', 'Test writer', 'Tests added. Stays dark.', 23.5], ['release', 'Release', 'Ready. Waiting for you.', 24]];
  const ROWS = MS.map(([agent, name, text, t0], i) => { const r = U.row({ name, text, size: 58, order: 1050 }); r.t0 = t0; r.small = agent ? actor(agent, 150, { first: 'working', ink: P.ink, dab: P.orange, order: 1052 }) : null; if (r.small) { r.small.go('done', t0 + 0.45); } else { r.me = F.box({ order: 1052 }); } return r; });
  const RH = 196; const BOT = 1530; const TOPCUT = SHEET + 120;
  const BIG = MS.slice(2).map(([agent], i) => { const A = actor(agent, 760, { first: 'working', ink: P.paper, dab: P.orange, order: 1030 }); A.t0 = MS[i + 2][3]; A.t1 = i < 6 ? MS[i + 3][3] : 24.5; cue(A.t0, 'dab_land', 0.8, 0.5); cue(A.t0 + 0.02, 'state', 0.7, 0.5, { agent: A.a.agent.name, state: 'working' }); return A; });
  const drop = F.box({ order: 1060 }); cue(19.5, 'pop', 0.6, 0.3); cue(19.02, 'whoosh', 0.7, 0.5, { dur: 0.3 });
  const NAMES = ['handoff', 'investigator', 'fixer', 'reviewer', 'security', 'qa', 'tests', 'release']; const GRID = NAMES.map((n, i) => { const A = actor(n, 272, { first: 'working', ink: P.paper, dab: P.orange, order: 1030, x: 0.15 + (i % 4) * 0.23 }); A.home = [150 + (i % 4) * 260, 300 + floor(i / 4) * 300]; A.t0 = 24.5 + i * 0.021; A.go('done', 24.75 + i * 0.125); return A; });
  const TPR = 24.5; const rdy = F.box({ order: 1056 }); const rdot = F.box({ order: 1057 }); const rtx = line('Ready to ship.', 84, 0, 0, { col: P.white, order: 1058 }); rtx.anchor = [0, 0.5];
  cue(TPR, 'land', 0.7, 0.5); cue(25.5, 'tick', 0.8, 0.3); cue(26, 'swell', 1, 0.5, { dur: 1.2 });
  const shift = (t, t0) => (t < t0 ? 0 : t - t0 > 0.6 ? 1 : clamp(spring(t - t0, 3.2, 0.75), 0, 1.06));
  acts.push((t) => { const on = within(t, 18, 26); cur.update(t, { opacity: within(t, 18.35, 19.5) || within(t, 28.5, 30.5) ? 1 : 0 }); CP.hide(); sheetBox.visible = false; ball.visible = false; HO2.s.visible = within(t, 18, 20); drop.visible = false; rdy.visible = rdot.visible = rtx.visible = false;
    for (const r of ROWS) { r.hide(); if (r.small) { r.small.s.visible = false; } else { r.me.visible = false; } }
    for (const A of BIG) { A.s.visible = within(t, A.t0, A.t1); if (A.s.visible) { A.draw(t - A.t0 + 0.1); A.place([50, 50], STG, 0, (0.72 + 0.28 * pop(t, A.t0, 4, 0.5))); } }
    for (const A of GRID) { A.s.visible = within(t, A.t0, 26); if (A.s.visible) { A.draw(t); A.s.pos = [A.home[0], A.home[1], 0]; A.s.scale = (0.5 + 0.5 * pop(t, A.t0, 4.2, 0.45)) * (1 + 0.12 * max(0, ring(t - (24.75 + GRID.indexOf(A) * 0.125) - 0.5, 3.5, 8))); } }
    if (!on) { return; }
    if (HO2.s.visible) { HO2.draw(t); HO2.place([50, 50], STG, 0, (0.72 + 0.28 * pop(t, 18, 3.6, 0.5)) * (1 + 0.05 * ring(t - 19.4, 3, 8))); }
    if (t < 19.02) { const u = min(1.04, pop(t, 18.0, 4.2, 0.62)); const typing = within(t, 18.22, 18.76); const bl = typing ? Math.abs(sin(PI * ((t - 18.22) / 0.52) * 7)) : 0; const k = cur.press(t);
      CP.put({ x: CXY[0], y: CXY[1], w: CWH[0], h: CWH[1], u: min(1, u), from: [STG[0], STG[1] + 90], dot: 60, sx: (u > 1 ? u : 1) * (1 + 0.012 * bl) * (1 + 0.02 * k), sy: (u > 1 ? u : 1) * (1 + 0.03 * bl) * (1 - 0.03 * k), n: ty.count(t), k, caret: t < 18.95 }); }
    if (t >= 19.02) { const g = prog(t, 19.02, 0.26, E.out4); const top = lerp(CXY[1] - CWH[1] / 2, SHEET, g); const bot = lerp(CXY[1] + CWH[1] / 2, H + 90, g); const wd = lerp(CWH[0], W + 2, g); sheetBox.put({ x: W / 2, y: (top + bot) / 2, w: wd, h: bot - top, r: lerp(64, 76, g), fill: P.white });
      if (t < 19.42) { const p = hop(t, 19.02, 19.4, SEND, [STG[0], STG[1] + 60], 260); const r = lerp(75, 56, prog(t, 19.02, 0.38)); ball.put({ x: p[0], y: p[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: t < 19.08 ? P.ink : P.orange }); } }
    // rows: the newest sits at BOT, older ones step up and shrink away under the stage
    ROWS.forEach((r, i) => { if (t < r.t0) { return; } let y = BOT; for (let j = i + 1; j < ROWS.length; j++) { y -= RH * shift(t, ROWS[j].t0); } y -= (RH + 30) * shift(t, TPR); const out = clamp((TOPCUT + 70 - y) / 110); const u = min(1.05, pop(t, r.t0, 4.2, 0.6)) * (1 - out); if (u < 0.03) { return; }
      r.put({ x: 60, y, u, quiet: '#8A867E' }); if (r.small) { r.small.s.visible = true; r.small.draw(t - r.t0 + 0.1); r.small.s.pos = [r.slot.x, r.slot.y, 0]; r.small.s.scale = u; } else { r.me.put({ x: r.slot.x, y: r.slot.y, w: 104 * u, h: 104 * u, r: 104, fill: P.orange }); } });
    if (t >= TPR) { const u = min(1.06, pop(t, TPR, 4, 0.55)); const pu = 1 + 0.05 * ring(t - 25.5, 3, 8); rdy.put({ x: W / 2, y: BOT + 10, w: 960 * u * pu, h: 190 * u * pu, r: 95, fill: P.ink }); rdot.put({ x: W / 2 - 480 * u + 95 * u, y: BOT + 10, w: 92 * u * pu, h: 92 * u * pu, r: 92, fill: P.orange }); rtx.visible = u > 0.5; rtx.pos = [W / 2 - 480 * u + 190 * u, BOT + 10, 0]; rtx.scale = u * pu; }
    // the dab goes down into the thread with every job
    MS.forEach((m, i) => { if (i < 2) { return; } const t1 = m[3]; const t0 = t1 - 0.2; if (!within(t, t0, t1)) { return; } const p = hop(t, t0, t1, [STG[0], STG[1] + 80], [60 + 72, BOT], 120); const r = lerp(60, 20, prog(t, t0, 0.2, E.in2)); drop.put({ x: p[0], y: p[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.orange }); }); });
  worlds.push([26, P.paper]); worlds.push([30, P.ink]);

  // ================================================================ 14. the stop. "And you?" The question mark is Handoff's own, and its dot becomes the approval.
  const Q = actor('handoff', 1120, { first: 'question', ink: P.ink, dab: P.orange, order: 1130 }); const a1 = line('And', 216, 56, 540, { col: P.ink, order: 1140 }); const a2 = line('you', 216, 56 + 0, 540, { col: P.ink, order: 1140 }); a2.pos = [56 + a1.cw + 44, 540, 0]; const A2X = 56 + a1.cw + 44;
  const AP = U.approval({ lines: ['Ship dark', 'mode?'], size: 150, order: 1240 }); const AXY = [540, 1190]; const AWH = [968, 900]; AP.put({ x: AXY[0], y: AXY[1], w: AWH[0], h: AWH[1] }); const OK = [AP.btn.x + 330, AP.btn.y + 10]; const a3 = line('?', 216, A2X + a2.cw + 4, 540, { col: P.ink, order: 1140 }); AP.hide(); const QDOT = [560, 1626];
  const TP = 27.5; const TA = 30;
  cur.move(28.55, 29.7, [OK[0] + 14, OK[1] + 12], { bow: 0.14 }); cur.click(TA, 1, 0.3); cur.move(30.3, 30.5, [OK[0] + 500, H + 200]); cue(TP, 'pop', 0.9, 0.5); cue(TA + 0.02, 'sub', 1, 0.5); cue(TA + 0.03, 'stamp', 1, 0.5); cue(TA + 0.2, 'whoosh', 1, 0.5, { dur: 0.4 });
  const ck1 = F.box({ order: 1290 }); const ck2 = F.box({ order: 1290 }); const CA = [150, 1010]; const CB = [420, 1300]; const CC = [960, 560];
  const bar = (b, p, q, wd) => { const dx = q[0] - p[0]; const dy = q[1] - p[1]; b.put({ x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2, w: hypot(dx, dy) + wd, h: wd, r: wd, rot: (atan2(dy, dx) * 180) / PI, fill: P.orange }); };
  acts.push((t) => { const on = within(t, 26, TA + 0.5); Q.s.visible = within(t, 26, TP + 0.2); const tv = t < TA ? P.ink : P.paper; a1.col(tv); a2.col(tv); slam(a1, t, 26, TA + 0.47, 0.06); slam(a2, t, 26, TA + 0.47, 0.06); a3.col(tv); slam(a3, t, TP + 0.12, TA + 0.47, 0.1); AP.hide(); ck1.visible = ck2.visible = false; if (!on) { return; }
    if (Q.s.visible) { Q.draw(min(t, TP) - 26); const q = 1 - prog(t, TP, 0.2, E.in2); Q.place([50, 50], [lerp(QDOT[0], 560, q), lerp(QDOT[1], 1230, q)], 0, max(0.001, q)); }
    if (t >= TP && t < TA + 0.47) { const dk = t >= TA; const u = min(1.03, pop(t, TP, 3.6, 0.62)); const k = cur.press(t); const bump = 1 + 0.03 * ring(t - TA, 4, 9); const o = u > 1 ? u : 1;
      AP.put({ x: AXY[0], y: AXY[1], w: AWH[0], h: AWH[1], u: min(1, u), from: QDOT, dot: 105, k, sx: o * bump, sy: o * (2 - bump), panel: dk ? P.white : P.ink, ink: dk ? P.ink : P.paper, button: dk ? P.ink : P.white, label: dk ? P.white : P.ink, quiet: '#8A867E' }); }
    if (t >= TA + 0.02) { const u1 = prog(t, TA + 0.02, 0.07, E.out2); const u2 = prog(t, TA + 0.09, 0.12, E.out3); const wd = lerp(70, 2700, prog(t, TA + 0.27, 0.2, E.in2)); bar(ck1, CA, [lerp(CA[0], CB[0], u1), lerp(CA[1], CB[1], u1)], wd); if (u2 > 0) { bar(ck2, CB, [lerp(CB[0], CC[0], u2), lerp(CB[1], CC[1], u2)], wd); } } });
  worlds.push([TA + 0.47, P.orange]);

  // ================================================================ 16. "You get the good part." and the mark
  const e1 = line('You get', 234, 56, 560, { col: P.white, order: 1340 }); const e2 = line('the good', 234, 56, 810, { col: P.white, order: 1340 }); const e3 = line('part.', 234, 56, 1060, { col: P.white, order: 1340 }); const e4 = line('Your team of AI agents.', 60, 60, 1590, { col: P.white, order: 1340, weight: 560, ls: -0.015 });
  const MK = actor('handoff', 230, { first: 'working', ink: P.ink, dab: P.white, order: 1340 }); MK.go('idle', 0.62); { const i = stage.cues.findIndex((c) => c.kind === 'state' && c.t < 1.2 && c.state === 'idle'); if (i >= 0) { stage.cues.splice(i, 1); } } const nm = line('Handoff AI', 124, 0, 1440, { col: P.ink, order: 1340, weight: 650 }); const LW = 200 + 26 + nm.cw; const LX = 56;
  cue(TA + 0.42, 'stamp', 0.8, 0.4); cue(31, 'land', 0.6, 0.4);
  acts.push((t) => { const T0 = TA + 0.5; slam(e1, t, T0, 99, 0.08); slam(e2, t, T0 + 0.08, 99, 0.08); slam(e3, t, T0 + 0.16, 99, 0.08); MK.s.visible = t >= 31; nm.visible = t >= 31; e4.visible = t >= 31.15; if (t >= 31.15) { e4.el.style.clipPath = `inset(0 ${(100 * (1 - prog(t, 31.15, 0.25, E.out3))).toFixed(1)}% 0 0)`; } if (t < 31) { return; }
    MK.draw(t - 31 + 0.12); const k = pop(t, 31, 3.6, 0.5); MK.s.pos = [LX + 100, 1440 - 44, 0]; MK.s.scale = k; nm.pos = [LX + 226, 1440, 0]; nm.scale = 0.9 + 0.1 * pop(t, 31.05, 3.6, 0.55); });
};
