import type { Infer } from "convex/values";
import { v } from "convex/values";
import { CAST, LIBRARY } from "./library";
import type { MarkSpec } from "./types";
import { validate } from "./validate";

/**
 * An agent's stored mark: a library mark by id, or its own spec. Only data
 * the renderer draws from known shapes, never svg or html. `markProblem` runs
 * on every write, so a stored spec always passes the same checks as a
 * generated one.
 */

export const MARKS: readonly MarkSpec[] = [...CAST, ...LIBRARY];

export const MARK_IDS = [
  "handoff",
  "investigator",
  "fixer",
  "reviewer",
  "security",
  "release",
  "qa",
  "tests",
  "designer",
  "docs",
  "data",
  "support",
  "scheduler",
  "translator",
  "triage",
  "cleanup",
  "billing",
  "performance",
  "mobile",
  "infra",
  "analytics",
  "night",
  "architect",
  "research",
] as const;
export type MarkId = (typeof MARK_IDS)[number];
/** The lead's mark; no other agent can take it. */
export const LEAD_MARK_ID: MarkId = "handoff";

const n = v.number();
const side = v.union(
  v.literal("n"),
  v.literal("e"),
  v.literal("s"),
  v.literal("w")
);
const corner = v.union(
  v.literal("ne"),
  v.literal("se"),
  v.literal("sw"),
  v.literal("nw")
);
const box = { x: n, y: n, w: n, h: n };
const round = { cx: n, cy: n, r: n };
const bite = v.object({
  at: n,
  size: n,
  depth: n,
  form: v.union(v.literal("round"), v.literal("square"), v.literal("key")),
  floor: v.optional(n),
});
const shape = v.union(
  v.object({ kind: v.literal("block"), ...box }),
  v.object({ kind: v.literal("disc"), ...round }),
  v.object({ kind: v.literal("half"), ...round, face: side }),
  v.object({ kind: v.literal("quarter"), ...round, dir: corner }),
  v.object({ kind: v.literal("wedge"), ...round, from: n, to: n }),
  v.object({ kind: v.literal("ring"), ...round, hole: n, from: n, to: n }),
  v.object({ kind: v.literal("crescent"), ...round, bx: n, by: n, br: n }),
  v.object({ kind: v.literal("ramp"), ...box, corner }),
  v.object({ kind: v.literal("triangle"), ...box, point: side }),
  v.object({ kind: v.literal("key"), ...box, base: n }),
  v.object({ kind: v.literal("leaf"), ...box, skew: n }),
  v.object({ kind: v.literal("angle"), ...box, t: n, corner }),
  v.object({ kind: v.literal("stairs"), ...box, steps: n }),
  v.object({ kind: v.literal("cut"), ...box, cut: n, corner }),
  v.object({
    kind: v.literal("notch"),
    ...box,
    edge: side,
    bites: v.array(bite),
  })
);
const pose = v.object({
  x: v.optional(n),
  y: v.optional(n),
  rotate: v.optional(n),
  sx: v.optional(n),
  sy: v.optional(n),
});
const part = v.object({
  shape,
  work: v.optional(v.literal(true)),
  pivot: v.optional(v.array(n)),
  route: v.optional(
    v.union(
      v.literal("straight"),
      v.literal("xy"),
      v.literal("climb"),
      v.literal("rail")
    )
  ),
  clear: v.optional(n),
  rest: v.optional(pose),
  end: v.optional(pose),
  mid: v.optional(pose),
  out: v.optional(pose),
  cycle: v.optional(v.array(pose)),
});

/** A drawn-for-this-agent spec (no hand-drawn small shapes: those are library only). */
export const markSpecValidator = v.object({
  id: v.string(),
  name: v.string(),
  verb: v.string(),
  why: v.string(),
  tags: v.array(v.string()),
  parts: v.array(part),
  mirror: v.optional(v.literal(true)),
});
export type StoredMarkSpec = Infer<typeof markSpecValidator>;

export const agentMarkValidator = v.union(
  v.object({
    kind: v.literal("library"),
    id: v.union(...MARK_IDS.map((id) => v.literal(id))),
  }),
  v.object({ kind: v.literal("custom"), spec: markSpecValidator })
);
export type StoredMark = Infer<typeof agentMarkValidator>;

const BY_ID = new Map(MARKS.map((mark) => [mark.id, mark]));

export const libraryMark = (id: MarkId): MarkSpec => BY_ID.get(id) as MarkSpec;

/** What to draw for a stored mark. */
export const specOf = (mark: StoredMark): MarkSpec =>
  mark.kind === "library" ? libraryMark(mark.id) : (mark.spec as MarkSpec);

/** Why `mark` can't be saved on an agent (not the lead), or null when it can. */
export const markProblem = (mark: StoredMark): string | null => {
  if (mark.kind === "library") {
    return mark.id === LEAD_MARK_ID
      ? "That mark is reserved for the lead."
      : null;
  }
  const [issue] = validate(mark.spec).issues;
  return issue ? `That mark can't be used. ${issue.message}` : null;
};
