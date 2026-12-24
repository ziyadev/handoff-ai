import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { strip } from "../strokes.ts";
import { character } from "./character.ts";

// Book: two pages and a place kept.
const pages = (w: number, y: number) => ({
  s: [
    strip(
      [
        [6, 28 + w, 6, 78 + w],
        [47, 40, 47, 90],
      ],
      { dry: 0 }
    ),
    strip(
      [
        [53, 40, 53, 90],
        [94, 28 + w, 94, 78 + w],
      ],
      { dry: 0.3 }
    ),
  ],
  d: [dab(50, y, 11.5)],
});
export const docs = character({
  idle: { T: 2.4, f: (u) => pages(0.9 * wave(u), 21 + 0.7 * wave(u, 0.2)) },
  working: {
    T: 1.4,
    f: (u) => {
      const w = key(u, [
        [0, 0],
        [0.12, 5],
        [0.3, -13, 1.6],
        [0.44, 3],
        [0.58, -8, 1.6],
        [0.76, 1],
        [1, 0],
      ]);
      const y = key(u, [
        [0, 21],
        [0.14, 23],
        [0.34, 9, 1.5],
        [0.5, 21],
        [0.62, 14],
        [0.8, 21],
        [1, 21],
      ]);
      return pages(w, y);
    },
  },
});
