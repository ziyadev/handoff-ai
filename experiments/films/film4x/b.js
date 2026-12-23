// Bars 6 to 9: QA, Test writer, Release, Handoff.
export const scenesB = (K) => { const { stage, F, acts, worlds, W, H, P, pop, within, q24, rot, hop, line, slam, actor, poly, akey, wave, clamp, lerp, E, prog, ring, h } = K; const { PI, sin, cos, max, min, floor, exp } = Math;
  const cue = (t, kind, s = 0.6, x = 0.5, extra = {}) => stage.cue(t, kind, s, x, extra);
  const pl = (t, pts) => { if (t <= pts[0][0]) { return pts[0][1] - (pts[0][0] - t); } for (let i = 1; i < pts.length; i++) { if (t <= pts[i][0]) { const u = (t - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]); return lerp(pts[i - 1][1], pts[i][1], u); } } return pts.at(-1)[1] + (t - pts.at(-1)[0]); };

  // ================================================================ 6. QA: "Presses everything. Twice." Every press presses the whole picture: the type flattens and the world flips.
  const HITS = [10.5]; const TWALL = 10.75; const QA = actor('qa', 1040, { first: 'working', order: 630 }); const QC = [540, 1290];
  const p1 = line('Presses', 186, 56, 500, { order: 640 }); const p2 = line('everything.', 186, 56, 710, { order: 640 }); const p3 = line('Twice.', 330, W / 2, 1075, { order: 668, col: P.white, ax: 0.5 }); const band = F.box({ order: 666 });
  const qtau = (t) => max(0, pl(t, HITS.map((ht, i) => [ht, 0.405 + 1.5 * i]))); const dark = (t) => { let n = 0; for (const ht of HITS) { if (t >= ht) { n++; } } return n % 2 === 1; };
  cue(10, 'stamp', 0.8, 0.3); cue(11.5, 'stamp', 1, 0.5); HITS.forEach((ht, i) => { cue(ht, 'press', i % 2 ? 1 : 0.85, 0.5); worlds.push([ht, i % 2 ? P.paper : P.ink]); });
  acts.push((tr) => { const t = floor(tr * 60 + 1e-6) / 60; const on = within(t, 10, TWALL); QA.s.visible = on; slam(p1, t, 10, TWALL, 0.08); slam(p2, t, 10, TWALL, 0.08); if (!on) { return; }
    const dk = dark(t); const ink = dk ? P.paper : P.ink; QA.tint(ink, P.orange); QA.draw(qtau(t)); let k = 0; for (const ht of HITS) { const d = t - ht; if (d >= 0) { k = max(k, exp(-d * 16)); } else if (d > -0.05) { k = max(k, 1 + d / 0.05); } }
    const b0 = 0.85 + 0.15 * pop(t, 10, 3.6, 0.5); const sy = b0 * (1 - 0.06 * k); QA.s.scale = [b0 * (1 + 0.04 * k), sy]; QA.s.pos = [QC[0], QC[1] + 40 * QA.k - 40 * QA.k * sy, 0];
    for (const s of [p1, p2]) { s.col(ink); if (s.visible) { const b = Array.isArray(s.scale) ? s.scale[0] : s.scale; s.scale = [b * (1 + 0.035 * k), b * (1 - 0.62 * k)]; } } });
  worlds.push([10, P.paper]); worlds.push([TWALL, P.paper]); worlds.push([12, P.ink]);
  // the wall of devices: every one is hammered, flips to dark, and is hammered again. Twice.
  const COLS = 4; const ROWS = 6; const CW = W / COLS; const RH = H / ROWS; const SLOT = [2, 0, 3, 1, 1, 3, 0, 2, 3, 1, 2, 0, 0, 2, 1, 3, 1, 0, 3, 2, 2, 3, 0, 1];
  const DEV = SLOT.map((sl, i) => { const kind = (i + floor(i / COLS)) % 3; const d = { kind, x: (i % COLS + 0.5) * CW, y: (floor(i / COLS) + 0.5) * RH, t1: 10.875 + sl * 0.125, tap: F.box({ order: 654 }), t2: 11.5 + sl * 0.125, f: F.box({ order: 650 }), sc: F.box({ order: 651 }), bt: F.box({ order: 652 }), c1: F.box({ order: 653 }), c2: F.box({ order: 653 }), base: kind === 2 ? F.box({ order: 650 }) : null, turn: kind !== 2 && i % 5 === 1, wide: kind !== 2 && i % 4 === 2, lap: kind === 2 };
    const [w, hh, r] = [[150, 262, 30], [214, 268, 26], [226, 156, 18]][kind]; d.w = w; d.h = hh; d.r = r; return d; });
  [0, 1, 2, 3].forEach((sl) => { cue(10.875 + sl * 0.125, 'press', 0.7, 0.2 + sl * 0.2); cue(11.5 + sl * 0.125, 'pop', 0.8, 0.2 + sl * 0.2); }); cue(12, 'press', 1, 0.5);
  acts.push((t) => { const on = within(t, TWALL, 12); band.visible = false; slam(p3, t, 11.5, 12, 0.12); for (const d of DEV) { d.f.visible = d.sc.visible = d.bt.visible = d.c1.visible = d.c2.visible = d.tap.visible = false; if (d.base) { d.base.visible = false; } } if (!on) { return; }
    if (t >= 11.5) { const bh = 400 * min(1, pop(t, 11.5, 5, 0.6)); band.put({ x: W / 2, y: 960, w: W + 8, h: bh, fill: P.orange }); }
    for (const d of DEV) { const en = pop(t, TWALL + (d.t1 - 10.875) * 0.1, 5, 0.6); const ph = d.x * 0.013 + d.y * 0.007; const h1 = t >= d.t1; const h2 = t >= d.t2; let k = 0; for (const ht of [d.t1, d.t2, 12]) { const dd = t - ht; if (dd >= 0) { k = max(k, exp(-dd * 14)); } else if (dd > -0.04) { k = max(k, 1 + dd / 0.04); } }
      const rotv = d.lap ? 0 : (d.turn && h1 ? 90 * min(1, pop(t, d.t1, 5, 0.55)) : 0) + (h2 ? 9 * ring(t - d.t2, 5, 8) : 0) + 7 * sin(2 * PI * (t * 2.5 + ph)); const sq = 1 + 0.14 * sin(2 * PI * (t * 3 + ph * 1.7)); const sx = en * (d.lap ? 1 : sq) * (1 + 0.16 * k) * (d.wide && h2 ? 1 + 0.22 * min(1, pop(t, d.t2, 5, 0.5)) : 1); const sy = en * (d.lap ? 1 : 2 - sq) * (1 - 0.3 * k); for (const ht of [d.t1, d.t2]) { const dd = ht - t; if (dd > 0 && dd < 0.14) { d.tap.put({ x: d.x + 30 * dd / 0.14, y: d.y - 520 * dd / 0.14, w: 44, h: 80, r: 22, fill: P.orange, rot: -4 }); } } const y = d.y + 0.15 * d.h * k;
      d.f.put({ x: d.x, y, w: d.w, h: d.h, r: d.r, fill: P.ink, rot: rotv, scale: [sx, sy] }); if (!h1) { d.sc.put({ x: d.x, y, w: d.w - 22, h: d.h - 22, r: d.r - 10, fill: P.paper, rot: rotv, scale: [sx, sy] }); }
      if (d.base) { d.base.put({ x: d.x, y: y + (d.h / 2 + 14) * sy, w: d.w + 48, h: 22, r: 8, fill: P.ink, scale: [sx, 1] }); }
      if (!h2) { d.bt.put({ x: d.x, y: y + (d.kind === 2 ? 0 : d.h * 0.2) * sy, w: d.w * 0.5, h: 34, r: 17, fill: P.orange, rot: rotv, scale: [sx * (1 - 0.3 * k), sy] }); } else { const c = pop(t, d.t2, 5, 0.45); d.c1.put({ x: d.x - 22 * c, y: y + 14 * c, w: 50 * c, h: 20 * c, r: 10, fill: P.orange, rot: 45 }); d.c2.put({ x: d.x + 20 * c, y: y - 4 * c, w: 96 * c, h: 20 * c, r: 10, fill: P.orange, rot: -52 }); } } });
  worlds.sort((a, b) => a[0] - b[0]);

  // ================================================================ 7. ink. Test writer: "Makes sure it stays fixed." Each bubble that reaches a loose letter sets it.
  const TW = actor('tests', 1000, { first: 'working', ink: P.paper, dab: P.orange, order: 730 }); const TWC = [540, 1530]; const k1 = line('Makes sure', 190, 56, 500, { col: P.paper, order: 740 }); const k2 = line('it stays', 190, 56, 712, { col: P.paper, order: 740 });
  const k3 = line('fixed.', 300, 56, 1010, { col: P.paper, order: 740 }); for (const sp of k3.spans) { sp.style.display = 'inline-block'; sp.style.transformOrigin = '50% 78%'; }
  const TB = k3.spans.map((_, i) => 12.5 + i / 6); const bub = TB.map(() => F.box({ order: 735 })); const extra = [0, 1, 2, 3, 4, 5, 6, 7].map(() => F.box({ order: 735 })); const flood = poly(790, P.orange); const TF = 13.5;
  cue(12.02, 'stamp', 0.8, 0.4); TB.forEach((tb, i) => { cue(tb, 'pop', 0.7, 0.2 + i * 0.1); }); cue(14, 'swell', 0.9, 0.5, { dur: 0.6 }); cue(13.75, 'whoosh', 0.8, 0.5, { dur: 0.5 });
  let fxKey = '';
  acts.push((t) => { const on = within(t, 12, 14); TW.s.visible = on; flood.visible = false; for (const b of [...bub, ...extra]) { b.visible = false; } slam(k1, t, 12, 14, 0.08); slam(k2, t, 12, 14, 0.08); k3.visible = on; if (!on) { return; }
    const tau = t - 12 + 0.3; TW.draw(tau); TW.place([50, 50], TWC, 0, 0.8 + 0.2 * pop(t, 12, 3.6, 0.5)); const tq = q24(tau); const a = akey((tq / 1.8) % 1, [[0, 0], [0.18, 17], [0.42, -15], [0.62, 9], [0.8, -4], [1, 0]]); const mouth = TW.pt(...rot([0, -40], a).map((v, i) => v + [50, 14][i]));
    const key3 = TB.map((tb, i) => { if (t >= tb) { return `1,${(1 + 0.3 * ring(t - tb, 4, 9)).toFixed(3)}`; } const w = [-13, 9, -7, 12, -10, 8][i] * sin(2 * PI * (t * 1.7 + i * 0.37)) + [-9, 7, 10, -8, 6, 0][i]; return `0,${w.toFixed(2)},${(10 * sin(2 * PI * (t * 1.3 + i * 0.21))).toFixed(1)}`; }).join('|');
    if (key3 !== fxKey) { fxKey = key3; k3.spans.forEach((sp, i) => { if (t >= TB[i]) { sp.style.color = P.orange; sp.style.transform = `scale(${1 + 0.3 * ring(t - TB[i], 4, 9)})`; } else { const [, w, y] = key3.split('|')[i].split(','); sp.style.color = P.paper; sp.style.transform = `translateY(${y}px) rotate(${w}deg)`; } }); }
    bub.forEach((b, i) => { const t0 = TB[i] - 0.34; if (!within(t, t0, TB[i])) { return; } const u = (t - t0) / 0.34; const to = [56 + (k3.xAt(i) + k3.xAt(i + 1)) / 2, 1010 + (i === 5 ? 10 : 34)]; const x = lerp(mouth[0], to[0], E.out2(u)) + 30 * sin(u * PI * 2 + i); const y = lerp(mouth[1], to[1], u); const r = lerp(16, 34, u); b.put({ x, y, w: 2 * r, h: 2 * r, r: 2 * r, fill: P.orange }); });
    extra.forEach((b, i) => { const t0 = 13.36 + i * 0.045; const u = (t - t0) / 0.4; if (u < 0 || u > 1) { return; } const r = lerp(14, 44 + (i % 3) * 14, u); b.put({ x: mouth[0] + (i - 3.5) * 46 * u * 2 + 20 * sin(u * 7 + i), y: mouth[1] - 520 * u * (0.6 + (i % 4) * 0.13), w: 2 * r, h: 2 * r, r: 2 * r, fill: P.orange }); });
    if (t >= TF) { const lv = lerp(H + 70, -90, prog(t, TF, 0.5, E.in2)); const pts = [[W + 4, H + 4], [-4, H + 4]]; for (let x = -4; x <= W + 40; x += 36) { pts.push([x, lv + 34 * sin((x / 520) * 2 * PI + t * 22) + 14 * sin((x / 190) * 2 * PI - t * 31)]); } flood.shape(pts); } });

  // ================================================================ 8. orange. Release: "Waits for your yes." The yes drops aboard and the boat takes it away; its sail is the next world.
  const REL = actor('release', 1000, { first: 'working', ink: P.ink, dab: P.white, order: 830, dabOn: () => false }); const RC = [530, 1230]; const w1 = line('Waits for', 200, 56, 500, { col: P.white, order: 840 }); const w2 = line('your', 200, 56, 722, { col: P.white, order: 840 });
  const YS = 176; const yes = line('yes.', YS, 0, 0, { col: P.white, order: 845 }); const YX = 56 + w2.cw + 52; const SY = 200 / YS;
  const waveEl = h('div'); const wv = stage.sheet(waveEl, { w: W, h: 200, space: 'screen', order: 836, pos: [W / 2, 1560, 0], visible: false }); let wk = -1;
  cue(14.02, 'stamp', 0.8, 0.4); cue(14.1, 'boat', 0.8, 0.5, { dur: 1.3 }); cue(15.5, 'tick', 0.6, 0.6); cue(15.74, 'land', 0.8, 0.6); cue(15.97, 'whoosh', 1, 0.6, { dur: 0.35 }); const TD = 15.5; const TL = 15.74; const TG = 15.86;
  acts.push((t) => { const on = within(t, 14, 16); REL.s.visible = on; wv.visible = on; slam(w1, t, 14, TG, 0.08); slam(w2, t, 14, TG, 0.08); yes.visible = on; if (!on) { return; }
    const tau = t - 14; REL.draw(tau); const tq = q24(tau); const u = (tq / 2) % 1; const a = 7 * wave(u); const by = 2.4 * wave(u, 0.2); const g = prog(t, TG, 16 - TG, E.in3); const sc = lerp(1, 13, g) * (0.8 + 0.2 * pop(t, 14, 3.4, 0.55)); const dip = 16 * ring(t - TL, 2.2, 5);
    const anchor = [lerp(RC[0] + (42 - 50) * REL.k, W / 2, g) - 36 * sin(PI * clamp((t - 15.8) / 0.12)) * (t < TG + 0.03 ? 1 : 0), lerp(RC[1] + (41 - 50) * REL.k, H / 2, g) + dip]; REL.place([42, 41], anchor, 0, sc);
    // the word: in the line, then on deck, moving with the hull
    const fr = rot([56 - 50, 67.2 - 84], a); const deck = REL.pt(50 + fr[0], 84 + by + fr[1]); const home = [YX, 722];
    if (t < TD) { yes.pos = [home[0], home[1], 0]; yes.rot = [0, 0, 0]; yes.scale = SY * (1 + 0.08 * ring(t - 14 + 0.055, 3.2, 9) * 1.6); } else if (t < TL) { const v = (t - TD) / (TL - TD); yes.pos = [lerp(home[0], deck[0], E.io2(v)), lerp(home[1], deck[1], v * v) - 60 * sin(PI * v) * (1 - v), 0]; yes.rot = [0, 0, lerp(0, a, v) - 8 * sin(PI * v)]; yes.scale = lerp(SY, 1, v); }
    else { const s2 = sc; yes.pos = [deck[0], deck[1], 0]; yes.rot = [0, 0, a]; yes.scale = [s2 * (1 + 0.12 * max(0, ring(t - TL, 3, 8))), s2 * (1 - 0.2 * max(0, ring(t - TL, 3, 8)))]; }
    const kk = floor(t * 30); if (kk !== wk) { wk = kk; let d = ''; for (let x = -20; x <= W + 20; x += 20) { d += `${x === -20 ? 'M' : 'L'}${x} ${(100 + 15 * sin((x / 360) * 2 * PI - t * 3.2) + 6 * sin((x / 150) * 2 * PI + t * 4.4)).toFixed(1)}`; } waveEl.innerHTML = `<svg width="${W}" height="200" style="display:block;overflow:visible"><path d="${d}" fill="none" stroke="${P.white}" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/></svg>`; }
    wv.pos = [W / 2 + (anchor[0] - (RC[0] - 8 * REL.k)) * 0, lerp(1560, 1560 + 2600, g), 0]; });
  worlds.push([14, P.orange]);

  // ================================================================ 9. ink. Handoff: "Knows who's next." It juggles the dab on the beat and throws it to the word.
  const HO = actor('handoff', 1000, { first: 'working', ink: P.paper, dab: P.orange, order: 930, dabOn: (tau) => tau < 1.17 * 1.5 }); const HC = [540, 1370]; const T9 = 16.17;
  const h1 = line('Knows', 210, 56, 470, { col: P.paper, order: 940 }); const h2 = line('who\u2019s', 210, 56, 690, { col: P.paper, order: 940 }); const h3 = line('next', 210, 56, 910, { col: P.paper, order: 940 }); const R9 = 36; const STOP9 = [56 + h3.cw + 24 + R9, 910 - R9]; const ball9 = F.box({ order: 945 });
  cue(16.02, 'impact', 0.7, 0.5); cue(16.5, 'dab_catch', 0.8, 0.6); cue(16.5, 'stamp', 0.6, 0.3); cue(17, 'dab_catch', 0.8, 0.4); cue(17, 'stamp', 0.6, 0.3); cue(17.34, 'dab_throw', 0.9, 0.5); cue(17.5, 'dab_land', 1, 0.6);
  const TT = T9 + 1.17; const END9 = 18;
  acts.push((t) => { const on = within(t, 16, END9); HO.s.visible = on; ball9.visible = false; slam(h1, t, 16, END9, 0.08); slam(h2, t, 16.5, END9, 0.08); slam(h3, t, 17, END9, 0.08); if (!on) { return; }
    const tau = min(max(0, (t - T9) * 1.5), 1.17 * 1.5 + 0.3); HO.draw(tau); HO.place([50, 50], HC, 0, (0.8 + 0.2 * pop(t, 16, 3.4, 0.55)) * (1 + 0.03 * ring(t - 16.5, 3, 8) + 0.03 * ring(t - 17, 3, 8)));
    if (t >= TT) { const d = HO.a.pose((TT - T9) * 1.5 - 0.02).d?.[0] ?? { x: 50, y: 50, r: 12.5 }; const from = HO.pt(d.x, d.y); const r0 = d.r * HO.k; if (t < 17.5) { const p = hop(t, TT, 17.5, from, STOP9, 150); const r = lerp(r0, R9, prog(t, TT, 17.5 - TT, E.in2)); ball9.put({ x: p[0], y: p[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.orange }); }
      else { const r = R9 * (1 + 0.6 * max(0, ring(t - 17.5, 4, 9))); ball9.put({ x: STOP9[0], y: STOP9[1], w: 2 * r, h: 2 * r, r: 2 * r, fill: P.orange }); } } });
  worlds.push([16, P.ink]); worlds.sort((a, b) => a[0] - b[0]);
  K.tag('QA', 318, 10, 10.75, P.orange, 641); K.tag('Test writer', 318, 12, 14, P.orange, 741); K.tag('Release', 318, 14, TG, P.ink, 841); K.tag('Handoff', 290, 16, END9, P.orange, 941);
  return { STOP9, R9 };
};
