import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { bar, strip, turn, warp } from "../strokes.ts";
import type { Drawing } from "../types.ts";
import { character } from "./character.ts";

// A phone with something new on it.
const phone = (tilt: number, r: number): Drawing => {
  const shake = turn([46, 90], tilt);
  const [x, y] = shake(70, 20);
  return {
    cut: [warp(bar([36, 82], [57, 82], 6), shake)],
    d: [dab(x, y, r)],
    s: [
      warp(
        strip(
          [
            [21, 8, 71, 9],
            [20.5, 50, 71.5, 50],
            [21.5, 93, 71, 92],
          ],
          { dry: 0 }
        ),
        shake
      ),
    ],
  };
};
export const mobile = character({
  idle: { T: 2.4, f: (u) => phone(0, 17 + 0.4 * wave(u)) },
  working: {
    T: 1.4,
    f: (u) => {
      const ring = key(u, [
        [0, 0],
        [0.1, -5],
        [0.2, 5],
        [0.3, -4],
        [0.4, 3],
        [0.5, 0],
        [1, 0],
      ]);
      const r = key(u, [
        [0, 17],
        [0.12, 21, 1.7],
        [0.45, 18],
        [0.62, 14],
        [0.8, 17],
        [1, 17],
      ]);
      return phone(ring, r);
    },
  },
});
