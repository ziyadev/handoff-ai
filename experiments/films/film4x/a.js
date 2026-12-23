// Bars 1 to 5: Meet the team, Investigator, Fixer, Reviewer, Security.
export const scenesA = (K) => { const { stage, F, acts, worlds, W, H, P, pop, within, q24, rot, hop, line, slam, actor, poly, akey, clamp, lerp, E, prog, ring, key, h } = K; const { PI, sin, cos, max, min, floor } = Math;
  const cue = (t, kind, s = 0.6, x = 0.5, extra = {}) => stage.cue(t, kind, s, x, extra);

  // ================================================================ 1. paper. "Meet the team." The full stop is the task.
  const S1 = 336; const m0 = line('Meet', S1, 56, 640); const m1 = line('the', S1, 56, 960); const m2 = line('team', S1, 56, 1280); const R1 = 48; const STOP1 = [56 + m2.cw + 12 + R1, 1280 - R1];
  const dabHop = (t) => 46 * Math.abs(sin(PI * clamp((t - 1) / 0.36))) ; const NAMES = ['handoff', 'investigator', 'fixer', 'reviewer', 'security', 'qa', 'tests', 'release'];
  const team = NAMES.map((n, i) => { const A = actor(n, 440, { order: 35 }); A.home = [290 + (i % 2) * 500, 270 + floor(i / 2) * 460]; A.t0 = 1 + [0, 3, 5, 1, 6, 2, 4, 7][i] * 0.04; cue(A.t0, 'pop', 0.45, A.home[0] / W); return A; });
  cue(0.02, 'impact', 0.8); cue(0.25, 'stamp', 0.6, 0.3); cue(0.5, 'stamp', 0.8, 0.4); cue(1.0, 'stamp', 0.9, 0.5);
  const ball = F.box({ order: 190 }); const bands = [0, 1, 2, 3].map(() => F.box({ order: 180 })); const BH = 480; const NOSE = BH / 2; const TZ = 1.5; const DZ = 0.125;
  for (let i = 0; i < 4; i++) { cue(TZ + i * DZ + 0.06, 'whoosh', 0.7, i % 2 ? 0.3 : 0.7, { dur: 0.2 }); }
  acts.push((t) => { const on = t < 2; slam(m0, t, 0, 1, 0.1); slam(m1, t, 0.25, 1, 0.1); slam(m2, t, 0.5, 1, 0.1);
    for (const A of team) { A.s.visible = on && t >= A.t0; if (A.s.visible) { A.draw(t); A.s.pos = [A.home[0], A.home[1], 0]; A.s.scale = pop(t, A.t0, 4.5, 0.42); } }
    // the roller: four passes on the sixteenths of the fill
    bands.forEach((b, i) => { const t0 = TZ + i * DZ; const dir = i % 2 ? -1 : 1; const u = prog(t, t0, DZ); const front = dir > 0 ? lerp(-NOSE, W + 2 * NOSE + 60, u) : lerp(W + NOSE, -2 * NOSE - 60, u); const back = dir > 0 ? -900 : W + 900;
      b.put({ x: (front + back) / 2, y: BH / 2 + i * BH, w: Math.abs(front - back), h: BH + 2, r: NOSE, fill: P.ink, visible: on && t >= t0 }); }); });

  // ================================================================ 2. ink. Investigator: "Finds out why." The glass enlarges the words until it finds the dab.
  const S2 = 300; const f1 = line('Finds', S2, 56, 600, { col: P.paper, order: 210 }); const f2 = line('out', S2, 56, 900, { col: P.paper, order: 210 }); const f3 = line('why', S2, 56, 1200, { col: P.paper, order: 210 });
  const R2 = 34; const NUT = [56 + f3.cw + 14 + R2, 1200 - R2]; const stop2 = F.box({ order: 211 });
  const INV = actor('investigator', 1180, { first: 'working', ink: P.paper, dab: P.orange, order: 240, halo: P.ink, dabOn: (tau) => tau >= 1 }); const LR = 26.2 * INV.k; const MAG = 1.5;
  const lensEl = h('div'); lensEl.style.cssText = `width:100%;height:100%;border-radius:50%;overflow:hidden;background:${P.ink};position:relative`; const inner = h('div'); inner.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;transform-origin:0 0`;
  for (const f of [f1, f2, f3]) { const c = f.content.cloneNode(true); c.style.position = 'absolute'; c.style.left = `${f.x0}px`; c.style.top = `${f.y0 - f.base}px`; inner.append(c); }
  const stopC = h('div'); stopC.style.cssText = `position:absolute;left:${NUT[0] - R2}px;top:${NUT[1] - R2}px;width:${2 * R2}px;height:${2 * R2}px;border-radius:50%;background:${P.orange}`; inner.append(stopC); lensEl.append(inner);
  const lens = stage.sheet(lensEl, { w: 2 * LR, h: 2 * LR, space: 'screen', order: 235, visible: false });
  const OUT = [770, 1590]; const CX = (t) => key(t, [[2.0, 600], [2.28, 600], [2.5, 330, E.io3], [2.76, 330], [3.0, NUT[0], E.io3], [3.12, NUT[0]], [3.4, OUT[0], E.io3]]); const CY = (t) => key(t, [[2.0, 500], [2.28, 500], [2.5, 800, E.io3], [2.76, 800], [3.0, NUT[1], E.io3], [3.12, NUT[1]], [3.4, OUT[1], E.io3]]);
  cue(2.0, 'stamp', 0.9, 0.4); cue(2.04, 'lens', 0.7, 0.6, { dur: 0.5 }); cue(2.5, 'lens', 0.5, 0.3, { dur: 0.3 }); cue(2.98, 'lens', 0.9, 0.75, { dur: 0.6 }); cue(3.0, 'dab_land', 0.9, 0.75); cue(2.3, 'tick', 0.5, 0.75);
  const TS = 3.5; // the wrench arrives and sweeps the world round the dab
  acts.push((t) => { // the dab between the worlds
    const on = within(t, 2, 4); for (const f of [f1, f2, f3]) { slam(f, t, 2, 4, 0.08); }
    let bp = null; let br = R1; let sq = 0;
    if (t < 0.5) { bp = null; } else if (t < 1.36) { bp = [STOP1[0], STOP1[1] - (t > 1 ? dabHop(t) : 0)]; br = R1 * pop(t, 0.5, 4, 0.4); sq = t > 1.24 ? prog(t, 1.24, 0.12, E.out3) * 0.35 : 0; } else if (t < TZ) { bp = hop(t, 1.36, TZ, STOP1, [-NOSE, BH / 2], 260); br = lerp(R1, 110, prog(t, 1.36, TZ - 1.36)); }
    else if (t < 2) { const i = min(3, floor((t - TZ) / DZ)); const dir = i % 2 ? -1 : 1; const u = prog(t, TZ + i * DZ, DZ); const front = dir > 0 ? lerp(-NOSE, W + 2 * NOSE + 60, u) : lerp(W + NOSE, -2 * NOSE - 60, u); bp = [front - dir * NOSE, BH / 2 + i * BH]; br = 110; }
    else if (t < 2.3) { bp = hop(t, 2, 2.3, [-140, 1680], NUT, 330); br = lerp(110, R2, prog(t, 2, 0.3, E.out3)); } else if (t < 3) { bp = NUT; br = R2 * (1 + 0.5 * max(0, ring(t - 2.3, 4, 9))); }
    if (bp) { ball.put({ x: bp[0], y: bp[1] + br * sq, w: 2 * br * (1 + sq * 0.5), h: 2 * br * (1 - sq), r: 2 * br, fill: P.orange }); } else { ball.visible = false; }
    stop2.visible = false; lens.visible = false; INV.s.visible = within(t, 2, TS); if (!INV.s.visible) { return; }
    const tau = t - 2; INV.draw(tau); const d = INV.a.pose(tau).d?.[0] ?? { x: 43, y: 42 }; const dx = (d.x - 43) * 5; const dy = (d.y - 42) * 5; const found = t >= 3;
    const sc = (1 + 0.22 * max(0, 1 - prog(t, 2, 0.16, E.out3))) * (1 + 0.07 * ring(t - 3, 3, 7)); const c0 = [CX(t), CY(t)]; INV.place([43, 42], c0, 0, sc);
    const lc = INV.pt(43 + dx, 41 + dy); lens.visible = true; lens.pos = [lc[0], lc[1], 0]; lens.scale = sc; const m = MAG;
    inner.style.transform = `translate(${(LR - m * lc[0]).toFixed(2)}px,${(LR - m * lc[1]).toFixed(2)}px) scale(${m.toFixed(4)})`; stopC.style.visibility = found || t < 2.3 ? 'hidden' : 'visible'; });
  worlds.push([2, P.ink]);

  // ================================================================ 3. orange. Fixer: "Never says works on my machine." The wrench tightens the bolt and the drooping word comes up straight.
  const FX = actor('fixer', 900, { first: 'working', ink: P.paper, dab: P.orange, order: 330 }); const RN = 12.5 * FX.k; const S3 = 196;
  const n1 = line('Never says', S3, 56, 660, { col: P.ink, order: 340 }); const n2 = line('works on', S3, 56, 890, { col: P.white, order: 340 }); const n3 = line('my', S3, 56, 1120, { col: P.white, order: 340 }); const n4 = line('machine', 164, 0, 0, { col: P.white, order: 340, ax: 1 });
  const NUT3 = [56 + n4.cw + 14 + RN, 1350]; const sweep = poly(320, P.orange); const RB = 45; const TC = 4.08; const iris = poly(390, P.paper); const hexS = poly(395, P.orange);
  cue(TS, 'state', 0.7, 0.75, { agent: 'Fixer', state: 'working' }); cue(TS + 0.25, 'whoosh', 0.9, 0.6, { dur: 0.5 }); cue(4.0, 'stamp', 0.9, 0.4); cue(4.3, 'wrench', 0.9, 0.8, { dur: 0.3 }); cue(5.3, 'wrench', 1, 0.8, { dur: 0.3 }); cue(4.5, 'stamp', 0.6, 0.5); cue(5.5, 'stamp', 0.8, 0.5);
  const hexPts = (c, r, a0 = 0) => [0, 1, 2, 3, 4, 5].map((i) => { const a = ((a0 + i * 60) * PI) / 180; return [c[0] + r * cos(a), c[1] + r * sin(a)]; });
  const TI = 5.7; const TH = 5.9; // the world closes on the bolt
  const REVC = [550, 960]; const REV = actor('reviewer', 1500, { first: 'working', order: 430 });
  acts.push((t) => { const on = within(t, TS, 6); FX.s.visible = on && t < TH; sweep.visible = false; iris.visible = false; hexS.visible = false; for (const s of [n1, n2, n3, n4]) { s.visible = false; } if (!on) { return; }
    const e = prog(t, TS, 0.5, E.io2); const piv = [lerp(OUT[0], NUT3[0], e), lerp(OUT[1], NUT3[1], e)]; const tau = max(0, (t - TC) * 1.2); const tq = q24(tau); const cyc = floor(tq / 1.2); const u = tq / 1.2 - cyc; const turns = min(2, cyc + akey(u, [[0, 0], [0.1, 0], [0.42, 1, 1.8], [1, 1]]));
    const paper = t < 4; FX.tint(paper ? P.paper : P.ink, t < TS + 0.25 ? P.orange : P.white); FX.draw(tau); const r3 = t < 4 ? key(t, [[TS, 80], [TS + 0.42, 300, E.io2], [4, 450, E.lin]]) - 45 : RB; const sc = (0.6 + 0.4 * pop(t, TS, 3.4, 0.55)) * (1 + 0.05 * ring(t - 4.5, 3, 8) + 0.05 * ring(t - 5.5, 3, 8)); FX.place([38, 36], piv, r3, sc);
    if (t < 4) { const a0 = 80; const a1 = 45 + r3; const pts = [piv]; for (let a = a0; a < a1; a += 6) { pts.push([piv[0] + 2600 * cos((a * PI) / 180), piv[1] + 2600 * sin((a * PI) / 180)]); } pts.push([piv[0] + 2600 * cos((a1 * PI) / 180), piv[1] + 2600 * sin((a1 * PI) / 180)]); if (a1 - a0 > 1) { sweep.shape(pts); } return; }
    for (const s of [n1, n2, n3]) { slam(s, t, 4, 6, 0.08); } const th = -17 + 8.5 * turns + 2.2 * ring(t - 4, 1.9, 4) * (turns === 0 ? 1 : 0); n4.visible = true; const o = rot([-(RN + 14), 0.262 * 164], th); n4.pos = [NUT3[0] + o[0], NUT3[1] + o[1], 0]; n4.rot = [0, 0, th];
    if (t >= TI) { const v = prog(t, TI, TH - TI, E.in2); const rr = lerp(F.cover(NUT3[0], NUT3[1]) * 1.2, RN, v); const hp = hexPts(NUT3, rr, 120 * (1 - v)); iris.shape(`path(evenodd,'M0 0H${W}V${H}H0Z M${hp.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L')}Z')`); }
    if (t >= TH) { for (const s of [n1, n2, n3, n4]) { s.visible = false; } iris.shape([[0, 0], [W, 0], [W, H], [0, H]]); const v = prog(t, TH, 6 - TH, E.io2); const hp = hexPts(NUT3, RN); const tg = REV.pt(16.2, 21); const bw = 6.3 * REV.k; const bh = 13 * REV.k; const rect = [[bw, 0], [bw, bh], [-bw, bh], [-bw, 0], [-bw, -bh], [bw, -bh]];
      const c = hop(t, TH, 6, NUT3, tg, 160); hexS.shape(hp.map((p, i) => [lerp(p[0] - NUT3[0], rect[i][0], v) + c[0], lerp(p[1] - NUT3[1], rect[i][1], v) + c[1]])); } });
  worlds.push([4, P.orange]);

  // ================================================================ 4. paper. Reviewer: its three lines ARE the sentence. "Reads every line. Yes, every line."
  REV.place([50, 50], REVC, 0, 1); const S4 = 178; const RW = [['Reads', 'every', 'line.'], ['Yes,', 'every', 'line.']];
  const rl = RW.map((ws) => ws.map((w, i) => { const p = REV.pt(19.5, [21, 50, 79][i]); return line(w, S4, p[0], p[1] + 0.355 * S4, { col: P.paper, order: 440 }); }));
  const blinds = [0, 1, 2].map(() => F.box({ order: 436 })); const SR = 2; // strikes run at twice their speed: one every third of a second
  for (let i = 0; i < 6; i++) { cue(6 + i / 3 + 0.02, 'stroke', i % 3 === 0 ? 0.8 : 0.55, 0.5, { dur: 0.22 }); } cue(6, 'stamp', 0.7, 0.3); cue(7, 'stamp', 0.9, 0.3); cue(7.9, 'swell', 0.7, 0.5, { dur: 0.5 });
  acts.push((t) => { const on = within(t, 6, 8); REV.s.visible = on; for (const b of blinds) { b.visible = false; } rl.forEach((g, k) => g.forEach((s, i) => { const t0 = 6 + k; s.visible = on && within(t, t0, t0 + 1); if (s.visible) { s.scale = 1 + (k === 1 ? 0.2 : 0.1) * ring(t - t0 + 0.05, 3.2, 9) * 1.6; } })); if (!on) { return; }
    REV.draw((t - 6) * SR); REV.place([50, 50], REVC, 0, 1 + 0.035 * ring(t - 7, 3, 8));
    // the three marks run on to the edges and swell into the next world
    blinds.forEach((b, i) => { const t0 = 7.74 + i * 0.04; const p = REV.pt(50, [21, 50, 79][i]); const ex = prog(t, t0, 0.1, E.out3); const g = prog(t, 7.86, 0.14, E.in2); const lft = lerp(REV.pt(10, 0)[0], -4, ex); const rgt = lerp(REV.pt(10, 0)[0], W + 4, ex); b.put({ x: (lft + rgt) / 2, y: p[1], w: rgt - lft, h: lerp(26 * 0.5 * REV.k * 2 * 0.5, 700, g), fill: P.orange, visible: t >= t0 }); }); });
  worlds.push([TH, P.paper]);

  // ================================================================ 5. orange. Security: "Trusts nobody. Including Fixer." The padlock shuts through the o of nobody.
  const S5 = 250; const YB = 800; const t1 = line('Trusts', S5, 40, YB - 262, { col: P.white, order: 540 }); const t2 = line('nobody.', S5, 40, YB, { col: P.white, order: 540 }); for (const s of [t1, t2]) { s.el.style.webkitTextStroke = `18px ${P.orange}`; s.el.style.paintOrder = 'stroke fill'; } const XO = 40 + (t2.xAt(3) + t2.xAt(4)) / 2;
  const SEC = actor('security', 930, { first: 'working', ink: P.ink, dab: P.white, order: 530 }); const T5 = 9 - 0.62 * 1.8; const i1 = line('Including', 196, 40, 1400, { col: P.ink, order: 540 }); const i2 = line('Fixer.', 196, 40, 1612, { col: P.ink, order: 540 });
  const door = F.box({ order: 590 }); cue(8, 'stamp', 0.9, 0.3); cue(8.5, 'stamp', 0.8, 0.5); cue(9, 'lock', 1, 0.5); cue(9.02, 'impact', 0.5, 0.5); cue(9.25, 'stamp', 0.6, 0.3); cue(9.5, 'stamp', 0.8, 0.3); cue(9.9, 'whoosh', 0.8, 0.5, { dur: 0.3 });
  acts.push((t) => { const on = within(t, 8, 10); SEC.s.visible = on; door.visible = false; slam(t1, t, 8, 10, 0.08); slam(t2, t, 8.5, 10, 0.08); slam(i1, t, 9.25, 10, 0.08); slam(i2, t, 9.5, 10, 0.1); if (!on) { return; }
    const shake = 14 * ring(t - 9, 5, 9); SEC.draw(t - T5); SEC.place([70.5, 46.5], [XO, YB - 16 + shake], 0, (0.8 + 0.2 * pop(t, 8, 3.4, 0.55))); t2.pos = [40, YB + shake * 0.6, 0];
    if (t >= 9.84) { const kh = SEC.pt(50, 70); const a = prog(t, 9.84, 0.07, E.out3); const b = prog(t, 9.9, 0.1, E.in2); door.put({ x: lerp(kh[0], W / 2, b), y: lerp(kh[1], H / 2, a), w: lerp(9.5 * SEC.k * 1.05, W + 4, b), h: lerp(9.5 * SEC.k * 2.6, H + 4, a), fill: P.paper }); } });
  worlds.push([8, P.orange]);
  // the names
  const tag = (str, y, t0, t1, col, order) => { const s = line(str, 58, 60, y, { col, order, weight: 620, ls: -0.015 }); acts.push((t) => { s.visible = within(t, t0, t1); if (s.visible) { s.el.style.clipPath = `inset(0 ${(100 * (1 - prog(t, t0, 0.16, E.out3))).toFixed(1)}% 0 0)`; } }); return s; };
  K.tag = tag; tag('Your AI agents', 318, 0, 1, P.orange, 31); tag('Investigator', 318, 2, 4, P.orange, 212); tag('Fixer', 440, 4, TH, P.white, 341); tag('Reviewer', 400, 6, 8, P.orange, 441); tag('Security', 318, 8, 10, P.ink, 541);
  return { NAMES };
};
