import type { Pt } from "./geometry";
import { box, edgeDist, inside, toPolygon } from "./geometry";
import type { V } from "./motion";
import { CUT, plan, split, wall } from "./motion";
import { workPart } from "./schema";
import type { MarkSpec, Part, State } from "./types";
import { STATES } from "./types";

/** A mark as pixels: what covers what, how alike two marks are, how far apart two states look. */

/** Field size: 48 x 48 samples over the 24 grid. */
export const FIELD = 48;
const COARSE = FIELD / 2;
const RAD = Math.PI / 180;

/** Parts turn and scale about their own middle unless they name a pivot. */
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

const place = (poly: Pt[], v: V, [ox, oy]: Pt): Pt[] => {
  const cos = Math.cos(v.r * RAD);
  const sin = Math.sin(v.r * RAD);
  return poly.map(([x, y]) => {
    const a = (x - ox) * v.sx;
    const b = (y - oy) * v.sy;
    return [ox + v.x + a * cos - b * sin, oy + v.y + a * sin + b * cos];
  });
};

/** Calls `visit` for every sample inside `poly`. */
const eachSample = (poly: Pt[], visit: (index: number) => void): void => {
  const [x0, y0, x1, y1] = box(poly);
  const lastRow = Math.min(FIELD, y1 * 2);
  const lastColumn = Math.min(FIELD, x1 * 2);
  for (let row = Math.max(0, Math.floor(y0 * 2)); row < lastRow; row += 1) {
    for (
      let column = Math.max(0, Math.floor(x0 * 2));
      column < lastColumn;
      column += 1
    ) {
      if (inside(poly, (column + 0.5) / 2, (row + 0.5) / 2)) {
        visit(row * FIELD + column);
      }
    }
  }
};

export interface Coverage {
  ink: Uint8Array;
  work: Uint8Array;
}

/** Which samples the machine and the work piece cover. */
const raster = (polys: Pt[][], workIndex: number): Coverage => {
  const ink = new Uint8Array(FIELD * FIELD);
  const work = new Uint8Array(FIELD * FIELD);
  for (const [index, poly] of polys.entries()) {
    const target = index === workIndex ? work : ink;
    eachSample(poly, (at) => {
      target[at] = 1;
    });
  }
  return { ink, work };
};

/** Every part's value when `state` stands still. */
export const stillOf = (mark: MarkSpec, state: State): V[] =>
  plan(mark, null, state, 0, { still: true }).tracks.map((track) => track.to);

/** Outlines of all parts at `values`, mirrored like the drawing. */
export const outlines = (mark: MarkSpec, values: V[]): Pt[][] =>
  mark.parts.map((part, index) => {
    const placed = place(
      toPolygon(part.shape),
      values[index + 1] as V,
      pivotOf(part)
    );
    return mark.mirror ? placed.map(([x, y]) => [24 - x, y] as Pt) : placed;
  });

const restCoverage = new WeakMap<MarkSpec, Coverage>();
export const coverageOf = (mark: MarkSpec): Coverage => {
  const known = restCoverage.get(mark);
  if (known) {
    return known;
  }
  const fresh = raster(
    outlines(mark, stillOf(mark, "idle")),
    mark.parts.findIndex((part) => part.work)
  );
  restCoverage.set(mark, fresh);
  return fresh;
};

/** Covered area in square grid units. */
export const areaOf = (samples: Uint8Array): number => {
  let count = 0;
  for (const sample of samples) {
    count += sample;
  }
  return count / 4;
};

/** 1 = the same mark. Counts samples that agree in both place and role. */
export const similarity = (a: MarkSpec, b: MarkSpec): number => {
  const p = coverageOf(a);
  const q = coverageOf(b);
  let score = 0;
  let all = 0;
  for (let i = 0; i < FIELD * FIELD; i += 1) {
    const inP = p.ink[i] || p.work[i];
    const inQ = q.ink[i] || q.work[i];
    if (!(inP || inQ)) {
      continue;
    }
    all += 1;
    const sameRole = p.ink[i] === q.ink[i] && p.work[i] === q.work[i];
    score += (sameRole ? 0.5 : 0) + (inP && inQ ? 0.5 : 0);
  }
  return all ? score / all : 0;
};

