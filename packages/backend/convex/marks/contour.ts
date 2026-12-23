import type { Pt } from "./geometry";
import { box, toPolygon } from "./geometry";
import type { Shape } from "./types";

/**
 * Any outline as the same number of curves, so any shape can turn into any
 * other by moving points. Corners stay corners: they always fall on a node,
 * and nodes pair up by where they sit on the shape, so nothing crosses over
 * on the way.
 */

/** Curves per outline. */
export const NODES = 16;
/** Numbers per node: the point, its outgoing handle, the next incoming one. */
const STRIDE = 6;
export const CONTOUR = NODES * STRIDE;
export type Contour = Float64Array;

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

const TAU = Math.PI * 2;
const FINE = 0.05;
/** A turn sharper than this between two fine steps is a corner. */
const CORNER = 0.2;

const at = <T>(list: ArrayLike<T>, index: number): T => list[index] as T;
const around = (index: number, length: number): number =>
  ((index % length) + length) % length;
const wrap = (angle: number): number => angle - TAU * Math.round(angle / TAU);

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
    const [px, py] = at(points, around(i - 1, points.length));
    return Math.hypot(x - px, y - py) > 1e-6;
  });
  return signedArea(clean) < 0 ? clean.slice().reverse() : clean;
};

const heading = (points: Pt[], from: number): number => {
  const [ax, ay] = at(points, around(from, points.length));
  const [bx, by] = at(points, around(from + 1, points.length));
  return Math.atan2(by - ay, bx - ax);
};

/** Corners, plus where a straight edge runs into a curve. */
const stopsOf = (points: Pt[]): number[] => {
  const n = points.length;
  const lengthAt = (i: number): number => {
    const [ax, ay] = at(points, around(i, n));
    const [bx, by] = at(points, around(i + 1, n));
    return Math.hypot(bx - ax, by - ay);
  };
  const stops: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const turn = Math.abs(wrap(heading(points, i) - heading(points, i - 1)));
    const before = lengthAt(i - 1);
    const after = lengthAt(i);
    const joins = Math.max(before, after) / Math.min(before, after) > 1.6;
    if (turn > CORNER || (joins && Math.max(before, after) > 0.6)) {
      stops.push(i);
    }
  }
  return stops;
};

interface Leg {
  length: number;
  /** Fine points from one stop to the next, both included. */
  points: Pt[];
  /** Total turning along the way, which decides how many curves it needs. */
  turning: number;
}

const legsOf = (points: Pt[], stops: number[]): Leg[] =>
  stops.map((from, i) => {
    const n = points.length;
    const to = at(stops, (i + 1) % stops.length);
    const count = around(to - from - 1, n) + 1;
    const own = Array.from({ length: count + 1 }, (_, j) =>
      at(points, (from + j) % n)
    );
    let length = 0;
    let turning = 0;
    for (let j = 0; j < count; j += 1) {
      const [ax, ay] = at(own, j);
      const [bx, by] = at(own, j + 1);
      length += Math.hypot(bx - ax, by - ay);
      if (j > 0) {
        turning += Math.abs(
          wrap(heading(points, from + j) - heading(points, from + j - 1))
        );
      }
    }
    return { length, points: own, turning };
  });

const needOf = (leg: Leg): number =>
  Math.max(1, Math.ceil(leg.turning / 1.62 - 0.02));

/** Spreads the nodes over the legs of a first shape by length and curl. */
const spread = (legs: Leg[]): number[] => {
  const counts = legs.map(needOf);
  let left = NODES - counts.reduce((sum, count) => sum + count, 0);
  while (left > 0) {
    let widest = 0;
    let most = -1;
    for (const [i, leg] of legs.entries()) {
      const each = (leg.length + leg.turning * 1.5) / at(counts, i);
      if (each > most) {
        most = each;
        widest = i;
      }
    }
    counts[widest] = at(counts, widest) + 1;
    left -= 1;
  }
  return counts;
};

/** Points scaled to a unit box, so a bar and a disc can be compared. */
const normal = (points: Pt[]): Pt[] => {
  const [x0, y0, x1, y1] = box(points);
  const w = Math.max(x1 - x0, 1e-6);
  const h = Math.max(y1 - y0, 1e-6);
  return points.map(([x, y]) => [
    ((x - x0) / w) * 2 - 1,
    ((y - y0) / h) * 2 - 1,
  ]);
};

const nodesOf = (contour: Contour): Pt[] =>
  Array.from({ length: NODES }, (_, i) => [
    at(contour, i * STRIDE),
    at(contour, i * STRIDE + 1),
  ]);

interface Row {
  path: number[];
  sum: number;
}

