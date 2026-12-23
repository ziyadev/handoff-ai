import { outlineOf } from "./contour";
import {
  bead,
  between,
  blend,
  centreOf,
  clamp,
  figure,
  frame,
  loop,
  MIDDLE,
  mix,
  outlineAt,
  pill,
  pivotOf,
  posed,
  posesOf,
  RAD,
  ROUND,
  ring,
  sliceOf,
  still,
} from "./figures";
import type { Pt } from "./geometry";
import { box, gap, toPolygon } from "./geometry";
import type { Act, Figure, Look } from "./morph";
import type { Tuning } from "./tuned";
import type { MarkSpec, Part, Pose, Shape, State } from "./types";

/**
 * THE CHOREOGRAPHY. Every state redraws the whole mark, from nothing but its
 * spec, so a mark a model drew a minute ago moves as richly as the built-in
 * ones:
 *
 *   thinking  parts fold into beads and open again, one after the other
 *   working   the piece runs its stroke, stretched; the machine leans in
 *   question  the machine bows flat, the piece swells and lifts
 *   waiting   the machine breaks up into dots, the piece opens into a ring
 *   done      everything closes round the piece, outer corners soften
 *   error     the biggest part and the piece snap in two
 *   paused    every part stands up as a bar
 */

interface Actor {
  area: number;
  bottom: number;
  centre: Pt;
  h: number;
  isRound: boolean;
  isWork: boolean;
  part: Part;
  w: number;
}

const actorOf = (part: Part): Actor => {
  const points = outlineAt(
    posed(part, posesOf(part).rest),
    toPolygon(part.shape)
  );
  const [x0, y0, x1, y1] = box(points);
  return {
    ...centreOf(points),
    bottom: y1,
    h: y1 - y0,
    isRound: ROUND.has(part.shape.kind),
    isWork: part.work === true,
    part,
    w: x1 - x0,
  };
};

const restOf = (cast: Actor[]): Figure[][] =>
  cast.map(({ part }) => [posed(part, posesOf(part).rest)]);

/** Trims a stretch of `length` from `start` to `wanted`, keeping `keep` (0 to 1 along it) in place. */
const trim = (
  start: number,
  length: number,
  wanted: number,
  keep: number
): [number, number] => {
  const next = Math.min(length, wanted);
  return [start + (length - next) * keep, next];
};

/** Just the bite of a notched part, and a little either side. */
const clipped = (s: Extract<Shape, { kind: "notch" }>): Shape => {
  const [bite] = s.bites as [(typeof s.bites)[number]];
  const isSide = s.edge === "e" || s.edge === "w";
  const start = isSide ? s.y : s.x;
  const length = isSide ? s.h : s.w;
  const from = Math.max(start, bite.at - bite.size / 2 - 1.8);
  const to = Math.min(start + length, bite.at + bite.size / 2 + 1.8);
  return isSide
    ? { ...s, y: from, h: to - from }
    : { ...s, x: from, w: to - from };
};

/** Beads a part of this size breaks up into. */
const beadsFor = (size: number): number => {
  if (size < 8) {
    return 1;
  }
  return size < 16 ? 2 : 3;
};

/** A part folded small, in its own way: bars get short, hands and brackets pull in, the rest become beads. */
const seedOf = (actor: Actor, centre: Pt): Figure => {
  const { area, isRound, part } = actor;
  const { rest } = posesOf(part);
  const s = part.shape;
  if (s.kind === "angle") {
    const arm = s.t + 2.5;
    const [x, w] = trim(s.x, s.w, arm, s.corner.includes("w") ? 0 : 1);
    const [y, h] = trim(s.y, s.h, arm, s.corner.includes("n") ? 0 : 1);
    return posed({ ...part, shape: { ...s, x, y, w, h } }, rest);
  }
  if (s.kind === "notch" && s.bites.length === 1) {
    return posed({ ...part, shape: clipped(s) }, rest, 0.86);
  }
  if (s.kind === "block" && Math.max(s.w, s.h) > 1.3 * Math.min(s.w, s.h)) {
    const isWide = s.w > s.h;
    const [x, w] = isWide ? trim(s.x, s.w, s.w * 0.42, 0.5) : [s.x, s.w];
    const [y, h] = isWide
      ? [s.y, s.h]
      : trim(s.y, s.h, s.h * 0.42, s.y + s.h > 20 ? 1 : 0.5);
    return posed(
      { ...part, pivot: pivotOf(part), shape: { ...s, x, y, w, h } },
      rest
    );
  }
  if (!isRound) {
    return posed(part, rest, 0.52);
  }
  return bead(centre, clamp(0.56 * Math.sqrt(area / Math.PI), 2.3, 3.8));
};

