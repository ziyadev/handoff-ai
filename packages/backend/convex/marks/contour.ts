import type { Pt } from "./geometry";
import { toPolygon } from "./geometry";
import type { Shape } from "./types";

/** A free outline, for pieces no named shape describes (a broken half). */
export interface Freeform {
  kind: "free";
  points: Pt[];
}
/** A block with round corners; `r` of half its height makes a capsule. */
export interface Pill {
  h: number;
  kind: "pill";
  r: number;
  w: number;
  x: number;
  y: number;
}
export type Form = Freeform | Pill | Shape;

const FINE = 0.05;

const at = <T>(list: ArrayLike<T>, index: number): T => list[index] as T;

const pillPoints = ({ x, y, w, h, r: wanted }: Pill): Pt[] => {
  const r = Math.max(0.01, Math.min(wanted, w / 2, h / 2));
  const corners: [number, number, number][] = [
    [x + w - r, y + r, -Math.PI / 2],
    [x + w - r, y + h - r, 0],
    [x + r, y + h - r, Math.PI / 2],
    [x + r, y + r, Math.PI],
  ];
  const steps = Math.ceil(Math.PI / 2 / FINE);
  return corners.flatMap(([cx, cy, start]) =>
    Array.from({ length: steps + 1 }, (_, i): Pt => {
      const angle = start + (i / steps) * (Math.PI / 2);
      return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
    })
  );
};

const signedArea = (points: Pt[]): number => {
  let sum = 0;
  let [px, py] = at(points, points.length - 1);
  for (const [x, y] of points) {
    sum += px * y - x * py;
    [px, py] = [x, y];
  }
  return sum / 2;
};

/** The outline of a form as fine steps, always clockwise on screen. */
export const outlineOf = (form: Form): Pt[] => {
  let points: Pt[];
  if (form.kind === "free") {
    ({ points } = form);
  } else if (form.kind === "pill") {
    points = pillPoints(form);
  } else {
    points = toPolygon(form, FINE);
  }
  const clean = points.filter(([x, y], i) => {
    const [px, py] = points.at(i - 1) as Pt;
    return Math.hypot(x - px, y - py) > 1e-6;
  });
  return signedArea(clean) < 0 ? clean.slice().reverse() : clean;
};
