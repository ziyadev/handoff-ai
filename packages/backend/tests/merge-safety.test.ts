import { describe, expect, mock, test } from "bun:test";
import type { Id } from "../convex/_generated/dataModel";
import type { ActionCtx } from "../convex/_generated/server";
import type { CiCheck } from "../convex/ciRules";
import { checksHash, SETTLE_MS } from "../convex/ciRules";
import type { PrFile, PrReview } from "../convex/mergeSafety";

// Merge-gate safety (mergeSafety.ts, orchestratorMerge.githubMergeRefusal):
// exact CI waivers under the repository's red-base policy, review state,
// risky files and the wait after "ready". GitHub reads are fakes.

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(null),
  requireActive: () => Promise.reject(new Error("no workspace")),
  requirePermission: () => Promise.reject(new Error("no workspace")),
}));

const safety = await import("../convex/mergeSafety");
const merge = await import("../convex/orchestratorMerge");
const { newTurnState } = await import("../convex/orchestratorTools");

const NOW = 10_000_000;
const HEAD_AT = NOW - 60 * 60_000;

type State = Parameters<typeof merge.githubMergeRefusal>[0];

const file = (filename: string, lines = 4): PrFile => ({
  filename,
  status: "modified",
  additions: lines,
  deletions: 0,
});

const SMALL_CHANGE = [file("src/app.ts"), file("src/app.test.ts")];

/** CI the poll saw unchanged for the settle window. */
const settled = (checks: CiCheck[]) => ({
  checksHash: checksHash(checks),
  settledAt: NOW - SETTLE_MS,
  since: HEAD_AT,
});

const stateWith = (overrides: Partial<State> = {}): State => {
  const checks: CiCheck[] = overrides.checks
    ? merge.toCiChecks(overrides.checks)
    : [{ name: "test", status: "passed" }];
  return {
    number: 30,
    now: NOW,
    pr: { draft: false, merged: false, state: "open" },
    checks,
    ci: settled(checks),
    headCommittedAt: HEAD_AT,
    approval: null,
    bypass: true,
    baseBranch: "main",
    readReviews: () => Promise.resolve([]),
    readFiles: () => Promise.resolve(SMALL_CHANGE),
    ...overrides,
  };
};

const approvalAt = (resolvedAt: number) => ({
  id: "a" as Id<"threadActivities">,
  resolvedAt,
});

const review = (
  login: string,
  state: string,
  submittedAt: number,
  extra: Partial<PrReview> = {}
): PrReview => ({
  login,
  state,
  submittedAt,
  association: "OWNER",
  isBot: false,
  ...extra,
});

