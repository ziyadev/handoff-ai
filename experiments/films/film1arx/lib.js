// Film 1 helpers: scenes (time windows), shot-list camera, cursor path, flat type helpers.
import { clamp, E, h, mix, ring, spring } from '../studio/studio.js';
import { measure } from '../studio/kit.js';
const { sin, cos, PI } = Math; const rad = (d) => (d * PI) / 180;
export const K = '#1C1B19'; export const W = '#F5F3EF'; export const O = '#E2401F'; export const WH = '#FFFFFF';

/** scenes(stage) → { scene(windows, build), frame(t) }. windows = [t0,t1] or [[t0,t1], ...]. Sheets made inside build() exist only inside the windows. */
export const scenes = (stage) => {
  const list = [];
  const mirrorSheet = (s) => { let p = s.pos; let r = s.rot; Object.defineProperty(s, 'pos', { get: () => p, set: (v) => { p = [1920 - v[0], v[1], v[2] ?? 0]; }, configurable: true }); Object.defineProperty(s, 'rot', { get: () => r, set: (v) => { r = Array.isArray(v) ? [v[0], v[1], -v[2]] : v; }, configurable: true }); s.pos = p; s.rot = r; };
  const scene = (wins, build, base = 0, mirror = false) => { const mine = []; const orig = stage.sheet; stage.sheet = (c, o = {}) => { const s = orig(c, { ...o, order: (o.order ?? 0) + base }); if (mirror && o.space === 'screen' && !o.parent) { mirrorSheet(s); } mine.push(s); return s; }; const act = build(mine); stage.sheet = orig; list.push({ wins: typeof wins[0] === 'number' ? [wins] : wins, mine, act }); };
  const on = (sc, t) => sc.wins.some(([a, b]) => t >= a && t < b);
  const frame = (t) => { for (const sc of list) { const o = on(sc, t); for (const s of sc.mine) { s.visible = o; } } for (const sc of list) { if (on(sc, t)) { sc.act(t); } } };
  return { scene, frame };
};
export const look = (stage, c, wide, yaw = 0, pitch = 0, roll = 0) => { const cam = stage.camera; const d = (cam.lens / 36) * wide; cam.target = c; cam.roll = roll;
  cam.pos = [c[0] + d * sin(rad(yaw)) * cos(rad(pitch)), c[1] - d * sin(rad(pitch)), c[2] + d * cos(rad(yaw)) * cos(rad(pitch))]; return cam.pos; };
/** shot list → (t) => [cx, cy, cz, wide, yaw, pitch, roll]. shot { t (arrival), c, wide, yaw, pitch, roll, w (move time before arrival; 0 = cut), push (/s), drift, ease } */
export const shots = (list) => {
  const st = (s, t) => { const dt = t - s.t; const c = s.c; const dr = s.drift ?? [0, 0]; return [c[0] + dr[0] * dt, c[1] + dr[1] * dt, c[2], s.wide * (1 - (s.push ?? 0) * dt), (s.yaw ?? 0) + (s.dyaw ?? 0) * dt, (s.pitch ?? 0), (s.roll ?? 0) + (s.droll ?? 0) * dt]; };
  return (t) => { let i = 0; while (i + 1 < list.length && list[i + 1].t - (list[i + 1].w ?? 0) <= t) { i++; }
    const s = list[i]; const a = st(s, t); if (i > 0 && t < s.t) { const u = (t - (s.t - s.w)) / s.w; return mix(st(list[i - 1], t), a, (s.ease ?? E.io3)(clamp(u))); } return a; };
};
export const applyShot = (stage, v) => look(stage, [v[0], v[1], v[2]], v[3], v[4], v[5], v[6]);

export const CURSOR_PATH = 'M6.2 3.2 L6.2 25.4 L12.1 20.3 L16.1 29.2 L20.3 27.3 L16.4 18.6 L24.3 18.2 Z';
export const cursorEl = (size, fill = K, line = WH) => h('div', { html: `<svg viewBox="0 0 32 32" width="${size}" height="${size}" style="display:block;overflow:visible"><path d="${CURSOR_PATH}" fill="${fill}" stroke="${line}" stroke-width="2.4" stroke-linejoin="round"/></svg>` });
/** a cursor path: to(tArrive, point, dur, {lift, bow}), click(t), at(t) → { pos, press, vel } */
export const hand = (start) => { const segs = []; const clicks = [];
  const pos = (t) => { let from = start; let p = start; for (const s of segs) { if (t < s.t0) { break; } const u = clamp((t - s.t0) / (s.t1 - s.t0)); const e = E.mj(u ** 0.85); const b = sin(PI * e);
      const dx = s.p[0] - from[0]; const dy = s.p[1] - from[1]; p = [from[0] + dx * e - dy * s.bow * b, from[1] + dy * e + dx * s.bow * b, (from[2] ?? 0) + ((s.p[2] ?? 0) - (from[2] ?? 0)) * e + s.lift * b]; from = s.p; } return p; };
  const api = { segs, clicks, to: (t1, p, dur = 0.4, { lift = 0, bow = 0.14 } = {}) => { segs.push({ t0: t1 - dur, t1, p, lift, bow }); return api; }, click: (t) => { clicks.push(t); return api; },
    press: (t) => { let k = 0; for (const c of clicks) { const d = t - c; if (d > -0.06 && d < 0.18) { k = Math.max(k, d < 0 ? 1 + d / 0.06 : 1 - E.out3(d / 0.18)); } } return k; },
    at: (t) => { const p = pos(t); const q = pos(t - 0.03); return { pos: p, press: api.press(t), vel: [(p[0] - q[0]) / 0.03, (p[1] - q[1]) / 0.03] }; } };
  return api; };