/** The piece hollowed out: a ring, or a frame when it is a straight-edged one. */
const hollowOf = (
  { area, isRound }: Actor,
  centre: Pt,
  scale: number,
  wall: number
): Figure => {
  const r = clamp(Math.sqrt(area / Math.PI) * scale, 3, 5.4);
  return isRound
    ? ring(centre, r, wall)
    : frame(centre, r * 1.85, r * 1.85, 1.2, wall);
};

const shifted = (item: Figure, [dx, dy]: Pt): Figure => {
  const [x, y] = item.at ?? item.pivot;
  return { ...item, at: [x + dx, y + dy] };
};

/** A quick outline, for measuring. */
const roughOf = (item: Figure): Pt[] => {
  const { form } = item;
  const isNamed = form.kind !== "free" && form.kind !== "pill";
  return outlineAt(
    item,
    isNamed
      ? toPolygon(form, 0.3)
      : outlineOf(form).filter((_, i, all) => all.length < 30 || i % 4 === 0)
  );
};

/** Pushes the later figures out of the way of the ones before, and centres the lot. */
const settle = (figures: Figure[], space: number): Figure[] => {
  const set: { item: Figure; rough: Pt[] }[] = [];
  for (const figureNow of figures) {
    let item = figureNow;
    let rough = roughOf(item);
    for (let i = 0; i < 24; i += 1) {
      const outline = rough;
      const hit = set.find((placed) => gap(outline, placed.rough) < space);
      if (!hit) {
        break;
      }
      const own = centreOf(rough).centre;
      const other = centreOf(hit.rough).centre;
      const far = Math.hypot(own[0] - other[0], own[1] - other[1]) || 1;
      const push: Pt = [
        ((own[0] - other[0]) / far) * 0.5,
        ((own[1] - other[1]) / far) * 0.5,
      ];
      item = shifted(item, push);
      rough = rough.map(([x, y]) => [x + push[0], y + push[1]]);
    }
    set.push({ item, rough });
  }
  const area = box(set.flatMap(({ rough }) => rough));
  return set.map(({ item }) =>
    shifted(item, [
      (12 - (area[0] + area[2]) / 2) * 0.8,
      (12 - (area[1] + area[3]) / 2) * 0.8,
    ])
  );
};

const WALL = 1.9;

const thinking = (cast: Actor[]): Act => {
  const looks = cast.map((open) => {
    // The piece comes last, so it is the one that makes room.
    const order = [...cast].sort(
      (a, b) =>
        Number(a.isWork) - Number(b.isWork) ||
        Number(b === open) - Number(a === open)
    );
    const figures = settle(
      order.map((actor): Figure => {
        const home = between(actor.centre, MIDDLE, 0.12);
        if (actor.isWork) {
          return actor === open
            ? hollowOf(
                actor,
                between(actor.centre, MIDDLE, 0.5),
                1.3,
                WALL + 0.3
              )
            : hollowOf(actor, home, 0.72, WALL - 0.2);
        }
        return actor === open
          ? posed(actor.part, posesOf(actor.part).rest, 0.94)
          : seedOf(actor, home);
      }),
      0.9
    );
    return cast.map((actor) => [figures[order.indexOf(actor)] as Figure]);
  });
  return loop(clamp(cast.length * 620, 1300, 1800), looks, { lag: 0.03 });
};

