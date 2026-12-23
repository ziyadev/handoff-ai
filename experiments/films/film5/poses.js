import { flat, P } from '../studio/flat.js';
import { makeBug, POSES } from './bug.js';
// three designs (rows of four poses) at 700, 200 and 40 px, then the chosen one in twelve poses: ink on white, white on ink, ink on orange
export default { width: 2400, height: 3000, fps: 60, duration: 1, bg: P.white, setup: (stage) => { const F = flat(stage); F.backdrop(P.white); const names = Object.keys(POSES); const items = []; const bgs = [];
  const add = (variant, pose, x, y, px, col) => { const b = makeBug(stage, { base: Math.max(60, px * 2.4), variant, col }); items.push(() => b.pose({ ...POSES[pose], x, y, sc: (px * 2.4) / Math.max(60, px * 2.4), col })); };
  ['a', 'b', 'c'].forEach((v, r) => { ['proud', 'alarmed', 'lounging', 'running'].forEach((p, i) => { add(v, p, 220 + i * 330, 330 + r * 330, 260, P.ink); add(v, p, 1560 + i * 120, 330 + r * 330, 90, P.ink); add(v, p, 2100 + i * 60, 330 + r * 330, 40, P.ink); }); });
  [[P.white, P.ink], [P.ink, P.white], [P.orange, P.ink]].forEach(([bg, col], r) => { const y0 = 1100 + r * 630; const b = F.box({ order: -5 }); bgs.push(() => b.put({ x: 1200, y: y0 + 300, w: 2400, h: 630, fill: bg }));
    names.forEach((n, i) => { add('a', n, 130 + (i % 6) * 300, y0 + 250 + Math.floor(i / 6) * 290, 180, col); add('a', n, 1930 + (i % 6) * 70, y0 + 200 + Math.floor(i / 6) * 120, 40, col); }); });
  return () => { for (const f of bgs) { f(); } for (const f of items) { f(); } }; } };