describe("CI waivers", () => {
  const redOnMain = () => Promise.resolve(["main"]);

  test('decision text "fails identically on main" does not waive a job named main', async () => {
    const waived = safety.waivedCheckNames({
      text: "Pre-existing: the CI job fails identically on main.",
    });
    expect(waived).toEqual([]);
    expect(safety.waiverAllowed({ checkName: "main", waived })).toBe(false);
    const refusal = await merge.githubMergeRefusal(
      stateWith({
        checks: [
          { name: "main", status: "failed" },
          { name: "lint", status: "passed" },
        ],
        waived,
        mergeWhenBaseRed: "allow_unrelated",
        baseFailing: redOnMain,
      })
    );
    expect(refusal).toContain("CI is failing on PR #30: `main`");
    expect(refusal).toContain("Do not retry the merge");
    expect(refusal).toContain('checks: ["main"]');
  });

  test("a backticked exact name waives only under allow_unrelated, or with a person's approval under ask", async () => {
    const waived = safety.waivedCheckNames({
      text: "`web:build` is red on main too; out of scope.",
      checks: ["typecheck"],
    });
    expect(waived.sort()).toEqual(["typecheck", "web:build"]);
    expect(safety.waiverAllowed({ checkName: "Web:Build", waived })).toBe(
      false
    );
    const base = stateWith({
      checks: [
        { name: "web:build", status: "failed" },
        { name: "test", status: "passed" },
      ],
      waived,
      baseFailing: () => Promise.resolve(["web:build"]),
    });
    expect(
      await merge.githubMergeRefusal({
        ...base,
        mergeWhenBaseRed: "allow_unrelated",
      })
    ).toBeNull();
    // "ask" (also the default): a person has to approve, even in Bypass.
    const ask = await merge.githubMergeRefusal(base);
    expect(ask).toContain("also fail on main (pre-existing)");
    expect(ask).toContain("request_approval with purpose");
    expect(
      await merge.githubMergeRefusal({
        ...base,
        mergeWhenBaseRed: "ask",
        approval: approvalAt(NOW - 1000),
      })
    ).toBeNull();
    // An approval from before the latest push doesn't count.
    expect(
      await merge.githubMergeRefusal({
        ...base,
        approval: approvalAt(HEAD_AT - 1),
      })
    ).toContain("Do not retry the merge");
    expect(
      await merge.githubMergeRefusal({
        ...base,
        mergeWhenBaseRed: "block",
        approval: approvalAt(NOW - 1000),
      })
    ).toContain("blocks merges while main is red");
  });

  test("a named failure that is green on the base still blocks", async () => {
    const refusal = await merge.githubMergeRefusal(
      stateWith({
        checks: [
          { name: "web:build", status: "failed" },
          { name: "test", status: "passed" },
        ],
        waived: ["web:build"],
        mergeWhenBaseRed: "allow_unrelated",
        baseFailing: () => Promise.resolve([]),
      })
    );
    expect(refusal).toContain("CI is failing on PR #30 (web:build)");
    expect(refusal).toContain("delegate a fix");
    // Outside Bypass, without an approval, it points at a person's merge
    // approval; a fresh one covers the failure.
    const outside = stateWith({
      checks: [{ name: "lint", status: "failed" }],
      bypass: false,
    });
    const refusal2 = await merge.githubMergeRefusal(outside);
    expect(refusal2).toContain("ask a person to approve merging anyway");
    expect(refusal2).not.toContain("overrideCi");
    expect(
      await merge.githubMergeRefusal({
        ...outside,
        approval: approvalAt(NOW - 1000),
      })
    ).toBeNull();
  });

  test("zero remaining evidence refuses", async () => {
    const refusal = await merge.githubMergeRefusal(
      stateWith({
        checks: [
          { name: "main", status: "failed" },
          { name: "deploy", status: "skipped" },
        ],
        waived: ["main"],
        mergeWhenBaseRed: "allow_unrelated",
        baseFailing: redOnMain,
      })
    );
    expect(refusal).toContain(
      "Every check on PR #30 is failing or waived, so nothing verifies this change."
    );
  });

  test("a person's fresh merge approval merges over red CI", async () => {
    expect(
      await merge.githubMergeRefusal(
        stateWith({
          checks: [{ name: "lint", status: "failed" }],
          approval: approvalAt(NOW - 1000),
        })
      )
    ).toBeNull();
  });
});

