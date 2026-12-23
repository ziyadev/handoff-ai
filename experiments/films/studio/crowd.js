// The crowd: twelve more agents, same brush and same orange dab as avatar/agents.js. They hint at every other kind of work
// and carry no labels. Each has `idle` and one gesture, `working` (every other state name falls back to idle so nothing throws).
//   import { CROWD, CROWD_NAMES } from '../studio/crowd.js';
//   const a = F.av(CROWD.megaphone, { size: 220, ink: P.ink, dab: P.orange });  a.go('working', 0.4);  a.draw(t);
// (studio.avatar(CROWD.pen, {...}) works the same way: both take an agent object as well as a name.)
import { arc, bar, clamp, curve, key, strip, turn, warp, wave } from './avatar/engine.js';
const { sin, cos, PI, abs, max } = Math;
const D = (x, y, r = 12, o = {}) => ({ x, y, r, ...o });
const st = (T, f, cues = [], o = {}) => ({ T, f, cues, ...o });
const REST = ['thinking', 'question', 'waiting', 'done', 'error', 'paused'];
const agent = (name, idle, working) => { const states = { idle, working }; for (const s of REST) { states[s] = idle; } return { name, states }; };
const HEART = (r, k = 1) => Array.from({ length: 40 }, (_, i) => { const t = (2 * PI * i) / 40; return [(r * k * 16 * sin(t) ** 3) / 16, (-r * (13 * cos(t) - 5 * cos(2 * t) - 2 * cos(3 * t) - cos(4 * t)) / 16 - r * 0.12) / k ** 0.5]; });

// megaphone: a cone that throws its dot
const mega = (a, x, r) => { const f = turn(34, 56, a); const [dx, dy] = f(x, 46); return { s: [warp(strip([[13, 39, 15, 61], [64, 12, 68, 84]], { dry: 0.3 }), f), warp(bar(30, 60, 37, 91, 12, 10, { dry: 0.3 }), f)], d: [D(dx, dy, r)] }; };
const megaphone = agent('Megaphone',
  st(2.4, (u) => mega(-9 + 0.8 * wave(u), 84 + 0.8 * wave(u, 0.1), 12)),
  st(1.2, (u) => { const k = key(u, [[0, 0], [0.1, -0.3], [0.24, 1, 1.7], [0.42, 0.1], [0.56, 0.8, 1.7], [0.78, 0], [1, 0]]); return mega(-9 - 7 * k, 84 + 8 * k, 12 + 3 * k); }, [[0.24, 'dab_throw', 0.4], [0.56, 'dab_throw', 0.3]]));

// headset: a band, two cups, and a dot to talk into
const head = (b, mx, r) => ({ s: [warp(arc(50, 50, 36, 36, 182, 358, [4.5, 6.5, 7.5, 6.5, 4.5], { dry: 0 }), (x, y) => [x, y + b]), bar(14, 44 + b, 14.4, 76 + b, 17, 16, { dry: 0.25 }), bar(86, 44 + b, 85.6, 76 + b, 17, 16, { dry: 0.25 }), curve([[84, 77 + b, 3, 3], [78, 90 + b, 3.2, 3.2], [62, 93 + b, 3, 3]], { dry: 0 })], d: [D(50 + mx, 92 + b, r)] });
const headset = agent('Headset',
  st(2.4, (u) => head(0.7 * wave(u), 0, 10.5)),
  st(1.3, (u) => { const k = key(u, [[0, 0], [0.12, 1], [0.24, 0.2], [0.36, 1], [0.48, 0.1], [0.62, 0.8], [0.8, 0], [1, 0]]); return head(-2 * k, 0, 10.5 + 3.2 * k); }, [[0.12, 'dab_land', 0.2], [0.36, 'dab_land', 0.2], [0.62, 'dab_land', 0.2]]));

