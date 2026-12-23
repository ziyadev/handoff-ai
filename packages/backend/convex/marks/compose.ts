import { LIBRARY } from "./library";
import { TEXT_MAX } from "./schema";
import type { Corner, MarkSpec, Part, Pose, Shape, Side } from "./types";
import { validate } from "./validate";

/** Always returns a good mark, with no model involved. Same name in, same mark out. */
type Rng = () => number;
const PRIME = 2_147_483_647;
const seeded = (text: string): Rng => {
  let state = 7;
  for (const char of text) {
    state = (state * 131 + (char.codePointAt(0) ?? 0)) % PRIME;
  }
  const next = (): number => {
    state = (state * 48_271) % PRIME;
    return state / PRIME;
  };
  state ||= 1;
  next();
  next();
  return next;
};
const pick = <T>(r: Rng, xs: readonly T[]): T =>
  xs[Math.floor(r() * xs.length)] as T;
const step = (r: Rng, lo: number, hi: number): number =>
  Math.min(hi, lo + Math.floor(r() * (hi - lo + 1)));
const block = (x: number, y: number, w: number, h: number): Shape => ({
  kind: "block",
  x,
  y,
  w,
  h,
});
const half = (cx: number, cy: number, r: number, face: Side): Shape => ({
  kind: "half",
  cx,
  cy,
  r,
  face,
});
const quarter = (cx: number, cy: number, r: number, dir: Corner): Shape => ({
  kind: "quarter",
  cx,
  cy,
  r,
  dir,
});
const ink = (shape: Shape, o: Partial<Part> = {}): Part => ({ shape, ...o });
const work = (shape: Shape, o: Partial<Part> = {}): Part => ({
  shape,
  work: true,
  ...o,
});
const p = (x: number, y = 0): Pose => ({ x, y });
/** A piece of a given size on a given floor line. All of these sit flat or balance. */
const piece = (r: Rng, cx: number, floor: number, w: number, tall = w): Shape =>
  pick(r, [
    () => block(cx - w / 2, floor - tall, w, tall),
    (): Shape => ({ kind: "disc", cx, cy: floor - w / 2, r: w / 2 }),
    (): Shape => ({
      kind: "triangle",
      x: cx - w / 2,
      y: floor - tall - 1,
      w,
      h: tall + 1,
      point: "n",
    }),
    () => half(cx, floor, w / 2, "n"),
  ])();
