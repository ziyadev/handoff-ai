import { lerp } from "./math.ts";
import { lastOf, lengthsOf, middleOf, ribAt, widthOf } from "./ribs.ts";
import { print, trace } from "./trace.ts";
import type { Point, Rib, Stroke } from "./types.ts";

// The outline of a stroke: clean edges, exact corners, and a few sharp slits
// where the brush lifts.

/** Where across the brush a slit is, how deep, and half its width. */
type Slit = [across: number, deep: number, wide: number];
const SLITS: Slit[] = [
  [0.2, 0.62, 0.42],
  [0.31, 1, 0.62],
  [0.74, 0.8, 0.5],
];
const DEEPEST = 44;
const MOUTH = [0, 0.35, 0.7];
const MOUTH_BACK = [0.7, 0.35, 0];

interface End {
  /** Where the left and the right edge stop, measured from the end. */
  left: number;
  points: Point[];
  right: number;
}

interface EndOptions {
  dry: number;
  isSmall: boolean;
  isStart: boolean;
  length: number;
  seed: number;
  sk: number;
}

/** The points across one end of a stroke, from its left to its right edge. */
const endOf = (at: (length: number) => Rib, options: EndOptions): End => {
  const { dry, isSmall, isStart, length, seed, sk } = options;
  const width = widthOf(at(isStart ? 0 : length));
  const place = (across: number, back: number): Point => {
    const rib = at(isStart ? back : length - back);
    return [lerp(rib[0], rib[2], across), lerp(rib[1], rib[3], across)];
  };
  const isMirrored = seed % 2 === (isStart ? 0 : 1);
  const isWet = dry < 0.04 || width < 5 || isSmall;
  const tilt = isWet ? sk : Math.max(sk, 0.13 * Math.min(1, dry * 3));
  const slant = Math.min(length * 0.25, width * tilt);
  const slope = (across: number) =>
    slant * (isMirrored ? 1 - across : across) ** 1.25;
  if (isWet) {
    return {
      left: slope(0),
      right: slope(1),
      points: [0, 0.5, 1].map((across) => place(across, slope(across))),
    };
  }
  const slits = (width > 13 ? SLITS : SLITS.slice(1, 2))
    .map(([u, d, w]): Slit => [isMirrored ? u : 1 - u, d, w])
    .sort((a, b) => a[0] - b[0]);
  const reach = Math.min(length * 0.55, DEEPEST) * dry;
  const points = [place(0, slope(0))];
  let step = 0;
  // Each slit is a mouth, two long taut sides and one point; the lock of hair
  // beyond it lands a touch shorter.
  for (const [across, depth, wide] of slits) {
    const half = (wide * Math.min(dry * 2.5, 1.15)) / width;
    const next = step + (step > 0.5 ? -0.9 : 1.1) * Math.min(1, dry * 2.5);
    const deep = Math.max(reach * depth, slope(across) + 3);
    for (const t of MOUTH) {
      points.push(
        place(across - half * (1 - t), lerp(slope(across) + step, deep, t))
      );
    }
    points.push(place(across, deep));
    for (const t of MOUTH_BACK) {
      points.push(
        place(across + half * (1 - t), lerp(slope(across) + next, deep, t))
      );
    }
    step = next;
  }
  points.push(place(1, slope(1) + step));
  return { left: slope(0), points, right: slope(1) + step };
};

/** The ribs where the brush doubles back on itself. */
const foldsOf = (ribs: Rib[]): number[] => {
  const folds: number[] = [];
  for (let i = 1; i < ribs.length; i += 1) {
    const [a, b] = [ribs[i - 1], ribs[i]];
    const from = middleOf(a);
    const to = middleOf(b);
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    if (
      (b[0] - a[0]) * dx + (b[1] - a[1]) * dy < -1e-3 ||
      (b[2] - a[2]) * dx + (b[3] - a[3]) * dy < -1e-3
    ) {
      folds.push(i);
    }
  }
  return folds;
};

const shrunk = (rib: Rib): Rib => {
  const [x, y] = middleOf(rib);
  return [
    x + (rib[0] - x) * 0.95,
    y + (rib[1] - y) * 0.95,
    x + (rib[2] - x) * 0.95,
    y + (rib[3] - y) * 0.95,
  ];
};

const triangle = (a: Point, b: Point, c: Point): string => {
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) <= 0.02) {
    return "";
  }
  const [second, third] = area > 0 ? [b, c] : [c, b];
  return `M${print(a)}L${print(second)}L${print(third)}Z`;
};

/** Paint for the holes a fold would leave in the outline. */
export const patchOf = ({ r }: Stroke): string => {
  const near = new Set(foldsOf(r).flatMap((i) => [i - 1, i, i + 1]));
  let path = "";
  for (const i of near) {
    if (i > 0 && i < r.length) {
      const a = shrunk(r[i - 1]);
      const b = shrunk(r[i]);
      path += triangle([a[0], a[1]], [a[2], a[3]], [b[0], b[1]]);
      path += triangle([a[2], a[3]], [b[2], b[3]], [b[0], b[1]]);
    }
  }
  return path;
};

/** Slits this close to a fold would tear the outline. */
const FOLD_REACH = 26;

export const outlineOf = (
  stroke: Stroke,
  phase: number,
  isSmall: boolean
): string => {
  const { r, seed = 0, sk = 0 } = stroke;
  const lengths = lengthsOf(r);
  const length = lastOf(lengths);
  if (length < 0.5) {
    return "";
  }
  const folds = stroke.dry || stroke.tail ? foldsOf(r) : [];
  const dry = folds.some((i) => length - lengths[i] < FOLD_REACH)
    ? 0
    : (stroke.dry ?? 0);
  const tail = folds.some((i) => lengths[i] < FOLD_REACH)
    ? 0
    : (stroke.tail ?? 0);
  const at = (along: number) => ribAt(r, lengths, along);
  const shared = { isSmall, length, seed, sk };
  const end = endOf(at, { ...shared, dry, isStart: false });
  const start = endOf(at, { ...shared, dry: tail, isStart: true });
  const left: Point[] = [];
  const right: Point[] = [];
  for (const [i, rib] of r.entries()) {
    const along = lengths[i];
    if (along > start.left + 0.1 && along < length - end.left - 0.1) {
      left.push([rib[0], rib[1]]);
    }
    if (along > start.right + 0.1 && along < length - end.right - 0.1) {
      right.push([rib[2], rib[3]]);
    }
  }
  return trace(
    [...left, ...end.points, ...right.reverse(), ...start.points.reverse()],
    phase
  );
};