/** Area shared by any two outlines, in square grid units. */
export const overlapOf = (polys: Pt[][]): number => {
  const boxes = polys.map(box);
  const shared = { samples: 0 };
  for (const [i, poly] of polys.entries()) {
    const p = boxes[i] as ReturnType<typeof box>;
    for (let j = i + 1; j < polys.length; j += 1) {
      const q = boxes[j] as ReturnType<typeof box>;
      if (p[0] > q[2] || q[0] > p[2] || p[1] > q[3] || q[1] > p[3]) {
        continue;
      }
      const other = raster([polys[j] as Pt[]], -1).ink;
      eachSample(poly, (at) => {
        shared.samples += other[at] as number;
      });
    }
  }
  return shared.samples / 4;
};

/** Moves a sample back onto the unbroken piece; null when it falls in the gap. */
const mend = (x: number, y: number, middle: Pt): Pt | null => {
  const reach = (px: number, py: number) =>
    (px - middle[0]) * CUT.n[0] + (py - middle[1]) * CUT.n[1];
  const side = Math.sign(reach(x, y));
  const [dx, dy] = split(1);
  const next: Pt = [x - dx * side, y - dy * side];
  return reach(...next) * side < 0 ? null : next;
};

/** Tone picture at 24 x 24, as the eye gets it in a sidebar: ink and work per pixel. */
const pictureOf = (mark: MarkSpec, state: State): Float32Array => {
  const values = stillOf(mark, state);
  const out = new Float32Array(COARSE * COARSE * 2);
  const { thin } = wall(workPart(mark));
  const whole = (values[0] as V).r * RAD;
  for (const [index, part] of mark.parts.entries()) {
    const v = values[index + 1] as V;
    const poly = toPolygon(part.shape);
    const pivot = pivotOf(part);
    const [x0, y0, x1, y1] = box(poly);
    const middle: Pt = [(x0 + x1) / 2, (y0 + y1) / 2];
    const own = v.r * RAD;
    const covers = (px: number, py: number): boolean => {
      const ax = px * Math.cos(whole) + py * Math.sin(whole);
      const ay = -px * Math.sin(whole) + py * Math.cos(whole);
      const bx = ax + 12 - pivot[0] - v.x;
      const by = ay + 12 - pivot[1] - v.y;
      const at: Pt = [
        (bx * Math.cos(own) + by * Math.sin(own)) / v.sx + pivot[0],
        (-bx * Math.sin(own) + by * Math.cos(own)) / v.sy + pivot[1],
      ];
      const local = v.crack ? mend(at[0], at[1], middle) : at;
      if (!(local && inside(poly, ...local))) {
        return false;
      }
      return !(v.hollow && edgeDist(poly, local) > thin / 2);
    };
    for (let row = 0; row < FIELD; row += 1) {
      for (let column = 0; column < FIELD; column += 1) {
        if (covers((column + 0.5) / 2 - 12, (row + 0.5) / 2 - 12)) {
          const pixel = Math.floor(row / 2) * COARSE + Math.floor(column / 2);
          const at = pixel * 2 + (part.work ? 1 : 0);
          out[at] = (out[at] as number) + v.op / 4;
        }
      }
    }
  }
  return out;
};

export interface StatePair {
  a: State;
  b: State;
  px: number;
}

/** How many pixels differ between every two states at 24px, closest pair first. */
export const stateDistances = (mark: MarkSpec): StatePair[] => {
  const pictures = STATES.map((state) => pictureOf(mark, state));
  const pairs: StatePair[] = [];
  for (const [i, p] of pictures.entries()) {
    for (let j = i + 1; j < pictures.length; j += 1) {
      const q = pictures[j] as Float32Array;
      let px = 0;
      for (const [k, tone] of p.entries()) {
        px += Math.abs(tone - (q[k] as number));
      }
      pairs.push({ a: STATES[i] as State, b: STATES[j] as State, px });
    }
  }
  return pairs.sort((a, b) => a.px - b.px);
};
