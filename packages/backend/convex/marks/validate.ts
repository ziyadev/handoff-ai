import {
  areaOf,
  coverageOf,
  FIELD,
  outlines,
  overlapOf,
  similarity,
  stateDistances,
  stillOf,
} from "./field";
import type { Pt } from "./geometry";
import { box, gap, inradius, toPolygon } from "./geometry";
import type { Track } from "./motion";
import { plan, poses, sample } from "./motion";
import type { Issue } from "./schema";
import { checkSchema } from "./schema";
import { small } from "./small";
import { tasteIssues } from "./taste";
import type { MarkSpec } from "./types";
import { STATES } from "./types";

/** Decides whether a spec, from a person, a model or the composer, is a good mark. */

export interface Report {
  issues: Issue[];
  ok: boolean;
  stats: { ink: number; work: number; nearest: string; similarity: number };
}

/** Two marks more alike than this count as the same mark. */
export const TWIN = 0.72;
const REST_GAP = 0.75;
const END_GAP = 0.5;
const SMALL_GAP = 0.45;
const MAX_OVERLAP = 6;
const MIN_STATE_PIXELS = 6;

type Add = (rule: string, message: string, where?: string) => void;

const percent = (part: number): string => `${Math.round(part * 100)}%`;

const checkBounds = (mark: MarkSpec, add: Add): void => {
  for (const [index, poly] of outlines(mark, stillOf(mark, "idle")).entries()) {
    const b = box(poly);
    if (Math.min(b[0], b[1]) < 0.9 || Math.max(b[2], b[3]) > 23.1) {
      add(
        "bounds",
        `Reaches ${b.map((edge) => edge.toFixed(1)).join(", ")}. Stay between 1 and 23 at rest.`,
        `parts[${index}]`
      );
    }
  }
};

const checkWeight = (ink: number, work: number, add: Add): void => {
  const cover = (ink + work) / 400;
  const share = work / (ink + work || 1);
  if (cover < 0.22) {
    add(
      "weight",
      `Covers ${percent(cover)} of the live area. Needs 22% or more to hold up at 16px.`
    );
  }
  if (cover > 0.82) {
    add("weight", `Covers ${percent(cover)}. Above 82% it reads as a tile.`);
  }
  if (share < 0.09 || share > 0.56) {
    add(
      "accent",
      `The work piece is ${percent(share)} of the mark. Keep it between 9% and 56%.`
    );
  }
};

const checkSolidity = (mark: MarkSpec, add: Add): void => {
  for (const [index, part] of mark.parts.entries()) {
    const radius = inradius(toPolygon(part.shape));
    const where = `parts[${index}]`;
    if (part.work && radius < 1.7) {
      add(
        "legible",
        "The work piece is too thin. It needs to be at least 3.5 units across to go hollow.",
        where
      );
    }
    if (radius < 1.2) {
      add("legible", "Too thin for 16px. Nothing under 2.5 units.", where);
    }
  }
};

const checkBalance = (mark: MarkSpec, add: Add): void => {
  const { ink, work } = coverageOf(mark);
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (let at = 0; at < FIELD * FIELD; at += 1) {
    if (ink[at] || work[at]) {
      sumX += (at % FIELD) / 2;
      sumY += Math.floor(at / FIELD) / 2;
      count += 1;
    }
  }
  const x = sumX / (count || 1);
  const y = sumY / (count || 1);
  if (Math.abs(x - 12) > 4.4 || y < 8 || y > 17.2) {
    add(
      "balance",
      `Weight sits at ${x.toFixed(1)}, ${y.toFixed(1)}. Keep x between 7.6 and 16.4, y between 8 and 17.2.`
    );
  }
};

const eachPair = (
  polys: Pt[][],
  visit: (space: number, i: number, j: number) => void
): void => {
  for (const [i, a] of polys.entries()) {
    for (let j = i + 1; j < polys.length; j += 1) {
      visit(gap(a, polys[j] as Pt[]), i, j);
    }
  }
};

const checkGaps = (mark: MarkSpec, add: Add): void => {
  for (const [pose, state, need] of [
    ["rest", "idle", REST_GAP],
    ["end", "done", END_GAP],
  ] as const) {
    eachPair(outlines(mark, stillOf(mark, state)), (space, i, j) => {
      if (space < need) {
        add(
          "gap",
          `${space.toFixed(2)} units from parts[${j}] in the ${pose} pose. Needs ${need}.`,
          `parts[${i}]`
        );
      }
    });
  }
};

