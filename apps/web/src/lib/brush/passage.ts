import { localOf, ROUND } from "./dabs.ts";
import { clamp, ease, lerp } from "./math.ts";
import type { Move } from "./moves.ts";
import { change, lay, lift } from "./moves.ts";
import type { Dab, Drawing, Point, Stroke } from "./types.ts";

/** Turns one drawing into another; `h` runs from 0 to 1. */
export type Passage = (h: number) => Drawing;

/** Starts `to` at the point that keeps the dab from spinning. */
const matched = (from: Point[], to: Point[]): Point[] => {
  let best = Number.POSITIVE_INFINITY;
  let start = 0;
  for (let k = 0; k < ROUND; k += 1) {
    let cost = 0;
    for (const [i, [x, y]] of from.entries()) {
      const other = to[(i + k) % ROUND];
      cost += (x - other[0]) ** 2 + (y - other[1]) ** 2;
    }
    if (cost < best - 0.01) {
      best = cost;
      start = k;
    }
  }
  return to.map((_, i) => to[(i + start) % ROUND]);
};

/** The point a dab swings by on its way. */
const swingOf = (a: Dab, b: Dab, far: number): Point => {
  const isUpright = Math.abs(b.x - a.x) <= 6;
  const side = a.x + b.x > 110 ? -0.2 : 0.2;
  const x = (a.x + b.x) / 2 + (isUpright ? far * side : 0);
  const y = (a.y + b.y) / 2 + (isUpright ? 0 : far * -0.26);
  return [2 * x - (a.x + b.x) / 2, 2 * y - (a.y + b.y) / 2];
};

const dabChange = (a: Dab, b: Dab, isLive: boolean) => {
  const far = Math.hypot(b.x - a.x, b.y - a.y);
  const by = swingOf(a, b, far);
  const from = localOf(a);
  const to = matched(from, localOf(b));
  const speed: Point = isLive && a.v ? a.v : [0, 0];
  const at = (t: number): Point => {
    const e = ease(t, 2);
    const n = 1 - e;
    const carried = clamp(t) * (1 - clamp(t)) ** 3 * 0.5;
    const axis = (p: number, q: number, r: number, v: number) =>
      n * n * p + 2 * n * e * q + e * e * r + v * carried;
    return [axis(a.x, by[0], b.x, speed[0]), axis(a.y, by[1], b.y, speed[1])];
  };
  return (h: number): Dab => {
    const t = isLive ? clamp(h / 0.8) : clamp((h - 0.08) / 0.72);
    if (t <= 0) {
      return a;
    }
    if (h >= 1) {
      return b;
    }
    const e = ease(t, 1.8);
    const squash =
      far > 6 && h > 0.78
        ? 0.13 * Math.sin(Math.PI * clamp((h - 0.78) / 0.22))
        : 0;
    const [x, y] = at(t);
    return {
      h: [at(t - 0.075), at(t - 0.15)],
      pts: from.map(
        (point, i): Point => [
          lerp(point[0], to[i][0], e) * (1 + squash),
          lerp(point[1], to[i][1], e) * (1 - squash),
        ]
      ),
      r: lerp(a.r, b.r, e),
      x,
      y,
    };
  };
};

/** A stroke's move and the part of the passage it takes. */
interface Timed {
  end: number;
  move: Move;
  start: number;
}

const strokeChange = (
  a: Stroke | undefined,
  b: Stroke | undefined,
  { before, i, isLive }: { before: number; i: number; isLive: boolean }
): Timed => {
  if (a && b) {
    return {
      end: i === 0 ? 0.93 : 1,
      move: change({ seed: i, ...a }, { seed: i, ...b }, isLive),
      start: i === 0 ? 0 : 0.08,
    };
  }
  return b
    ? {
        end: 1,
        move: lay({ seed: i, ...b }),
        start: 0.42 + 0.1 * (i - before),
      }
    : { end: 0.5, move: lift({ seed: i, ...(a as Stroke) }), start: 0 };
};

const isPaint = (stroke: Stroke | null): stroke is Stroke => stroke !== null;
const speck = (item: Dab): Dab => ({ ...item, pts: undefined, r: 0.1 });

/** `isLive`: the brush is already moving. */
export const passage = (a: Drawing, b: Drawing, isLive = false): Passage => {
  const strokes = Array.from(
    { length: Math.max(a.s.length, b.s.length) },
    (_, i) => strokeChange(a.s[i], b.s[i], { before: a.s.length, i, isLive })
  );
  const dabs = Array.from(
    { length: Math.max(a.d.length, b.d.length) },
    (_, i) =>
      dabChange(
        a.d[i] ?? { ...speck(a.d[0]), sx: 1, sy: 1 },
        b.d[i] ?? speck(b.d[0]),
        isLive
      )
  );
  const cutsBefore = (a.cut ?? []).map(lift);
  const cutsAfter = (b.cut ?? []).map(lay);
  return (h) => ({
    cut: [
      ...cutsBefore.map((move) => move(h / 0.4)),
      ...cutsAfter.map((move, i) => {
        const start = 0.62 + i * 0.12;
        return h < start ? null : move((h - start) / (1 - start));
      }),
    ].filter(isPaint),
    d: dabs.map((move) => move(h)),
    s: strokes
      .map(({ end, move, start }) => move((h - start) / (end - start)))
      .filter(isPaint),
    top: h < 0.45 ? a.top : b.top,
  });
};
