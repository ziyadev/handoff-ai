// Film 3 "2:47": the night renderer. One full-screen SVG rebuilt every frame as a pure function of t.
// Light is hard-edged: pools and beams are flat shapes, things exist only inside them, shadows are cut-outs thrown from the lamp.
import { clamp, lerp, h } from '../studio/studio.js';
import '../studio/kit.js';
import { AGENTS } from '../studio/avatar/agents.js';
import { paint, play } from '../studio/avatar/engine.js';

export const W = 1920; export const H = 1080;
export const K = '#0A0908'; export const SIL = '#1B1816'; export const EMB = '#7A2110'; export const EMB2 = '#3A120A'; export const OR = '#E2401F'; export const CR = '#F5F3EF'; export const DIM = '#8C857B'; export const DUSK = '#8F2A14';
const f1 = (v) => (Math.round(v * 10) / 10); const { min } = Math;
export const n1 = f1;
const cv = document.createElement('canvas').getContext('2d');
/** language: strings, direction. In RTL the whole picture is mirrored once and text, avatars, digits are flipped back. */
export const LANG = { rtl: false, id: 'en' };
/** width of a line */
export const mw = (str, size, weight = 700, ls = -0.035) => { if (LANG.rtl) { cv.font = `${min(weight, 650)} ${size}px HAr, Geist`; cv.letterSpacing = '0px'; return cv.measureText(str).width; } cv.font = `${weight} ${size}px Geist`; cv.letterSpacing = `${ls * size}px`; return cv.measureText(str).width - ls * size; };
/** svg text exactly as given, never flipped (digits, logo); y = baseline */
export const TN = (str, x, y, size, fill, { w = 700, ls = -0.035, a = 'start', x2 = '' } = {}) => `<text x="${f1(x)}" y="${f1(y)}" font-size="${f1(size)}" font-weight="${w}" fill="${fill}" text-anchor="${a}" style="letter-spacing:${ls}em" ${x2}>${str}</text>`;
/** svg text; x = leading edge (left in English, right in Arabic); y = baseline */
export const T = (str, x, y, size, fill, o = {}) => { if (!LANG.rtl) { return TN(str, x, y, size, fill, o); } const { w = 700, a = 'start', x2 = '' } = o; return `<g transform="translate(${f1(x)} 0) scale(-1 1)"><text x="0" y="${f1(y)}" font-size="${f1(size)}" font-weight="${min(w, 650)}" fill="${fill}" text-anchor="${a}" direction="rtl" ${x2}>${str}</text></g>`; };
/** words that arrive one by one: [[word, time], ...] */
export const words = (ws, t, x, y, size, fill, o = {}) => { let out = ''; let cx = x; for (const [wd, tw] of ws) { if (t >= tw) { out += T(wd, cx, y, size, fill, o); } cx += mw(`${wd} `, size, o.w ?? 700); } return out; };
export const wordsW = (ws, size, w = 700) => mw(ws.map((x) => x[0]).join(' '), size, w);
/** content that must not be mirrored in RTL, kept around the axis cx */
export const unflip = (cx, content) => (LANG.rtl ? `<g transform="translate(${f1(2 * cx)} 0) scale(-1 1)">${content}</g>` : content);
let uid = 0; export const resetIds = () => { uid = 0; }; export const nid = () => `u${uid++}`;
/** content visible only inside the shapes */
export const clip = (shapes, content) => { const id = nid(); return `<clipPath id="${id}">${shapes}</clipPath><g clip-path="url(#${id})">${content}</g>`; };
export const circ = (x, y, r, fill = '') => `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(Math.max(0, r))}"${fill ? ` fill="${fill}"` : ''}/>`;
export const rect = (x, y, w, hh, fill = '', r = 0, x2 = '') => `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(Math.max(0, w))}" height="${f1(Math.max(0, hh))}"${r ? ` rx="${f1(r)}"` : ''}${fill ? ` fill="${fill}"` : ''} ${x2}/>`;
export const poly = (pts, fill = '') => `<polygon points="${pts.map((p) => `${f1(p[0])},${f1(p[1])}`).join(' ')}"${fill ? ` fill="${fill}"` : ''}/>`;
export const grp = (tr, content) => `<g transform="${tr}">${content}</g>`;
/** camera: scale s about (cx, cy), then shift */
export const cam = (s, cx, cy, content, dx = 0, dy = 0) => `<g transform="translate(${f1(cx + dx)} ${f1(cy + dy)}) scale(${s.toFixed(4)}) translate(${f1(-cx)} ${f1(-cy)})">${content}</g>`;
/** the cut-out shadow of anything, thrown from a point lamp: the shape swept away from the lamp. black = the thing drawn in one flat colour. */
export const throwShadow = (black, L, far = 3, n = 36) => { const id = nid(); let o = `<defs><g id="${id}">${black}</g></defs>`; for (let i = 1; i <= n; i++) { const s = far ** (i / n); o += `<use href="#${id}" transform="translate(${f1(L[0] * (1 - s))} ${f1(L[1] * (1 - s))}) scale(${s.toFixed(4)})"/>`; } return o; };
/** a wedge shadow behind a round thing */
export const wedge = (L, c, r, len, fill = K) => { const dx = c[0] - L[0]; const dy = c[1] - L[1]; const d = Math.hypot(dx, dy) || 1; const a = Math.atan2(dy, dx); const b = Math.asin(clamp(r / d, 0, 0.99)); const p = (ang, rr) => [L[0] + Math.cos(ang) * rr, L[1] + Math.sin(ang) * rr]; const t = Math.sqrt(Math.max(d * d - r * r, 0)); return poly([p(a - b, t), p(a - b, t + len), p(a + b, t + len), p(a + b, t)], fill); };

