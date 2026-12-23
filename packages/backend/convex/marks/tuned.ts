import { outlineOf } from "./contour";
import { bead, figure, loop, posed, sliceOf } from "./figures";
import { CAST, LIBRARY } from "./library";
import type { Act, Figure } from "./morph";
import type { MarkSpec, Part, Shape, State } from "./types";

/**
 * Looks drawn by hand for library marks, where the general choreography says
 * less than the mark could. Everything else falls through to looks.ts.
 */

export type Tuning = Partial<Record<State, (parts: Part[]) => Act>>;

const half = (
  cx: number,
  cy: number,
  r: number,
  face: Extract<Shape, { kind: "half" }>["face"]
): Figure => figure({ kind: "half", cx, cy, r, face });

/** Both hands join into one cradle and hold the ball up, a half each. */
const cradle = (lift: number): Figure[][] => {
  const whole = outlineOf({
    kind: "notch",
    x: 3,
    y: 12.5,
    w: 18,
    h: 9.5,
    edge: "n",
    bites: [{ at: 12, size: 11, depth: 3.2, form: "round" }],
  });
  const hand = (side: 1 | -1): Figure => ({
    at: [12, 22],
    // A hair of overlap, so the two halves read as one.
    form: {
      kind: "free",
      points: sliceOf(whole, [12 - side * 0.2, 0], [side, 0]),
    },
    pivot: [12, 22],
    sx: 1 + lift * 0.04,
    sy: 1 - lift * 0.09,
  });
  return [[hand(-1)], [hand(1)], [bead([12, 9 - lift * 1.1], 5.5)]];
};

const TUNED: Record<string, Tuning> = {
  handoff: {
    question: () => loop(1900, [cradle(0), cradle(1)], { lag: 0.05 }),
  },
  designer: {
    // The tiles shrink into a row, and the loose one is held up over them.
    question: (parts) => {
      const [round, square, piece] = parts as [Part, Part, Part];
      const at = (lift: number): Figure[][] => [
        [posed(round, {}, 0.72 - lift * 0.03, [0.2, 11.3])],
        [posed(square, {}, 0.72 - lift * 0.03, [7.6, 1.3])],
        [posed(piece, {}, 1.12, [-0.5, -10.3 - lift])],
      ];
      return loop(1900, [at(0), at(1)], { lag: 0.05 });
    },
  },
  investigator: {
    // The beam widens as it lands on the thing, and the thing lights up.
    working: (parts) => {
      const [beam] = parts as [Part, Part];
      const at = (rotate: number, r: number, wide: number, long: number) => [
        [posed(beam, { rotate, sx: wide, sy: long })],
        [bead([18.1 - (4.6 - r) * 0.3, 18.3 - (4.6 - r) * 0.3], r)],
      ];
      return loop(1500, [
        at(8, 2.3, 1, 1),
        at(-24, 3, 0.86, 1.05),
        at(-56, 4.6, 1.08, 0.94),
        at(-28, 3.7, 0.86, 1.05),
      ]);
    },
  },
  reviewer: {
    // Held against each other: up, level, down, level, and trading size.
    working: () =>
      loop(1450, [
        [[half(11.4, 8.6, 6.4, "w")], [half(12.6, 14.4, 8, "e")]],
        [[half(10.9, 12, 7.6, "w")], [half(13.1, 12, 7.6, "e")]],
        [[half(11.4, 14.4, 8, "w")], [half(12.6, 8.6, 6.4, "e")]],
        [[half(10.9, 12, 7.6, "w")], [half(13.1, 12, 7.6, "e")]],
      ]),
  },
};
const OWN = new Set<MarkSpec>([...CAST, ...LIBRARY]);
/** Only for the library marks themselves: an agent's own mark may share a name. */
export const tuningOf = (mark: MarkSpec): Tuning | undefined =>
  OWN.has(mark) ? TUNED[mark.id] : undefined;
