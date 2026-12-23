// filmui.js: Handoff's interface redrawn in the films' own graphic language (DIRECTION-3 section 6).
// Same product (white rounded panel, black round send button, "Approve" / "Deny", Geist), drawn like the avatars and the type:
// bold flat shapes, nothing small, no hairlines, no shadows. Every piece is laid out again each frame by put(), so it can be
// any width, any colours, squashed and stretched, and grown out of / shrunk into a dot. Pure functions of what you pass to put().
//
//   const U = filmui(stage, F);                      // F = flat(stage)
//   const c = U.composer({ text, size, order });     c.put({ x, y, w, h, n, k, u, from, dot, sx, sy, panel, ink, accent, caret })
//   const a = U.approval({ lines, approve, deny, size, order });   a.put({ x, y, w, h, k, u, from, dot, sx, sy, panel, ink, button, label, accent, quiet })
//   const r = U.row({ name, text, size, order });    r.put({ x, y, w, u, sx, sy, ink, quiet })      // x = left edge, y = centre
// Common put() fields: x, y = centre of the panel; u = 0..1 (0: a dot of radius `dot` at `from`, 1: the panel); sx, sy = squash;
// k = 0..1 how far the button is pressed. Each put() returns the piece; after it, c.send / a.btn / a.spot / r.slot are screen
// points ({x, y, r} or {x, y, w, h}) for cursors, avatars and dabs. piece.hide() hides all its sheets.
import { clamp, lerp } from './studio.js';
import { flat, P } from './flat.js';

const { min, max } = Math;
const QUIET = '#8A867E';

