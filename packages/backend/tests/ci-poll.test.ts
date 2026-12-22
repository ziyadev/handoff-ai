import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import type { Id } from "../convex/_generated/dataModel";
import type { GithubCheck } from "../convex/github";
import { FakeDb } from "./fake-db";

// The CI poll as the one rule for "CI is done" (threadCiPoll.applyPollResult
// with ciRules.ciVerdict): settling, expected checks, skipped checks, no CI,
// failing at once, draft -> ready, webhooks only restarting the poll, and
// the slow / unreadable windows that end with a `ci-timeout` wake. Same
// in-memory harness as specialists.test.ts.

const ORG = "org_1";
const USER = "user_dana";
const MEMBERS = [
  {
    memberId: "m1",
    userId: USER,
    role: "owner",
    createdAt: 1,
    name: "Dana Lee",
    email: "dana@example.com",
    image: null,
  },
];

const active = () => ({
  userId: USER,
  access: { organization: { id: ORG } },
  permissions: { thread: ["create", "handoff"] },
  isFallback: false,
});

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

const threads = await import("../convex/threads");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");
const orchestratorWake = await import("../convex/orchestratorWake");
const threadCi = await import("../convex/threadCi");
const threadCiPoll = await import("../convex/threadCiPoll");
const threadRuns = await import("../convex/threadRuns");
const githubChecks = await import("../convex/githubChecks");
const { NO_CHECKS_GRACE_MS, SETTLE_MS } = await import("../convex/ciRules");
const { STATUSES_UNREADABLE_KEY, STATUSES_UNREADABLE_NAME } = await import(
  "../convex/github"
);

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  orchestratorRuntime,
  orchestratorWake,
  threadCi,
  threadCiPoll,
  githubChecks,
};

type Row = Record<string, unknown> & { _id: string };
interface Scheduled {
  args: Record<string, unknown>;
  ms: number;
  name: string;
}

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: Scheduled[];

const handlerOf = (name: string): Handler => {
  const [module = "", fn = ""] = name.split(":");
  const registered = MODULES[module]?.[fn] as
    | { _handler?: Handler }
    | undefined;
  if (!registered?._handler) {
    throw new Error(`No handler for ${name}`);
  }
  return registered._handler;
};

const callRef = (ref: unknown, args: unknown) => {
  const config = (args as { config?: { rate?: unknown } } | undefined)?.config;
  if (config?.rate !== undefined) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  const keys = Object.keys((args ?? {}) as object);
  if (keys.length === 1 && keys[0] === "organizationId") {
    return Promise.resolve(MEMBERS);
  }
  return handlerOf(getFunctionName(ref as never))(ctx, args);
};

beforeEach(() => {
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  scheduled = [];
  ctx = {
    db,
    runQuery: callRef,
    runMutation: callRef,
    scheduler: {
      runAfter: (ms: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({ name: getFunctionName(ref as never), args, ms });
        return Promise.resolve("job");
      },
    },
  };
});

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;
const rows = (table: string) => db.rows(table) as Row[];
const scheduledNamed = (name: string) =>
  scheduled.filter((job) => job.name === name);
const wakes = (kind: string) =>
  rows("orchestratorEvents").filter((row) => row.kind === kind);
const statusLines = () =>
  rows("threadActivities")
    .filter((row) => row.type === "event" && row.kind === "status")
    .map((row) => row.text as string);

interface CiRow {
  checksHash?: string;
  headSha?: string;
  notified?: string;
  readyAt?: number;
  seq: number;
  settledAt?: number;
  since: number;
  slowSince?: number;
  state: string;
  verdict?: string;
}
const ciOf = (sessionId: string) =>
  (
    rows("sessions").find((row) => row._id === sessionId) as Row & {
      ci: CiRow;
    }
  ).ci;

/** A thread whose creation turn already finished (lead idle). */
const idleThread = async () => {
  const { threadId } = await run<{ threadId: string }>(threads.create, {
    title: "Checkout fails",
    brief: "Saved cards fail at checkout.",
  });
  const [job] = scheduledNamed("orchestratorRuntime:turn");
  const { events } = await run<{ events: { _id: string }[] }>(
    orchestratorRuntime.pendingEvents,
    { threadId }
  );
  await run(orchestratorRuntime.finishTurn, {
    threadId,
    turnSeq: job?.args.turnSeq,
    consumedIds: events.map((event) => event._id),
  });
  scheduled = [];
  return threadId;
};

