// Handoff film studio: a deterministic, seekable 3D stage made of DOM "sheets".
// Every sheet is a top-level element with its own model-view-projection matrix3d, a z-index from a
// painter's sort and a per-sheet blur from the depth of field. Nothing reads the clock: film.frame(t) sets
// properties, stage.layout() does the maths, stage.commit() writes the DOM. See STUDIO.md.
import { AGENTS } from './avatar/agents.js';
import { paint, play } from './avatar/engine.js';

// ---------------------------------------------------------------- maths
const { abs, cos, sin, tan, PI, sqrt, exp, min, max, floor, ceil, hypot, atan2 } = Math;
export const clamp = (v, a = 0, b = 1) => max(a, min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const mix = (a, b, t) => (Array.isArray(a) ? a.map((v, i) => lerp(v, b[i], t)) : lerp(a, b, t));
export const map = (v, a, b, c = 0, d = 1) => lerp(c, d, clamp((v - a) / (b - a)));
export const rad = (d) => (d * PI) / 180;
export const E = {
  lin: (u) => u,
  in2: (u) => u * u, out2: (u) => 1 - (1 - u) ** 2, io2: (u) => (u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) ** 2),
  in3: (u) => u ** 3, out3: (u) => 1 - (1 - u) ** 3, io3: (u) => (u < 0.5 ? 4 * u ** 3 : 1 - 4 * (1 - u) ** 3),
  in4: (u) => u ** 4, out4: (u) => 1 - (1 - u) ** 4, io4: (u) => (u < 0.5 ? 8 * u ** 4 : 1 - 8 * (1 - u) ** 4),
  out5: (u) => 1 - (1 - u) ** 5, io5: (u) => (u < 0.5 ? 16 * u ** 5 : 1 - 16 * (1 - u) ** 5),
  inExpo: (u) => (u <= 0 ? 0 : 2 ** (10 * u - 10)), outExpo: (u) => (u >= 1 ? 1 : 1 - 2 ** (-10 * u)),
  mj: (u) => u * u * u * (10 - 15 * u + 6 * u * u), // minimum jerk: how a hand moves
  back: (u, s = 1.4) => 1 + (s + 1) * (u - 1) ** 3 + s * (u - 1) ** 2, // overshoots, then settles
  antic: (u, s = 1.2) => u * u * ((s + 1) * u - s), // dips back before it goes
};
/** tween(t, t0, dur, from, to, ease): clamped, values may be arrays */
export const tween = (t, t0, d, a, b, e = E.io3) => mix(a, b, e(clamp((t - t0) / d)));
/** 0..1 progress */
export const prog = (t, t0, d, e = E.lin) => e(clamp((t - t0) / d));
/** step response of a damped spring: 0 at t=0, settles on 1. f = Hz, z = damping ratio (<1 bounces) */
export const spring = (t, f = 2.6, z = 0.55) => {
  if (t <= 0) { return 0; }
  const w = 2 * PI * f;
  if (z >= 1) { return 1 - exp(-w * t) * (1 + w * t); }
  const wd = w * sqrt(1 - z * z);
  return 1 - exp(-z * w * t) * (cos(wd * t) + ((z * w) / wd) * sin(wd * t));
};
/** a decaying wobble that starts and ends at 0: good for "land" hits. */
export const ring = (t, f = 5, decay = 6) => (t <= 0 ? 0 : exp(-decay * t) * sin(2 * PI * f * t));
/** keyframes [[t, value, ease?], ...]; ease belongs to the segment that ENDS on that key */
export const key = (t, k, e0 = E.io3) => {
  if (t <= k[0][0]) { return k[0][1]; }
  for (let i = 1; i < k.length; i++) {
    if (t <= k[i][0]) { return mix(k[i - 1][1], k[i][1], (k[i][2] ?? e0)(clamp((t - k[i - 1][0]) / (k[i][0] - k[i - 1][0] || 1)))); }
  }
  return k.at(-1)[1];
};
/** a smooth path through timed points [[t, value, {stop}], ...] (cubic Hermite, velocity continuous through keys).
 *  stop: true makes the move settle on that key. Use for cameras that must never cut. */
