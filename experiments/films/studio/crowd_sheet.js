// Contact sheet for crowd.js: node cli.js still crowd_sheet.js 0.9 --nomb --out /tmp/x
import { flat, P } from './flat.js';
import { CROWD, CROWD_NAMES } from './crowd.js';
export default { width: 1620, height: 1500, fps: 60, duration: 4, bg: P.paper, setup: (stage) => { const F = flat(stage); F.backdrop(P.paper); const all = [];
  const put = (n, x, y, size, ink, dab, g, dt = 0) => { const a = F.av(CROWD[n], { size, ink, dab }); if (g) { a.go('working', 0.1); } a.s.pos = [x, y, 0]; all.push([a, dt]); };
  CROWD_NAMES.forEach((n, i) => { const c = i % 6; const r = Math.floor(i / 6); const x = 150 + c * 264; const y = 150 + r * 530;
    put(n, x - 0, y, 230, P.ink, P.orange, false); put(n, x - 62, y + 215, 112, P.ink, P.orange, true, 0); put(n, x + 62, y + 215, 112, P.ink, P.orange, true, 0.25);
    const tx = F.text(n, { size: 26, weight: 500, col: '#8a867e' }); tx.pos = [x - tx.cw / 2, y + 320, 0]; });
  const strip = (y, bg, ink, dab) => { F.box({ order: 2 }).put({ x: 810, y, w: 1620, h: 150, fill: bg }); CROWD_NAMES.forEach((n, i) => put(n, 75 + i * 133.6, y, 120, ink, dab, false)); };
  strip(1125, P.paper, P.ink, P.orange); strip(1275, P.ink, P.paper, P.orange); strip(1425, P.orange, P.ink, P.white);
  return (t) => { for (const [a, dt] of all) { a.draw(t + dt); } }; } };
