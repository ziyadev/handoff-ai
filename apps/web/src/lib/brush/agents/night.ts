import { dab, polygon } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { arc, turn, warp } from "../strokes.ts";
import type { Drawing, Point } from "../types.ts";
import { character } from "./character.ts";

// A moon, and one star up late.
const STAR = polygon(
  Array.from({ length: 8 }, (_, i): Point => {
    const angle = (Math.PI * i) / 4 - Math.PI / 2;
    const out = i % 2 ? 0.42 : 1;
    return [out * Math.cos(angle), out * Math.sin(angle)];
  })
);
const sky = (tilt: number, size: number, turned = 0): Drawing => {
  const spin = turn([0, 0], turned, [0, 0], size);
  return {
    d: [
      dab(71, 33, size, { pts: STAR.map(([x, y]) => spin(x, y)), still: true }),
    ],
    s: [
      warp(
        arc(
          [51, 51],
          [31, 32],
          [36, 276],
          [0.8, 8, 13.5, 16, 16, 13, 7.5, 0.8],
          { dry: 0 }
        ),
        turn([50, 50], tilt)
      ),
    ],
  };
};
export const night = character({
  idle: { T: 2.4, f: (u) => sky(0, 19 + 0.5 * wave(u)) },
  working: {
    T: 1.8,
    f: (u) => {
      const turned = key(u, [
        [0, 0],
        [0.1, -8],
        [0.42, 96, 1.7],
        [0.52, 90],
        [1, 90],
      ]);
      const size = key(u, [
        [0, 19],
        [0.1, 16],
        [0.34, 24, 1.7],
        [0.56, 19],
        [1, 19],
      ]);
      return sky(5 * wave(u), size, turned);
    },
  },
});