const PROFILE = {
  checkNames: ["test", "lint"],
  required: [],
  hasCi: true,
  learnedAt: Date.now(),
};

/** A worker session with a PR card and a running poll (seq 1). */
const setup = async (
  options: {
    cardState?: "draft" | "open";
    profile?: Record<string, unknown> | null;
  } = {}
) => {
  const threadId = await idleThread();
  const installationId = await db.insert("githubInstallations", {
    organizationId: ORG,
    installationId: 7,
  });
  const repositoryId = await db.insert("repositories", {
    organizationId: ORG,
    installationId,
    githubRepoId: 42,
    fullName: "acme/shop",
    defaultBranch: "main",
    ...(options.profile === null
      ? {}
      : { ciProfile: options.profile ?? PROFILE }),
    baseHealth: {
      state: "green",
      failingChecks: [],
      checkedAt: Date.now(),
    },
  });
  const sessionId = await db.insert("sessions", {
    organizationId: ORG,
    threadId,
    agentKey: "fixer",
    roleId: "agentRoles:x",
    harnessId: "claude-code",
    modelId: "m",
    task: "Fix it",
    repositoryId,
    branch: "handoff/hnd-1-fixer",
    prNumber: 19,
    state: "waiting",
    driver: { kind: "agent" },
    costUsd: 0,
    startedAt: 1,
    updatedAt: 1,
  });
  await db.insert("threadActivities", {
    threadId,
    organizationId: ORG,
    at: 5,
    type: "pr",
    authorKey: "fixer",
    authorId: "fixer",
    additions: 1,
    deletions: 0,
    files: 1,
    branch: "handoff/hnd-1-fixer",
    checks: { done: 0, total: 0, state: "passing" },
    number: 19,
    state: options.cardState ?? "open",
    title: "Fix",
    url: "https://github.com/acme/shop/pull/19",
    sessionId,
  });
  const session = rows("sessions").find((row) => row._id === sessionId);
  await threadCiPoll.scheduleCiPoll(ctx as never, session as never, "sha1");
  const { since } = ciOf(sessionId);
  return { threadId, sessionId, repositoryId, since };
};

/**
 * What githubChecks.collectFailures does once GitHub answered: stores each
 * scheduled read's failure rows, then (with `wakeFailed`) sends the failing
 * wake. Returns how many reads ran.
 */
const readFailureDetails = async (
  details: { checkName: string; message: string }[] = []
) => {
  const jobs = scheduledNamed("githubChecks:collectFailures");
  scheduled = scheduled.filter((job) => !jobs.includes(job));
  for (const job of jobs) {
    const { sessionId, headSha, wakeFailed } = job.args as {
      headSha: string;
      sessionId: string;
      wakeFailed?: string[];
    };
    // biome-ignore lint/performance/noAwaitInLoops: in order, like the action.
    await run(githubChecks.storeFailures, {
      sessionId,
      headSha,
      rows: details.map(({ checkName, message }) => ({
        checkKey: `check:${checkName}`,
        checkName,
        summary: "",
        annotations: [{ path: "src/a.ts", line: 3, message }],
        logTail: "",
      })),
    });
    if (wakeFailed) {
      await run(threadCi.notifyFailing, {
        sessionId,
        headSha,
        failed: wakeFailed,
      });
    }
  }
  return jobs.length;
};

const check = (name: string, status: GithubCheck["status"]): GithubCheck => ({
  key: `check:${name}`,
  name,
  status,
});

const pollAt = async (
  sessionId: string,
  now: number,
  checks: GithubCheck[],
  extra: Record<string, unknown> = {}
) =>
  await threadCiPoll.applyPollResult(ctx as never, {
    sessionId: sessionId as Id<"sessions">,
    seq: ciOf(sessionId).seq,
    headSha: "sha1",
    committedAt: ciOf(sessionId).since,
    checks,
    now,
    ...extra,
  });

