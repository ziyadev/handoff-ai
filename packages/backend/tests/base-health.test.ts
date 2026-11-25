import { beforeEach, describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import type { Id } from "../convex/_generated/dataModel";
import {
  BASE_HEALTH_STALE_MS,
  baseHealthFor,
  needsBaseRefreshFor,
  observeBase,
  recordBaseHealth,
  refresh,
} from "../convex/baseHealth";
import { failingCiText, onGithubEvent } from "../convex/threadCi";
import { FakeDb } from "./fake-db";

// Base-branch CI health, read once per repository (baseHealth.ts), and the
// failing wake text that separates this branch's failures from the
// pre-existing ones on the base branch (threadCi.failingCiText).

const ORG = "org_1";
const NOW = 1_700_000_000_000;

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let scheduled: { args: Record<string, unknown>; name: string }[];
let ctx: Record<string, unknown>;

beforeEach(() => {
  db = new FakeDb();
  scheduled = [];
  ctx = {
    db,
    scheduler: {
      runAfter: (_ms: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({ name: getFunctionName(ref as never), args });
        return Promise.resolve("job");
      },
    },
  };
});

const insertRepository = async () => {
  const installationId = await db.insert("githubInstallations", {
    organizationId: ORG,
    installationId: 7,
  });
  return (await db.insert("repositories", {
    organizationId: ORG,
    installationId,
    githubRepoId: 42,
    fullName: "acme/shop",
    defaultBranch: "main",
  })) as Id<"repositories">;
};

const stored = (id: string) =>
  (db.rows("repositories") as Row[]).find((row) => row._id === id)
    ?.baseHealth as Record<string, unknown> | undefined;

const red = (names: string[]) => ({
  state: "red" as const,
  headSha: "abcdef1234",
  failingChecks: names,
});

describe("recordBaseHealth", () => {
  test("stores red with names and since, and reports it once", async () => {
    const id = await insertRepository();
    const first = await recordBaseHealth(ctx as never, id, red(["e2e"]), NOW);
    expect(first.notified).toBe(true);
    expect(stored(id)).toMatchObject({
      state: "red",
      failingChecks: ["e2e"],
      headSha: "abcdef1234",
      since: NOW,
      notifiedAt: NOW,
      checkedAt: NOW,
    });
    const second = await recordBaseHealth(
      ctx as never,
      id,
      red(["e2e", "lint"]),
      NOW + 60_000
    );
    expect(second.notified).toBe(false);
    expect(stored(id)).toMatchObject({
      failingChecks: ["e2e", "lint"],
      since: NOW,
      notifiedAt: NOW,
      checkedAt: NOW + 60_000,
    });
  });

  test("a failed read in between doesn't report red again", async () => {
    const id = await insertRepository();
    await recordBaseHealth(ctx as never, id, red(["e2e"]), NOW);
    await recordBaseHealth(
      ctx as never,
      id,
      { state: "unknown", failingChecks: [] },
      NOW + 1000
    );
    const again = await recordBaseHealth(
      ctx as never,
      id,
      red(["e2e"]),
      NOW + 2000
    );
    expect(again.notified).toBe(false);
    expect(stored(id)?.since).toBe(NOW);
  });

  test("green clears since and notifiedAt", async () => {
    const id = await insertRepository();
    await recordBaseHealth(ctx as never, id, red(["e2e"]), NOW);
    await recordBaseHealth(
      ctx as never,
      id,
      { state: "green", headSha: "fff", failingChecks: [] },
      NOW + 1000
    );
    const health = stored(id);
    expect(health).toMatchObject({ state: "green", failingChecks: [] });
    expect(health?.since).toBeUndefined();
    expect(health?.notifiedAt).toBeUndefined();
    // Red again later is a new spell: reported again.
    const next = await recordBaseHealth(
      ctx as never,
      id,
      red(["lint"]),
      NOW + 2000
    );
    expect(next.notified).toBe(true);
  });
});

describe("baseHealthFor", () => {
  test("returns the stored state, unknown when absent or stale", async () => {
    const id = await insertRepository();
    expect(await baseHealthFor(ctx as never, id, NOW)).toEqual({
      state: "unknown",
      failingChecks: [],
    });
    await recordBaseHealth(ctx as never, id, red(["e2e"]), NOW);
    expect(await baseHealthFor(ctx as never, id, NOW + 1000)).toMatchObject({
      state: "red",
      failingChecks: ["e2e"],
      headSha: "abcdef1234",
    });
    expect(
      await baseHealthFor(ctx as never, id, NOW + BASE_HEALTH_STALE_MS)
    ).toEqual({ state: "unknown", failingChecks: [] });
  });

  test("observeBase reads a settled commit", () => {
    expect(observeBase(null)).toEqual({ state: "unknown", failingChecks: [] });
    expect(
      observeBase({
        sha: "s",
        checks: [
          { name: "e2e", status: "failed" },
          { name: "lint", status: "passed" },
          { name: "docs", status: "skipped" },
        ],
      })
    ).toEqual({ state: "red", headSha: "s", failingChecks: ["e2e"] });
    expect(
      observeBase({ sha: "s", checks: [{ name: "lint", status: "passed" }] })
    ).toEqual({ state: "green", headSha: "s", failingChecks: [] });
  });
});

describe("failing CI wake text", () => {
  const base = {
    state: "red" as const,
    failingChecks: ["e2e", "flaky"],
    headSha: "abcdef1234",
  };
  const input = {
    agentKey: "fixer",
    branch: "handoff/hnd-1-fixer",
    baseBranch: "main",
    prNumber: 19,
    base,
  };

  test("only this branch's failures", () => {
    const text = failingCiText({
      ...input,
      failed: ["unit"],
      headlines: new Map([["unit", "expected 2, got 3"]]),
    });
    expect(text).toBe(
      [
        "CI failed on handoff/hnd-1-fixer for @fixer, PR #19. Failing because of this branch: `unit`.",
        "- unit: expected 2, got 3",
        "read_ci_failures has the logs; tell the worker to call get_ci_failures.",
      ].join("\n")
    );
  });

  test("mixed: pre-existing failures are named apart", () => {
    const text = failingCiText({ ...input, failed: ["unit", "e2e"] });
    expect(text).toContain("Failing because of this branch: `unit`.");
    expect(text).toContain(
      "Also failing on main since abcdef1 (pre-existing): `e2e`. Do not diagnose or fix those here."
    );
  });

  test("every failure pre-existing: don't fix, ask about merging", () => {
    const text = failingCiText({ ...input, failed: ["e2e"] });
    expect(text).toBe(
      "CI failed on handoff/hnd-1-fixer for @fixer, PR #19. Every failing check on this PR also fails on main (pre-existing): `e2e`. Do not have a worker diagnose or fix it. If the work is otherwise done, ask a person whether to merge anyway (request_human or request_approval with purpose merge)."
    );
  });

  test("an unknown base counts every failure as this branch's", () => {
    const text = failingCiText({
      ...input,
      base: { state: "unknown", failingChecks: [] },
      failed: ["e2e"],
    });
    expect(text).toContain("Failing because of this branch: `e2e`.");
  });
});

describe("default-branch runs", () => {
  const runEvent = (branch: string, status: string) => ({
    event: {
      kind: "run",
      repo: "acme/shop",
      branch,
      runKey: "run:1",
      headSha: "abc",
      name: "CI",
      status,
      installationId: 7,
      repoId: 42,
    },
  });
  const handler = (onGithubEvent as unknown as { _handler: Handler })._handler;

  test("a completed run on the default branch schedules a refresh", async () => {
    const id = await insertRepository();
    expect(await handler(ctx, runEvent("main", "failed"))).toBe(0);
    expect(scheduled).toEqual([
      { name: "baseHealth:refresh", args: { repositoryId: id } },
    ]);
  });

  test("running runs and other branches don't", async () => {
    await insertRepository();
    await handler(ctx, runEvent("main", "running"));
    await handler(ctx, runEvent("feature", "passed"));
    expect(scheduled).toEqual([]);
  });
});

describe("fresh base reads for classifying failures", () => {
  test("a red base sharing a failed name needs a fresh read, even if recent", () => {
    const recent = { checkedAt: NOW - 60_000, failingChecks: ["test"] };
    expect(
      needsBaseRefreshFor({ ...recent, state: "red" }, ["test"], NOW)
    ).toBe(true);
    // Red on other names, or green, and recent: the stored state will do.
    expect(
      needsBaseRefreshFor({ ...recent, state: "red" }, ["lint"], NOW)
    ).toBe(false);
    expect(
      needsBaseRefreshFor(
        { state: "green", failingChecks: [], checkedAt: NOW - 60_000 },
        ["test"],
        NOW
      )
    ).toBe(false);
    expect(
      needsBaseRefreshFor({ state: "unknown", failingChecks: [] }, [], NOW)
    ).toBe(true);
  });

  test("refresh skips the 10-minute throttle while the stored base is red", async () => {
    const handler = (refresh as unknown as { _handler: Handler })._handler;
    const recorded: unknown[] = [];
    const target = (baseState: string) => ({
      fullName: "acme/shop",
      githubRepoId: 42,
      installationId: 7,
      defaultBranch: "main",
      baseCheckedAt: Date.now() - 60_000,
      baseState,
    });
    const actionCtx = (baseState: string) => ({
      runQuery: () => Promise.resolve(target(baseState)),
      runMutation: (_ref: unknown, args: unknown) => {
        recorded.push(args);
        return Promise.resolve(null);
      },
    });
    const repositoryId = "repositories:1";
    await handler(actionCtx("green"), { repositoryId });
    expect(recorded).toHaveLength(0);
    // Red: read again (here GitHub isn't configured, so the read is unknown).
    await handler(actionCtx("red"), { repositoryId });
    expect(recorded).toHaveLength(1);
  });
});
