import { dab } from "../dabs.ts";
import { clamp, key, wave } from "../math.ts";
import { arc, bar, strip, turn, warp } from "../strokes.ts";
import type { Agent, DabOptions } from "../types.ts";

const press = (y: number, b = 0) =>
  strip(
    [
      [22, y - 12, 21.6, y + 12],
      [50, y - 12 + b, 50, y + 12 + b],
      [78.4, y - 12.4, 78, y + 12],
    ],
    { dry: 0.3 }
  );
const plate = () =>
  strip(
    [
      [10, 78, 10.4, 90.5],
      [90, 77.6, 89.6, 90],
    ],
    { dry: 0.3 }
  );
/** The dome, by the middle of its foot. */
const G = (x: number, y: number, r: number, o: DabOptions = {}) =>
  dab(x, y - 0.5 * r * (o.sy ?? 1), r, { k: "dome", ...o });
export const qa: Agent = {
  idle: {
    T: 2.4,
    f: (u) => ({
      s: [press(22 + 0.9 * wave(u)), plate()],
      d: [G(50, 74, 28, { sy: 1 - 0.012 * wave(u, 0.1) })],
    }),
  },
  thinking: {
    T: 1.8,
    f: (u) => {
      const a = key(u, [
        [0, -48],
        [0.16, 6, 1.7],
        [0.24, -10],
        [0.32, -3],
        [0.48, 40, 1.7],
        [0.56, 31],
        [0.64, 36],
        [0.86, -52],
        [0.93, -46],
        [1, -48],
      ]);
      const r = ((a - 90) * Math.PI) / 180;
      return {
        s: [
          arc([50, 71], [41, 41], [184, 356], [6.5, 7.5, 8, 7.5, 6.5], {
            dry: 0.35,
          }),
          strip(
            [
              [24, 78, 24, 91],
              [76, 77.6, 76, 90],
            ],
            { dry: 0 }
          ),
        ],
        d: [
          dab(50 + 13 * Math.cos(r), 68 + 13 * Math.sin(r), 17, {
            k: "bar",
            a: a - 90,
            sy: 0.8,
            still: true,
          }),
        ],
      };
    },
  },
  working: {
    T: 1.5,
    f: (u) => {
      const y = key(u, [
        [0, 22],
        [0.14, 16],
        [0.27, 49, 1.6],
        [0.34, 51],
        [0.42, 48],
        [0.54, 13, 1.7],
        [0.64, 24],
        [0.74, 20.5],
        [0.84, 22],
        [1, 22],
      ]);
      const top = Math.min(28, 74 - (y + 14.6));
      const s = clamp(top / 28, 0.2, 1);
      const pop = key(u, [
        [0, 0],
        [0.42, 0],
        [0.54, 0.16],
        [0.64, -0.08],
        [0.74, 0.03],
        [0.85, 0],
        [1, 0],
      ]);
      const q = s < 1 ? s : 1 + pop;
      return {
        s: [
          press(y, s < 1 ? -3 * (1 - s) : 0),
          warp(plate(), (x, z) => [
            x,
            z + (s < 0.9 ? 2.2 * (1 - s) * (1 - ((x - 50) / 40) ** 2) : 0),
          ]),
        ],
        d: [G(50, 74, 28, { sy: q, sx: 1 + (1 - q) * 0.42, still: true })],
      };
    },
  },
  question: {
    T: 1.7,
    f: (u) => {
      const k = key(u, [
        [0, 0],
        [0.45, 0],
        [0.56, -4],
        [0.66, 6, 1.6],
        [0.8, -1],
        [0.9, 0],
        [1, 0],
      ]);
      const q = 1 - Math.max(0, k - 1) * 0.09;
      return {
        s: [
          warp(
            arc([50, 31], [20, 20], [182, 372], [9.5, 10.5, 11, 10.5, 10], {
              dry: 0,
              sk: 0,
            }),
            (x, y) => [x, y + k]
          ),
          warp(
            strip(
              [
                [79.5, 39, 60, 35],
                [77, 58, 59, 46],
                [59.5, 60, 40.5, 47],
                [59, 72, 40.6, 71],
              ],
              { dry: 0 }
            ),
            (x, y) => [x, y + k]
          ),
        ],
        d: [G(49.5, 94, 13.5, { sy: q, sx: 1 + (1 - q) * 0.5 })],
      };
    },
  },
  waiting: {
    T: 3,
    f: (u) => {
      const g = key(u, [
        [0, 0],
        [0.86, 1, 1.15],
        [0.9, 1],
        [1, 0],
      ]);
      const h = 1 - g;
      const w = 0.32 + 0.68 * h;
      return {
        s: [
          strip(
            [
              [14, 7, 14.4, 20],
              [86, 6.6, 85.6, 20],
            ],
            { dry: 0.2 }
          ),
          strip(
            [
              [14, 80, 14.4, 93],
              [86, 79.6, 85.6, 93],
            ],
            { dry: 0.2 }
          ),
        ],
        d: [
          dab(50, 50 - 14 * w - 1, 25 * w, {
            k: "sand",
            sy: 0.98,
            still: true,
          }),
          G(50, 76.5, 7 + 21 * (1 - h) ** 0.6, { sy: 0.82, still: true }),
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
          bar([11, 38], [41, 69 + b], 18, 18, { dry: 0 }),
          bar([33, 75 + b], [92, 7], 18, 16, { dry: 0.5 }),
        ],
        d: [G(50, 91, 32)],
        top: "s",
      };
    },
  },
  error: {
    T: 1.6,
    f: (u) => {
      const k = key(u, [
        [0, 0],
        [0.35, 0],
        [0.42, 2.6],
        [0.49, -2.4],
        [0.56, 1.8],
        [0.64, 0],
        [1, 0],
      ]);
      return {
        s: [
          warp(
            strip(
              [
                [35, 6, 65, 5],
                [40, 58, 59.5, 58],
              ],
              { dry: 0 }
            ),
            turn([50, 90], k)
          ),
          strip(
            [
              [18, 84, 18.3, 95],
              [82, 83.6, 82, 95],
            ],
            { dry: 0.2 }
          ),
        ],
        d: [G(50, 80, 13.5)],
      };
    },
  },
  paused: {
    T: 3,
    f: (u) => {
      const b = 0.015 * wave(u);
      return {
        s: [
          strip(
            [
              [12, 14, 34, 15],
              [12.4, 88, 34, 87],
            ],
            { dry: 0 }
          ),
          strip(
            [
              [66, 15, 88, 14],
              [66, 87, 87.6, 88],
            ],
            { dry: 0 }
          ),
        ],
        d: [G(50, 87.5, 12, { sy: 1 + b })],
      };
    },
  },
};
