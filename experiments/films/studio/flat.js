// The flat language: full-screen colour worlds, shapes that grow and match, big type, avatars recoloured per world, vector morphs.
// Everything is a screen-space sheet (px, no camera), so it is crisp at any size and gets the renderer's motion blur.
import { h, clamp, lerp, avatar } from './studio.js';
import './kit.js';
export const P = { paper: '#F5F3EF', ink: '#1C1B19', orange: '#E2401F', white: '#FFFFFF' };
const { max, min, hypot, PI, cos, sin } = Math;

/** morph(dA, dB, n) → (u) => path d. Both outlines are resampled to n points (closed), started at their topmost point, same winding. */
export const morph = (dA, dB, n = 96) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.style.cssText = 'position:absolute;width:0;height:0'; document.body.append(svg);
  const sample = (d) => { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); svg.append(p); const L = p.getTotalLength(); let pts = Array.from({ length: n }, (_, i) => { const q = p.getPointAtLength((L * i) / n); return [q.x, q.y]; }); p.remove();
    let area = 0; for (let i = 0; i < n; i++) { const a = pts[i]; const b = pts[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; } if (area < 0) { pts = pts.reverse(); }
    let k = 0; for (let i = 1; i < n; i++) { if (pts[i][1] < pts[k][1] - 1e-6) { k = i; } } return [...pts.slice(k), ...pts.slice(0, k)]; };
  const A = sample(dA); const B = sample(dB); svg.remove();
  return (u) => `M${A.map((a, i) => `${lerp(a[0], B[i][0], u).toFixed(2)} ${lerp(a[1], B[i][1], u).toFixed(2)}`).join('L')}Z`;
};
/** rounded rectangle as a path (for morph) */
export const rrect = (x, y, w, hh, r) => { const q = min(r, w / 2, hh / 2); return `M${x + q} ${y}H${x + w - q}A${q} ${q} 0 0 1 ${x + w} ${y + q}V${y + hh - q}A${q} ${q} 0 0 1 ${x + w - q} ${y + hh}H${x + q}A${q} ${q} 0 0 1 ${x} ${y + hh - q}V${y + q}A${q} ${q} 0 0 1 ${x + q} ${y}Z`; };

