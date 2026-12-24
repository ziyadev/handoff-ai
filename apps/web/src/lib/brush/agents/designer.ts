import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { bar, curve, turn, warp } from "../strokes.ts";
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
      turn([27, 75], -0.6 * dx, [dx, -lift])
    ),
    bar([9, 90.5], [9.1 + len, 90], 6.5, 6, { dry: 0.4 }),
  ],
  d: [dab(20 + dx, 86 - lift, 10)],
});
export const designer = character({
  idle: { T: 2.4, f: (u) => penS(0.6 * wave(u), 0, 0.6 * wave(u, 0.2)) },
  working: {
    T: 1.8,
    f: (u) => {
      const x = key(u, [
        [0, 0],
        [0.08, -2],
        [0.5, 21, 1.5],
        [0.62, 21],
        [0.9, 0],
        [1, 0],
      ]);
      const l = key(u, [
        [0, 0],
        [0.08, 0],
        [0.5, 25, 1.5],
        [0.66, 25],
        [0.86, 0],
        [1, 0],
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
