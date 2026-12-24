import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { bar, curve, warp } from "../strokes.ts";
import { character } from "./character.ts";

// Pen: writes a line and puts the full stop.
const penS = (dx: number, len: number, lift = 0) => ({
  s: [
    warp(
      curve(
        [
          [90, 9, 9.5, 9.5],
          [62, 38, 10, 10],
          [40, 61, 9.5, 9.5],
          [27, 75, 1.4, 1.4],
        ],
        { dry: 0 }
      ),
      (x, y) => [x + dx, y - lift]
    ),
    bar([9, 90.5], [9 + Math.max(3, len), 90], 6.5, 6, { dry: 0.4 }),
  ],
  d: [dab(20 + dx, 86 - lift, 10)],
});
export const designer = character({
  idle: { T: 2.4, f: (u) => penS(0.6 * wave(u), 3, 0.6 * wave(u, 0.2)) },
  working: {
    T: 1.8,
    f: (u) => {
      const x = key(u, [
        [0, 0],
        [0.08, -2],
        [0.5, 46, 1.5],
        [0.62, 46],
        [0.9, 0],
        [1, 0],
      ]);
      const l = key(u, [
        [0, 3],
        [0.08, 3],
        [0.5, 50, 1.5],
        [0.66, 50],
        [0.86, 3],
        [1, 3],
      ]);
      const up = key(u, [
        [0, 0],
        [0.5, 0],
        [0.62, 7],
        [0.86, 7],
        [0.96, 0],
        [1, 0],
      ]);
      return penS(x, l, up);
    },
  },
});