export const path = (k) => {
  const n = k.length; const dim = Array.isArray(k[0][1]) ? k[0][1].length : 0; const V = (i) => (dim ? k[i][1] : [k[i][1]]);
  const m = k.map((q, i) => {
    if (q[2]?.stop || i === 0 || i === n - 1) { return V(i).map(() => 0); }
    const [a, b, c] = [V(i - 1), V(i), V(i + 1)]; const h0 = k[i][0] - k[i - 1][0]; const h1 = k[i + 1][0] - k[i][0];
    return b.map((v, j) => { const d0 = (v - a[j]) / h0; const d1 = (c[j] - v) / h1; if (d0 * d1 <= 0) { return 0; } const w1 = 2 * h1 + h0; const w2 = h1 + 2 * h0; return ((w1 + w2) / (w1 / d0 + w2 / d1)) * (q[2]?.tension ?? 1); }); // monotone (Fritsch-Carlson): never overshoots a key
  });
  return (t) => {
    if (t <= k[0][0]) { return k[0][1]; } if (t >= k[n - 1][0]) { return k[n - 1][1]; }
    let i = 1; while (k[i][0] < t) { i++; }
    const h = k[i][0] - k[i - 1][0]; const u = (t - k[i - 1][0]) / h; const u2 = u * u; const u3 = u2 * u; const [a, b] = [V(i - 1), V(i)];
    const o = a.map((v, j) => (2 * u3 - 3 * u2 + 1) * v + (u3 - 2 * u2 + u) * h * m[i - 1][j] + (3 * u2 - 2 * u3) * b[j] + (u3 - u2) * h * m[i][j]);
    return dim ? o : o[0];
  };
};
export const rng = (seed = 1) => { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const hash = (i, s) => { let x = (i * 374761393 + s * 668265263) | 0; x = (x ^ (x >>> 13)) * 1274126177; return (((x ^ (x >>> 16)) >>> 0) / 4294967296) * 2 - 1; };
/** smooth seeded noise in -1..1 */
export const noise = (x, seed = 0) => { const i = floor(x); const u = x - i; const s = u * u * u * (u * (u * 6 - 15) + 10); return lerp(hash(i, seed), hash(i + 1, seed), s); };
export const fbm = (x, seed = 0) => noise(x, seed) * 0.6 + noise(x * 2.13, seed + 7) * 0.28 + noise(x * 4.7, seed + 13) * 0.12;
/** musical time: const B = beats(100); B.bar(4) → seconds at the start of bar 4 (0-based); B.beat(n); B.at(bar, beat) */
export const beats = (bpm, per = 4, offset = 0) => { const b = 60 / bpm; return { bpm, b, barLen: b * per, bar: (n) => offset + n * b * per, beat: (n) => offset + n * b, at: (bar, beat = 0) => offset + (bar * per + beat) * b, snap: (t, div = 1) => offset + Math.round((t - offset) / (b / div)) * (b / div) }; };

// 4x4 matrices, column-major (the order CSS matrix3d wants). World: x right, y down, z toward the viewer.
export const M = {
  id: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  mul: (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) { for (let r = 0; r < 4; r++) { o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; } } return o; },
  t: (x, y, z = 0) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1],
  s: (x, y = x, z = 1) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1],
  rx: (d) => { const c = cos(rad(d)); const s = sin(rad(d)); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; },
  ry: (d) => { const c = cos(rad(d)); const s = sin(rad(d)); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; },
  rz: (d) => { const c = cos(rad(d)); const s = sin(rad(d)); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; },
  pt: (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * (p[2] ?? 0) + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * (p[2] ?? 0) + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * (p[2] ?? 0) + m[14]],
  inv: (m) => { // general inverse
    const a = m; const o = new Array(16);
    const b00 = a[0] * a[5] - a[1] * a[4]; const b01 = a[0] * a[6] - a[2] * a[4]; const b02 = a[0] * a[7] - a[3] * a[4]; const b03 = a[1] * a[6] - a[2] * a[5]; const b04 = a[1] * a[7] - a[3] * a[5]; const b05 = a[2] * a[7] - a[3] * a[6];
    const b06 = a[8] * a[13] - a[9] * a[12]; const b07 = a[8] * a[14] - a[10] * a[12]; const b08 = a[8] * a[15] - a[11] * a[12]; const b09 = a[9] * a[14] - a[10] * a[13]; const b10 = a[9] * a[15] - a[11] * a[13]; const b11 = a[10] * a[15] - a[11] * a[14];
    const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06; const d = 1 / det;
    o[0] = (a[5] * b11 - a[6] * b10 + a[7] * b09) * d; o[1] = (a[2] * b10 - a[1] * b11 - a[3] * b09) * d; o[2] = (a[13] * b05 - a[14] * b04 + a[15] * b03) * d; o[3] = (a[10] * b04 - a[9] * b05 - a[11] * b03) * d;
    o[4] = (a[6] * b08 - a[4] * b11 - a[7] * b07) * d; o[5] = (a[0] * b11 - a[2] * b08 + a[3] * b07) * d; o[6] = (a[14] * b02 - a[12] * b05 - a[15] * b01) * d; o[7] = (a[8] * b05 - a[10] * b02 + a[11] * b01) * d;
    o[8] = (a[4] * b10 - a[5] * b08 + a[7] * b06) * d; o[9] = (a[1] * b08 - a[0] * b10 - a[3] * b06) * d; o[10] = (a[12] * b04 - a[13] * b02 + a[15] * b00) * d; o[11] = (a[9] * b02 - a[8] * b04 - a[11] * b00) * d;
    o[12] = (a[5] * b07 - a[4] * b09 - a[6] * b06) * d; o[13] = (a[0] * b09 - a[1] * b07 + a[2] * b06) * d; o[14] = (a[13] * b01 - a[12] * b03 - a[14] * b00) * d; o[15] = (a[8] * b03 - a[9] * b01 + a[10] * b00) * d; return o;
  },
};
const V3 = { sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k], dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], len: (a) => hypot(a[0], a[1], a[2]), norm: (a) => { const l = hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; } };
export { V3 };

// ---------------------------------------------------------------- DOM helpers
export const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'style' && typeof v === 'object') { Object.assign(el.style, v); } else if (k === 'class') { el.className = v; } else if (k === 'html') { el.innerHTML = v; } else { el.setAttribute(k, v); } }
  for (const kid of kids.flat()) { if (kid != null) { el.append(kid); } }
  return el;
};
const shadowCache = new Map();
/** a blurred rounded rectangle as a data URL; soft = blur as a fraction of the short side */
const shadowImage = (aspect, soft, radius) => {
  const a = Math.round(aspect * 8) / 8; const s = Math.round(soft * 40) / 40; const key2 = `${a}|${s}|${radius}`;
  if (shadowCache.has(key2)) { return shadowCache.get(key2); }
  const short = 72; const w = a >= 1 ? short * a : short; const hh = a >= 1 ? short : short / a; const blur = max(0.6, s * short); const pad = blur * 4.6;
  const c = document.createElement('canvas'); c.width = ceil(w + pad * 2); c.height = ceil(hh + pad * 2); const x = c.getContext('2d'); x.filter = `blur(${blur}px)`; x.fillStyle = '#000'; x.beginPath(); x.roundRect(pad, pad, w, hh, min(radius * short, short / 2)); x.fill();
  const o = { url: c.toDataURL(), padX: pad / w, padY: pad / hh }; shadowCache.set(key2, o); return o;
};

// ---------------------------------------------------------------- stage
/**
 * createStage({ width, height, bg, root }) → stage
 *   stage.sheet(el | html, { w, h, ...props }) → sheet     stage.cue(t, kind, strength, x)
 *   stage.camera = { pos, target, roll, lens, focus, aperture, shake, near }
 *   stage.layout() / stage.commit() / stage.project([x,y,z]) / stage.screenOf(sheet, [lx, ly])
 */
