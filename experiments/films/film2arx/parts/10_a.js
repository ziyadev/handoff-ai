
  // ================================================================ 1. paper: two giant lines; the caret wipes them away, leaves ink, and the composer stretches out of the caret
  const HA = AT('تكتب', { size: 250, pos: [W - 110, 380, 0], order: 20 }); const HB = AT('جملة واحدة.', { size: 250, pos: [W - 110, 680, 0], order: 20 }); const ty1 = typist(HB.plain, { t0: 0.22, t1: 0.92, seed: 3, stage, x: 0.4 });
  const caret = F.box({ order: 40 }); const inkW = F.box({ order: 12 }); stage.cue(0.04, 'stamp', 0.7, 0.1); stage.cue(T.wipe + 0.1, 'whoosh', 0.7, 0.5, { dur: 0.4 });
  // the composer, film version: one white shape, one sentence, one black round send button
  const LN = ['زر الدفع', 'لا يعمل', 'على هاتفي']; const CSZ = 165; const LHT = 232; const PX0 = 60; const PW = 1800; const PADL = 84; const PADT = 66; const BB = 240; const BPAD = 56; const TX0 = PX0 + PADL; const CY = 540;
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

