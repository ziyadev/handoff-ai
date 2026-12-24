import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { bar } from "../strokes.ts";
import type { Drawing } from "../types.ts";
import { character } from "./character.ts";

// Two servers in a rack, a light on each.
const rack = (
  [upper, lower]: [number, number],
  [first, second]: [number, number]
): Drawing => ({
  d: [dab(71 + upper, 28.5, 8.5 * first), dab(71 + lower, 71.5, 8.5 * second)],
  s: [
    bar([9 + upper, 28.5], [91 + upper, 28], 34, 33.5, { dry: 0.2 }),
    bar([9 + lower, 72], [91 + lower, 71.5], 34, 34, { dry: 0.2 }),
  ],
});
export const infra = character({
  idle: {
    T: 2.4,
    f: (u) => rack([0, 0], [1 + 0.03 * wave(u), 1 - 0.03 * wave(u)]),
  },
  working: {
    T: 1.6,
    f: (u) => {
      const slide = (at: number) =>
        key(u, [
          [0, 0],
          [at, 0],
          [at + 0.12, 7, 1.7],
          [at + 0.26, 0, 1.7],
          [at + 0.32, 1.5],
          [at + 0.4, 0],
          [1, 0],
        ]);
      const [a, b] = [slide(0.04), slide(0.54)];
      return rack([-a, b], [1 + a * 0.06 - b * 0.07, 1 + b * 0.06 - a * 0.07]);
    },
  },
});
