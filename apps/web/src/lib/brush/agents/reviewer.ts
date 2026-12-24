import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { arc, bar, half, strip, turn, warp } from "../strokes.ts";
import type { Agent, DabOptions } from "../types.ts";

/** The other half, in orange. */
const E = (x: number, y: number, r: number, o: DabOptions = {}) => {
  const a = ((o.a ?? 0) * Math.PI) / 180;
  return dab(x + 0.5 * r * Math.cos(a), y + 0.5 * r * Math.sin(a), r, {
    k: "half",
    ...o,
  });
};
const LINES: [from: number, y: number, to: number][] = [
  [14, 21, 84],
  [14, 50, 70],
  [14, 79, 80],
];
export const reviewer: Agent = {
  idle: {
    T: 2.4,
    f: (u) => ({
      s: [half([48, 42 + 1.1 * wave(u)], 32)],
      d: [E(52, 58 - 1.1 * wave(u), 32)],
    }),
  },
  thinking: {
    T: 1.8,
    f: (u) => {
      const k = key(u, [
        [0, 1],
        [0.08, 1.15],
        [0.3, 0],
        [0.4, 0],
        [0.62, -1.1],
        [0.7, -1],
        [0.88, 0],
        [0.92, 0],
        [1, 1],
      ]);
      return { s: [half([48, 50 - 13 * k], 32)], d: [E(52, 50 + 13 * k, 32)] };
    },
  },
  working: {
    T: 2,
    f: (u) => {
      const n = Math.min(2, Math.floor(u * 3));
      const v = u * 3 - n;
      const w = key(v, [
        [0, 0.16],
        [0.7, 1, 1.6],
        [0.86, 1],
        [1, 0.16],
      ]);
      const [x0, , x1] = LINES[n];
      const yy = key(v, [
        [0, LINES[n][1]],
        [0.8, LINES[n][1]],
        [1, LINES[(n + 1) % 3][1]],
      ]);
      const len = (x1 - x0 + 8) * w;
      return {
        s: LINES.map(([a, y, b], i) =>
          bar([a, y], [b, y - 0.6], 17, 16, { dry: 0.35, seed: i })
        ),
        d: [
          dab(x0 - 4 + len / 2, yy, len / 2, {
            k: "bar",
            sy: 26 / len,
            still: true,
          }),
        ],
      };
    },
  },
  question: {
    T: 1.8,
    f: (u) => {
      const k = key(u, [
        [0, 0],
        [0.42, 0],
        [0.55, 9],
        [0.7, 0],
        [0.8, 5],
        [0.92, 0],
        [1, 0],
      ]);
      return {
        s: [
          warp(
            arc([47, 34], [18, 18], [-190, 72], [8.5, 10, 11, 11, 10, 9.5], {
              dry: 0,
            }),
            turn([47, 72], k)
          ),
          warp(
            bar([46.5, 48], [46, 73], 17, 15, { dry: 0.25 }),
            turn([47, 72], k)
          ),
        ],
        d: [dab(46.5, 91, 12.5, { k: "half", a: -90 })],
      };
    },
  },
  waiting: {
    T: 3,
    f: (u) => {
      const n = Math.floor(u * 6);
      const v = u * 6 - n;
      const a =
        -90 +
        60 *
          (n +
            key(v, [
              [0, 0],
              [0.62, 0],
              [0.8, 1.16],
              [1, 1],
            ]));
      const r = (a * Math.PI) / 180;
      return {
        s: [
          arc([50, 50], [37, 37], [128, 470], [5, 8, 9, 9, 8.5, 7], {
            dry: 0.35,
          }),
        ],
        d: [
          dab(50 + 9 * Math.cos(r), 50 + 9 * Math.sin(r), 15, {
            k: "bar",
            a,
            sy: 0.8,
            still: true,
          }),
        ],
      };
    },
  },
  done: {
    T: 2.4,
    f: () => ({
      s: [half([49.2, 50], 41)],
      d: [E(50.6, 50, 41)],
      cut: [
        strip([
          [25, 52.5, 32, 44.5],
          [46, 74, 45, 58],
          [79, 35, 70.5, 28.5],
        ]),
      ],
    }),
  },
  error: {
    T: 2,
    f: (u) => {
      const b = wave(u);
      return {
        s: [half([48, 45 + b * 0.5], 39, -7)],
        d: [E(53, 55 - b * 0.5, 39, { a: -7 })],
        cut: [bar([29, 30], [71, 71], 9.5, 9), bar([71, 29], [30, 71], 9, 9.5)],
      };
    },
  },
  paused: {
    T: 3,
    f: (u) => {
      const b = 0.4 * wave(u);
      return {
        s: [warp(half([42, 50], 38), (x, y) => [42 - (42 - x) * 0.72 - b, y])],
        d: [E(58 + b, 50, 38, { sx: 0.72 })].map((d) => ({
          ...d,
          x: 58 + b + 0.36 * 38,
        })),
      };
    },
  },
};