export const flat = (stage) => {
  const W = stage.width; const H = stage.height;
  /** radius a circle centred at (x, y) needs to cover the whole screen */
  const cover = (x, y) => max(hypot(x, y), hypot(W - x, y), hypot(x, H - y), hypot(W - x, H - y)) + 4;
  /** box({order}) → sheet with put({x, y, w, h, r, fill, rot, stroke, opacity, visible}): a rounded box or (r >= w/2) a circle, centred on x, y.
   *  It is laid out at its real size every frame, so corners stay true and edges crisp from a full stop to the whole screen. */
  const box = ({ order = 0 } = {}) => { const el = h('div'); el.style.cssText = 'width:100%;height:100%;box-sizing:border-box';
    const s = stage.sheet(el, { w: 10, h: 10, space: 'screen', order, visible: false }); const c = {}; const wr = (k, v, e = el) => { if (c[k] !== v) { c[k] = v; e.style[k.replace('_', '')] = v; } };
    s.put = ({ x, y, w, h: hh, r = 0, fill = P.ink, rot = 0, stroke = 0, opacity = 1, visible = true, scale = 1 }) => { const ww = max(w, 0.01); const hv = max(hh, 0.01); s.w = ww; s.h = hv; wr('_width', `${ww.toFixed(2)}px`, s.el); wr('_height', `${hv.toFixed(2)}px`, s.el);
      wr('borderRadius', `${min(r, ww / 2, hv / 2).toFixed(2)}px`); wr('background', stroke ? 'transparent' : fill); wr('border', stroke ? `${stroke}px solid ${fill}` : 'none'); s.pos = [x, y, 0]; s.rot = [0, 0, rot]; s.opacity = opacity; s.visible = visible && opacity > 0; s.scale = scale; return s; };
    return s; };
  /** the colour of the world: a full-screen box under everything. world.fill(colour) */
  const backdrop = (col = P.paper) => { const b = box({ order: -1e6 }); b.fill = (c2) => b.put({ x: W / 2, y: H / 2, w: W + 4, h: H + 4, fill: c2 }); b.fill(col); return b; };
  /** text(str, {size, weight, col, mono, ls, anchor, order, lh}) → sheet. .col(c) recolours, .type(n) shows the first n characters (layout does not move),
   *  .xAt(n) = local x after n characters, .cw / .ch = size. Give html: true to pass markup (then no per-letter spans). */
  const text = (str, { size = 96, weight = 600, col = P.ink, mono = false, ls = mono ? -0.02 : -0.035, anchor = [0, 0.5], order = 10, lh = 1.08, html = false, ...props } = {}) => {
    const el = h('div'); el.style.cssText = `font-family:${mono ? "'Geist Mono',ui-monospace,monospace" : 'Geist,system-ui,sans-serif'};font-size:${size}px;font-weight:${weight};letter-spacing:${ls}em;line-height:${lh};white-space:pre;color:${col};position:absolute;left:0;top:0`;
    let spans = []; if (html) { el.innerHTML = str; } else { spans = [...str].map((ch) => { const sp = h('span'); sp.textContent = ch; el.append(sp); return sp; }); }
    document.body.append(el); const r = el.getBoundingClientRect(); const xs = [0, ...spans.map((sp) => sp.getBoundingClientRect().right - r.left)]; const bl = h('span'); bl.style.cssText = 'display:inline-block;width:0;height:0'; el.append(bl); const base = bl.getBoundingClientRect().bottom - r.top; bl.remove(); el.remove(); el.style.position = 'static';
    const w = Math.ceil(r.width) + 2; const hh = Math.ceil(r.height); const s = stage.sheet(el, { w, h: hh, space: 'screen', anchor, order, ...props }); s.cw = w; s.ch = hh; s.base = base; s.spans = spans; s.str = str;
    let cc = col; s.col = (c2) => { if (c2 !== cc) { cc = c2; el.style.color = c2; } return s; }; let shown = -1;
    s.type = (n) => { const k = clamp(Math.floor(n), 0, spans.length); if (k !== shown) { shown = k; spans.forEach((sp, i) => { sp.style.visibility = i < k ? 'visible' : 'hidden'; }); } return s; };
    s.xAt = (n) => xs[clamp(n, 0, spans.length)]; return s; };
  /** av(name, {size, order, ...avatar options}) → { a (the avatar), s (its sheet), pt(ux, uy) → screen px of a point given in the avatar's 0..100 box,
   *  dab(t) → {x, y, r} of the first dab on screen, draw(t), tint(ink, dab) } */
  const av = (name, { size = 400, order = 20, ...o } = {}) => { const a = avatar(name, { size, stage, ...o }); const s = stage.sheet(a.el, { w: size, h: size, space: 'screen', order });
    const k = () => (size / 116) * (Array.isArray(s.scale) ? s.scale[0] : s.scale); const pt = (ux, uy) => { const q = k(); const r = (s.rot[2] * PI) / 180; const dx = (ux - 50) * q; const dy = (uy - 50) * q; return [s.pos[0] + dx * cos(r) - dy * sin(r), s.pos[1] + dx * sin(r) + dy * cos(r)]; };
    return { a, s, pt, unit: k, dab: (t) => { const d = a.pose(t).d?.[0]; if (!d) { return null; } const p = pt(d.x, d.y); return { x: p[0], y: p[1], r: d.r * k() }; }, draw: (t) => a.draw(t), tint: (i, d) => a.tint(i, d), go: (st, t) => { a.go(st, t); } }; };
  return { W, H, cover, box, backdrop, text, av };
};