export const createStage = ({ width = 1920, height = 1080, bg = '#F5F3EF', root = document.body, ink = '#1C1B19' } = {}) => {
  root.style.cssText += `;margin:0;width:${width}px;height:${height}px;overflow:hidden;background:${bg};position:relative`;
  const sheets = []; const cues = [];
  const camera = { pos: [0, 0, 2000], target: [0, 0, 0], roll: 0, lens: 50, focus: null, aperture: 0, maxBlur: 48, shake: 0, shakeSeed: 3, shakeSpeed: 0.35, near: 60, t: 0 };
  let VP = null; let F = 1; let camBasis = null;
  const stage = { width, height, bg, ink, root, sheets, cues, camera, light: V3.norm([-0.25, -0.62, 1]) };

  const defaults = () => ({ pos: [0, 0, 0], rot: [0, 0, 0], scale: 1, opacity: 1, parent: null, space: 'world', order: 0, blur: null, dof: true, visible: true, anchor: [0.5, 0.5], shadow: null, shade: 0, pre: null });
  /** A sheet. props: pos [x,y,z], rot [rx,ry,rz] degrees (applied z, then y, then x... i.e. M = T·Rx·Ry·Rz·S), scale (number or [sx,sy]),
   *  opacity, parent (another sheet: transforms chain, and the child sorts right above its root), space 'world' | 'screen' (px, no camera),
   *  order (sort bias among siblings), blur (px on screen, overrides depth of field), dof false to stay sharp,
   *  shadow { z | on: sheet, strength, soft, radius } , shade true (darkens as it turns from the light), pre (extra matrix). */
  stage.sheet = (content, o = {}) => {
    const el = typeof content === 'string' ? h('div', { html: content }) : content;
    const wrap = h('div', { class: 'sheet' }, el); wrap.style.cssText = `position:absolute;left:0;top:0;transform-origin:0 0;width:${o.w}px;height:${o.h}px;backface-visibility:visible`;
    root.append(wrap);
    const s = { ...defaults(), ...o, el: wrap, content: el, id: sheets.length, kids: [], _c: {}, segs: null, shadowEl: null, shadeEl: null };
    s.set = (p) => Object.assign(s, p);
    /** cut the sheet into n strips along 'x' (vertical creases) or 'y'; then set s.creases = [angle°, ...] (n-1 hinges) or s.curl = total°.
     *  The content is cloned as it stands now: call again to re-snapshot. pivot = index of the strip that stays put. */
    s.segment = (n, axis = 'x', pivot = floor(n / 2)) => {
      if (s.segs) { for (const g of s.segs.list) { g.el.remove(); } }
      const list = []; const size = axis === 'x' ? s.w / n : s.h / n;
      for (let i = 0; i < n; i++) {
        const lap = i < n - 1 ? 0.6 : 0; const c = el.cloneNode(true); c.style.position = 'absolute'; c.style.left = axis === 'x' ? `${-i * size}px` : '0'; c.style.top = axis === 'y' ? `${-i * size}px` : '0'; c.style.width = `${s.w}px`; c.style.height = `${s.h}px`;
        const shade = h('div'); shade.style.cssText = 'position:absolute;inset:0;background:#1C1B19;opacity:0;pointer-events:none';
        const g = h('div', {}, c, shade); g.style.cssText = `position:absolute;left:0;top:0;transform-origin:0 0;overflow:hidden;width:${axis === 'x' ? size + lap : s.w}px;height:${axis === 'y' ? size + lap : s.h}px`;
        const back = h('div'); back.style.cssText = `position:absolute;inset:0;background:${s.back || '#ECE9E2'};display:none;pointer-events:none`; g.insertBefore(back, shade); root.append(g); list.push({ el: g, shade, back, _c: {} });
      }
      s.segs = { n, axis, pivot, size, list }; s.creases = s.creases ?? null; s.curl = s.curl ?? 0; return s;
    };
    s.unsegment = () => { if (s.segs) { for (const g of s.segs.list) { g.el.remove(); } s.segs = null; } return s; };
    if (o.parent) { o.parent.kids.push(s); }
    sheets.push(s); return s;
  };
  stage.remove = (s) => { s.el.remove(); s.unsegment(); s.shadowEl?.remove(); const i = sheets.indexOf(s); if (i >= 0) { sheets.splice(i, 1); } };

  const local = (s) => {
    const sc = Array.isArray(s.scale) ? s.scale : [s.scale, s.scale];
    let m = M.t(s.pos[0], s.pos[1], s.pos[2] ?? 0);
    if (s.rot[0]) { m = M.mul(m, M.rx(s.rot[0])); } if (s.rot[1]) { m = M.mul(m, M.ry(s.rot[1])); } if (s.rot[2]) { m = M.mul(m, M.rz(s.rot[2])); }
    if (s.pre) { m = M.mul(m, s.pre); }
    if (sc[0] !== 1 || sc[1] !== 1) { m = M.mul(m, M.s(sc[0], sc[1], 1)); }
    return m;
  };
  const worldOf = (s) => { if (s._wf === stage._frame) { return s._w; } const l = local(s); s._w = s.parent ? M.mul(worldOf(s.parent), l) : l; s._wf = stage._frame; return s._w; };
  const rootOf = (s) => { let r = s; while (r.parent) { r = r.parent; } return r; };
  stage.worldOf = worldOf;

  const setupCamera = () => {
    const c = camera; let pos = c.pos; let target = c.target; let roll = c.roll;
    if (c.shake) { const q = c.t * c.shakeSpeed; const d = V3.len(V3.sub(target, pos)); const a = c.shake;
      pos = [pos[0] + fbm(q, c.shakeSeed) * a, pos[1] + fbm(q + 31.7, c.shakeSeed + 1) * a * 0.8, pos[2] + fbm(q * 0.7 + 11, c.shakeSeed + 2) * a * 0.6];
      target = [target[0] + fbm(q * 1.2 + 5, c.shakeSeed + 3) * a * 0.45 * (d / 1500), target[1] + fbm(q * 1.2 + 9, c.shakeSeed + 4) * a * 0.4 * (d / 1500), target[2]];
      roll += fbm(q * 0.6 + 40, c.shakeSeed + 5) * a * 0.012; }
    const f = V3.norm(V3.sub(target, pos)); let down = [0, 1, 0]; if (abs(V3.dot(f, down)) > 0.9995) { down = [0, 0, -1]; }
    let r = V3.norm(V3.cross(f, down)); let d = V3.cross(r, f); // camera space: r → screen right, d → screen down, f → depth
    if (roll) { const cr = cos(rad(roll)); const sr = sin(rad(roll)); const r2 = V3.add(V3.mul(r, cr), V3.mul(d, sr)); d = V3.add(V3.mul(d, cr), V3.mul(r, -sr)); r = r2; }
    F = (c.lens / 36) * width; camBasis = { pos, r, d, f, focus: c.focus ?? V3.len(V3.sub(target, pos)) };
    // rows: x' = F·xc + W/2·depth, y' = F·yc + H/2·depth, w' = depth
    const row = (v, k, cx) => [v[0] * k + f[0] * cx, v[1] * k + f[1] * cx, v[2] * k + f[2] * cx];
    const X = row(r, F, width / 2); const Y = row(d, F, height / 2); const W = f; const tr = (v) => -V3.dot(v, pos);
    VP = [X[0], Y[0], 0, W[0], X[1], Y[1], 0, W[1], X[2], Y[2], 0, W[2], tr(X), tr(Y), 0, tr(W)];
  };
  /** world point → { x, y, depth } on screen */
  stage.project = (p) => { const w = VP[3] * p[0] + VP[7] * p[1] + VP[11] * p[2] + VP[15]; return { x: (VP[0] * p[0] + VP[4] * p[1] + VP[8] * p[2] + VP[12]) / w, y: (VP[1] * p[0] + VP[5] * p[1] + VP[9] * p[2] + VP[13]) / w, depth: w }; };
  /** a point given in the sheet's own pixels (0..w, 0..h) → screen */
  stage.screenOf = (s, [lx, ly]) => (s.space === 'screen' ? (() => { const m = worldOf(s); const q = M.pt(m, [lx - s.w * s.anchor[0], ly - s.h * s.anchor[1], 0]); return { x: q[0], y: q[1], depth: 1 }; })() : stage.project(M.pt(worldOf(s), [lx - s.w * s.anchor[0], ly - s.h * s.anchor[1], 0])));
  stage.worldPoint = (s, [lx, ly], lift = 0) => M.pt(worldOf(s), [lx - s.w * s.anchor[0], ly - s.h * s.anchor[1], lift]);
  stage.F = () => F;

  const cssOf = (m) => `matrix3d(${m.map((v) => (abs(v) < 1e-9 ? 0 : +v.toFixed(7))).join(',')})`;
  const flat = (mvp) => [mvp[0], mvp[1], 0, mvp[3], mvp[4], mvp[5], 0, mvp[7], 0, 0, 1, 0, mvp[12], mvp[13], 0, mvp[15]];
  const blurFor = (depth) => { const c = camera; if (!c.aperture) { return 0; } return min(c.maxBlur, c.aperture * F * abs(1 / camBasis.focus - 1 / max(depth, 1))); };

  /** computes everything for the current properties; returns the draw list (no DOM writes) */
  stage.layout = () => {
    stage._frame = (stage._frame ?? 0) + 1; setupCamera(); const items = [];
    const put = (s, el, cache, mw, w, hh, extra = {}) => {
      const screen = s.space === 'screen'; const m = screen ? mw : M.mul(VP, mw); const cs = [[0, 0], [w, 0], [w, hh], [0, hh], [w / 2, hh / 2]].map((p) => { const ww = m[3] * p[0] + m[7] * p[1] + m[15]; return [(m[0] * p[0] + m[4] * p[1] + m[12]) / ww, (m[1] * p[0] + m[5] * p[1] + m[13]) / ww, ww]; });
      const depth = screen ? 1 : cs[4][2]; const minW = min(cs[0][2], cs[1][2], cs[2][2], cs[3][2]);
      let op = (extra.opacity ?? 1); let vis = op > 0.003 && s.visible !== false; for (let p = s.parent; p && vis; p = p.parent) { if (p.visible === false) { vis = false; } }
      if (!screen) { if (minW < camera.near * 0.35 || depth < camera.near) { vis = false; } }
      const xs = cs.slice(0, 4).map((c) => c[0]); const ys = cs.slice(0, 4).map((c) => c[1]);
      if (vis && (max(...xs) < -200 || min(...xs) > width + 200 || max(...ys) < -200 || min(...ys) > height + 200) && minW > 0) { vis = false; }
      const k = hypot(cs[1][0] - cs[0][0], cs[1][1] - cs[0][1]) / (w || 1); // screen px per local px along the top edge
      const sb = extra.blur ?? (s.blur != null ? s.blur : s.dof && !screen ? blurFor(depth) : 0);
      items.push({ s, el, cache, css: cssOf(screen ? m : flat(m)), depth, corners: cs, vis, op, k, blur: sb, extra });
      return items.at(-1);
    };
    for (const s of sheets) {
      let op = s.opacity; for (let p = s.parent; p; p = p.parent) { op *= p.opacity; }
      const mw = worldOf(s); const base = M.mul(mw, M.t(-s.w * s.anchor[0], -s.h * s.anchor[1], 0));
      let shade = 0;
      if (s.shade && s.space !== 'screen') { const n = V3.norm([mw[8], mw[9], mw[10]]); const toCam = V3.dot(n, V3.sub(camBasis.pos, [mw[12], mw[13], mw[14]])) >= 0 ? 1 : -1; shade = clamp(0.5 - 0.5 * V3.dot(n, stage.light) * toCam) * (s.shade === true ? 0.34 : s.shade); }
      if (s.segs) {
        const { n, axis, pivot, size, list } = s.segs; const ang = s.creases ?? Array.from({ length: n - 1 }, () => (s.curl ?? 0) / (n - 1));
        const A = [M.id()]; for (let i = 1; i < n; i++) { A.push(M.mul(M.mul(A[i - 1], axis === 'x' ? M.t(size, 0, 0) : M.t(0, size, 0)), axis === 'x' ? M.ry(ang[i - 1]) : M.rx(-ang[i - 1]))); }
        const fix = M.mul(axis === 'x' ? M.t(pivot * size, 0, 0) : M.t(0, pivot * size, 0), M.inv(A[pivot]));
        for (let i = 0; i < n; i++) { const mm = M.mul(base, M.mul(fix, A[i])); let sh2 = 0; const nn = V3.norm([mm[8], mm[9], mm[10]]); const ctr = M.pt(mm, axis === 'x' ? [size / 2, s.h / 2, 0] : [s.w / 2, size / 2, 0]); const tc = V3.dot(nn, V3.sub(camBasis.pos, ctr)) >= 0 ? 1 : -1; if (s.shade) { sh2 = clamp(0.5 - 0.5 * V3.dot(nn, stage.light) * tc) * (s.shade === true ? 0.34 : s.shade); }
          put(s, list[i].el, list[i]._c, mm, axis === 'x' ? size + 0.6 : s.w, axis === 'y' ? size + 0.6 : s.h, { opacity: op, seg: i, shade: sh2, shadeEl: list[i].shade, back: tc < 0 && s.back ? list[i].back : null, backEl: list[i].back }); }
        put(s, s.el, s._c, base, s.w, s.h, { opacity: 0 });
      } else {
        if (s.thick && s.space !== 'screen') { if (!s.edgeEls) { const r = getComputedStyle(s.content).borderRadius; s.edgeEls = [0, 1].map(() => { const e = h('div'); e.style.cssText = `position:absolute;left:0;top:0;transform-origin:0 0;width:${s.w}px;height:${s.h}px;background:${s.edge || '#CFCAC0'};border-radius:${r};pointer-events:none`; e._c = {}; root.append(e); return e; }); }
          s.edgeEls.forEach((e, i) => put(s, e, e._c, M.mul(base, M.t(0, 0, -s.thick * (i ? 1 : 0.5))), s.w, s.h, { opacity: op, edge: true })); }
        put(s, s.el, s._c, base, s.w, s.h, { opacity: op, shade }); }
      if (s.edgeEls && (s.segs || !s.thick)) { for (const e of s.edgeEls) { items.push({ s, el: e, cache: e._c, css: '', depth: 0, corners: [], vis: false, op: 0, k: 1, blur: 0, extra: { edge: true } }); } }
      let alive = s.visible !== false; for (let p = s.parent; p && alive; p = p.parent) { if (p.visible === false) { alive = false; } }
      if (s.shadow && alive && op > 0.01 && s.space !== 'screen') {
        const sh = s.shadow; const L = stage.light; const c = M.pt(mw, [(0.5 - s.anchor[0]) * s.w, (0.5 - s.anchor[1]) * s.h, 0]); let hgt; let sm; let host = null;
        if (sh.on) { // onto another sheet's plane
          const pw = worldOf(sh.on); const n = V3.norm([pw[8], pw[9], pw[10]]); const p0 = [pw[12], pw[13], pw[14]]; hgt = V3.dot(V3.sub(c, p0), n); const denom = V3.dot(L, n) || 1e-6; const hit = V3.sub(c, V3.mul(L, hgt / denom));
          const inv = M.inv(pw); const lp = M.pt(inv, hit); const rz = s.rot[2] - 0; sm = M.mul(pw, M.mul(M.t(lp[0], lp[1], 0.01), M.rz(rz))); host = sh.on;
        } else { const gz = sh.z ?? 0; hgt = c[2] - gz; const hit = [c[0] - (L[0] * hgt) / L[2], c[1] - (L[1] * hgt) / L[2], gz]; sm = M.mul(M.t(hit[0], hit[1], hit[2]), M.rz(s.rot[2])); }
        hgt = abs(hgt); const sc = Array.isArray(s.scale) ? s.scale : [s.scale, s.scale]; let ps = 1; for (let p = s.parent; p; p = p.parent) { ps *= Array.isArray(p.scale) ? p.scale[0] : p.scale; }
        const w = s.w * sc[0] * ps * max(0.15, abs(cos(rad(s.rot[1])))); const hh = s.h * sc[1] * ps * max(0.15, abs(cos(rad(s.rot[0])))); const short = min(w, hh);
        const cd = VP[3] * c[0] + VP[7] * c[1] + VP[11] * c[2] + VP[15]; const dofW = cd > 1 ? (blurFor(cd) * cd) / F : 0; const soft = clamp(((sh.soft ?? 10) + hgt * (sh.spread ?? 0.22) + dofW * 1.6) / short, 0.02, 0.9); const img = shadowImage(w / hh, soft, (sh.radius ?? 20) / short);
        if (!s.shadowEl) { s.shadowEl = h('div'); s.shadowEl.style.cssText = 'position:absolute;left:0;top:0;transform-origin:0 0;background-size:100% 100%;pointer-events:none'; root.append(s.shadowEl); s._sc = {}; }
        const W2 = w * (1 + 2 * img.padX); const H2 = hh * (1 + 2 * img.padY); if (s._simg !== img.url) { s.shadowEl.style.backgroundImage = `url(${img.url})`; s._simg = img.url; }
        const dim = `${W2.toFixed(1)}|${H2.toFixed(1)}`; if (s._sdim !== dim) { s.shadowEl.style.width = `${W2.toFixed(1)}px`; s.shadowEl.style.height = `${H2.toFixed(1)}px`; s._sdim = dim; }
        const it = put({ ...s, space: 'world', blur: null, dof: true, visible: true }, s.shadowEl, s._sc, M.mul(sm, M.t(-W2 / 2, -H2 / 2, 0)), W2, H2, { opacity: op * (sh.strength ?? 0.3) / (1 + hgt * (sh.fade ?? 0.0016)), isShadow: true, host, blur: 0 });
        it.src = s;
      } else if (s.shadowEl) { items.push({ s, el: s.shadowEl, cache: s._sc, css: '', depth: 0, corners: [], vis: false, op: 0, k: 1, blur: 0, extra: { isShadow: true } }); }
    }
    // painter's sort: roots far → near; a root's shadow-receivers, then descendants, sit right above it
    for (const it of items) { const s = it.src ?? it.s; const r = it.extra.host ? rootOf(it.extra.host) : rootOf(s); it.screen = s.space === 'screen' && !it.extra.isShadow; it.root = r; }
    const rootDepth = new Map(); for (const it of items) { if (!it.extra.isShadow && !it.extra.edge && it.extra.seg == null && it.s === it.root && it.el === it.s.el) { rootDepth.set(it.root, it.depth - (it.root.order ?? 0)); } }
    const tier = (it) => (it.extra.isShadow ? (it.extra.host ? 1 : -1) : it.extra.edge ? (it.s === it.root ? -0.5 : 1.5) : it.s === it.root ? 0 : 2);
    items.sort((a, b) => (a.screen - b.screen) || ((rootDepth.get(b.root) ?? b.depth) - (rootDepth.get(a.root) ?? a.depth)) || (a.root.id - b.root.id) || (tier(a) - tier(b)) || ((a.s.order ?? 0) - (b.s.order ?? 0)) || (tier(a) === 0 && a.extra.seg != null ? b.depth - a.depth : 0) || (a.s.id - b.s.id));
    // ground shadows must not cover roots that are farther than their caster but nearer than the ground: keep them just under their caster's root
    stage._items = items; return items;
  };
  const write = (cache, el, k, v) => { if (cache[k] !== v) { cache[k] = v; el.style[k] = v; } };
  stage.commit = () => {
    const items = stage._items; let z = 1;
    for (const it of items) {
      const { el, cache } = it; if (!it.vis) { write(cache, el, 'display', 'none'); continue; }
      write(cache, el, 'display', 'block'); write(cache, el, 'transform', it.css); write(cache, el, 'zIndex', String(z++)); write(cache, el, 'opacity', it.op >= 0.999 ? '1' : it.op.toFixed(4));
      const lb = it.blur / max(it.k, 1e-4); write(cache, el, 'filter', it.blur > 0.35 ? `blur(${lb.toFixed(2)}px)` : 'none');
      if (it.extra.backEl) { const be = it.extra.backEl; write(be._c ?? (be._c = {}), be, 'display', it.extra.back ? 'block' : 'none'); }
      if (it.extra.shadeEl) { write(it.extra.shadeEl._c ?? (it.extra.shadeEl._c = {}), it.extra.shadeEl, 'opacity', it.extra.shade.toFixed(3)); }
      else if (it.s.shade && !it.extra.isShadow) { const s = it.s; if (!s.shadeEl) { s.shadeEl = h('div'); s.shadeEl.style.cssText = 'position:absolute;inset:0;background:#1C1B19;opacity:0;pointer-events:none;border-radius:inherit'; s.shadeEl._c = {}; s.shadeEl.style.borderRadius = getComputedStyle(s.content).borderRadius; s.el.append(s.shadeEl); } write(s.shadeEl._c, s.shadeEl, 'opacity', (it.extra.shade ?? 0).toFixed(3)); }
    }
  };
  /** how far (px) the fastest visible thing travels on screen between two layouts; the renderer turns this into sub-frame samples */
  stage.snapshot = () => stage._items.filter((it) => it.vis && it.op > 0.04 && !it.extra.isShadow && !it.extra.edge).map((it) => ({ el: it.el, c: it.corners, blur: it.blur }));
  stage.motion = (a, b) => {
    const mapB = new Map(b.map((q) => [q.el, q])); let worst = 0; const cl = (v, lim) => clamp(v, -300, lim + 300);
    for (const q of a) { const p = mapB.get(q.el); if (!p) { continue; } let d = 0; for (let i = 0; i < 5; i++) { if (q.c[i][2] <= 0 || p.c[i][2] <= 0) { continue; } d = max(d, hypot(cl(q.c[i][0], width) - cl(p.c[i][0], width), cl(q.c[i][1], height) - cl(p.c[i][1], height))); }
      worst = max(worst, d / (1 + q.blur / 2.5)); }
    return worst;
  };
  /** cue for the sound mix. kind: typing | click | whoosh | land | stamp | avatar | … ; strength 0..1; x = 0..1 across the screen */
  stage.cue = (t, kind, strength = 1, x = 0.5, extra = {}) => { cues.push({ t: +t.toFixed(4), kind, strength: +clamp(strength, 0, 1.5).toFixed(3), x: +clamp(x).toFixed(3), ...extra }); };
  return stage;
};

