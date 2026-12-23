import type { DrawnPose } from "./field";
import { outlines } from "./field";
import type { Pt } from "./geometry";
import { box, toPolygon } from "./geometry";
import type { Issue } from "./schema";
import type { MarkSpec, Shape } from "./types";

/** What a mark must never look like: a face, a body part, somebody else's logo. */

interface Round {
  r: number;
  x: number;
  y: number;
}

const roundBites = (s: Extract<Shape, { kind: "notch" }>): Round[] => {
  const upright = s.edge === "e" || s.edge === "w";
  const x = s.edge === "e" ? s.x + s.w : s.x;
  const y = s.edge === "s" ? s.y + s.h : s.y;
  return s.bites
    .filter((bite) => bite.form === "round")
    .map((bite) =>
      upright
        ? { x, y: bite.at, r: bite.size / 2 }
        : { x: bite.at, y, r: bite.size / 2 }
    );
};

const roundsOf = (mark: MarkSpec): Round[] => {
  const rounds: Round[] = [];
  for (const { shape } of mark.parts) {
    if (shape.kind === "disc") {
      rounds.push({ x: shape.cx, y: shape.cy, r: shape.r });
    } else if (shape.kind === "notch") {
      rounds.push(...roundBites(shape));
    }
  }
  return rounds;
};

const areEyes = (a: Round, b: Round): boolean =>
  Math.abs(a.y - b.y) < 2.5 &&
  Math.abs(a.x - b.x) > a.r &&
  Math.max(a.r, b.r) / Math.min(a.r, b.r) < 1.6;

/** Two similar round things side by side, or a disc sitting in the middle of a ring. */
const faceIssues = (mark: MarkSpec): string[] => {
  const rounds = roundsOf(mark);
  const found: string[] = [];
  const eyes = rounds.some((a, i) =>
    rounds.slice(i + 1).some((b) => areEyes(a, b))
  );
  if (eyes) {
    found.push(
      "Two round shapes level with each other read as eyes. Step one of them."
    );
  }
  const ringed = mark.parts.some(
    ({ shape: s }) =>
      s.kind === "ring" &&
      s.to - s.from > 200 &&
      rounds.some((c) => Math.hypot(c.x - s.cx, c.y - s.cy) < s.r * 0.35)
  );
  if (ringed) {
    found.push("A disc in the middle of a ring reads as an eye.");
  }
  return found;
};

const areaOfPoly = (poly: Pt[]): number => {
  let sum = 0;
  let [px, py] = poly.at(-1) as Pt;
  for (const [x, y] of poly) {
    sum += px * y - x * py;
    [px, py] = [x, y];
  }
  return Math.abs(sum) / 2;
};

const middleOf = (poly: Pt[]): Pt => {
  const [x0, y0, x1, y1] = box(poly);
  return [(x0 + x1) / 2, (y0 + y1) / 2];
};

const ROUND_KINDS = new Set<Shape["kind"]>([
  "disc",
  "half",
  "quarter",
  "wedge",
  "ring",
  "crescent",
]);

/** Extent of `polys` along the direction `d`, measured from `from`. */
const extent = (polys: Pt[][], from: Pt, d: Pt): [number, number] => {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const [x, y] of polys.flat()) {
    const at = (x - from[0]) * d[0] + (y - from[1]) * d[1];
    lo = Math.min(lo, at);
    hi = Math.max(hi, at);
  }
  return [lo, hi];
};

/** Lobes may differ this much in area and still read as a pair. */
const PAIR_RATIO = 1.8;
/** A centred piece at least this much longer than wide reads as a bar. */
const BAR_RATIO = 1.15;

/** A bar standing centred between, and sticking out past, the pair `a` and `b`. */
const isBarBetween = (a: Pt[], b: Pt[], others: Pt[][]): boolean => {
  const areaA = areaOfPoly(a);
  const areaB = areaOfPoly(b);
  if (Math.max(areaA, areaB) / Math.min(areaA, areaB) > PAIR_RATIO) {
    return false;
  }
  const [ax, ay] = middleOf(a);
  const [bx, by] = middleOf(b);
  const apart = Math.hypot(bx - ax, by - ay);
  if (apart < 1) {
    return false;
  }
  const centre: Pt = [(ax + bx) / 2, (ay + by) / 2];
  const across: Pt = [(bx - ax) / apart, (by - ay) / apart];
  const along: Pt = [-across[1], across[0]];
  const pair = extent([a, b], centre, along);
  const pairWidth = extent([a, b], centre, across);
  const bar = others.filter((poly) => {
    const [lo, hi] = extent([poly], centre, across);
    const width = pairWidth[1] - pairWidth[0];
    return Math.abs(lo + hi) / 2 < width * 0.16 && hi - lo < width * 0.75;
  });
  if (!bar.length) {
    return false;
  }
  const [left, right] = extent(bar, centre, across);
  const [low, high] = extent(bar, centre, along);
  const past = Math.max(high - pair[1], pair[0] - low);
  return (
    (high - low) / (right - left) >= BAR_RATIO &&
    past > (pair[1] - pair[0]) * 0.3
  );
};

