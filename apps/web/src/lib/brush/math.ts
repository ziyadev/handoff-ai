import type { Point } from "./types.ts";

export const clamp = (value: number, low = 0, high = 1): number =>
  Math.max(low, Math.min(high, value));
export const lerp = (a: number, b: number, t: number): number =>
  a + (b - a) * t;
export const ease = (t: number, power = 2.2): number => {
  const c = clamp(t);
  return c ** power / (c ** power + (1 - c) ** power);
};
export const wave = (u: number, offset = 0): number =>
  Math.sin(2 * Math.PI * (u + offset));
export const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** `[when, value, how sharply it eases]` */
type Keyframe<T> = [at: number, value: T, power?: number];

/** The span of the keyframes `u` is in, and how far along it is, eased. */
const spanAt = <T>(u: number, frames: Keyframe<T>[], power: number) => {
  if (u <= frames[0][0]) {
    return { from: frames[0][1], t: 0, to: frames[0][1] };
  }
  const index = frames.findIndex(([at]) => u <= at);
  if (index < 0) {
    const [, last] = frames.at(-1) as Keyframe<T>;
    return { from: last, t: 0, to: last };
  }
  const [start, from] = frames[index - 1];
  const [end, to, sharp] = frames[index];
  return {
    from,
    t: ease((u - start) / (end - start || 1), sharp ?? power),
    to,
  };
};

/** Keyframes with an eased move between each pair. */
export const key = (u: number, frames: Keyframe<number>[], power = 2) => {
  const { from, t, to } = spanAt(u, frames, power);
  return lerp(from, to, t);
};
/** `key` for places. */
export const keyPoint = (u: number, frames: Keyframe<Point>[]): Point => {
  const { from, t, to } = spanAt(u, frames, 2);
  return [lerp(from[0], to[0], t), lerp(from[1], to[1], t)];
};
