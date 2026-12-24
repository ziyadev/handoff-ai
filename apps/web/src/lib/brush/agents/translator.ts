import { dab, polygon } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { strip, turn, warp } from "../strokes.ts";
import type { Drawing } from "../types.ts";
import { character } from "./character.ts";

// Two bubbles: one says it, the other says it again in orange.
const REPLY = polygon([
  [-28, -18],
  [28, -19],
  [27.5, 17],
  [21, 17.5],
  [19, 33],
  [4, 18],
  [-27.5, 18.5],
]);
const talk = (said: number, reply: number): Drawing => ({
  d: [
    dab(64, 59, 28 * reply, {
      pts: REPLY.map(([x, y]) => [x * reply, y * reply]),
      still: true,
    }),
  ],
  s: [
    warp(
      strip(
        [
          [7, 11, 8, 51],
          [17, 10.5, 17.5, 51.5],
          [18, 10.5, 18, 68],
          [36, 10, 36, 51],
          [73, 10.5, 71.5, 51],
        ],
        { dry: 0.2 }
      ),
      turn([18, 60], 0, [0, 0], said)
    ),
  ],
});
export const translator = character({
  idle: { T: 2.4, f: (u) => talk(1, 1 + 0.012 * wave(u)) },
  working: {
    T: 1.6,
    f: (u) => {
      const swell = (at: number) =>
        key(u, [
          [0, 0],
          [at, 0],
          [at + 0.12, 1, 1.7],
          [at + 0.22, 0.4],
          [at + 0.3, 0.9],
          [at + 0.42, 0],
          [1, 0],
        ]);
      const [said, reply] = [swell(0.02), swell(0.5)];
      return talk(
        0.94 + 0.13 * said - 0.06 * reply,
        0.9 + 0.2 * reply - 0.08 * said
      );
    },
  },
});
