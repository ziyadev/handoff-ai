import { describe, expect, test } from "bun:test";
import type { CiCheck, CiProfile } from "../convex/ciRules";
import {
  checksHash,
  ciVerdict,
  expectedPrCheckNames,
  isNonPrCheck,
  NO_CHECKS_GRACE_MS,
  NONE_GRACE_MS,
  NOT_RUN_AFTER_MS,
  SETTLE_MS,
} from "../convex/ciRules";

// ciRules.ciVerdict: the one rule for "CI is complete" (merge gate, CI poll).

const NOW = 1_000_000_000;
const SETTLED = NOW - SETTLE_MS;

const profile = (overrides: Partial<CiProfile> = {}): CiProfile => ({
  checkNames: [],
  required: [],
  hasCi: true,
  ...overrides,
});

const check = (name: string, status: CiCheck["status"]): CiCheck => ({
  name,
  status,
});

describe("ciVerdict", () => {
  test("a fast check done before the slow workflow registers is pending", () => {
    const result = ciVerdict({
      checks: [check("lint", "passed")],
      now: NOW,
      lastChangeAt: SETTLED,
      firstSeenAt: NOW - 30_000,
      profile: profile({ checkNames: ["lint", "e2e"] }),
    });
    expect(result.verdict).toBe("pending");
    expect(result.missing).toEqual(["e2e"]);
  });

  test("all done, settled and expected checks present is passing", () => {
    const result = ciVerdict({
      checks: [check("lint", "passed"), check("e2e", "passed")],
      now: NOW,
      lastChangeAt: SETTLED,
      profile: profile({ checkNames: ["lint", "e2e"], required: ["e2e"] }),
    });
    expect(result).toEqual({
      verdict: "passing",
      missing: [],
      notRun: [],
      failed: [],
    });
  });

  test("all skipped is pending until the grace, then none", () => {
    const skipped = [check("deploy", "skipped")];
    expect(
      ciVerdict({ checks: skipped, now: NOW, lastChangeAt: SETTLED }).verdict
    ).toBe("pending");
    // A repository with CI: still inside its longer grace.
    expect(
      ciVerdict({
        checks: skipped,
        now: NOW,
        lastChangeAt: SETTLED,
        firstSeenAt: NOW - NO_CHECKS_GRACE_MS + 1,
        profile: profile(),
      }).verdict
    ).toBe("pending");
    // No CI, still inside the grace.
    expect(
      ciVerdict({
        checks: [],
        now: NOW,
        firstSeenAt: NOW - NONE_GRACE_MS + 1,
        profile: profile({ hasCi: false }),
      }).verdict
    ).toBe("pending");
    expect(
      ciVerdict({
        checks: skipped,
        now: NOW,
        firstSeenAt: NOW - NONE_GRACE_MS,
        profile: profile({ hasCi: false }),
      }).verdict
    ).toBe("none");
  });

  test("a head that triggers no check is none after the grace, even with a CI profile", () => {
    // Path filters or push-only workflows: nothing ran for this head.
    const ciRepo = profile({ checkNames: ["lint", "e2e"], required: ["e2e"] });
    expect(
      ciVerdict({
        checks: [],
        now: NOW,
        firstSeenAt: NOW - NO_CHECKS_GRACE_MS,
        profile: ciRepo,
      }).verdict
    ).toBe("none");
    // Only skipped checks: no evidence either way.
    expect(
      ciVerdict({
        checks: [check("lint", "skipped"), check("e2e", "skipped")],
        now: NOW,
        lastChangeAt: SETTLED,
        firstSeenAt: NOW - NO_CHECKS_GRACE_MS,
        profile: ciRepo,
      }).verdict
    ).toBe("none");
    // No profile learned yet: same grace.
    expect(
      ciVerdict({
        checks: [],
        now: NOW,
        firstSeenAt: NOW - NO_CHECKS_GRACE_MS + 1,
      }).verdict
    ).toBe("pending");
    expect(
      ciVerdict({ checks: [], now: NOW, firstSeenAt: NOW - NO_CHECKS_GRACE_MS })
        .verdict
    ).toBe("none");
  });

  test("skipped checks are not evidence but satisfy expected and required names", () => {
    const result = ciVerdict({
      checks: [check("lint", "passed"), check("e2e", "skipped")],
      now: NOW,
      lastChangeAt: SETTLED,
    });
    expect(result.verdict).toBe("passing");
    // A required (or expected) check that concluded skipped/neutral is done.
    expect(
      ciVerdict({
        checks: [check("lint", "passed"), check("e2e", "skipped")],
        now: NOW,
        lastChangeAt: SETTLED,
        firstSeenAt: NOW - 30_000,
        profile: profile({ checkNames: ["lint", "docs"], required: ["e2e"] }),
      }).verdict
    ).toBe("pending");
    expect(
      ciVerdict({
        checks: [
          check("lint", "passed"),
          check("docs", "skipped"),
          check("e2e", "skipped"),
        ],
        now: NOW,
        lastChangeAt: SETTLED,
        firstSeenAt: NOW - 30_000,
        profile: profile({ checkNames: ["lint", "docs"], required: ["e2e"] }),
      })
    ).toEqual({ verdict: "passing", missing: [], notRun: [], failed: [] });
    // A required check still running blocks.
    expect(
      ciVerdict({
        checks: [check("lint", "passed"), check("e2e", "running")],
        now: NOW,
        lastChangeAt: SETTLED,
        profile: profile({ required: ["e2e"] }),
      }).verdict
    ).toBe("pending");
  });

  test("a changed (or never timed) set is not settled", () => {
    const checks = [check("lint", "passed")];
    expect(
      ciVerdict({ checks, now: NOW, lastChangeAt: NOW - SETTLE_MS + 1 }).verdict
    ).toBe("pending");
    expect(ciVerdict({ checks, now: NOW, lastChangeAt: NOW }).verdict).toBe(
      "pending"
    );
    expect(ciVerdict({ checks, now: NOW }).verdict).toBe("pending");
  });

  test("a failure fails at once, even while others run or before settling", () => {
    const result = ciVerdict({
      checks: [
        check("lint", "running"),
        check("test", "failed"),
        check("test", "failed"),
      ],
      now: NOW,
      lastChangeAt: NOW,
    });
    expect(result.verdict).toBe("failing");
    expect(result.failed).toEqual(["test"]);
  });

  test("running checks keep it pending", () => {
    expect(
      ciVerdict({
        checks: [check("lint", "passed"), check("e2e", "running")],
        now: NOW,
        lastChangeAt: SETTLED,
      }).verdict
    ).toBe("pending");
  });

  test("a missing checkNames entry stops blocking after 10 minutes; a required one never does", () => {
    const input = {
      checks: [check("lint", "passed")],
      now: NOW,
      lastChangeAt: SETTLED,
      profile: profile({ checkNames: ["lint", "docs"], required: ["e2e"] }),
    };
    const early = ciVerdict({
      ...input,
      firstSeenAt: NOW - NOT_RUN_AFTER_MS + 1,
    });
    expect(early.verdict).toBe("pending");
    expect(early.missing.sort()).toEqual(["docs", "e2e"]);
    const late = ciVerdict({ ...input, firstSeenAt: NOW - NOT_RUN_AFTER_MS });
    expect(late.verdict).toBe("pending");
    expect(late.notRun).toEqual(["docs"]);
    expect(late.missing).toEqual(["e2e"]);
    // Without the required one, the dropped name no longer blocks.
    expect(
      ciVerdict({
        ...input,
        profile: profile({ checkNames: ["lint", "docs"] }),
        firstSeenAt: NOW - NOT_RUN_AFTER_MS,
      })
    ).toEqual({
      verdict: "passing",
      missing: [],
      notRun: ["docs"],
      failed: [],
    });
  });
});