describe("CI completeness", () => {
  test("passing and settled merges", async () => {
    expect(await merge.githubMergeRefusal(stateWith())).toBeNull();
  });

  test("a set the CI poll hasn't seen settle is pending", async () => {
    const refusal = await merge.githubMergeRefusal(
      stateWith({ ci: { since: HEAD_AT } })
    );
    expect(refusal).toBe(
      "CI has not finished reporting on PR #30 (waiting on: the checks to settle). Call wait with on ci."
    );
    const running = await merge.githubMergeRefusal(
      stateWith({
        checks: [
          { name: "test", status: "passed" },
          { name: "e2e", status: "running" },
        ],
      })
    );
    expect(running).toContain("(waiting on: e2e)");
  });

  test("an expected check that hasn't registered yet is pending", async () => {
    expect(
      await merge.githubMergeRefusal(
        stateWith({
          ci: {
            ...settled([{ name: "test", status: "passed" }]),
            since: NOW - 60_000,
          },
          ciProfile: { checkNames: ["test", "e2e"], required: [], hasCi: true },
        })
      )
    ).toContain("(waiting on: e2e)");
  });

  test("zero checks: pending inside the 10-minute grace; none after it, with or without a CI profile", async () => {
    const empty = stateWith({ checks: [], ci: undefined });
    expect(
      await merge.githubMergeRefusal({
        ...empty,
        ciProfile: { checkNames: ["test"], required: [], hasCi: true },
      })
    ).toBeNull();
    expect(
      await merge.githubMergeRefusal({
        ...empty,
        ciProfile: { checkNames: ["test"], required: [], hasCi: true },
        headCommittedAt: NOW - 60_000,
        approval: null,
      })
    ).toContain("CI has not finished reporting");
    expect(
      await merge.githubMergeRefusal({
        ...empty,
        headCommittedAt: NOW - 60_000,
        approval: null,
      })
    ).toContain("CI has not finished reporting");
    // No profile yet, commit older than 10 minutes: no CI.
    expect(await merge.githubMergeRefusal(empty)).toBeNull();
    expect(
      await merge.githubMergeRefusal({
        ...empty,
        ciProfile: { checkNames: [], required: [], hasCi: false },
      })
    ).toBeNull();
  });

  test("ready-then-merge is refused for the settle window", async () => {
    expect(
      await merge.githubMergeRefusal(stateWith({ readyThisTurn: true }))
    ).toBe(
      "PR #30 was just marked ready; CI needs to run on the ready PR first. Call wait with on ci."
    );
    const passing = stateWith();
    expect(
      await merge.githubMergeRefusal({
        ...passing,
        ci: { ...passing.ci, readyAt: NOW - 1000 },
      })
    ).toContain("was just marked ready");
    expect(
      await merge.githubMergeRefusal({
        ...passing,
        ci: { ...passing.ci, readyAt: NOW - SETTLE_MS },
      })
    ).toBeNull();
  });

  test("an approved merge goes through once the ready settle window passed, on the draft's finished checks (HND-91)", async () => {
    // The draft's only check failed and finished before "ready"; no new
    // run started after it (CI triggers on push only).
    const checks: CiCheck[] = [{ name: "main", status: "failed" }];
    const readyAt = NOW - SETTLE_MS;
    const state = stateWith({
      checks: checks.map((check) => ({
        key: `check:${check.name}`,
        name: check.name,
        status: check.status,
      })),
      ci: { ...settled(checks), settledAt: readyAt - 120_000, readyAt },
      bypass: false,
      mergeWhenBaseRed: "ask",
      baseFailing: () => Promise.resolve(["main"]),
      approval: approvalAt(readyAt - 5000),
    });
    expect(await merge.githubMergeRefusal(state)).toBeNull();
    // Inside the window it still says wait on ci (which is now watched).
    expect(
      await merge.githubMergeRefusal({
        ...state,
        ci: { ...state.ci, readyAt: NOW - 1000 },
      })
    ).toContain("Call wait with on ci.");
  });

  test("runMergeTool refuses mark_pr_ready then merge in one turn without calling GitHub", async () => {
    const actions: string[] = [];
    const ctx = {
      runQuery: () =>
        Promise.resolve({
          agentKey: "fixer",
          approval: null,
          baseHealth: { state: "unknown", failingChecks: [] },
          mergeWhenBaseRed: "ask",
          pending: false,
          policy: "allow",
          prNumber: 30,
          cardState: "open",
          sessionId: "s" as Id<"sessions">,
          undeliveredFeedback: false,
          waived: [],
        }),
      runAction: (ref: unknown) => {
        actions.push(String(ref));
        return Promise.resolve({ number: 30, merged: true });
      },
    } as unknown as ActionCtx;
    const turn = newTurnState();
    turn.toolCalls.push("mark_pr_ready");
    const result = await merge.runMergeTool(
      ctx,
      {
        threadId: "t" as Id<"threads">,
        turn,
        report: () => Promise.resolve(),
      },
      { agent: "fixer" }
    );
    expect(result).toEqual({
      ok: false,
      error:
        "PR #30 was just marked ready; CI needs to run on the ready PR first. Call wait with on ci.",
    });
    expect(actions).toEqual([]);
  });
});

