import { clamp, lerp } from "./math.ts";
import { lastOf } from "./ribs.ts";
import type { Point } from "./types.ts";

// The edge of the paint, by hand: a slow, tiny drift of the whole outline.
// True corners stay; everything between them is one even curve.

const round = (value: number): number => Math.round(value * 100) / 100;
export const print = (point: readonly number[]): string =>
  point.map(round).join(",");
const between = (a: Point, b: Point): Point => [
  (a[0] + b[0]) / 2,
  (a[1] + b[1]) / 2,
];

const isCorner = (before: Point, point: Point, after: Point): boolean => {
  const ax = point[0] - before[0];
  const ay = point[1] - before[1];
  const bx = after[0] - point[0];
  const by = after[1] - point[1];
  return (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by)) < 0.6;
};

/** The same line with its points spread evenly, moved a hair by the hand. */
const evened = (
  points: Point[],
  most: number,
  drift: (point: Point) => Point
): Point[] => {
  const lengths = [0];
  for (let i = 1; i < points.length; i += 1) {
    const [a, b] = [points[i - 1], points[i]];
    lengths.push(lengths[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = lastOf(lengths);
  const count = Math.max(
    Math.min(points.length - 1, most),
    Math.round(total / 6.5)
  );
  const line: Point[] = [];
  let k = 1;
  for (let i = 0; i <= count; i += 1) {
    const at = (total * i) / count;
    while (k < points.length - 1 && lengths[k] < at) {
      k += 1;
    }
    const t = clamp((at - lengths[k - 1]) / (lengths[k] - lengths[k - 1] || 1));
    const [a, b] = [points[k - 1], points[k]];
    line.push(drift([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]));
  }
  return line;
};

const closedPath = (line: Point[]): string => {
  const { length } = line;
  if (length < 3) {
    return "";
  }
  const curves = line.map(
    (point, i) =>
      `Q${print(point)} ${print(between(point, line[(i + 1) % length]))}`
  );
  return `M${print(between(line[length - 1], line[0]))}${curves.join("")}Z`;
};

/** From one corner to the next. */
const sidePath = (line: Point[]): string => {
  if (line.length === 2) {
    return `L${print(line[1])}`;
  }
  let path = "";
  for (let k = 1; k < line.length - 1; k += 1) {
    const isLast = k === line.length - 2;
    const to = isLast ? line[k + 1] : between(line[k], line[k + 1]);
    path += `Q${print(line[k])} ${print(to)}`;
  }
  return path;
};

/** An outline as an svg path. `phase` picks the wobble, `drift` its size. */
export const trace = (outline: Point[], phase: number, size = 0.32): string => {
  const points = outline.filter((point, i) => {
    const next = outline[(i + 1) % outline.length];
    return Math.hypot(next[0] - point[0], next[1] - point[1]) > 0.04;
  });
  const { length } = points;
  if (length < 3) {
    return "";
  }
  const drift = ([x, y]: Point): Point => [
    x + size * Math.sin(y * 0.085 + x * 0.03 + phase * 2.1),
    y + size * Math.sin(x * 0.075 - y * 0.02 + phase * 1.7 + 1),
  ];
  const corners: number[] = [];
  for (const [i, point] of points.entries()) {
    const before = points[(i + length - 1) % length];
    if (isCorner(before, point, points[(i + 1) % length])) {
      corners.push(i);
    }
  }
  if (corners.length === 0) {
    return closedPath(evened([...points, points[0]], 16, drift).slice(0, -1));
  }
  let path = "";
  for (const [i, from] of corners.entries()) {
    const to = corners[(i + 1) % corners.length];
    const side = [points[from]];
    for (let k = (from + 1) % length; k !== to; k = (k + 1) % length) {
      side.push(points[k]);
    }
    side.push(points[to]);
    const line = evened(side, 9, drift);
    path += (i === 0 ? `M${print(line[0])}` : "") + sidePath(line);
  }
  return `${path}Z`;
};