const checkMoves = (mark: MarkSpec, add: Add): void => {
  const isStill = mark.parts.every((part) => {
    const { rest, end } = poses(part);
    return JSON.stringify(rest) === JSON.stringify(end);
  });
  if (isStill) {
    add("motion", "Nothing moves. At least one part needs an end pose.");
  }
};

/** Any state to any other, sampled on the way. Parts may brush past, not plough through. */
const checkCollisions = (mark: MarkSpec, add: Add): void => {
  let worst = 0;
  let during = "";
  const look = (moving: Track[], time: number, label: string): void => {
    const shared = overlapOf(
      outlines(
        mark,
        moving.map((track) => sample(track, time))
      )
    );
    if (shared > worst) {
      worst = shared;
      during = label;
    }
  };
  for (const from of STATES) {
    const start = stillOf(mark, from);
    for (const to of STATES) {
      if (from === to) {
        continue;
      }
      const move = plan(mark, start, to, 0);
      for (const share of [0.25, 0.5, 0.75]) {
        look(move.tracks, share * move.dur, `${from} to ${to}`);
      }
    }
  }
  const { tracks } = plan(mark, null, "working", 0);
  const period = Math.max(1, ...tracks.map((t) => t.loop?.period ?? 0));
  for (let i = 0; i < 24; i += 1) {
    look(tracks, (i / 24) * period, "the working stroke");
  }
  if (worst > MAX_OVERLAP) {
    add(
      "collision",
      `Parts overlap by ${worst.toFixed(1)} square units during ${during}. Move them on clear lines, or set a route.`
    );
  }
};

const checkStates = (mark: MarkSpec, add: Add): void => {
  const [nearest] = stateDistances(mark);
  if (nearest && nearest.px < MIN_STATE_PIXELS) {
    add(
      "states",
      `${nearest.a} and ${nearest.b} look the same at 24px (${nearest.px.toFixed(1)}px differ, needs ${MIN_STATE_PIXELS}). Use a bigger work piece or a longer end pose.`
    );
  }
};

const checkSmall = (mark: MarkSpec, add: Add): void => {
  const { spec, grid, k } = small(mark);
  const { tracks } = plan(spec, null, "idle", 0, { scale: k, still: true });
  const polys = outlines(
    { ...spec, mirror: undefined },
    tracks.map((track) => track.to)
  );
  eachPair(polys, (space, i, j) => {
    if (space * (16 / grid) < SMALL_GAP) {
      add(
        "legible",
        `The gap to parts[${j}] closes up at 16px.`,
        `parts[${i}]`
      );
    }
  });
};

/**
 * Checks `raw` against every rule, and against the marks in `against` for
 * likeness. `quick` stops before the slow motion checks when something cheaper
 * already failed.
 */
export const validate = (
  raw: unknown,
  against: readonly MarkSpec[] = [],
  quick = false
): Report => {
  const issues = checkSchema(raw);
  const stats = { ink: 0, work: 0, nearest: "", similarity: 0 };
  if (issues.some((issue) => issue.rule === "schema")) {
    return { ok: false, issues, stats };
  }
  const mark = raw as MarkSpec;
  const add: Add = (rule, message, where) => {
    issues.push({ rule, message, ...(where && { where }) });
  };
  const coverage = coverageOf(mark);
  stats.ink = areaOf(coverage.ink);
  stats.work = areaOf(coverage.work);
  checkBounds(mark, add);
  checkWeight(stats.ink, stats.work, add);
  checkSolidity(mark, add);
  checkBalance(mark, add);
  checkGaps(mark, add);
  checkMoves(mark, add);
  issues.push(...tasteIssues(mark));
  for (const other of against) {
    const alike = other === mark ? 0 : similarity(mark, other);
    if (alike > stats.similarity) {
      stats.similarity = alike;
      stats.nearest = other.name;
    }
  }
  if (stats.similarity > TWIN) {
    add(
      "distinct",
      `Looks too much like ${stats.nearest} (${percent(stats.similarity)} the same, limit ${percent(TWIN)}). Change the silhouette, not the details.`
    );
  }
  if (!(quick && issues.length)) {
    checkCollisions(mark, add);
    checkStates(mark, add);
    checkSmall(mark, add);
  }
  return { ok: issues.length === 0, issues, stats };
};
