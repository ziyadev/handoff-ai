import { describe, expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import type { Id } from "../convex/_generated/dataModel";
import type { ProfileBody } from "../convex/memberProfileModel";
import {
  DEFAULT_PROFILE,
  effectiveCapacity,
  globMatches,
  globProblem,
  isAway,
  normalizeProfileInput,
} from "../convex/memberProfileModel";
import type { RoutingMember, RoutingWork } from "../convex/routingModel";
import {
  lastAssignedAtOf,
  loadOf,
  loadSummary,
  MAX_RANKED,
  rankOwners,
  threadWeight,
} from "../convex/routingModel";
import type { ThreadPriority } from "../convex/threadModel";

// Ownership and routing (docs/plans/team-launch.md 2.2, 2.4, 2.5): the glob
// matcher, profile normalization, load, and every rankOwners rule.

const REPO = "repositories:api" as Id<"repositories">;
const OTHER_REPO = "repositories:web" as Id<"repositories">;
const NOW = 1_700_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

const profile = (fields: Partial<ProfileBody> = {}): ProfileBody => ({
  ...DEFAULT_PROFILE,
  ...fields,
});

const member = (
  handle: string,
  fields: Partial<RoutingMember> & { profile?: ProfileBody | null } = {}
): RoutingMember => ({
  userId: `user_${handle}`,
  handle,
  isGuest: false,
  load: 0,
  profile: null,
  ...fields,
});

const payments = profile({
  ownership: [{ repositoryId: REPO, paths: ["src/payments/**"] }],
});
const wholeRepo = profile({ ownership: [{ repositoryId: REPO, paths: [] }] });

const paymentsWork = (priority: ThreadPriority = "medium"): RoutingWork => ({
  repositoryId: REPO,
  repositoryName: "acme/api",
  paths: ["src/payments/charge.ts"],
  priority,
});

const errorText = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof ConvexError) {
      return (error.data as { message: string }).message;
    }
    return (error as Error).message;
  }
  throw new Error("expected an error");
};

describe("glob matcher", () => {
  test("** matches any number of segments, including none", () => {
    expect(globMatches("src/payments/**", "src/payments/charge.ts")).toBe(true);
    expect(globMatches("src/payments/**", "src/payments/a/b/c.ts")).toBe(true);
    expect(globMatches("src/payments/**", "src/payments")).toBe(true);
    expect(globMatches("**/migrations/*.sql", "db/migrations/1.sql")).toBe(
      true
    );
    expect(globMatches("**/migrations/*.sql", "migrations/1.sql")).toBe(true);
    expect(globMatches("src/payments/**", "src/billing/charge.ts")).toBe(false);
  });

  test("* stays within one segment", () => {
    expect(globMatches("src/*.ts", "src/index.ts")).toBe(true);
    expect(globMatches("src/*.ts", "src/lib/index.ts")).toBe(false);
    expect(globMatches("src/pay*/api.ts", "src/payments/api.ts")).toBe(true);
    expect(globMatches("src/*-v*.ts", "src/api-v2.ts")).toBe(true);
    expect(globMatches("src/*-v*.ts", "src/api.ts")).toBe(false);
  });

  test("literal segments own everything under them", () => {
    expect(globMatches("src/payments", "src/payments/charge.ts")).toBe(true);
    expect(globMatches("src/payments", "src/payments")).toBe(true);
    expect(globMatches("src/payments", "src/paymentsx/a.ts")).toBe(false);
    expect(globMatches("README.md", "README.md")).toBe(true);
  });

  test("work paths are tidied; a trailing /** names the directory", () => {
    expect(globMatches("src/payments/**", "./src//payments/")).toBe(true);
    expect(globMatches("src/payments", "src/payments/**")).toBe(true);
    expect(globMatches("src/payments/api/**", "src/payments/**")).toBe(false);
  });

  test("rejects .., absolute paths and malformed globs", () => {
    expect(globProblem("../secrets")).toContain("..");
    expect(globProblem("src/../x")).toContain("..");
    expect(globProblem("/etc/passwd")).toContain("starts with /");
    expect(globProblem("src/a**b")).toContain("**");
    expect(globProblem("src/a b")).not.toBeNull();
    expect(globProblem("x".repeat(121))).toContain("120");
    expect(globProblem("src/**/*.ts")).toBeNull();
    // A bad glob never matches.
    expect(globMatches("../src/**", "src/a.ts")).toBe(false);
    expect(globMatches("/src/**", "src/a.ts")).toBe(false);
  });
});

