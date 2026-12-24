import { clamp, lerp } from "./math.ts";
import type { Point, Rib } from "./types.ts";

// Measuring and cutting strips of ribs.

export const lastOf = <T>(items: readonly T[]): T => items.at(-1) as T;
export const middleOf = (rib: Rib): Point => [
  (rib[0] + rib[2]) / 2,
  (rib[1] + rib[3]) / 2,
];
export const widthOf = (rib: Rib): number =>
  Math.hypot(rib[0] - rib[2], rib[1] - rib[3]);
export const mixRibs = (a: Rib, b: Rib, t: number): Rib => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
  lerp(a[3], b[3], t),
];
/** A rib around a middle, `nx, ny` away to the left of it. */
export const ribAround = (
  [x, y]: Point | readonly number[],
  nx: number,
  ny: number
): Rib => [x + nx, y + ny, x - nx, y - ny];

/** How far along the stroke each rib is. */
export const lengthsOf = (ribs: Rib[]): number[] => {
  const lengths = [0];
  for (let i = 1; i < ribs.length; i += 1) {
    const a = middleOf(ribs[i - 1]);
    const b = middleOf(ribs[i]);
    lengths.push(lengths[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  return lengths;
};

/** The rib `at` units along. */
export const ribAt = (ribs: Rib[], lengths: number[], at: number): Rib => {
  if (at <= 0) {
    return ribs[0];
  }
  let i = 1;
  while (i < lengths.length - 1 && lengths[i] < at) {
    i += 1;
  }
  return mixRibs(
    ribs[i - 1],
    ribs[i],
    clamp((at - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1))
  );
};

/** The stretch of a strip between two lengths. */
export const cutStrip = (ribs: Rib[], from: number, to: number): Rib[] => {
  const lengths = lengthsOf(ribs);
  const inner = ribs.filter(
    (_, i) => lengths[i] > from + 0.05 && lengths[i] < to - 0.05
  );
  return [ribAt(ribs, lengths, from), ...inner, ribAt(ribs, lengths, to)];
};

/** The same strip, painted from the other end. */
export const reversed = (ribs: Rib[]): Rib[] =>
  ribs.map((rib): Rib => [rib[2], rib[3], rib[0], rib[1]]).reverse();

export const resample = (ribs: Rib[], count: number): Rib[] => {
  const lengths = lengthsOf(ribs);
  return Array.from({ length: count }, (_, i) =>
    ribAt(ribs, lengths, (lastOf(lengths) * i) / (count - 1))
  );
};

/** Which way the brush goes at the start or at the end. */
export const headingOf = (ribs: Rib[], isEnd: boolean): Point => {
  const reach = Math.min(3, ribs.length - 1);
  const from = isEnd ? ribs.length - 1 - reach : 0;
  const a = middleOf(ribs[from]);
  const b = middleOf(ribs[from + reach]);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
};

/** Swaps the edges of a strip that was drawn right to left. */
export const upright = (ribs: Rib[]): Rib[] => {
  let sum = 0;
  for (let i = 1; i < ribs.length; i += 1) {
    const a = middleOf(ribs[i - 1]);
    const b = middleOf(ribs[i]);
    sum +=
      (b[1] - a[1]) * (ribs[i][2] - ribs[i][0]) +
      (b[0] - a[0]) * (ribs[i][1] - ribs[i][3]);
  }
  return sum < 0
    ? ribs.map((rib): Rib => [rib[2], rib[3], rib[0], rib[1]])
    : ribs;
};
