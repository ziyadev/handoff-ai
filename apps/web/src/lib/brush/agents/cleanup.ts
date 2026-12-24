import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { arc, curve, turn, warp } from "../strokes.ts";
import { character } from "./character.ts";

// Scissors: two blades on one dot.
const blade = (m: number, a: number) => {
  const f = turn([50, 56], m * a);
  const across = (x: number) => 50 + m * (x - 50);
  return [
    warp(
      curve(
        [
          [across(31), 73, 5, 5],
          [50, 56, 6.5, 6.5],
          [across(66), 30, 5, 5],
          [across(77), 8, 0.8, 0.8],
        ],
        { dry: 0 }
      ),
      f
    ),
    warp(
      arc(
        [across(22), 83],
        [11, 11],
        [m > 0 ? -40 : 220, m > 0 ? 300 : -120],
        [4.6, 5, 5, 4.6],
        { dry: 0 }
      ),
      f
    ),
  ];
};
export const cleanup = character({
  idle: {
    T: 2.4,
    f: (u) => ({
      s: [...blade(1, 1.5 * wave(u)), ...blade(-1, 1.5 * wave(u))],
      d: [dab(50, 56, 10)],
    }),
  },
  working: {
    T: 1.2,
    f: (u) => {
      const a = key(u, [
        [0, 0],
        [0.14, 9],
        [0.26, -17, 1.8],
        [0.4, 6],
        [0.52, -17, 1.8],
        [0.7, 2],
        [1, 0],
      ]);
      const k = key(u, [
        [0, 0],
        [0.24, 0],
        [0.28, 1],
        [0.38, 0],
        [0.5, 0],
        [0.54, 1],
        [0.66, 0],
        [1, 0],
      ]);
      return {
        s: [...blade(1, a), ...blade(-1, a)],
        d: [dab(50, 56, 10 + 2.5 * k)],
      };
    },
  },
});