describe("reviews", () => {
  test("changes requested refuses in Bypass; a later approval by the same reviewer clears it", async () => {
    const requested = [review("alice", "CHANGES_REQUESTED", 100)];
    const refusal = await merge.githubMergeRefusal(
      stateWith({ readReviews: () => Promise.resolve(requested) })
    );
    expect(refusal).toBe(
      "@alice requested changes on PR #30. Read the review (read_pr_feedback), have the worker address it, and merge only after they approve or a person approves the merge."
    );
    const approved = [...requested, review("alice", "APPROVED", 200)];
    expect(
      await merge.githubMergeRefusal(
        stateWith({ readReviews: () => Promise.resolve(approved) })
      )
    ).toBeNull();
    // A comment afterwards doesn't clear it; a dismissal does.
    expect(
      await merge.githubMergeRefusal(
        stateWith({
          readReviews: () =>
            Promise.resolve([...requested, review("alice", "COMMENTED", 300)]),
        })
      )
    ).toContain("@alice requested changes");
    expect(
      await merge.githubMergeRefusal(
        stateWith({
          readReviews: () =>
            Promise.resolve([...requested, review("alice", "DISMISSED", 300)]),
        })
      )
    ).toBeNull();
  });

  test("in Bypass an approval from before the latest push doesn't clear changes requested", async () => {
    const readReviews = () =>
      Promise.resolve([review("alice", "CHANGES_REQUESTED", HEAD_AT - 500)]);
    // After the review but before the push: stale, so the review still blocks.
    expect(
      await merge.githubMergeRefusal(
        stateWith({ readReviews, approval: approvalAt(HEAD_AT - 100) })
      )
    ).toContain("@alice requested changes");
    // After both the review and the push: fresh, so it clears.
    expect(
      await merge.githubMergeRefusal(
        stateWith({ readReviews, approval: approvalAt(HEAD_AT + 100) })
      )
    ).toBeNull();
  });

  test("an outsider's and a bot's review are ignored", async () => {
    const reviews = [
      review("drive-by", "CHANGES_REQUESTED", 100, {
        association: "CONTRIBUTOR",
      }),
      review("ci-bot[bot]", "CHANGES_REQUESTED", 100, {
        association: "MEMBER",
        isBot: true,
      }),
    ];
    expect(
      await merge.githubMergeRefusal(
        stateWith({ readReviews: () => Promise.resolve(reviews) })
      )
    ).toBeNull();
  });

  test("a person's merge approval after the review overrides it", async () => {
    const readReviews = () =>
      Promise.resolve([review("bob", "CHANGES_REQUESTED", NOW - 5000)]);
    expect(
      await merge.githubMergeRefusal(
        stateWith({ readReviews, approval: approvalAt(NOW - 1000) })
      )
    ).toBeNull();
    expect(
      await merge.githubMergeRefusal(
        stateWith({ readReviews, approval: approvalAt(NOW - 9000) })
      )
    ).toContain("@bob requested changes");
  });

  test("unreadable reviews and unread feedback refuse", async () => {
    expect(
      await merge.githubMergeRefusal(
        stateWith({
          readReviews: () => Promise.reject(new Error("GitHub 502")),
        })
      )
    ).toBe("Couldn't read the reviews on PR #30; try again.");
    expect(
      await merge.githubMergeRefusal(stateWith({ undeliveredFeedback: true }))
    ).toContain("New review comments on PR #30 have not been read yet.");
  });
});

