import { describe, expect, test } from "bun:test";
import { compose } from "../convex/marks/compose";
import { CONTOUR, contourOf } from "../convex/marks/contour";
import { centreOf, outlineAt, posed } from "../convex/marks/figures";
import { toPath, toPolygon } from "../convex/marks/geometry";
import { actOf } from "../convex/marks/looks";
import type { Figure, Take } from "../convex/marks/morph";
import { isMoving, play, SETTLED_MS } from "../convex/marks/morph";
import type { Stage } from "../convex/marks/stage";
import { drawOn, pictureOf, stageOf } from "../convex/marks/stage";
import { libraryMark, MARKS } from "../convex/marks/stored";
import { tuningOf } from "../convex/marks/tuned";
import type { MarkSpec, State } from "../convex/marks/types";
import { STATES } from "../convex/marks/types";
import { LIGHTHOUSE } from "./fixtures/marks";

// The motion of the avatars (convex/marks/morph.ts and friends): a mark is a
// set of outlines that reshape as one, and any moment is a pure function of time.

const NUMBER = /-?\d*\.?\d+/gu;
const LOOPS: State[] = ["thinking", "working", "question", "waiting"];
const numbersOf = (path: string): number[] =>
  (path.match(NUMBER) ?? []).map(Number);

type Point = [number, number];
const pointsOf = (path: string): Point[] => {
  const numbers = numbersOf(path);
  return numbers
    .filter((_, i) => i % 2 === 0)
    .map((x, i) => [x, numbers[i * 2 + 1] as number]);
};

/** The furthest any point of one picture is from the nearest of the other. Pieces that lie on each other are drawn once, so the counts may differ. */
const jump = (
  stage: Stage,
  [a, ta]: [Take, number],
  [b, tb]: [Take, number]
): number => {
  const p = drawOn(stage, a, ta);
  const q = drawOn(stage, b, tb);
  let worst = 0;
  for (const key of ["ink", "work"] as const) {
    const [from, to] = [pointsOf(p[key]), pointsOf(q[key])];
    for (const [some, others] of [
      [from, to],
      [to, from],
    ] as const) {
      for (const [x, y] of some) {
        let near = Number.POSITIVE_INFINITY;
        for (const [ox, oy] of others) {
          near = Math.min(near, Math.hypot(x - ox, y - oy));
        }
        worst = Math.max(worst, near);
      }
    }
  }
  return worst;
};

const composed = ["Nova", "Pip", "Wendy", "Otto"].map((name) =>
  compose(name, "", MARKS)
);
const CAST: [string, MarkSpec][] = [...MARKS, LIGHTHOUSE, ...composed].map(
  (mark) => [mark.name, mark]
);

describe.each(CAST)("%s", (_name, mark) => {
  test("draws every state inside a sane box, at both sizes", () => {
    for (const isSmall of [false, true]) {
      const stage = stageOf(mark, isSmall);
      for (const state of STATES) {
        const { ink, work } = pictureOf(stage, state);
        for (const value of [...numbersOf(ink), ...numbersOf(work)]) {
          expect(value).toBeGreaterThan(-6);
          expect(value).toBeLessThan(30);
        }
        expect(ink.length * work.length).toBeGreaterThan(0);
        expect(`${ink}${work}`).not.toContain("NaN");
      }
    }
  });

  test("never jumps between two frames, whatever interrupts it", () => {
    const stage = stageOf(mark);
    let take = play(stage.score("idle"), 0);
    let now = 0;
    for (const state of [...STATES, ...STATES.toReversed()]) {
      const next = play(stage.score(state), now, take, { order: stage.order });
      expect(jump(stage, [take, now], [next, now])).toBeLessThan(0.2);
      take = next;
      // Leaves again halfway through the change.
      now += 130;
    }
  });

  test("parts never trade places while thinking", () => {
    const homes = mark.parts.map(
      (part) =>
        centreOf(outlineAt(posed(part, part.rest), toPolygon(part.shape)))
          .centre
    );
    const { looks } = actOf(mark, "thinking", tuningOf(mark));
    for (const { parts } of looks) {
      const spots = parts.map(
        ([first]) => centreOf(outlineAt(first as Figure)).centre
      );
      for (const [i, a] of homes.entries()) {
        for (const [j, b] of homes.entries()) {
          for (const axis of [0, 1] as const) {
            if (b[axis] - a[axis] > 6) {
              expect(spots[j]?.[axis]).toBeGreaterThan(
                spots[i]?.[axis] as number
              );
            }
          }
        }
      }
    }
  });

  test("loops without a seam", () => {
    const stage = stageOf(mark);
    for (const state of LOOPS) {
      const score = stage.score(state);
      const take = play(score, 0);
      const { period } = score.act;
      expect(period).toBeGreaterThanOrEqual(1200);
      expect(jump(stage, [take, 900], [take, 900 + period])).toBeLessThan(0.02);
      expect(jump(stage, [take, period - 1], [take, period + 1])).toBeLessThan(
        0.2
      );
    }
  });
});

test("contours follow the shapes they stand for", () => {
  for (const mark of MARKS) {
    for (const { shape } of mark.parts) {
      const contour = contourOf(shape);
      expect(contour.length).toBe(CONTOUR);
      const poly = toPolygon(shape);
      for (let i = 0; i < CONTOUR; i += 6) {
        const [x, y] = [contour[i] as number, contour[i + 1] as number];
        const near = poly.map((p, j) => {
          const q = poly[(j + 1) % poly.length] as [number, number];
          const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
          const along =
            ((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy || 1);
          const t = Math.max(0, Math.min(1, along));
          return Math.hypot(x - p[0] - dx * t, y - p[1] - dy * t);
        });
        expect(Math.min(...near)).toBeLessThan(0.05);
      }
      expect(toPath(shape).length).toBeGreaterThan(0);
    }
  }
});

test("a change of state is over within about 400 ms", () => {
  const mark = libraryMark("handoff");
  const stage = stageOf(mark);
  const from = play(stage.score("done"), 0);
  const to = play(stage.score("idle"), 1000, from, { order: stage.order });
  const end = 1000 + SETTLED_MS * 2;
  expect(jump(stage, [to, 1100], [to, end])).toBeGreaterThan(1);
  expect(jump(stage, [to, 1420], [to, end])).toBeLessThan(0.35);
  expect(isMoving(to, 1100)).toBe(true);
  expect(isMoving(to, end)).toBe(false);
});

test("a custom mark with a library id isn't given that mark's tuning", () => {
  expect(tuningOf(libraryMark("reviewer"))).toBeDefined();
  expect(tuningOf({ ...LIGHTHOUSE, id: "reviewer" })).toBeUndefined();
});
