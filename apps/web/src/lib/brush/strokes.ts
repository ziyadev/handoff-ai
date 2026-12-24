import { lerp, radians } from "./math.ts";
import { ribAround } from "./ribs.ts";
import type { Point, Rib, Stroke, StrokeOptions, Warp } from "./types.ts";

// What an agent is written with: ways to lay down one stroke.

/** A point on the middle of a curve, with the half widths left and right. */
export type CurvePoint = [x: number, y: number, left: number, right: number];

const STEPS = 7;

const unit = (x: number, y: number): Point => {
  const length = Math.hypot(x, y) || 1;
  return [x / length, y / length];
};

/** The direction of the curve at each of its points. */
const tangentsOf = (points: CurvePoint[]): Point[] => {
  const last = points.length - 1;
  const tangents = points.map((point, i): Point => {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(last, i + 1)];
    const before = Math.hypot(point[0] - a[0], point[1] - a[1]) || 1;
    const after = Math.hypot(b[0] - point[0], b[1] - point[1]) || 1;
    if (i === 0 || i === last) {
      const length = i === 0 ? after : before;
      return [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    }
    return unit(
      ((point[0] - a[0]) / before) * after +
        ((b[0] - point[0]) / after) * before,
      ((point[1] - a[1]) / before) * after +
        ((b[1] - point[1]) / after) * before
    );
  });
  if (last > 1) {
    // The ends keep the bend of the point next to them.
    for (const [end, next] of [
      [0, 1],
      [last, last - 1],
    ]) {
      const sign = end ? -1 : 1;
      const [x, y] = unit(
        points[next][0] - points[end][0],
        points[next][1] - points[end][1]
      );
      const along = [x * sign, y * sign];
      const inner = tangents[next];
      const dot = along[0] * inner[0] + along[1] * inner[1];
      tangents[end] = [
        2 * dot * along[0] - inner[0],
        2 * dot * along[1] - inner[1],
      ];
    }
  }
  return tangents;
};

/** How fast one of the widths changes at each point, without overshoot. */
const slopesOf = (points: CurvePoint[], side: 2 | 3): number[] => {
  const last = points.length - 1;
  const grade = (i: number) =>
    (points[i][side] - points[i - 1][side]) /
    (Math.hypot(
      points[i][0] - points[i - 1][0],
      points[i][1] - points[i - 1][1]
    ) || 1);
  return points.map((_, i) => {
    if (i === 0) {
      return grade(1);
    }
    if (i === last) {
      return grade(i);
    }
    const a = grade(i);
    const b = grade(i + 1);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
};

/** A taut curve through the points, with a brush that swells and thins. */
export const curve = (points: CurvePoint[], o: StrokeOptions = {}): Stroke => {
  const tangents = tangentsOf(points);
  const left = slopesOf(points, 2);
  const right = slopesOf(points, 3);
  const path: CurvePoint[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const [a, b] = [points[i], points[i + 1]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let j = i === 0 ? 0 : 1; j <= STEPS; j += 1) {
      const t = j / STEPS;
      const t2 = t * t;
      const t3 = t2 * t;
      const at = (from: number, out: number, to: number, into: number) =>
        (2 * t3 - 3 * t2 + 1) * from +
        (t3 - 2 * t2 + t) * length * out +
        (-2 * t3 + 3 * t2) * to +
        (t3 - t2) * length * into;
      path.push([
        at(a[0], tangents[i][0], b[0], tangents[i + 1][0]),
        at(a[1], tangents[i][1], b[1], tangents[i + 1][1]),
        Math.max(0, at(a[2], left[i], b[2], left[i + 1])),
        Math.max(0, at(a[3], right[i], b[3], right[i + 1])),
      ]);
    }
  }
  const r = path.map((point, i): Rib => {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    const [dx, dy] = unit(b[0] - a[0], b[1] - a[1]);
    return [
      point[0] - dy * point[2],
      point[1] + dx * point[2],
      point[0] + dy * point[3],
      point[1] - dx * point[3],
    ];
  });
  return { r, sk: 0.14, ...o };
};

/** A stroke given rib by rib. */
export const strip = (r: Rib[], o: StrokeOptions = {}): Stroke => ({ r, ...o });

/** A straight stroke; the widths are full ones. */
export const bar = (
  [x0, y0]: Point,
  [x1, y1]: Point,
  width: number,
  endWidth = width,
  o: StrokeOptions = {}
): Stroke => {
  const [dx, dy] = unit(x1 - x0, y1 - y0);
  return {
    r: [0, 0.5, 1].map((t) => {
      const half = lerp(width, endWidth, t) / 2;
      return ribAround(
        [lerp(x0, x1, t), lerp(y0, y1, t)],
        -dy * half,
        dx * half
      );
    }),
    sk: 0.1,
    ...o,
  };
};

/** Part of an ellipse, in degrees with y down; `widths` are half ones along it. */
export const arc = (
  [cx, cy]: Point,
  [rx, ry]: Point,
  [from, to]: Point,
  widths: number[],
  o: StrokeOptions = {}
): Stroke => {
  const count = Math.max(6, Math.ceil(Math.abs(to - from) / 8));
  const side = to > from ? 1 : -1;
  const r = Array.from({ length: count + 1 }, (_, i): Rib => {
    const t = i / count;
    const angle = radians(lerp(from, to, t));
    const f = t * (widths.length - 1);
    const k = Math.min(widths.length - 2, Math.floor(f));
    const half =
      widths.length === 1 ? widths[0] : lerp(widths[k], widths[k + 1], f - k);
    const at = (out: number): Point => [
      cx + (rx + out) * Math.cos(angle),
      cy + (ry + out) * Math.sin(angle),
    ];
    return [...at(-half * side), ...at(half * side)];
  });
  return { r, sk: 0.14, ...o };
};

/** A solid sweep that turns on its apex. */
export const fan = (
  [x, y]: Point,
  radius: number,
  [from, to]: Point,
  o: StrokeOptions = {}
): Stroke => {
  const count = Math.max(4, Math.ceil(Math.abs(to - from) / 8));
  return {
    r: Array.from({ length: count + 1 }, (_, i): Rib => {
      const angle = radians(lerp(from, to, i / count));
      return [x + radius * Math.cos(angle), y + radius * Math.sin(angle), x, y];
    }),
    ...o,
  };
};

/** Turns about a point, then moves by `dx, dy`. */
export const turn = (
  [cx, cy]: Point,
  degrees: number,
  [dx, dy]: Point = [0, 0],
  scale = 1
): Warp => {
  const c = Math.cos(radians(degrees)) * scale;
  const s = Math.sin(radians(degrees)) * scale;
  return (x, y) => [
    cx + (x - cx) * c - (y - cy) * s + dx,
    cy + (x - cx) * s + (y - cy) * c + dy,
  ];
};

export const warp = (stroke: Stroke, move: Warp): Stroke => ({
  ...stroke,
  r: stroke.r.map(
    (rib): Rib => [...move(rib[0], rib[1]), ...move(rib[2], rib[3])]
  ),
});

/** Half a disc on the left of `x`. */
export const half = ([x, y]: Point, radius: number, degrees = 0): Stroke => {
  const count = 13;
  const r = Array.from({ length: count }, (_, i): Rib => {
    const t = -Math.PI / 2 + (Math.PI * i) / (count - 1);
    const level = y + radius * Math.sin(t);
    return [x, level, x - radius * Math.cos(t), level];
  });
  return warp({ r, dry: 0, heel: 0 }, turn([x, y], degrees));
};