describe("CI poll verdict", () => {
  test("waits for the expected checks and a settled set, then wakes once", async () => {
    const { sessionId, since } = await setup();
    expect(scheduledNamed("githubChecks:learnProfile")).toHaveLength(0);
    // One fast check passed; the profile expects `lint` too.
    expect(
      await pollAt(sessionId, since + 20_000, [check("test", "passed")])
    ).toBe("continue");
    expect(ciOf(sessionId).verdict).toBe("pending");
    const both = [check("test", "passed"), check("lint", "passed")];
    const t1 = since + 60_000;
    expect(await pollAt(sessionId, t1, both)).toBe("continue");
    expect(ciOf(sessionId).settledAt).toBe(t1);
    expect(await pollAt(sessionId, t1 + SETTLE_MS - 1, both)).toBe("continue");
    expect(wakes("ci")).toHaveLength(0);
    expect(await pollAt(sessionId, t1 + SETTLE_MS, both)).toBe("complete");
    expect(ciOf(sessionId)).toMatchObject({
      state: "complete",
      verdict: "passing",
      settledAt: t1,
    });
    expect(ciOf(sessionId).checksHash).toBeDefined();
    const [wake] = wakes("ci");
    expect(wakes("ci")).toHaveLength(1);
    expect(wake?.text).toBe(
      "CI passed on handoff/hnd-1-fixer (2 checks) for @fixer, PR #19."
    );
  });

  test("a new check appearing resets the settle window", async () => {
    const { sessionId, since } = await setup();
    const both = [check("test", "passed"), check("lint", "passed")];
    await pollAt(sessionId, since, both);
    const t1 = since + 60_000;
    const more = [...both, check("e2e", "running")];
    expect(await pollAt(sessionId, t1, more)).toBe("continue");
    expect(ciOf(sessionId).settledAt).toBe(t1);
    const t2 = t1 + 30_000;
    const done = [...both, check("e2e", "passed")];
    expect(await pollAt(sessionId, t2, done)).toBe("continue");
    expect(await pollAt(sessionId, since + SETTLE_MS, done)).toBe("continue");
    expect(await pollAt(sessionId, t2 + SETTLE_MS, done)).toBe("complete");
    expect(wakes("ci")[0]?.text).toContain("(3 checks)");
  });

  test("all skipped never completes as passed; it ends as none", async () => {
    const { sessionId, since } = await setup();
    const skipped = [check("test", "skipped"), check("lint", "skipped")];
    for (const offset of [0, 5 * 60_000]) {
      // biome-ignore lint/performance/noAwaitInLoops: polls apply in order.
      expect(await pollAt(sessionId, since + offset, skipped)).toBe("continue");
    }
    expect(ciOf(sessionId).verdict).toBe("pending");
    expect(await pollAt(sessionId, since + 20 * 60_000, skipped)).toBe("none");
    expect(ciOf(sessionId)).toMatchObject({ state: "none", verdict: "none" });
    expect(wakes("ci")).toHaveLength(0);
    // Skipped checks aren't stored as session check rows.
    expect(rows("sessionChecks")).toHaveLength(0);
  });

  test("zero checks completes as none after the grace, longer with CI", async () => {
    const withCi = await setup();
    const late = withCi.since + 4 * 60_000;
    expect(await pollAt(withCi.sessionId, late, [])).toBe("continue");
    expect(
      await pollAt(withCi.sessionId, withCi.since + NO_CHECKS_GRACE_MS, [])
    ).toBe("none");
    const noCi = await setup({
      profile: { checkNames: [], required: [], hasCi: false, learnedAt: 1 },
    });
    expect(await pollAt(noCi.sessionId, noCi.since + 4 * 60_000, [])).toBe(
      "none"
    );
    expect(ciOf(noCi.sessionId).state).toBe("none");
    expect(wakes("ci")).toHaveLength(0);
    // An old profile is re-learned when the poll starts.
    expect(scheduledNamed("githubChecks:learnProfile")).toHaveLength(1);
  });

  test("a failed check wakes once its failure details are read, once, and polling continues slowly (HND-92)", async () => {
    const { sessionId, since, threadId } = await setup();
    await db.insert("threadAgents", {
      threadId,
      organizationId: ORG,
      key: "fixer",
      kind: "worker",
      sessionId,
    });
    const leadRead = async () =>
      await run<{ detailsPending: boolean; failures: unknown[] }>(
        githubChecks.leadFailures,
        { threadId, agentKey: "@fixer" }
      );
    const failing = [check("test", "failed"), check("lint", "running")];
    expect(await pollAt(sessionId, since + 20_000, failing)).toBe("continue");
    // Not before the details are in: the woken lead reads them first thing.
    expect(wakes("ci")).toHaveLength(0);
    expect(ciOf(sessionId).notified).toBeUndefined();
    expect(await leadRead()).toMatchObject({
      detailsPending: true,
      failing: true,
      failures: [],
    });
    expect(scheduledNamed("githubChecks:collectFailures")[0]?.args).toEqual({
      sessionId,
      headSha: "sha1",
      wakeFailed: ["test"],
    });
    const [fallback] = scheduledNamed("threadCi:notifyFailing");
    expect(fallback?.ms).toBe(threadCi.FAILING_NOTIFY_DELAY_MS);
    expect(
      await readFailureDetails([
        { checkName: "test", message: "expected 2 to be 3" },
      ])
    ).toBe(1);
    expect(wakes("ci")).toHaveLength(1);
    expect(wakes("ci")[0]?.text).toContain("- test: expected 2 to be 3");
    const lead = await leadRead();
    expect(lead).toMatchObject({ detailsPending: false, failing: true });
    expect(lead.failures).toHaveLength(1);
    // The 20 s fallback finds the wake sent and adds nothing.
    await run(threadCi.notifyFailing, fallback?.args);
    expect(wakes("ci")).toHaveLength(1);
    expect(wakes("ci")[0]?.text).toContain(
      "CI failed on handoff/hnd-1-fixer for @fixer, PR #19. Failing because of this branch: `test`."
    );
    expect(wakes("ci")[0]?.text).toContain("read_ci_failures");
    expect(scheduledNamed("threadCiPoll:poll").at(-1)?.ms).toBe(
      threadCiPoll.SLOW_INTERVAL_MS
    );
    expect(await pollAt(sessionId, since + 60_000, failing)).toBe("continue");
    expect(wakes("ci")).toHaveLength(1);
    const done = [check("test", "failed"), check("lint", "passed")];
    expect(await pollAt(sessionId, since + 120_000, done)).toBe("complete");
    expect(wakes("ci")).toHaveLength(1);
    expect(ciOf(sessionId).verdict).toBe("failing");
  });

  test("a failing wake whose details can't be read still goes out at once", async () => {
    const { sessionId, since } = await setup();
    await pollAt(sessionId, since + 20_000, [check("test", "failed")]);
    const [job] = scheduledNamed("githubChecks:collectFailures");
    // No GitHub App configured here: the read throws and is logged.
    const { warn } = console;
    console.warn = () => undefined;
    try {
      await run(githubChecks.collectFailures, job?.args);
    } finally {
      console.warn = warn;
    }
    expect(wakes("ci")).toHaveLength(1);
    expect(ciOf(sessionId).notified).toBe("sha1:failing");
  });

  test("a failing wake is dropped when the head moved before its details came", async () => {
    const { sessionId, since } = await setup();
    await pollAt(sessionId, since + 20_000, [check("test", "failed")]);
    const [fallback] = scheduledNamed("threadCi:notifyFailing");
    const session = rows("sessions").find((row) => row._id === sessionId);
    await threadCiPoll.scheduleCiPoll(ctx as never, session as never, "sha2");
    await readFailureDetails();
    await run(threadCi.notifyFailing, fallback?.args);
    expect(wakes("ci")).toHaveLength(0);
  });

  test("a failing verdict with stale base health waits for a fresh read", async () => {
    const { sessionId, since, repositoryId } = await setup();
    await db.patch("repositories", repositoryId, { baseHealth: undefined });
    await pollAt(sessionId, since + 20_000, [check("test", "failed")]);
    expect(wakes("ci")).toHaveLength(0);
    expect(scheduledNamed("baseHealth:refresh")[0]?.args).toMatchObject({
      repositoryId,
      force: true,
    });
    // The details alone don't send it: the base read is still due.
    expect(
      scheduledNamed("githubChecks:collectFailures")[0]?.args.wakeFailed
    ).toBeUndefined();
    await readFailureDetails();
    expect(wakes("ci")).toHaveLength(0);
    const [delayed] = scheduledNamed("threadCi:notifyFailing");
    expect(delayed?.ms).toBe(threadCi.FAILING_NOTIFY_DELAY_MS);
    await run(threadCi.notifyFailing, delayed?.args);
    expect(wakes("ci")).toHaveLength(1);
  });
});