// calendar: a header, a frame, and today
const cal = (x, y, a = 0) => ({ s: [bar(9, 20, 91, 19.5, 19, 18, { dry: 0.3 }), strip([[10, 40, 22, 40], [10, 91, 22, 79], [90, 91, 78, 79], [90, 40, 78, 40]], { dry: 0 })], d: [D(x, y, 11.5, { k: 'bar', sy: 2.3, a })] });
const calendar = agent('Calendar',
  st(2.4, (u) => cal(38, 59 + 0.8 * wave(u))),
  st(1.6, (u) => { const [x, y] = key(u, [[0, [38, 59]], [0.1, [37, 61]], [0.26, [50, 44], 1.4], [0.4, [62, 60], 1.6], [0.5, [62, 58]], [0.6, [63, 61]], [0.76, [50, 44], 1.4], [0.9, [38, 60], 1.6], [1, [38, 59]]]); return cal(x, y, (x - 38) * 3.75); }, [[0.4, 'dab_land', 0.4], [0.9, 'dab_land', 0.4]]));

// coins: a stack, and the one on top gets tossed
const lens = (y, k = 0) => curve([[15 + k, y, 2, 2], [30 + k, y, 7, 7], [50 + k, y, 7.6, 7.6], [70 + k, y, 7, 7], [85 + k, y, 2, 2]], { dry: 0 });
const coins = agent('Coins',
  st(2.4, (u) => ({ s: [lens(88), lens(72, 1.5), lens(56, -1)], d: [D(50, 31 + 0.7 * wave(u), 15.5)] })),
  st(1.4, (u) => { const y = key(u, [[0, 31], [0.1, 33], [0.42, 14, 1.5], [0.72, 32.5, 1.8], [0.8, 30], [1, 31]]); const f = key(u, [[0, 0], [0.1, 0], [0.72, 2], [1, 2]], 1); const q = key(u, [[0, 0], [0.7, 0], [0.74, 1], [0.86, 0], [1, 0]]); return { s: [lens(88 + 0.6 * q), lens(72 + 1.2 * q, 1.5), lens(56 + 2 * q, -1)], d: [D(50, y, 15.5, { sx: max(0.16, abs(cos(PI * f))), sy: 1 - 0.14 * q })] }; }, [[0.12, 'dab_throw', 0.4], [0.72, 'dab_land', 0.5]]));

// pen: writes a line and puts the full stop
const penS = (dx, len, lift = 0) => ({ s: [warp(curve([[90, 9, 9.5, 9.5], [62, 38, 10, 10], [40, 61, 9.5, 9.5], [27, 75, 1.4, 1.4]], { dry: 0 }), (x, y) => [x + dx, y - lift]), bar(9, 90.5, 9 + max(3, len), 90, 6.5, 6, { dry: 0.4 })], d: [D(20 + dx, 86 - lift, 10)] });
const pen = agent('Pen',
  st(2.4, (u) => penS(0.6 * wave(u), 3, 0.6 * wave(u, 0.2))),
  st(1.8, (u) => { const x = key(u, [[0, 0], [0.08, -2], [0.5, 46, 1.5], [0.62, 46], [0.9, 0], [1, 0]]); const l = key(u, [[0, 3], [0.08, 3], [0.5, 50, 1.5], [0.66, 50], [0.86, 3], [1, 3]]); const up = key(u, [[0, 0], [0.5, 0], [0.62, 7], [0.86, 7], [0.96, 0], [1, 0]]); return penS(x, l, up); }, [[0.1, 'stroke_start', 0.4], [0.5, 'stroke_end', 0.3]]));

