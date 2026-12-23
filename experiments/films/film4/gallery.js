import { flat, P } from '../studio/flat.js';
const names = ['handoff', 'investigator', 'fixer', 'reviewer', 'security', 'qa', 'tests', 'release'];
export default { width: 1080, height: 1920, fps: 60, duration: 6, bg: P.paper, setup: (stage) => { const F = flat(stage); F.backdrop(P.paper); const all = [];
  names.forEach((n, r) => { for (let c = 0; c < 5; c++) { const a = F.av(n, { size: 200, first: 'idle' }); a.go('working', 0.2); a.s.pos = [110 + c * 215, 125 + r * 238, 0]; all.push([a, c]); const g = F.box({ order: 1 }); g.put({ x: 110 + c * 215, y: 125 + r * 238, w: 200 * 100 / 116, h: 200 * 100 / 116, fill: '#00000010' }); } });
  return (t) => { for (const [a, c] of all) { a.draw(t + c * 0.3); } }; } };
