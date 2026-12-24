import { blend, pivotOf, posesOf } from "@handoff/backend/convex/marks/figures";
import { toPolygon } from "@handoff/backend/convex/marks/geometry";
import type {
  MarkSpec,
  Part,
  Pose,
  Shape,
} from "@handoff/backend/convex/marks/types";
import { character } from "./agents/character.ts";
import { ROUND } from "./dabs.ts";
import { ease, wave } from "./math.ts";
import { arc } from "./strokes.ts";
import type { Agent, Dab, Drawing, Point, Rib, Stroke, Warp } from "./types.ts";

// Marks drawn for one agent are stored as flat shapes on a 24 grid. Here the
// same brush paints them: each ink shape is one stroke with a dry end, and
// the piece being worked on is the orange part.

const SCALE = 100 / 24;
const SLICES = 14;
/** Two ribs this far apart make a step in the outline. */
const STEP = 0.02;
/** How dry the end of a stroke is. */
const DRY = 0.28;

type Axis = 0 | 1;

/** Where a line across the shape at `at` enters and leaves it. */
const crossingsOf = (points: Point[], axis: Axis, at: number): number[] => {
  const other = axis === 0 ? 1 : 0;
  const found: number[] = [];
  for (const [i, a] of points.entries()) {
    const b = points[(i + 1) % points.length];
    if (a[axis] <= at !== b[axis] <= at) {
      const t = (at - a[axis]) / (b[axis] - a[axis]);
      found.push(a[other] + (b[other] - a[other]) * t);
    }
  }
  return found.sort((a, b) => a - b);
};

/** The places along `axis` where the outline turns, and some between them. */
const stopsOf = (points: Point[], axis: Axis): number[] => {
  const values = points.map((point) => point[axis]);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const even = Array.from(
    { length: SLICES + 1 },
    (_, i) => low + ((high - low) * i) / SLICES
  );
  const turns = points.length > SLICES * 2 ? [] : values;
  return [...even, ...turns]
    .flatMap((value) => [value - STEP, value + STEP])
    .filter((value) => value > low && value < high)
    .sort((a, b) => a - b);
};

/** The shape as a strip along `axis`, and how much of it a strip can't show. */
const slicedAlong = (points: Point[], axis: Axis) => {
  let missed = 0;
  const ribs: Rib[] = [];
  for (const at of stopsOf(points, axis)) {
    const crossings = crossingsOf(points, axis, at);
    if (crossings.length >= 2) {
      const [from] = crossings;
      const to = crossings.at(-1) as number;
      for (let i = 1; i < crossings.length - 1; i += 2) {
        missed += crossings[i + 1] - crossings[i];
      }
      ribs.push(axis === 0 ? [at, from, at, to] : [to, at, from, at]);
    }
  }
  return { missed, ribs };
};

const strokeOf = (shape: Shape): Stroke => {
  if (shape.kind === "ring") {
    const half = (shape.r - shape.hole) / 2;
    const middle = shape.hole + half;
    return arc(
      [shape.cx, shape.cy],
      [middle, middle],
      [shape.from, shape.to],
      [half * 0.85, half, half * 0.9],
      { dry: DRY }
    );
  }
  const points = toPolygon(shape);
  const [across, down] = [slicedAlong(points, 0), slicedAlong(points, 1)];
  const { ribs } = down.missed < across.missed ? down : across;
  return { dry: DRY, r: ribs };
};

/** The outline as 40 points, spread evenly, corners kept. */
const roundOf = (points: Point[]): Point[] => {
  const sides = points.map((a, i) => {
    const b = points[(i + 1) % points.length];
    return { a, b, length: Math.hypot(b[0] - a[0], b[1] - a[1]) };
  });
  const total = sides.reduce((sum, side) => sum + side.length, 0);
  const line: Point[] = [];
  let along = 0;
  for (const { a, b, length } of sides) {
    const first = Math.ceil((along / total) * ROUND);
    along += length;
    const count = Math.ceil((along / total) * ROUND) - first;
    for (let j = 0; j < count; j += 1) {
      const t = j / count;
      line.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return line;
};

/** Moves a part of the 24 grid to its pose in the drawing. */
const placing = (mark: MarkSpec, part: Part, pose: Pose): Warp => {
  const [px, py] = pivotOf(part);
  const angle = ((pose.rotate ?? 0) * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return (x, y) => {
    const dx = (x - px) * (pose.sx ?? 1);
    const dy = (y - py) * (pose.sy ?? 1);
    const at = px + (pose.x ?? 0) + dx * c - dy * s;
    return [
      (mark.mirror ? 24 - at : at) * SCALE,
      (py + (pose.y ?? 0) + dx * s + dy * c) * SCALE,
    ];
  };
};

const dabOf = (points: Point[]): Dab => {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  const x = (left + right) / 2;
  const y = (top + bottom) / 2;
  return {
    pts: points.map((point) => [point[0] - x, point[1] - y]),
    r: Math.min(right - left, bottom - top) / 2,
    x,
    y,
  };
};

/** The pose of a part at `u` of its working loop: out, a beat, and back. */
const poseAt = (part: Part, u: number): Pose => {
  const { cycle, rest } = posesOf(part);
  const stops = [rest, ...cycle, rest];
  const at = u * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.floor(at));
  return blend(stops[index], stops[index + 1], ease((at - index) * 1.25, 2));
};

const paintedFrom = (mark: MarkSpec): Agent => {
  const inks = mark.parts
    .filter((part) => !part.work)
    .map((part) => ({ part, stroke: strokeOf(part.shape) }));
  const works = mark.parts
    .filter((part) => part.work)
    .map((part) => ({ part, points: roundOf(toPolygon(part.shape)) }));
  const drawn = (poseOf: (part: Part) => Pose): Drawing => ({
    d: works.map(({ part, points }) => {
      const place = placing(mark, part, poseOf(part));
      return {
        ...dabOf(points.map(([x, y]) => place(x, y))),
        // Only a ball smears; anything with corners would melt.
        still: part.shape.kind !== "disc",
      };
    }),
    s: inks.map(({ part, stroke }) => {
      const place = placing(mark, part, poseOf(part));
      return {
        ...stroke,
        r: stroke.r.map(
          (rib): Rib => [...place(rib[0], rib[1]), ...place(rib[2], rib[3])]
        ),
      };
    }),
  });
  return character({
    idle: {
      T: 2.4,
      f: (u) => {
        const drawing = drawn((part) => posesOf(part).rest);
        return {
          ...drawing,
          d: drawing.d.map((item) => ({ ...item, y: item.y + 0.7 * wave(u) })),
        };
      },
    },
    working: { T: 1.6, f: (u) => drawn((part) => poseAt(part, u)) },
  });
};

const known = new WeakMap<MarkSpec, Agent>();

/** The agent behind a stored spec. */
export const customAgent = (mark: MarkSpec): Agent => {
  const agent = known.get(mark) ?? paintedFrom(mark);
  known.set(mark, agent);
  return agent;
};
