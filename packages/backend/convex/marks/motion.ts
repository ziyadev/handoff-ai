import { inradius, toPolygon } from "./geometry";
import type { MarkSpec, Part, Pose, State } from "./types";
/** One number per animatable thing. The same values drive WAAPI, the sampler and any native port. */
export interface V {
  crack: number;
  hollow: number;
  op: number;
  r: number;
  sx: number;
  sy: number;
  x: number;
  y: number;
}
export interface Key {
  at: number;
  v: V;
}
export interface Loop {
  keys: Key[];
  period: number;
}
export interface Target {
  loop?: Loop;
  v: V;
}
export interface Track {
  dur: number;
  keys: Key[];
  loop?: Loop;
  t0: number;
  to: V;
  wait: number;
}

/** Constant speed with the corners just taken off. No overshoot anywhere. */
export const EASE = [0.32, 0.08, 0.68, 0.92] as const;
export const EASE_CSS = `cubic-bezier(${EASE.join(",")})`;
export const TILT = 14;
/** Tone of the machine while it isn't the one that has to move. */
export const FADE = 0.28;
/** How far a waiting piece draws in with each breath. */
const BREATH = 0.86;
const KEYS = ["x", "y", "r", "sx", "sy", "op", "hollow", "crack"] as const;
const bez = (a: number, b: number, t: number): number =>
  3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
export const ease = (x: number): number => {
  if (x <= 0) {
    return 0;
  }
  if (x >= 1) {
    return 1;
  }
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 24; i += 1) {
    const m = (lo + hi) / 2;
    if (bez(EASE[0], EASE[2], m) < x) {
      lo = m;
    } else {
      hi = m;
    }
  }
  return bez(EASE[1], EASE[3], (lo + hi) / 2);
};
const mix = (a: V, b: V, t: number): V => {
  const o = {} as V;
  for (const k of KEYS) {
    o[k] = a[k] + (b[k] - a[k]) * t;
  }
  return o;
};
const same = (a: V, b: V): boolean =>
  KEYS.every((k) => Math.abs(a[k] - b[k]) < 1e-4);
const read = (keys: Key[], u: number): V => {
  for (let i = 1; i < keys.length; i += 1) {
    const a = keys[i - 1] as Key,
      b = keys[i] as Key;
    if (u <= b.at) {
      return mix(a.v, b.v, ease((u - a.at) / (b.at - a.at || 1)));
    }
  }
  return (keys.at(-1) as Key).v;
};
/** Where a part is at time t. Pure, so an interrupted move always starts from the truth. */
export const sample = (k: Track, t: number): V => {
  const d = t - k.t0;
  if (d < k.dur) {
    return read(k.keys, Math.max(0, d / k.dur));
  }
  if (!k.loop || d < k.dur + k.wait) {
    return k.to;
  }
  return read(
    k.loop.keys,
    ((d - k.dur - k.wait) % k.loop.period) / k.loop.period
  );
};

const full = (p: Pose = {}): Required<Pose> => ({
  x: 0,
  y: 0,
  rotate: 0,
  sx: 1,
  sy: 1,
  ...p,
});
const lerp = (a: Pose | undefined, b: Pose | undefined, t: number): Pose => {
  const p = full(a),
    q = full(b);
  return {
    x: p.x + (q.x - p.x) * t,
    y: p.y + (q.y - p.y) * t,
    rotate: p.rotate + (q.rotate - p.rotate) * t,
    sx: p.sx + (q.sx - p.sx) * t,
    sy: p.sy + (q.sy - p.sy) * t,
  };
};
export const poses = (
  p: Part
): { rest: Pose; end: Pose; mid: Pose; out: Pose; cycle: Pose[] } => {
  const rest = p.rest ?? {},
    end = p.end ?? rest;
  return {
    rest,
    end,
    mid: p.mid ?? lerp(rest, end, 0.5),
    out: p.out ?? rest,
    cycle: p.cycle ?? [end],
  };
};
const v = (p: Pose, k = 1, o: Partial<V> = {}): V => {
  const f = full(p);
  return {
    x: f.x * k,
    y: f.y * k,
    r: f.rotate,
    sx: f.sx,
    sy: f.sy,
    op: 1,
    hollow: 0,
    crack: 0,
    ...o,
  };
};