const POSES_SEEN: DrawnPose[] = ["rest", "end", "out", "mid"];

/**
 * The obscene silhouette: a long centred bar between two alike round lobes,
 * whichever way it is turned and in any pose the mark comes to rest in.
 */
const isLewd = (mark: MarkSpec): boolean => {
  const kinds = mark.parts.map((part) => ROUND_KINDS.has(part.shape.kind));
  return POSES_SEEN.some((pose) => {
    const polys = outlines(mark, pose);
    return polys.some((a, i) =>
      polys.some(
        (b, j) =>
          j > i &&
          kinds[i] &&
          kinds[j] &&
          isBarBetween(
            a,
            b,
            polys.filter((_, k) => k !== i && k !== j)
          )
      )
    );
  });
};

const RAD = Math.PI / 180;

/** An open ring with a bar reaching from its middle to the opening: G, e, or a power button. */
const isBarredRing = (mark: MarkSpec): boolean =>
  mark.parts.some(({ shape: ring }, index) => {
    if (ring.kind !== "ring" || ring.to - ring.from < 200) {
      return false;
    }
    const opening = ((ring.from + ring.to) / 2 + 180) * RAD;
    const d: Pt = [Math.cos(opening), Math.sin(opening)];
    return mark.parts.some(({ shape }, other) => {
      if (other === index || shape.kind === "disc") {
        return false;
      }
      const poly = toPolygon(shape);
      const [lo, hi] = extent([poly], [ring.cx, ring.cy], d);
      const [left, right] = extent([poly], [ring.cx, ring.cy], [-d[1], d[0]]);
      const reaches = hi > ring.hole * 0.7 && lo < ring.r;
      return reaches && left < ring.hole && right > -ring.hole;
    });
  });

const isPacMan = (mark: MarkSpec): boolean =>
  mark.parts.some(
    ({ shape }) => shape.kind === "wedge" && shape.to - shape.from >= 250
  );

const spread = (values: number[]): number =>
  Math.max(...values) - Math.min(...values);

/** Four like tiles in a square (a window), or four quarters round one point (a roundel). */
const isFourTiles = (mark: MarkSpec): boolean => {
  if (mark.parts.length !== 4) {
    return false;
  }
  const polys = mark.parts.map((part) => toPolygon(part.shape));
  const areas = polys.map(areaOfPoly);
  if (Math.max(...areas) / Math.min(...areas) > 1.25) {
    return false;
  }
  const middles = polys.map(middleOf);
  const cx = middles.reduce((sum, [x]) => sum + x, 0) / 4;
  const cy = middles.reduce((sum, [, y]) => sum + y, 0) / 4;
  const corners = new Set(middles.map(([x, y]) => `${x > cx}${y > cy}`));
  const reach = middles.map(([x, y]) => Math.hypot(x - cx, y - cy));
  return corners.size === 4 && spread(reach) < 2;
};

/** Two alike discs that touch or cross. */
const isTwinDiscs = (mark: MarkSpec): boolean => {
  const discs = roundsOf({
    ...mark,
    parts: mark.parts.filter((part) => part.shape.kind === "disc"),
  });
  return discs.some((a, i) =>
    discs
      .slice(i + 1)
      .some(
        (b) =>
          Math.hypot(a.x - b.x, a.y - b.y) < (a.r + b.r) * 1.25 &&
          Math.max(a.r, b.r) / Math.min(a.r, b.r) < 1.3
      )
  );
};

const BRANDS: [(mark: MarkSpec) => boolean, string][] = [
  [
    isBarredRing,
    "An open ring with a bar in its opening reads as the letter G or a power button, both known marks. Close the ring to a half or drop the bar.",
  ],
  [isPacMan, "A disc with a slice missing is a known game character."],
  [isFourTiles, "Four equal tiles round a centre is a known logo."],
  [isTwinDiscs, "Two equal discs side by side is a known logo."],
];

export const tasteIssues = (mark: MarkSpec): Issue[] => {
  const issues: Issue[] = faceIssues(mark).map((message) => ({
    rule: "face",
    message,
  }));
  if (isLewd(mark)) {
    issues.push({
      rule: "silhouette",
      message:
        "A long bar centred between two round shapes reads as something rude. Use a different silhouette, not a small change.",
    });
  }
  for (const [test, message] of BRANDS) {
    if (test(mark)) {
      issues.push({ rule: "brand", message });
    }
  }
  return issues;
};