interface Mechanism {
  id: string;
  make: (r: Rng) => Part[];
  verb: string;
  why: string;
  words: string;
}
export const MECHANISMS: Mechanism[] = [
  {
    id: "seat",
    verb: "seats",
    why: "A piece hangs over its place, then settles in.",
    words: "install setup config fit complete onboard assemble",
    make: (r) => {
      const w = step(r, 9, 12),
        d = step(r, 7, 9),
        top = step(r, 9, 10),
        form = pick(r, ["square", "key"] as const),
        fl = form === "key" ? w - 5 : w;
      const pw = w - 2,
        base = form === "key" ? Math.max(3, fl - 1.4) : pw;
      const s: Shape =
        form === "key"
          ? { kind: "key", x: 12 - pw / 2, y: 2, w: pw, h: 6, base }
          : pick(r, [block(12 - pw / 2, 2, pw, 6), half(12, 2, pw / 2, "s")]);
      return [
        ink({
          kind: "notch",
          x: 2,
          y: top,
          w: 20,
          h: 22 - top,
          edge: "n",
          bites: [
            {
              at: 12,
              size: w,
              depth: d,
              form,
              ...(form === "key" && { floor: fl }),
            },
          ],
        }),
        work(s, { end: p(0, top - 2), out: p(0, -1) }),
      ];
    },
  },
  {
    id: "carry",
    verb: "carries",
    why: "The load crosses from one side to the other.",
    words: "move transfer deliver bring courier logistics ship travel",
    make: (r) => {
      const a = step(r, 11, 15),
        b = step(r, 11, 15),
        w = pick(r, [7, 8]);
      const cap = (x: number, y: number): Shape =>
        pick(r, [
          block(x, y, w, 22 - y),
          {
            kind: "cut",
            x,
            y,
            w,
            h: 22 - y,
            cut: 4,
            corner: x < 9 ? "sw" : "se",
          } as Shape,
        ]);
      return [
        ink(cap(2, a)),
        ink(cap(22 - w, b)),
        work(piece(r, 2 + w / 2, a - 1, 7), {
          end: p(20 - w, b - a),
          mid: p((20 - w) / 2, Math.min(0, b - a)),
          cycle: [p(20 - w, b - a)],
          route: b < a ? "climb" : "xy",
          out: p(0, -1.5),
        }),
      ];
    },
  },
  {
    id: "press",
    verb: "presses",
    why: "Weight comes down and the piece holds.",
    words: "stamp approve legal compliance seal print validate enforce policy",
    make: (r) => {
      const w = step(r, 10, 16),
        h = step(r, 5, 7),
        shape = pick(r, [
          block(12 - w / 2, 2, w, h),
          half(12, 7.5, 6.5, "n"),
          { kind: "key", x: 12 - w / 2, y: 2, w, h, base: w - 4 } as Shape,
        ]);
      const pw = step(r, 10, 13);
      return [
        ink(shape, { end: p(0, 4), out: p(0, -1) }),
        work(
          pick(r, [
            half(12, 18, pw / 2, "n"),
            block(12 - pw / 2, 12, pw, 6),
            {
              kind: "triangle",
              x: 12 - pw / 2,
              y: 11.5,
              w: pw,
              h: 6.5,
              point: "n",
            } as Shape,
          ]),
          { pivot: [12, 18], end: { sy: 0.65 }, out: p(0, -1) }
        ),
        ink(block(2, 19, 20, 3)),
      ];
    },
  },
  {
    id: "split",
    verb: "matches",
    why: "Two halves slide until the edge lines up.",
    words: "match pair compare recruit align partner diff reconcile",
    make: (r) => {
      const o = pick(r, [4, 5, 6]);
      const [a, b] = pick(r, [
        [quarter(11.5, 15, 9.5, "nw"), quarter(12.5, 5 + o, 9.5, "se")],
        [
          { kind: "triangle", x: 3, y: 2, w: 8.5, h: 14, point: "w" },
          { kind: "triangle", x: 12.5, y: 2 + o, w: 8.5, h: 14, point: "e" },
        ],
        [
          { kind: "ramp", x: 2.5, y: 2, w: 9, h: 14, corner: "se" },
          { kind: "ramp", x: 12.5, y: 2 + o, w: 9, h: 14, corner: "sw" },
        ],
        [half(11.5, 10, 8, "w"), block(12.5, 2 + o, 7, 16)],
      ] satisfies [Shape, Shape][]);
      return [
        ink(a, { end: p(0, o / 2) }),
        work(b, { end: p(0, -o / 2), out: p(1.5) }),
      ];
    },
  },
  {
    id: "swing",
    verb: "turns",
    why: "One arm swings round to the next mark.",
    words: "turn switch route change cycle rotate time watch",
    make: (r) => {
      const c = pick(r, ["half", "stairs", "arc"]);
      if (c === "arc") {
        return [
          ink({
            kind: "ring",
            cx: 12,
            cy: 16,
            r: 10,
            hole: 7,
            from: 180,
            to: 360,
          }),
          work(
            { kind: "triangle", x: 9, y: 10.5, w: 6, h: 9.5, point: "n" },
            {
              pivot: [12, 17],
              rest: { rotate: -40 },
              end: { rotate: 40 },
              out: { rotate: -40, y: 2 },
            }
          ),
        ];
      }
      const base =
        c === "half"
          ? half(12, 12.5, 9.5, "s")
          : block(2, 13, 20, step(r, 5, 9));
      const a = pick(r, [50, 60, 75]);
      return [
        ink(base),
        work(
          { kind: "wedge", cx: 12, cy: 11.5, r: 9.5, from: 180, to: 180 + a },
          { pivot: [12, 11.5], end: { rotate: 180 - a }, out: p(-1, -1) }
        ),
      ];
    },
  },
  {
    id: "rack",
    verb: "slides in",
    why: "The middle piece runs home between its neighbours.",
    words: "store archive file inventory warehouse library stock organize",
    make: (r) => {
      const w = step(r, 12, 15),
        h = 6,
        end = 22 - w - 2;
      const cap = (y: number, up: boolean): Shape =>
        pick(r, [
          block(2, y, w, h),
          {
            kind: "cut",
            x: 2,
            y,
            w,
            h,
            cut: 4,
            corner: up ? "ne" : "se",
          } as Shape,
          {
            kind: "ramp",
            x: 2,
            y,
            w: 18,
            h,
            corner: up ? "sw" : "nw",
          } as Shape,
        ]);
      return [
        ink(cap(2, true)),
        ink(cap(16, false)),
        work(
          pick(r, [
            block(22 - w, 9, w, h),
            { kind: "triangle", x: 22 - w, y: 9, w, h, point: "w" } as Shape,
          ]),
          { end: p(-end), out: p(1.5) }
        ),
      ];
    },
  },
  {
    id: "span",
    verb: "spans",
    why: "One piece comes down and joins two that stood apart.",
    words: "bridge connect relate community partner network liaison",
    make: (r) => {
      const w = pick(r, [5, 5.5, 6]);
      const top = step(r, 10, 12);
      const h = 22 - top;
      const [l, q] = pick(r, [
        [block(3, top, w, h), block(21 - w, top, w, h)],
        [
          { kind: "ramp", x: 2, y: top, w: 8.5, h, corner: "sw" },
          { kind: "ramp", x: 13.5, y: top, w: 8.5, h, corner: "se" },
        ],
        [quarter(2, 22, 9, "ne"), quarter(22, 22, 9, "nw")],
      ] satisfies [Shape, Shape][]);
      return [
        ink(l),
        ink(q),
        work(
          pick(r, [
            block(3, 2, 18, 5),
            half(12, 8, 7, "n"),
            { kind: "key", x: 3, y: 2, w: 18, h: 5, base: 11 } as Shape,
          ]),
          { end: p(0, 2.5), out: p(0, -1) }
        ),
      ];
    },
  },
  {
    id: "raise",
    verb: "raises",
    why: "It starts low and lifts to the top of the frame.",
    words: "raise grow fund boost lift launch promote market sales",
    make: (r) => {
      const w = pick(r, [5.5, 6]),
        side = pick(r, [
          (x: number): Shape => block(x, 9, w, 13),
          (x: number): Shape => ({
            kind: "cut",
            x,
            y: 7,
            w,
            h: 15,
            cut: 4,
            corner: x < 9 ? "nw" : "ne",
          }),
        ]);
      return [
        ink(side(2)),
        ink(side(22 - w)),
        work(piece(r, 12, 22, 20 - 2 * w - 2, 9), {
          end: p(0, -12),
          out: p(0, -14),
        }),
      ];
    },
  },
  {
    id: "level",
    verb: "weighs",
    why: "A beam tips from one side to the other.",
    words: "balance judge negotiate weigh ethics fair budget decide",
    make: (r) => {
      const t = pick(r, [10, 12, 14]),
        b = 3;
      return [
        ink(block(2, 11.5, 20, b), {
          pivot: [12, 13],
          rest: { rotate: t },
          end: { rotate: -t },
          out: { rotate: t },
        }),
        ink(
          pick(r, [
            half(12, 22, 5.5, "n"),
            block(9, 17, 6, 5),
            { kind: "key", x: 9, y: 17, w: 6, h: 5, base: 4 } as Shape,
          ])
        ),
        work(
          { kind: "disc", cx: 19, cy: 8.2, r: 3.2 },
          {
            end: p(-14),
            mid: p(-7, -0.8),
            cycle: [p(-7, -0.8), p(-14)],
            out: p(0, -3),
          }
        ),
      ].map((q, i) =>
        i === 0 ? { ...q, cycle: [{ rotate: 0 }, { rotate: -t }] } : q
      );
    },
  },
  {
    id: "corner",
    verb: "closes",
    why: "The missing corner comes back to the block.",
    words: "finish close resolve recover restore backup return",
    make: (r) => {
      const c = pick(r, [9, 9.5, 10]);
      return [
        ink({
          kind: "angle",
          x: 2,
          y: 2,
          w: 20,
          h: 20,
          t: 20 - c - 3,
          corner: "sw",
        }),
        work(
          pick(r, [
            quarter(12, 12, c - 1, "ne"),
            block(23 - c - 1, 2, c - 1, c - 1),
            {
              kind: "ramp",
              x: 23 - c - 1,
              y: 2,
              w: c - 1,
              h: c - 1,
              corner: "sw",
            } as Shape,
          ]),
          { end: p(-1.5, 1.5), out: p(1, -1) }
        ),
      ];
    },
  },
];
const NOT_WORD = /[^a-z0-9]+/gu;
const EDGE_DASH = /^-|-$/gu;
/** Id for a mark drawn for `name`. */
export const markSlug = (name: string): string =>
  name
    .toLowerCase()
    .replace(NOT_WORD, "-")
    .slice(0, TEXT_MAX.id)
    .replace(EDGE_DASH, "") || "agent";

