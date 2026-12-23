import { h } from '../../studio/studio.js';
import { K, O, W, WH, type, cursorEl } from '../lib.js';
import { CHARS, bubble, ASK, piece, SAND, STONE } from '../chars.js';
import { noteEl } from '../partA.js';
const el = (p) => h('div', { html: p.html });
export default { width: 1920, height: 1080, fps: 60, duration: 3, bg: K, setup: async (stage) => { await Promise.all(['500', '600', '650', '700', '750'].map((w) => document.fonts.load(`${w} 100px Geist`)));
  const S = (p, x, y, rot = 0, sc = 1, order = 0) => stage.sheet(el(p), { w: p.w, h: p.h, space: 'screen', pos: [x, y, 0], rot: [0, 0, rot], scale: sc, order });
  const A = []; const B = []; const C = [];
  // ---------- A: the shape gang
  const P = [[300, 830, -6, 1.0], [330, 270, -9, 0.9], [1010, 160, 8, 0.86], [1650, 420, 8, 1.0], [1380, 900, 20, 0.95]];
  const BP = [[610, 610, 'bl'], [760, 330, 'tl'], [1230, 420, 'tr'], [1330, 610, 'br'], [900, 830, 'br']];
  CHARS.forEach((c, i) => { const [x, y, r, s] = P[i]; const rr = (r * Math.PI) / 180; const at = (lx, ly) => [x + s * (lx * Math.cos(rr) - ly * Math.sin(rr)), y + s * (lx * Math.sin(rr) + ly * Math.cos(rr))];
    A.push(S(c.body, x, y, r, s, i * 10)); if (c.up) { const hp = at(...c.hinge); const u = stage.sheet(el(c.up), { w: c.up.w, h: c.up.h, space: 'screen', anchor: [0.5 + c.hinge[0] / c.up.w, 0.5 + c.hinge[1] / c.up.h], pos: [hp[0], hp[1], 0], rot: [0, 0, r + 24], scale: s, order: i * 10 + 1 }); A.push(u); }
    const f = at(...c.featAt); A.push(S(c.feat, f[0], f[1], r + c.featRot, s, i * 10 + 2)); if (c.mitt) { for (const mx of [-150, 150]) { const m = at(mx, 150); A.push(S(c.mitt, m[0], m[1], r, s, i * 10 + 3)); } }
    const m = type(ASK[i], { size: 112, weight: 700, color: K }); const bw = m.w + 110; const b = bubble(bw, 190, i % 2 ? W : WH, BP[i][2]); A.push(S(b, BP[i][0], BP[i][1], (i % 2 ? 3 : -4), 1, 100 + i * 2)); A.push(stage.sheet(m.el, { w: m.w, h: m.h, space: 'screen', pos: [BP[i][0], BP[i][1] - 6, 0], rot: [0, 0, i % 2 ? 3 : -4], order: 101 + i * 2 })); });
  A.push(stage.sheet(cursorEl(150, WH, K), { w: 150, h: 150, space: 'screen', pos: [960, 600, 0], order: 300 }));
  // ---------- B: megaphone mouths from the edges
  const cone = (len, a, b, fill) => piece(len, b, `<path d="M${-len / 2} ${-a / 2} L${len / 2} ${-b / 2} L${len / 2} ${b / 2} L${-len / 2} ${a / 2} Z" fill="${fill}"/>`);
  const MB = [[250, 200, 22, WH], [330, 870, -24, SAND], [1000, 130, 90, W], [1640, 250, 155, STONE], [1620, 850, 205, WH]];
  MB.forEach(([x, y, r, col], i) => { B.push(S(cone(760, 150, 420, col), x, y, r, 1, i)); const m = type(ASK[i], { size: 150, weight: 750, color: WH }); const cx = 960 + (x - 960) * 0.42; const cy = 560 + (y - 560) * 0.5; B.push(stage.sheet(m.el, { w: m.w, h: m.h, space: 'screen', pos: [cx, cy, 0], rot: [0, 0, (i - 2) * 4], order: 50 + i })); });
  B.push(stage.sheet(cursorEl(130, O, WH), { w: 130, h: 130, space: 'screen', pos: [960, 560, 0], order: 300 }));
  // ---------- C: the questions are the characters (bubbles on legs)
  const CB = [[390, 300, -5, WH, 150], [1420, 250, 4, SAND, 140], [960, 560, -2, W, 170], [450, 800, 5, STONE, 150], [1450, 820, -4, WH, 150]];
  CB.forEach(([x, y, r, col, size], i) => { const m = type(ASK[i], { size, weight: 750, color: K }); const bw = m.w + 150; const bh = size * 1.75; const rad = [bh / 2, 30, 80, bh / 2, 20][i]; const legs = `<rect x="${-bw * 0.2 - 22}" y="${bh / 2 - 6}" width="44" height="120" fill="${col}"/><rect x="${bw * 0.2 - 22}" y="${bh / 2 - 6}" width="44" height="120" fill="${col}"/><rect x="${-bw * 0.2 - 22}" y="${bh / 2 + 84}" width="110" height="40" rx="8" fill="${col}"/><rect x="${bw * 0.2 - 22}" y="${bh / 2 + 84}" width="110" height="40" rx="8" fill="${col}"/>`;
    C.push(S(piece(bw, bh, `${legs}<rect x="${-bw / 2}" y="${-bh / 2}" width="${bw}" height="${bh}" rx="${rad}" fill="${col}"/>`), x, y, r, 1, i * 2)); C.push(stage.sheet(m.el, { w: m.w, h: m.h, space: 'screen', pos: [x, y - 8, 0], rot: [0, 0, r], order: i * 2 + 1 })); });
  C.push(stage.sheet(cursorEl(120, O, WH), { w: 120, h: 120, space: 'screen', pos: [930, 880, 0], order: 300 }));
  return (t) => { for (const s of A) { s.visible = t < 1; } for (const s of B) { s.visible = t >= 1 && t < 2; } for (const s of C) { s.visible = t >= 2; } }; } };
