/** Turns shapes into paths and outlines, and measures them. */
import type { Corner, Shape, Side } from "./types";

type Cmd =
  | ["M" | "L", number, number]
  | ["A", number, 0 | 1, 0 | 1, number, number];
export type Pt = [number, number];
const rad = (a: number): number => (a * Math.PI) / 180;
const DIR: Record<Corner, number> = { se: 0, sw: 90, nw: 180, ne: 270 };
const FACE: Record<Side, number> = { s: 0, w: 90, n: 180, e: 270 };
const poly = (pts: Pt[]): Cmd[] =>
  pts.map(([x, y], i) => [i ? "L" : "M", x, y]);
const at = (cx: number, cy: number, r: number, a: number): Pt => [
  cx + r * Math.cos(rad(a)),
  cy + r * Math.sin(rad(a)),
];
const sector = (
  cx: number,
  cy: number,
  r: number,
  from: number,
  to: number
): Cmd[] => [
  ["M", cx, cy],
  ["L", ...at(cx, cy, r, from)],
  ["A", r, to - from > 180 ? 1 : 0, 1, ...at(cx, cy, r, to)],
];
// pts are drawn for the nw corner, in local units
const flip = (
  s: { x: number; y: number; w: number; h: number },
  corner: Corner,
  pts: Pt[]
): Cmd[] =>
  poly(
    pts.map(([px, py]) => [
      corner.includes("w") ? s.x + px : s.x + s.w - px,
      corner.includes("n") ? s.y + py : s.y + s.h - py,
    ])
  );

type Of<K extends Shape["kind"]> = Extract<Shape, { kind: K }>;

const crescent = (s: Of<"crescent">): Cmd[] => {
  const dx = s.bx - s.cx;
  const dy = s.by - s.cy;
  const d = Math.hypot(dx, dy) || 1e-6;
  const a = (s.r ** 2 - s.br ** 2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, s.r ** 2 - a * a));
  const mx = s.cx + (a * dx) / d;
  const my = s.cy + (a * dy) / d;
  const p1: Pt = [mx - (h * dy) / d, my + (h * dx) / d];
  const p2: Pt = [mx + (h * dy) / d, my - (h * dx) / d];
  return [
    ["M", ...p1],
    ["A", s.r, a > 0 ? 1 : 0, 1, ...p2],
    ["A", s.br, d - a < 0 ? 1 : 0, 0, ...p1],
  ];
};

const triangle = ({ x, y, w, h, point }: Of<"triangle">): Cmd[] => {
  const right = x + w;
  const bottom = y + h;
  const points: Record<Side, Pt[]> = {
    n: [
      [x + w / 2, y],
      [right, bottom],
      [x, bottom],
    ],
    s: [
      [x, y],
      [right, y],
      [x + w / 2, bottom],
    ],
    e: [
      [x, y],
      [right, y + h / 2],
      [x, bottom],
    ],
    w: [
      [right, y],
      [right, bottom],
      [x, y + h / 2],
    ],
  };
  return poly(points[point]);
};

const stairs = (s: Of<"stairs">): Cmd[] => {
  const pts: Pt[] = [[s.x, s.y + s.h]];
  const across = s.w / s.steps;
  const rise = s.h / (s.steps - 0.25);
  for (let i = 0; i < s.steps; i += 1) {
    const top = s.y + (s.steps - 1 - i) * rise;
    pts.push([s.x + i * across, top], [s.x + (i + 1) * across, top]);
  }
  pts.push([s.x + s.w, s.y + s.h]);
  return poly(pts);
};

