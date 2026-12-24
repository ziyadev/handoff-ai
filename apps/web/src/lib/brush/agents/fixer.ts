import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { arc, bar, strip, turn, warp } from "../strokes.ts";
import type { Agent, DabOptions } from "../types.ts";

/** The block with a gap. */
const U = () =>
  strip(
    [
      [10, 38, 27, 37],
      [10, 88.5, 38.5, 70],
      [90, 90, 61.5, 70],
      [90, 37, 73, 38],
    ],
    { dry: 0 }
  );
/** The keystone that fits it. */
const K = (x: number, y: number, o: DabOptions & { r?: number } = {}) => ({
  ...dab(x, y, 20, { k: "key" }),
  ...o,
});
const wrench = (deg: number) => {
  const f = turn([38, 36], deg);
  return [
    warp(
      arc([38, 36], [22.5, 22.5], [-78, 168], [7, 11, 13, 14, 13, 11, 7], {
        dry: 0,
        sk: 0,
      }),
      f
    ),
    warp(bar([52, 50], [83, 81], 16, 20, { dry: 0.3 }), f),
  ];
};
export const fixer: Agent = {
  idle: { T: 2.4, f: (u) => ({ s: [U()], d: [K(50, 23.5 + 1.3 * wave(u))] }) },
  thinking: {
    T: 2,
    f: (u) => {
      const a = key(u, [
        [0, 0],
        [0.12, -14],
        [0.28, 100],
        [0.34, 90],
        [0.46, 76],
        [0.62, 190],
        [0.68, 180],
        [0.8, 166],
        [0.95, 368],
        [1, 360],
      ]);
      const y = 21 - 4.5 * Math.abs(Math.sin(3 * Math.PI * u));
      return {
        s: [warp(U(), turn([50, 90], 1.6 * wave(u, 0.1)))],
        d: [K(50, y, { a })],
      };
    },
  },
  working: {
    T: 1.2,
    f: (u) => {
      const a = key(u, [
        [0, 0],
        [0.1, -7],
        [0.42, 60, 1.8],
        [0.52, 60],
        [0.92, 0],
        [1, 0],
      ]);
      const n = key(u, [
        [0, 0],
        [0.1, 0],
        [0.42, 60, 1.8],
        [1, 60],
      ]);
      return {
        s: wrench(a),
        d: [dab(38, 36, 12.5, { k: "hex", a: n, still: true })],
      };
    },
  },
  question: {
    T: 1.7,
    f: (u) => {
      const a = key(u, [
        [0, 0],
        [0.4, 0],
        [0.5, -16],
        [0.62, 14],
        [0.74, -8],
        [0.86, 0],
        [1, 0],
      ]);
      return {
        s: [
          strip(
            [
              [21, 42, 41, 39],
              [20, 8, 41, 27],
              [80, 9, 59, 27],
              [79, 61, 59, 43],
              [60, 61, 39.5, 43],
              [60, 75, 40, 74],
            ],
            { dry: 0 }
          ),
        ],
        d: [K(50, 91, { r: 12.5, a })],
      };
    },
  },
  waiting: {
    T: 2,
    f: (u) => {
      const a = 26 * wave(u);
      const r = (a * Math.PI) / 180;
      return {
        s: [
          strip(
            [
              [10, 91, 27, 91],
              [10, 10, 27, 27],
              [90, 11, 73, 27],
              [90, 90, 73, 91],
            ],
            { dry: 0.3 }
          ),
        ],
        d: [
          K(50 - 33 * Math.sin(r), 27 + 33 * Math.cos(r), {
            r: 17,
            a: a + 180,
            still: true,
          }),
        ],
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
              [4, 52, 24, 40],
              [34, 93 + b, 36, 62],
              [96, 14, 74, 8],
            ],
            { dry: 0.35 }
          ),
        ],
        d: [K(36.5, 28 + b, { r: 18, a: -4 })],
      };
    },
  },
  error: {
    T: 2,
    f: (u) => {
      const b = 1.2 * wave(u);
      return {
        s: [
          warp(
            strip(
              [
                [10, 38, 27, 37],
                [10, 90, 38.5, 70],
                [44, 90, 52, 71],
              ],
              { dry: 0 }
            ),
            turn([10, 90], -9 + b * 0.3, [-3, -1])
          ),
          warp(
            strip(
              [
                [73, 38, 90, 37],
                [61.5, 70, 90, 90],
                [63, 71, 55, 90],
              ],
              { dry: 0 }
            ),
            turn([90, 90], 10 - b * 0.3, [3, -1])
          ),
        ],
        d: [K(49, 33 + b * 0.3, { a: 38, r: 21 })],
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
              [12, 12, 39, 13],
              [12.6, 88, 39, 87],
            ],
            { dry: 0 }
          ),
          strip(
            [
              [61, 13, 88, 12],
              [61, 87, 87.6, 88],
            ],
            { dry: 0 }
          ),
        ],
        d: [K(50, 50 + b, { r: 19 })],
      };
    },
  },
};