/** The piece on the move: longer along its way, thinner across. */
const runner = (actor: Actor, pose: Pose, from: Pt, to: Pt): Figure => {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const reach = Math.hypot(dx, dy);
  const isDisc = actor.part.shape.kind === "disc";
  const lean = (Math.abs(dx) - Math.abs(dy)) / reach;
  if (actor.isRound) {
    const pull = clamp(reach / 24, 0.15, 0.42) * (isDisc ? 1 : lean);
    const r = Math.sqrt(actor.area / Math.PI) * 0.98;
    return {
      ...bead(between(from, to, 0.5), r),
      sx: 1 + pull,
      sy: 1 / (1 + pull),
      // An ellipse looks the same after half a turn: keep it from spinning.
      turn: isDisc
        ? ((((Math.atan2(dy, dx) / RAD + 90) % 180) + 180) % 180) - 90
        : 0,
    };
  }
  const pull = clamp(reach / 30, 0.1, 0.3);
  return posed(actor.part, pose, [1 + pull * lean, 1 - pull * lean]);
};

/** A machine part in a pose, smaller or larger; what stands on the floor stays on it. */
const leaning = (actor: Actor, pose: Pose, scale: number): Figure => {
  const { bottom, centre, part } = actor;
  const lift = bottom > 20.5 ? (bottom - centre[1]) * (1 - scale) : 0;
  return posed(part, pose, scale, [0, lift]);
};

/** The corner a routed piece turns on its way from `a` to `b`, if it needs one. */
export const cornersOf = (part: Part, a: Pose, b: Pose): Pose[] => {
  const [ax, ay, bx, by] = [a.x ?? 0, a.y ?? 0, b.x ?? 0, b.y ?? 0];
  const { route = "straight" } = part;
  if (route === "straight" || Math.abs(ay - by) < 0.05) {
    return [];
  }
  if (route === "rail") {
    const clear = part.clear ?? 0;
    return [
      ...(ax < clear - 0.05 ? [{ ...b, x: clear, y: ay }] : []),
      ...(bx < clear - 0.05 ? [{ ...b, x: Math.max(clear, ax) }] : []),
    ];
  }
  if (Math.abs(ax - bx) < 0.05) {
    return [];
  }
  return [route === "climb" && by < ay ? { ...b, x: ax } : { ...b, y: ay }];
};

/** Every stop of a part's stroke, from rest to its last pose. */
export const strokeOf = (part: Part): Pose[] => {
  const { cycle, rest } = posesOf(part);
  let before = rest;
  return [
    rest,
    ...cycle.flatMap((pose) => {
      const corners = cornersOf(part, before, pose);
      before = pose;
      return [...corners, pose];
    }),
  ];
};

const working = (cast: Actor[]): Act => {
  const piece = cast.find((actor) => actor.isWork) as Actor;
  const inks = cast.filter((actor) => actor !== piece);
  const out = strokeOf(piece.part);
  const stops = [...out, ...out.slice(1, -1).reverse()];
  const inkStops = (actor: Actor): Pose[] => {
    const own = posesOf(actor.part);
    const way = out.map(
      (_, i) =>
        [own.rest, ...own.cycle][
          Math.round((i / (out.length - 1)) * own.cycle.length)
        ] as Pose
    );
    return [...way, ...way.slice(1, -1).reverse()];
  };
  const middles = stops.map(
    (pose) =>
      centreOf(outlineAt(posed(piece.part, pose), toPolygon(piece.part.shape)))
        .centre
  );
  const near = (actor: Actor, step: number): number => {
    const gaps = middles.map(([x, y]) =>
      Math.hypot(x - actor.centre[0], y - actor.centre[1])
    );
    const low = Math.min(...gaps);
    const high = Math.max(...gaps);
    if (high - low > 0.8) {
      return (high - (gaps[step] as number)) / (high - low);
    }
    // The piece stays put, so the parts around it take turns instead.
    const share = step / Math.max(1, stops.length - 1);
    return inks.indexOf(actor) % 2 ? share : 1 - share;
  };
  const looks: Figure[][][] = [];
  for (const [step, pose] of stops.entries()) {
    const next = (step + 1) % stops.length;
    const from = middles[step] as Pt;
    const to = middles[next] as Pt;
    const travels = Math.hypot(to[0] - from[0], to[1] - from[1]) > 2.5;
    looks.push(
      cast.map((actor) => [
        actor.isWork
          ? posed(actor.part, pose, 1.06)
          : leaning(
              actor,
              inkStops(actor)[step] as Pose,
              mix(0.72, 1, near(actor, step))
            ),
      ])
    );
    looks.push(
      cast.map((actor): Figure[] => {
        if (!actor.isWork) {
          const t = (near(actor, step) + near(actor, next)) / 2;
          const poses = inkStops(actor);
          const a = poses[step] as Pose;
          const b = poses[next] as Pose;
          return [leaning(actor, blend(a, b, 0.5), mix(0.8, 0.96, t))];
        }
        return [
          travels
            ? runner(actor, blend(pose, stops[next] as Pose, 0.5), from, to)
            : posed(
                actor.part,
                blend(pose, stops[next] as Pose, 0.5),
                [0.92, 1.1]
              ),
        ];
      })
    );
  }
  return {
    ...loop(1050 + stops.length * 130, looks, { lag: 0.035 }),
    still: 1,
  };
};

