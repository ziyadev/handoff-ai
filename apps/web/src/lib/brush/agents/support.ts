import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { arc, bar, curve, warp } from "../strokes.ts";
import { character } from "./character.ts";

// Headset: a band, two cups, and a dot to talk into.
const head = (b: number, mx: number, r: number) => ({
  s: [
    warp(
      arc([50, 50], [36, 36], [182, 358], [4.5, 6.5, 7.5, 6.5, 4.5], {
        dry: 0,
      }),
      (x, y) => [x, y + b]
    ),
    bar([14, 44 + b], [14.4, 76 + b], 17, 16, { dry: 0.25 }),
    bar([86, 44 + b], [85.6, 76 + b], 17, 16, { dry: 0.25 }),
    curve(
      [
        [84, 77 + b, 3, 3],
        [78, 90 + b, 3.2, 3.2],
        [62, 93 + b, 3, 3],
      ],
      { dry: 0 }
    ),
  ],
  d: [dab(50 + mx, 92 + b, r)],
});
export const support = character({
  idle: { T: 2.4, f: (u) => head(0.7 * wave(u), 0, 10.5) },
  working: {
    T: 1.3,
    f: (u) => {
      const k = key(u, [
        [0, 0],
        [0.12, 1],
        [0.24, 0.2],
        [0.36, 1],
        [0.48, 0.1],
        [0.62, 0.8],
        [0.8, 0],
        [1, 0],
      ]);
      return head(-2 * k, 0, 10.5 + 3.2 * k);
    },
  },
});