describe("checksHash", () => {
  test("is order-independent and changes with any status", () => {
    const a = [check("lint", "passed"), check("e2e", "running")];
    const b = [check("e2e", "running"), check("lint", "passed")];
    expect(checksHash(a)).toBe(checksHash(b));
    expect(checksHash(a)).not.toBe(
      checksHash([check("lint", "passed"), check("e2e", "passed")])
    );
    expect(checksHash(a)).not.toBe(checksHash([check("lint", "passed")]));
  });
});

describe("profile learning (expected checks come from PR heads)", () => {
  test("a check only seen on default-branch pushes is never expected", () => {
    // The base ran `Dependabot` and `deploy`; PR heads ran only test and lint.
    const prHeads = [
      [check("test", "passed"), check("lint", "passed")],
      [check("test", "failed"), check("lint", "passed")],
    ];
    expect(expectedPrCheckNames(prHeads)).toEqual(["lint", "test"]);
  });

  test("Dependabot (by app or by name) is never expected, even on a PR head", () => {
    expect(isNonPrCheck({ name: "Dependabot" })).toBe(true);
    expect(isNonPrCheck({ name: "Dependabot Updates" })).toBe(true);
    expect(isNonPrCheck({ name: "update", app: "dependabot" })).toBe(true);
    expect(isNonPrCheck({ name: "test", app: "github-actions" })).toBe(false);
    expect(
      expectedPrCheckNames([
        [
          check("test", "passed"),
          check("Dependabot", "passed"),
          { name: "npm", status: "passed", app: "dependabot" },
        ],
      ])
    ).toEqual(["test"]);
  });

  test("a name counts when it ran on at least half the PR heads; skipped doesn't count", () => {
    const prHeads = [
      [check("test", "passed"), check("docs", "passed")],
      [check("test", "passed"), check("docs", "skipped")],
      [check("test", "passed")],
    ];
    expect(expectedPrCheckNames(prHeads)).toEqual(["test"]);
    expect(expectedPrCheckNames([])).toEqual([]);
  });

  test("an older profile's Dependabot entry doesn't hold a PR head", () => {
    const result = ciVerdict({
      checks: [check("test", "passed")],
      now: NOW,
      lastChangeAt: SETTLED,
      firstSeenAt: NOW - 60_000,
      profile: profile({ checkNames: ["test", "Dependabot"] }),
    });
    expect(result).toEqual({
      verdict: "passing",
      missing: [],
      notRun: [],
      failed: [],
    });
  });

  test("an expected check that never appears stops blocking after its timeout", () => {
    const input = {
      checks: [check("test", "passed")],
      now: NOW,
      lastChangeAt: SETTLED,
      profile: profile({ checkNames: ["test", "e2e"] }),
    };
    expect(
      ciVerdict({ ...input, firstSeenAt: NOW - NOT_RUN_AFTER_MS + 1 }).verdict
    ).toBe("pending");
    expect(
      ciVerdict({ ...input, firstSeenAt: NOW - NOT_RUN_AFTER_MS })
    ).toMatchObject({ verdict: "passing", notRun: ["e2e"] });
  });
});
