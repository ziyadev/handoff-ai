import { dab } from "../dabs.ts";
import { key, wave } from "../math.ts";
import { strip } from "../strokes.ts";
import type { Drawing, Rib } from "../types.ts";
import { character } from "./character.ts";

// Database: a drum in two layers under an orange lid.
const ACROSS = [16, 19, 26, 37, 50, 63, 74, 81, 84];
const layer = (top: number, bottom: number) =>
  strip(
    ACROSS.map((x): Rib => {
      const sag = 11.5 * Math.sqrt(Math.max(0, 1 - ((x - 50) / 34) ** 2));
      return [x, top + sag, x, bottom + sag];
    }),
    { dry: 0.12 }
  );
const drum = (lid: number, upper: number, lower: number): Drawing => ({
  d: [dab(50, 20 + lid, 34, { still: true, sy: 0.36 })],
  s: [layer(26.5 + upper, 48 + upper), layer(55 + lower, 78 + lower)],
});
export const data = character(
  {
    idle: { T: 2.4, f: (u) => drum(0.7 * wave(u), 0, 0) },
    working: {
      T: 1.5,
      f: (u) => {
        const rise = (late: number, high: number) =>
          key(u, [
            [0, 0],
            [0.06 + late, 1.5],
            [0.3 + late, high, 1.6],
            [0.52 - late, 0, 1.8],
            [0.6 - late, 1.5],
            [0.72, 0],
            [1, 0],
          ]);
        return drum(rise(0, -14), rise(0.04, -8), 0);
      },
    },
  },
  { sy: 0.6 }
);
