// Film 4 "The team": 1080 x 1920, 120 BPM (beat 0.5 s, bar 2 s), 32 s. One orange dab is handed from agent to agent and causes every change of world.
import { clamp, lerp, E, prog, spring, ring, key, cursor, typist, h } from '../studio/studio.js';
import { mount } from '../studio/kit.js';
import { flat, P } from '../studio/flat.js';
import { key as akey, wave } from '../studio/avatar/engine.js';
import { scenesA } from './a.js';
import { scenesB } from './b.js';
import { scenesC } from './c.js';

const W = 1080; const H = 1920; const { PI, sin, cos, max, min, floor, hypot } = Math;

export default { width: W, height: H, fps: 60, duration: 37.5, bg: P.paper, setup: (stage) => {
  const F = flat(stage); const bg = F.backdrop(P.paper); const acts = []; const worlds = [[0, P.paper]];
  const css = h('style'); css.textContent = '.halo svg>path,.halo svg>g path{stroke:var(--halo);stroke-width:5.5px;paint-order:stroke;stroke-linejoin:round}'; document.head.append(css);
  const K = { stage, F, acts, worlds, W, H, P,
    pop: (t, t0, f = 3.6, z = 0.5) => (t < t0 ? 0.001 : max(0.001, spring(t - t0, f, z))),
    within: (t, a, b) => t >= a && t < b,
    q24: (t) => floor(max(0, t) * 24 + 1e-6) / 24,
    rot: (v, deg) => { const r = (deg * PI) / 180; return [v[0] * cos(r) - v[1] * sin(r), v[0] * sin(r) + v[1] * cos(r)]; },
    hop: (t, t0, t1, a, b, hgt) => { const u = clamp((t - t0) / (t1 - t0)); return [lerp(a[0], b[0], u), lerp(a[1], b[1], u) - hgt * 4 * u * (1 - u)]; },
    /** a line of big type. y is the BASELINE. */
    line: (str, size, x, y, o = {}) => { const s = F.text(str, { size, weight: o.weight ?? 680, col: o.col ?? P.ink, order: o.order ?? 30, ls: o.ls ?? -0.04, anchor: [0, 0], visible: false }); const ax = o.ax ?? 0; s.anchor = [ax, s.base / s.ch]; s.pos = [x, y, 0]; s.x0 = x - ax * s.cw; s.y0 = y; s.size = size; return s; },
    /** hard entrance on a beat: there at t0, a short overshoot */
    slam: (s, t, t0, t1 = 1e9, amp = 0.16) => { s.visible = t >= t0 && t < t1; if (s.visible) { s.scale = 1 + amp * ring(t - t0 + 0.055, 3.2, 9) * 1.6; } return s.visible; },
    /** an avatar that can be placed by one of its own points, with a keyline in the colour of the world */
    actor: (name, size, o = {}) => { const A = F.av(name, { size, order: o.order ?? 40, ink: o.ink ?? P.ink, dab: o.dab ?? P.orange, first: o.first ?? 'idle', dabOn: o.dabOn ?? null, x: o.x ?? 0.5 }); A.s.visible = false; A.k = size / 116;
      if (o.halo) { A.a.el.classList.add('halo'); A.a.el.style.setProperty('--halo', o.halo); } A.halo = (c) => { A.a.el.classList.add('halo'); A.a.el.style.setProperty('--halo', c); };
      A.place = (u, to, rotDeg = 0, sc = 1) => { const d = K.rot([(u[0] - 50) * A.k * sc, (u[1] - 50) * A.k * sc], rotDeg); A.s.pos = [to[0] - d[0], to[1] - d[1], 0]; A.s.rot = [0, 0, rotDeg]; A.s.scale = sc; }; return A; },
    /** a full-screen colour cut to any outline */
    poly: (order, fill = P.ink) => { const el = h('div'); el.style.cssText = `width:100%;height:100%;background:${fill}`; const s = stage.sheet(el, { w: W, h: H, space: 'screen', order, pos: [W / 2, H / 2, 0], visible: false }); let last = ''; let lc = fill;
      s.shape = (pts, col = null) => { if (!pts) { s.visible = false; return s; } s.visible = true; const d = typeof pts === 'string' ? pts : `polygon(${pts.map((p) => `${p[0].toFixed(1)}px ${p[1].toFixed(1)}px`).join(',')})`; if (d !== last) { last = d; el.style.clipPath = d; } if (col && col !== lc) { lc = col; el.style.background = col; } return s; }; return s; },
    akey, wave, clamp, lerp, E, prog, spring, ring, key, cursor, typist, h, mount };
  scenesA(K); scenesB(K); scenesC(K);
  return (t) => { let c = P.paper; for (const [tw, col] of worlds) { if (t >= tw) { c = col; } } bg.fill(c); for (const a of acts) { a(t); } };
} };