/** Drawn along the top edge, then turned to the requested side. */
const notch = (s: Of<"notch">): Cmd[] => {
  const upright = s.edge === "e" || s.edge === "w";
  const long = upright ? s.h : s.w;
  const deep = upright ? s.w : s.h;
  const start = upright ? s.y : s.x;
  const place: Record<Side, (u: number, v: number) => Pt> = {
    n: (u, v) => [s.x + u, s.y + v],
    s: (u, v) => [s.x + u, s.y + s.h - v],
    e: (u, v) => [s.x + s.w - v, s.y + u],
    w: (u, v) => [s.x + v, s.y + u],
  };
  const map = place[s.edge];
  const turned = s.edge === "s" || s.edge === "w" ? 1 : 0;
  const out: Cmd[] = [["M", ...map(0, 0)]];
  for (const bite of [...s.bites].sort((p, q) => p.at - q.at)) {
    const u0 = bite.at - start - bite.size / 2;
    const u1 = u0 + bite.size;
    out.push(["L", ...map(u0, 0)]);
    if (bite.form === "round") {
      const r = (bite.size ** 2 / 4 + bite.depth ** 2) / (2 * bite.depth);
      out.push(["A", r, bite.depth > r ? 1 : 0, turned, ...map(u1, 0)]);
      continue;
    }
    const floor =
      bite.form === "key" ? (bite.floor ?? bite.size / 2) : bite.size;
    const inset = (bite.size - floor) / 2;
    out.push(
      ["L", ...map(u0 + inset, bite.depth)],
      ["L", ...map(u1 - inset, bite.depth)],
      ["L", ...map(u1, 0)]
    );
  }
  out.push(
    ["L", ...map(long, 0)],
    ["L", ...map(long, deep)],
    ["L", ...map(0, deep)]
  );
  return out;
};

const DRAW: { [K in Shape["kind"]]: (s: Of<K>) => Cmd[] } = {
  block: (s) =>
    poly([
      [s.x, s.y],
      [s.x + s.w, s.y],
      [s.x + s.w, s.y + s.h],
      [s.x, s.y + s.h],
    ]),
  disc: (s) => [
    ["M", s.cx - s.r, s.cy],
    ["A", s.r, 0, 1, s.cx + s.r, s.cy],
    ["A", s.r, 0, 1, s.cx - s.r, s.cy],
  ],
  half: (s) => {
    const a = FACE[s.face];
    return [
      ["M", ...at(s.cx, s.cy, s.r, a)],
      ["A", s.r, 0, 1, ...at(s.cx, s.cy, s.r, a + 180)],
    ];
  },
  quarter: (s) => sector(s.cx, s.cy, s.r, DIR[s.dir], DIR[s.dir] + 90),
  wedge: (s) => sector(s.cx, s.cy, s.r, s.from, s.to),
  ring: (s) => {
    const large = s.to - s.from > 180 ? 1 : 0;
    return [
      ["M", ...at(s.cx, s.cy, s.r, s.from)],
      ["A", s.r, large, 1, ...at(s.cx, s.cy, s.r, s.to)],
      ["L", ...at(s.cx, s.cy, s.hole, s.to)],
      ["A", s.hole, large, 0, ...at(s.cx, s.cy, s.hole, s.from)],
    ];
  },
  crescent,
  ramp: (s) =>
    flip(s, s.corner, [
      [0, 0],
      [s.w, 0],
      [0, s.h],
    ]),
  cut: (s) =>
    flip(s, s.corner, [
      [s.cut, 0],
      [s.w, 0],
      [s.w, s.h],
      [0, s.h],
      [0, s.cut],
    ]),
  angle: (s) =>
    flip(s, s.corner, [
      [0, 0],
      [s.w, 0],
      [s.w, s.t],
      [s.t, s.t],
      [s.t, s.h],
      [0, s.h],
    ]),
  triangle,
  key: (s) => {
    const inset = (s.w - s.base) / 2;
    return poly([
      [s.x, s.y],
      [s.x + s.w, s.y],
      [s.x + s.w - inset, s.y + s.h],
      [s.x + inset, s.y + s.h],
    ]);
  },
  leaf: (s) => {
    const left = Math.max(0, -s.skew);
    const right = Math.max(0, s.skew);
    return poly([
      [s.x, s.y + left],
      [s.x + s.w, s.y + right],
      [s.x + s.w, s.y + right + s.h],
      [s.x, s.y + left + s.h],
    ]);
  },
  stairs,
  notch,
};

