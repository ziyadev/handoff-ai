import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { strip } from "../strokes.ts";
import { character } from "./character.ts";

// Envelope: the flap opens and the news jumps out.
const env = (ay: number, dy: number, r = 11) => ({
  s: [
    strip(
      [
        [10, 30, 21, 41],
        [10, 88, 21, 77],
        [90, 88, 79, 77],
        [90, 30, 79, 41],
        [9.5, 30.2, 20.5, 41.2],
      ],
      { dry: 0 }
    ),
    strip(
      [
        [14, 41, 20, 33],
        [50, ay + 5.5, 50, ay - 5.5],
        [86, 41, 80, 33],
      ],
      { dry: 0 }
    ),
  ],
  d: [dab(50, dy, r)],
});
export const triage = character({
  idle: { T: 2.4, f: (u) => env(57, 60 + 0.6 * wave(u)) },
  working: {
    T: 1.6,
    f: (u) => {
      const a = key(u, [
        [0, 57],
        [0.1, 60],
        [0.3, 2, 1.7],
        [0.62, 4],
        [0.84, 59, 1.6],
        [0.92, 56],
        [1, 57],
      ]);
      const y = key(u, [
        [0, 60],
        [0.16, 60],
        [0.42, 36, 1.5],
        [0.52, 39],
        [0.62, 37],
        [0.84, 61, 1.6],
        [1, 60],
      ]);
      const r = key(u, [
        [0, 11],
        [0.2, 11],
        [0.42, 14.5],
        [0.62, 14],
        [0.84, 11],
        [1, 11],
      ]);
      return env(a, y, r);
    },
  },
});
