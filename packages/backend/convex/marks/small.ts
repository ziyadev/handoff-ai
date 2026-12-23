import { gap, toPolygon } from "./geometry";
import type { MarkSpec, Part, Pose, Shape } from "./types";
export interface Small {
  grid: number;
  k: number;
  spec: MarkSpec;
}
const K = 0.7;
const px = (v: number): number => Math.round(1 + (v - 2) * K);
const half = (v: number): number => Math.round(v * 2) / 2;
const snap = (v: number): number => 1 + (v - 2) * K;
/** Redraws a shape on a 16-unit grid with whole-pixel edges. */
const shrink = (s: Shape): Shape => {
  if ("cx" in s) {
    const r = Math.max(2, half(s.r * K)),
      fit = (c: number): number => Math.round(snap(c) - r) + r;
    const o =
      s.kind === "disc"
        ? { ...s, r, cx: fit(s.cx), cy: fit(s.cy) }
        : { ...s, r, cx: half(snap(s.cx)), cy: half(snap(s.cy)) };
    if (o.kind === "ring") {
      o.hole = half(o.hole * K);
    }
    if (o.kind === "crescent") {
      o.bx = half(snap(o.bx));
      o.by = half(snap(o.by));
      o.br = half(o.br * K);
    }
    return o;
  }
  const x = px(s.x),
    y = px(s.y),
    o = {
      ...s,
      x,
      y,
      w: Math.max(2, px(s.x + s.w) - x),
      h: Math.max(2, px(s.y + s.h) - y),
    };
  if (o.kind === "angle") {
    o.t = Math.round(o.t * K);
  }
  if (o.kind === "cut") {
    o.cut = Math.round(o.cut * K);
  }
  if (o.kind === "key") {
    o.base = half(o.base * K);
  }
  if (o.kind === "leaf") {
    o.skew = Math.round(o.skew * K);
  }
  if (o.kind === "notch") {
    o.bites = o.bites.map((b) => ({
      ...b,
      at: half(snap(b.at)),
      size: Math.round(b.size * K),
      depth: Math.round(b.depth * K),
      ...(b.floor && { floor: Math.round(b.floor * K) }),
    }));
  }
  return o;
};
const shift = (p: Pose): Pose => ({
  ...p,
  ...(p.x && { x: half(p.x * K) / K }),
  ...(p.y && { y: half(p.y * K) / K }),
});
const clean = (parts: Part[]): boolean => {
  const ok = (pick: (p: Part) => Pose | undefined): boolean => {
    const g = parts.map((p) => {
      const q = pick(p) ?? {};
      return q.rotate || q.sx || q.sy
        ? null
        : toPolygon(p.shape).map(
            ([x, y]) =>
              [x + (q.x ?? 0) * K, y + (q.y ?? 0) * K] as [number, number]
          );
    });
    return g.every((a, i) =>
      g.every((b, j) => j <= i || !a || !b || gap(a, b) >= 0.85)
    );
  };
  return ok((p) => p.rest) && ok((p) => p.end);
};
const cache = new WeakMap<MarkSpec, Small>();
/** For 20px and below: the hand-drawn small shapes, else a snapped redraw, else the big drawing. */
export const small = (spec: MarkSpec): Small => {
  const hit = cache.get(spec);
  if (hit) {
    return hit;
  }
  const parts = spec.parts.map((p, i): Part => {
    const o: Part = { ...p, shape: spec.small?.[i] ?? shrink(p.shape) };
    if (p.pivot) {
      o.pivot = [snap(p.pivot[0]), snap(p.pivot[1])];
    }
    for (const key of ["rest", "end", "mid", "out"] as const) {
      const q = p[key];
      if (q) {
        o[key] = shift(q);
      }
    }
    if (p.cycle) {
      o.cycle = p.cycle.map(shift);
    }
    return o;
  });
  const out: Small =
    spec.small || clean(parts)
      ? { spec: { ...spec, parts }, grid: 16, k: K }
      : { spec, grid: 24, k: 1 };
  cache.set(spec, out);
  return out;
};