const FLOOR = 22;

/** Shapes that still read as themselves when pressed flat. The others become a slab. */
const BOWS = new Set<Shape["kind"]>([
  "cut",
  "disc",
  "half",
  "key",
  "notch",
  "quarter",
  "ramp",
  "stairs",
  "triangle",
]);
const isSlab = ({ part: { shape } }: Actor): boolean =>
  !BOWS.has(shape.kind) ||
  (shape.kind === "notch" && (shape.edge === "e" || shape.edge === "w"));

/** Presses a machine part flat on the floor, as itself where that still reads. */
const bowed = (
  actor: Actor,
  lift: number,
  { isOneSlab, slabs }: { isOneSlab: boolean; slabs: Actor[] }
): Figure => {
  const { bottom, centre, h, isRound, part, w } = actor;
  const { shape } = part;
  const wide = clamp(w * 0.85, 5.5, 16) * (1 + lift * 0.04);
  const x = clamp(centre[0], 2 + wide / 2, 22 - wide / 2);
  if (shape.kind === "wedge" && !isOneSlab) {
    const r = clamp(shape.r * 0.62, 5, 7);
    return figure(
      { kind: "half", cx: x, cy: FLOOR, r, face: "n" },
      { sx: 1 + lift * 0.05, sy: 1 - lift * 0.08 }
    );
  }
  if (shape.kind === "half" && shape.face !== "s" && !isOneSlab) {
    // Tips over onto its flat side.
    const scale = clamp(shape.r * 0.72, 4, 6) / shape.r;
    return {
      at: [x, FLOOR],
      form: shape,
      pivot: [shape.cx, shape.cy],
      sx: scale,
      sy: scale * (1 - lift * 0.06),
      turn: { e: -90, n: 0, w: 90 }[shape.face],
    };
  }
  if (!(isOneSlab || isSlab(actor))) {
    const low = (Math.min(h, 6) - lift * 0.4) / h;
    return posed(
      part,
      posesOf(part).rest,
      [wide / w, low],
      [x - centre[0], FLOOR - (centre[1] + (bottom - centre[1]) * low)]
    );
  }
  // Slabs that would overlap lie exactly on each other and become one.
  const same = slabs.filter(
    (other) =>
      isOneSlab ||
      Math.abs(other.centre[0] - centre[0]) < (other.w + w) * 0.85 * 0.5
  );
  const from = Math.min(...same.map((other) => other.centre[0] - other.w / 2));
  const to = Math.max(...same.map((other) => other.centre[0] + other.w / 2));
  const span = Math.min(18, to - from) * (0.9 + lift * 0.04);
  const long = same.length > 1 ? span : wide;
  const middle = same.length > 1 ? (from + to) / 2 : x;
  const tall = 3.8 - lift * 0.3;
  return pill(
    [middle, FLOOR - tall / 2],
    long,
    tall,
    isRound && !isOneSlab ? tall / 2 : 0.3
  );
};

