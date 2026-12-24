import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { curve, strip, turn, warp } from "../strokes.ts";
import type { Agent, Rib } from "../types.ts";

const ramp = (a = 0) =>
  warp(
    strip(
      [
        [90.5, 90, 90, 90.6],
        [48, 62.6, 48, 90],
        [10, 37, 10, 90],
      ],
      { dry: 0, heel: 1 }
    ),
    turn([50, 90], a)
  );
export const release: Agent = {
  idle: {
    T: 2.4,
    f: (u) => ({
      s: [ramp()],
      d: [dab(29.5 + 0.8 * wave(u), 31.6 + 0.55 * wave(u), 14.4)],
    }),
  },
  thinking: {
    T: 2.2,
    f: (u) => {
      const x = key(u, [
        [0, 0],
        [0.24, 26],
        [0.34, 23],
        [0.42, 25],
        [0.7, -3],
        [0.82, 1],
        [1, 0],
      ]);
      const a = key(u, [
        [0, 0],
        [0.3, 3],
        [0.5, 2],
        [0.75, -3],
        [1, 0],
      ]);
      const f = turn([50, 90], a);
      const [px, py] = f(29.5 + x, 31.6 + x * 0.665);
      return { s: [ramp(a)], d: [dab(px, py, 14.4)] };
    },
  },
  working: {
    T: 2,
    f: (u) => {
      const a = 7 * wave(u);
      const y = 2.4 * wave(u, 0.2);
      const f = turn([50, 84], a, [0, y]);
      const x = 77 - 5 * wave(u, 0.95);
      const [bx, by] = f(x, 52.8);
      const q = [0, 0.2, 0.4, 0.6, 0.8, 1].map(
        (t): Rib => [
          52 -
            39 * t -
            5 * Math.sin(Math.PI * t) +
            1.5 * wave(u, 0.1) * Math.sin(Math.PI * t),
          2 + 59 * t,
          53 + t,
          2 + 59.5 * t,
        ]
      );
      return {
        s: [
          warp(strip(q, { dry: 0, heel: 1 }), f),
          warp(
            strip(
              [
                [6, 68, 21, 89],
                [30, 68, 34, 92],
                [70, 68, 66, 92],
                [95, 67, 80, 89],
              ],
              { dry: 0 }
            ),
            f
          ),
        ],
        d: [dab(bx, by, 12.6)],
      };
    },
  },
  question: {
    T: 1.8,
    f: (u) => {
      const x = key(u, [
        [0, 0],
        [0.4, 0],
        [0.62, 22, 1.7],
        [0.7, 21],
        [0.92, 0],
        [1, 0],
      ]);
      return {
        s: [
          curve(
            [
              [21, 33, 1, 1],
              [33, 17, 7, 7],
              [52, 10.5, 12, 10],
              [70, 20, 14, 12],
              [69, 38, 13, 12],
              [55, 52, 10, 9],
              [43, 72, 3, 3],
            ],
            { dry: 0 }
          ),
        ],
        d: [dab(39 + x, 90.5, 11.5)],
      };
    },
  },
  waiting: {
    T: 1.8,
    f: (u) => {
      const x = key(u, [
        [0, 0],
        [0.2, -9],
        [0.38, 1.2, 1.7],
        [0.48, -3.5],
        [0.58, 0],
        [1, 0],
      ]);
      const g = key(u, [
        [0, 0],
        [0.36, 0],
        [0.42, 4],
        [0.52, -1],
        [0.62, 0],
        [1, 0],
      ]);
      return {
        s: [
          strip(
            [
              [6, 42, 6.5, 90],
              [38, 60, 38, 90],
              [71, 79, 71, 90.4],
            ],
            { dry: 0 }
          ),
          warp(
            strip(
              [
                [78, 14, 95, 15],
                [78.4, 90, 94.6, 90.5],
              ],
              { dry: 0.3 }
            ),
            turn([86, 90], g)
          ),
        ],
        d: [dab(60 + x, 57.5 + x * 0.57, 14)],
      };
    },
  },
  done: {
    T: 2.4,
    f: (u) => {
      const b = 0.8 * wave(u);
      return {
        s: [
          strip(
            [
              [2, 60, 13, 44],
              [18, 76, 28, 58],
              [35, 94, 38, 68],
              [62, 67, 61, 54],
              [90, 38, 89, 36],
            ],
            { dry: 0 }
          ),
        ],
        d: [dab(84, 17 - b, 14)],
      };
    },
  },
  error: {
    T: 2,
    f: (u) => {
      const b = 0.7 * wave(u);
      return {
        s: [
          strip(
            [
              [2, 25, 17, 8],
              [38, 53, 47, 42],
              [76, 85.5, 76.5, 85],
            ],
            { dry: 0 }
          ),
          strip(
            [
              [68, 7, 83, 24],
              [36, 42, 46, 53],
              [6, 85, 6.5, 85.5],
            ],
            { dry: 0 }
          ),
        ],
        d: [dab(87 + b * 1.4, 77, 11.5, { a: b * 10 })],
      };
    },
  },
  paused: {
    T: 3,
    f: (u) => {
      const b = 0.3 * wave(u);
      return {
        s: [
          strip(
            [
              [14, 18, 40, 35],
              [14.5, 90, 40, 89.5],
            ],
            { dry: 0, sk: 0 }
          ),
          strip(
            [
              [60, 48, 86, 65],
              [60, 89.5, 85.6, 90],
            ],
            { dry: 0, sk: 0 }
          ),
        ],
        d: [dab(55, 27 + b, 14)],
      };
    },
  },
};
