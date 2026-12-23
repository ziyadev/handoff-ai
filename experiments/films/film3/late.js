// Film 3, scenes C to the end card (second pass: one big machine, a layered city, the press as a sunrise).
import { clamp, lerp, E, prog, spring, ring, key, rng } from '../studio/studio.js';
import { CROWD } from '../studio/crowd.js';
import { W, H, K, SIL, EMB, EMB2, OR, CR, DIM, DUSK, LANG, mw, T, TN, words, wordsW, unflip, clip, circ, rect, poly, grp, cam, actor, envelope, n1 } from './lib.js';

const { PI, sin, cos, max, min, floor, hypot, atan2, exp, log, abs } = Math;
const PAPER = '#F5F3EF'; const INK = '#1C1B19'; const LIGHT = '#F28A66'; const PEACH = '#F7CDBB'; const DEEP = '#5A1A0C'; const SKY = '#221D1B';
const rad = (d) => (d * PI) / 180;
const line = (a, b, w, col) => `<line x1="${n1(a[0])}" y1="${n1(a[1])}" x2="${n1(b[0])}" y2="${n1(b[1])}" stroke="${col}" stroke-width="${w}" stroke-linecap="round"/>`;
const arcTop = (y, bulge, fill) => `<path d="M-10 ${n1(y)}Q960 ${n1(y - bulge)} 1930 ${n1(y)}V1100H-10Z" fill="${fill}"/>`;
/** Geist width, whatever the language (digits, logo) */
const cvL = document.createElement('canvas').getContext('2d');
const mwL = (str, size, weight = 700, ls = -0.035) => { cvL.font = `${weight} ${size}px Geist`; cvL.letterSpacing = `${ls * size}px`; return cvL.measureText(str).width - ls * size; };
const envK = (x, y, w, rot) => envelope(x, y, w, rot, { body: K, seal: null, label: false, flap: false });