const question = (cast: Actor[]): Act => {
  const inks = cast.filter((actor) => !actor.isWork);
  const piece = cast.find((actor) => actor.isWork) as Actor;
  // Mixed shapes in one place would pile up, and a tall piece must never
  // stand between two of anything: then the machine becomes one plain slab.
  const isPiled = inks.some((a, i) =>
    inks.some(
      (b, j) =>
        j > i &&
        a.part.shape.kind !== b.part.shape.kind &&
        Math.abs(a.centre[0] - b.centre[0]) < (a.w + b.w) * 0.34
    )
  );
  const isOneSlab = inks.length > 1 && (isPiled || piece.h > piece.w * 1.1);
  const slabs = isOneSlab ? inks : inks.filter(isSlab);
  const lookAt = (lift: number): Figure[][] =>
    cast.map((actor): Figure[] => {
      const { area, centre, h, part, w } = actor;
      if (!actor.isWork) {
        return [bowed(actor, lift, { isOneSlab, slabs })];
      }
      const grow = clamp(Math.sqrt(78 / area), 1, 1.7);
      const kx = Math.min(grow, Math.max(14 / w, 0.95));
      const ky = Math.min(clamp(78 / (area * kx), 1, 1.7), 12.5 / h);
      return [
        posed(
          part,
          posesOf(part).rest,
          [kx * (1 - lift * 0.02), ky * (1 + lift * 0.035)],
          [
            mix(centre[0], 12, 0.6) - centre[0],
            15.2 - (h * ky) / 2 - lift - centre[1],
          ]
        ),
      ];
    });
  return loop(1900, [lookAt(0), lookAt(1)], { lag: 0.05 });
};

const along = (count: number, from: Pt, to: Pt): Pt[] =>
  Array.from({ length: count }, (_, i) =>
    between(from, to, count > 1 ? i / (count - 1) : 0.5)
  );

/** A few points that sketch a shape: where its dots go when it breaks up. */
const bonesOf = (shape: Shape, most: number): Pt[] => {
  const INSET = 2;
  if (shape.kind === "ring") {
    const middle = (shape.r + shape.hole) / 2;
    return along(3, [shape.from + 14, 0], [shape.to - 14, 0]).map(
      ([degrees]): Pt => [
        shape.cx + middle * Math.cos(degrees * RAD),
        shape.cy + middle * Math.sin(degrees * RAD),
      ]
    );
  }
  const points = toPolygon(shape);
  const [x0, y0, x1, y1] = box(points);
  const [left, top, right, bottom] = [
    x0 + INSET,
    y0 + INSET,
    x1 - INSET,
    y1 - INSET,
  ];
  if (shape.kind === "notch") {
    const sides: Record<typeof shape.edge, [Pt, Pt]> = {
      n: [
        [left, bottom],
        [right, bottom],
      ],
      s: [
        [left, top],
        [right, top],
      ],
      e: [
        [left, top],
        [left, bottom],
      ],
      w: [
        [right, top],
        [right, bottom],
      ],
    };
    return along(3, ...sides[shape.edge]);
  }
  if (shape.kind === "angle") {
    const x = shape.corner.includes("w") ? left : right;
    const y = shape.corner.includes("n") ? top : bottom;
    return [
      [x, y1 + y0 - y],
      [x, y],
      [x1 + x0 - x, y],
    ];
  }
  const isLong = Math.max(x1 - x0, y1 - y0) > 1.5 * Math.min(x1 - x0, y1 - y0);
  if (isLong || most < 3) {
    const { centre } = centreOf(points);
    const count = Math.min(most, Math.max(x1 - x0, y1 - y0) > 12 ? 3 : 2);
    return x1 - x0 > y1 - y0 || !isLong
      ? along(
          count,
          [left, isLong ? centre[1] : bottom],
          [right, isLong ? centre[1] : bottom]
        )
      : along(count, [centre[0], top], [centre[0], bottom]);
  }
  // Three corners of a compact shape: the ones farthest from its middle.
  const { centre } = centreOf(points);
  const reach = Math.min(x1 - x0, y1 - y0) / 2 - 1;
  const start = [...points].sort(
    (a, b) =>
      Math.hypot(b[0] - centre[0], b[1] - centre[1]) -
      Math.hypot(a[0] - centre[0], a[1] - centre[1])
  )[0] as Pt;
  const angle = Math.atan2(start[1] - centre[1], start[0] - centre[0]);
  return [0, 1, 2].map((i): Pt => {
    const turn = angle + (i * 2 * Math.PI) / 3;
    return [
      centre[0] + reach * Math.cos(turn),
      centre[1] + reach * Math.sin(turn),
    ];
  });
};

