import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { bar, strip, turn, warp } from "../strokes.ts";
import type { Drawing } from "../types.ts";
import { character } from "./character.ts";

// A house: the roof goes on last.
const house = (lifted: number, tilt = 0, door = 1): Drawing => ({
  d: [dab(50, 90.5 - 15 * door, 9.5, { k: "bar", still: true, sy: 4 * door })],
  s: [
    warp(
      strip(
        [
          [5, 47, 5.5, 49],
          [50, 8, 50, 49],
          [95, 47.5, 94.5, 49],
        ],
        { dry: 0 }
      ),
      turn([50, 48], tilt, [0, -lifted])
    ),
    bar([17, 74], [83, 73.5], 36, 35.5, { dry: 0.15 }),
  ],
});
export const architect = character(
  {
    idle: { T: 2.4, f: (u) => house(0.5 + 0.5 * wave(u)) },
    working: {
      T: 1.5,
      f: (u) => {
        const lifted = key(u, [
          [0, 0.5],
          [0.08, 0],
          [0.32, 13, 1.6],
          [0.44, 12],
          [0.6, -1, 1.8],
          [0.7, 2],
          [0.8, 0.5],
          [1, 0.5],
        ]);
        const tilt = key(u, [
          [0, 0],
          [0.1, 0],
          [0.34, -8],
          [0.58, 1],
          [0.7, 0],
          [1, 0],
        ]);
        return house(lifted, tilt, 1 - 0.02 * Math.max(0, lifted));
      },
    },
  },
  { k: "bar", sy: 1.8 }
);