/** The working stroke: out along the stops, a hold, and the same way back. Nothing fades. */
const there = (rest: V, stops: V[], period: number): Loop => {
  const move = 0.32 / stops.length;
  const keys: Key[] = [{ at: 0, v: rest }];
  let at = 0.05;
  const add = (value: V): void => {
    keys.push({ at: Math.min(at, 1), v: value });
  };
  const leg = (value: V, hold: number): void => {
    at += move;
    add(value);
    at += hold;
    add(value);
  };
  add(rest);
  for (const [index, stop] of stops.entries()) {
    leg(stop, index === stops.length - 1 ? 0.15 : 0.02);
  }
  for (const stop of stops.slice(0, -1).reverse()) {
    leg(stop, 0.02);
  }
  at += move;
  add(rest);
  keys.push({ at: 1, v: rest });
  return { period, keys };
};
const loopOf = (period: number, ...k: [number, V][]): Loop => ({
  period,
  keys: k.map(([at, val]) => ({ at, v: val })),
});

/**
 * THE GRAMMAR. Every mark goes through this, which is why knowing one means knowing all.
 *                 piece solid        piece hollow
 *   machine lit   idle/working/done  thinking
 *   machine dim   question           waiting
 * Done is seated in the end pose. Error is jammed halfway, off the grid, with the piece broken in two. Paused is halfway with everything dim.
 */
export const target = (p: Part, state: State, k = 1): Target => {
  const { rest, end, mid, out, cycle } = poses(p),
    w = !!p.work,
    R = v(rest, k);
  switch (state) {
    case "idle":
      return { v: R };
    case "thinking": {
      const hollow = w ? 1 : 0,
        a = { ...R, hollow },
        b = v(lerp(rest, cycle[0], 0.24), k, { hollow });
      return same(a, b)
        ? { v: a }
        : {
            v: a,
            loop: loopOf(2400, [0, a], [0.42, b], [0.5, b], [0.92, a], [1, a]),
          };
    }
    case "working": {
      const s = cycle.map((c) => v(c, k));
      return s.every((q) => same(q, R))
        ? { v: R }
        : {
            v: R,
            loop: there(R, s, 2400 + 500 * (cycle.length - 1)),
          };
    }
    case "question": {
      if (!w) {
        return { v: v(out, k, { op: FADE }) };
      }
      const f = full(out),
        r = full(rest),
        a = v({ ...f, sx: f.sx * 1.1, sy: f.sy * 1.1 }, k);
      const dx = f.x - r.x,
        dy = f.y - r.y,
        l = Math.hypot(dx, dy),
        b = {
          ...a,
          x: a.x + (l ? dx / l : 0) * 1.2 * k,
          y: a.y + (l ? dy / l : -1) * 1.2 * k,
        };
      return {
        v: a,
        loop: loopOf(
          2600,
          [0, a],
          [0.08, b],
          [0.16, a],
          [0.24, b],
          [0.32, a],
          [1, a]
        ),
      };
    }
    case "waiting": {
      if (!w) {
        return { v: { ...R, op: FADE } };
      }
      const a = { ...R, hollow: 1 },
        b = { ...a, sx: a.sx * BREATH, sy: a.sy * BREATH };
      return {
        v: a,
        loop: loopOf(3600, [0, a], [0.4, b], [0.5, b], [0.9, a], [1, a]),
      };
    }
    case "done":
      return { v: v(end, k) };
    case "error":
      return { v: v(mid, k, { crack: w ? 1 : 0 }) };
    default:
      return { v: v(mid, k, { op: w ? 0.5 : FADE }) };
  }
};
/** The whole mark: off the grid means something is wrong. */
export const targetAll = (state: State): Target => {
  const a = v({ rotate: state === "error" ? TILT : 0 });
  if (state !== "error") {
    return { v: a };
  }
  const l = { ...a, r: TILT - 5 };
  return {
    v: a,
    loop: loopOf(
      2800,
      [0, a],
      [0.4, a],
      [0.44, l],
      [0.48, a],
      [0.52, l],
      [0.56, a],
      [1, a]
    ),
  };
};
const turn = (from: number, to: number): number =>
  from + ((((to - from + 180) % 360) + 360) % 360) - 180;
