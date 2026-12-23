// Film 2 "One sentence", second version: flat, graphic, one chain where each thing becomes the next. 100 BPM, beat 0.6 s.
import { clamp, lerp, mix, E, prog, spring, ring, key, typist, cursor, h } from '../studio/studio.js';
import { mount, tick } from '../studio/kit.js';
import { flat, P } from '../studio/flat.js';
import { CROWD } from '../studio/crowd.js';
import { app, composer, message, approval, diff } from '../studio/ui.js';

const W = 1920; const H = 1080; const { PI, sin, max, min } = Math;
const T = { wipe: 1.2, type0: 1.75, type1: 3.4, dot: 3.6, hop: 3.9, send: 4.8, ball: 5.5, catch: 6.0, split: 7.2, roll: 9.6, inv: 15.6, pupil: 17.4, zoom: 18.6, code: 19.2, hit: 20.4, fixer: 22.8, turn: 24.0, fixed: 25.2, qa: 26.4, squash: 27.6, press0: 28.2, holds: 31.2, slam: 33.6, card: 34.0, ship: 36.0, sail: 36.6, phone: 38.4, dabHop: 39.9, pay: 40.8, one: 41.58, grow: 43.2, crowd: 45.6, logo: 50.4, end: 52.8 };
const SENT = 'Checkout button does nothing on my phone';

export default { width: W, height: H, fps: 60, duration: T.end, bg: P.paper, setup: (stage) => {
  const F = flat(stage); const bg = F.backdrop(P.paper); const acts = []; const worlds = [];
  const pop = (t, t0, f = 3.2, z = 0.5) => (t < t0 ? 0.001 : max(0.001, spring(t - t0, f, z)));
  const within = (t, a, b) => t >= a && t < b;
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  /** a statement: big words that rise out of their own baseline and leave the same way */
  const say = (str, t0, t1, { col = P.ink, x = 120, y = 160, size = 96, order = 60, anchor = [0, 0.5], weight = 600 } = {}) => { const s = F.text(str, { size, col, order, anchor, weight, pos: [x, y, 0], html: true }); s.el.style.overflow = 'hidden';
    acts.push((t) => { const on = within(t, t0, t1); s.visible = on; if (on) { const u = prog(t, t0, 0.36, E.out4); const v = prog(t, t1 - 0.14, 0.14, E.in3); s.content.style.transform = `translateY(${((1 - u) * 110 - v * 110).toFixed(2)}%)`; } }); return s; };
  const locate = (host, el) => { host.style.position = 'absolute'; host.style.left = '0'; host.style.top = '0'; document.body.append(host); const a = host.getBoundingClientRect(); const r = el.getBoundingClientRect(); host.remove(); host.style.position = ''; return { x: r.left - a.left + r.width / 2 - a.width / 2, y: r.top - a.top + r.height / 2 - a.height / 2, w: r.width, h: r.height }; };
  /** one exact piece of the real app, flat on the colour */
  const piece = (node, { w, zoom = 3, pad = 0, radius = 0, order = 50, pos = [W / 2, H / 2, 0] }, find = {}) => { const host = app(node, { w, zoom, pad, radius }); const loc = {}; for (const [k, el] of Object.entries(find)) { loc[k] = Array.isArray(el) ? el.map((e) => locate(host, e)) : locate(host, el); }
    const s = mount(stage, host, { space: 'screen', order, pos, visible: false }); s.host = host; s.node = node; s.loc = loc; s.at = (l) => [s.pos[0] + l.x, s.pos[1] + l.y]; return s; };
  const hop = (t, t0, t1, a, b, hgt) => { const u = clamp((t - t0) / (t1 - t0)); return [lerp(a[0], b[0], u), lerp(a[1], b[1], u) - hgt * 4 * u * (1 - u)]; };
