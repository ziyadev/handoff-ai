import type { Form } from "./contour";
import { outlineOf } from "./contour";
import type { Pt } from "./geometry";
import { box, toPolygon } from "./geometry";
import type { Act, Figure, Look } from "./morph";
import type { Part, Pose, Shape } from "./types";

/** The words the choreography is written in: figures, and looks made of them. */

export const RAD = Math.PI / 180;
export const MIDDLE: Pt = [12, 12];
export const ROUND = new Set<Shape["kind"]>([
  "disc",
  "half",
  "quarter",
  "wedge",
  "ring",
  "crescent",
]);

export const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const between = (a: Pt, b: Pt, t: number): Pt => [
  mix(a[0], b[0], t),
  mix(a[1], b[1], t),
];

/** The point a part is posed about. */
export const pivotOf = (part: Part): Pt => {
  if (part.pivot) {
    return part.pivot;
  }
  const s = part.shape;
  if ("cx" in s) {
    return [s.cx, s.cy];
  }
  const height = s.kind === "leaf" ? s.h + Math.abs(s.skew) : s.h;
  return [s.x + s.w / 2, s.y + height / 2];
};

/** Key poses of a part, with the ones a spec left out filled in. */
export const posesOf = (
  part: Part
): { cycle: Pose[]; end: Pose; out: Pose; rest: Pose } => {
  const rest = part.rest ?? {};
  const end = part.end ?? rest;
  return { cycle: part.cycle ?? [end], end, out: part.out ?? rest, rest };
};

export const centreOf = (points: Pt[]): { area: number; centre: Pt } => {
  let area = 0;
  let x = 0;
  let y = 0;
  let [px, py] = points.at(-1) as Pt;
  for (const [qx, qy] of points) {
    const cross = px * qy - qx * py;
    area += cross;
    x += (px + qx) * cross;
    y += (py + qy) * cross;
    [px, py] = [qx, qy];
  }
  return { area: Math.abs(area) / 2, centre: [x / (3 * area), y / (3 * area)] };
};

/** A form about its own middle. */
export const figure = (form: Form, extra: Partial<Figure> = {}): Figure => {
  if ("cx" in form) {
    return { form, pivot: [form.cx, form.cy], ...extra };
  }
  if ("x" in form) {
    return {
      form,
      pivot: [form.x + form.w / 2, form.y + form.h / 2],
      ...extra,
    };
  }
  const [x0, y0, x1, y1] = box(form.points);
  return { form, pivot: [(x0 + x1) / 2, (y0 + y1) / 2], ...extra };
};
export const bead = ([cx, cy]: Pt, r: number): Figure =>
  figure({ kind: "disc", cx, cy, r });
export const ring = ([cx, cy]: Pt, r: number, wall: number): Figure =>
  figure(
    { kind: "disc", cx, cy, r },
    { hole: { kind: "disc", cx, cy, r: r - wall } }
  );
export const pill = (
  [cx, cy]: Pt,
  w: number,
  h: number,
  r: number,
  turn = 0
): Figure =>
  figure({ kind: "pill", x: cx - w / 2, y: cy - h / 2, w, h, r }, { turn });
/** A pill with an even wall all round. */
export const frame = (
  centre: Pt,
  w: number,
  h: number,
  r: number,
  wall: number
) => ({
  ...pill(centre, w, h, r),
  hole: {
    kind: "pill",
    x: centre[0] - w / 2 + wall,
    y: centre[1] - h / 2 + wall,
    w: w - wall * 2,
    h: h - wall * 2,
    r: Math.max(0.2, r - wall),
  } as const,
});

/** A part in a pose, scaled about its own middle on top. */
export const posed = (
  part: Part,
  pose: Pose = {},
  scale: number | Pt = 1,
  shift: Pt = [0, 0]
): Figure => {
  const pivot = pivotOf(part);
  const [kx, ky] = typeof scale === "number" ? [scale, scale] : scale;
  const { centre } = centreOf(toPolygon(part.shape));
  const turn = pose.rotate ?? 0;
  const sx = pose.sx ?? 1;
  const sy = pose.sy ?? 1;
  const dx = (centre[0] - pivot[0]) * sx * (1 - kx);
  const dy = (centre[1] - pivot[1]) * sy * (1 - ky);
  const cos = Math.cos(turn * RAD);
  const sin = Math.sin(turn * RAD);
  return {
    at: [
      pivot[0] + (pose.x ?? 0) + dx * cos - dy * sin + shift[0],
      pivot[1] + (pose.y ?? 0) + dx * sin + dy * cos + shift[1],
    ],
    form: part.shape,
    pivot,
    sx: sx * kx,
    sy: sy * ky,
    turn,
  };
};

/** Where a figure's outline lies on the grid. */
export const outlineAt = (item: Figure, points?: Pt[]): Pt[] => {
  const { pivot, at = pivot, turn = 0, sx = 1, sy = 1 } = item;
  const cos = Math.cos(turn * RAD);
  const sin = Math.sin(turn * RAD);
  return (points ?? outlineOf(item.form)).map(([x, y]) => {
    const a = (x - pivot[0]) * sx;
    const b = (y - pivot[1]) * sy;
    return [at[0] + a * cos - b * sin, at[1] + a * sin + b * cos];
  });
};

export const still = (parts: Figure[][], ink = 1, work = 1): Act => ({
  lag: 0,
  looks: [{ ink, parts, work }],
  period: 0,
});

export const loop = (
  period: number,
  looks: Figure[][][],
  { ink = 1, work = 1, lag = 0.04 } = {}
): Act => ({
  lag,
  looks: looks.map((parts): Look => ({ ink, parts, work })),
  period,
});

export const blend = (a: Pose, b: Pose, t: number): Pose => ({
  x: mix(a.x ?? 0, b.x ?? 0, t),
  y: mix(a.y ?? 0, b.y ?? 0, t),
  rotate: mix(a.rotate ?? 0, b.rotate ?? 0, t),
  sx: mix(a.sx ?? 1, b.sx ?? 1, t),
  sy: mix(a.sy ?? 1, b.sy ?? 1, t),
});

/** The part of an outline on one side of a line. */
export const sliceOf = (points: Pt[], middle: Pt, normal: Pt): Pt[] => {
  const side = ([x, y]: Pt): number =>
    (x - middle[0]) * normal[0] + (y - middle[1]) * normal[1];
  return points.flatMap((p, i) => {
    const q = points[(i + 1) % points.length] as Pt;
    const a = side(p);
    const b = side(q);
    const own: Pt[] = a >= 0 ? [p] : [];
    if (a >= 0 !== b >= 0) {
      own.push(between(p, q, a / (a - b)));
    }
    return own;
  });
};