const commands = <K extends Shape["kind"]>(s: Of<K>): Cmd[] =>
  (DRAW[s.kind as K] as (shape: Of<K>) => Cmd[])(s);

const n = (v: number): string => String(+v.toFixed(3));
export const toPath = (s: Shape): string =>
  `${commands(s)
    .map((c) =>
      c[0] === "A"
        ? `A${n(c[1])} ${n(c[1])} 0 ${c[2]} ${c[3]} ${n(c[4])} ${n(c[5])}`
        : `${c[0]}${n(c[1])} ${n(c[2])}`
    )
    .join("")}Z`;

/** Flattened outline: arcs become a point every `step` radians. */
export const toPolygon = (s: Shape, step = 0.16): Pt[] => {
  const out: Pt[] = [];
  for (const c of commands(s)) {
    if (c[0] !== "A") {
      out.push([c[1], c[2]]);
      continue;
    }
    const [x0, y0] = out.at(-1) as Pt;
    const [, r, large, sweep, x1, y1] = c;
    const dx = (x0 - x1) / 2,
      dy = (y0 - y1) / 2,
      q = dx * dx + dy * dy;
    const k =
      Math.sqrt(Math.max(0, r * r - q) / q) * (large === sweep ? -1 : 1);
    const cx = k * dy + (x0 + x1) / 2,
      cy = -k * dx + (y0 + y1) / 2;
    const a0 = Math.atan2(y0 - cy, x0 - cx);
    let da = Math.atan2(y1 - cy, x1 - cx) - a0;
    if (sweep && da <= 0) {
      da += 2 * Math.PI;
    }
    if (!sweep && da >= 0) {
      da -= 2 * Math.PI;
    }
    const steps = Math.max(3, Math.ceil(Math.abs(da) / step));
    for (let i = 1; i <= steps; i += 1) {
      const a = a0 + (da * i) / steps;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return out;
};
export const inside = (p: Pt[], x: number, y: number): boolean => {
  let hit = false;
  let [xj, yj] = p.at(-1) as Pt;
  for (const [xi, yi] of p) {
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      hit = !hit;
    }
    xj = xi;
    yj = yi;
  }
  return hit;
};
const segDist = (p: Pt, a: Pt, b: Pt): number => {
  const vx = b[0] - a[0],
    vy = b[1] - a[1],
    l = vx * vx + vy * vy;
  const t = l
    ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l))
    : 0;
  return Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy);
};
/** Distance from `p` to the nearest edge of `outline`. */
export const edgeDist = (outline: Pt[], p: Pt): number => {
  let nearest = 99;
  let before = outline.at(-1) as Pt;
  for (const corner of outline) {
    nearest = Math.min(nearest, segDist(p, before, corner));
    before = corner;
  }
  return nearest;
};
/** Clear space between two outlines; 0 when they overlap. */
export const gap = (a: Pt[], b: Pt[]): number => {
  let m = 99;
  for (const p of a) {
    if (inside(b, ...p)) {
      return 0;
    }
    m = Math.min(m, edgeDist(b, p));
  }
  for (const p of b) {
    if (inside(a, ...p)) {
      return 0;
    }
    m = Math.min(m, edgeDist(a, p));
  }
  return m;
};
export const box = (p: Pt[]): [number, number, number, number] => {
  const xs = p.map((q) => q[0]),
    ys = p.map((q) => q[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
/** Radius of the largest disc that fits: how solid a part is. */
export const inradius = (p: Pt[]): number => {
  const [x0, y0, x1, y1] = box(p);
  let m = 0;
  for (let i = 1; i < 24; i += 1) {
    for (let j = 1; j < 24; j += 1) {
      const x = x0 + ((x1 - x0) * i) / 24,
        y = y0 + ((y1 - y0) * j) / 24;
      if (inside(p, x, y)) {
        m = Math.max(m, edgeDist(p, [x, y]));
      }
    }
  }
  return m;
};
