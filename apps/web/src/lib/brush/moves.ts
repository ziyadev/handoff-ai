import { clamp, ease, lerp } from "./math.ts";
import {
  cutStrip,
  headingOf,
  lastOf,
  lengthsOf,
  middleOf,
  mixRibs,
  resample,
  reversed,
  ribAround,
  ribAt,
  widthOf,
} from "./ribs.ts";
import type { Point, Rib, Stroke } from "./types.ts";

// How one stroke becomes another: bent into place when they are close, else
// painted across by one brush that leaves its old place and lands in the new.

/** The stroke at `h` of the way, or null when there is no paint. */
export type Move = (h: number) => Stroke | null;

const { exp, hypot, max, min, PI, sin } = Math;
const TAUT = 6;

/** While it travels a stroke is one taut mark: its middle and width run smooth. */
const tautened = (ribs: Rib[], amount: number): Rib[] => {
  if (amount < 0.01) {
    return ribs;
  }
  const lengths = lengthsOf(ribs);
  const total = lastOf(lengths);
  if (total < 4) {
    return ribs;
  }
  const count = Math.ceil(total / 2.6);
  const step = total / count;
  const reach = Math.ceil((2.4 * TAUT) / step);
  const even = Array.from({ length: count + 1 }, (_, i) =>
    ribAt(ribs, lengths, (total * i) / count)
  );
  const middles = even.map(middleOf);
  const widths = even.map(widthOf);
  const weight = (offset: number) => exp(-(((offset * step) / TAUT) ** 2) / 2);
  const smooth = even.map((_, i) => {
    const near = min(reach, i, count - i);
    let sum = 0;
    let x = 0;
    let y = 0;
    for (let j = -near; j <= near; j += 1) {
      const w = weight(j);
      sum += w;
      x += w * middles[i + j][0];
      y += w * middles[i + j][1];
    }
    let widthSum = 0;
    let width = 0;
    for (let j = max(0, i - reach); j <= min(count, i + reach); j += 1) {
      const w = weight(j - i);
      widthSum += w;
      width += w * widths[j];
    }
    return { half: width / widthSum / 2, x: x / sum, y: y / sum };
  });
  return even.map((rib, i) => {
    const a = smooth[max(0, i - 2)];
    const b = smooth[min(count, i + 2)];
    const { half, x, y } = smooth[i];
    const length = hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = (-(b.y - a.y) / length) * half;
    const ny = ((b.x - a.x) / length) * half;
    return mixRibs(rib, ribAround([x, y], nx, ny), amount);
  });
};

/** Points to the left edge of a rib. */
const acrossOf = (rib: Rib): Point => {
  const width = widthOf(rib) || 1;
  return [(rib[0] - rib[2]) / width, (rib[1] - rib[3]) / width];
};

/** The flourish between two strokes. */
const joinOf = (a: Rib[], b: Rib[]): Rib[] => {
  const from = lastOf(a);
  const [to] = b;
  const p = middleOf(from);
  const q = middleOf(to);
  const u = headingOf(a, true);
  const v = headingOf(b, false);
  const far = hypot(q[0] - p[0], q[1] - p[1]);
  const pull = far * 1.1 + 4;
  const count = max(6, Math.ceil(far / 4) + 6);
  const at = (t: number): Point => {
    const t2 = t * t;
    const t3 = t2 * t;
    const axis = (i: 0 | 1) =>
      (2 * t3 - 3 * t2 + 1) * p[i] +
      (t3 - 2 * t2 + t) * pull * u[i] +
      (3 * t2 - 2 * t3) * q[i] +
      (t3 - t2) * pull * v[i];
    return [axis(0), axis(1)];
  };
  const fromWidth = widthOf(from);
  const toWidth = widthOf(to);
  const acrossFrom = acrossOf(from);
  const acrossTo = acrossOf(to);
  const ribs: Rib[] = [];
  for (let i = 1; i < count; i += 1) {
    const t = i / count;
    const ahead = at(min(1, t + 0.02));
    const behind = at(max(0, t - 0.02));
    const dx = ahead[0] - behind[0];
    const dy = ahead[1] - behind[1];
    const length = hypot(dx, dy) || 1;
    const normal: Point = [-dy / length, dx / length];
    const wa = clamp(1 - t * 4);
    const wb = clamp(1 - (1 - t) * 4);
    const start = fromWidth > 1 ? acrossFrom : normal;
    const end = toWidth > 1 ? acrossTo : normal;
    const half = max(
      2.4,
      (lerp(min(fromWidth, 24), min(toWidth, 24), t) / 2) *
        (1 - 0.52 * sin(PI * t))
    );
    const axis = (k: 0 | 1) =>
      (normal[k] * (1 - wa - wb) + start[k] * wa + end[k] * wb) * half;
    ribs.push(ribAround(at(t), axis(0), axis(1)));
  }
  return ribs;
};