const DOT = 1.75;

const waiting = (cast: Actor[]): Act => {
  const piece = cast.find((actor) => actor.isWork) as Actor;
  const first = hollowOf(
    { ...piece, area: Math.min(piece.area, 44) },
    between(piece.centre, MIDDLE, 0.4),
    1.1,
    2
  );
  const inks = cast.filter((actor) => !actor.isWork);
  const dots = inks.map((actor) => {
    const { rest } = posesOf(actor.part);
    const { shape } = actor.part;
    const size = Math.max(actor.w, actor.h);
    const wanted = beadsFor(size);
    const count =
      inks.length === 1 ? 3 : Math.max(1, wanted - (inks.length > 2 ? 1 : 0));
    const kept =
      count === 1 ? [centreOf(toPolygon(shape)).centre] : bonesOf(shape, count);
    return outlineAt(posed(actor.part, rest), kept).map((point) =>
      bead(point, DOT)
    );
  });
  // The ring keeps its place and the dots make room for it.
  const [ringNow, ...set] = settle([first, ...dots.flat()], 1.5);
  const hub = ringNow as Figure;
  const looks = [0, 1, 2].map((step) => {
    let next = 0;
    const own = new Map(
      inks.map((actor, i) => [
        actor,
        (dots[i] as Figure[]).map((): Figure => {
          const item = set[next] as Figure;
          const isUp = next % 3 === step;
          next += 1;
          return { ...item, sx: isUp ? 1.42 : 1, sy: isUp ? 1.42 : 1 };
        }),
      ])
    );
    const swell = [1.08, 0.97, 1][step] as number;
    return cast.map(
      (actor) => own.get(actor) ?? [{ ...hub, sx: swell, sy: swell }]
    );
  });
  return loop(1700, looks, { lag: 0 });
};

/** Softens the convex corners of an outline that lie near a corner of `area`. */
const soften = (
  points: Pt[],
  [x0, y0, x1, y1]: [number, number, number, number],
  most: number
): Pt[] => {
  const corners: Pt[] = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  return points.flatMap((p, i): Pt[] => {
    const a = points.at(i - 1) as Pt;
    const b = points[(i + 1) % points.length] as Pt;
    const before: Pt = [a[0] - p[0], a[1] - p[1]];
    const after: Pt = [b[0] - p[0], b[1] - p[1]];
    const la = Math.hypot(...before);
    const lb = Math.hypot(...after);
    const cross = before[0] * after[1] - before[1] * after[0];
    const isCorner = cross / (la * lb) < -0.5 && Math.min(la, lb) > 4.4;
    const r = Math.min(most, Math.min(la, lb) * 0.42);
    const isOuter = corners.some(
      (corner) => Math.hypot(corner[0] - p[0], corner[1] - p[1]) < 3.5
    );
    if (!(isCorner && isOuter)) {
      return [p];
    }
    const start: Pt = [
      p[0] + (before[0] / la) * r,
      p[1] + (before[1] / la) * r,
    ];
    const end: Pt = [p[0] + (after[0] / lb) * r, p[1] + (after[1] / lb) * r];
    return Array.from({ length: 25 }, (_, j): Pt => {
      const angle = (j / 24) * (Math.PI / 2);
      const s = 1 - Math.sin(angle);
      const c = 1 - Math.cos(angle);
      return [
        p[0] + (start[0] - p[0]) * s + (end[0] - p[0]) * c,
        p[1] + (start[1] - p[1]) * s + (end[1] - p[1]) * c,
      ];
    });
  });
};