describe("profile normalization", () => {
  test("tags are lower-cased, deduped and validated", () => {
    const next = normalizeProfileInput(
      { areas: ["Billing", "billing", " iOS "], skills: ["Node JS", "c++"] },
      DEFAULT_PROFILE,
      "user_sara"
    );
    expect(next.areas).toEqual(["billing", "ios"]);
    expect(next.skills).toEqual(["node-js", "c++"]);
    expect(
      errorText(() =>
        normalizeProfileInput({ areas: ["!!"] }, DEFAULT_PROFILE, "user_sara")
      )
    ).toContain("valid area");
    expect(
      errorText(() =>
        normalizeProfileInput(
          { skills: Array.from({ length: 21 }, (_, i) => `s${i}`) },
          DEFAULT_PROFILE,
          "user_sara"
        )
      )
    ).toContain("at most 20");
  });

  test("globs are tidied and checked; repeated repos merge", () => {
    const next = normalizeProfileInput(
      {
        ownership: [
          { repositoryId: REPO, paths: ["./src/payments/", "src/payments"] },
          { repositoryId: REPO, paths: ["src/billing/**"] },
          { repositoryId: OTHER_REPO, paths: [] },
        ],
      },
      DEFAULT_PROFILE,
      "user_sara"
    );
    expect(next.ownership).toEqual([
      { repositoryId: REPO, paths: ["src/payments", "src/billing/**"] },
      { repositoryId: OTHER_REPO, paths: [] },
    ]);
    expect(
      errorText(() =>
        normalizeProfileInput(
          { ownership: [{ repositoryId: REPO, paths: ["../x"] }] },
          DEFAULT_PROFILE,
          "user_sara"
        )
      )
    ).toContain("contains ..");
  });

  test("capacity, timezone and backup are validated; null clears", () => {
    expect(
      errorText(() =>
        normalizeProfileInput({ capacity: 2.5 }, DEFAULT_PROFILE, "user_sara")
      )
    ).toContain("whole number");
    expect(
      errorText(() =>
        normalizeProfileInput(
          { timezone: "Mars/Olympus" },
          DEFAULT_PROFILE,
          "user_sara"
        )
      )
    ).toContain("time zone");
    expect(
      errorText(() =>
        normalizeProfileInput(
          { backupUserId: "user_sara" },
          DEFAULT_PROFILE,
          "user_sara"
        )
      )
    ).toContain("someone else");
    const set = normalizeProfileInput(
      { timezone: "Europe/Paris", backupUserId: "user_omar", awayUntil: NOW },
      DEFAULT_PROFILE,
      "user_sara"
    );
    expect(set).toMatchObject({
      timezone: "Europe/Paris",
      backupUserId: "user_omar",
      awayUntil: NOW,
    });
    const cleared = normalizeProfileInput(
      { timezone: null, backupUserId: null, awayUntil: null },
      set,
      "user_sara"
    );
    expect(cleared.timezone).toBeUndefined();
    expect(cleared.backupUserId).toBeUndefined();
    expect(cleared.awayUntil).toBeUndefined();
  });
});

describe("load", () => {
  test("weights by priority; backlog and closed count 0", () => {
    expect(threadWeight({ status: "todo", priority: "urgent" })).toBe(8);
    expect(threadWeight({ status: "progress", priority: "high" })).toBe(4);
    expect(threadWeight({ status: "review", priority: "medium" })).toBe(2);
    expect(threadWeight({ status: "todo", priority: "low" })).toBe(1);
    expect(threadWeight({ status: "todo" })).toBe(1);
    expect(threadWeight({ status: "backlog", priority: "urgent" })).toBe(0);
    expect(threadWeight({ status: "done", priority: "urgent" })).toBe(0);
    expect(threadWeight({ status: "failed", priority: "high" })).toBe(0);
    expect(threadWeight({ status: "cancelled", priority: "high" })).toBe(0);
    expect(
      loadOf([
        { status: "todo", priority: "urgent" },
        { status: "review", priority: "medium" },
        { status: "backlog", priority: "urgent" },
        { status: "done", priority: "high" },
      ])
    ).toBe(10);
  });

  test("limited halves capacity, away zeroes it", () => {
    expect(effectiveCapacity(profile(), NOW)).toBe(10);
    expect(effectiveCapacity(profile({ availability: "limited" }), NOW)).toBe(
      5
    );
    expect(effectiveCapacity(profile({ availability: "away" }), NOW)).toBe(0);
    expect(effectiveCapacity(profile({ awayUntil: NOW + DAY }), NOW)).toBe(0);
    // An away date in the past means they're back.
    expect(
      isAway(profile({ availability: "away", awayUntil: NOW - DAY }), NOW)
    ).toBe(false);
    expect(loadSummary(6, profile({ availability: "limited" }), NOW)).toEqual({
      load: 6,
      capacity: 5,
      loadRatio: 1.2,
      overloaded: true,
    });
    // Capacity 0 takes no work: always at or over capacity, even when idle.
    expect(loadSummary(0, profile({ capacity: 0 }), NOW)).toMatchObject({
      loadRatio: 1,
      overloaded: true,
    });
    expect(loadSummary(2, profile({ capacity: 0 }), NOW).loadRatio).toBe(3);
  });

  test("capacity 0 is a last resort, never the first pick", () => {
    const idleNoCapacity = member("zero", {
      profile: profile({ ...payments, capacity: 0 }),
    });
    const busy = member("busy", { profile: payments, load: 30 });
    const urgent = rankOwners(
      paymentsWork("urgent"),
      [idleNoCapacity, busy],
      NOW
    );
    expect(urgent.map((owner) => owner.handle)).toEqual(["busy", "zero"]);
    expect(urgent[1]?.overloaded).toBe(true);
    const routine = rankOwners(
      paymentsWork("medium"),
      [idleNoCapacity, member("free", { profile: wholeRepo })],
      NOW
    );
    expect(routine.map((owner) => owner.handle)).toEqual(["free"]);
    // Alone, they are still returned (flagged) rather than nobody.
    const alone = rankOwners(paymentsWork("medium"), [idleNoCapacity], NOW);
    expect(alone).toMatchObject([{ handle: "zero", overloaded: true }]);
  });

  test("last assignment is the newest assignedAt", () => {
    expect(lastAssignedAtOf([{}, { assignedAt: 5 }, { assignedAt: 9 }])).toBe(
      9
    );
    expect(lastAssignedAtOf([{}])).toBeUndefined();
  });
});