describe("CI poll restarts", () => {
  test("draft -> open resets the verdict and restarts the poll", async () => {
    const { sessionId, since } = await setup({ cardState: "draft" });
    const failing = [check("test", "failed"), check("lint", "running")];
    await pollAt(sessionId, since, failing);
    await readFailureDetails();
    expect(ciOf(sessionId).notified).toBe("sha1:failing");
    scheduled = [];
    const outcome = await pollAt(sessionId, since + 1000, failing, {
      pr: {
        additions: 1,
        deletions: 0,
        files: 1,
        title: "Fix",
        state: "open",
      },
    });
    expect(outcome).toBe("stale");
    const ci = ciOf(sessionId);
    expect(ci).toMatchObject({ seq: 2, state: "polling" });
    expect(ci.readyAt).toBeDefined();
    expect(ci.verdict).toBeUndefined();
    expect(ci.notified).toBeUndefined();
    expect(scheduledNamed("threadCiPoll:poll")[0]?.args).toMatchObject({
      seq: 2,
    });
    // The ready PR's failure is reported again, once the settle window
    // after "ready" is over (the merge gate refuses until then).
    const readyAt = ci.readyAt ?? 0;
    expect(await pollAt(sessionId, readyAt + 1000, failing)).toBe("continue");
    expect(ciOf(sessionId).verdict).toBe("pending");
    expect(wakes("ci")).toHaveLength(1);
    await pollAt(sessionId, readyAt + SETTLE_MS, failing);
    await readFailureDetails();
    expect(wakes("ci")).toHaveLength(2);
  });

  test("mark_pr_ready on a draft whose checks already finished wakes after the settle window (HND-91)", async () => {
    const { sessionId, since, threadId } = await setup({ cardState: "draft" });
    // The draft's only check failed and finished: woken once, poll over.
    const done = [check("main", "failed")];
    expect(await pollAt(sessionId, since + 20_000, done)).toBe("complete");
    await readFailureDetails();
    expect(wakes("ci")).toHaveLength(1);
    // A person approved merging this head anyway.
    const approvalId = await db.insert("threadActivities", {
      threadId,
      organizationId: ORG,
      type: "approval",
      at: since + 30_000,
      authorId: "handoff",
      question: "Merge anyway?",
      detail: "",
      state: "approved",
      resolvedAt: since + 40_000,
      purpose: { kind: "merge", agent: "fixer" },
    });
    await db.insert("approvalHeads", {
      threadId,
      activityId: approvalId,
      headSha: "sha1",
    });
    scheduled = [];
    // mark_pr_ready flips the card itself: the webhook and the poll then see
    // no draft -> open change, so it must restart CI watching here.
    await run(threadRuns.recordPullRequestReady, { sessionId, wasDraft: true });
    const ci = ciOf(sessionId);
    expect(ci).toMatchObject({ seq: 2, state: "polling" });
    expect(ci.readyAt).toBeDefined();
    expect(ci.verdict).toBeUndefined();
    expect(ci.notified).toBeUndefined();
    expect(scheduledNamed("threadCiPoll:poll")).toHaveLength(1);
    const card = rows("threadActivities").find((row) => row.type === "pr");
    expect(card?.state).toBe("open");
    // No new run starts on "ready" (CI triggers on push only): the same
    // complete set is held as pending during the settle window...
    const readyAt = ci.readyAt ?? 0;
    expect(await pollAt(sessionId, readyAt + 20_000, done)).toBe("continue");
    expect(ciOf(sessionId)).toMatchObject({
      state: "polling",
      verdict: "pending",
    });
    expect(wakes("ci")).toHaveLength(1);
    // ...then re-used: the lead is woken once and told to merge.
    expect(await pollAt(sessionId, readyAt + SETTLE_MS, done)).toBe("complete");
    expect(ciOf(sessionId).verdict).toBe("failing");
    await readFailureDetails();
    expect(wakes("ci")).toHaveLength(2);
    const text = String(wakes("ci")[1]?.text);
    expect(text).toContain("already approved merging this PR at this commit");
    expect(text).toContain("Call merge_pull_request now.");
    // Nothing more for the same head.
    await pollAt(sessionId, readyAt + SETTLE_MS + 60_000, done);
    expect(wakes("ci")).toHaveLength(2);
  });

  test("mark_pr_ready on a PR that was already ready leaves CI alone", async () => {
    const { sessionId, since } = await setup();
    await pollAt(sessionId, since + 20_000, [check("test", "failed")]);
    scheduled = [];
    await run(threadRuns.recordPullRequestReady, {
      sessionId,
      wasDraft: false,
    });
    expect(ciOf(sessionId).readyAt).toBeUndefined();
    expect(scheduledNamed("threadCiPoll:poll")).toHaveLength(0);
  });

  test("a ready PR with no checks at all wakes the lead once with none", async () => {
    const { sessionId } = await setup({ cardState: "draft" });
    await run(threadRuns.recordPullRequestReady, { sessionId, wasDraft: true });
    const { readyAt = 0 } = ciOf(sessionId);
    expect(await pollAt(sessionId, readyAt + SETTLE_MS, [])).toBe("continue");
    expect(wakes("ci")).toHaveLength(0);
    expect(
      await pollAt(sessionId, readyAt + NO_CHECKS_GRACE_MS + 1000, [])
    ).toBe("none");
    expect(wakes("ci")).toHaveLength(1);
    expect(wakes("ci")[0]?.text).toContain(
      "No CI ran on handoff/hnd-1-fixer for @fixer, PR #19 after the PR was marked ready"
    );
  });

  test("a completed webhook run schedules a poll and doesn't wake by itself", async () => {
    const { sessionId, since } = await setup();
    const both = [check("test", "passed"), check("lint", "passed")];
    await pollAt(sessionId, since, both);
    await pollAt(sessionId, since + SETTLE_MS, both);
    expect(wakes("ci")).toHaveLength(1);
    scheduled = [];
    const event = {
      kind: "run",
      repo: "acme/shop",
      branch: "handoff/hnd-1-fixer",
      runKey: "run:9",
      headSha: "sha2",
      name: "CI",
      status: "failed",
      installationId: 7,
      repoId: 42,
    };
    expect(await run(threadCi.onGithubEvent, { event })).toBe(1);
    expect(wakes("ci")).toHaveLength(1);
    const [poll] = scheduledNamed("threadCiPoll:poll");
    expect(poll?.ms).toBe(threadCi.WEBHOOK_POLL_DELAY_MS);
    expect(ciOf(sessionId)).toMatchObject({
      state: "polling",
      headSha: "sha2",
    });
    // A new head drops the old fingerprint.
    expect(ciOf(sessionId).checksHash).toBeUndefined();
    // While that poll runs, more completed runs for the head leave it alone.
    scheduled = [];
    await run(threadCi.onGithubEvent, {
      event: { ...event, runKey: "run:10", status: "passed" },
    });
    expect(scheduledNamed("threadCiPoll:poll")).toHaveLength(0);
  });
});

