  // ================================================================ 3. orange: the message becomes the ball Handoff catches, and splits
  const HO = F.av('handoff', { size: 600, order: 220, ink: P.ink, dab: P.white, dabOn: (t) => t >= T.catch }); const HC = [W / 2, 450]; HO.s.pos = [HC[0], HC[1], 0]; HO.s.scale = 1; const HD = HO.dab(T.catch);
  HO.go('working', T.catch + 0.25); HO.go('idle', T.split - 0.15);
  const ball = F.box({ order: 230 }); stage.cue(T.send + 0.16, 'land', 0.6, 0.5); stage.cue(T.ball + 0.1, 'pop', 0.7, 0.5); stage.cue(T.catch, 'dab_catch', 0.9, 0.5);
  say(`يلتقطها ${LTR('Handoff')}.`, T.catch, T.split - 0.08, { col: P.white, x: W / 2, y: 920, size: 150, anchor: [0.5, 0.5], order: 240 }); say('ويوزّع العمل.', T.split, T.roll - 0.05, { col: P.white, x: W / 2, y: 920, size: 150, anchor: [0.5, 0.5], order: 240 });
  const names = ['investigator', 'fixer', 'qa', 'release']; const X = [1280, 920, 560, 200]; const ROW = 440; const SZ = 300; const HX = 1680;
  const AG = names.map((n, i) => { const land = T.split + 0.45 + i * 0.3; const a = F.av(n, { size: 300, order: 221 + i, ink: P.ink, dab: P.white, x: X[i] / W, dabOn: (t) => t >= land }); a.k = 1; a.land = land; a.s.pos = [X[i], ROW, 0]; a.s.scale = 1; a.D = a.dab(land);
    a.go('working', T.split + 1.8); stage.cue(land - 0.36, 'dab_throw', 0.6, 0.2); stage.cue(land, 'dab_land', 0.7, X[i] / W); return a; });
  const balls = names.map(() => F.box({ order: 231 }));
  for (const [nm, x, tn] of [['Handoff', HX, T.split + 0.4], ['المحقّق', X[0], AG[0].land], ['المُصلِح', X[1], AG[1].land], ['الفاحص', X[2], AG[2].land], ['الإطلاق', X[3], AG[3].land]]) { say(nm, tn + 0.08, T.roll - 0.02, { col: P.ink, x, y: 668, size: 50, anchor: [0.5, 0.5], order: 240, latin: nm === 'Handoff' }); }
  acts.push((t) => {
    const bOn = within(t, T.ball + 0.12, T.catch); if (bOn) { const u = prog(t, T.ball + 0.12, T.catch - T.ball - 0.12); const p = hop(t, T.ball + 0.12, T.catch, [W / 2, 380], [HD.x, HD.y], 190); const r = HD.r * lerp(0.5, 1, E.out3(u)); ball.put({ x: p[0], y: p[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); } else { ball.visible = false; }
    const hv = within(t, T.catch - 0.2, T.roll + 0.3); HO.s.visible = hv; if (hv) { HO.draw(t); const m = prog(t, T.split, 0.42, E.io4); const kk = lerp(1, SZ / 600, m) * (0.55 + 0.45 * pop(t, T.catch - 0.2, 3, 0.5)) * (1 + 0.05 * ring(t - T.catch, 3, 7)) * (1 + 0.07 * ring(t - T.split - 1.8, 3, 7));
      HO.s.pos = [lerp(HC[0], HX, m), lerp(HC[1], ROW, m), 0]; HO.s.scale = kk; }
    AG.forEach((a, i) => { const on = t >= a.land - 0.06 && t < T.roll + 0.3; a.s.visible = on; const tb = a.land - 0.36; const bo = within(t, tb, a.land);
      if (bo) { const from = HO.dab(tb) ?? { x: HX, y: ROW, r: 30 }; const p = hop(t, tb, a.land, [from.x, from.y], [a.D.x, a.D.y], 170 + i * 36); const r = lerp(from.r, a.D.r, prog(t, tb, 0.36)); balls[i].put({ x: p[0], y: p[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.white }); } else { balls[i].visible = false; }
      if (on) { a.draw(t); const tv = T.split + 1.8 + i * 0.08; a.s.scale = (0.5 + 0.5 * pop(t, a.land - 0.06, 3.4, 0.5)) * (1 + 0.09 * ring(t - tv, 2.6, 6)); a.s.pos = [X[i], ROW - 22 * max(0, ring(t - tv, 1.6, 5)), 0]; } }); });

  // ================================================================ 3b. roll call: each agent takes the whole screen for two beats, in its own colour
  const RC = [['handoff', 'Handoff', 'يقود.', P.orange, [0, 1]], ['investigator', 'المحقّق', 'يكتشف.', P.ink, [-1, 0]], ['fixer', 'المُصلِح', 'يُصلح.', P.paper, [0, 1]], ['qa', 'الفاحص', 'يختبر.', P.ink, [1, 0]], ['release', 'الإطلاق', 'يُطلق.', P.orange, [-1, 0]]]; const tr = (i) => T.roll + 1.2 * i;
  const roll = RC.map(([n, nm, vb, colr, dir], i) => { const left = i % 2 === 1; const onInk = colr === P.ink; const fg = colr === P.orange ? P.white : (onInk ? P.paper : P.ink); const acc = colr === P.orange ? P.ink : P.orange;
    const panel = F.box({ order: 400 + i * 10 }); const a = F.av(n, { size: 880, order: 402 + i * 10, ink: onInk ? P.paper : P.ink, dab: colr === P.orange ? P.white : P.orange, x: left ? 0.25 : 0.75 }); a.go('working', tr(i) + 0.3); a.s.visible = false;
    const w = AT(vb, { size: 270, col: fg, order: 403 + i * 10, anchor: [left ? 1 : 0, 0.5], visible: false }); const l = (nm === 'Handoff' ? F.text : AT)(nm, { size: 70, col: acc, order: 403 + i * 10, anchor: [left ? 1 : 0, 0.5], visible: false });
    stage.cue(tr(i), 'whoosh', 0.6, 0.5, { dur: 0.3 }); stage.cue(tr(i) + 0.2, 'stamp', 0.8, left ? 0.7 : 0.3); return { panel, a, w, l, left, colr, dir }; });
  acts.push((t) => { roll.forEach((r, i) => { const t0 = tr(i); const t1 = i < 4 ? tr(i + 1) + 0.34 : T.inv + 0.32; r.panel.visible = r.a.s.visible = r.w.visible = r.l.visible = false; if (!within(t, t0, t1)) { return; }
    const e = 1 - prog(t, t0, 0.3, E.out4); const out = i === 4 ? prog(t, T.inv, 0.3, E.in3) : 0; const ox = r.dir[0] * e * (W + 40) + out * (W + 300); const oy = r.dir[1] * e * (H + 40);
    r.panel.put({ x: W / 2 + ox, y: H / 2 + oy, w: W + 8, h: H + 8, fill: r.colr, visible: !(i === 4 && t >= T.inv) });
    r.a.draw(t); r.a.s.visible = true; r.a.s.pos = [(r.left ? 420 : 1500) + ox, 560 + oy, 0]; r.a.s.scale = 1 + 0.05 * ring(t - t0 - 0.25, 3, 7);
    const wx = r.left ? 1820 : 100; const k = lerp(0.86, 1, prog(t, t0 + 0.1, 0.24, E.out4)); r.w.visible = r.l.visible = true; r.w.pos = [wx + ox, 640 + oy, 0]; r.w.scale = k; r.l.pos = [wx + ox + (r.left ? -18 : 18), 400 + oy, 0]; }); });

  // ================================================================ 4. Investigator alone; its lens is the way into the code
  const INV = F.av('investigator', { size: 640, order: 221, ink: P.ink, dab: P.white, x: 0.3, dabOn: (t) => t < T.pupil }); INV.go('working', T.inv + 0.5); INV.s.visible = false;
  const U = 640 / 116; const LR = 26.6; const HS = 1.3; const IH = [530, 600];
  say('المحقّق', T.inv + 0.3, T.zoom + 0.2, { col: P.white, size: 150, y: 300, order: 240 }); say('يبحث عن', T.inv + 0.4, T.zoom + 0.23, { col: P.white, size: 150, y: 500, order: 240 }); say('السبب.', T.inv + 0.5, T.zoom + 0.26, { col: P.white, size: 150, y: 700, order: 240 }); stage.cue(T.inv + 0.1, 'stamp', 0.7, 0.3);
  const lensU = (A, t) => { const d = A.a.pose(t).d?.[0] ?? { x: 43, y: 42 }; return [43 + (d.x - 43) * 5, 41 + (d.y - 42) * 5]; };
  const pupil = F.box({ order: 219 }); const bars = [0, 1, 2].map(() => F.box({ order: 219 })); const BW = [0.8, 1.04, 0.56]; stage.cue(T.pupil, 'lens', 0.8, 0.5, { dur: 0.7 }); stage.cue(T.code, 'whoosh', 1, 0.5, { dur: 0.6 });
  acts.push((t) => { if (!within(t, T.inv + 0.18, T.code)) { INV.s.visible = pupil.visible = false; for (const b of bars) { b.visible = false; } return; } INV.s.visible = true; INV.draw(t); const u = prog(t, T.zoom, T.code - T.zoom, E.in3); const Z = HS * pop(t, T.inv + 0.18, 3, 0.55) * Math.exp(Math.log(9) * u);
    const lu = lensU(INV, t); const lc0 = [IH[0] + (lu[0] - 50) * U * Z, IH[1] + (lu[1] - 50) * U * Z]; const tg = mix(lc0, [W / 2, H / 2], E.io2(prog(t, T.zoom, T.code - T.zoom)));
    INV.s.scale = Z; INV.s.pos = u > 0 ? [tg[0] - (lu[0] - 50) * U * Z, tg[1] - (lu[1] - 50) * U * Z, 0] : [IH[0], IH[1], 0];
    const pr = lerp(15 * U, LR * U, prog(t, T.pupil, 0.3, E.out3)) * Z; const pc = u > 0 ? tg : lc0; pupil.put({ x: pc[0], y: pc[1], w: 2 * pr, h: 2 * pr, r: 2 * pr, fill: P.ink, visible: t >= T.pupil });
    bars.forEach((b, i) => { const g = pop(t, T.pupil + 0.22 + i * 0.1, 3.4, 0.6); const q = LR * U * Z; b.put({ x: pc[0] + q * 0.52 - (q * BW[i] * g) / 2, y: pc[1] + (i - 1) * q * 0.36, w: q * BW[i] * g, h: q * 0.15, r: 99, fill: i === 1 ? P.orange : P.paper, visible: t >= T.pupil + 0.22 + i * 0.1 && t < T.code }); }); });
  worlds.push([T.code, P.ink]);