const route = (p: Part | null, a: V, b: V, k: number): V[] => {
  const kind = p?.route ?? "straight",
    dx = Math.abs(a.x - b.x) > 0.05,
    dy = Math.abs(a.y - b.y) > 0.05;
  if (kind === "straight" || !dy) {
    return [];
  }
  if (kind === "rail") {
    const c = (p?.clear ?? 0) * k,
      pts: V[] = [];
    if (a.x < c - 0.05) {
      pts.push({ ...b, x: c, y: a.y });
    }
    if (b.x < c - 0.05) {
      pts.push({ ...b, x: Math.max(c, a.x) });
    }
    return pts;
  }
  if (!dx) {
    return [];
  }
  return [kind === "climb" && b.y < a.y ? { ...b, x: a.x } : { ...b, y: a.y }];
};
const span = (a: V, b: V): number =>
  Math.hypot(a.x - b.x, a.y - b.y) +
  Math.abs(a.r - b.r) / 6 +
  (Math.abs(a.sx - b.sx) + Math.abs(a.sy - b.sy)) * 5;
export interface Move {
  dur: number;
  tracks: Track[];
}
/** From wherever everything is, to a state. All parts leave and arrive together. */
export const plan = (
  spec: MarkSpec,
  now: V[] | null,
  state: State,
  t0: number,
  o: { scale?: number; still?: boolean; wait?: number } = {}
): Move => {
  const k = o.scale ?? 1;
  // A still of "working" would look idle, so it is caught mid-stroke.
  const goals = [
    targetAll(state),
    ...spec.parts.map((p) => {
      const g = target(p, state, k);
      return o.still && state === "working" ? { v: v(poses(p).mid, k) } : g;
    }),
  ];
  const paths = goals.map((g, i) => {
    const from = now?.[i] ?? g.v,
      to = { ...g.v, r: turn(from.r, g.v.r) };
    const pts = [
      from,
      ...route(i ? (spec.parts[i - 1] as Part) : null, from, to, k),
      to,
    ];
    let len = 0;
    const at = pts.map((q, j) => {
      len += j ? span(pts[j - 1] as V, q) : 0;
      return len;
    });
    // Tone and form run evenly over the whole trip, whatever the corners do.
    const keys = pts.map((q, j) => {
      const u = len ? (at[j] as number) / len : j / (pts.length - 1),
        m = mix(from, to, u);
      return { at: u, v: { ...m, x: q.x, y: q.y } };
    });
    // Loops are written around the goal angle, so shift them by the same whole turns.
    const dr = to.r - g.v.r;
    const loop =
      g.loop && !o.still
        ? {
            period: g.loop.period,
            keys: g.loop.keys.map((q) => ({
              at: q.at,
              v: { ...q.v, r: q.v.r + dr },
            })),
          }
        : undefined;
    return { to, keys, loop, len, moved: !same(from, to) };
  });
  const far = Math.max(...paths.map((q) => q.len)) / k;
  const dur =
    now && !o.still && paths.some((q) => q.moved)
      ? Math.round(Math.min(450, 260 + far * 13))
      : 0;
  return {
    dur,
    tracks: paths.map((q) => ({
      t0,
      dur,
      keys: q.keys,
      loop: q.loop,
      wait: o.wait ?? 0,
      to: q.to,
    })),
  };
};
/** The break in a broken piece: a 60 degree cut through its middle. Half A moves this way, half B the other. */
export const CUT = { d: [0.5, -0.866] as const, n: [0.866, 0.5] as const };
export const split = (k: number): [number, number] => {
  const g = k < 1 ? 0.75 : 0.95,
    s = 0.8 * k;
  return [CUT.n[0] * g + CUT.d[0] * s, CUT.n[1] * g + CUT.d[1] * s];
};
/** Stroke widths that make the piece read as solid, and as a ring. The outer half is clipped away. */
export const wall = (p: Part, k = 1): { solid: number; thin: number } => {
  // Exactly twice the inner radius: any wider and a round piece opens a second hole from the middle.
  const r = p.shape.kind === "disc" ? p.shape.r : inradius(toPolygon(p.shape));
  return { solid: 2 * r, thin: Math.min(2 * (k < 1 ? 1.2 : 1.45), r * 1.25) };
};
