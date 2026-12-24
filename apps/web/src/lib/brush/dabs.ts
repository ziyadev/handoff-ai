import { clamp, lerp, radians } from "./math.ts";
import type { Dab, DabOptions, DabShape, Point } from "./types.ts";

// The orange part. Every shape has 40 points round, 10 to a side, so each one
// can become every other.

export const ROUND = 40;

export const dab = (
  x: number,
  y: number,
  r: number,
  o: DabOptions = {}
): Dab => ({ x, y, r, ...o });

/** 40 points along the edges of a polygon. */
export const polygon = (corners: Point[]): Point[] => {
  const points: Point[] = [];
  for (const [i, a] of corners.entries()) {
    const b = corners[(i + 1) % corners.length];
    const count =
      Math.round(((i + 1) * ROUND) / corners.length) - points.length;
    for (let j = 0; j < count; j += 1) {
      points.push([lerp(a[0], b[0], j / count), lerp(a[1], b[1], j / count)]);
    }
  }
  return points;
};

const span = (count: number, at: (t: number) => Point): Point[] =>
  Array.from({ length: count }, (_, i) => at(i / count));
const onCircle = (angle: number): Point => [Math.cos(angle), Math.sin(angle)];

const SHAPES: Record<DabShape, () => Point[]> = {
  disc: () =>
    Array.from({ length: ROUND }, (_, i) => {
      const a = radians(-135 + i * 9);
      const e = 1 + 0.012 * Math.sin(2 * a + 0.6) + 0.008 * Math.sin(3 * a);
      return [Math.cos(a) * e, Math.sin(a) * e];
    }),
  key: () =>
    polygon([
      [-1, -0.7],
      [1, -0.72],
      [0.47, 0.7],
      [-0.45, 0.71],
    ]),
  bar: () =>
    polygon([
      [-1, -0.38],
      [1, -0.4],
      [1.02, 0.38],
      [-0.99, 0.39],
    ]),
  dome: () => {
    const points = [
      ...span(26, (t): Point => {
        const [x, y] = onCircle(Math.PI + Math.PI * t);
        return [x, y + 0.5];
      }),
      ...span(14, (t): Point => [1 - 2 * t, 0.5]),
    ];
    return [...points.slice(6), ...points.slice(0, 6)];
  },
  half: () => [
    ...span(26, (t): Point => {
      const [x, y] = onCircle(-Math.PI / 2 + Math.PI * t);
      return [x - 0.5, y];
    }),
    ...span(14, (t): Point => [-0.5, 1 - 2 * t]),
  ],
  hex: () =>
    polygon([0, 1, 2, 3, 4, 5].map((i) => onCircle(radians(i * 60 - 120)))),
  sand: () =>
    polygon([
      [-1, -0.6],
      [1, -0.6],
      [0.06, 0.7],
      [-0.06, 0.7],
    ]),
  tick: () =>
    polygon([
      [-0.98, -0.08],
      [-0.62, -0.36],
      [-0.24, 0.2],
      [0.72, -0.86],
      [1.04, -0.56],
      [-0.2, 0.84],
    ]),
  cross: () =>
    polygon([
      [-0.92, -0.62],
      [-0.62, -0.92],
      [0, -0.3],
      [0.62, -0.92],
      [0.92, -0.62],
      [0.3, 0],
      [0.92, 0.62],
      [0.62, 0.92],
      [0, 0.3],
      [-0.62, 0.92],
      [-0.92, 0.62],
      [-0.3, 0],
    ]),
  tube: () => [
    ...span(12, (t): Point => [lerp(-1, 1, t), -1]),
    ...span(6, (t): Point => [1, lerp(-1, 0, t)]),
    ...span(16, (t) => onCircle(Math.PI * t)),
    ...span(6, (t): Point => [-1, lerp(0, -1, t)]),
  ],
};

const known = new Map<DabShape, Point[]>();
const shapeOf = (kind: DabShape): Point[] => {
  const points = known.get(kind) ?? SHAPES[kind]();
  known.set(kind, points);
  return points;
};

/** The outline of a dab, around its own middle. */
export const localOf = (item: Dab): Point[] => {
  if (item.pts) {
    return item.pts;
  }
  const angle = radians(item.a ?? 0);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const sx = item.r * (item.sx ?? 1);
  const sy = item.r * (item.sy ?? 1);
  return shapeOf(item.k ?? "disc").map(([x, y]) => {
    const px = x * sx;
    const py = y * sy + (item.sk && y < 0 ? item.sk * x * -y : 0);
    return [px * c - py * s, px * s + py * c];
  });
};

/** Pulls the back of a moving dab out along the way it came. */
const smear = (
  points: Point[],
  now: Point,
  [before, earlier]: [Point, Point],
  r: number
): Point[] => {
  const dx = now[0] - earlier[0];
  const dy = now[1] - earlier[1];
  const far = Math.hypot(dx, dy);
  if (far < r * 0.3) {
    return points.map(([x, y]) => [x + now[0], y + now[1]]);
  }
  const vx = dx / far;
  const vy = dy / far;
  const k = clamp((far / r - 0.3) / 0.9);
  return points.map(([x, y]) => {
    const along = x * vx + y * vy;
    const b = clamp(-along / r) ** 1.35 * k;
    const t = b * 0.95;
    const m = 1 - t;
    const side = (1 - 0.93 * b) * (1 - 0.06 * k);
    const reach = along > 0 ? along * (1 + 0.1 * k) : along * (1 - 0.8 * b);
    const at = (i: 0 | 1) =>
      m * m * now[i] + 2 * m * t * before[i] + t * t * earlier[i];
    return [
      at(0) + (x - vx * along) * side + vx * reach,
      at(1) + (y - vy * along) * side + vy * reach,
    ];
  });
};

/** The outline of a dab where it stands. */
export const placedOf = (item: Dab): Point[] => {
  const points = localOf(item);
  return item.h
    ? smear(points, [item.x, item.y], item.h, item.r)
    : points.map(([x, y]) => [x + item.x, y + item.y]);
};