describe("risk", () => {
  test("each flag", () => {
    const cases: [string, string][] = [
      ["bun.lock", "lockfile"],
      ["apps/web/package-lock.json", "lockfile"],
      ["go.sum", "lockfile"],
      ["apps/web/package.json", "dependencies"],
      ["requirements-dev.txt", "dependencies"],
      ["services/api/Gemfile", "dependencies"],
      ["db/migrations/0001_init.ts", "migration"],
      ["scripts/migrate/run.ts", "migration"],
      ["sql/views.sql", "migration"],
      ["prisma/schema.prisma", "migration"],
      [".github/workflows/ci.yml", "ci-config"],
      [".gitlab-ci.yml", "ci-config"],
      [".circleci/config.yml", "ci-config"],
      ["vite.config.ts", "root-config"],
      [".eslintrc.json", "root-config"],
      ["tsconfig.base.json", "root-config"],
      ["biome.jsonc", "root-config"],
      ["turbo.json", "root-config"],
      ["nx.json", "root-config"],
    ];
    for (const [path, flag] of cases) {
      expect([path, safety.riskFlags([file(path)])]).toEqual([path, [flag]]);
    }
    // Configs below the root are ordinary files.
    expect(safety.riskFlags([file("apps/web/vite.config.ts")])).toEqual([]);
    const many = Array.from({ length: 16 }, (_, index) =>
      file(`src/file-${index}.ts`, 1)
    );
    expect(safety.riskFlags(many)).toEqual(["large"]);
    expect(safety.riskFlags([file("src/big.ts", 601)])).toEqual(["large"]);
  });

  test("a small clean PR has no flags", () => {
    expect(safety.riskFlags(SMALL_CHANGE)).toEqual([]);
    expect(safety.riskFlags([file("src/big.ts", 600)])).toEqual([]);
  });

  test("a flag refuses in Bypass until a person approves after the latest push", async () => {
    const readFiles = () =>
      Promise.resolve([file("src/app.ts"), file("bun.lock")]);
    expect(await merge.githubMergeRefusal(stateWith({ readFiles }))).toBe(
      'PR #30 touches lockfile (bun.lock). A person has to approve this merge: request_approval with purpose {kind: "merge", agent} and name these in the question.'
    );
    expect(
      await merge.githubMergeRefusal(
        stateWith({ readFiles, approval: approvalAt(NOW - 1000) })
      )
    ).toBeNull();
    // Stale (before the push): ignored in Bypass, so still refused.
    expect(
      await merge.githubMergeRefusal(
        stateWith({ readFiles, approval: approvalAt(HEAD_AT - 1) })
      )
    ).toContain("touches lockfile");
  });

  test("unreadable files refuse", async () => {
    expect(
      await merge.githubMergeRefusal(
        stateWith({ readFiles: () => Promise.reject(new Error("GitHub 500")) })
      )
    ).toBe("Couldn't read the files changed in PR #30; try again.");
  });
});

