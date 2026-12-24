import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { curve } from "../strokes.ts";
import { character } from "./character.ts";

// Coins: a stack, and the one on top gets tossed.
const lens = (y: number, k = 0) =>
  curve(
    [
      [15 + k, y, 2, 2],
      [30 + k, y, 7, 7],
      [50 + k, y, 7.6, 7.6],
      [70 + k, y, 7, 7],
      [85 + k, y, 2, 2],
    ],
    { dry: 0 }
  );
export const billing = character({
  idle: {
    T: 2.4,
    f: (u) => ({
      s: [lens(88), lens(72, 1.5), lens(56, -1)],
      d: [dab(50, 31 + 0.7 * wave(u), 15.5)],
    }),
  },
  working: {
    T: 1.4,
    f: (u) => {
      const y = key(u, [
        [0, 31],
        [0.1, 33],
        [0.42, 14, 1.5],
        [0.72, 32.5, 1.8],
        [0.8, 30],
        [1, 31],
      ]);
      const f = key(
        u,
        [
          [0, 0],
          [0.1, 0],
          [0.72, 2],
          [1, 2],
        ],
        1
      );
      const q = key(u, [
        [0, 0],
        [0.7, 0],
        [0.74, 1],
        [0.86, 0],
        [1, 0],
      ]);
      return {
        s: [lens(88 + 0.6 * q), lens(72 + 1.2 * q, 1.5), lens(56 + 2 * q, -1)],
        d: [
          dab(50, y, 15.5, {
            sx: Math.max(0.16, Math.abs(Math.cos(Math.PI * f))),
            sy: 1 - 0.14 * q,
          }),
        ],
      };
    },
  },
});
