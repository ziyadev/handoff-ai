// Film 3, scenes C to the end card.
import { clamp, lerp, E, prog, spring, ring, key, rng } from '../studio/studio.js';
import { W, H, K, SIL, EMB, EMB2, OR, CR, DIM, DUSK, mw, T, clip, circ, rect, poly, grp, cam, throwShadow, actor, envelope, n1 } from './lib.js';

const { PI, sin, cos, max, min, floor, hypot, atan2, exp, log } = Math;
const PAPER = '#F5F3EF'; const INK = '#1C1B19'; const QUIET = '#8A867E'; const LIGHT = '#F28A66'; const PEACH = '#F7CDBB'; const SHADE = '#DDD8CF'; const NSKY = '#151211'; const RIM = '#3F3A35';
const line = (a, b, w, col) => `<line x1="${n1(a[0])}" y1="${n1(a[1])}" x2="${n1(b[0])}" y2="${n1(b[1])}" stroke="${col}" stroke-width="${w}" stroke-linecap="round"/>`;
const arcTop = (y, bulge, fill) => `<path d="M-10 ${n1(y)}Q960 ${n1(y - bulge)} 1930 ${n1(y)}V1100H-10Z" fill="${fill}"/>`;

export const sceneLate = (X) => { const { stage, add, cue, pop, on } = X;
  // ---------------------------------------------------------------- the city
  const city = (() => { const r = rng(5); const B = []; let x = -30; while (x < 1500) { const w = 120 + r() * 150; const hgt = x < 950 ? 300 + r() * 300 : 470 + r() * 290; B.push({ x, w, h: hgt }); x += w + (r() < 0.35 ? 16 : 0); } B.push({ x: 1540, w: 420, h: 900, big: true });
    const wins = []; for (const b of B) { if (b.big) { for (let i = 0; i < 2; i++) { for (let j = 0; j < 4; j++) { wins.push({ x: b.x + 50 + i * 180, y: H - b.h + 60 + j * 170, w: 136, h: 112, big: true, u: 0.1 + 0.11 * (j * 2 + i), row: j }); } } continue; }
      const cols = floor((b.w - 24) / 50); const rows = floor((b.h - 30) / 46); const ox = b.x + (b.w - (cols * 50 - 18)) / 2; for (let i = 0; i < cols; i++) { for (let j = 0; j < rows; j++) { const wx = ox + i * 50; const wy = H - b.h + 30 + j * 46; const u = r(); const cr = r() < 0.14; if (wx < 600 && wy > 500) { continue; } wins.push({ x: wx, y: wy, w: 32, h: 24, u, cr, row: j }); } } }
    // the one window that stays on: nearest to a chosen point
    let one = wins[0]; let best = 1e9; for (const w of wins) { const d = hypot(w.x - 1150, w.y - 640); if (!w.big && d < best) { best = d; one = w; } } one.one = true;
    const draw = (lit, sky = NSKY, pad = 0) => { let o = sky === 'none' ? '' : rect(-200, -400, W + 400, H + 800, sky); let wn = ''; for (const b of B) { o += rect(b.x - pad, H - b.h, b.w + 2 * pad, b.h + 400, K) + (sky === 'none' ? '' : rect(b.x, H - b.h, b.w, 5, RIM)); } for (const w of wins) { const c = lit(w); if (c) { wn += rect(w.x, w.y, w.w, w.h, c, w.big ? 8 : 3); if (w.big) { wn += envelope(w.x + w.w / 2, w.y + w.h / 2 + 4, 84, 0, { body: K, ink: c, seal: null, label: false }); } } } return { back: o, wins: wn, B }; };
    return { B, wins, one, draw }; })();
  const moon = circ(1410, 150, 80, CR) + circ(1376, 130, 74, NSKY);

  // ---------------------------------------------------------------- C. 7.0 - 12.0  nobody's awake. Well. Nobody human.
  { const A = actor(stage, 'handoff', 'idle', 0.25); A.go('thinking', 11.35); const o = { x: 430, y: 720, size: 600 }; cue(9.6, 'pop', 0.6, 0.25);
    add(7.0, 12.0, (t) => { const c = city.draw(() => null); const d = A.dab(t, o); const g = pop(t, 10.62, 1.5, 0.75); const z = 1 + 0.05 * prog(t, 7, 5, E.lin);
      let cap = ''; if (t < 9.6) { cap = T("Nobody's", 120, 250, 150, CR) + (t >= 7.72 ? T('awake.', 120 + mw("Nobody's ", 150), 250, 150, CR) : ''); } else if (t < 10.62) { cap = T('Well.', 120, 250, 150, CR); } else { cap = T('Nobody', 120, 250, 150, CR) + (t >= 10.84 ? T('human.', 120 + mw('Nobody ', 150), 250, 150, CR) : ''); }
      let av = ''; if (t >= 9.6) { const k = pop(t, 9.6, 3.4, 0.5); av = A.svg(t, { ...o, ink: SIL, dab: null }) + clip(circ(d.x, d.y, 560 * g), A.svg(t, { ...o, ink: DIM, dab: null })) + clip(circ(d.x, d.y, 360 * g), A.svg(t, { ...o, ink: CR, dab: null })) + circ(d.x, d.y, d.r * k, OR); }
      return cam(z, 1100, 700, c.back + moon, -30 * prog(t, 7, 5)) + av + cap; }); }

  // ---------------------------------------------------------------- D + E. 12.0 - 21.5  Handoff sees it, opens a thread; Investigator's torch follows it back
  { const A = actor(stage, 'handoff', 'thinking', 0.25); A.go('working', 12.2); A.go('waiting', 14.9); const oa = { x: 400, y: 520, size: 520 };
    const I = actor(stage, 'investigator', 'idle', 0.2); I.go('working', 16.05); const oi = { x: 330, y: 740, size: 500 };
    const r = rng(23); const pile = Array.from({ length: 9 }, (_, i) => ({ x: 1500 + (i ? (r() - 0.5) * 360 : 0), y: 960 - i * 50, rot: (r() - 0.5) * 30 })); const falls = Array.from({ length: 12 }, (_, i) => ({ t0: 11.4 + i * 0.42, x: 1500 + (r() - 0.5) * 300, r0: (r() - 0.5) * 200, r1: (r() - 0.5) * 30 }));
    cue(12.86, 'swell', 0.5, 0.4, { dur: 0.6 }); cue(14.1, 'stroke', 0.7, 0.5, { dur: 0.6 }); cue(15.9, 'whoosh', 0.7, 0.5, { dur: 0.8 }); cue(16.4, 'lens', 0.6, 0.3, { dur: 0.5 }); cue(17.5, 'lens', 0.5, 0.5, { dur: 0.9 }); cue(18.36, 'tick', 0.7, 0.7);
    const slot = { x: 1420, y: 200, w: 560 }; const hinge = [slot.x - slot.w / 2 - 20, slot.y]; const stream = Array.from({ length: 5 }, (_, i) => ({ ph: i / 5 + r() * 0.03, x: slot.x + (r() - 0.5) * 110, rot: (r() - 0.5) * 26, sp: 0 }));
    const dScene = (t) => { const d = A.dab(t, oa); const L = A.dab(13.5, oa); const R = 230 + 830 * pop(t, 12.86, 1.3, 0.8); let envs = ''; let blk = '';
      for (const p of pile) { envs += envelope(p.x, p.y, 380, p.rot); blk += envelope(p.x, p.y, 380, p.rot, { body: K, seal: null, label: false, flap: false }); }
      for (const f of falls) { const u = (t - f.t0) / 0.7; if (u <= 0 || u >= 1.6) { continue; } const g = min(u, 1) ** 2; const y = lerp(-200, 560, g) + max(0, u - 1) * 0; if (u < 1) { envs += envelope(f.x, y, 380, lerp(f.r0, f.r1, u)); } }
      const thr = t >= 14.08 ? line([d.x, d.y], [lerp(d.x, 2000, prog(t, 14.08, 0.7, E.io3)), d.y + 6], 12, OR) : '';
      let cap = ''; if (on(t, 12.2, 14.08)) { cap = T('Handoff', 120, 990, 130, CR) + (t >= 12.86 ? T('sees it.', 120 + mw('Handoff ', 130), 990, 130, CR) : ''); } else if (t >= 14.08) { cap = T('Opens', 120, 990, 130, CR) + (t >= 14.48 ? T('a thread.', 120 + mw('Opens ', 130), 990, 130, CR) : ''); }
      return circ(L.x, L.y, R * 1.3, EMB2) + circ(L.x, L.y, R, EMB) + clip(circ(L.x, L.y, R), throwShadow(blk, [L.x, L.y], 2.4, 110)) + thr + clip(circ(L.x, L.y, R * 1.3), envs) + A.lit(t, oa, 330, 520) + cap; };
    const eScene = (t, yThread) => { const d = I.dab(t, oi) ?? { x: oi.x, y: oi.y, r: 30 }; const tgt = key(t, [[16.82, [slot.x, 1010]], [18.25, [slot.x, slot.y + 30], E.io3], [18.95, [slot.x, slot.y + 30]], [19.55, [1600, 640], E.io3]]); const a = atan2(tgt[1] - d.y, tgt[0] - d.x); const len = 2600 * prog(t, 16.38, 0.35, E.out3); const ha = 0.27;
      const tri = (hw) => [[d.x, d.y], [d.x + cos(a - hw) * len, d.y + sin(a - hw) * len], [d.x + cos(a + hw) * len, d.y + sin(a + hw) * len]]; const beam = tri(ha);
      const inBeam = (x, y, m = 0.03) => { const dd = hypot(x - d.x, y - d.y); let da = atan2(y - d.y, x - d.x) - a; da = atan2(sin(da), cos(da)); return dd < len && Math.abs(da) < ha - m; };
      let envs = ''; let blk = ''; for (const s of stream) { const u = (t * 0.5 + s.ph) % 1; const y = slot.y + 40 + u * 1080; if (!inBeam(s.x, y)) { continue; } const e = [s.x, y, 250, s.rot + t * s.sp]; envs += envelope(...e, { label: false }); blk += envelope(...e, { body: K, seal: null, label: false, flap: false }); }
      const ba = 40; const bar = grp(`translate(${hinge[0]} ${hinge[1]}) rotate(${ba})`, rect(-30, -26, 640, 52, CR, 10) + circ(0, 0, 13, K)); const end = [hinge[0] + cos((ba * PI) / 180) * 590, hinge[1] + sin((ba * PI) / 180) * 590]; const sw = 4 * sin(t * 2.2);
      const tagOn = t >= 19.3 && inBeam(end[0], end[1] + 140, 0); const tk = pop(t, 19.34, 3, 0.5);
      const tag = tagOn ? grp(`translate(${n1(end[0])} ${n1(end[1])}) rotate(${n1(sw + 14 * (1 - tk))})`, line([0, 0], [0, 80], 7, CR) + rect(-200, 80, 400, 120, CR, 14) + T('TUESDAY', 0, 166, 74, K, { w: 800, a: 'middle', ls: 0.01 })) : '';
      const found = t >= 18.2; const slotS = rect(slot.x - slot.w / 2, slot.y - 10, slot.w, 20, OR, 4);
      const thr = line([-40, yThread], [d.x, d.y], 12, OR);
      let cap = ''; if (on(t, 16.82, 18.08)) { let x = 120; [['Follows', 16.82], ['it', 17.2], ['back.', 17.42]].forEach(([wd, tw]) => { if (t >= tw) { cap += T(wd, x, 240, 118, CR); } x += mw(`${wd} `, 118); }); } else if (t >= 18.08) { cap = T('One', 120, 240, 150, CR) + (t >= 18.36 ? T('line.', 120 + mw('One ', 150), 240, 150, CR) : ''); }
      return poly(beam, EMB2) + poly(tri(ha * 0.6), EMB) + clip(poly(beam), throwShadow(blk, [d.x, d.y], 1.7, 90) + bar + (found ? '' : slotS)) + (found ? slotS : '') + envs + tag + thr + I.lit(t, oi, 300, 470) + cap; };
    add(12.0, 21.5, (t) => { const u = prog(t, 15.5, 0.85, E.io3); const d = A.dab(t, oa); let s = ''; if (u < 1) { s += grp(`translate(${n1(-W * u)} 0)`, dScene(t)); } if (u > 0) { s += grp(`translate(${n1(W * (1 - u))} 0)`, eScene(t, d.y + 6)); } return s; }); }

  // ---------------------------------------------------------------- F G H. 21.5 - 29.0  a patch; sent back; a better one
  { const Fx = actor(stage, 'fixer', 'working', 0.3); Fx.go('done', 27.62); const R = actor(stage, 'reviewer', 'idle', 0.8); R.go('working', 23.5); R.go('error', 24.36); R.go('working', 26.2); R.go('done', 28.1);
    const bolt = [590, 330]; const slit = { x0: 610, x1: 1310, y: 330 }; const size = 500; const p0 = Fx.pose(23).d[0]; const c0 = [bolt[0] + (50 - p0.x) * size / 100, bolt[1] + (50 - p0.y) * size / 100];
    const ang = (t) => key(t, [[22.04, 42], [22.2, 24, E.out3], [22.32, 24], [22.48, 7, E.out3], [24.46, 7], [24.47, 7]]) + (t >= 24.46 ? 35 * spring(t - 24.46, 2.4, 0.3) : 0) + (t >= 26.6 ? key(t, [[26.6, 0], [26.78, -18, E.out3], [27.0, -18], [27.16, -32, E.out3], [27.32, -32], [27.46, -42, E.in3]]) : 0);
    const wr = (t) => key(t, [[22.0, 0], [22.04, -22, E.out2], [22.2, 0, E.out3], [22.3, -22], [22.32, -22], [22.48, 0, E.out3], [26.56, 0], [26.6, -22], [26.78, 0, E.out3], [26.96, -22], [27.0, -22], [27.16, 0, E.out3], [27.28, -22], [27.32, -22], [27.46, 0, E.in3]]);
    for (const tt of [22.04, 22.32, 26.6, 27.0, 27.32]) { cue(tt, 'wrench', 0.7, 0.3, { dur: 0.25 }); } cue(24.2, 'pop', 0.6, 0.6); cue(24.5, 'impact', 0.7, 0.5); cue(27.47, 'impact', 0.9, 0.5); cue(24.06, 'lens', 0.4, 0.6, { dur: 0.35 });
    const r = rng(31); const spawns = []; for (let tt = 20.6; tt < 27.3; tt += 0.21) { if (tt > 22.3 && tt < 24.5) { continue; } spawns.push({ t0: tt, x: 930 + r() * 250, rot: (r() - 0.5) * 60, sp: (r() - 0.5) * 120 }); } spawns.push({ t0: 24.14, x: 1255, rot: 20, sp: 60 });
    add(21.5, 29.0, (t) => { const a = ang(t); const ar = (a * PI) / 180; const cover = a < 0.6 ? 1e4 : 43 / sin(ar); const xs = min(slit.x1, bolt[0] + cover); const open = slit.x1 - xs;
      const cone = open > 2 ? poly([[xs, slit.y], [slit.x1, slit.y], [slit.x1 + 240, 885], [xs - 44 - open * 0.15, 885]], EMB) : ''; const slitS = open > 2 ? rect(xs, slit.y - 11, open, 22, OR) : '';
      let envs = ''; for (const s of spawns) { const u = t - s.t0; if (u <= 0 || u > 1.3) { continue; } const y = slit.y + 30 + 380 * u + 700 * u * u; envs += envelope(s.x, y, 220, s.rot + s.sp * u, { label: false }); }
      const w = wr(t); const wrd = (w * PI) / 180; const ent = 1 - pop(t, 21.3, 2.6, 0.8); const cx = bolt[0] + (c0[0] - bolt[0]) * cos(wrd) - (c0[1] - bolt[1]) * sin(wrd) - 900 * ent; const cy = bolt[1] + (c0[0] - bolt[0]) * sin(wrd) + (c0[1] - bolt[1]) * cos(wrd); const of = { x: cx, y: cy, size, rot: w };
      const fd = Fx.dab(t, of) ?? { x: bolt[0], y: bolt[1] }; const barOf = (col) => grp(`translate(${bolt[0]} ${bolt[1]}) rotate(${n1(a)})`, rect(-40, -32, 800, 64, col, 12));
      const orv = { x: 1600, y: 640, size: 420 }; const rv = pop(t, 23.4, 3, 0.6); const rd = R.dab(t, orv) ?? { x: orv.x, y: orv.y };
      const scanX = null;
      const bar = barOf(SIL) + clip(circ(fd.x, fd.y, 900) + (t >= 23.4 ? circ(rd.x, rd.y, 700 * rv) : ''), barOf(DIM)) + clip(circ(fd.x, fd.y, 430) + (scanX ? rect(scanX - 70, 0, 140, H) : ''), barOf(CR));
      const scan = scanX ? rect(scanX - 70, 0, 140, H, EMB2) : '';
      const thr = line([-40, 760], [fd.x, fd.y], 12, OR); const thr2 = t >= 23.4 ? `<path d="M${n1(bolt[0])} ${n1(bolt[1])}Q${n1((bolt[0] + rd.x) / 2)} ${n1((bolt[1] + rd.y) / 2 + 420)} ${n1(rd.x)} ${n1(rd.y)}" fill="none" stroke="${OR}" stroke-width="12" stroke-linecap="round" pathLength="1" stroke-dasharray="${prog(t, 23.4, 0.35, E.out3).toFixed(3)} 2"/>` : '';
      let cap = ''; const c1 = (wds, ts, sz = 112) => { let o = ''; let x = 120; wds.forEach((wd, i) => { if (t >= ts[i]) { o += T(wd, x, 1000, sz, CR); } x += mw(`${wd} `, sz); }); return o; };
      if (on(t, 21.5, 23.5)) { cap = c1(['Fixer', 'writes', 'a patch.'], [21.5, 22.04, 22.24]); } else if (on(t, 23.5, 26.2)) { cap = c1(['Reviewer', 'sends', 'it back.'], [23.5, 24.06, 24.26]); } else if (t >= 26.2) { cap = c1(['Fixer', 'writes', 'a better', 'one.'], [26.2, 26.6, 27.14, 27.48]); }
      return scan + cone + slitS + thr2 + bar + thr + circ(bolt[0], bolt[1], 0, K) + clip(rect(0, slit.y + 11, W, 885 - slit.y - 11), envs) + (t >= 23.4 ? R.lit(t, orv, 260 * rv, 420 * rv) : '') + Fx.lit(t, of, 300, 480) + cap; }); }

  // ---------------------------------------------------------------- I. 29.0 - 30.4  4:10
  { const S = 1150; const w4 = mw('4', S, 800, -0.04); const w10 = mw('10', S, 800, -0.04); const gap = 330; const base = 960; const nums = (fill, x2 = '') => T('4', 0, base, S, fill, { w: 800, ls: -0.04, x2 }) + T('10', w4 + gap, base, S, fill, { w: 800, ls: -0.04, x2 }); const L = [w4 + gap / 2, 520]; const total = w4 + gap + w10;
    
    add(29.0, 30.4, (t) => { const tx = lerp(140, W - total - 140, prog(t, 28.9, 1.6, E.io2)); const beat = 1 + 0.07 * ring((t * 2) % 1 / 2, 3, 9);
      return grp(`translate(${n1(tx)} 0)`, circ(L[0], L[1], 1000, EMB2) + circ(L[0], L[1], 700, EMB) + clip(circ(L[0], L[1], 1000), throwShadow(nums(K, `stroke="${K}" stroke-width="10"`), L, 2.2, 190)) + nums(SIL) + clip(circ(L[0], L[1], 1500), nums(DIM)) + clip(circ(L[0], L[1], 1060), nums(CR)) + circ(L[0], L[1] - 190, 82 * beat, OR) + circ(L[0], L[1] + 190, 82 * beat, OR)); }); }

  // ---------------------------------------------------------------- J + K. 30.4 - 40.0  the test: a city lights up and holds. Everything stops. One question waits.
  { const Q = actor(stage, 'qa', 'idle', 0.2); Q.go('working', 30.3); Q.go('paused', 33.95); const oq = { x: 300, y: 790, size: 500 }; const Rl = actor(stage, 'release', 'idle', 0.25); Rl.go('waiting', 38.3);
    const P = [30.5, 31, 31.5, 32, 32.5, 33, 33.5]; const Fk = [0.05, 0.14, 0.3, 0.52, 0.78, 1.01, 1.01]; for (const [i, p] of P.entries()) { cue(p, 'press', 0.6 + i * 0.05, 0.2); cue(p + 0.12, 'stamp', 0.4 + i * 0.05, 0.6); } cue(34.04, 'sub', 0.7, 0.5); cue(35.0, 'silence', 1, 0.5, { dur: 2 }); cue(38.54, 'pop', 0.6, 0.55);
    for (const w of city.wins) { w.d = hypot(w.x - oq.x, w.y - oq.y); let k = 0; while (Fk[k] < w.u) { k++; } w.ton = P[k] + w.d / 4200; }
    const one = city.one; const wc = [one.x + one.w / 2, one.y + one.h / 2]; const target = [1100, 560]; const SC = 1000 / one.w;
    add(30.4, 40.0, (t) => { const dark = t >= 34.04; const lastP = P.filter((p) => p <= t).at(-1) ?? -9; const flash = t - lastP < 0.07; const chase = on(t, 32.5, 34.04);
      const litf = (w) => { if (dark) { return w.one ? OR : null; } if (t < w.ton) { return null; } if (flash) { return CR; } if (chase && !w.big && (w.row + floor(t * 14)) % 5 === 0) { return null; } return w.cr || (t - w.ton < 0.08) ? CR : OR; };
      const c = city.draw(litf); const jolt = dark ? 0 : 12 * ring(t - lastP, 5, 9);
      const e = key(t, [[35, 0], [37.0, 0.14, E.lin], [38.5, 1, E.io2]]); const s = exp(log(SC) * e); const k2 = clamp((s - 1) / (SC - 1)); const dx = (target[0] - wc[0]) * k2; const dy = (target[1] - wc[1]) * k2;
      const br = 0.5 + 0.5 * sin((t - 34) * PI * 0.9); const halo = dark ? rect(one.x - 2.2 - br, one.y - 2.2 - br, one.w + 4.4 + 2 * br, one.h + 4.4 + 2 * br, EMB2, 2.6) + rect(one.x - 1 - 0.5 * br, one.y - 1 - 0.5 * br, one.w + 2 + br, one.h + 2 + br, EMB, 2) : '';
      // the question, drawn in the window's own units so the push-in carries it
      let q = ''; if (t >= 37.4) { const u = one.w / 1000; const px = (x, y) => [one.x + x * u, one.y + y * u]; const o0 = px(0, 0); const bp = pop(t, 38.54, 3.2, 0.55);
        q = grp(`translate(${o0[0].toFixed(3)} ${o0[1].toFixed(3)}) scale(${u.toFixed(5)})`, (t >= 37.62 ? T('Ship', 64, 196, 150, K) + (t >= 37.98 ? T('the fix?', 64 + mw('Ship ', 150), 196, 150, K) : '') : '')
          + (t >= 38.54 ? grp(`translate(500 400) scale(${bp.toFixed(3)} ${(2 - bp).toFixed(3)}) translate(-500 -400)`, rect(64, 300, 872, 200, K, 100) + circ(164, 400, 46, OR) + T('Approve', 250, 444, 124, CR)) : '') + (t >= 38.9 ? T('Deny', 500, 588, 62, DUSK, { a: 'middle', w: 600 }) : '')); }
      const ringR = (t - lastP) * 4200; const shock = !dark && t - lastP < 0.5 ? `<circle cx="${oq.x}" cy="${oq.y}" r="${n1(ringR)}" fill="none" stroke="${EMB}" stroke-width="${n1(90 * (1 - (t - lastP) / 0.5))}"/>` : '';
      const world = c.back + shock + c.wins + halo + rect(one.x, one.y, one.w, one.h, dark ? OR : litf(one) ?? K, 1.6) + q;
      const cap = on(t, 30.7, 33.58) ? T('The tests', 120, 240, 150, CR) + (t >= 31.2 ? T('pass.', 120 + mw('The tests ', 150), 240, 150, CR) : '') : on(t, 33.58, 35.0) ? T('Everything', 120, 240, 150, t >= 34.04 ? DIM : CR) + (t >= 34.04 ? T('stops.', 120 + mw('Everything ', 150), 240, 150, DIM) : '') : '';
      const qa = s < 1.6 ? grp(`translate(0 ${n1(jolt * 1.5)})`, dark ? Q.svg(t, { ...oq, ink: SIL, dab: null }) : Q.lit(t, oq, 330, 520)) : '';
      const orl = { x: 290, y: 600 + 700 * (1 - pop(t, 38.2, 2.2, 0.7)), size: 420 }; const rel = t >= 38.2 ? Rl.svg(t, { ...orl, ink: CR, dab: OR }) : '';
      return cam(s, wc[0], wc[1], grp(`translate(0 ${n1(jolt)})`, world) + (s < 1.6 ? '' : ''), dx, dy) + (s < 1.02 ? qa : cam(s, wc[0], wc[1], qa, dx, dy)) + cap + rel; }); }

  // ---------------------------------------------------------------- L. 40.0 - 48.2  seven thirty; coffee; one message; one button; the press; sunrise
  const HZ = 830; const crewX = [190, 440, 690, 940, 1190, 1440]; const CUPX = 1700; const AV = 240;
  const cast = (flat, x0, k) => `<g transform="translate(${n1(x0)} ${HZ}) matrix(1 0 ${(-((x0 - 960) / 800) * k).toFixed(3)} ${(-k).toFixed(3)} 0 0) translate(${n1(-x0)} ${-HZ})">${flat}</g>`;
  const cup = (x, y, s, col) => grp(`translate(${n1(x)} ${n1(y)}) scale(${s})`, `<path d="M-110 -210H110V-60Q110 0 50 0H-50Q-110 0 -110 -60Z" fill="${col}"/><path d="M100 -170H150Q200 -170 200 -120Q200 -70 150 -70H100" fill="none" stroke="${col}" stroke-width="34"/>`);
  const steam = (x, y, s, t, col) => { let d = ''; for (let i = 0; i <= 20; i++) { const u = i / 20; d += `${i ? 'L' : 'M'}${n1(x + s * 34 * sin(u * 5 - t * 2.2) * (0.3 + u))} ${n1(y - s * (240 + u * 250))}`; } return `<path d="${d}" fill="none" stroke="${col}" stroke-width="${n1(22 * s)}" stroke-linecap="round" stroke-linejoin="round"/>`; };
  { const Hd = actor(stage, 'handoff', 'question', 0.15); Hd.go('done', 47.1); const crew = ['investigator', 'fixer', 'reviewer', 'qa', 'release'].map((n, i) => { const a = actor(stage, n, 'working', (crewX[i + 1]) / W); a.go('done', 48.3 + i * 0.14); return a; });
    X.crew = crew;
    const S = 560; const w7 = mw('7', S, 800, -0.04); const w30 = mw('30', S, 800, -0.04); const gap = 160; const x0 = 880 - (w7 + gap + w30) / 2; const nb = 720;
    cue(42.14, 'land', 0.5, 0.85); cue(43.06, 'pop', 0.7, 0.4); cue(44.42, 'dab_throw', 0.6, 0.2); cue(44.62, 'dab_land', 0.7, 0.4); cue(47.0, 'click', 1, 0.5); cue(47.02, 'impact', 0.9, 0.5);
    // L1: the city before dawn
    add(40.0, 43.0, (t) => { const up = pop(t, 40.6, 1.2, 0.9); const cr = prog(t, 40, 3); const y1 = lerp(640, 60, up) - 40 * cr; const y2 = lerp(800, 300, up) - 60 * cr; const y3 = lerp(960, 560, up) - 70 * cr; const c = city.draw(() => null, 'none', 12);
      const sky = rect(0, 0, W, H, K) + arcTop(y1, 40, EMB2) + arcTop(y2, 50, EMB) + arcTop(y3, 60, DUSK);
      const nums = t >= 40.6 ? grp(`translate(0 ${n1(600 * (1 - pop(t, 40.6, 2.0, 0.8)))})`, T('7', x0, nb, S, K, { w: 800, ls: -0.04 }) + T('30', x0 + w7 + gap, nb, S, K, { w: 800, ls: -0.04 }) + circ(x0 + w7 + gap / 2, nb - 290, 40, OR) + circ(x0 + w7 + gap / 2, nb - 105, 40, OR)) : '';
      const cu = t >= 42.14 ? grp(`translate(0 ${n1(500 * (1 - pop(t, 42.14, 2.6, 0.6)))})`, cup(1572, 1072, 1.25, CR) + cup(1580, 1080, 1.25, K) + steam(1570, 1050, 1.25, t, CR)) : '';
      const dr = -40 * cr; return sky + nums + cam(0.6, 960, 1080, grp(`translate(${n1(dr - 1960)} 0)`, c.back) + grp(`translate(${n1(dr)} 0)`, c.back) + grp(`translate(${n1(dr + 1960)} 0)`, c.back)) + cu; });
    // L2 + flood
    const panel = { x: 960, y: 410, w: 1000, h: 620 }; const sunP = [960, HZ - 20];
    const rays = (t, col) => { let o = ''; for (let i = 0; i < 9; i++) { const a0 = PI + (i / 9) * PI + 0.12 * (t - 47); const a1 = a0 + PI / 22; o += poly([sunP, [sunP[0] + cos(a0) * 2600, sunP[1] + sin(a0) * 2600], [sunP[0] + cos(a1) * 2600, sunP[1] + sin(a1) * 2600]], col); } return o; };
    add(43.0, 48.2, (t) => { const fl = t >= 47.0; const cr = prog(t, 43, 4); const oh = { x: 240, y: HZ - 190, size: 380 };
      const rise = (t0, d) => lerp(HZ, -180, prog(t, t0, d, E.out3));
      let sky = rect(0, 0, W, H, K) + arcTop(280 - 60 * cr, 40, EMB2) + arcTop(500 - 50 * cr, 50, EMB) + arcTop(690 - 40 * cr, 60, DUSK);
      let ground = K; if (fl) { const yo = rise(47.0, 0.45); sky += arcTop(yo, 150, OR) + clip(`<path d="M-10 ${n1(yo)}Q960 ${n1(yo - 150)} 1930 ${n1(yo)}V1100H-10Z"/>`, rays(t, '#EC5631')) + (t >= 47.4 ? arcTop(rise(47.4, 0.42), 150, LIGHT) : '') + (t >= 47.68 ? arcTop(rise(47.68, 0.4), 150, PEACH) : '') + (t >= 47.92 ? arcTop(rise(47.92, 0.28), 150, PAPER) : ''); ground = t < 47.4 ? DUSK : t < 47.68 ? OR : t < 47.92 ? LIGHT : PAPER; }
      const day = t >= 47.92; const sh = day ? SHADE : K; const obj = day ? INK : K;
      // the panel springs out of Handoff's dab; the button takes the dab
      const hd = Hd.dab(43.5, oh) ?? { x: oh.x, y: oh.y + 150, r: 30 }; const pu = pop(t, 43.06, 2.6, 0.62); const bu = pop(t, 44.62, 3, 0.55); const k = fl ? 1 : key(t, [[46.9, 0], [47.0, 1, E.in2]]);
      const sq = fl ? 1 - prog(t, 47.0, 0.12, E.in2) : 1; const wide = fl ? 1 + 1.2 * prog(t, 47.06, 0.16, E.out3) : 1;
      let pn = ''; if (t >= 43.06 && !fl) { const P0 = [panel.x - panel.w / 2, panel.y - panel.h / 2];
        const inner = rect(0, 0, panel.w, panel.h, OR, 64) + (t >= 43.3 ? T('Ship', 64, 196, 150, K) + (t >= 43.62 ? T('the fix?', 64 + mw('Ship ', 150), 196, 150, K) : '') : '')
          + (t >= 44.62 ? grp(`translate(500 ${400 + 14 * k}) scale(${(bu * (1 + 0.03 * k)).toFixed(3)} ${((2 - bu) * (1 - 0.16 * k)).toFixed(3)}) translate(-500 -400)`, rect(64, 300, 872, 200, K, 100) + T('Approve', 250, 444, 124, CR)) : '') + (t >= 45.0 ? T('Deny', 500, 588, 62, DUSK, { a: 'middle', w: 600 }) : '');
        pn = grp(`translate(${n1(lerp(hd.x, P0[0], pu))} ${n1(lerp(hd.y, P0[1], pu))}) scale(${max(pu, 0.001).toFixed(3)})`, inner); }
      else if (fl && t < 47.55) { const e = 1 - sq; const top = lerp(panel.y - panel.h / 2, HZ - 10, e); const bot = lerp(panel.y + panel.h / 2, HZ, e); pn = rect(panel.x - 500 * wide, top, 1000 * wide, bot - top, CR, min(64, (bot - top) / 2)); }
      // the dab leaves the question mark for the button
      const slotD = [panel.x - 500 + 164, panel.y - 310 + 400 + 14 * k]; let dab = ''; if (!fl) { const ud = prog(t, 44.42, 0.22, E.io2); const dq = Hd.dab(t, oh) ?? hd; const p = [lerp(dq.x, slotD[0], ud), lerp(dq.y, slotD[1], ud) - 160 * sin(PI * ud)]; dab = circ(p[0], p[1], lerp(dq.r, 46, ud) * (t >= 44.64 ? 1 + 0.25 * ring(t - 44.64, 4, 9) : 1), OR); }
      // thumb
      const tp = key(t, [[45.5, [1750, 1300]], [46.35, [1290, 560], E.out3], [46.72, [1294, 548], E.io2], [46.86, [1306, 500], E.out2], [47.0, [1284, 548], E.in3], [47.1, [1284, HZ - 40]], [47.5, [1560, 1500], E.in2]]);
      const thumb = t >= 45.5 && t < 47.5 ? grp(`translate(${n1(tp[0])} ${n1(tp[1])}) rotate(-24)`, rect(-95, -70, 190, 1400, fl ? K : CR, 95) + (fl ? '' : rect(-62, -44, 124, 150, DIM, 58))) : '';
      // silhouettes on the horizon and their long shadows
      let people = ''; let blk = '';
      if (fl) { const kS = lerp(3.2, 1.25, prog(t, 47.0, 1.2, E.out2)); const g = prog(t, 47.3, 0.8, E.io2); const ohh = { x: lerp(oh.x, crewX[0], g), y: lerp(oh.y, HZ - AV / 2 - 6, g), size: lerp(380, AV, g) }; people += Hd.svg(t, { ...ohh, ink: obj, dab: day ? OR : CR }); blk += cast(Hd.svg(t, { ...ohh, flatc: sh }), ohh.x, kS);
        X.crew.forEach((a, i) => { const t0 = 47.25 + i * 0.13; if (t < t0) { return; } const o = { x: crewX[i + 1], y: HZ - AV / 2 - 6 + 330 * (1 - pop(t, t0, 2.6, 0.62)), size: AV }; people += a.svg(t, { ...o, ink: obj, dab: day ? OR : CR }); blk += cast(a.svg(t, { ...o, flatc: sh }), o.x, kS); });
        people += cup(CUPX, HZ, 0.8, obj); blk += cast(cup(CUPX, HZ, 0.8, sh), CUPX, kS);
      } else { people = t >= 44.42 ? Hd.svg(t, { ...oh, ink: CR, dab: null }) : Hd.svg(t, { ...oh, ink: CR, dab: OR }); }
      const shadows = fl ? clip(rect(0, HZ, W, H), blk) : '';
      const cu = fl ? '' : cup(CUPX - 8, HZ - 6, 0.8, CR) + cup(CUPX, HZ, 0.8, K) + steam(CUPX - 8, HZ + 20, 0.8, t, CR);
      return { s: sky + rect(0, HZ, W, H, ground) + shadows + clip(rect(0, 0, W, HZ), people) + cu + pn + dab + thumb, bg: K }; }); }

  // ---------------------------------------------------------------- M + end card. 48.2 - 58
  { const Hd = actor(stage, 'handoff', 'done', 0.3); Hd.go('idle', 52.3); Hd.go('done', 54.6); Hd.go('idle', 55.9); const crew = X.crew; cue(50.06, 'stamp', 0.6, 0.3); cue(53.05, 'impact', 0.4, 0.5);
    const big = 176; const words = [['You', 50.06], ['slept', 50.32], ['through', 50.72], ['it', 51.04]]; const full = 'You slept through it.';
    const mark = { x: 0, y: 470, size: 230 }; const name = 'Handoff AI'; const nw = mw(name, 200, 700); const total = 230 + 50 + nw; mark.x = 960 - total / 2 + 115; const nx = mark.x + 115 + 50; const l1w = mw('Whatever broke last night,', 100, 600);
    add(48.2, 58.01, (t) => { const end = prog(t, 52.5, 0.55, E.io3); const shr = prog(t, 52.2, 0.4, E.io3); const sink = (i) => 420 * prog(t, 52.1 + i * 0.05, 0.36, E.in3);
      let people = ''; let blk = ''; const kS = lerp(1.25, 0.9, prog(t, 48.2, 4, E.out2));
      crew.forEach((a, i) => { const o = { x: crewX[i + 1], y: HZ - AV / 2 - 6 + sink(i), size: AV }; if (sink(i) < 400) { people += a.svg(t, { ...o, ink: INK, dab: OR }); blk += cast(a.svg(t, { ...o, flatc: SHADE }), o.x, kS); } });
      if (sink(5) < 400) { people += cup(CUPX, HZ + sink(5), 0.8, INK); blk += cast(cup(CUPX, HZ + sink(5), 0.8, SHADE), CUPX, kS); }
      const oh = { x: lerp(crewX[0], mark.x, end), y: lerp(HZ - AV / 2 - 6, mark.y, end), size: lerp(AV, mark.size, end) }; if (end <= 0) { blk += cast(Hd.svg(t, { ...oh, flatc: SHADE }), oh.x, kS); }
      const shadows = clip(rect(0, HZ, W, H), blk);
      const l1 = t < 52.2 ? ['Whatever', 'broke', 'last', 'night,'].map((wd, i, all) => (t >= [48.0, 48.36, 48.74, 49.1][i] ? T(wd, 960 - l1w / 2 + mw(all.slice(0, i).join(' ') + (i ? ' ' : ''), 100, 600), 190, 100, QUIET, { w: 600 }) : '')).join('') : '';
      const sz = lerp(big, 84, shr); const tw = mw(full, sz, 700); const x0 = 960 - tw / 2; const by = lerp(400, 700, end); let l2 = ''; let x = x0; for (const [wd, tw0] of words) { if (t >= tw0) { const pp = 0.1 * ring(t - tw0 + 0.04, 3.2, 9); l2 += grp(`translate(0 ${n1(-pp * 120)})`, T(wd === 'it' ? `it<tspan fill="${OR}">.</tspan>` : wd, x, by, sz, INK)); } x += mw(`${wd} `, sz, 700); }
      const nm = t >= 53.05 ? grp(`translate(0 ${n1(-18 * ring(t - 53.05 + 0.04, 3, 8))})`, T(name, nx, mark.y + 70, 200, INK)) : '';
      return { s: shadows + clip(rect(0, 0, W, HZ + 2), people) + Hd.svg(t, { ...oh, ink: INK, dab: OR }) + l1 + l2 + nm, bg: PAPER }; }); }
  X.blur = [[3.64, 7.3, 3200], [37.3, 38.55, 2200], [12.0, 15.5, 1500], [21.5, 27.6, 1500], [30.4, 34.04, 2500], [15.5, 16.35, 2300], [47.0, 48.3, 2400], [52.1, 53.1, 900]];
};
