import type { Bite, Corner, MarkSpec, Part, Pose, Shape, Side } from "./types";

const B = (x: number, y: number, w: number, h: number): Shape => ({
  kind: "block",
  x,
  y,
  w,
  h,
});
const D = (cx: number, cy: number, r: number): Shape => ({
  kind: "disc",
  cx,
  cy,
  r,
});
const H = (cx: number, cy: number, r: number, face: Side): Shape => ({
  kind: "half",
  cx,
  cy,
  r,
  face,
});
const Q = (cx: number, cy: number, r: number, dir: Corner): Shape => ({
  kind: "quarter",
  cx,
  cy,
  r,
  dir,
});
const N = (
  x: number,
  y: number,
  w: number,
  h: number,
  edge: Side,
  ...bites: Bite[]
): Shape => ({ kind: "notch", x, y, w, h, edge, bites });
const T = (x: number, y: number, w: number, h: number, point: Side): Shape => ({
  kind: "triangle",
  x,
  y,
  w,
  h,
  point,
});
const ink = (shape: Shape, o: Partial<Part> = {}): Part => ({ shape, ...o });
const work = (shape: Shape, o: Partial<Part> = {}): Part => ({
  shape,
  work: true,
  ...o,
});
const p = (x: number, y = 0): Pose => ({ x, y });
const mark = (
  id: string,
  name: string,
  verb: string,
  why: string,
  tags: string,
  parts: Part[],
  small?: Shape[]
): MarkSpec => ({
  id,
  name,
  verb,
  why,
  tags: tags.split(" "),
  parts,
  ...(small && { small }),
});

