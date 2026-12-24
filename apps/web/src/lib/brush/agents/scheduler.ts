import { dab } from "../dabs.ts";
import { keyPoint, wave } from "../math.ts";
import { bar, strip } from "../strokes.ts";
import { character } from "./character.ts";

// Calendar: a header, a frame, and today.
const cal = (x: number, y: number, a = 0) => ({
  s: [
    bar([9, 20], [91, 19.5], 19, 18, { dry: 0.3 }),
    strip(
      [
        [10, 40, 22, 40],
        [10, 91, 22, 79],
        [90, 91, 78, 79],
        [90, 40, 78, 40],
      ],
      { dry: 0 }
    ),
  ],
  d: [dab(x, y, 11.5, { k: "bar", sy: 2.3, a })],
});
export const scheduler = character(
  {
    idle: { T: 2.4, f: (u) => cal(38, 59 + 0.8 * wave(u)) },
    working: {
      T: 1.6,
      f: (u) => {
        const [x, y] = keyPoint(u, [
          [0, [38, 59]],
          [0.1, [37, 61]],
          [0.26, [50, 44], 1.4],
          [0.4, [62, 60], 1.6],
          [0.5, [62, 58]],
          [0.6, [63, 61]],
          [0.76, [50, 44], 1.4],
          [0.9, [38, 60], 1.6],
          [1, [38, 59]],
        ]);
        return cal(x, y, (x - 38) * 3.75);
      },
    },
  },
  { k: "bar", sy: 1.6 }
);
