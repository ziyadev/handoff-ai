import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { bar, curve, strip, turn, warp } from "../strokes.ts";
import type { Agent } from "../types.ts";

const spine = () =>
  strip(
    [
      [54, 20.5, 54.5, 10],
      [32, 20, 10, 9.5],
      [32, 80, 9.6, 90],
      [54.5, 80, 54, 90.5],
    ],
    { dry: 0 }
  );
const tooth = () =>
  strip(
    [
      [30, 44.2, 30, 56],
      [54.3, 44, 54, 56],
    ],
    { dry: 0 }
  );
/** The case that fits a slot. */
const I = (x: number, y: number) => dab(x, y, 21, { k: "bar" });
const box = (g = 0) => [
  strip(
    [
      [37 - g, 24, 36 - g, 11],
      [23 - g, 24.5, 9 - g, 10],
      [23 - g, 76, 9.5 - g, 90],
      [36 - g, 76, 37 - g, 90],
    ],
    { dry: 0.2 }
  ),
  strip(
    [
      [63 + g, 11, 64 + g, 24],
      [91 + g, 10.5, 77 + g, 24],
      [90.5 + g, 90, 77 + g, 76],
      [64 + g, 90, 63 + g, 76],
    ],
    { dry: 0.2 }
  ),
];
export const tests: Agent = {
  idle: {
    T: 2.4,
    f: (u) => ({ s: [spine(), tooth()], d: [I(57.5 + 0.9 * wave(u), 32.2)] }),
  },
  thinking: {
    T: 2,
    f: (u) => {
      const x = key(u, [
        [0, 0],
        [0.12, 19],
        [0.36, 19],
        [0.48, 1, 1.7],
        [0.54, 0],
        [0.62, 19],
        [0.84, 19],
        [0.96, 1, 1.7],
        [1, 0],
      ]);
      const y = key(u, [
        [0, 32.2],
        [0.12, 32.2],
        [0.32, 68],
        [0.62, 68],
        [0.82, 32.2],
        [1, 32.2],
      ]);
      return { s: [spine(), tooth()], d: [I(57.5 + x, y)] };
    },
  },
  working: {
    T: 1.8,
    f: (u) => {
      const a = key(u, [
        [0, 0],
        [0.18, 17],
        [0.42, -15],
        [0.62, 9],
        [0.8, -4],
        [1, 0],
      ]);
      const sl =
        key(u, [
          [0, 0],
          [0.26, -26],
          [0.5, 24],
          [0.7, -14],
          [0.88, 6],
          [1, 0],
        ]) / 40;
      const f = turn([50, 14], a);
      const [lx, ly] = f(50, 64);
      const p = (k: number) => {
        const v = (u * 2 + k) % 1;
        const [bx, by] = f(50 + 5 * Math.sin(9 * k + v * 6), 47 - 40 * v);
        return dab(
          bx,
          by,
          4.4 * Math.sin(Math.PI * Math.min(1, v * 1.25 + 0.05)) + 0.2,
          { still: true }
        );
      };
      return {
        s: [
          warp(
            curve(
              [
                [29, 13, 5.5, 5.5],
                [29, 40, 5.5, 5.5],
                [29.5, 70, 5.5, 5.5],
                [37, 86, 5.5, 5.5],
                [50, 91, 5.5, 5.5],
                [63, 86, 5.5, 5.5],
                [70.5, 70, 5.5, 5.5],
                [71, 40, 5.5, 5.5],
                [71, 13, 5.5, 5.5],
              ],
              { dry: 0 }
            ),
            f
          ),
          warp(bar([17, 10], [83, 10], 11, 11, { dry: 0.2 }), f),
        ],
        d: [
          dab(lx, ly, 13, { k: "tube", sy: 1.32, a, sk: sl, still: true }),
          p(0),
          p(0.5),
        ],
      };
    },
  },
  question: {
    T: 1.4,
    f: (u) => {
      const o = key(u, [
        [0, 1],
        [0.42, 1],
        [0.5, 0.12],
        [0.62, 0.12],
        [0.7, 1],
        [1, 1],
      ]);
      return {
        s: [
          strip(
            [
              [17, 38, 36, 37],
              [17.5, 18, 36, 26],
              [28, 8.5, 41, 25],
              [66, 8, 59, 25],
              [82, 20, 63, 29],
              [82, 41, 63.5, 36],
            ],
            { dry: 0 }
          ),
          strip(
            [
              [82, 44, 63.5, 39.5],
              [59.5, 63, 40.5, 52],
              [59.5, 74, 40.5, 73],
            ],
            { dry: 0 }
          ),
        ],
        d: [
          dab(50, 91, 11.5, { k: "bar", sy: 1.9 * o, sx: 0.95, still: true }),
        ],
      };
    },
  },
  waiting: {
    T: 1.2,
    f: (u) => {
      const o = key(u, [
        [0, 1],
        [0.48, 1],
        [0.54, 0.05],
        [0.92, 0.05],
        [0.98, 1],
        [1, 1],
      ]);
      return {
        s: [
          strip(
            [
              [27, 13, 11, 27],
              [57, 49.5, 35, 50],
              [27, 87, 11, 73],
            ],
            { dry: 0 }
          ),
        ],
        d: [dab(77, 76, 16, { k: "bar", sy: 1.45 * o, still: true })],
      };
    },
  },
  done: {
    T: 2.4,
    f: (u) => {
      const b = 0.012 * wave(u);
      return { s: box(), d: [dab(51, 49, 25 * (1 + b), { k: "tick" })] };
    },
  },
  error: {
    T: 2,
    f: (u) => {
      const k = 0.8 * wave(u);
      return {
        s: [
          warp(box(2)[0], turn([20, 90], -4)),
          warp(box(2)[1], turn([80, 90], 5)),
        ],
        d: [dab(50, 50, 21, { k: "cross", a: k * 3 })],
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
              [19, 9, 41, 10],
              [19.4, 68, 41, 67.5],
            ],
            { dry: 0 }
          ),
          strip(
            [
              [59, 10, 81, 9],
              [59, 67.5, 80.6, 68],
            ],
            { dry: 0 }
          ),
        ],
        d: [dab(50, 84 + b * 0.5, 31, { k: "bar", sy: 0.68 })],
      };
    },
  },
};
