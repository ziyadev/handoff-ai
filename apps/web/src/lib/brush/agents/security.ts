import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { lastOf } from "../ribs.ts";
import { arc, bar, strip, turn, warp } from "../strokes.ts";
import type { Agent, StrokeOptions } from "../types.ts";

const NW = (o: StrokeOptions = {}) =>
  strip(
    [
      [30.5, 81, 10, 80],
      [30.5, 30.5, 9.5, 10],
      [81, 30, 80, 10],
    ],
    { dry: 0.35, ...o }
  );
const SE = (o: StrokeOptions = {}) =>
  strip(
    [
      [69.5, 42, 90, 43],
      [69.5, 69.5, 90.5, 90],
      [42, 70, 43, 90],
    ],
    { dry: 0.35, ...o }
  );
/** The bow of a padlock, lifted by `y`; its left foot stays in the body. */
const shackle = (y: number) => {
  const bow = warp(arc([50, 38], [20.5, 21], [180, 360], [6.5]), (x, z) => [
    x,
    z + y,
  ]).r;
  const [first] = bow;
  const last = lastOf(bow);
  const foot = 60 + Math.min(0, y) * 1.05 + y;
  return strip([
    [first[0], 60, first[2], 60],
    ...bow,
    [last[0], foot, last[2], foot],
  ]);
};
export const security: Agent = {
  idle: {
    T: 2.4,
    f: (u) => {
      const k = 0.7 * (1 + wave(u));
      return {
        s: [
          warp(NW(), (x, y) => [x - k, y - k]),
          warp(SE(), (x, y) => [x + k, y + k]),
        ],
        d: [dab(50, 50, 12.8)],
      };
    },
  },
  thinking: {
    T: 2.8,
    f: (u) => {
      const c = (v: number) =>
        key(v, [
          [0, 0],
          [0.05, -7],
          [0.16, 97],
          [0.21, 90],
          [0.3, 83],
          [0.42, 187],
          [0.47, 180],
          [0.55, 173],
          [0.67, 277],
          [0.72, 270],
          [0.8, 263],
          [0.94, 366],
          [1, 360],
        ]);
      return {
        s: [
          warp(NW({ dry: 0.2 }), turn([50, 50], c(u), [0, 0], 0.95)),
          warp(
            SE({ dry: 0.2 }),
            turn([50, 50], c(Math.max(0, u - 0.012)), [0, 0], 0.95)
          ),
        ],
        d: [dab(50, 50, 12.8 - 2 * Math.abs(Math.sin(4 * Math.PI * u)))],
      };
    },
  },
  working: {
    T: 1.8,
    f: (u) => {
      const y = key(u, [
        [0, 0],
        [0.12, 0],
        [0.24, -15, 1.7],
        [0.52, -14],
        [0.62, 1.5, 1.6],
        [0.7, 0],
        [1, 0],
      ]);
      const b = key(u, [
        [0, 0],
        [0.6, 0],
        [0.65, 2],
        [0.76, 0],
        [1, 0],
      ]);
      const a = key(u, [
        [0, 0],
        [0.24, 0],
        [0.36, 90],
        [0.5, 90],
        [0.6, 0],
        [1, 0],
      ]);
      return {
        s: [
          shackle(y),
          bar([15, 71 + b], [85, 70.5 + b], 40, 39.5, { dry: 0.15 }),
        ],
        d: [
          dab(50, 70 + b, 9.5, {
            k: "bar",
            a: 90 + a,
            sx: 1.05,
            sy: 1.3,
            still: true,
          }),
        ],
      };
    },
  },
  question: {
    T: 1.7,
    f: (u) => {
      const k = key(u, [
        [0, 0],
        [0.45, 0],
        [0.53, 0.16],
        [0.61, 0],
        [0.69, 0.16],
        [0.79, 0],
        [1, 0],
      ]);
      return {
        s: [
          strip(
            [
              [22, 13, 23, 33],
              [80, 12, 60, 32.5],
              [79.5, 52, 60, 52],
            ],
            { dry: 0 }
          ),
          strip(
            [
              [77, 60, 76, 41],
              [58, 60, 38.5, 41],
              [58, 74, 38.5, 73],
            ],
            { dry: 0.2 }
          ),
        ],
        d: [dab(48.5, 91, 11 * (1 + k))],
      };
    },
  },
  waiting: {
    T: 2,
    f: (u) => {
      const x = key(u, [
        [0, 0],
        [0.22, 13],
        [0.3, 13],
        [0.68, -13],
        [0.78, -13],
        [1, 0],
      ]);
      const a = Math.max(0, x - 11);
      const b = Math.max(0, -x - 11);
      return {
        s: [
          warp(
            strip(
              [
                [37, 34, 36, 15],
                [28, 34, 9, 14.5],
                [28, 67, 9, 86],
                [37, 67, 36, 85.5],
              ],
              { dry: 0.2 }
            ),
            (px, py) => [px - b, py]
          ),
          warp(
            strip(
              [
                [63, 15, 64, 34],
                [91, 14.5, 72, 34],
                [91, 86, 72, 67],
                [64, 85, 63, 67],
              ],
              { dry: 0.2 }
            ),
            (px, py) => [px + a, py]
          ),
        ],
        d: [dab(50 + x, 50.5, 12)],
      };
    },
  },
  done: {
    T: 2.4,
    f: (u) => {
      const b = 0.4 * wave(u);
      return {
        s: [
          strip(
            [
              [17.5, 94, 4, 95],
              [17.5, 17.5, 4, 4.5],
              [81, 17, 82, 4],
            ],
            { dry: 0 }
          ),
          strip(
            [
              [82.5, 5, 96, 5],
              [82.5, 82.5, 96, 96],
              [18.5, 82, 19, 95.5],
            ],
            { dry: 0 }
          ),
        ],
        d: [dab(50, 50, 29 + b)],
        cut: [
          strip([
            [31, 52, 37.5, 45.5],
            [46.5, 67.5, 46, 54],
            [70, 41.5, 63, 35],
          ]),
        ],
      };
    },
  },
  error: {
    T: 1.6,
    f: (u) => {
      const k = key(u, [
        [0, 0],
        [0.3, 0],
        [0.4, 4],
        [0.5, 0],
        [0.6, 3],
        [0.72, 0],
        [1, 0],
      ]);
      return {
        s: [
          strip(
            [
              [6, 21, 20, 7],
              [29 - k, 50, 47 - k, 50],
              [6, 79, 20, 93],
            ],
            { dry: 0 }
          ),
          strip(
            [
              [80, 7, 94, 21],
              [53 + k, 50, 71 + k, 50],
              [80, 93, 94, 79],
            ],
            { dry: 0 }
          ),
        ],
        d: [dab(50, 50, 13 + k * 0.4)],
      };
    },
  },
  paused: {
    T: 3,
    f: (u) => {
      const b = 0.4 * wave(u);
      return {
        s: [
          strip(
            [
              [16, 12, 41, 13],
              [16.4, 88, 41, 87],
            ],
            { dry: 0 }
          ),
          strip(
            [
              [59, 13, 84, 12],
              [59, 87, 83.6, 88],
            ],
            { dry: 0 }
          ),
        ],
        d: [dab(50, 50 + b, 13)],
      };
    },
  },
};
