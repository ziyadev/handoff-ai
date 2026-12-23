import { pivotOf } from "@handoff/backend/convex/marks/field";
import { box, toPolygon } from "@handoff/backend/convex/marks/geometry";
import type { V } from "@handoff/backend/convex/marks/motion";
import { CUT, split, wall } from "@handoff/backend/convex/marks/motion";
import { workPart } from "@handoff/backend/convex/marks/schema";
import { small } from "@handoff/backend/convex/marks/small";
import type { MarkSpec, Part } from "@handoff/backend/convex/marks/types";

// How a mark spec becomes svg values. Shared by the React markup (first
// frame, works on the server) and the player that animates it.

/** At this size and below a mark is redrawn on a 16-unit grid. */
const SMALL_MAX_PX = 20;
/** Tone and form below this count as fully off. */
export const EPSILON = 0.001;
const HALF_PLANE = 40;

export const MARK_INK = "var(--mark-ink)";
export const MARK_ACCENT = "var(--mark-accent)";

export interface Drawing {
  grid: number;
  /** Scale of pose offsets on this grid. */
  k: number;
  middle: [number, number];
  spec: MarkSpec;
  walls: { solid: number; thin: number };
}

const round = (value: number): number => Number(value.toFixed(4));

const drawings = new WeakMap<MarkSpec, Map<boolean, Drawing>>();

/** The drawing of `spec` for a size in px, cached per spec. */
export const drawingFor = (spec: MarkSpec, size: number): Drawing => {
  const isSmall = size <= SMALL_MAX_PX;
  const cached = drawings.get(spec)?.get(isSmall);
  if (cached) {
    return cached;
  }
  const {
    grid,
    k,
    spec: drawn,
  } = isSmall ? small(spec) : { spec, grid: 24, k: 1 };
  const drawing: Drawing = {
    grid,
    k,
    middle: [grid / 2, grid / 2],
    spec: drawn,
    walls: wall(workPart(drawn), k),
  };
  const known = drawings.get(spec) ?? new Map<boolean, Drawing>();
  known.set(isSmall, drawing);
  drawings.set(spec, known);
  return drawing;
};

/** The point part `index` turns about; 0 is the whole mark. */
export const originOf = (drawing: Drawing, index: number): [number, number] =>
  index === 0 ? drawing.middle : pivotOf(drawing.spec.parts[index - 1] as Part);

export const transformOf = (v: V, [ox, oy]: [number, number]): string =>
  `translate(${round(v.x + ox)}px, ${round(v.y + oy)}px) rotate(${round(v.r)}deg) scale(${round(v.sx)}, ${round(v.sy)}) translate(${-ox}px, ${-oy}px)`;

/** Stroke width for a piece that is `hollow` of the way to a ring. */
export const strokeOf = ({ walls }: Drawing, hollow: number): number =>
  round(walls.solid + (walls.thin - walls.solid) * hollow);

/** How far a half of the broken piece has slid; `side` is 1 or -1. */
export const slideOf = (
  { k }: Drawing,
  crack: number,
  side: 1 | -1
): string => {
  const [x, y] = split(k);
  return `translate(${round(x * crack * side)}px, ${round(y * crack * side)}px)`;
};

/** Clip outline of one side of the break. */
export const halfPlaneOf = (part: Part, side: 1 | -1): string => {
  const [x0, y0, x1, y1] = box(toPolygon(part.shape));
  const point = (along: number, away: number): string => {
    const x = (x0 + x1) / 2 + CUT.d[0] * along + CUT.n[0] * away * side;
    const y = (y0 + y1) / 2 + CUT.d[1] * along + CUT.n[1] * away * side;
    return `${round(x)} ${round(y)}`;
  };
  return `M${point(-HALF_PLANE, 0)}L${point(HALF_PLANE, 0)}L${point(HALF_PLANE, HALF_PLANE)}L${point(-HALF_PLANE, HALF_PLANE)}Z`;
};

export interface PiecePaint {
  clipPath: string;
  fill: string;
  stroke: string;
  strokeWidth: number;
}

/**
 * Paint of the work piece. A solid piece is a plain fill; one that is, or is
 * becoming, hollow is an inside stroke clipped to its own outline.
 */
export const paintOf = (
  drawing: Drawing,
  clipId: string,
  hollow: number,
  clipped: boolean
): PiecePaint =>
  clipped
    ? {
        clipPath: `url(#${clipId})`,
        fill: "none",
        stroke: MARK_ACCENT,
        strokeWidth: strokeOf(drawing, hollow),
      }
    : { clipPath: "none", fill: MARK_ACCENT, stroke: "none", strokeWidth: 0 };