// Arabic / right to left: filmui(stage, F, { rtl: true, font: "'MyArabic', Geist", lh: 1.5, wt: (w) => realWeight }) mirrors every piece
// (send button left, text right-aligned, caret at the left end of the growing string, the dab at the right end of Approve) and
// types by re-setting the whole string, so the letters join. Without the third argument nothing changes.
export const filmui = (stage, F = flat(stage), { rtl = false, font = null, lh = 1.08, wt = (w) => w, lead = 1.02 } = {}) => {
  const M = rtl ? -1 : 1; const AX = rtl ? 1 : 0; const ms = document.createElement('span'); ms.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;white-space:pre;letter-spacing:0'; ms.dir = rtl ? 'rtl' : 'ltr'; document.body.append(ms);
  const mk = (order, n) => Array.from({ length: n }, (_, i) => F.box({ order: order + i }));
  const txt = (str, size, weight, order, anchor = [0, 0.5]) => { const s = txt0(str, size, weight, order, anchor); if (rtl) { s.content.style.textAlign = 'right'; } return s; };
  const txt0 = (str, size, weight, order, anchor = [0, 0.5]) => (font ? F.text(`<span dir="${rtl ? 'rtl' : 'ltr'}" style="font-family:${font};letter-spacing:0;white-space:pre">${str}</span>`, { html: true, size, weight: wt(weight), order, anchor, ls: 0, lh, visible: false }) : F.text(str, { size, weight, order, anchor, ls: -0.03, visible: false }));
  const hideAll = (list) => { for (const s of list) { s.visible = false; } };
  /** panel geometry for a morph: u = 0 is the dot, 1 the panel */
  const geo = ({ x, y, w, h, u = 1, from = null, dot = 40, sx = 1, sy = 1, R = 64 }) => { const e = clamp(u); const f = from ?? [x, y]; const cx = lerp(f[0], x, e); const cy = lerp(f[1], y, e);
    const g = clamp((e - 0.6) / 0.4); return { cx, cy, w: lerp(2 * dot, w, e) * sx, h: lerp(2 * dot, h, e) * sy, r: lerp(dot, R, e), g, show: e > 0.6, at: (dx, dy) => [cx + dx * sx * (0.6 + 0.4 * g), cy + dy * sy * (0.6 + 0.4 * g)], sc: [sx * (0.6 + 0.4 * g), sy * (0.6 + 0.4 * g)] }; };

  /** One big white shape, one big sentence, one big black round send button. */
  const composer = ({ text = '', size = 110, weight = 620, order = 100 } = {}) => { const [pn, btn, stem, a1, a2, crt] = mk(order, 6); const tx = txt(text, size, weight, order + 6); const all = [pn, btn, stem, a1, a2, crt, tx]; const c = { text: tx, hide: () => hideAll(all), send: null };
    c.put = ({ x, y, w = 960, h = 420, n = text.length, k = 0, u = 1, from = null, dot = 40, sx = 1, sy = 1, panel = P.white, ink = P.ink, accent = P.orange, arrow = null, caret = true, fill = null }) => {
      const B = min(150, h * 0.36); const pad = 64; const g = geo({ x, y, w, h, u, from: from ?? [x + M * (w / 2 - pad - B / 2), y + h / 2 - pad - B / 2], dot, sx, sy }); hideAll(all);
      pn.put({ x: g.cx, y: g.cy, w: g.w, h: g.h, r: g.r, fill: fill ?? (g.show ? panel : accent) }); const sp = g.at(M * (w / 2 - pad - B / 2), h / 2 - pad - B / 2); const bs = 1 - 0.16 * k; c.send = { x: sp[0], y: sp[1], r: (B / 2) * g.sc[0] }; if (!g.show) { return c; }
      const bsc = [g.sc[0] * bs * (1 + 0.1 * k), g.sc[1] * bs * (1 - 0.1 * k)]; btn.put({ x: sp[0], y: sp[1], w: B, h: B, r: B, fill: ink, scale: bsc }); const ac = arrow ?? panel; const T = B * 0.1;
      stem.put({ x: sp[0], y: sp[1] + B * 0.03 * bsc[1], w: T, h: B * 0.42, r: T / 2, fill: ac, scale: bsc }); a1.put({ x: sp[0] - B * 0.085 * bsc[0], y: sp[1] - B * 0.1 * bsc[1], w: T, h: B * 0.3, r: T / 2, fill: ac, rot: 45, scale: bsc }); a2.put({ x: sp[0] + B * 0.085 * bsc[0], y: sp[1] - B * 0.1 * bsc[1], w: T, h: B * 0.3, r: T / 2, fill: ac, rot: -45, scale: bsc });
      const tp = g.at(M * (-w / 2 + pad), -h / 2 + pad + size * 0.52); tx.anchor = [AX, 0.5]; tx.pos = [tp[0], tp[1], 0]; tx.scale = g.sc; tx.col(ink); tx.visible = true; const nn = clamp(Math.floor(n), 0, text.length);
      if (font) { if (c._n !== nn) { c._n = nn; tx.content.firstChild.textContent = text.slice(0, nn); ms.style.font = `${wt(weight)} ${size}px ${font}`; ms.textContent = text.slice(0, nn); c._w = nn ? ms.getBoundingClientRect().width : 0; }
        if (caret) { crt.put({ x: tp[0] + M * (c._w + size * 0.09) * g.sc[0], y: tp[1], w: size * 0.09, h: size * 0.92, r: size * 0.03, fill: accent, scale: g.sc }); } return c; } tx.type(n);
      if (caret) { crt.put({ x: tp[0] + (tx.xAt(clamp(Math.floor(n), 0, text.length)) + size * 0.09) * g.sc[0], y: tp[1], w: size * 0.09, h: size * 0.92, r: size * 0.03, fill: accent, scale: g.sc }); } return c; };
    return c; };

  /** One short question in headline type, one giant Approve button with the dab in it, a quiet Deny. */
  const approval = ({ lines = ['Ship it?'], approve = 'Approve', deny = 'Deny', size = 150, order = 100 } = {}) => { const [pn, bt, spot] = mk(order, 3); const qs = lines.map((l) => txt(l, size, 680, order + 3)); const ap = txt(approve, size * 0.86, 680, order + 4); const dn = txt(deny, max(56, size * 0.42), 600, order + 3, [0.5, 0.5]);
    const all = [pn, bt, spot, ...qs, ap, dn]; const a = { hide: () => hideAll(all), btn: null, spot: null };
    a.put = ({ x, y, w = 960, h = 900, k = 0, u = 1, from = null, dot = 40, sx = 1, sy = 1, panel = P.white, ink = P.ink, button = null, label = null, accent = P.orange, quiet = QUIET, fill = null }) => {
      const pad = 64; const BH = size * 1.55; const BW = w - 2 * pad; const by = h / 2 - pad - 100 - BH / 2; const g = geo({ x, y, w, h, u, from: from ?? [x + M * (-BW / 2 + BH / 2), y + by], dot, sx, sy }); hideAll(all);
      pn.put({ x: g.cx, y: g.cy, w: g.w, h: g.h, r: g.r, fill: fill ?? (g.show ? panel : accent) }); const bp = g.at(0, by + BH * 0.09 * k); a.btn = { x: bp[0], y: bp[1], w: BW * g.sc[0], h: BH * g.sc[1] }; const dp = g.at(M * (-BW / 2 + BH / 2), by + BH * 0.09 * k); a.spot = { x: dp[0], y: dp[1], r: BH * 0.24 * g.sc[0] }; if (!g.show) { return a; }
      const ks = [g.sc[0] * (1 + 0.035 * k), g.sc[1] * (1 - 0.18 * k)]; bt.put({ x: bp[0], y: bp[1], w: BW, h: BH, r: BH / 2, fill: button ?? ink, scale: ks }); spot.put({ x: dp[0], y: dp[1], w: BH * 0.48, h: BH * 0.48, r: BH, fill: accent, scale: ks });
      const lp = g.at(M * (-BW / 2 + BH * 0.98), by + BH * 0.09 * k); ap.anchor = [AX, 0.5]; ap.pos = [lp[0], lp[1], 0]; ap.scale = ks; ap.col(label ?? panel); ap.visible = true;
      qs.forEach((q, i) => { const p = g.at(M * (-w / 2 + pad), -h / 2 + pad + size * (0.5 + i * lead)); q.anchor = [AX, 0.5]; q.pos = [p[0], p[1], 0]; q.scale = g.sc; q.col(ink); q.visible = true; });
      const p2 = g.at(0, h / 2 - pad - 28); dn.pos = [p2[0], p2[1], 0]; dn.scale = g.sc; dn.col(quiet); dn.visible = true; return a; };
    return a; };

  /** A thread row: room for an avatar on the left (r.slot), a bold name, one sentence. No panel of its own: lay rows on a panel or a world. */
  const row = ({ name = '', text = '', size = 56, order = 100 } = {}) => { const nm = txt(name, size, 720, order); const tx = txt(text, size, 520, order); const all = [nm, tx]; const AV = size * 2.5; const r = { hide: () => hideAll(all), h: size * 2.75, av: AV, slot: null, name: nm, text: tx };
    r.put = ({ x, y, u = 1, sx = 1, sy = 1, ink = P.ink, quiet = null }) => { const e = clamp(u); hideAll(all); r.slot = { x: x + AV / 2, y, r: (AV / 2) * e }; if (e <= 0.02) { return r; } const s = [sx * e, sy * e]; const tx0 = x + AV + size * 0.45;
      nm.anchor = [0, 0.5]; nm.pos = [tx0, y - size * 0.56 * e, 0]; nm.scale = s; nm.col(quiet ?? ink); nm.visible = true; tx.anchor = [0, 0.5]; tx.pos = [tx0, y + size * 0.6 * e, 0]; tx.scale = s; tx.col(ink); tx.visible = true; return r; };
    return r; };

  return { composer, approval, row, QUIET };
};
