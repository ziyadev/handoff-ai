// Film 3 "2:47". Night: the orange light is the only lamp. 58 s, cut to audio/film3 (voice + music at 60 BPM).
import { clamp, lerp, E, prog, spring, ring, key, rng } from '../studio/studio.js';
import { W, H, K, SIL, EMB, EMB2, OR, CR, DIM, DUSK, mw, T, TN, LANG, unflip, clip, circ, rect, poly, grp, cam, throwShadow, wedge, actor, envelope, night, resetIds, n1 } from './lib.js';
import { sceneLate } from './late.js';
import { TEXT } from './text.js';

const { PI, sin, cos, max, min, floor, hypot, atan2 } = Math;
const pop = (t, t0, f = 3.2, z = 0.6) => (t < t0 ? 0 : spring(t - t0, f, z));
const on = (t, a, b = 1e9) => t >= a && t < b;

export const make = (lang = 'en', over = {}) => ({ width: W, height: H, fps: 60, duration: 58, bg: K, setup: async (stage) => {
  LANG.rtl = lang === 'ar'; LANG.id = lang; const S = { ...TEXT[lang], ...over };
  if (LANG.rtl) { const ff = new FontFace('HAr', `url(${new URL('../arfonts/files/readex-pro-arabic-wght-normal.woff2', import.meta.url)}) format('woff2')`, { weight: '160 700', unicodeRange: 'U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFF' }); document.fonts.add(await ff.load()); await document.fonts.load('650 100px HAr', 'جملة'); }
  const N = night(stage); const scenes = []; const add = (t0, t1, draw) => scenes.push({ t0, t1, draw });
  const cue = (t, kind, s = 0.6, x = 0.5, extra = {}) => stage.cue(t, kind, s, LANG.rtl ? 1 - x : x, extra);
  const X = { stage, N, add, cue, pop, on, S };

  // ------------------------------------------------------------ A. 0.00 - 3.64  the clock. The colon is the lamp.
  { const Z = 700; const nw = (str) => { const c = document.createElement('canvas').getContext('2d'); c.font = `800 ${Z}px Geist`; c.letterSpacing = `${-0.04 * Z}px`; return c.measureText(str).width + 0.04 * Z; }; const w2 = nw('2'); const w47 = nw('47'); const gap = 210; const x0 = 960 - (w2 + gap + w47) / 2 + 10; const base = 730; const L = [x0 + w2 + gap / 2, 480];
    const nums = (fill, x2 = '') => TN('2', x0, base, Z, fill, { w: 800, ls: -0.04, x2 }) + TN('47', x0 + w2 + gap, base, Z, fill, { w: 800, ls: -0.04, x2 });
    add(0, 3.64, (t) => { const R = t < 1 ? 250 * pop(t, 0, 3, 0.7) : t < 1.5 ? 250 + 190 * pop(t, 1, 3, 0.7) : 440 + 380 * pop(t, 1.5, 1.6, 0.8); const beat = 1 + 0.05 * ring(t - floor(t), 3, 9);
      const lit = t < 1.5 ? 1 : 1.42; const z = 1 + 0.045 * prog(t, 0, 3.64, E.out2);
      return unflip(960, cam(z, L[0], L[1], circ(L[0], L[1], R * 1.42, EMB2) + circ(L[0], L[1], R, EMB) + clip(circ(L[0], L[1], R * 1.42), throwShadow(nums(K, `stroke="${K}" stroke-width="8"`), L, 2.6, 190))
        + nums(SIL) + clip(circ(L[0], L[1], R * 1.42 * lit), nums(DIM)) + clip(circ(L[0], L[1], R * lit), nums(CR))
        + circ(L[0], L[1] - 118, 50 * beat, OR) + circ(L[0], L[1] + 118, 50 * beat, OR)
        + (t >= 2.22 ? (LANG.rtl ? TN(S.am, x0 + 14, base + 165, 120, CR, { w: 650, a: 'end', ls: 0, x2: 'direction="rtl"' }) : TN(S.am, x0 + w2 + gap + w47 - 14, base + 150, 120, CR, { w: 700, a: 'end', ls: 0 })) : ''))); }); }

  // ------------------------------------------------------------ B. 3.64 - 7.00  the same receipt, again and again
  const fallTimes = [4.32, 5.0, 5.5, 5.88, 6.16, 6.38, 6.56, 6.7, 6.82, 6.92, 7.0, 7.08];
  { const r = rng(11); const pile = fallTimes.map((tl, i) => ({ tl, x: 1330 + (i ? (r() - 0.5) * 360 : 0), y: 900 - i * 38, rot: i ? (r() - 0.5) * 34 : -6, r0: (r() - 0.5) * 240 }));
    for (const p of pile.slice(0, 9)) { cue(p.tl, 'land', 0.5, 0.7); } cue(3.64, 'impact', 0.8, 0.5);
    const cone = [[1070, -10], [1590, -10], [1850, 1090], [810, 1090]];
    add(3.64, 7.0, (t) => { let envs = ''; let sh = '';
      for (const p of pile) { const u = clamp((t - (p.tl - 0.62)) / 0.62); if (u <= 0) { continue; } const g = u * u; const y = lerp(-220, p.y, g); const land = t - p.tl; const sq = land > 0 ? 1 + 0.06 * ring(land, 4, 9) : 1; const rot = lerp(p.r0, p.rot, E.out2(u));
        if (u < 1) { sh += `<ellipse cx="${n1(p.x)}" cy="952" rx="${n1(lerp(40, 215, g))}" ry="${n1(lerp(8, 34, g))}" fill="${K}"/>`; }
        envs += grp(`translate(0 ${n1((1 - sq) * 60)})`, envelope(p.x, y, 400, rot)); }
      const z = 1 + 0.04 * prog(t, 3.64, 3.4, E.lin);
      return cam(z, 1330, 700, poly(cone, EMB2) + poly([[1120, -10], [1540, -10], [1720, 1090], [940, 1090]], EMB) + `<ellipse cx="1330" cy="952" rx="470" ry="74" fill="${OR}"/>` + sh + envs)
        + T(S.b[0], 120, LANG.rtl ? 470 : 500, 170, CR) + T(S.b[1], 120, LANG.rtl ? 710 : 680, 170, CR); }); }

  sceneLate(X);
  const blur = [[3.64, 7.0, 700]];
  return (t) => { resetIds(); let s = ''; let bg = K; for (const sc of scenes) { if (t >= sc.t0 && t < sc.t1) { const o = sc.draw(t); if (typeof o === 'string') { s += o; } else { s += o.s; bg = o.bg ?? bg; } } } N.show(s, bg); N.speed(t, X.blur ?? blur); };
} });
export default make('en');