export const CAST: MarkSpec[] = [
  mark(
    "handoff",
    "Handoff",
    "passes",
    "The ball leaves one hand and lands in the other. The pair stands as an H.",
    "lead orchestrator coordinate delegate manager",
    [
      ink(N(2, 2, 6, 20, "e", { at: 8, size: 9.3, depth: 4.1, form: "round" })),
      ink(
        N(16, 2, 6, 20, "w", { at: 16, size: 9.3, depth: 4.1, form: "round" })
      ),
      work(D(8.6, 8, 3.7), { end: p(6.8, 8), out: p(3.4, 0) }),
    ],
    [
      N(1, 1, 4, 14, "e", { at: 5.5, size: 7, depth: 3, form: "round" }),
      N(11, 1, 4, 14, "w", { at: 10.5, size: 7, depth: 3, form: "round" }),
      D(5.5, 5.5, 2.5),
    ]
  ),
  mark(
    "investigator",
    "Investigator",
    "sweeps",
    "A beam swings over the floor until it lands on the thing.",
    "debug cause trace incident root find",
    [
      ink(
        { kind: "wedge", cx: 12, cy: 2, r: 12.8, from: 90, to: 150 },
        { pivot: [12, 2], end: { rotate: -50 } }
      ),
      work(D(18.1, 18.3, 3.5), { out: p(0, -4) }),
    ],
    [
      { kind: "wedge", cx: 8, cy: 1, r: 8.5, from: 90, to: 150 },
      D(12, 12.5, 2.5),
    ]
  ),
  mark(
    "fixer",
    "Fixer",
    "slots in",
    "A keystone hangs over its gap, then drops flush.",
    "code change repair patch bug engineer",
    [
      ink(
        N(2, 9, 20, 13, "n", {
          at: 12,
          size: 12,
          depth: 8,
          form: "key",
          floor: 6,
        })
      ),
      work(
        { kind: "key", x: 7, y: 2, w: 10, h: 7, base: 4.6 },
        { end: p(0, 7), out: p(0, -1) }
      ),
    ],
    [
      N(1, 6, 14, 9, "n", { at: 8, size: 8, depth: 5, form: "key", floor: 4 }),
      { kind: "key", x: 5, y: 1, w: 6, h: 4, base: 2.8 },
    ]
  ),
  mark(
    "reviewer",
    "Reviewer",
    "compares",
    "Two halves of one disc, slid against each other until they agree.",
    "review critique read compare approve",
    [
      ink(H(11.5, 10, 8, "w"), { end: p(0, 2) }),
      work(H(12.5, 14, 8, "e"), { end: p(0, -2), out: p(1.5) }),
    ],
    [H(7, 6.5, 5.5, "w"), H(8, 9.5, 5.5, "e")]
  ),
  mark(
    "security",
    "Security",
    "clamps",
    "Two brackets close on what they protect.",
    "protect guard secrets auth vulnerability permission",
    [
      ink(
        { kind: "angle", x: 2, y: 2, w: 17.5, h: 17.5, t: 5, corner: "nw" },
        { end: p(1, 1), out: p(-0.5, -0.5) }
      ),
      ink(
        { kind: "angle", x: 10, y: 10, w: 12, h: 12, t: 5, corner: "se" },
        { end: p(-1, -1), out: p(0.5, 0.5) }
      ),
      work(D(12, 12, 3.2)),
    ],
    [
      { kind: "angle", x: 1, y: 1, w: 12, h: 12, t: 3, corner: "nw" },
      { kind: "angle", x: 7, y: 7, w: 8, h: 8, t: 3, corner: "se" },
      D(8, 8, 2.5),
    ]
  ),
  mark(
    "release",
    "Release",
    "lets go",
    "A ball at the top of a ramp, let go to roll to the bottom.",
    "ship deploy publish launch rollout",
    [
      ink({ kind: "ramp", x: 2, y: 9, w: 20, h: 13, corner: "sw" }),
      work(D(7, 6.9, 3.6), {
        end: p(11.5, 7.5),
        out: p(2, -1.2),
      }),
    ],
    [{ kind: "ramp", x: 1, y: 6, w: 14, h: 9, corner: "sw" }, D(4.5, 4, 2.5)]
  ),
  mark(
    "qa",
    "QA",
    "presses",
    "A press comes down on the dome and the dome pushes back.",
    "quality test break stress check",
    [
      ink(B(5, 2, 14, 6), { end: p(0, 4), out: p(0, -1) }),
      work(H(12, 18, 7, "n"), {
        pivot: [12, 18],
        end: { sy: 0.7 },
        out: p(0, -1),
      }),
      ink(B(2, 19, 20, 3)),
    ],
    [B(3, 1, 10, 4), H(8, 12, 4.5, "n"), B(1, 13, 14, 2)]
  ),
  mark(
    "tests",
    "Test writer",
    "fits the slots",
    "Slots are cut first. The key has to fit each one.",
    "unit coverage cases spec tdd",
    [
      ink(
        N(
          2,
          2,
          11,
          20,
          "e",
          { at: 7.5, size: 6, depth: 5.5, form: "square" },
          { at: 16.5, size: 6, depth: 5.5, form: "square" }
        )
      ),
      work(B(8.5, 5.5, 10.5, 4), {
        end: p(0, 9),
        mid: p(5, 4.5),
        out: p(5),
        cycle: [p(5), p(5, 9), p(0, 9)],
        route: "rail",
        clear: 5,
      }),
    ],
    [
      N(
        1,
        1,
        8,
        14,
        "e",
        { at: 4.5, size: 5, depth: 4, form: "square" },
        { at: 11.5, size: 5, depth: 4, form: "square" }
      ),
      B(6, 3, 7, 3),
    ]
  ),
];
export const LIBRARY: MarkSpec[] = [
  mark(
    "designer",
    "Designer",
    "shifts",
    "One tile slides through the pattern until it sits right.",
    "design ui layout brand visual",
    [
      ink(Q(11.5, 11.5, 9.5, "nw")),
      ink(B(2, 12.5, 9.5, 9.5)),
      work(Q(12.5, 12.5, 9.5, "se"), { end: p(0, -10.5), out: p(1.5, 0) }),
    ]
  ),
  mark(
    "docs",
    "Docs",
    "leafs",
    "A page turns towards the spine.",
    "write documentation guide readme content",
    [
      ink({ kind: "leaf", x: 2, y: 3, w: 9.5, h: 14, skew: 5 }),
      work(
        { kind: "leaf", x: 12.5, y: 3, w: 9.5, h: 14, skew: -5 },
        { pivot: [12.5, 12], end: { sx: 0.35 }, out: p(1, -1) }
      ),
    ]
  ),
  mark(
    "data",
    "Data",
    "sifts",
    "Two mounds part and let the right thing through.",
    "database query sql etl pipeline filter",
    [
      ink(Q(2, 22, 9.5, "ne"), { end: p(-1.5) }),
      ink(Q(22, 22, 9.5, "nw"), { end: p(1.5) }),
      work(D(12, 10.6, 3.9), { end: p(0, 3), out: p(0, -4) }),
    ]
  ),
  mark(
    "support",
    "Support",
    "catches",
    "The block has a hollow, and whatever rolls in is held.",
    "help customer ticket reply service",
    [
      ink(
        N(2, 11, 20, 11, "n", { at: 9.5, size: 9.4, depth: 6, form: "round" })
      ),
      work(D(17.5, 6, 3.8), {
        end: p(-8, 5.7),
        mid: p(-8, 1),
        out: p(-1, -1),
        route: "climb",
      }),
    ]
  ),
  mark(
    "scheduler",
    "Scheduler",
    "ticks",
    "A quarter moves on, on the hour.",
    "calendar cron time remind routine",
    [
      ink(H(12, 12.5, 9.5, "s")),
      work(Q(11.5, 11.5, 9.5, "nw"), {
        pivot: [12, 12],
        end: { rotate: 90 },
        out: p(-1, -1),
      }),
    ]
  ),
  mark(
    "translator",
    "Translator",
    "swaps",
    "Square and disc trade places. Same area, other form.",
    "language localize i18n convert",
    [
      work(B(2, 2, 9.5, 9.5), {
        end: p(10.5, 10.5),
        mid: p(10.5, 0),
        cycle: [p(10.5), p(10.5, 10.5)],
        route: "xy",
        out: p(-1, -1),
      }),
      ink(D(16.5, 16.5, 5.5), {
        end: p(-9, -9),
        mid: p(-9, 0),
        cycle: [p(-9), p(-9, -9)],
        route: "xy",
      }),
    ]
  ),
  mark(
    "triage",
    "Triage",
    "tips",
    "A plank on a pivot. It has to come down on one side.",
    "prioritize sort inbox issue decide",
    [
      ink(B(2, 11.5, 20, 3), {
        pivot: [12, 13],
        rest: { rotate: -12 },
        end: { rotate: 12 },
        out: { rotate: -12 },
        cycle: [{ rotate: 0 }, { rotate: 12 }],
      }),
      ink(T(7.5, 16, 9, 6, "n")),
      work(D(4.8, 8.8, 3.3), {
        end: p(14.4),
        mid: p(7.2, -1.5),
        cycle: [p(7.2, -1.5), p(14.4)],
        out: p(0, -3),
      }),
    ]
  ),
  mark(
    "cleanup",
    "Cleanup",
    "trims",
    "The corner nobody needed comes off.",
    "refactor remove dead lint tidy",
    [
      ink({ kind: "cut", x: 5, y: 5, w: 17, h: 17, cut: 12.5, corner: "nw" }),
      work(
        { kind: "ramp", x: 5, y: 5, w: 11, h: 11, corner: "nw" },
        { end: p(-3, -3), out: p(-2, -2) }
      ),
    ]
  ),
  mark(
    "billing",
    "Billing",
    "counts",
    "One more bead goes over to the counted side.",
    "finance invoice payment cost money",
    [
      work(B(2, 6, 4, 11.5), { end: p(5), out: p(0, -2.5) }),
      ink(B(12.5, 6, 4, 11.5)),
      ink(B(18, 6, 4, 11.5)),
      ink(B(2, 18.5, 20, 3.5)),
    ]
  ),
  mark(
    "performance",
    "Performance",
    "gauges",
    "The needle swings across the dial.",
    "speed latency profile benchmark optimize",
    [
      ink({
        kind: "ring",
        cx: 12,
        cy: 16,
        r: 10,
        hole: 6.5,
        from: 180,
        to: 360,
      }),
      work(B(9.5, 11, 5, 9.5), {
        pivot: [12, 16],
        rest: { rotate: -45 },
        end: { rotate: 45 },
        out: { rotate: -45, y: 2 },
      }),
    ],
    [
      { kind: "ring", cx: 8, cy: 11, r: 7, hole: 4.5, from: 180, to: 360 },
      B(6.5, 7.5, 3, 6),
    ]
  ),
  mark(
    "mobile",
    "Mobile",
    "docks",
    "A cartridge clicks down into its body.",
    "ios android app device phone",
    [
      ink(N(5, 6, 14, 16, "n", { at: 12, size: 8, depth: 11, form: "square" })),
      work(B(9, 2, 6, 8), { end: p(0, 6), out: p(0, -1.5) }),
    ]
  ),
  mark(
    "infra",
    "Infra",
    "racks",
    "The middle unit slides home between two others.",
    "server cloud devops network kubernetes",
    [
      ink(B(2, 2, 14, 6)),
      ink(B(2, 16, 14, 6)),
      work(B(8, 9, 14, 6), { end: p(-6), out: p(1.5) }),
    ]
  ),
  mark(
    "analytics",
    "Analytics",
    "rises",
    "The last column grows until the trend is clear.",
    "metrics report chart insight growth",
    [
      ink(B(2, 15, 6, 7)),
      ink(B(9, 9, 6, 13)),
      work(B(16, 16, 6, 6), {
        pivot: [19, 22],
        end: { sy: 3.3333 },
        out: p(0, -3),
      }),
    ]
  ),
  mark(
    "night",
    "Night shift",
    "eclipses",
    "The sun slips into the bite of the moon.",
    "overnight background batch watch monitor",
    [
      ink({
        kind: "crescent",
        cx: 10.5,
        cy: 13.5,
        r: 8.5,
        bx: 15.5,
        by: 8.5,
        br: 5.7,
      }),
      work(D(17.7, 6.3, 4.3), { end: p(-2.2, 2.2), out: p(1, -1) }),
    ]
  ),
  mark(
    "architect",
    "Architect",
    "spans",
    "A beam comes down across two columns.",
    "system structure plan technical foundation",
    [
      ink(B(3.5, 11, 5.5, 11)),
      ink(B(15, 11, 5.5, 11)),
      work(B(2, 2, 20, 5), { end: p(0, 3), out: p(0, -1) }),
    ]
  ),
  mark(
    "research",
    "Research",
    "homes in",
    "Two points mark the spot and the ball drops onto it.",
    "study explore sources learn market",
    [
      ink(T(2, 5, 6, 17, "e")),
      ink(T(16, 5, 6, 17, "w")),
      work(D(12, 5.4, 3.2), { end: p(0, 8.1), out: p(0, -1.5) }),
    ]
  ),
];
export const ALL: MarkSpec[] = [...CAST, ...LIBRARY];