// envelope: the flap opens and the news jumps out
const env = (ay, dy, r = 11) => ({ s: [strip([[10, 30, 21, 41], [10, 88, 21, 77], [90, 88, 79, 77], [90, 30, 79, 41], [12, 30, 23, 41]], { dry: 0 }), strip([[14, 41, 20, 33], [50, ay + 5.5, 50, ay - 5.5], [86, 41, 80, 33]], { dry: 0 })], d: [D(50, dy, r)] });
const envelope = agent('Envelope',
  st(2.4, (u) => env(57, 60 + 0.6 * wave(u))),
  st(1.6, (u) => { const a = key(u, [[0, 57], [0.1, 60], [0.3, 2, 1.7], [0.62, 4], [0.84, 59, 1.6], [0.92, 56], [1, 57]]); const y = key(u, [[0, 60], [0.16, 60], [0.42, 36, 1.5], [0.52, 39], [0.62, 37], [0.84, 61, 1.6], [1, 60]]); const r = key(u, [[0, 11], [0.2, 11], [0.42, 14.5], [0.62, 14], [0.84, 11], [1, 11]]); return env(a, y, r); }, [[0.3, 'lift', 0.3], [0.84, 'dab_land', 0.4]]));

// chart: three columns and a dot that only goes up
const col = (x, top, i) => bar(x, 91, x + 0.4, top, 17, 16, { dry: 0.3, seed: i });
const TOPS = [64, 47, 30];
const chart = agent('Chart',
  st(2.4, (u) => ({ s: TOPS.map((t, i) => col(20 + i * 26, t, i)), d: [D(73, 13 + 0.8 * wave(u), 11)] })),
  st(1.8, (u) => { const g = (i) => key(u, [[0, 0], [0.08 + i * 0.2, 0], [0.2 + i * 0.2, -6, 1.6], [0.32 + i * 0.2, 0], [1, 0]]); const [x, y] = key(u, [[0, [73, 13]], [0.08, [21, 47], 1.3], [0.16, [21, 49]], [0.28, [47, 30], 1.5], [0.36, [47, 32]], [0.5, [73, 9], 1.5], [0.62, [73, 14]], [1, [73, 13]]]); return { s: TOPS.map((t, i) => col(20 + i * 26, t + g(i), i)), d: [D(x, y, 11)] }; }, [[0.12, 'dab_land', 0.3], [0.32, 'dab_land', 0.3], [0.55, 'dab_land', 0.4]]));

// book: two pages and a place kept
const pages = (w, y) => ({ s: [strip([[6, 28 + w, 6, 78 + w], [47, 40, 47, 90]], { dry: 0 }), strip([[53, 40, 53, 90], [94, 28 + w, 94, 78 + w]], { dry: 0.3 })], d: [D(50, y, 11.5)] });
const book = agent('Book',
  st(2.4, (u) => pages(0.9 * wave(u), 21 + 0.7 * wave(u, 0.2))),
  st(1.4, (u) => { const w = key(u, [[0, 0], [0.12, 5], [0.3, -13, 1.6], [0.44, 3], [0.58, -8, 1.6], [0.76, 1], [1, 0]]); const y = key(u, [[0, 21], [0.14, 23], [0.34, 9, 1.5], [0.5, 21], [0.62, 14], [0.8, 21], [1, 21]]); return pages(w, y); }, [[0.3, 'lift', 0.3], [0.58, 'lift', 0.2]]));

// scissors: two blades on one dot
const blade = (m, a) => { const f = turn(50, 56, m * a); const X = (x) => 50 + m * (x - 50); return [warp(curve([[X(31), 73, 5, 5], [50, 56, 6.5, 6.5], [X(66), 30, 5, 5], [X(77), 8, 0.8, 0.8]], { dry: 0 }), f), warp(arc(X(22), 83, 11, 11, m > 0 ? -40 : 220, m > 0 ? 300 : -120, [4.6, 5, 5, 4.6], { dry: 0 }), f)]; };
const scissors = agent('Scissors',
  st(2.4, (u) => ({ s: [...blade(1, 1.5 * wave(u)), ...blade(-1, 1.5 * wave(u))], d: [D(50, 56, 10)] })),
  st(1.2, (u) => { const a = key(u, [[0, 0], [0.14, 9], [0.26, -17, 1.8], [0.4, 6], [0.52, -17, 1.8], [0.7, 2], [1, 0]]); const k = key(u, [[0, 0], [0.24, 0], [0.28, 1], [0.38, 0], [0.5, 0], [0.54, 1], [0.66, 0], [1, 0]]); return { s: [...blade(1, a), ...blade(-1, a)], d: [D(50, 56, 10 + 2.5 * k)] }; }, [[0.26, 'stroke_end', 0.5], [0.52, 'stroke_end', 0.5]]));

