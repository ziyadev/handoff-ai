import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import type { CurvePoint } from "../strokes.ts";
import { arc, curve, fan, strip, turn, warp } from "../strokes.ts";
import type { Agent, Point } from "../types.ts";

/** A magnifying glass; the handle trails behind the lens. */
const lensS = ([dx, dy]: Point, [hx, hy]: Point) =>
  curve(
    [
      ...Array.from({ length: 12 }, (_, i): CurvePoint => {
        const a = ((60 - i * 31.4) * Math.PI) / 180;
        const w = [4.5, 6, 7.5, 8, 8, 7.5, 7, 6.5, 6.5, 6.5, 6, 5.5][i];
        return [43 + dx + 29.5 * Math.cos(a), 41 + dy + 29 * Math.sin(a), w, w];
      }),
      [62 + (dx + hx) / 2, 76 + (dy + hy) / 2, 7, 7],
      [72 + hx, 87 + hy, 8.5, 8.5],
      [82 + hx, 97 + hy, 8.5, 8.5],
    ],
    { dry: 0.35 }
  );
/** An eyelid. */
const lid = (dy: number, f: number, dx = 0) => {
  const y = (v: number) => v + dy + (47 - v) * f;
  return curve(
    [
      [5 + dx, y(56), 0.8, 0.8],
      [18 + dx, y(41), 4.5, 4],
      [34 + dx, y(30), 8.5, 8],
      [51 + dx, y(26.5), 10.5, 9],
      [68 + dx, y(30.5), 8.5, 8],
      [84 + dx, y(42), 4.5, 4],
      [96 + dx, y(56), 0.8, 0.8],
    ],
    { dry: 0 }
  );
};
export const investigator: Agent = {
  idle: {
    T: 2.4,
    f: (u) => {
      const a = 1.6 * (1 + wave(u));
      return {
        s: [
          fan([53, 8], 61, [154 + a, 85 - a * 0.6], { dry: 0.6, heel: 0.15 }),
        ],
        d: [dab(79, 78 + a * 0.2, 15.5)],
      };
    },
  },
  thinking: {
    T: 1.17,
    f: (u) => {
      const a = 176 - 360 * u - 24 * wave(u);
      const L = 285 + 55 * wave(u, 0.35);
      return {
        s: [
          arc([50, 50], [35, 33], [a, a - L], [1.2, 4, 7, 10, 12, 12.5, 10], {
            tail: 0.8,
          }),
        ],
        d: [
          dab(
            50 - 1.8 * Math.cos(2 * Math.PI * u),
            50.5 - 1.8 * Math.sin(2 * Math.PI * u),
            12.5
          ),
        ],
      };
    },
  },
  working: {
    T: 1.33,
    f: (u) => {
      const t = 2 * Math.PI * u;
      const dx = 9 * Math.sin(t + 0.25 * Math.sin(2 * t));
      const dy = 3.2 * Math.sin(2 * t);
      return {
        s: [lensS([dx, dy], [9 * Math.sin(t - 0.7), 3 * Math.sin(2 * t - 1)])],
        d: [
          dab(43 + dx * 0.2, 42 + dy * 0.2, 16 - Math.abs(dx) * 0.6, {
            sx: 1 + Math.abs(dx) * 0.012,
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
        [0.4, 0],
        [0.55, 6],
        [0.72, -4],
        [0.86, 0],
        [1, 0],
      ]);
      const x = key(u, [
        [0, 0],
        [0.45, 0],
        [0.6, 5],
        [0.77, -4],
        [0.9, 0],
        [1, 0],
      ]);
      return {
        s: [
          warp(
            curve(
              [
                [22, 35, 1.5, 1.5],
                [28, 19, 9, 8],
                [46, 10.5, 14, 11],
                [64, 18, 16, 12],
                [66, 34, 15, 12],
                [55, 50, 10.5, 10],
                [48, 71, 3.5, 4],
              ],
              { dry: 0.25 }
            ),
            turn([49, 72], k)
          ),
        ],
        d: [dab(49 + x, 90, 12)],
      };
    },
  },
  waiting: {
    T: 2.2,
    f: (u) => {
      const x = key(u, [
        [0, 0],
        [0.1, -15],
        [0.34, -15.5],
        [0.42, 16, 1.7],
        [0.66, 16.5],
        [0.8, 0],
        [1, 0],
      ]);
      const b = key(u, [
        [0, 0],
        [0.68, 0],
        [0.75, 1],
        [0.79, 1],
        [0.86, 0],
        [1, 0],
      ]);
      return {
        s: [lid(b * 13, b * 0.62, x * 0.12)],
        d: [dab(50 + x, 61 + b * 3, 17.5)],
        top: b > 0.12 ? "s" : "d",
      };
    },
  },
  done: {
    T: 2.4,
    f: (u) => {
      const b = 0.4 * wave(u);
      return {
        s: [
          curve(
            [
              [5, 46, 3.5, 3.5],
              [16, 59, 9, 8.5],
              [27, 76, 11, 11.5],
              [36, 86 + b, 9, 11],
              [46, 74, 11, 10],
              [60, 51, 12, 11.5],
              [77, 26, 8.5, 8.5],
              [98, 2, 1.6, 1.6],
            ],
            { dry: 0.6 }
          ),
        ],
        d: [dab(37.5, 39 + b, 14.5)],
      };
    },
  },
  error: {
    T: 2,
    f: (u) => {
      const b = 0.5 * wave(u);
      return {
        s: [
          curve(
            [
              [9, 11, 5, 5],
              [49, 47, 11, 11],
              [90, 87, 5, 5],
            ],
            { dry: 0.35 }
          ),
          curve(
            [
              [93, 5, 3.5, 3.5],
              [52, 48, 10, 10],
              [7, 95, 2.5, 2.5],
            ],
            { dry: 0.8 }
          ),
        ],
        d: [dab(50, 48, 33 + b)],
        top: "s",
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
              [17, 13, 44, 15],
              [17.6, 50, 43.4 + b, 50],
              [18, 87, 44, 85.5],
            ],
            { dry: 0.25 }
          ),
        ],
        d: [dab(68.5, 50, 36.5, { a: 90, sy: 0.9 })].map((d) => ({
          ...d,
          k: "bar",
        })),
      };
    },
  },
};