export const box = (w, hh, color, r = 0, extra = {}) => h('div', { style: { width: `${w}px`, height: `${hh}px`, background: color, borderRadius: `${r}px`, ...extra } });
/** a text element with its measured size */
export const AR = /[\u0600-\u06FF]/; export const type = (str, { size = 120, color = K, weight = 650, mono = false, ls = null, lh = 1.0, html = false } = {}) => { const ar = AR.test(str); const el = h('div', { style: ar ? { fontSize: `${size}px`, color, fontWeight: Math.min(700, weight), letterSpacing: '0', lineHeight: 1.5, whiteSpace: 'nowrap', fontFamily: 'HAr,Geist,sans-serif', direction: 'rtl' } : { fontSize: `${size}px`, color, fontWeight: weight, letterSpacing: ls ?? (mono ? '-0.03em' : '-0.045em'), lineHeight: lh, whiteSpace: 'nowrap', fontFamily: mono ? "'Geist Mono',monospace" : 'Geist' } }); if (html) { el.innerHTML = str; } else { el.textContent = str; } const m = measure(el, null); el.style.width = `${m.w}px`; el.style.height = `${m.h}px`; return { el, w: m.w, h: m.h }; };
/** slam: 0 before; a scale that comes down onto 1 at t0 and rings */
export const slam = (t, t0, { from = 1.7, dur = 0.1, f = 7, d = 9, amp = 0.06 } = {}) => (t < t0 - dur ? 0 : t < t0 ? from + (1 - from) * E.in2((t - (t0 - dur)) / dur) : 1 - amp * ring(t - t0, f, d) * 1.6 - amp * Math.exp(-(t - t0) * 30));
export const pop = (t, t0, f = 5, z = 0.5) => (t < t0 ? 0 : spring(t - t0, f, z));
/** a line of words, each its own sheet → { ws: [{ s, x, y, w, t, i }], w, h, x0 } */
export const words = (stage, str, { size = 160, color = K, weight = 650, x = 960, y = 540, align = 'center', times = [], order = 0, space = 'screen', z = 0, parent = null, rtl = false } = {}) => {
  const parts = str.split(' '); const sp = size * (AR.test(str) ? 0.3 : 0.235); const ms = parts.map((p) => type(p, { size, color, weight })); const total = ms.reduce((a, m) => a + m.w, 0) + sp * (parts.length - 1);
  const x0 = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x; let cx = x0; const ws = ms.map((m, i) => { const s = stage.sheet(m.el, { w: m.w, h: m.h, space, order, parent, pos: [cx + m.w / 2, y, z] }); const o = { s, x: cx + m.w / 2, y, z, w: m.w, h: m.h, t: times[i] ?? times.at(-1) ?? 0, i }; cx += m.w + sp; return o; });
  if (rtl) { for (const w of ws) { w.x = 2 * x0 + total - w.x; w.s.set({ pos: [w.x, w.y, w.z] }); } }
  return { ws, w: total, h: ms[0].h, x0 };
};
/** word entrance: slams in from a little below; exit: drops and shrinks at tOut (+stagger) */
export const wordsAct = (g, t, { tOut = 1e9, stagger = 0.03, dy = 0, dx = 0, k = 1, drop = 260 } = {}) => { for (const w of g.ws) { const sc = slam(t, w.t, { from: 1.16, dur: 0.07 }); const o = clamp((t - tOut - w.i * stagger) / 0.16); const e = E.in3(o); const a = 1 - clamp((t - w.t + 0.07) / 0.09);
    w.s.set({ pos: [w.x + dx, w.y + dy + w.h * 0.22 * a + drop * e, w.z], scale: Math.max(0.001, sc * k * (1 - 0.4 * e)), visible: w.s.visible && sc > 0 && o < 1, rot: [0, 0, -3 * a + 8 * e * (w.i % 2 ? 1 : -1)] }); } };