describe("CI poll windows", () => {
  test("after 30 minutes it polls every 5 minutes and says so once", async () => {
    const { sessionId, since } = await setup();
    const running = [check("test", "running")];
    const t1 = since + threadCiPoll.POLL_MAX_MS + 1000;
    expect(await pollAt(sessionId, t1, running)).toBe("continue");
    expect(scheduledNamed("threadCiPoll:poll").at(-1)?.ms).toBe(
      threadCiPoll.SLOW_INTERVAL_MS
    );
    expect(ciOf(sessionId).slowSince).toBe(t1);
    expect(await pollAt(sessionId, t1 + 300_000, running)).toBe("continue");
    expect(statusLines()).toEqual([
      "CI is running on PR #19 (1 check); waiting for it to finish",
      "CI on PR #19 is still running; checking every 5 minutes",
    ]);
    expect(wakes("ci-timeout")).toHaveLength(0);
  });

  test("at 6 hours it stops and wakes the owner with ci-timeout", async () => {
    const { sessionId, since } = await setup();
    const end = since + threadCiPoll.SLOW_POLL_MAX_MS;
    expect(await pollAt(sessionId, end, [check("test", "running")])).toBe(
      "timeout"
    );
    expect(ciOf(sessionId).state).toBe("timeout");
    const [wake] = wakes("ci-timeout");
    expect(wake?.text).toBe(
      "CI on handoff/hnd-1-fixer did not finish in 6 hours (still running: test). Decide: wait longer with wait on timer, or ask a person with request_human."
    );
  });

  test("a branch unreadable for 15 minutes stops and wakes the owner", async () => {
    const { sessionId, since } = await setup();
    const early = await pollAt(sessionId, since + 60_000, [], {
      headSha: undefined,
      error: "GitHub 502",
    });
    expect(early).toBe("continue");
    const late = await pollAt(sessionId, since + 15 * 60_000, [], {
      headSha: undefined,
      error: "GitHub 502",
    });
    expect(late).toBe("timeout");
    expect(wakes("ci-timeout")[0]?.text).toBe(
      "CI status for handoff/hnd-1-fixer could not be read for 15 minutes (GitHub 502). Decide: wait longer with wait on timer, or ask a person with request_human."
    );
    expect(statusLines()).toEqual([
      "couldn't read CI status for PR #19; stopped watching it",
    ]);
  });
});