/** an agent's brush avatar drawn straight into the picture */
let avn = 0;
export const actor = (stage, name, first = 'idle', px = 0.5) => { const ag = typeof name === 'string' ? AGENTS[name] : name; const film = play(ag, first); const id = `a${avn++}`; const q = (t) => Math.floor(Math.max(0, t) * 24 + 1e-6) / 24 + 1e-4;
  const A = { name, film, go: (s, t) => { const e = film.go(s, Math.floor(t * 24) / 24 + 1e-4); if (e) { stage.cue(t + 0.3, 'state', 0.6, px, { agent: ag.name, state: s }); } return A; },
    pose: (t) => film.at(q(t)),
    /** box 0..100 scaled to size, centred on x, y. dab: colour or null. flatc: one colour for everything (shadows), no slits */
    svg: (t, { x, y, size, rot = 0, ink = CR, dab = OR, flatc = null, mir = false }) => { const cf = LANG.rtl && !mir; const layers = paint(film.at(q(t)), {}); let body = ''; let defs = '';
      for (const l of layers) { if (l.k === 'cut') { if (flatc) { continue; } const m = nid(); defs += `<mask id="${m}" maskUnits="userSpaceOnUse" x="-60" y="-60" width="220" height="220"><rect x="-60" y="-60" width="220" height="220" fill="#fff"/><path d="${l.d}" fill="#000" stroke="#000" stroke-width="${l.w ?? 0}" stroke-linejoin="miter" stroke-miterlimit="2.5"/></mask>`; body = `<g mask="url(#${m})">${body}</g>`; }
        else if (l.k === 'dab') { if (flatc) { body += `<path d="${l.d}" fill="${flatc}" stroke="${flatc}" stroke-width="1.6"/>`; } else if (dab) { body += `<path d="${l.d}" fill="${dab}"/>`; } } else { body += `<path d="${l.d}" fill="${flatc ?? ink}"${flatc ? ` stroke="${flatc}" stroke-width="1.6"` : ''}/>`; } }
      return `<g transform="translate(${f1(x)} ${f1(y)}) ${cf ? 'scale(-1 1) ' : ''}rotate(${f1(cf ? -rot : rot)}) scale(${(size / 100).toFixed(4)}) translate(-50 -50)">${defs ? `<defs>${defs}</defs>` : ''}${body}</g>`; },
    /** where the dab is on screen */
    dab: (t, { x, y, size, rot = 0, mir = false }, i = 0) => { const d = film.at(q(t)).d?.[i]; if (!d) { return null; } const o = A.off(d, size, rot, mir); return { x: x + o[0], y: y + o[1], r: d.r * size / 100 }; },
    /** offset of a point of the 0..100 box from the centre, in layout space */
    off: (d, size, rot = 0, mir = false) => { const cf = LANG.rtl && !mir; const k = size / 100; const r = ((cf ? -rot : rot) * Math.PI) / 180; const dx = (d.x - 50) * k; const dy = (d.y - 50) * k; const ox = dx * Math.cos(r) - dy * Math.sin(r); return [cf ? -ox : ox, dx * Math.sin(r) + dy * Math.cos(r)]; },
    /** lit by its own dab: bright near it, dim further, a bare silhouette beyond. r1, r2 = radii of the two steps */
    lit: (t, o, r1, r2, { far = SIL, mid = DIM, near = CR, at = null } = {}) => { const d = at ?? A.dab(t, o) ?? { x: o.x, y: o.y }; return A.svg(t, { ...o, ink: far, dab: null }) + clip(circ(d.x, d.y, r2), A.svg(t, { ...o, ink: mid, dab: null })) + clip(circ(d.x, d.y, r1), A.svg(t, { ...o, ink: near, dab: null })) + A.svg(t, { ...o, ink: 'none', dab: o.dab ?? OR }); } };
  return A; };

