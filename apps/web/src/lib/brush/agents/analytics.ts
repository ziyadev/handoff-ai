import { dab } from "../dabs.ts";
import { key, keyPoint, wave } from "../math.ts";
import { bar } from "../strokes.ts";
import { character } from "./character.ts";

// Chart: three columns and a dot that only goes up.
const col = (x: number, top: number, i: number) =>
  bar([x, 91], [x + 0.4, top], 17, 16, { dry: 0.3, seed: i });
const TOPS = [64, 47, 30];
export const analytics = character({
  idle: {
    T: 2.4,
    f: (u) => ({
      s: TOPS.map((t, i) => col(20 + i * 26, t, i)),
      d: [dab(73, 13 + 0.8 * wave(u), 11)],
    }),
  },
  working: {
    T: 1.8,
    f: (u) => {
      const g = (i: number) =>
        key(u, [
          [0, 0],
          [0.08 + i * 0.2, 0],
          [0.2 + i * 0.2, -6, 1.6],
          [0.32 + i * 0.2, 0],
          [1, 0],
        ]);
      const [x, y] = keyPoint(u, [
        [0, [73, 13]],
        [0.08, [21, 47], 1.3],
        [0.16, [21, 49]],
        [0.28, [47, 30], 1.5],
        [0.36, [47, 32]],
        [0.5, [73, 9], 1.5],
        [0.62, [73, 14]],
        [1, [73, 13]],
      ]);
      return {
        s: TOPS.map((t, i) => col(20 + i * 26, t + g(i), i)),
        d: [dab(x, y, 11)],
      };
    },
  },
});