/** The other way round: from the grid back to the form's own points. */
const placeBack = (item: Figure, points: Pt[]): Pt[] => {
  const { pivot, at = pivot, turn = 0, sx = 1, sy = 1 } = item;
  const cos = Math.cos(turn * RAD);
  const sin = Math.sin(turn * RAD);
  return points.map(([x, y]) => {
    const dx = x - at[0];
    const dy = y - at[1];
    return [
      pivot[0] + (dx * cos + dy * sin) / sx,
      pivot[1] + (dy * cos - dx * sin) / sy,
    ];
  });
};

const TOUCH = 0.5;

const done = (cast: Actor[]): Act => {
  const piece = cast.find((actor) => actor.isWork) as Actor;
  const shapes = cast.map(({ part }) => {
    const item = posed(part, posesOf(part).end);
    return {
      by: [0, 0] as Pt,
      item,
      points: outlineAt(item),
      rough: outlineAt(item, toPolygon(part.shape)),
    };
  });
  const core = shapes[cast.indexOf(piece)] as (typeof shapes)[number];
  const heart = centreOf(core.rough).centre;
  // Close every ink part in on the piece until it just clears.
  for (const [i, shape] of shapes.entries()) {
    if (shape === core) {
      continue;
    }
    const { centre } = centreOf(shape.rough);
    const far = Math.hypot(heart[0] - centre[0], heart[1] - centre[1]);
    if (far < 0.5) {
      continue;
    }
    const way: Pt = [
      (heart[0] - centre[0]) / far,
      (heart[1] - centre[1]) / far,
    ];
    const moved = (reach: number): Pt[] =>
      shape.rough.map(([x, y]) => [x + way[0] * reach, y + way[1] * reach]);
    let by = 0;
    while (by < 4 && gap(moved(by + 0.25), core.rough) > TOUCH) {
      by += 0.25;
    }
    shapes[i] = {
      ...shape,
      by: [way[0] * by, way[1] * by],
      points: shape.points.map(([x, y]) => [x + way[0] * by, y + way[1] * by]),
    };
  }
  const area = box(shapes.flatMap(({ points }) => points));
  const shift: Pt = [
    12 - (area[0] + area[2]) / 2,
    12 - (area[1] + area[3]) / 2,
  ];
  const parts = shapes.map(({ by, item, points }): Figure[] => {
    const [x, y] = item.at as Pt;
    const at: Pt = [x + by[0], y + by[1]];
    const local = placeBack({ ...item, at }, soften(points, area, 3.4));
    return [
      {
        ...item,
        at: [at[0] + shift[0], at[1] + shift[1]],
        form: { kind: "free", points: local },
        isCut: true,
      },
    ];
  });
  return { ...still(parts), arrival: "pop" };
};

/** Slants to try, so that a cut goes clean through once and leaves two real halves. */
const SLANTS = [0, 14, -14, 28, -28, 45, -45, 70, 90];

const cleanCut = (points: Pt[], middle: Pt, wanted: number): number => {
  const slant = SLANTS.find((extra) => {
    const angle = (wanted + extra) * RAD;
    const normal: Pt = [Math.cos(angle), Math.sin(angle)];
    const side = ([x, y]: Pt): boolean =>
      (x - middle[0]) * normal[0] + (y - middle[1]) * normal[1] >= 0;
    const crossings = points.filter(
      (p, i) => side(p) !== side(points[(i + 1) % points.length] as Pt)
    ).length;
    const half = Math.abs(centreOf(sliceOf(points, middle, normal)).area);
    const share = half / centreOf(points).area;
    return crossings === 2 && share > 0.3 && share < 0.7;
  });
  return wanted + (slant ?? 0);
};