/** one receipt e-mail */
export const envelope = (cx, cy, w, rot = 0, { body = CR, ink = K, seal = OR, label = true, flap = true } = {}) => { const hh = w * 0.66; const sw = w * 0.024;
  return `<g transform="translate(${f1(cx)} ${f1(cy)}) rotate(${f1(rot)})">${rect(-w / 2, -hh / 2, w, hh, body, w * 0.05)}${flap ? `<path d="M${f1(-w / 2 + sw)} ${f1(-hh / 2 + sw)}L0 ${f1(hh * 0.02)}L${f1(w / 2 - sw)} ${f1(-hh / 2 + sw)}" fill="none" stroke="${ink}" stroke-width="${f1(sw * (w < 120 ? 2.2 : 1))}" stroke-linejoin="round" stroke-linecap="round"/>` : ''}${seal ? circ(0, hh * 0.02, w * 0.075, seal) : ''}${label && w >= 200 ? T(LANG.rtl ? 'إيصال' : 'RECEIPT', 0, hh * (LANG.rtl ? 0.37 : 0.39), w * (LANG.rtl ? 0.15 : 0.135), ink, { w: 800, ls: 0.03, a: 'middle' }) : ''}</g>`; };

/** the stage: one svg sheet + a probe that asks the renderer for motion blur where the picture moves fast */
export const night = (stage) => { const el = h('div'); el.style.cssText = `width:${W}px;height:${H}px`; stage.sheet(el, { w: W, h: H, space: 'screen', pos: [W / 2, H / 2, 0], order: 0 });
  const pe = h('div'); pe.style.cssText = `width:2px;height:2px;background:transparent`; const probe = stage.sheet(pe, { w: 2, h: 2, space: 'screen', pos: [1, 1, 0], order: 1 }); let last = '';
  return { show: (inner, bg = K) => { const s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="display:block;font-family:${LANG.rtl ? 'HAr,' : ''}Geist,sans-serif;background:${bg}" text-rendering="geometricPrecision">${LANG.rtl ? `<g transform="translate(${W} 0) scale(-1 1)">${inner}</g>` : inner}</svg>`; if (s !== last) { last = s; el.innerHTML = s; } },
    /** speed in px/s of the fastest thing on screen */
    speed: (t, windows) => { let x = 1; for (const [a, b, v] of windows) { if (t >= a && t < b) { x = 1 + ((t - a) * v) % 900; } } probe.pos = [x, 1, 0]; } }; };
