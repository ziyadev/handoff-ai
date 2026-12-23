// Film 2 "One sentence", second version: flat, graphic, one chain where each thing becomes the next. 100 BPM, beat 0.6 s.
import { clamp, lerp, mix, E, prog, spring, ring, key, typist, cursor, h } from '../studio/studio.js';
import { mount, tick } from '../studio/kit.js';
import { flat, P } from '../studio/flat.js';
import { CROWD } from '../studio/crowd.js';
import { app, composer, message, approval, diff } from '../studio/ui.js';

const W = 1920; const H = 1080; const { PI, sin, max, min } = Math;
const T = { wipe: 1.2, type0: 1.75, type1: 3.4, dot: 3.6, hop: 3.9, send: 4.8, ball: 5.5, catch: 6.0, split: 7.2, roll: 9.6, inv: 15.6, pupil: 17.4, zoom: 18.6, code: 19.2, hit: 20.4, fixer: 22.8, turn: 24.0, fixed: 25.2, qa: 26.4, squash: 27.6, press0: 28.2, holds: 31.2, slam: 33.6, card: 34.0, ship: 36.0, sail: 36.6, phone: 38.4, dabHop: 39.9, pay: 40.8, one: 41.58, grow: 43.2, crowd: 45.6, logo: 50.4, end: 52.8 };

export default { width: W, height: H, fps: 60, duration: T.end, bg: P.paper, setup: async (stage) => {
  const ff = new FontFace('HAr', `url(${new URL('../arfonts/files/readex-pro-arabic-wght-normal.woff2', import.meta.url)}) format('woff2')`, { weight: '160 700', unicodeRange: 'U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFF' }); document.fonts.add(await ff.load()); await document.fonts.load('650 100px HAr', 'جملة'); await document.fonts.load('500 100px HAr', 'جملة'); await document.fonts.ready;
  const ARF = 'HAr,Geist,system-ui,sans-serif'; const SEG = new Intl.Segmenter('ar', { granularity: 'grapheme' }); const LTR = (x) => `<bdi dir="ltr">${x}</bdi>`;
  /** Arabic text: right to left, joined, loose line. .type(n) shows the first n graphemes (the string is reshaped as it grows, the right edge stays), .xAt(n) = width of the first n, .clipStart(px) shows only the first px from the right */
  const AT = (str, { size = 96, weight = 650, col = P.ink, anchor = [1, 0.5], order = 10, lh = 1.5, html = false, ...props } = {}) => { const el = h('div'); el.style.cssText = `font-family:${ARF};font-size:${size}px;font-weight:${weight};letter-spacing:0;line-height:${lh};white-space:pre;direction:rtl;text-align:right;color:${col};position:absolute;left:0;top:0;font-feature-settings:normal`;
    if (html) { el.innerHTML = str; } else { el.textContent = str; } document.body.append(el); const r = el.getBoundingClientRect(); const w = Math.ceil(r.width) + 2; const hh = Math.ceil(r.height); const bl = h('span'); bl.style.cssText = 'display:inline-block;width:0;height:0'; el.append(bl); const base = bl.getBoundingClientRect().bottom - r.top; bl.remove();
    const gs = html ? [] : [...SEG.segment(str)].map((g) => g.segment); const xs = [0]; let acc = ''; for (const g of gs) { acc += g; el.textContent = acc; xs.push(el.getBoundingClientRect().width); } el.remove(); el.style.position = 'static'; el.style.width = `${w}px`; el.style.height = `${hh}px`;
    const s = stage.sheet(el, { w, h: hh, space: 'screen', anchor, order, ...props }); s.cw = w; s.ch = hh; s.base = base; s.n = gs.length; s.str = str; s.plain = gs.map((g) => [...g][0]).join(''); let cc = col; s.col = (c2) => { if (c2 !== cc) { cc = c2; el.style.color = c2; } return s; };
    let shown = gs.length; s.type = (n) => { const k = clamp(Math.floor(n), 0, gs.length); if (k !== shown) { shown = k; el.textContent = gs.slice(0, k).join(''); } return s; }; s.xAt = (n) => xs[clamp(n, 0, gs.length)]; let cl = ''; s.clipStart = (px) => { const v = px >= w ? 'none' : `inset(-60px 0 -60px ${max(0, w - px).toFixed(1)}px)`; if (v !== cl) { cl = v; el.style.clipPath = v; } return s; }; return s; };
  const fl = (o) => ({ ...o, x: W - o.x, rot: -(o.rot ?? 0) });
  const F = flat(stage); const bg = F.backdrop(P.paper); const acts = []; const worlds = [];
  const pop = (t, t0, f = 3.2, z = 0.5) => (t < t0 ? 0.001 : max(0.001, spring(t - t0, f, z)));
  const within = (t, a, b) => t >= a && t < b;
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  /** a statement: big words that rise out of their own baseline and leave the same way */
  const say = (str, t0, t1, { col = P.ink, x = W - 120, y = 160, size = 96, order = 60, anchor = [1, 0.5], weight = 650, latin = false } = {}) => { const s = latin ? F.text(str, { size, col, order, anchor, weight: 600, pos: [x, y, 0], html: true }) : AT(str, { size, col, order, anchor, weight, pos: [x, y, 0], html: true }); const MASK = true; const mk = `inset(${(-0.4 * size).toFixed(0)}px -120px ${(-0.65 * size).toFixed(0)}px)`; let mc = '';
    acts.push((t) => { const on = within(t, t0, t1); s.visible = on; if (on) { const u = prog(t, t0, 0.36, E.out4); const v = prog(t, t1 - 0.14, 0.14, E.in3); s.content.style.transform = `translateY(${((1 - u) * 175 - v * 175).toFixed(2)}%)`; const m2 = MASK && (u < 1 || v > 0) ? mk : 'none'; if (m2 !== mc) { mc = m2; s.el.style.clipPath = m2; } } }); return s; };
  const locate = (host, el) => { host.style.position = 'absolute'; host.style.left = '0'; host.style.top = '0'; document.body.append(host); const a = host.getBoundingClientRect(); const r = el.getBoundingClientRect(); host.remove(); host.style.position = ''; return { x: r.left - a.left + r.width / 2 - a.width / 2, y: r.top - a.top + r.height / 2 - a.height / 2, w: r.width, h: r.height }; };
  /** one exact piece of the real app, flat on the colour */
  const piece = (node, { w, zoom = 3, pad = 0, radius = 0, order = 50, pos = [W / 2, H / 2, 0] }, find = {}) => { const host = app(node, { w, zoom, pad, radius }); const loc = {}; for (const [k, el] of Object.entries(find)) { loc[k] = Array.isArray(el) ? el.map((e) => locate(host, e)) : locate(host, el); }
    const s = mount(stage, host, { space: 'screen', order, pos, visible: false }); s.host = host; s.node = node; s.loc = loc; s.at = (l) => [s.pos[0] + l.x, s.pos[1] + l.y]; return s; };
  const hop = (t, t0, t1, a, b, hgt) => { const u = clamp((t - t0) / (t1 - t0)); return [lerp(a[0], b[0], u), lerp(a[1], b[1], u) - hgt * 4 * u * (1 - u)]; };