export const sceneLate = (X) => { const { stage, add, cue, pop, on, S } = X; const rtl = LANG.rtl; const CAP = rtl ? 0.92 : 1;
  // ================================================================ the city: three layers, lit edges, sleepers
  const city = (() => { const r = rng(7);
    const Ls = [{ z: 0.35, col: '#1A1614', edge: '#2D2724', wc: [18, 12, 34, 30], B: [] }, { z: 0.62, col: '#12100F', edge: '#3D3631', wc: [26, 18, 46, 42], B: [] }, { z: 1, col: K, edge: '#6A5E54', wc: [42, 30, 68, 60], B: [] }];
    const gen = (L, x0, x1, wr, hf) => { let x = x0; while (x < x1) { const w = wr[0] + r() * (wr[1] - wr[0]); L.B.push({ x, w, h: hf(x + w / 2), roof: r() }); x += w + (r() < 0.3 ? 14 + r() * 30 : 0); } };
    gen(Ls[0], -260, 2200, [80, 140], () => 430 + r() * 250); gen(Ls[1], -220, 2160, [110, 190], () => 330 + r() * 370);
    gen(Ls[2], -200, 2140, [190, 290], (x) => { if (x < 980) { return 150 + r() * 230; } if (x > 1400 && x < 1730) { return 420 + r() * 150; } return 560 + r() * 250; });
    const home = Ls[2].B.find((b) => b.x <= 1180 && b.x + b.w > 1180); home.h = 720; home.roof = 0.5;
    const wins = []; Ls.forEach((L, li) => { const [ww, wh, px, py] = L.wc; for (const b of L.B) { const cols = max(1, floor((b.w - px * 0.5) / px)); const rows = floor((b.h - py * 0.7) / py); const ox = b.x + (b.w - (cols * px - (px - ww))) / 2;
      for (let i = 0; i < cols; i++) { for (let j = 0; j < rows; j++) { if (r() < 0.07) { continue; } wins.push({ x: ox + i * px, y: H - b.h + py * 0.6 + j * py, w: ww, h: wh, li, u: r(), cr: r() < 0.12, row: j, home: b === home }); } } } });
    let one = null; let best = 1e9; for (const w of wins) { const d = hypot(w.x - 1150, w.y - 560); if (w.home && d < best) { best = d; one = w; } }
    const keep = wins.filter((w) => w === one || !(w.home && abs(w.y - one.y) < 2 && w.x > one.x && w.x < one.x + 90)); one.one = true; one.w = 70; one.h = 32;
    const cat = (x, y, c) => `<g transform="translate(${n1(x)} ${n1(y)})" fill="${c}"><ellipse cx="0" cy="-15" rx="34" ry="16"/><circle cx="-30" cy="-22" r="13"/><path d="M-41 -29L-38 -44L-30 -33ZM-21 -31L-20 -45L-30 -34Z"/><path d="M30 -14Q54 -10 50 -34" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round"/></g>`;
    const roofs = (L, b, c, e) => { const top = H - b.h; if (b.roof < 0.22) { return rect(b.x + b.w * 0.3, top - 70 * L.z, 5 * L.z + 2, 70 * L.z, e) + rect(b.x + b.w * 0.3 - 12 * L.z, top - 50 * L.z, 24 * L.z + 4, 4, e); } if (b.roof < 0.4) { return rect(b.x + b.w * 0.5 + 3, top - 46 * L.z - 3, 60 * L.z, 46 * L.z + 3, e) + rect(b.x + b.w * 0.5, top - 46 * L.z, 60 * L.z, 46 * L.z, c); } if (b.roof > 0.86) { return rect(b.x + b.w * 0.2 + 3, top - 22 * L.z - 3, b.w * 0.5, 22 * L.z + 3, e) + rect(b.x + b.w * 0.2, top - 22 * L.z, b.w * 0.5, 22 * L.z, c); } return ''; };
    /** lit(w) → colour or null; pan in px (near layer moves most); cols: override the three layer colours; sky: colour or 'none' */
    const draw = (lit, pan = 0, { sky = SKY, cols = null, t = 0, edges = true, sleepers = false, unlit = true } = {}) => { let o = sky === 'none' ? '' : rect(-400, -600, W + 800, H + 1200, sky) + grp(`translate(${n1(pan * 0.12 - t * 5)} 0)`, rect(980, 300, 620, 46, '#2A2421', 23) + rect(1180, 258, 300, 42, '#2A2421', 21) + rect(120, 380, 520, 40, '#2A2421', 20)) + grp(`translate(${n1(pan * 0.08)} 0)`, circ(1580, 150, 74, CR) + circ(1548, 132, 68, sky));
      Ls.forEach((L, li) => { const c = cols ? cols[li] : L.col; let g = ''; for (const b of L.B) { const top = H - b.h; g += (edges ? rect(b.x, top - 4, b.w + 4, b.h + 500, L.edge) : '') + roofs(L, b, c, edges ? L.edge : c) + rect(b.x, top, b.w, b.h + 500, c); }
        if (li === 2 && sleepers) { const b = home; g += cat(b.x + b.w * 0.62 + 3, H - b.h - 3, L.edge) + cat(b.x + b.w * 0.62, H - b.h + 1, K); }
        for (const w of keep) { if (w.li !== li) { continue; } const c2 = lit(w); if (c2) { g += rect(w.x, w.y, w.w, w.h, c2, li === 2 ? 3 : 1.5); } else if (unlit && li === 2) { g += rect(w.x, w.y, w.w, w.h, '#1A1613', 3); } }
        if (li === 2 && sleepers) { for (const [zx, zy, ph] of [[home.x + 150, H - home.h + 150, 0], [1790, 420, 0.5]]) { for (let k2 = 0; k2 < 3; k2++) { const p = (t * 0.3 + k2 / 3 + ph) % 1; if (p < 0.9) { g += T('z', zx + 70 * p + 16 * sin(p * 9 + k2), zy - 170 * p, 40 + 50 * p, DIM, { w: 700, ls: 0 }); } } } }
        o += grp(`translate(${n1(pan * L.z)} 0)`, g); }); return o; };
    return { wins: keep, one, draw, home }; })();

  // ================================================================ C. 7.0 - 12.0  nobody's awake. Well. Nobody human.
  { const A = actor(stage, 'handoff', 'idle', 0.25); A.go('thinking', 11.35); const o = { x: 430, y: 730, size: 640 }; cue(9.6, 'pop', 0.6, 0.25);
    add(7.0, 12.0, (t) => { const d = A.dab(t, o); const g = pop(t, 10.62, 1.5, 0.75); const z = 1 + 0.06 * prog(t, 7, 5, E.lin); const pan = -70 * prog(t, 7, 5);
      const c = city.draw(() => null, pan, { t, sleepers: true });
      const cap = t < 9.6 ? words(S.c1, t, 120, 250, 150 * CAP, CR) : t < 10.62 ? words(S.c2, t, 120, 250, 150 * CAP, CR) : words(S.c3, t, 120, 250, 150 * CAP, CR);
      let av = ''; if (t >= 9.6) { const k = pop(t, 9.6, 3.4, 0.5); av = A.svg(t, { ...o, ink: SIL, dab: null }) + clip(circ(d.x, d.y, 620 * g), A.svg(t, { ...o, ink: DIM, dab: null })) + clip(circ(d.x, d.y, 400 * g), A.svg(t, { ...o, ink: CR, dab: null })) + circ(d.x, d.y, d.r * k, OR); }
      return cam(z, 1100, 800, c) + av + cap; }); }

  // ================================================================ D - H. 12.0 - 29.0  the machine: a giant mail slot, its flap fallen open, the same receipt pouring out
  { const KN = [740, 330]; const PV = [1860, 330]; const SL = { x0: 770, x1: 1850, y0: 265, y1: 395 }; const FLEN = 1180; const FTH = 88; const A0 = 10;
    const PLc = ['#171412', '#2E2824', '#4A423B']; const FCc = ['#100E0D', '#2A2522', '#4A423B']; const STc = [SIL, DIM, CR]; const MLc = ['#2A100A', '#6B1D0D', OR];
    const Hd = actor(stage, 'handoff', 'thinking', 0.2); Hd.go('working', 12.2); Hd.go('waiting', 14.9);
    const In = actor(stage, 'investigator', 'idle', 0.2); In.go('working', 16.05); In.go('done', 20.4);
    const Fx = actor(stage, 'fixer', 'working', 0.3); Fx.go('done', 28.1); const Rv = actor(stage, 'reviewer', 'idle', 0.8); Rv.go('working', 23.5); Rv.go('error', 24.36); Rv.go('working', 26.2); Rv.go('done', 28.1);
    // the flap's angle: fallen open 10 degrees; first fix closes it, it falls again; the better one slams it
    const ang = (t) => { if (t < 22.04) { return A0; } if (t < 24.46) { return key(t, [[22.04, A0], [22.2, 5.5, E.out3], [22.32, 5.5], [22.48, 0, E.in2]]); } if (t < 26.6) { return A0 * spring(t - 24.46, 2.2, 0.28); }
      return key(t, [[26.6, A0], [26.78, 6.5, E.out3], [27.0, 6.5], [27.16, 3.6, E.out3], [27.32, 3.6], [27.46, 1.6, E.in3], [27.95, 1.6], [28.0, 0, E.in2]]); };
    const wr = (t) => key(t, [[21.9, 0], [22.04, -24, E.out2], [22.2, 0, E.out3], [22.3, -24], [22.32, -24], [22.48, 0, E.in2], [26.5, 0], [26.6, -24], [26.78, 0, E.out3], [26.96, -24], [27.0, -24], [27.16, 0, E.out3], [27.28, -24], [27.32, -24], [27.46, 0, E.in3]]);
    const dOpen = (a, hgt) => (a < 0.2 ? 1e5 : (FTH * cos(rad(a)) - 65 + hgt) / sin(rad(a))); const xr = (a) => min(SL.x1, PV[0] - dOpen(a, 40));
    for (const tt of [22.04, 22.32, 26.6, 27.0, 27.32]) { cue(tt, 'wrench', 0.7, 0.3, { dur: 0.25 }); } cue(12.86, 'swell', 0.5, 0.3, { dur: 0.6 }); cue(14.1, 'stroke', 0.7, 0.3, { dur: 0.5 }); cue(16.0, 'pop', 0.5, 0.2); cue(16.4, 'lens', 0.6, 0.3, { dur: 0.5 }); cue(17.4, 'lens', 0.5, 0.5, { dur: 0.8 }); cue(18.0, 'whoosh', 0.6, 0.5, { dur: 0.5 }); cue(S.tTue, 'stamp', 0.9, 0.5);
    cue(22.5, 'impact', 0.6, 0.4); cue(23.4, 'pop', 0.6, 0.8); cue(24.06, 'lens', 0.4, 0.8, { dur: 0.35 }); cue(24.5, 'impact', 0.8, 0.5); cue(24.62, 'whoosh', 0.5, 0.5, { dur: 0.6 }); cue(27.47, 'impact', 1, 0.5); cue(27.96, 'pop', 0.5, 0.45); cue(28.44, 'land', 0.6, 0.45);
    // the pour
    const r = rng(31); const spawns = []; { let tt = 10.6; while (tt < 27.3) { const a = ang(tt); const lim = xr(a) - 190; if (a > 4 && lim > 900) { const big = r(); const xa = tt > 17.0 && tt < 21.3 ? 1200 : 880; spawns.push({ t0: tt, x: xa + r() * (min(lim, 1420) - xa), w: 230 + 70 * big, rot: (r() - 0.5) * 44, sp: (r() - 0.5) * 150, vx: (r() - 0.5) * 90, z: big }); } tt += (tt > 24.46 && tt < 25.1) ? 0.06 : 0.15; } }
    const pile = Array.from({ length: 11 }, (_, i) => ({ x: 800 + i * 62 + r() * 40, y: 1010 + (i % 3) * 26 + r() * 20, rot: (r() - 0.5) * 40, w: 300 + r() * 60 }));
    const flapG = (a, inner) => grp(`translate(${PV[0]} ${PV[1]}) rotate(${n1(-a)})`, inner);
    const flapS = (col, ring2, mail) => rect(-FLEN, -FTH, FLEN + 50, 2 * FTH, col, 22) + T(S.mail, -FLEN / 2 - 10, rtl ? 34 : 40, 112, mail, { w: 800, ls: 0.32, a: 'middle' }) + circ(0, 0, 30, ring2) + circ(0, 0, 10, K) + circ(-FLEN + 52, 0, 36, ring2) + circ(-FLEN + 52, 0, 15, K);
    const riv = (c) => [[726, 241], [1874, 241], [726, 419], [1874, 419], [1300, 241]].map((p) => circ(p[0], p[1], 9, c)).join('');
    const tueW = mw(S.tuesday, 50, 800, 0.02);
    const machine = (t, a, i) => { const stamp = t >= S.tTue ? (() => { const k = 1 + 0.5 * (1 - pop(t, S.tTue, 4, 0.5)); return grp(`translate(556 330) scale(${k.toFixed(3)}) translate(-556 -330)`, T(S.tuesday, 556, rtl ? 345 : 348, tueW > 250 ? 50 * 250 / tueW : 50, K, { w: 800, ls: 0.02, a: 'middle' })); })() : '';
      const crack = t >= 18.08 ? `<path d="M704 274L690 302L712 326L693 352L707 386" fill="none" stroke="${OR}" stroke-width="7" stroke-linejoin="miter" pathLength="1" stroke-dasharray="${prog(t, 18.08, 0.28, E.out2).toFixed(3)} 2"/>` : '';
      return { plate: rect(700, 215, 1200, 230, PLc[i], 26) + (i ? riv(i === 2 ? DIM : '#4A423B') : ''), flap: flapG(a, flapS(FCc[i], i ? STc[i] : '#2A2522', MLc[i])), strap: rect(410, 280, 300, 100, STc[i], 16) + grp('rotate(5 720 330)', rect(700, 284, 44, 92, STc[i], 10) + circ(KN[0], KN[1], 46, STc[i])) + circ(KN[0], KN[1], 17, K) + (i === 2 ? stamp + crack : '') }; };
    const envs = (t) => { let o = ''; const list = spawns.filter((s) => t > s.t0 && t - s.t0 < 1.3).sort((p, q) => p.z - q.z); for (const s of list) { const u = t - s.t0; const y = 300 + 240 * u + 660 * u * u; const sy = min(1, 0.1 + u * 3.2); o += grp(`translate(0 ${n1(y)}) scale(1 ${sy.toFixed(3)}) translate(0 ${n1(-y)})`, envK(s.x + s.vx * u + 9, y + 11, s.w, s.rot + s.sp * u) + envelope(s.x + s.vx * u, y, s.w, s.rot + s.sp * u, { label: false })); } return o; };
    const pileS = pile.map((p) => envK(p.x + 9, p.y + 12, p.w, p.rot) + envelope(p.x, p.y, p.w, p.rot, { label: false })).join('');
    /** the whole set. pools = [{x, y, r1, r2}] in set coordinates; beam = polygon or null; extra = things that live in pool light (lit by tone) */
    const set = (t, pools, beam, extra = null) => { const a = ang(t); const R = xr(a); const open = R > SL.x0 + 30; const zone = open ? [[SL.x0, SL.y0], [R, SL.y0], [R - 30, 1100], [SL.x0 - 90, 1100]] : null;
      const leak = on(t, 27.44, 27.95) ? [[1030, 432], [1330, 432], [1400, 1100], [960, 1100]] : null;
      const near = pools.map((p) => circ(p.x, p.y, p.r1)).join('') + (beam ? poly(beam) : ''); const mid = pools.map((p) => circ(p.x, p.y, p.r2)).join('');
      const m0 = machine(t, a, 0); const m1 = machine(t, a, 1); const m2 = machine(t, a, 2); const zs = (zone ? poly(zone) : '') + (leak ? poly(leak) : '');
      let s = (beam ? poly(beam, DUSK) : '') + m0.plate + clip(mid, m1.plate) + clip(near, m2.plate);
      if (open) { s += rect(SL.x0, SL.y0, SL.x1 - SL.x0, SL.y1 - SL.y0, OR, 18) + poly(zone, OR) + (beam ? clip(poly(zone), poly(beam, LIGHT)) : ''); }
      if (leak) { s += poly(leak, OR); }
      const stuck = on(t, 27.44, 27.95) ? envelope(1180, 446, 300, 4 + 7 * sin(t * 46) * exp(-(t - 27.46) * 3.2) * (t > 27.46 ? 1 : 0), { label: false }) : '';
      
      s += clip(leak ? poly(leak) : '<rect width="0" height="0"/>', stuck);
      if (zone) { s += clip(poly(zone), pileS + envs(t)); }
      s += m0.flap + clip(mid, m1.flap) + clip(near, m2.flap) + (zs ? clip(zs, flapG(a, flapS(K, K, '#A12C16'))) : '');
      if (open && a > 0.6) { const d0 = max(0, dOpen(a, 0)); s += flapG(a, rect(-FLEN + 14, -FTH, max(0, FLEN - 14 - d0), 9, LIGHT)); }
      s += m0.strap + clip(mid, m1.strap) + clip(near, m2.strap);
      if (extra) { s += extra(CR, K); }
      return s; };
    const thread = (p, q, sag, u = 1) => `<path d="M${n1(p[0])} ${n1(p[1])}Q${n1((p[0] + q[0]) / 2)} ${n1((p[1] + q[1]) / 2 + sag)} ${n1(q[0])} ${n1(q[1])}" fill="none" stroke="${OR}" stroke-width="16" stroke-linecap="round" pathLength="1" stroke-dasharray="${u.toFixed(3)} 2"/>`;
    const capY = 172; const capS = 108 * CAP;

    // D + E. 12.0 - 21.5: Handoff sees it and ties a thread to the broken hinge; Investigator's beam follows the pour back to it
    add(12.0, 21.5, (t) => { const inv = t >= 15.82; const push = prog(t, 17.86, 0.36, E.io3); const s = lerp(1 + 0.03 * prog(t, 12, 6), 2.2, push) + 0.05 * prog(t, 18.2, 3.3); const jolt = t >= S.tTue ? 16 * ring(t - S.tTue, 5, 9) : 0;
      const C = { s, cx: KN[0], cy: KN[1], dx: 410 * push, dy: 100 * push + jolt }; const toSet = (p) => [(p[0] - C.cx - C.dx) / s + C.cx, (p[1] - C.cy - C.dy) / s + C.cy];
      let fg = ''; let pools = []; let beam = null; let thr = ''; let cap = '';
      if (!inv) { const sink = 900 * prog(t, 15.5, 0.3, E.in3); const o = { x: 320, y: 690 + sink, size: 660 }; const d = Hd.dab(t, o); const g = pop(t, 12.86, 1.6, 0.7); const r1 = 300 + 330 * g; const r2 = 470 + 560 * g; const dS = toSet([d.x, d.y]);
        pools = [{ x: dS[0], y: dS[1], r1: r1 / s, r2: r2 / s }]; fg = Hd.lit(t, o, r1, r2, { far: SIL }) + (t >= 12.86 && t < 13.2 ? `<circle cx="${n1(d.x)}" cy="${n1(d.y)}" r="${n1(d.r + 700 * prog(t, 12.86, 0.34, E.out2))}" fill="none" stroke="${OR}" stroke-width="${n1(14 * (1 - prog(t, 12.86, 0.34)))}"/>` : '');
        if (t >= 14.08) { thr = thread(dS, KN, 90, prog(t, 14.08, 0.3, E.out3)) + (t < 14.9 ? circ(KN[0], KN[1], 17 + 40 * ring(t - 14.34, 3, 7) * (t > 14.34 ? 1 : 0), OR) : ''); }
        cap = t < 14.08 ? words(S.d1, t, 100, capY, capS * 1.1, CR) : words(S.d2, t, 100, capY, capS * 1.1, CR);
      } else { const rise = 900 * (1 - pop(t, 15.9, 2.6, 0.7)); const o = { x: lerp(320, 290, push), y: lerp(690, 790, push) + rise, size: lerp(660, 540, push) }; const d = In.dab(t, o) ?? { x: o.x, y: o.y, r: 40 }; const dS = toSet([d.x, d.y]);
        const tgt = key(t, [[16.82, [1280, 1010]], [17.5, [1180, 470], E.io2], [18.04, KN, E.io3]]); const a = atan2(tgt[1] - dS[1], tgt[0] - dS[0]); const len = 2600 * prog(t, 16.38, 0.3, E.out3); const ha = lerp(0.2, 0.3, push);
        if (t >= 16.38) { beam = [dS, [dS[0] + cos(a - ha) * len, dS[1] + sin(a - ha) * len], [dS[0] + cos(a + ha) * len, dS[1] + sin(a + ha) * len]]; }
        pools = [{ x: dS[0], y: dS[1], r1: 300 / s, r2: 480 / s }]; if (t >= 18.0) { pools.push({ x: 600, y: 330, r1: 330 * prog(t, 18.0, 0.2, E.out2), r2: 0 }); } fg = In.lit(t, o, 300, 480, { far: SIL }); thr = thread(dS, KN, 90 / s);
        cap = t < 18.08 ? words(S.e1, t, 100, capY, capS * 1.1, CR) : words(S.e2, t, 100, 210, 150 * CAP, CR); }
      return cam(s, C.cx, C.cy, set(t, pools, beam) + thr, C.dx, C.dy) + fg + cap; });

    // F G H. 21.5 - 29.0: Fixer is the wrench on the hinge. Closed; it falls open again (Reviewer's X); the better one slams it; the last receipt squeezes out
    { const size = 760; const p0 = Fx.pose(23).d[0]; const orv = { x: 1600, y: 740, size: 600 }; const DY = 130; const KS = [KN[0], KN[1] + DY];
      add(21.5, 29.0, (t) => { const up = prog(t, 28.0, 0.4, E.io3); const w = (85 + wr(t)) * (1 - up); const pd = Fx.pose(t).d?.[0] ?? p0; const off = Fx.off(up > 0 ? pd : p0, size, w); const ent = 1 - pop(t, 21.3, 2.6, 0.8); const of = { x: lerp(KS[0] - off[0], 380, up) - 900 * ent, y: lerp(KS[1] - off[1], 760, up) + 500 * ent, size: lerp(size, 600, up), rot: w };
        const rv = pop(t, 23.4, 3, 0.6); const rdn = t >= 24.46 ? 26 * ring(t - 24.46, 4, 6) : 0; const orr = { ...orv, y: orv.y + 800 * (1 - rv) + rdn }; const rd = Rv.dab(t, orr) ?? { x: orr.x, y: orr.y }; const shake = (t >= 27.46 ? 22 * ring(t - 27.46, 6, 8) : 0) + (t >= 22.48 ? 9 * ring(t - 22.48, 6, 9) : 0) + (t >= 24.52 ? 12 * ring(t - 24.52, 5, 8) : 0);
        const fdab = { x: of.x + off[0] * (up > 0 ? lerp(1, 600 / size, up) : 1), y: of.y + off[1] * (up > 0 ? lerp(1, 600 / size, up) : 1) }; const pools = [{ x: fdab.x, y: fdab.y - DY, r1: 540, r2: 900 }]; if (t >= 23.4) { pools.push({ x: rd.x, y: rd.y - DY, r1: 330 * rv, r2: 560 * rv }); }
        // the last receipt: out of the seam, down into the dark
        const last = t >= 27.95 ? (c, k2) => { const u = t - 27.95; const y = min(800, 446 + 1500 * u * u); const lt = u - 0.4858; return grp(`translate(0 ${n1(lt > 0 ? -34 * abs(ring(lt, 3, 7)) : 0)})`, envelope(1180 + 40 * min(u, 0.4858), y, 300, 4 + (lt > 0 ? -10 : 60 * u), { body: c, ink: k2, seal: c === CR ? OR : null, label: false })); } : null;
        const thr = t >= 23.4 ? thread(up > 0 ? [fdab.x, fdab.y - DY] : KN, [rd.x, rd.y - DY], 330, prog(t, 23.4, 0.35, E.out3)) : '';
        const cap = t < 23.5 ? words(S.f1, t, 100, capY, capS, CR) : t < 26.2 ? words(S.g1, t, 100, capY, capS, CR) : words(S.h1, t, 100, capY, capS, CR);
        return grp(`translate(0 ${n1(shake + DY)})`, set(t, pools, null, last) + thr) + (t >= 23.4 ? Rv.lit(t, orr, 330 * rv, 560 * rv, { far: SIL }) : '') + Fx.lit(t, of, 330, 600, { far: SIL, at: fdab }) + cap; }); } }

  // ================================================================ I. 29.0 - 30.4  4:10
  { const Z = 1150; const w4 = mwL('4', Z, 800, -0.04); const w10 = mwL('10', Z, 800, -0.04); const gap = 330; const base = 960; const nums = (fill, x2 = '') => TN('4', 0, base, Z, fill, { w: 800, ls: -0.04, x2 }) + TN('10', w4 + gap, base, Z, fill, { w: 800, ls: -0.04, x2 }); const L = [w4 + gap / 2, 520]; const total = w4 + gap + w10;
    const shadow = (() => { let o = ''; const n = 150; for (let i = 1; i <= n; i++) { const s = 2.2 ** (i / n); o += `<use href="#n410" transform="translate(${n1(L[0] * (1 - s))} ${n1(L[1] * (1 - s))}) scale(${s.toFixed(4)})"/>`; } return o; })();
    add(29.0, 30.4, (t) => { const tx = lerp(140, W - total - 140, prog(t, 28.9, 1.6, E.io2)); const beat = 1 + 0.07 * ring((t * 2) % 1 / 2, 3, 9);
      return unflip(960, grp(`translate(${n1(tx)} 0)`, circ(L[0], L[1], 1000, EMB2) + circ(L[0], L[1], 700, EMB) + `<defs><g id="n410">${nums(K, `stroke="${K}" stroke-width="10"`)}</g></defs>` + clip(circ(L[0], L[1], 1000), shadow) + nums(SIL) + clip(circ(L[0], L[1], 1500), nums(DIM)) + clip(circ(L[0], L[1], 1060), nums(CR)) + circ(L[0], L[1] - 190, 82 * beat, OR) + circ(L[0], L[1] + 190, 82 * beat, OR))); }); }

  // ================================================================ the question, in the film's own hand. Units: 1000 x 640 (+ 400 for whoever holds it)
  const panelInner = (t, q, tA, ox, k = 0, withDab = true) => { const bp = pop(t, tA, 3.2, 0.55);
    return words(q, t, ox + 60, 200, rtl ? 132 : 150, K) + (t >= tA ? grp(`translate(${ox + 500} ${395 + 14 * k}) scale(${(bp * (1 + 0.03 * k)).toFixed(3)} ${((2 - bp) * (1 - 0.16 * k)).toFixed(3)}) translate(${-ox - 500} -395)`, rect(ox + 60, 300, 880, 190, K, 95) + (withDab ? circ(ox + 156, 395, 44, OR) : '') + T(S.approve, ox + 236, rtl ? 432 : 438, rtl ? 104 : 118, CR)) : '') + (t >= tA + 0.36 ? T(S.deny, ox + 500, 580, 60, '#7A1F0E', { a: 'middle', w: 600 }) : ''); };

  // ================================================================ J + K. 30.4 - 40.0  the tests light the whole skyline; everything stops; one window pulls us in
  { const Q = actor(stage, 'qa', 'idle', 0.2); Q.go('working', 30.3); Q.go('paused', 33.95); const oq = { x: 300, y: 800, size: 520 }; const Rl = actor(stage, 'release', 'idle', 0.5); Rl.go('waiting', 34.3);
    const P = [30.5, 31, 31.5, 32, 32.5, 33, 33.5]; const Fk = [0.1, 0.26, 0.46, 0.7, 0.9, 1.01, 1.01]; for (const [i, p] of P.entries()) { cue(p, 'press', 0.6 + i * 0.05, 0.2); cue(p + 0.12, 'stamp', 0.4 + i * 0.05, 0.6); } cue(34.04, 'sub', 0.7, 0.5); cue(35.0, 'silence', 1, 0.5, { dur: 2 }); cue(S.tApprove, 'pop', 0.6, 0.55);
    for (const w of city.wins) { const z = [0.35, 0.62, 1][w.li]; w.d = hypot(w.x - oq.x, w.y - oq.y); let k = 0; while (Fk[k] < w.u) { k++; } w.ton = P[k] + w.d / 4200; w.skip = w.y < 330 && w.x < 1300 * (2 - z); }
    const one = city.one; const wc = [one.x + one.w / 2, one.y + one.h / 2]; const target = [960, 548]; const SC = 1500 / (one.w * 1.1); const u = one.w / 1400;
    add(30.4, 40.0, (t) => { const dark = t >= 34.04; const lastP = P.filter((p) => p <= t).at(-1) ?? -9; const flash = t - lastP < 0.07; const chase = on(t, 32.5, 34.04);
      const litf = (w) => { if (dark) { return w.one ? OR : null; } if (w.skip || t < w.ton) { return null; } if (flash) { return CR; } if (chase && w.li === 2 && (w.row + floor(t * 14)) % 5 === 0) { return null; } return w.cr || (t - w.ton < 0.08) ? CR : OR; };
      const pan = -50 * prog(t, 30.4, 3.7); const jolt = dark ? 0 : 12 * ring(t - lastP, 5, 9); const z0 = 1.05 + 0.05 * prog(t, 30.4, 3.7);
      const e = key(t, [[34.06, 0], [36.7, 0.966, E.io2], [40.0, 1, E.lin]]); const s = exp(log(SC) * e); const k2 = clamp((s - 1) / (SC - 1)); const wcx = wc[0] + pan; const ws = [(wcx - 960) * z0 + 960, (wc[1] - 1080) * z0 + 1080]; const dx = (target[0] - ws[0]) * k2; const dy = (target[1] - ws[1]) * k2;
      const ringR = (t - lastP) * 4200; const shock = !dark && t - lastP < 0.5 ? `<circle cx="${oq.x}" cy="${oq.y}" r="${n1(ringR)}" fill="none" stroke="${DUSK}" stroke-width="${n1(60 * (1 - (t - lastP) / 0.5))}"/>` : '';
      // the window: someone is in there, holding a question
      const orl = { x: one.x + 215 * u, y: one.y + 335 * u, size: 330 * u }; const inside = dark ? grp(`translate(${n1(pan)} 0)`, Rl.svg(t, { ...orl, ink: K, dab: t >= 34.3 ? CR : null }) + grp(`translate(${one.x.toFixed(3)} ${one.y.toFixed(3)}) scale(${u.toFixed(5)})`, panelInner(t, S.q, S.tApprove, 400))) : '';
      const world = city.draw(litf, pan, { t }) + inside;
      const cap = on(t, 30.7, 33.58) ? words(S.j1, t, 120, 240, 150 * CAP, CR) : on(t, 33.58, 35.0) ? words(S.j2.map((x, i) => [x[0], i ? x[1] : 33.58]), t, 120, 240, 150 * CAP, t >= 34.04 ? DIM : CR) : '';
      const qa = s < 1.8 ? grp(`translate(0 ${n1(jolt * 1.5)})`, dark ? Q.svg(t, { ...oq, ink: SIL, dab: null }) : Q.lit(t, oq, 340, 540, { far: SIL })) : '';
      const zc = dark ? 1 : 1; const inner = cam(z0 * zc, 960, 1080, grp(`translate(0 ${n1(jolt)})`, world) + shock);
      return cam(s, ws[0], ws[1], inner + qa, dx, dy) + (s < 1.25 ? cap : ''); }); }

  // ================================================================ L, M. 40.0 - 58  seven thirty; coffee; one message; one button; the press is the sunrise; morning
  const HZ = 830; const crewX = [170, 425, 680, 935, 1190, 1445]; const CUPX = 1715; const AV = 250;
  const cast = (flat, x0, k, sx) => `<g transform="translate(${n1(x0)} ${HZ}) matrix(1 0 ${(-((x0 - sx) / 700) * k).toFixed(3)} ${(-k).toFixed(3)} 0 0) translate(${n1(-x0)} ${-HZ})">${flat}</g>`;
  const cup = (x, y, s, col) => grp(`translate(${n1(x)} ${n1(y)}) scale(${s})`, `<path d="M-110 -210H110V-60Q110 0 50 0H-50Q-110 0 -110 -60Z" fill="${col}"/><path d="M100 -170H150Q200 -170 200 -120Q200 -70 150 -70H100" fill="none" stroke="${col}" stroke-width="34"/>`);
  const steam = (x, y, s, t, col) => { let d = ''; for (let i = 0; i <= 20; i++) { const u = i / 20; d += `${i ? 'L' : 'M'}${n1(x + s * 34 * sin(u * 5 - t * 2.2) * (0.3 + u))} ${n1(y - s * (240 + u * 250))}`; } return `<path d="${d}" fill="none" stroke="${col}" stroke-width="${n1(22 * s)}" stroke-linecap="round" stroke-linejoin="round"/>`; };
  { const Hd = actor(stage, 'handoff', 'question', 0.15); { const tN = S.tName ?? 53.05; Hd.go('done', 47.1); Hd.go('idle', 48.4); Hd.go('done', S.tJump ?? 50.06); Hd.go('idle', tN - 0.75); Hd.go('done', tN + 1.55); Hd.go('idle', tN + 3.15); }
    const crew = ['investigator', 'fixer', 'reviewer', 'qa', 'release'].map((n, i) => { const a = actor(stage, n, 'working', (crewX[i + 1]) / W); a.go('done', (S.tJump ?? 50.06) + i * 0.08); return a; });
    const Z = 560; const w7 = mwL('7', Z, 800, -0.04); const w30 = mwL('30', Z, 800, -0.04); const gap = 160; const x0 = 880 - (w7 + gap + w30) / 2; const nb = 720;
    cue(42.14, 'land', 0.5, 0.85); cue(43.06, 'pop', 0.7, 0.4); cue(44.42, 'dab_throw', 0.6, 0.2); cue(44.62, 'dab_land', 0.7, 0.4); cue(46.78, 'click', 1, 0.5); cue(47.0, 'impact', 0.9, 0.5); cue(47.05, 'swell', 0.7, 0.5, { dur: 1.0 }); cue(S.tJump ?? 50.06, 'stamp', 0.6, 0.5); cue((S.tName ?? 53.05) - 0.9, 'whoosh', 0.6, 0.5, { dur: 0.8 }); cue(S.tName ?? 53.05, 'impact', 0.4, 0.5); cue((S.tName ?? 53.05) + 1.65, 'pop', 0.4, 0.4);
    const dawnCols = ['#4A160B', '#2A0E08', K];
    // L1: the city before dawn
    add(40.0, 43.0, (t) => { const up = pop(t, 40.6, 1.2, 0.9); const cr = prog(t, 40, 3); const y1 = lerp(640, 60, up) - 40 * cr; const y2 = lerp(800, 300, up) - 60 * cr; const y3 = lerp(960, 560, up) - 70 * cr;
      const sky = rect(0, 0, W, H, K) + arcTop(y1, 40, EMB2) + arcTop(y2, 50, EMB) + arcTop(y3, 60, DUSK);
      const nums = t >= 40.6 ? unflip(880, grp(`translate(0 ${n1(600 * (1 - pop(t, 40.6, 2.0, 0.8)))})`, TN('7', x0, nb, Z, K, { w: 800, ls: -0.04 }) + TN('30', x0 + w7 + gap, nb, Z, K, { w: 800, ls: -0.04 }) + circ(x0 + w7 + gap / 2, nb - 290, 40, OR) + circ(x0 + w7 + gap / 2, nb - 105, 40, OR))) : '';
      const cu = t >= 42.14 ? grp(`translate(0 ${n1(500 * (1 - pop(t, 42.14, 2.6, 0.6)))})`, cup(1572, 1072, 1.25, CR) + cup(1580, 1080, 1.25, K) + steam(1570, 1050, 1.25, t, CR)) : '';
      return sky + nums + cam(0.62, 960, 1080, city.draw(() => null, -60 * cr - 200, { sky: 'none', cols: dawnCols, edges: false, unlit: false })) + cu; });
    // the sun
    const SR = 380; const sunAt = (t) => [lerp(700, 960, prog(t, 47, 1.5, E.out3)), lerp(HZ + SR + 30, 830, pop(t, 47.0, 1.5, 0.62))];
    const rays = (t, c, col) => { const len = 2600 * prog(t, 47.0, 0.3, E.out3); const wd = (PI / 58) * (1 - prog(t, 48.3, 0.9, E.io2)); if (wd <= 0.002) { return ''; } let o = ''; const rot = 1.5 * (1 - exp(-(t - 47) * 1.6)) + 0.05 * (t - 47); for (let i = 0; i < 13; i++) { const a0 = PI + (i / 12) * PI + rot - 0.8; o += poly([c, [c[0] + cos(a0 - wd) * len, c[1] + sin(a0 - wd) * len], [c[0] + cos(a0 + wd) * len, c[1] + sin(a0 + wd) * len]]); } return `<g fill="${col}" fill-opacity="0.5">${o}</g>`; };
    const panel = { x: 960, y: 400, w: 1000, h: 640 };
    // L2: one message, one button; thumb down; a held breath; the card's light goes up as the sun
    add(43.0, 48.0, (t) => { const fl = t >= 47.0; const held = t >= 46.78; const cr = prog(t, 43, 4); const oh = { x: 230, y: HZ - 232, size: 460, mir: t < 47.1 };
      const rise = (t0, d) => lerp(HZ, -200, prog(t, t0, d, E.out3)); const sun = sunAt(t);
      let sky = rect(0, 0, W, H, K); if (!held) { sky += arcTop(280 - 60 * cr, 40, EMB2) + arcTop(500 - 50 * cr, 50, EMB) + arcTop(690 - 40 * cr, 60, DUSK); }
      let ground = K; let shc = K;
      if (fl) { sky += arcTop(rise(47.0, 0.3), 150, DEEP) + (t >= 47.16 ? arcTop(rise(47.16, 0.34), 150, DUSK) : '') + (t >= 47.36 ? arcTop(rise(47.36, 0.36), 150, OR) : '') + (t >= 47.6 ? arcTop(rise(47.6, 0.3), 150, LIGHT) : '') + (t >= 47.78 ? arcTop(rise(47.78, 0.26), 150, PEACH) : '') + rays(t, sun, '#FF7A4D') + circ(sun[0], sun[1], SR + 34, t < 47.6 ? LIGHT : PEACH) + circ(sun[0], sun[1], SR, OR);
        ground = t < 47.36 ? '#3A120A' : t < 47.78 ? DUSK : OR; }
      // the panel springs out of Handoff's dab; the button takes the dab
      const hd = Hd.dab(43.5, oh) ?? { x: oh.x, y: oh.y + 150, r: 30 }; const pu = pop(t, 43.06, 2.6, 0.62); const k = held ? 1 : key(t, [[46.66, 0], [46.78, 1, E.in2]]);
      const P0 = [panel.x - panel.w / 2, panel.y - panel.h / 2]; let pn = '';
      if (t >= 43.06 && !fl) { const breath = held ? 1 - 0.015 * prog(t, 46.78, 0.22, E.out2) : 1; pn = grp(`translate(${n1(lerp(hd.x, P0[0], pu))} ${n1(lerp(hd.y, P0[1], pu))}) scale(${max(pu, 0.001).toFixed(3)})`, grp(`translate(500 320) scale(${breath.toFixed(4)}) translate(-500 -320)`, rect(0, 0, panel.w, panel.h, OR, 64) + panelInner(t, S.q2, 44.62, 0, k, false))); }
      else if (fl && t < 47.2) { const e = prog(t, 47.0, 0.1, E.in2); const wide = 1 + 1.4 * prog(t, 47.04, 0.14, E.out3); const top = lerp(P0[1], HZ - 14, e); const bot = lerp(P0[1] + panel.h, HZ, e); pn = rect(panel.x - 500 * wide, top, 1000 * wide, bot - top, OR, min(64, (bot - top) / 2)); }
      // the dab leaves the question mark for the button
      const slotD = [P0[0] + 156, P0[1] + 395 + 14 * k]; let dab = ''; if (!fl) { const ud = prog(t, 44.42, 0.22, E.io2); const dq = Hd.dab(t, oh) ?? hd; const p = [lerp(dq.x, slotD[0], ud), lerp(dq.y, slotD[1], ud) - 160 * sin(PI * ud)]; dab = circ(p[0], p[1], lerp(dq.r, 44, ud) * (t >= 44.64 ? 1 + 0.25 * ring(t - 44.64, 4, 9) : 1), OR); }
      // thumb
      const tp = key(t, [[45.5, [1750, 1300]], [46.3, [1290, 560], E.out3], [46.56, [1294, 548], E.io2], [46.68, [1308, 496], E.out2], [46.78, [1284, 552], E.in3], [47.0, [1284, 556]], [47.3, [1620, 1500], E.in2]]);
      const thumb = t >= 45.5 && t < 47.3 ? grp(`translate(${n1(tp[0])} ${n1(tp[1])}) rotate(-24)`, rect(-95, -70, 190, 1400, fl ? K : CR, 95) + (fl ? '' : rect(-62, -44, 124, 150, DIM, 58))) : '';
      // silhouettes on the horizon; their shadows swing as the sun climbs
      let people = ''; let blk = '';
      if (fl) { const kS = lerp(3.4, 1.15, prog(t, 47.0, 1.3, E.out2)); const sx = lerp(-900, 960, prog(t, 47.0, 1.4, E.out3)); const g = prog(t, 47.2, 0.7, E.io2); const ohh = { x: lerp(oh.x, crewX[0], g), y: lerp(oh.y, HZ - AV / 2 - 6, g), size: lerp(460, AV, g) }; people += Hd.svg(t, { ...ohh, ink: K, dab: CR }); blk += cast(Hd.svg(t, { ...ohh, flatc: shc }), ohh.x, kS, sx);
        crew.forEach((a, i) => { const t0 = 47.22 + i * 0.12; if (t < t0) { return; } const o = { x: crewX[i + 1], y: HZ - AV / 2 - 6 + 330 * (1 - pop(t, t0, 2.6, 0.62)), size: AV }; people += a.svg(t, { ...o, ink: K, dab: CR }); blk += cast(a.svg(t, { ...o, flatc: shc }), o.x, kS, sx); });
        people += cup(CUPX, HZ, 0.8, K); blk += cast(cup(CUPX, HZ, 0.8, shc), CUPX, kS, sx);
      } else { people = Hd.svg(t, { ...oh, ink: CR, dab: t >= 44.42 ? null : OR }); }
      const shadows = fl ? clip(rect(0, HZ, W, H), blk) : '';
      const cu = fl ? '' : cup(CUPX - 8, HZ - 6, 0.8, CR) + cup(CUPX, HZ, 0.8, K) + steam(CUPX - 8, HZ + 20, 0.8, held ? 46.78 : t, CR);
      return { s: sky + rect(0, HZ, W, H, ground) + shadows + clip(rect(0, 0, W, HZ), people) + cu + pn + dab + thumb, bg: K }; });

    // M + end card. 48.0 - 58: paper sky, the big sun; new agents keep stepping into the light until the horizon is a crowd; the crowd and the sun go home into the mark
    { const tN = S.tName ?? 53.05; const tC = tN - 0.95; const tCr = S.tCrowd ?? 48.5; const hasX = !!S.x2; const tX1 = hasX ? S.x1[0][1] : 1e9; const tX2 = hasX ? S.x2[0][1] : 1e9; const tJ = S.tJump ?? 50.06;
      const sizes = {}; const fit = (ws, maxS, w) => { const key2 = ws.map((x) => x[0]).join(' '); if (!sizes[key2]) { sizes[key2] = min(maxS, maxS * w / mw(key2, maxS, 700)); } return sizes[key2]; }; const l1s = rtl ? 88 : 100;
      const name = S.name; const MS = 300; const NS = 250; const nw = mwL(name, NS, 700); const total = MS + 56 + nw; const mark = { x: 960 - total / 2 + MS / 2, y: 430, size: MS }; const nx = mark.x + MS / 2 + 56; const tagS = 100 * CAP; const markL = rtl ? W - mark.x : mark.x;
      // the newcomers (blocked out with the avatars we have until studio/crowd.js arrives): a back row on the horizon, a front row close to us
      const kinds = ['megaphone', 'heart', 'calendar', 'camera', 'pen', 'chart', 'headset', 'book', 'coins', 'scissors', 'suitcase', 'envelope'];
      const slot = (k) => 100 + 172 * k; const sq = (t) => prog(t, tCr - 0.1, 0.8, E.io3); const cx = (i, t) => lerp(crewX[i], slot(i + 2), sq(t)); const avS = (t) => lerp(AV, 184, sq(t)); const cupx = (t) => lerp(CUPX, slot(8) + 10, sq(t)); const cups = (t) => lerp(0.8, 0.6, sq(t));
      const spots = []; [1, 9, 0, 10].forEach((k) => spots.push({ x: slot(k), base: HZ, size: 184, back: true })); [3, 4, 2, 5, 1, 6, 0, 7].forEach((i) => spots.push({ x: 130 + 237 * i, base: HZ + 240, size: 232, back: false }));
      const mob = spots.map((sp, j) => { const t0 = tCr + (sp.back ? 0.5 + j * 0.25 : 0.25 + (j - 4) * 0.24); const a = actor(stage, CROWD[kinds[j % kinds.length]], 'idle', sp.x / W); a.go('working', t0 + 0.5); a.go('idle', t0 + 2.2); a.go('working', tJ + 0.05 + (j % 4) * 0.1); if (j % 3 === 0) { cue(t0, 'pop', 0.3, sp.x / W); } return { ...sp, a, t0, j }; });
      const beatHop = (t, i) => { if (t < 48.25 || t > tC - 0.1) { return 0; } const all = t >= tJ && t < tJ + 1.19; const ph = all ? t - tJ : ((t - 48.25 - i * 0.09) % 1 + 1) % 1; if (!all && (t - ph > tC - 0.6 || t - ph < 48.2)) { return 0; } return (all ? 110 : 46) * max(0, sin(PI * min(1, ph / (all ? 0.5 : 0.42)))); };
      const castB = (flat, x0, base, k, sx) => `<g transform="translate(${n1(x0)} ${base}) matrix(1 0 ${(-((x0 - sx) / 700) * k).toFixed(3)} ${(-k).toFixed(3)} 0 0) translate(${n1(-x0)} ${-base})">${flat}</g>`;
      add(48.0, 58.01, (t) => { const end = prog(t, tC + 0.4, 0.55, E.io3); const sx = 960; const kS = lerp(1.15, 0.8, prog(t, 48.0, 1.2, E.out2));
        // going home: everyone is drawn into the mark
        const gone = (x, y) => prog(t, tC + 0.25 * hypot(x - markL, y - mark.y) / 1500, 0.42, E.in3); const hm = (o) => { const g = gone(o.x, o.y); return g <= 0 ? o : { ...o, x: lerp(o.x, markL, g), y: lerp(o.y, mark.y, g), size: o.size * (1 - g), rot: (o.rot ?? 0) + 200 * g * g }; };
        let back = ''; let mid = ''; let front = ''; let blk = ''; let blkF = '';
        for (const m of mob) { if (t < m.t0) { continue; } const up = pop(t, m.t0, 2.6, 0.6); const hop = beatHop(t, m.j * 0.37) * (m.back ? 0.6 : 1.1); const o0 = { x: m.x, y: m.base - m.size / 2 - 4 + (m.size + 60) * (1 - up) - hop, size: m.size }; const o = hm(o0); if (o.size < 2) { continue; } const s1 = m.a.svg(t, { ...o, ink: INK, dab: OR }); if (m.back) { back += s1; } else { front += s1; if (gone(o0.x, o0.y) <= 0) { blkF += castB(m.a.svg(t, { ...o, y: o.y + hop * 0.6, flatc: PEACH }), o.x, m.base, kS * 0.8, sx); } } }
        crew.forEach((a, i) => { const hop = beatHop(t, i + 1); const AVt = avS(t); const o0 = { x: cx(i + 1, t), y: HZ - AVt / 2 - 6 - hop, size: AVt, rot: hop > 0 ? 5 * sin((t - 48.25) * PI * 2 + i) : 0 }; const o = hm(o0); if (o.size < 2) { return; } mid += a.svg(t, { ...o, ink: INK, dab: OR }); if (gone(o0.x, o0.y) <= 0) { blk += cast(a.svg(t, { ...o, y: o.y + hop * 0.6, flatc: PEACH }), o.x, kS, sx); } });
        { const hop = beatHop(t, 6.2) * 0.7; const CX = cupx(t); const cs = cups(t); const g = gone(CX, HZ - 80); if (g < 1) { mid += cup(lerp(CX, markL, g), lerp(HZ - hop, mark.y, g), cs * (1 - g), INK) + (g <= 0 ? steam(CX - 6, HZ + 20 * cs / 0.8 - hop, cs, t, INK) : ''); if (g <= 0) { blk += cast(cup(CX, HZ, cs, PEACH), CX, kS, sx); } } }
        const hop0 = end <= 0 ? beatHop(t, 0) : 0; const lock = rtl && end > 0; const oh = { mir: lock, x: lerp(lock ? W - cx(0, t) : cx(0, t), mark.x, end), y: lerp(HZ - avS(t) / 2 - 6, mark.y, end) - hop0 - (t >= tN + 2.35 ? 60 * abs(ring(t - tN - 2.35, 2.2, 5)) : 0), size: lerp(avS(t), mark.size, end), rot: t >= tN + 2.35 ? 9 * ring(t - tN - 2.35, 2.2, 4) : 0 }; if (end <= 0) { blk += cast(Hd.svg(t, { ...oh, y: oh.y + hop0 * 0.6, flatc: PEACH }), oh.x, kS, sx); }
        // the sun shrinks home into the mark's dab
        const hd = Hd.dab(t, oh) ?? { x: oh.x, y: oh.y, r: 30 }; const home = prog(t, tC, 0.85, E.io3); const sun = [lerp(960, lock ? W - hd.x : hd.x, home), lerp(830, hd.y, home)]; const sr = lerp(SR, hd.r, home);
        const sunS = home < 1 ? clip(rect(0, 0, W, lerp(HZ, H, prog(t, tC, 0.2))), circ(sun[0], sun[1], sr + 34 * (1 - home), PEACH) + circ(sun[0], sun[1], sr, OR)) : '';
        const beat = t >= tN ? circ(hd.x, hd.y, hd.r * (1 + 0.32 * max(0, ring((t - tN) % 1, 2.5, 7))), OR) : '';
        const shadows = clip(rect(0, HZ, W, H), blk);
        // words: the quiet line on top, the big line under it; the new line takes their places; the tagline lands with the name
        const top = t < tX1 ? S.m1 : S.x1; const bigW = t < tX2 ? S.m2 : S.x2; const out = prog(t, tC + 0.1, 0.3, E.in3);
        const l1w = wordsW(top, l1s, 600); const l1 = out < 1 ? grp(`translate(0 ${n1(-260 * out)})`, words(top, t, 960 - l1w / 2, rtl ? 112 : 120, l1s, INK, { w: 600 })) : '';
        const bigLine = (ws, sz, by, lift) => { const tw = wordsW(ws, sz, 700); let o = ''; let x = 960 - tw / 2; for (const [wd, tw0] of ws) { if (t >= tw0) { const pp = 0.1 * ring(t - tw0 + 0.04, 3.2, 9); o += grp(`translate(0 ${n1(-pp * 120 - lift)})`, T(wd, x, by, sz, INK)); } x += mw(`${wd} `, sz, 700); } return o; };
        let l2 = ''; if (hasX) { l2 = (out < 1 ? bigLine(bigW, fit(bigW, rtl ? 172 : 210, 1700), rtl ? 318 : 330, 420 * out) : '') + (t >= tN ? grp(`translate(0 ${n1(-14 * ring(t - tN + 0.04, 3, 8))})`, T(S.m2.map((x) => x[0]).join(' '), 960, 750, tagS, INK, { a: 'middle' })) : ''); }
        else { const shr = prog(t, tC + 0.1, 0.45, E.io3); l2 = bigLine(S.m2, lerp(fit(S.m2, rtl ? 172 : 210, 1700), tagS, shr), lerp(rtl ? 318 : 330, 750, end), 0); }
        const nm = t >= tN ? unflip(960, grp(`translate(0 ${n1(-18 * ring(t - tN + 0.04, 3, 8))})`, TN(name, nx, mark.y + 88, NS, INK))) : '';
        const av = end > 0 ? unflip(960, Hd.svg(t, { ...oh, ink: INK, dab: OR }) + beat) : Hd.svg(t, { ...oh, ink: INK, dab: OR });
        return { s: sunS + clip(rect(0, 0, W, HZ + 2), back) + shadows + (end > 0 ? mid : clip(rect(0, 0, W, HZ + 2), mid)) + blkF + front + l1 + l2 + nm + av, bg: PAPER }; }); } }
  X.blur = [[3.64, 7.3, 3200], [12.0, 17.8, 1200], [17.8, 18.3, 2600], [18.3, 21.5, 1400], [21.5, 28.6, 1300], [30.4, 34.04, 2200], [34.1, 37.0, 2400], [46.6, 48.4, 2400], [48.4, (S.tName ?? 53.05) - 1.0, 900], [(S.tName ?? 53.05) - 1.0, (S.tName ?? 53.05) + 0.1, 2400]];
};
