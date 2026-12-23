import { describe, expect, test } from "bun:test";
import { compose } from "../convex/marks/compose";
import type { MarkModel } from "../convex/marks/generate";
import { generateMark } from "../convex/marks/generate";
import { plan, sample } from "../convex/marks/motion";
import { MARK_SCHEMA } from "../convex/marks/prompt";
import { libraryMark, MARK_IDS, MARKS } from "../convex/marks/stored";
import type { MarkSpec, Shape } from "../convex/marks/types";
import { STATES } from "../convex/marks/types";
import { validate } from "../convex/marks/validate";
import { LIGHTHOUSE, OBSCENE } from "./fixtures/marks";

// The avatar system (convex/marks): every built-in mark passes its own rules,
// the rules catch what must never be drawn, the composer always has an answer,
// and the generate loop repairs a model's drawing at most twice.

const rulesOf = (raw: unknown, against: readonly MarkSpec[] = []): string[] => [
  ...new Set(validate(raw, against).issues.map((issue) => issue.rule)),
];

const markOf = (parts: MarkSpec["parts"], extra = {}): MarkSpec => ({
  id: "test",
  name: "Test",
  verb: "tests",
  why: "A test.",
  tags: [],
  parts,
  ...extra,
});

/** Turns a drawing a quarter turn clockwise about the middle of the grid. */
const turned = (shape: Shape): Shape => {
  const sides = { n: "e", e: "s", s: "w", w: "n" } as const;
  if (shape.kind === "block") {
    return {
      kind: "block",
      x: 24 - shape.y - shape.h,
      y: shape.x,
      w: shape.h,
      h: shape.w,
    };
  }
  if (shape.kind === "half") {
    return {
      ...shape,
      cx: 24 - shape.cy,
      cy: shape.cx,
      face: sides[shape.face],
    };
  }
  if (shape.kind === "disc") {
    return { ...shape, cx: 24 - shape.cy, cy: shape.cx };
  }
  throw new Error(`Not needed here: ${shape.kind}`);
};