/** What it costs the hand to go on from the end of `a` to the start of `b`. */
const turnCost = (a: Rib[], b: Rib[]): number => {
  const p = middleOf(lastOf(a));
  const q = middleOf(b[0]);
  const far = hypot(q[0] - p[0], q[1] - p[1]) || 1;
  const gx = (q[0] - p[0]) / far;
  const gy = (q[1] - p[1]) / far;
  const u = headingOf(a, true);
  const v = headingOf(b, false);
  return (
    far * 0.6 +
    (17 + 1100 / (far + 14)) *
      (2 - (u[0] * gx + u[1] * gy) - (v[0] * gx + v[1] * gy))
  );
};

/** The cheapest pair of ends to join. */
const bestJoin = (a: Stroke, b: Stroke, isLive: boolean) => {
  let best = { cost: Number.POSITIVE_INFINITY, flipA: false, flipB: false };
  for (const flipA of [false, true]) {
    for (const flipB of [false, true]) {
      const cost =
        turnCost(flipA ? reversed(a.r) : a.r, flipB ? reversed(b.r) : b.r) +
        (flipB ? 10 : 0) +
        (isLive && flipA ? 60 : 0);
      if (cost < best.cost) {
        best = { cost, flipA, flipB };
      }
    }
  }
  return best;
};

/** One brush travels from `a` to `b`. */
const flow = (a: Stroke, b: Stroke, isLive: boolean): Move => {
  const { flipA, flipB } = bestJoin(a, b, isLive);
  const from = flipA ? reversed(a.r) : a.r;
  const to = flipB ? reversed(b.r) : b.r;
  const fromLength = lastOf(lengthsOf(from));
  const toLength = lastOf(lengthsOf(to));
  const [ux, uy] = headingOf(to, true);
  const end = lastOf(to);
  const over = [1.8, 3.6, 5.4].map(
    (d): Rib => [
      end[0] + ux * d,
      end[1] + uy * d,
      end[2] + ux * d,
      end[3] + uy * d,
    ]
  );
  const line = [...from, ...joinOf(from, to), ...to];
  const total = lastOf(lengthsOf(line));
  const path = [...line, ...over];
  const widest = max(...path.map(widthOf));
  const back = headingOf(from, true);
  const limit = a.heel === 1 || b.heel === 1 ? 12 : 20;
  const pivot = b.heel ?? a.heel ?? 0.5;
  const [dryA, dryB] = [a.dry ?? 0, b.dry ?? 0];

  const bodyAt = (h: number, b0: number): Rib[] => {
    const f = isLive ? 1 - (1 - clamp(h / 0.72)) ** 2.1 : ease(h / 0.72, 1.9);
    const past = h > 0.6 ? 4.6 * sin(PI * clamp((h - 0.6) / 0.4)) : 0;
    const head = fromLength + (total - fromLength) * f + past;
    const tail = (total - toLength) * ease((h - 0.2) / 0.8, 1.8);
    const most = lerp(widest, limit, b0);
    const windUp = !isLive && h < 0.34 ? 2.4 * sin(PI * clamp(h / 0.34)) : 0;
    const ribs = cutStrip(path, tail, max(head, tail + 1));
    const lengths = lengthsOf(ribs);
    const length = lastOf(lengths) || 1;
    return ribs.map((rib, i) => {
      const s = lengths[i] / length;
      const width = widthOf(rib);
      const k =
        (width > most ? most / width : 1) *
        (1 - 0.13 * b0) *
        (1 - 0.5 * b0 * clamp((0.4 - s) / 0.4) ** 1.2) *
        (1 - 0.2 * b0 * clamp((s - 0.93) / 0.07));
      const x = lerp(rib[0], rib[2], pivot);
      const y = lerp(rib[1], rib[3], pivot);
      return [
        x + (rib[0] - x) * k - back[0] * windUp,
        y + (rib[1] - y) * k - back[1] * windUp,
        x + (rib[2] - x) * k - back[0] * windUp,
        y + (rib[3] - y) * k - back[1] * windUp,
      ];
    });
  };

  return (h) => {
    if (h <= 0) {
      return a;
    }
    if (h >= 1) {
      return b;
    }
    const b0 = sin(PI * h) ** 0.7;
    const leaving = 1 - ease(h * 1.5);
    const landing = flipB ? 0 : dryB * ease((h - 0.55) / 0.45);
    const landingTail = flipB ? dryB * ease((h - 0.55) / 0.45) : 0;
    return {
      dry: flipA ? landing : max(dryA * leaving, landing),
      r: tautened(bodyAt(h, b0), clamp(min(h * 5, (1 - h) * 4))),
      seed: a.seed,
      sk: lerp(a.sk ?? 0, b.sk ?? 0, h) + 0.2 * b0,
      tail: max(
        0.95 * b0 * clamp(1.25 - h),
        (flipA ? dryA : (a.tail ?? 0)) * leaving,
        landingTail
      ),
    };
  };
};

