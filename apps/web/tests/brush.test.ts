import { describe, expect, test } from "bun:test";
import { compose } from "@handoff/backend/convex/marks/compose";
import { MARK_IDS, MARKS } from "@handoff/backend/convex/marks/stored";
import { STATES } from "@handoff/backend/convex/marks/types";
import { CAST } from "../src/lib/brush/cast.ts";
import { customAgent } from "../src/lib/brush/custom.ts";
import { Film, FPS, hold } from "../src/lib/brush/film.ts";
import type { Paint } from "../src/lib/brush/paint.ts";
import { paint } from "../src/lib/brush/paint.ts";
import type { Agent } from "../src/lib/brush/types.ts";

// The painted agents: every one has every state, at both sizes, and any state
// can turn into any other without a broken outline or paint off the sheet.

const NUMBERS = /-?[\d.]+/gu;
/** The svg shows this much around the 100 box (agent-mark.tsx). */
const EDGE = 20;

/** How far the paint reaches out of the box; Infinity for a broken outline. */
const spillOf = ({ cut, dab, ink, patch }: Paint): number => {
  const path = [cut, dab, ink, patch].join(" ");
  if (path.includes("NaN") || path.includes("Infinity")) {
    return Number.POSITIVE_INFINITY;
  }
  let spill = 0;
  for (const [value] of path.matchAll(NUMBERS)) {
    spill = Math.max(spill, -Number(value), Number(value) - 100);
  }
  return spill;
};

const worstHeld = (agent: Agent): number => {
  let worst = 0;
  for (const state of STATES) {
    for (let k = 0; k < agent[state].T * FPS; k += 1) {
      const drawn = paint(hold(agent, state, k / FPS), k % 2 === 0);
      expect(drawn.ink.length).toBeGreaterThan(0);
      worst = Math.max(worst, spillOf(drawn));
    }
  }
  return worst;
};

const worstPassage = (agent: Agent): number => {
  let worst = 0;
  for (const from of STATES) {
    for (const to of STATES) {
      const film = new Film(agent, from);
      film.go(to, 0.3);
      for (let t = 0.3; t < 0.8; t += 0.1) {
        worst = Math.max(worst, spillOf(paint(film.at(t))));
      }
    }
  }
  return worst;
};

describe("the painted agents", () => {
  test.each([...MARK_IDS])("%s stays whole in and between states", (id) => {
    expect(worstHeld(CAST[id])).toBeLessThan(EDGE);
    expect(worstPassage(CAST[id])).toBeLessThan(EDGE);
  });

  test.each(["Wendy", "Otto", "Growth", "Bartholomew"])(
    "the mark drawn for %s is painted too",
    (name) => {
      const agent = customAgent(compose(name, "", MARKS, 0));
      expect(worstHeld(agent)).toBeLessThan(EDGE);
      expect(worstPassage(agent)).toBeLessThan(EDGE);
    }
  );

  test.each(MARKS.map((_, index) => index))(
    "stored mark %d keeps its edges when painted",
    (index) => {
      expect(worstHeld(customAgent(MARKS[index]))).toBeLessThan(2 * EDGE);
    }
  );

  test("the same moment always gives the same drawing", () => {
    const once = paint(hold(CAST.fixer, "working", 0.4));
    expect(paint(hold(CAST.fixer, "working", 0.4))).toEqual(once);
  });

  test("a change can cut into a change without a jump", () => {
    const film = new Film(CAST.qa, "idle");
    film.go("working", 1);
    const before = film.at(1.2);
    film.go("done", 1.2);
    const after = film.at(1.2);
    expect(film.state).toBe("done");
    expect(Math.abs(after.d[0].x - before.d[0].x)).toBeLessThan(4);
    expect(Math.abs(after.d[0].y - before.d[0].y)).toBeLessThan(4);
  });
});
