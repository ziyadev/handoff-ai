import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { bar, turn, warp } from "../strokes.ts";
import type { Drawing } from "../types.ts";
import { character } from "./character.ts";

// A telescope and what it found.
const scope = (tilt: number, out: number, r: number): Drawing => {
  const aim = turn([45, 52], tilt);
  const [x, y] = turn([45, 52], tilt * 0.8)(88, 17);
  return {
    d: [dab(x, y, r)],
    s: [
      warp(bar([29, 61], [69, 33], 23, 30, { dry: 0 }), aim),
      warp(
        bar([8 - out, 75.7 + out * 0.7], [24, 64.5], 16, 16, { dry: 0 }),
        aim
      ),
      bar([43, 62], [27, 93], 9, 8, { dry: 0 }),
      bar([50, 60], [67, 92.5], 9, 8, { dry: 0 }),
    ],
  };
};
export const research = character({
  idle: { T: 2.4, f: (u) => scope(0.8 * wave(u), 0, 11.5) },
  working: {
    T: 2,
    f: (u) => {
      const tilt = key(u, [
        [0, 0],
        [0.3, 17],
        [0.42, 15],
        [0.75, -5],
        [0.88, 0],
        [1, 0],
      ]);
      const out = key(u, [
        [0, 0],
        [0.34, 0],
        [0.44, 5],
        [0.56, 0],
        [1, 0],
      ]);
      return scope(tilt, out, 11.5 + out * 0.5);
    },
  },
});
