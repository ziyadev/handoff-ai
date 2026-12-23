// The crowd (bars 16-17 of the extended film, 30.0-34.0): after the press the eight known agents make room and new ones are painted in,
// one per beat, then doubling, until the phone is full; then everything falls into one point and the end card floods out of it.
// Shared by film4x (English) and film4arx (Arabic): the film gives the type, this file moves the avatars.
import { CROWD, CROWD_NAMES } from '../studio/crowd.js';
export const TB = 30.5; export const TO = 33.78; export const TE = 34.0; export const CENTRE = [540, 960];
const COLS = 6; const ROWS = 10; const CW = 180; const CH = 192; const BAND = [3, 4, 5]; const SIZE = 186;
const BATCH = [[30.5, 1], [31, 1], [31.5, 1], [32, 2], [32.5, 4], [33, 8], [33.25, 17], [33.5, 18]];
/** known: [{ A, draw(t) }] (Handoff first), texts: [{ L: [line sheets], t0, t1 }] */
export const crowdBeat = (K, { known, texts }) => { const { stage, worlds, P, actor, pop, prog, lerp, E, within, ring, slam } = K; const { max, min, sin, abs } = Math;
  const rnd = (i) => { const v = sin(i * 127.1 + 3.7) * 43758.5453; return v - Math.floor(v); };
  const cells = []; for (let r = 0; r < ROWS; r++) { for (let c = 0; c < COLS; c++) { const x = CW / 2 + c * CW; const y = CH / 2 + r * CH; cells.push({ x, y, band: BAND.includes(r), d: abs(y - 864) + 0.3 * abs(x - 540) + 150 * rnd(r * 7 + c) }); } }
  const out = cells.filter((c) => !c.band).sort((a, b) => a.d - b.d); const band = cells.filter((c) => c.band).sort((a, b) => a.d - b.d); const order = [...out, ...band];
  const tintAt = (t) => { if (t < 32) { return [P.paper, P.orange]; } return t < 33 ? [P.ink, P.white] : [P.ink, P.orange]; };
  known.forEach((k, i) => { k.cell = order[i]; });
  const fresh = []; let n = known.length; let q = 0;
  for (const [t0, count] of BATCH) { const painted = t0 <= 33; for (let j = 0; j < count; j++) { const base = CROWD[CROWD_NAMES[(q * 5 + 0) % 12]]; const agent = painted ? { name: base.name, states: { ...base.states, seed: { T: 1, f: () => ({ s: [], d: [{ x: 50, y: 50, r: 13 }] }), cues: [] } } } : base;
      const A = actor(agent, SIZE, { first: painted ? 'seed' : 'working', ink: P.paper, dab: P.orange, order: 1234, x: order[n].x / 1080 }); if (painted) { A.go('working', 0.03); } A.t0 = t0 + (painted ? 0 : 0.006 * j); A.cell = order[n]; A.painted = painted; A.ph = 0.37 * q; fresh.push(A); n++; q++; }
    stage.cue(t0, 'pop', count > 4 ? 0.8 : 0.65, order[n - 1].x / 1080); if (count > 1) { stage.cue(t0 + 0.06, 'pop', 0.5, 0.3); } if (count > 4) { stage.cue(t0 + 0.12, 'pop', 0.5, 0.7); } }
  worlds.push([32, P.orange]); worlds.push([33, P.paper]); stage.cue(32, 'stamp', 0.9, 0.5); stage.cue(33, 'stamp', 0.9, 0.5); stage.cue(TB, 'stamp', 0.7, 0.5);
  const first = fresh[0].cell;
  K.acts.push((t) => { for (const A of fresh) { A.s.visible = within(t, A.t0, TE); } for (const g of texts) { g.L.forEach((s, i) => { if (slam(s, t, g.t0 + 0.05 * i, g.t1, 0.1)) { s.scale *= s.fit ?? 1; } }); }
    if (!within(t, TB - 0.3, TE)) { return; } const [ink, dab] = tintAt(t); const fall = prog(t, TO - 0.1, TE - TO + 0.1, E.in2); const beat = 1 + 0.07 * max(0, ring(t - 32, 3.5, 8)) + 0.07 * max(0, ring(t - 33, 3.5, 8));
    const home = (c, sc) => [lerp(c.x, CENTRE[0], fall), lerp(c.y, CENTRE[1], fall), sc * beat * (1 - 0.8 * fall)];
    known.forEach((k, i) => { const g = prog(t, TB - 0.3 + 0.012 * i, 0.27, E.io3); const A = k.A; const s0 = Array.isArray(A.s.scale) ? A.s.scale[0] : A.s.scale; const [x, y, sc] = home(k.cell, SIZE / A.a.size); A.tint(ink, dab); k.draw(t);
      A.s.pos = [lerp(A.s.pos[0], x, g), lerp(A.s.pos[1], y, g), 0]; A.s.scale = lerp(s0, sc, g); A.s.rot = [0, 0, A.s.rot[2] * (1 - g)]; });
    for (const A of fresh) { if (!A.s.visible) { continue; } A.tint(ink, dab); A.draw(A.painted ? t - A.t0 : t - A.t0 + 0.3 + A.ph); const [x, y, sc] = home(A.cell, 1); A.s.pos = [x, y, 0]; A.s.scale = sc * (A.painted ? 1 + 0.25 * max(0, ring(t - A.t0, 4, 9)) : max(0.01, pop(t, A.t0, 4.5, 0.5))); } });
  return { first, SEED: 13 * SIZE / 116 }; };