describe("the library", () => {
  test("has 24 marks under the ids agents store", () => {
    expect(MARKS.map((mark) => mark.id).toSorted()).toEqual(
      [...MARK_IDS].toSorted()
    );
  });

  test.each(MARKS.map((mark) => [mark.id, mark] as const))(
    "%s passes every rule against the others",
    (_id, mark) => {
      expect(validate(mark, MARKS).issues).toEqual([]);
    }
  );

  test("nothing fades out while working or waiting", () => {
    for (const mark of MARKS) {
      for (const state of ["working", "waiting", "thinking"] as const) {
        const { tracks } = plan(mark, null, state, 0);
        for (const { loop } of tracks) {
          const tones = new Set(loop?.keys.map((key) => key.v.op));
          expect(tones.size).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  test("Release rolls back up along the ramp", () => {
    const { tracks } = plan(libraryMark("release"), null, "working", 0);
    const ball = tracks.at(-1);
    const period = ball?.loop?.period ?? 0;
    const path = Array.from({ length: 40 }, (_, i) => {
      const v = ball && sample(ball, (i / 40) * period);
      return { x: v?.x ?? 0, y: v?.y ?? 0 };
    });
    expect(Math.max(...path.map((p) => p.x))).toBeCloseTo(11.5, 1);
    for (const { x, y } of path) {
      expect(y).toBeCloseTo((x * 7.5) / 11.5, 1);
    }
    const jumps = path
      .slice(1)
      .map((p, i) => Math.abs(p.x - (path[i]?.x ?? 0)));
    expect(Math.max(...jumps)).toBeLessThan(3);
  });

  test("an interrupted move starts from where the parts are", () => {
    for (const mark of MARKS) {
      const start = plan(mark, null, "idle", 0);
      const first = plan(
        mark,
        start.tracks.map((track) => sample(track, 0)),
        "done",
        0
      );
      const now = first.tracks.map((track) => sample(track, first.dur * 0.4));
      for (const state of STATES) {
        const next = plan(mark, now, state, 1000);
        for (const [index, track] of next.tracks.entries()) {
          const at = sample(track, 1000);
          expect(at.x).toBeCloseTo(now[index]?.x ?? Number.NaN, 5);
          expect(at.y).toBeCloseTo(now[index]?.y ?? Number.NaN, 5);
          expect(at.op).toBeCloseTo(now[index]?.op ?? Number.NaN, 5);
        }
      }
    }
  });
});

describe("what a mark must never look like", () => {
  test("a tall bar centred between two round lobes, any way up", () => {
    let parts = OBSCENE.parts.map((part) => ({
      shape: part.shape,
      ...(part.work && { work: true as const }),
    }));
    for (let quarter = 0; quarter < 4; quarter += 1) {
      expect(rulesOf(markOf(parts))).toContain("silhouette");
      parts = parts.map((part) => ({ ...part, shape: turned(part.shape) }));
    }
    expect(rulesOf({ ...OBSCENE, mirror: true })).toContain("silhouette");
  });

  test("the same with discs, and when only the end pose shows it", () => {
    const lobes = [
      { shape: { kind: "disc", cx: 7, cy: 18, r: 4 } },
      { shape: { kind: "disc", cx: 17, cy: 18.6, r: 4 } },
    ] as const;
    const bar = { kind: "block", x: 10, y: 2, w: 4, h: 12 } as const;
    expect(rulesOf(markOf([...lobes, { shape: bar, work: true }]))).toContain(
      "silhouette"
    );
    const aside = { ...bar, x: 18 };
    const swung = markOf([
      ...lobes,
      { shape: aside, work: true, end: { x: -8 } },
    ]);
    expect(rulesOf(swung)).toContain("silhouette");
  });

  test("an open ring with a bar in its opening (a G)", () => {
    const letter = markOf([
      {
        shape: {
          kind: "ring",
          cx: 12,
          cy: 12,
          r: 10,
          hole: 6,
          from: 20,
          to: 315,
        },
      },
      {
        shape: { kind: "block", x: 12, y: 10.5, w: 10, h: 4 },
        work: true,
        end: { x: -1 },
      },
    ]);
    expect(rulesOf(letter)).toContain("brand");
  });

  test("a disc with a slice missing, and four like tiles", () => {
    const slice = markOf([
      { shape: { kind: "wedge", cx: 10, cy: 12, r: 9, from: 35, to: 325 } },
      {
        shape: { kind: "disc", cx: 19, cy: 12, r: 2.5 },
        work: true,
        end: { x: -4 },
      },
    ]);
    expect(rulesOf(slice)).toContain("brand");
    const tile = (x: number, y: number): Shape => ({
      kind: "block",
      x,
      y,
      w: 9,
      h: 9,
    });
    const tiles = markOf([
      { shape: tile(2, 2) },
      { shape: tile(13, 2) },
      { shape: tile(2, 13) },
      { shape: tile(13, 13), work: true, end: { x: -1, y: -1 } },
    ]);
    expect(rulesOf(tiles)).toContain("brand");
  });

  test("two round shapes level with each other (eyes)", () => {
    const eyes = markOf([
      { shape: { kind: "disc", cx: 6, cy: 10, r: 4 } },
      {
        shape: { kind: "disc", cx: 18, cy: 10, r: 4 },
        work: true,
        end: { y: 4 },
      },
    ]);
    expect(rulesOf(eyes)).toContain("face");
  });
});

describe("the form of a spec", () => {
  test.each([
    ["nothing", null],
    ["text", "<svg/>"],
    ["a colour", { ...LIGHTHOUSE, color: "purple" }],
    [
      "markup in a shape",
      {
        ...LIGHTHOUSE,
        parts: [{ shape: { kind: "path", d: "M0 0" } }, LIGHTHOUSE.parts[1]],
      },
    ],
    [
      "an inherited shape name",
      {
        ...LIGHTHOUSE,
        parts: [{ shape: { kind: "constructor" } }, LIGHTHOUSE.parts[1]],
      },
    ],
    [
      "no work piece",
      {
        ...LIGHTHOUSE,
        parts: LIGHTHOUSE.parts.map(({ shape }) => ({ shape })),
      },
    ],
    [
      "too many parts",
      {
        ...LIGHTHOUSE,
        parts: [...LIGHTHOUSE.parts, ...LIGHTHOUSE.parts, ...LIGHTHOUSE.parts],
      },
    ],
    ["endless text", { ...LIGHTHOUSE, why: "x".repeat(5000) }],
    [
      "not a number",
      {
        ...LIGHTHOUSE,
        parts: [
          { shape: { kind: "disc", cx: Number.NaN, cy: 4, r: 3 } },
          LIGHTHOUSE.parts[1],
        ],
      },
    ],
    [
      "the old one-way flag",
      {
        ...LIGHTHOUSE,
        parts: LIGHTHOUSE.parts.map((part) => ({ ...part, oneWay: true })),
      },
    ],
  ])("rejects %s", (_name, raw) => {
    expect(rulesOf(raw)).toContain("schema");
  });

  test("rejects a twin of a mark that is taken", () => {
    const twin = { ...libraryMark("fixer"), id: "copy", name: "Copy" };
    expect(rulesOf(twin, MARKS)).toContain("distinct");
  });
});

describe("the composer", () => {
  test("draws the same mark for the same name, another for the next try", () => {
    const first = compose("Nova", "", MARKS);
    expect(compose("Nova", "", MARKS)).toEqual(first);
    expect(compose("Nova", "", [...MARKS, first], 1)).not.toEqual(first);
  });

  test("always passes every rule", () => {
    const names = ["Nova", "Pip", "Ledger", "Ünïcode ✨", "", "x".repeat(200)];
    for (const name of names) {
      expect(validate(compose(name, "", MARKS), MARKS).issues).toEqual([]);
    }
  });

  test("listens to the description", () => {
    expect(
      compose("Nova", "judge and weigh and negotiate", MARKS).tags
    ).toEqual(["level"]);
  });
});

describe("generating with a model", () => {
  const subject = {
    name: "Lighthouse keeper",
    description: "Watches uptime",
    taken: MARKS,
  };
  /** A model that gives `answers` in turn and records what it was sent. */
  const scripted = (...answers: string[]) => {
    const seen: Parameters<MarkModel>[0][] = [];
    const model: MarkModel = (request) => {
      seen.push(request);
      return Promise.resolve(answers[seen.length - 1] ?? "Done.");
    };
    return { model, seen };
  };
  const good = JSON.stringify(LIGHTHOUSE);

  test("takes a good first answer, under the agent's own name", async () => {
    const { model, seen } = scripted(`Here you go:\n${good}`);
    const result = await generateMark(subject, model);
    expect(result).toMatchObject({ from: "model", rounds: 1 });
    expect(result.mark.name).toBe("Lighthouse keeper");
    expect(result.mark.id).toBe("lighthouse-keeper");
    expect(seen).toHaveLength(1);
    expect(seen[0]?.schema).toBe(MARK_SCHEMA);
  });

  test("sends the problems back and takes the repair", async () => {
    const { model, seen } = scripted(JSON.stringify(OBSCENE), good);
    const result = await generateMark(subject, model);
    expect(result).toMatchObject({ from: "model", rounds: 2 });
    const repair = seen[1]?.messages.at(-1);
    expect(repair?.role).toBe("user");
    expect(repair?.content).toContain("two round shapes");
  });

  test("falls back to the composer after two repairs", async () => {
    const { model, seen } = scripted("{}", "not json", "<svg></svg>", good);
    const result = await generateMark(subject, model);
    expect(seen).toHaveLength(3);
    expect(result).toMatchObject({ from: "composer", rounds: 3 });
    expect(validate(result.mark, MARKS).ok).toBe(true);
  });

  test("falls back when the model can't be reached", async () => {
    const result = await generateMark(subject, () =>
      Promise.reject(new Error("down"))
    );
    expect(result).toMatchObject({ from: "composer", rounds: 0 });
  });
});