describe("CI review fixes", () => {
  const runEvent = (headSha: string, status: string) => ({
    event: {
      kind: "run",
      repo: "acme/shop",
      branch: "handoff/hnd-1-fixer",
      runKey: "run:old",
      headSha,
      name: "CI",
      status,
      installationId: 7,
      repoId: 42,
    },
  });

  test("a failing wake survives an older commit's webhook during the base-read delay", async () => {
    const { sessionId, since, repositoryId } = await setup();
    await db.patch("repositories", repositoryId, { baseHealth: undefined });
    const failing = [check("test", "failed")];
    await pollAt(sessionId, since + 20_000, failing);
    expect(wakes("ci")).toHaveLength(0);
    // Not marked sent until the delayed wake goes out.
    expect(ciOf(sessionId).notified).toBeUndefined();
    const [delayed] = scheduledNamed("threadCi:notifyFailing");
    // A completed run for an older commit restarts the poll on that sha.
    await run(threadCi.onGithubEvent, runEvent("sha0", "passed"));
    expect(ciOf(sessionId).headSha).toBe("sha0");
    await run(threadCi.notifyFailing, delayed?.args);
    expect(wakes("ci")).toHaveLength(0);
    // The restarted poll reads the real head and reports the failure.
    scheduled = [];
    await pollAt(sessionId, since + 40_000, failing);
    const [again] = scheduledNamed("threadCi:notifyFailing");
    await run(threadCi.notifyFailing, again?.args);
    expect(wakes("ci")).toHaveLength(1);
    expect(ciOf(sessionId).notified).toBe("sha1:failing");
    // A second delayed wake for the same head doesn't repeat it.
    await run(threadCi.notifyFailing, again?.args);
    expect(wakes("ci")).toHaveLength(1);
  });

  test("a stale-red base sharing the failed name waits for a forced read", async () => {
    const { sessionId, since, repositoryId } = await setup();
    await db.patch("repositories", repositoryId, {
      baseHealth: {
        state: "red",
        failingChecks: ["test"],
        checkedAt: Date.now(),
      },
    });
    await pollAt(sessionId, since + 20_000, [check("test", "failed")]);
    expect(wakes("ci")).toHaveLength(0);
    expect(scheduledNamed("baseHealth:refresh")[0]?.args).toMatchObject({
      force: true,
    });
    expect(scheduledNamed("threadCi:notifyFailing")).toHaveLength(1);
  });

  test("a closed thread gets no CI wake and the poll stops", async () => {
    const { sessionId, since, threadId } = await setup();
    await db.patch("threads", threadId, { status: "cancelled" });
    scheduled = [];
    expect(
      await pollAt(sessionId, since + 20_000, [check("test", "failed")])
    ).toBe("complete");
    expect(ciOf(sessionId).state).toBe("complete");
    expect(wakes("ci")).toHaveLength(0);
    expect(scheduledNamed("threadCiPoll:poll")).toHaveLength(0);
  });

  test("a merged PR stops the poll without a CI wake", async () => {
    const { sessionId, since } = await setup();
    const outcome = await pollAt(
      sessionId,
      since + 20_000,
      [check("test", "failed")],
      {
        pr: {
          additions: 1,
          deletions: 0,
          files: 1,
          title: "Fix",
          state: "merged",
        },
      }
    );
    expect(outcome).toBe("complete");
    expect(wakes("ci")).toHaveLength(0);
    expect(wakes("pr-merged")).toHaveLength(1);
  });

  test("a delayed failing wake is dropped once the thread closed", async () => {
    const { sessionId, since, repositoryId, threadId } = await setup();
    await db.patch("repositories", repositoryId, { baseHealth: undefined });
    await pollAt(sessionId, since + 20_000, [check("test", "failed")]);
    const [delayed] = scheduledNamed("threadCi:notifyFailing");
    await db.patch("threads", threadId, { status: "done" });
    await run(threadCi.notifyFailing, delayed?.args);
    expect(wakes("ci")).toHaveLength(0);
  });

  test("more than 50 checks don't add rows on every poll", async () => {
    const { sessionId, since } = await setup();
    const many = Array.from({ length: 80 }, (_, index) =>
      check(`job ${index}`, "running")
    );
    await pollAt(sessionId, since + 20_000, many);
    expect(rows("sessionChecks")).toHaveLength(80);
    await pollAt(sessionId, since + 60_000, many);
    await pollAt(sessionId, since + 120_000, many);
    expect(rows("sessionChecks")).toHaveLength(80);
    const [card] = rows("threadActivities").filter((row) => row.type === "pr");
    expect(card?.checks).toMatchObject({ total: 80 });
  });

  test("unreadable statuses keep CI pending and say what to grant, once", async () => {
    const { sessionId, since } = await setup();
    const checks: GithubCheck[] = [
      check("test", "passed"),
      check("lint", "passed"),
      {
        key: STATUSES_UNREADABLE_KEY,
        name: STATUSES_UNREADABLE_NAME,
        status: "running",
      },
    ];
    await pollAt(sessionId, since, checks);
    expect(await pollAt(sessionId, since + SETTLE_MS, checks)).toBe("continue");
    expect(ciOf(sessionId).verdict).toBe("pending");
    expect(wakes("ci")).toHaveLength(1);
    expect(wakes("ci")[0]?.text).toContain('"Commit statuses: read"');
    expect(await pollAt(sessionId, since + SETTLE_MS + 60_000, checks)).toBe(
      "continue"
    );
    expect(wakes("ci")).toHaveLength(1);
    // Granted: the statuses are read and CI passes.
    const granted = [check("test", "passed"), check("lint", "passed")];
    const t1 = since + SETTLE_MS + 120_000;
    await pollAt(sessionId, t1, granted);
    expect(await pollAt(sessionId, t1 + SETTLE_MS, granted)).toBe("complete");
    expect(wakes("ci")).toHaveLength(2);
    expect(wakes("ci")[1]?.text).toContain("CI passed");
  });
});

