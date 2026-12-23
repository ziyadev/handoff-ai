// The crowd beat (MORE-AGENTS.md): after "Shipped", the orange world breaks into leftover copies of the bug report;
// each copy is snipped, folds away and leaves a new agent, until the table is full. Then everything is pulled into the end card.
import { clamp, E, h, lerp, prog, ring, rng } from '../studio/studio.js';
import { CROWD, CROWD_NAMES } from '../studio/crowd.js';
import { K, W, O, slam, pop, type } from './lib.js';
import { noteEl } from './partA.js';

const COLS = 5; const TW = 384; const TH = 270; const RY = [122, 338, 742, 958]; const SZ = 196; const NW = 250; const NH = NW * 0.4;
const KNOWN = ['investigator', 'fixer', 'reviewer', 'security', 'qa', 'tests', 'release'];
const KCELL = [5, 6, 7, 8, 9, 11, 13];
export const crowd = (stage, scene, F, { t0, t1, lines, times, base, mirror = false, plate = 124 }) => {
  scene([t0, t1], () => {
    const cue = stage.cue; const bg = F.box({ order: -10 }); const r = rng(1207); const S = (el, w, hh, o = {}) => stage.sheet(el, { w, h: hh, space: 'screen', ...o });
    let kn = 0; let cn = 0; const foldOrder = [0, 1, 2, 3, 4, 10, 12, 14, 15, 16, 17, 18, 19];
    const cells = Array.from({ length: 20 }, (_, i) => { const c = i % COLS; const row = (i - c) / COLS; const x = TW / 2 + c * TW; const known = KCELL.includes(i); const tile = F.box({ order: 30 + i * 0.01 });
      const o = { i, c, row, x, y: RY[row], ty: TH / 2 + row * TH, tile, known, ts: t0 + 0.015 * ((c * 3 + row * 2) % 7), rz: (r() - 0.5) * 16 };
      if (known) { o.av = F.av(KNOWN[kn], { size: SZ, ink: K, dab: O, order: 20 }); o.tp = o.ts + 0.2; kn++; return o; }
      const name = CROWD_NAMES[cn % CROWD_NAMES.length]; cn++; o.av = F.av(CROWD[name], { size: SZ, ink: K, dab: O, order: 20 }); o.note = S(noteEl(NW), NW, NH, { order: 25 }); o.halves = [F.box({ order: 26 }), F.box({ order: 26 })];
      o.tf = times.build + 0.02 + foldOrder.indexOf(i) * ((times.any - times.build - 0.12) / 13); o.tp = o.tf + 0.09; cue(o.tf, 'fold', 0.5, x / 1920); if (foldOrder.indexOf(i) % 3 === 0) { cue(o.tp, 'pop', 0.45, x / 1920); } return o; });
    for (const o of cells) { o.av.go('working', times.any + 0.1 + r() * 0.35); }
    const plates = lines.map((l, i) => { const m = type(l, { size: plate, weight: 750, color: W }); const w = m.w + 110; const hh = 178; m.el.style.lineHeight = `${hh - 8}px`; m.el.style.height = `${hh}px`; const el = h('div', { style: { width: `${w}px`, height: `${hh}px`, background: K, borderRadius: '14px', display: 'flex', justifyContent: 'center' } }, m.el);
      const tin = [times.need, times.build, times.any][i]; cue(tin, 'stamp', 0.8, 0.5); return { s: S(el, w, hh, { order: 100 + i }), tin, tout: i < 2 ? [times.build, times.any][i] - 0.04 : 1e9, rz: [-2.5, 2, -1.5][i] }; });
    cue(t0, 'whoosh', 0.7, 0.5, { dur: 0.4 }); cue(t0 + 0.3, 'rustle', 0.5, 0.5); cue(t1 - 0.3, 'whoosh', 0.8, 0.5, { dur: 0.3 }); cue(times.any + 0.2, 'swell', 0.5, 0.5);
    return (t) => { bg.put({ x: 960, y: 540, w: 1930, h: 1090, fill: W });
      const gone = prog(t, t1 - 0.3, 0.3, E.in3);
      for (const o of cells) { const u = prog(t, o.ts, 0.36, E.io3); const tw = lerp(TW + 2, o.known ? 0 : NW, u); const th = lerp(TH + 2, o.known ? 0 : NH, u); const y = lerp(o.ty, o.y, u); const rz = o.rz * u;
        const px = lerp(o.x, 960, gone); const py = lerp(y, 540, gone); const gs = 1 - 0.85 * gone;
        o.tile.put({ x: px, y: py, w: tw, h: th, fill: O, rot: rz, r: 6 * u, visible: u < 1 && tw > 1 });
        if (o.note) { const f = prog(t, o.tf, 0.17, E.in2); o.note.set({ pos: [px, py, 0], rot: [0, 0, rz], scale: gs, visible: o.note.visible && u >= 1 && t < o.tf });
          o.halves.forEach((hv, k) => { const sd = k ? 1 : -1; const a = ((rz + sd * 34 * f) * Math.PI) / 180; const d = NW / 4 + 26 * f; hv.put({ x: px + sd * d * Math.cos((rz * Math.PI) / 180), y: py + sd * d * Math.sin((rz * Math.PI) / 180) - 30 * f, w: (NW / 2) * (1 - f), h: NH * (1 - 0.3 * f), fill: O, rot: (a * 180) / Math.PI, visible: t >= o.tf && f < 1 }); }); }
        const s = pop(t, o.tp, 6, 0.45); o.av.s.set({ pos: [px, py + 6 * ring(t - o.tp, 5, 8), 0], scale: Math.max(0.001, s * gs), rot: [0, 0, 6 * (1 - Math.min(1, s))], visible: o.av.s.visible && s > 0 }); o.av.draw(t); }
      for (const p of plates) { const s = slam(t, p.tin, { from: 1.4, dur: 0.07 }); const out = prog(t, p.tout, 0.09, E.in2); p.s.set({ pos: [960, 540, 0], rot: [0, 0, p.rz], scale: Math.max(0.001, s * (1 - out) * (1 - gone)), visible: p.s.visible && s > 0 && out < 1 && gone < 1 }); } };
  }, base, mirror);
};