/** Keeps `row` if it is the cheapest way to `node` so far. */
const offer = (rows: Map<number, Row>, node: number, row: Row): void => {
  const known = rows.get(node);
  if (!known || row.sum < known.sum) {
    rows.set(node, row);
  }
};

/**
 * Which node each stop takes: in order round the shape, each leg keeping
 * enough nodes for its curve, and the whole pairing as short as it can be.
 */
const pair = (reference: Pt[], stops: Pt[], needs: number[]): number[] => {
  const count = stops.length;
  const cost = (stop: number, node: number): number => {
    const [ax, ay] = at(stops, stop);
    const [bx, by] = at(reference, around(node, NODES));
    return (ax - bx) ** 2 + (ay - by) ** 2;
  };
  /** The cheapest way round that starts with the first stop at node `first`. */
  const roundFrom = (first: number): Row => {
    let rows = new Map([[first, { path: [first], sum: cost(0, first) }]]);
    for (let stop = 1; stop < count; stop += 1) {
      const next: typeof rows = new Map();
      const step = at(needs, stop - 1);
      for (const [node, { path, sum }] of rows) {
        for (let to = node + step; to < first + NODES; to += 1) {
          offer(next, to, { path: [...path, to], sum: sum + cost(stop, to) });
        }
      }
      rows = next;
    }
    let best = { path: [] as number[], sum: Number.POSITIVE_INFINITY };
    for (const [node, row] of rows) {
      const isRoomy = first + NODES - node >= at(needs, count - 1);
      best = isRoomy && row.sum < best.sum ? row : best;
    }
    return best;
  };
  let chosen = roundFrom(0);
  for (let first = 1; first < NODES; first += 1) {
    const row = roundFrom(first);
    chosen = row.sum < chosen.sum ? row : chosen;
  }
  return chosen.path;
};

/** Reads a leg by the distance along it: position, and direction smoothed over its joints. */
const reader = (
  points: Pt[]
): {
  sample: (distance: number) => [number, number, number];
  total: number;
} => {
  const along = [0];
  const headings: number[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const [ax, ay] = at(points, i - 1);
    const [bx, by] = at(points, i);
    along.push(at(along, i - 1) + Math.hypot(bx - ax, by - ay));
    const raw = Math.atan2(by - ay, bx - ax);
    const before = headings.at(-1) ?? raw;
    headings.push(before + wrap(raw - before));
  }
  const total = at(along, along.length - 1);
  const sample = (distance: number): [number, number, number] => {
    let i = 1;
    while (i < along.length - 1 && at(along, i) < distance) {
      i += 1;
    }
    const a = at(along, i - 1);
    const b = at(along, i);
    const t = (distance - a) / (b - a || 1);
    const [ax, ay] = at(points, i - 1);
    const [bx, by] = at(points, i);
    const here = at(headings, i - 1);
    const other =
      headings[t < 0.5 ? i - 2 : i] ??
      2 * here - (headings[t < 0.5 ? i : i - 2] ?? here);
    return [
      ax + (bx - ax) * t,
      ay + (by - ay) * t,
      here + (other - here) * Math.abs(t - 0.5),
    ];
  };
  return { sample, total };
};

/** Writes one leg as `count` curves, starting at node `from`. */
const writeLeg = (
  out: Contour,
  leg: Leg,
  from: number,
  shares: number[]
): void => {
  const { sample, total } = reader(leg.points);
  let done = 0;
  let start = sample(0);
  for (const [j, share] of shares.entries()) {
    done += share;
    const end = sample(done * total);
    const length = share * total;
    const turn = Math.abs(end[2] - start[2]);
    const handle =
      turn > 1e-3 ? (length * (4 / 3) * Math.tan(turn / 4)) / turn : length / 3;
    const o = around(from + j, NODES) * STRIDE;
    out[o] = start[0];
    out[o + 1] = start[1];
    out[o + 2] = start[0] + Math.cos(start[2]) * handle;
    out[o + 3] = start[1] + Math.sin(start[2]) * handle;
    out[o + 4] = end[0] - Math.cos(end[2]) * handle;
    out[o + 5] = end[1] - Math.sin(end[2]) * handle;
    start = end;
  }
};

const evenly = (count: number): number[] =>
  Array.from({ length: count }, () => 1 / count);