const TRIES = 10;
/** Problems no fallback may have, however full the library is. */
const NEVER = new Set(["face", "silhouette", "brand"]);

/**
 * Draws a mark for an agent. `variant` gives another one for the same name.
 * Same arguments in, same mark out.
 */
export const compose = (
  name: string,
  description: string,
  taken: readonly MarkSpec[],
  variant = 0
): MarkSpec => {
  const r = seeded(`${name.trim().toLowerCase()}#${variant}`);
  const text = ` ${name} ${description} `.toLowerCase();
  // Best mechanism first, by the words people use. Ties fall to the seed.
  const order = MECHANISMS.map((mechanism) => ({
    mechanism,
    score:
      mechanism.words.split(" ").filter((word) => text.includes(` ${word}`))
        .length +
      r() * 0.9,
  })).sort((a, b) => b.score - a.score);
  let best: { issues: number; spec: MarkSpec } | null = null;
  for (const { mechanism } of order) {
    for (let i = 0; i < TRIES; i += 1) {
      const spec: MarkSpec = {
        id: markSlug(name),
        name: name.trim().slice(0, TEXT_MAX.name) || "Agent",
        verb: mechanism.verb,
        why: mechanism.why,
        tags: [mechanism.id],
        parts: mechanism.make(r),
        ...(r() > 0.6 && { mirror: true as const }),
      };
      const { issues, ok } = validate(spec, taken, true);
      if (ok) {
        return spec;
      }
      // With a very full library a near twin beats a broken drawing.
      const hard = issues.filter((issue) => issue.rule !== "distinct").length;
      const usable = !issues.some((issue) => NEVER.has(issue.rule));
      if (usable && (!best || hard < best.issues)) {
        best = { spec, issues: hard };
      }
    }
  }
  return best?.spec ?? (LIBRARY[0] as MarkSpec);
};