// ---------------------------------------------------------------- avatars (the approved brush engine, drawn as SVG so they stay sharp at any zoom)
let avatarId = 0;
/** avatar('fixer', { size, ink, dab }) → { el, go(state, t), draw(t), state(t) }. Call go() in time order during setup; draw(t) any time. */
export const avatar = (name, { size = 120, ink: ink0 = '#1C1B19', dab: dab0 = '#E53E1E', first = 'idle', stage = null, x = 0.5, dabOn = null } = {}) => { let ink = ink0; let dab = dab0;
  const agent = typeof name === 'string' ? AGENTS[name] : name; const film = play(agent, first); const id = `av${avatarId++}`;
  const el = h('div', { class: 'avatar' }); el.style.cssText = `width:${size}px;height:${size}px;display:block`;
  let last = -1; let last2 = null;
  const svg = (layers) => { let body = ''; let defs = ''; let n = 0;
    for (const l of layers) { if (l.k === 'cut') { const m = `${id}m${n++}`; defs += `<mask id="${m}" maskUnits="userSpaceOnUse" x="-8" y="-8" width="116" height="116"><rect x="-8" y="-8" width="116" height="116" fill="#fff"/><path d="${l.d}" fill="#000" stroke="#000" stroke-width="${l.w ?? 0}" stroke-linejoin="miter" stroke-miterlimit="2.5"/></mask>`; body = `<g mask="url(#${m})">${body}</g>`; } else { body += `<path d="${l.d}" fill="${l.k === 'dab' ? dab : ink}"/>`; } }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8 -8 116 116" width="${size}" height="${size}" style="display:block;overflow:visible"><defs>${defs}</defs>${body}</svg>`; };
  const api = { el, agent, film, size,
    go: (state, t) => { const e = film.go(state, Math.floor(t * 24) / 24 + 1e-4); if (e && stage) { stage.cue(t + 0.3, 'state', 0.6, x, { agent: agent.name, state }); } return api; },
    draw: (t) => { const k = Math.floor(max(0, t) * 24 + 1e-6); const on = !dabOn || dabOn(t); const kk = on ? k : -k - 2; if (kk === last2) { return; } last2 = kk; last = k; const pose = film.at(k / 24 + 1e-4); el.innerHTML = svg(paint(on ? pose : { ...pose, d: [] }, {})); },
    /** recolour for another colour world (call any time, also inside frame(t)) */
    tint: (i, d = dab) => { if (i !== ink || d !== dab) { ink = i; dab = d; last2 = null; } return api; },
    /** the pose itself, for films that want to take the dab out and fly it */
    pose: (t) => film.at(Math.floor(max(0, t) * 24 + 1e-6) / 24 + 1e-4), state: (t) => film.state(t) };
  api.draw(0); return api;
};
export { AGENTS };

// ---------------------------------------------------------------- typing with a human rhythm
/** typist(text, { t0, cps, seed, t1 }) → { times[], count(t), end, text(t) }. Give stage to get 'typing' cues. */
export const typist = (text, { t0 = 0, cps = 15, seed = 7, t1 = null, stage = null, x = 0.5 } = {}) => {
  const r = rng(seed); const times = []; let t = 0; const base = 1 / cps;
  for (let i = 0; i < text.length; i++) { const c = text[i]; const prev = text[i - 1]; let d = base * (0.62 + r() * 0.8);
    if (prev === ' ') { d *= 1.25 + r() * 0.5; } if (c === ' ') { d *= 0.8; } if (/[.,?!]/.test(c)) { d *= 1.9; } if (/[A-Z]/.test(c) && i > 0) { d *= 1.5; } if (r() < 0.07) { d += base * (1.4 + r() * 1.8); } if (i === 0) { d = 0; }
    t += d; times.push(t); }
  const k = t1 != null ? (t1 - t0) / (t || 1) : 1; const out = times.map((v) => t0 + v * k);
  if (stage) { out.forEach((v, i) => stage.cue(v, 'key', text[i] === ' ' ? 0.9 : 0.45 + r() * 0.3, x, { char: text[i] })); }
  const count = (tt) => { let n = 0; while (n < out.length && out[n] <= tt) { n++; } return n; };
  return { times: out, count, end: out.at(-1), text: (tt) => text.slice(0, count(tt)) };
};

// ---------------------------------------------------------------- the cursor: moves like a hand
/** cursor(stage, { size }) → { sheet, move(t0, t1, to, opts), click(t), at(t), update(t) }.
 *  Points are [x, y] in screen px or functions of t (so a click can follow something the camera is still moving past). */
export const cursor = (stage, { size = 64, start = [stage.width + 80, stage.height + 80] } = {}) => {
  const el = h('div', { html: `<svg viewBox="0 0 32 32" width="${size}" height="${size}" style="display:block;overflow:visible"><path d="M6.2 3.2 L6.2 25.4 L12.1 20.3 L16.1 29.2 L20.3 27.3 L16.4 18.6 L24.3 18.2 Z" fill="#1C1B19" stroke="#F5F3EF" stroke-width="2.1" stroke-linejoin="round"/></svg>` });
  const shadow = stage.sheet(h('div', { html: `<svg viewBox="0 0 32 32" width="${size}" height="${size}" style="display:block;overflow:visible;filter:blur(${size * 0.07}px)"><path d="M6.2 3.2 L6.2 25.4 L12.1 20.3 L16.1 29.2 L20.3 27.3 L16.4 18.6 L24.3 18.2 Z" fill="#1C1B19"/></svg>` }), { w: size, h: size, space: 'screen', anchor: [6.2 / 32, 3.2 / 32], opacity: 0.22 });
  const sheet = stage.sheet(el, { w: size, h: size, space: 'screen', anchor: [6.2 / 32, 3.2 / 32] });
  const segs = []; const clicks = []; const val = (p, t) => (typeof p === 'function' ? p(t) : p);
  const api = { sheet, shadow, segs, clicks,
    move: (t0, t1, to, { bow = 0.12, over = 0.02 } = {}) => { segs.push({ t0, t1, to, bow, over }); return api; },
    click: (t, strength = 1, x = 0.5) => { clicks.push(t); stage.cue(t, 'click', strength, x); return api; },
    at: (t) => { let from = start; let p = start;
      for (const s of segs) { if (t < s.t0) { break; } const to = val(s.to, t); const a = val(from, t); const u = clamp((t - s.t0) / (s.t1 - s.t0)); const e = E.mj(u ** 0.82) + s.over * sin(PI * clamp((u - 0.62) / 0.38)) * (u > 0.62 ? 1 : 0);
        const dx = to[0] - a[0]; const dy = to[1] - a[1]; const b = s.bow * sin(PI * E.mj(u)); p = [a[0] + dx * e - dy * b, a[1] + dy * e + dx * b]; from = s.to; }
      return p; },
    press: (t) => { let k = 0; for (const c of clicks) { const d = t - c; if (d > -0.07 && d < 0.2) { k = max(k, d < 0 ? 1 + d / 0.07 : 1 - E.out3(d / 0.2)); } } return k; },
    update: (t, { opacity = 1 } = {}) => { const p = api.at(t); const k = api.press(t); sheet.set({ pos: [p[0], p[1], 0], scale: 1 - 0.14 * k, opacity, rot: [0, 0, -3 * k] }); shadow.set({ pos: [p[0] + 5 - 3 * k, p[1] + 9 - 5 * k, 0], scale: 1 - 0.14 * k, opacity: 0.22 * opacity }); } };
  return api;
};

// ---------------------------------------------------------------- flights: a sheet thrown in from behind the camera
/** pose keys → a function of t returning { pos, rot, scale } travelling on an arc with a spring settle.
 *  flight({ t0, dur, from: {pos, rot}, to: {pos, rot}, arc: [x,y,z] lift at mid-flight, settle }) */
export const flight = ({ t0, dur, from, to, arc = [0, 0, 0], f = 2.2, z = 0.62, stage = null, x = 0.5, strength = 0.7 }) => {
  if (stage) { const d = V3.len(V3.sub(to.pos, from.pos)); stage.cue(t0 + dur * 0.12, 'flyby', clamp(d / dur / 6000 + 0.2), x, { speed: +(d / dur).toFixed(0), dur: +(dur * 0.5).toFixed(3) }); stage.cue(t0 + dur * 0.62, 'land', strength, x); }
  return (t) => { const u = (t - t0) / dur; if (u <= 0) { return { pos: from.pos, rot: from.rot, scale: from.scale ?? 1, u: 0 }; }
    const e = E.out4(clamp(u)); const s = spring((t - t0) / dur, f, z); const b = sin(PI * clamp(u)) * (1 - clamp(u));
    return { pos: mix(from.pos, to.pos, e).map((v, i) => v + arc[i] * b * 2), rot: mix(from.rot, to.rot, s), scale: lerp(from.scale ?? 1, to.scale ?? 1, e), u: clamp(u) }; };
};

/** swoop({ t0, land, from: {pos, rot}, to: {pos, rot}, arc, curl, bounce }) → (t) => { pos, rot, curl, u, on }
 *  Slow near the lens (so it reads big and soft), fast in the middle, hits its place at `land` and rings. Registers flyby + land cues.
 *  Use the returned curl with sheet.segment(n) while it is in the air, and unsegment once it has landed (see film 2 `arrive`). */
export const swoop = ({ t0, land, from, to, arc = [0, 0, 0], curl = 0, bounce = 60, stage = null, x = 0.5, strength = 0.7 }) => {
  const dur = land - t0; if (stage) { stage.cue(t0 + dur * 0.2, 'flyby', clamp(0.35 + strength * 0.5), x, { dur: +(dur * 0.6).toFixed(3) }); stage.cue(land, 'land', strength, x); }
  const n = V3.norm(V3.sub(from.pos, to.pos));
  return (t) => { const u = clamp((t - t0) / dur); const e = 0.25 * u + 0.75 * E.io3(u); const b = sin(PI * u); const r = t > land ? ring(t - land, 3.2, 7) : 0; const k = 1 - E.out3(u);
    return { pos: mix(from.pos, to.pos, e).map((v, i) => v + arc[i] * b - n[i] * bounce * r), rot: mix(from.rot, to.rot, E.io2(u)).map((v, i) => v + (i === 0 ? 5 : i === 1 ? -4 : 2) * r), curl: curl * k + curl * 0.1 * r, u, on: t >= t0 }; };
};

// ---------------------------------------------------------------- kinetic type
/** splits an element's text into inline-block spans (by 'letter' or 'word'); returns the spans */
export const splitText = (el, by = 'letter') => { const text = el.textContent; el.textContent = ''; const out = [];
  for (const word of text.split(/(\s+)/)) { if (/^\s+$/.test(word)) { el.append(document.createTextNode(' ')); continue; } if (!word) { continue; }
    const w = h('span', { style: { display: 'inline-block', whiteSpace: 'nowrap' } }); if (by === 'word') { w.textContent = word; out.push(w); } else { for (const ch of word) { const s = h('span', { style: { display: 'inline-block' } }); s.textContent = ch; w.append(s); out.push(s); } } el.append(w); }
  return out; };

// ---------------------------------------------------------------- film runner
/** runFilm(film): film = { width, height, fps, duration, bg, setup(stage) → frame(t) }. Exposes window.__film for the renderer. */
export const runFilm = async (film) => {
  await document.fonts.ready; const stage = createStage({ width: film.width, height: film.height, bg: film.bg });
  const frame = await film.setup(stage); await document.fonts.ready;
  const seekOnly = (t) => { stage.camera.t = t; frame(t); stage.layout(); };
  const api = { duration: film.duration, fps: film.fps ?? 60, width: film.width, height: film.height, cues: () => [...stage.cues].sort((a, b) => a.t - b.t), stage,
    seek: (t) => { seekOnly(t); stage.commit(); return true; },
    /** sub-frame samples wanted for the frame starting at t (shutter = fraction of the frame the shutter is open) */
    plan: (t, shutter = 0.5, maxK = 12, px = 2.2) => { const dt = (shutter / api.fps); seekOnly(t); const a = stage.snapshot(); seekOnly(t + dt); const b = stage.snapshot(); const d = stage.motion(a, b); return d < 1.1 ? 1 : clamp(ceil(d / px), 2, maxK); } };
  window.__film = api; api.seek(0); window.__ready = true; return api;
};