/** A figure snapped in two along a slanted line. */
export const snap = (
  item: Figure,
  degrees: number,
  apart: number,
  turn: number
): Figure[] => {
  const points = outlineOf(item.form);
  const { centre } = centreOf(points);
  const cut = cleanCut(points, centre, degrees - (item.turn ?? 0)) * RAD;
  const normal: Pt = [Math.cos(cut), Math.sin(cut)];
  const lean = cut + (item.turn ?? 0) * RAD;
  const away: Pt = [Math.cos(lean), Math.sin(lean)];
  return ([1, -1] as const).map((side) => {
    const half = sliceOf(points, centre, [normal[0] * side, normal[1] * side]);
    const middle = centreOf(half).centre;
    const [[x, y]] = outlineAt(item, [middle]) as [Pt];
    return {
      ...item,
      at: [
        x + (away[0] - away[1] * 0.6) * side * apart,
        y + (away[1] + away[0] * 0.6) * side * apart,
      ],
      form: { kind: "free", points: half },
      isCut: true,
      pivot: middle,
      turn: (item.turn ?? 0) + turn * side,
    };
  });
};

/** The cut goes across the long way of a part, on a slant. */
const breakOf = ({ h, w }: Actor): number => (h > w * 1.15 ? 68 : 20);

const error = (cast: Actor[]): Act => {
  const inks = cast.filter((actor) => !actor.isWork);
  const [biggest] = inks.sort((a, b) => b.area - a.area);
  const parts = cast.map((actor, i): Figure[] => {
    const { rest } = posesOf(actor.part);
    // Everything is thrown a little off its place, away from the middle.
    const away: Pt = [
      (actor.centre[0] - 12) * 0.1,
      (actor.centre[1] - 12) * 0.1,
    ];
    if (actor.isWork) {
      const item = posed(actor.part, rest, 0.9, away);
      return snap(item, -breakOf(actor), 0.75, 9);
    }
    const item = posed(actor.part, rest, 0.88, away);
    return actor === biggest
      ? snap(item, breakOf(actor), 0.8, -8)
      : [{ ...item, turn: (item.turn ?? 0) + (i % 2 ? 11 : -11) }];
  });
  const order = [
    ...parts.filter((_, i) => cast[i]?.isWork),
    ...parts.filter((_, i) => !cast[i]?.isWork),
  ];
  const settled = settle(order.flat(), 0.45);
  const spread = new Map(
    order.map((own) => [own, settled.splice(0, own.length)])
  );
  return {
    ...still(parts.map((own) => spread.get(own) as Figure[])),
    arrival: "shake",
  };
};

const paused = (cast: Actor[]): Act => {
  const row = [...cast].sort((a, b) => a.centre[0] - b.centre[0]);
  const wide = row.length > 3 ? 3.2 : 4;
  const apart = wide + 2.2;
  return still(
    cast.map((actor) => {
      const x = 12 + (row.indexOf(actor) - (row.length - 1) / 2) * apart;
      const tall = clamp(5 + actor.area / 9, 8, 17);
      return [pill([x, 12], wide, tall, actor.isRound ? wide / 2 : 0.3)];
    }),
    0.35,
    0.6
  );
};

/** What the mark does now and then while nothing happens. */
export const gestureOf = (mark: MarkSpec): Look => ({
  ink: 1,
  parts: mark.parts.map((part) => {
    const { out, rest } = posesOf(part);
    return [
      part.work
        ? posed(part, blend(rest, out, 0.45), 1.08)
        : posed(part, rest, [0.95, 0.95]),
    ];
  }),
  work: 1,
});

const PLAY: Record<State, (cast: Actor[]) => Act> = {
  done,
  error,
  idle: (cast) => still(restOf(cast)),
  paused,
  question,
  thinking,
  waiting,
  working,
};

/** What a mark does in a state. */
export const actOf = (mark: MarkSpec, state: State, tuning?: Tuning): Act =>
  tuning?.[state]?.(mark.parts) ?? PLAY[state](mark.parts.map(actorOf));
