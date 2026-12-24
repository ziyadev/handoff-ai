import { dab, polygon } from "../dabs.ts";
import { key, radians, wave } from "../math.ts";
import { arc } from "../strokes.ts";
import type { Drawing, Point } from "../types.ts";
import { character } from "./character.ts";

// A dial, and a needle that wants to go to the far end.
const NEEDLE = polygon([
  [-10, -6.5],
  [-2, -9],
  [33, -1.4],
  [33, 1.4],
  [-2, 9],
  [-10, 6.5],
]);
const dial = (degrees: number): Drawing => {
  const c = Math.cos(radians(degrees));
  const s = Math.sin(radians(degrees));
  return {
    d: [
      dab(50, 57, 20, {
        pts: NEEDLE.map(([x, y]): Point => [x * c - y * s, x * s + y * c]),
        still: true,
      }),
    ],
    s: [
      arc([50, 56], [37, 37], [142, 398], [6.5, 8, 8.5, 8, 6.5], { dry: 0.35 }),
    ],
  };
};
export const performance = character({
  idle: { T: 2.4, f: (u) => dial(-46 + 1.5 * wave(u)) },
  working: {
    T: 1.4,
    f: (u) =>
      dial(
        key(u, [
          [0, -46],
          [0.12, -56],
          [0.34, 16, 1.6],
          [0.42, 4],
          [0.5, 12],
          [0.6, 5],
          [0.9, -50],
          [1, -46],
        ])
      ),
  },
});