describe("one approval per merge", () => {
  const FRESH = approvalAt(NOW - 1000);
  const lockfile = () =>
    Promise.resolve([file("src/app.ts"), file("bun.lock")]);

  test("a person's fresh approval covers failing CI, no passing checks and risk at once", async () => {
    const state = stateWith({
      bypass: false,
      checks: [
        { name: "lint", status: "failed" },
        { name: "test", status: "failed" },
      ],
      readFiles: lockfile,
    });
    // Without it: the risk flag asks first.
    expect(await merge.githubMergeRefusal(state)).toContain("touches lockfile");
    // One approval: nothing else to ask for.
    expect(
      await merge.githubMergeRefusal({ ...state, approval: FRESH })
    ).toBeNull();
  });

  test("it covers a red base without a ci_scope decision; a repository that blocks still blocks", async () => {
    const base = stateWith({
      checks: [
        { name: "web:build", status: "failed" },
        { name: "test", status: "passed" },
      ],
      baseFailing: () => Promise.resolve(["web:build"]),
    });
    expect(await merge.githubMergeRefusal(base)).toContain("Record them");
    expect(
      await merge.githubMergeRefusal({ ...base, approval: FRESH })
    ).toBeNull();
    expect(
      await merge.githubMergeRefusal({
        ...base,
        approval: FRESH,
        mergeWhenBaseRed: "block",
      })
    ).toContain("blocks merges while main is red");
  });

  test("it covers an expected check that never reports; running checks block until stuck", async () => {
    const missing = stateWith({
      ci: { ...settled([{ name: "test", status: "passed" }]), since: NOW },
      ciProfile: { checkNames: ["test", "e2e"], required: [], hasCi: true },
    });
    expect(await merge.githubMergeRefusal(missing)).toContain(
      "(waiting on: e2e)"
    );
    expect(
      await merge.githubMergeRefusal({ ...missing, approval: FRESH })
    ).toBeNull();
    const runningChecks = [
      { name: "test", status: "passed" },
      { name: "e2e", status: "running" },
    ];
    const running = stateWith({
      checks: runningChecks,
      ci: { since: NOW - 60_000 },
      approval: FRESH,
    });
    expect(await merge.githubMergeRefusal(running)).toContain(
      "(waiting on: e2e)"
    );
    expect(
      await merge.githubMergeRefusal({
        ...running,
        ci: { since: NOW - merge.STUCK_RUNNING_MS },
      })
    ).toBeNull();
    // Failing with checks still running: also waits, then the approval covers it.
    const failingRunning = stateWith({
      checks: [
        { name: "lint", status: "failed" },
        { name: "e2e", status: "running" },
      ],
      ci: { since: NOW - 60_000 },
      approval: FRESH,
    });
    expect(await merge.githubMergeRefusal(failingRunning)).toContain(
      "(waiting on: e2e)"
    );
  });

  test("a changes-requested review after the approval still blocks", async () => {
    const readReviews = () =>
      Promise.resolve([review("bob", "CHANGES_REQUESTED", NOW - 500)]);
    const state = stateWith({
      checks: [{ name: "lint", status: "failed" }],
      readReviews,
      readFiles: lockfile,
    });
    expect(
      await merge.githubMergeRefusal({ ...state, approval: FRESH })
    ).toContain("@bob requested changes");
    // Re-approved after the review (or the review dismissed): merges.
    expect(
      await merge.githubMergeRefusal({
        ...state,
        approval: approvalAt(NOW - 100),
      })
    ).toBeNull();
    expect(
      await merge.githubMergeRefusal({
        ...state,
        approval: FRESH,
        readReviews: () =>
          Promise.resolve([
            review("bob", "CHANGES_REQUESTED", NOW - 500),
            review("bob", "DISMISSED", NOW - 400),
          ]),
      })
    ).toBeNull();
  });

  test("refusals never ask for an overrideCi approval", async () => {
    const refusal = await merge.githubMergeRefusal(
      stateWith({
        bypass: false,
        checks: [{ name: "lint", status: "failed" }],
      })
    );
    expect(refusal).not.toContain("overrideCi");
    expect(refusal).toContain('request_approval with purpose {kind: "merge"');
  });

  test("only refusals that ask to wait on CI want the poll running", async () => {
    const pending = await merge.githubMergeRefusal(
      stateWith({ ci: { since: HEAD_AT } })
    );
    expect(merge.wantsCiWait(pending)).toBe(true);
    expect(
      merge.wantsCiWait(
        await merge.githubMergeRefusal(stateWith({ readyThisTurn: true }))
      )
    ).toBe(true);
    const failing = await merge.githubMergeRefusal(
      stateWith({ checks: [{ name: "lint", status: "failed" }] })
    );
    expect(merge.wantsCiWait(failing)).toBe(false);
    expect(merge.wantsCiWait(null)).toBe(false);
  });

  test("failures that also fail on the base are called pre-existing, not the branch's", async () => {
    const refusal = await merge.githubMergeRefusal(
      stateWith({
        checks: [
          { name: "unit", status: "failed" },
          { name: "lint", status: "failed" },
        ],
        baseFailing: () => Promise.resolve(["lint"]),
      })
    );
    expect(refusal).toContain(
      "(lint also fails on main, pre-existing; the others are this branch's.)"
    );
  });
});