describe("rankOwners", () => {
  test("scores: path 3, whole repo or area 2, skill 1", () => {
    const ranked = rankOwners(
      {
        ...paymentsWork("urgent"),
        areas: ["billing"],
        skills: ["postgres"],
      },
      [
        member("sara", { profile: payments }),
        member("ziyad", { profile: wholeRepo }),
        member("lina", { profile: profile({ areas: ["billing"] }) }),
        member("omar", { profile: profile({ skills: ["postgres"] }) }),
        member("noor"),
      ],
      NOW
    );
    // Urgent keeps only the top score.
    expect(ranked.map((item) => [item.handle, item.score])).toEqual([
      ["sara", 3],
    ]);
    expect(ranked[0]?.reason).toBe("owns acme/api src/payments/**, load 0/10");
    const routine = rankOwners(
      {
        ...paymentsWork("low"),
        paths: ["docs/readme.md"],
        areas: ["Billing"],
        skills: ["postgres"],
      },
      [
        member("ziyad", { profile: wholeRepo, load: 1 }),
        member("lina", { profile: profile({ areas: ["billing"] }), load: 2 }),
        member("omar", { profile: profile({ skills: ["postgres"] }) }),
      ],
      NOW
    );
    // Skill-only matches are not candidates for routine work.
    expect(routine.map((item) => [item.handle, item.score])).toEqual([
      ["ziyad", 2],
      ["lina", 2],
    ]);
    expect(routine[0]?.reason).toBe("owns acme/api, load 1/10");
    expect(routine[1]?.reason).toBe("owns billing, load 2/10");
  });

  test("urgent goes to the path owner even over capacity, flagged overloaded", () => {
    const ranked = rankOwners(
      paymentsWork("urgent"),
      [
        member("sara", { profile: payments, load: 16 }),
        member("ziyad", { profile: wholeRepo, load: 0 }),
      ],
      NOW
    );
    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toMatchObject({
      handle: "sara",
      score: 3,
      load: 16,
      capacity: 10,
      loadRatio: 1.6,
      overloaded: true,
    });
    expect(ranked[0]?.reason).toBe(
      "owns acme/api src/payments/**, load 16/10, over capacity"
    );
  });

  test("high: among top owners the lightest load wins, the next is backup", () => {
    const ranked = rankOwners(
      paymentsWork("high"),
      [
        member("sara", { profile: payments, load: 12 }),
        member("rami", { profile: payments, load: 4 }),
        member("ziyad", { profile: wholeRepo }),
      ],
      NOW
    );
    expect(ranked.map((item) => item.handle)).toEqual(["rami", "sara"]);
    expect(ranked.map((item) => item.overloaded)).toEqual([false, true]);
  });

  test("medium skips an overloaded owner while another owner has room", () => {
    const ranked = rankOwners(
      paymentsWork("medium"),
      [
        member("sara", { profile: payments, load: 12 }),
        member("ziyad", { profile: wholeRepo, load: 9 }),
      ],
      NOW
    );
    expect(ranked.map((item) => item.handle)).toEqual(["ziyad"]);
  });

  test("medium sorts by load ratio, then score", () => {
    const ranked = rankOwners(
      paymentsWork("medium"),
      [
        member("sara", { profile: payments, load: 4 }),
        member("ziyad", { profile: wholeRepo, load: 4 }),
        member("lina", { profile: wholeRepo, load: 1 }),
        // Limited: 4/5 is a higher ratio than 4/10.
        member("rami", {
          profile: profile({ ...payments, availability: "limited" }),
          load: 4,
        }),
      ],
      NOW
    );
    expect(ranked.map((item) => item.handle)).toEqual([
      "lina",
      "sara",
      "ziyad",
      "rami",
    ]);
    expect(ranked[3]?.reason).toBe(
      "owns acme/api src/payments/**, load 4/5, limited"
    );
  });

  test("medium keeps overloaded owners when nobody has room", () => {
    const ranked = rankOwners(
      paymentsWork("none"),
      [
        member("sara", { profile: payments, load: 12 }),
        member("ziyad", { profile: wholeRepo, load: 20 }),
      ],
      NOW
    );
    expect(ranked.map((item) => item.handle)).toEqual(["sara", "ziyad"]);
    expect(ranked.every((item) => item.overloaded)).toBe(true);
  });

  test("an away owner's available backup is ranked with the owner's score", () => {
    const sara = member("sara", {
      profile: profile({
        ...payments,
        awayUntil: NOW + DAY,
        backupUserId: "user_omar",
      }),
    });
    const ranked = rankOwners(
      paymentsWork("urgent"),
      [
        sara,
        member("omar", { load: 2 }),
        member("ziyad", { profile: wholeRepo }),
      ],
      NOW
    );
    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toMatchObject({
      handle: "omar",
      score: 3,
      coversForUserId: "user_sara",
    });
    expect(ranked[0]?.reason).toBe(
      "covers for @sara (away), who owns acme/api src/payments/**, load 2/10"
    );
    // Once she's back, she is ranked herself.
    const later = rankOwners(
      paymentsWork("urgent"),
      [sara, member("omar")],
      NOW + 2 * DAY
    );
    expect(later.map((item) => item.handle)).toEqual(["sara"]);
  });

  test("no backup when another top owner is still available", () => {
    const ranked = rankOwners(
      paymentsWork("urgent"),
      [
        member("sara", {
          profile: profile({
            ...payments,
            availability: "away",
            backupUserId: "user_omar",
          }),
        }),
        member("rami", { profile: payments, load: 9 }),
        member("omar"),
      ],
      NOW
    );
    expect(ranked.map((item) => item.handle)).toEqual(["rami"]);
  });

  test("an away backup or a guest backup is not used", () => {
    const sara = member("sara", {
      profile: profile({
        ...payments,
        availability: "away",
        backupUserId: "user_omar",
      }),
    });
    expect(
      rankOwners(
        paymentsWork("urgent"),
        [sara, member("omar", { profile: profile({ availability: "away" }) })],
        NOW
      )
    ).toEqual([]);
    expect(
      rankOwners(
        paymentsWork("urgent"),
        [sara, member("omar", { isGuest: true })],
        NOW
      )
    ).toEqual([]);
  });

  test("guests are never candidates", () => {
    expect(
      rankOwners(
        paymentsWork("urgent"),
        [member("sara", { profile: payments, isGuest: true })],
        NOW
      )
    ).toEqual([]);
  });

  test("no candidates returns an empty list", () => {
    expect(rankOwners(paymentsWork("high"), [member("noor")], NOW)).toEqual([]);
    expect(rankOwners({ priority: "medium" }, [member("noor")], NOW)).toEqual(
      []
    );
    expect(rankOwners(paymentsWork("medium"), [], NOW)).toEqual([]);
  });

  test("ties: least recently assigned first, then handle", () => {
    const ranked = rankOwners(
      paymentsWork("medium"),
      [
        member("cleo", { profile: payments, lastAssignedAt: NOW - 10 }),
        member("bea", { profile: payments, lastAssignedAt: NOW - 50 }),
        member("adam", { profile: payments, lastAssignedAt: NOW - 10 }),
        member("dan", { profile: payments }),
      ],
      NOW
    );
    expect(ranked.map((item) => item.handle)).toEqual([
      "dan",
      "bea",
      "adam",
      "cleo",
    ]);
  });

  test("returns at most five", () => {
    const many = Array.from({ length: 8 }, (_, index) =>
      member(`m${index}`, { profile: payments, load: index })
    );
    const ranked = rankOwners(paymentsWork("medium"), many, NOW);
    expect(ranked).toHaveLength(MAX_RANKED);
    expect(ranked.map((item) => item.handle)).toEqual([
      "m0",
      "m1",
      "m2",
      "m3",
      "m4",
    ]);
  });

  test("ownership in another repository does not match", () => {
    expect(
      rankOwners(
        { ...paymentsWork("urgent"), repositoryId: OTHER_REPO },
        [member("sara", { profile: payments })],
        NOW
      )
    ).toEqual([]);
  });
});