/** A stroke that is nearly in place bends there. */
const bend = (a: Stroke, b: Stroke): Move => {
  const count = max(24, a.r.length, b.r.length);
  const isAlike = a.r.length === b.r.length && a.r.length < 24;
  const from = isAlike ? a.r : resample(a.r, count);
  const to = isAlike ? b.r : resample(b.r, count);
  return (h) => {
    if (h <= 0) {
      return a;
    }
    if (h >= 1) {
      return b;
    }
    return {
      dry: lerp(a.dry ?? 0, b.dry ?? 0, ease(h)) + 0.25 * sin(PI * h),
      r: from.map((rib, i) => {
        const t = clamp((h - (0.3 * i) / from.length) / 0.7);
        const past = 0.12 * sin(PI * clamp((t - 0.55) / 0.45));
        return mixRibs(rib, to[i], ease(t) + past);
      }),
      seed: a.seed,
      tail: (a.tail ?? 0) * (1 - h),
    };
  };
};

/** Paints a new stroke. */
export const lay = (b: Stroke): Move => {
  const length = lastOf(lengthsOf(b.r));
  return (h) => {
    if (h >= 1) {
      return b;
    }
    const reach = length * (1 - (1 - clamp(h)) ** 2.2);
    return reach < 1.5
      ? null
      : {
          ...b,
          dry: (b.dry ?? 0) * ease((h - 0.6) / 0.4),
          r: cutStrip(b.r, 0, reach),
        };
  };
};

/** Takes a stroke away, from where it began. */
export const lift = (a: Stroke): Move => {
  const length = lastOf(lengthsOf(a.r));
  return (h) => {
    const gone = ease(h, 1.6);
    return h >= 1 || length * (1 - gone) < 2
      ? null
      : {
          ...a,
          r: cutStrip(a.r, length * gone, length),
          tail: 0.9 * clamp(h * 3),
        };
  };
};

const APART_SAMPLES = 12;
const apart = (a: Rib[], b: Rib[]): number => {
  const to = resample(b, APART_SAMPLES);
  let sum = 0;
  for (const [i, rib] of resample(a, APART_SAMPLES).entries()) {
    sum += max(
      hypot(rib[0] - to[i][0], rib[1] - to[i][1]),
      hypot(rib[2] - to[i][2], rib[3] - to[i][3])
    );
  }
  return sum / APART_SAMPLES;
};

export const change = (a: Stroke, b: Stroke, isLive: boolean): Move => {
  if (apart(a.r, b.r) < 15) {
    return bend(a, b);
  }
  const flipped = { ...b, r: reversed(b.r) };
  if (apart(a.r, flipped.r) < 12) {
    const move = bend(a, flipped);
    return (h) => (h >= 1 ? b : move(h));
  }
  return flow(a, b, isLive);
};