/** A circle has no corners to pair, so it is only turned to fit. */
const circle = (
  { cx, cy, r }: { cx: number; cy: number; r: number },
  reference: Pt[] | null
): Contour => {
  const step = TAU / NODES;
  let turn = -Math.PI * 0.75;
  if (reference) {
    let x = 0;
    let y = 0;
    for (const [i, [px, py]] of normal(reference).entries()) {
      const angle = Math.atan2(py, px) - i * step;
      const weight = Math.hypot(px, py);
      x += Math.cos(angle) * weight;
      y += Math.sin(angle) * weight;
    }
    turn = Math.atan2(y, x);
  }
  const out = new Float64Array(CONTOUR);
  const handle = r * (4 / 3) * Math.tan(step / 4);
  for (let i = 0; i < NODES; i += 1) {
    const a = turn + i * step;
    const b = a + step;
    const o = i * STRIDE;
    out[o] = cx + r * Math.cos(a);
    out[o + 1] = cy + r * Math.sin(a);
    out[o + 2] = cx + r * Math.cos(a) - handle * Math.sin(a);
    out[o + 3] = cy + r * Math.sin(a) + handle * Math.cos(a);
    out[o + 4] = cx + r * Math.cos(b) + handle * Math.sin(b);
    out[o + 5] = cy + r * Math.sin(b) - handle * Math.cos(b);
  }
  return out;
};

/** Whether two outlines of one kind face the same way, so their corners can pair up one by one. */
const isUpright = (a: Pt[], b: Pt[]): boolean => {
  let along = 0;
  let sizeA = 0;
  let sizeB = 0;
  for (const [i, [ax, ay]] of a.entries()) {
    const [bx, by] = at(b, i);
    along += ax * bx + ay * by;
    sizeA += ax * ax + ay * ay;
    sizeB += bx * bx + by * by;
  }
  return along > 0.6 * Math.sqrt(sizeA * sizeB);
};

/** Which form a contour came from, and the node each of its stops took. */
const origins = new WeakMap<Contour, { kind: Form["kind"]; nodes: number[] }>();

/**
 * `form` as curves whose nodes match those of `reference`.
 * `inPlace` pairs them by where they lie, for a form cut out of the reference.
 */
export const contourOf = (
  form: Form,
  reference?: Contour,
  inPlace = false
): Contour => {
  const known = reference ? nodesOf(reference) : null;
  if (form.kind === "disc") {
    return circle(form, known);
  }
  const points = outlineOf(form);
  const stops = stopsOf(points);
  const legs = legsOf(points, stops.length ? stops : [0]);
  const out = new Float64Array(CONTOUR);
  if (!known) {
    let from = 0;
    const nodes: number[] = [];
    for (const [i, count] of spread(legs).entries()) {
      nodes.push(from);
      writeLeg(out, at(legs, i), from, evenly(count));
      from += count;
    }
    origins.set(out, { kind: form.kind, nodes });
    return out;
  }
  const origin = reference && origins.get(reference);
  const unit = inPlace ? points : normal(points);
  const resting = inPlace ? known : normal(known);
  // Two shapes of one kind pair corner by corner: a trimmed arm only gets shorter.
  const isSame =
    origin?.kind === form.kind &&
    origin.nodes.length === legs.length &&
    isUpright(
      stops.map((stop) => at(unit, stop)),
      origin.nodes.map((node) => at(resting, node))
    );
  const nodes = isSame
    ? origin.nodes
    : pair(
        resting,
        (stops.length ? stops : [0]).map((stop) => at(unit, stop)),
        legs.map(needOf)
      );
  for (const [i, leg] of legs.entries()) {
    const from = at(nodes, i);
    const to = nodes[i + 1] ?? at(nodes, 0) + NODES;
    const spans = Array.from({ length: to - from }, (_, j) => {
      const [ax, ay] = at(known, around(from + j, NODES));
      const [bx, by] = at(known, around(from + j + 1, NODES));
      return Math.hypot(bx - ax, by - ay);
    });
    const whole = spans.reduce((sum, span) => sum + span, 0);
    // Part even, part like the reference: smooth on both ends of a morph.
    const shares = spans.map(
      (span) =>
        0.65 / spans.length + 0.35 * (whole ? span / whole : 1 / spans.length)
    );
    writeLeg(out, leg, from, shares);
  }
  return out;
};

const hundredths = (value: number): number => Math.round(value * 100) / 100;

/** Curves as svg path data. `reverse` winds the other way, which cuts a hole. */
export const pathOf = (
  contour: Contour,
  start = 0,
  reverse = false
): string => {
  const n = (offset: number): number =>
    hundredths(contour[start + offset] as number);
  let d = `M${n(0)} ${n(1)}`;
  for (let step = 0; step < NODES; step += 1) {
    if (reverse) {
      const o = (NODES - 1 - step) * STRIDE;
      d += `C${n(o + 4)} ${n(o + 5)} ${n(o + 2)} ${n(o + 3)} ${n(o)} ${n(o + 1)}`;
    } else {
      const o = step * STRIDE;
      const next = ((step + 1) % NODES) * STRIDE;
      d += `C${n(o + 2)} ${n(o + 3)} ${n(o + 4)} ${n(o + 5)} ${n(next)} ${n(next + 1)}`;
    }
  }
  return `${d}Z`;
};