describe("CI poll and the merge gate", () => {
  test("an older profile's Dependabot (main-push only) doesn't hold the PR's verdict", async () => {
    const { sessionId, since } = await setup({
      profile: { ...PROFILE, checkNames: ["test", "lint", "Dependabot"] },
    });
    const both = [check("test", "passed"), check("lint", "passed")];
    const t1 = since + 20_000;
    expect(await pollAt(sessionId, t1, both)).toBe("continue");
    expect(await pollAt(sessionId, t1 + SETTLE_MS, both)).toBe("complete");
    expect(ciOf(sessionId).verdict).toBe("passing");
  });

  test("ensureCiPoll starts a poll when none runs, keeps a running one, restarts for a new head", async () => {
    const { sessionId, since } = await setup();
    const both = [check("test", "passed"), check("lint", "failed")];
    expect(await pollAt(sessionId, since + 20_000, both)).toBe("complete");
    await readFailureDetails();
    const session = () =>
      rows("sessions").find((row) => row._id === sessionId) as never;
    scheduled = [];
    // Finished (failing): a gate refusal for pending CI starts a new chain.
    expect(await threadCi.ensureCiPoll(ctx as never, session(), "sha1")).toBe(
      true
    );
    expect(ciOf(sessionId)).toMatchObject({ seq: 2, state: "polling" });
    expect(scheduledNamed("threadCiPoll:poll")).toHaveLength(1);
    // Restarted for the lead's wait: the unchanged outcome is reported again.
    expect(ciOf(sessionId).notified).toBeUndefined();
    expect(wakes("ci")).toHaveLength(1);
    expect(await pollAt(sessionId, ciOf(sessionId).since + 20_000, both)).toBe(
      "complete"
    );
    await readFailureDetails();
    expect(wakes("ci")).toHaveLength(2);
    scheduled = [];
    await threadCi.ensureCiPoll(ctx as never, session(), "sha1");
    expect(ciOf(sessionId).seq).toBe(3);
    // Already polling this head: left alone.
    await threadCi.ensureCiPoll(ctx as never, session(), "sha1");
    expect(ciOf(sessionId).seq).toBe(3);
    expect(scheduledNamed("threadCiPoll:poll")).toHaveLength(1);
    // A newer head than the poll's: restarted for it.
    await threadCi.ensureCiPoll(ctx as never, session(), "sha2");
    expect(ciOf(sessionId)).toMatchObject({
      seq: 4,
      state: "polling",
      headSha: "sha2",
    });
  });
});