// heart: held in one open stroke
const cup = (y) => curve([[8, 50 + y, 2.5, 2.5], [17, 73 + y, 8.5, 8.5], [50, 91 + y, 11, 11], [83, 73 + y, 8.5, 8.5], [92, 50 + y, 2.5, 2.5]], { dry: 0 });
const heart = agent('Heart',
  st(2.4, (u) => ({ s: [cup(0)], d: [D(50, 41 + 0.7 * wave(u), 27, { pts: HEART(27) })] })),
  st(1.2, (u) => { const k = key(u, [[0, 0], [0.1, -0.06], [0.2, 0.2, 1.7], [0.32, 0.02], [0.42, 0.14, 1.7], [0.6, 0], [1, 0]]); return { s: [cup(1.6 * clamp(k * 5))], d: [D(50, 41 - 6 * k, 27 * (1 + k), { pts: HEART(27 * (1 + k)), still: true })] }; }, [[0.2, 'dab_land', 0.4], [0.42, 'dab_land', 0.3]]));

// suitcase: packed, and off it goes
const caseS = (a, y, q = 0) => { const f = turn(50, 88, a, 0, y); const [x, z] = f(50, 62); return { s: [warp(bar(10, 62 + q, 90, 61.5 + q, 50 - 2 * q, 49.5 - 2 * q, { dry: 0.15 }), f), warp(arc(50, 37, 15.5, 16, 184, 356, [4.4, 5, 5, 4.4], { dry: 0 }), f)], d: [D(x, z + q, 12, { k: 'bar', sy: 1.5 })] }; };
const suitcase = agent('Suitcase',
  st(2.4, (u) => caseS(0, 0.8 * wave(u))),
  st(1.2, (u) => { const y = key(u, [[0, 0], [0.12, 2], [0.32, -11, 1.5], [0.5, 1, 1.7], [0.58, -3], [0.7, 0], [1, 0]]); const a = key(u, [[0, 0], [0.12, 2], [0.32, -8], [0.5, 3], [0.62, -1], [0.76, 0], [1, 0]]); const q = key(u, [[0, 0], [0.48, 0], [0.52, 2.2], [0.66, 0], [1, 0]]); return caseS(a, y, q); }, [[0.5, 'dab_land', 0.5]]));

// camera: one eye, and it blinks
const cam = (y, r, fl = 0) => ({ s: [bar(8, 61 + y, 92, 60.5 + y, 54, 53.5, { dry: 0.15 }), bar(24, 26 + y, 48, 25.6 + y, 14, 13, { dry: 0 })], d: [D(52, 61 + y, r), D(78, 19 + y, 0.1 + fl)] });
const camera = agent('Camera',
  st(2.4, (u) => cam(0.5 * wave(u), 19.5 + 0.4 * wave(u, 0.2))),
  st(1.3, (u) => { const r = key(u, [[0, 19.5], [0.14, 21], [0.26, 6, 1.8], [0.36, 23, 1.8], [0.48, 19], [1, 19.5]]); const fl = key(u, [[0, 0], [0.24, 0], [0.3, 9, 1.8], [0.46, 7], [0.6, 0], [1, 0]]); const y = key(u, [[0, 0], [0.22, 0], [0.28, 2.4], [0.4, -1], [0.5, 0], [1, 0]]); return cam(y, r, fl); }, [[0.26, 'stroke_end', 0.6]]));

export const CROWD = { megaphone, headset, calendar, coins, pen, envelope, chart, book, scissors, heart, suitcase, camera };
export const CROWD_NAMES = Object.keys(CROWD);
