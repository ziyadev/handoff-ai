import { beforeEach, describe, expect, mock, test } from "bun:test";
import { setTimeout as sleep } from "node:timers/promises";
import { getFunctionName } from "convex/server";
import type { Id } from "../convex/_generated/dataModel";
import type { ActionCtx } from "../convex/_generated/server";
import { SETTLE_MS } from "../convex/ciRules";
import { FakeDb } from "./fake-db";

// Specialist orchestrators, CI polling and the other thread fixes from the
// end-to-end run (docs/threads-runtime-design.md): per-orchestrator wake
// queues, hand-off -> specialist turn -> report -> lead, recall, the pull
// CI fallback (upsert + wake once, shared with webhooks), draft PRs by
// default, update summaries and session end reasons. Same in-memory harness
// as threads.test.ts.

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
const threadOps = await import("../convex/threadOps");
const orchestratorWake = await import("../convex/orchestratorWake");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");
const sessions = await import("../convex/sessions");
const threadCi = await import("../convex/threadCi");
const threadCiPoll = await import("../convex/threadCiPoll");
const threadSummaries = await import("../convex/threadSummaries");
const { buildTurnContext } = await import("../convex/orchestratorPrompt");
const { runTool, newTurnState, toolNamesFor } = await import(
  "../convex/orchestratorTools"
);
const { seedFullTeam } = await import("./fixtures/full-team");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  threadOps,
  orchestratorWake,
  orchestratorRuntime,
  sessions,
  threadCi,
  threadCiPoll,
  threadSummaries,
};

type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: { args: Record<string, unknown>; name: string }[];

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

beforeEach(async () => {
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
      runAfter: (_ms: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({ name: getFunctionName(ref as never), args });
        return Promise.resolve("job");
      },
    },
  };
  await seedFullTeam(ctx as never, ORG);
});

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;
const rows = (table: string) => db.rows(table) as Row[];
const scheduledNamed = (name: string) =>
  scheduled.filter((job) => job.name === name);
const agentRow = (key: string) =>
  rows("threadAgents").find((row) => row.key === key) as Row & {
    turn?: { pendingWakes: number; running: boolean; turnSeq?: number };
  };
const threadRow = (id: string) =>
  rows("threads").find((row) => row._id === id) as Row & {
    orchestrator: { running: boolean; turnSeq?: number };
  };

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

const handOffToQa = async (threadId: string) =>
  await run<{ agentKey: string }>(threadOps.handOff, {
    threadId,
    orchestratorSlug: "qa",
    summary: "Review PR #19",
    task: "Read PR #19 and say if it is safe to merge.",
    reason: "Needs a QA look",
  });

describe("specialist orchestrators", () => {
  test("hand-off wakes the specialist on its own queue, not the lead", async () => {
    const threadId = await idleThread();
    const { agentKey } = await handOffToQa(threadId);
    expect(agentKey).toBe("qa");
    const turns = scheduledNamed("orchestratorRuntime:turn");
    expect(turns).toHaveLength(1);
    expect(turns[0]?.args).toMatchObject({ agentKey: "qa", turnSeq: 1 });
    expect(threadRow(threadId).orchestrator.running).toBe(false);
    expect(agentRow("qa").turn?.running).toBe(true);
    const { events: leadEvents } = await run<{ events: unknown[] }>(
      orchestratorRuntime.pendingEvents,
      {
        threadId,
      }
    );
    expect(leadEvents).toHaveLength(0);
    const { events: qaEvents } = await run<{
      events: { kind: string; text: string }[];
    }>(orchestratorRuntime.pendingEvents, { threadId, agentKey: "qa" });
    expect(qaEvents.map((event) => event.kind)).toEqual(["handoff"]);
    expect(qaEvents[0]?.text).toContain("Read PR #19");
  });

  test("wakes are serialized per orchestrator: lead and specialist turns don't block each other", async () => {
    const threadId = await idleThread();
    await handOffToQa(threadId);
    // More events for QA while its turn runs: coalesced, no second QA turn.
    await run(orchestratorWake.wake, { threadId, reason: "x", agentKey: "qa" });
    expect(
      scheduledNamed("orchestratorRuntime:turn").filter(
        (job) => job.args.agentKey === "qa"
      )
    ).toHaveLength(1);
    expect(agentRow("qa").turn?.pendingWakes).toBe(2);
    // The lead's own wake starts a lead turn at the same time.
    await run(orchestratorWake.wake, { threadId, reason: "human" });
    const leadTurns = scheduledNamed("orchestratorRuntime:turn").filter(
      (job) => job.args.agentKey === undefined
    );
    expect(leadTurns).toHaveLength(1);
    expect(threadRow(threadId).orchestrator.running).toBe(true);

    // QA's turn finishes with both its events: QA idle, lead still running.
    const qaJob = scheduledNamed("orchestratorRuntime:turn").find(
      (job) => job.args.agentKey === "qa"
    );
    const { events: qaEvents } = await run<{ events: { _id: string }[] }>(
      orchestratorRuntime.pendingEvents,
      { threadId, agentKey: "qa" }
    );
    expect(qaEvents).toHaveLength(2);
    const outcome = await run(orchestratorRuntime.finishTurn, {
      threadId,
      turnSeq: qaJob?.args.turnSeq,
      consumedIds: qaEvents.map((event) => event._id),
      agentKey: "qa",
    });
    expect(outcome).toBe("idle");
    expect(agentRow("qa").turn?.running).toBe(false);
    expect(threadRow(threadId).orchestrator.running).toBe(true);
    // A stale lead finish doesn't touch QA, and vice versa.
    expect(
      await run(orchestratorRuntime.finishTurn, {
        threadId,
        turnSeq: 99,
        consumedIds: [],
        agentKey: "qa",
      })
    ).toBe("stale");
  });

  test("report posts the card to the lead, marks QA done and wakes the lead once", async () => {
    const threadId = await idleThread();
    await handOffToQa(threadId);
    scheduled = [];
    await run(threadOps.postReport, {
      threadId,
      agentKey: "qa",
      verdict: "action-needed",
      summary: "PR #19 works but has no rate limit on a public mutation.",
      findings: [
        {
          title: "Public mutation has no rate limit",
          severity: "medium",
          ref: "public-feedback.resolver.ts:12",
        },
      ],
    });
    const report = rows("threadActivities").find(
      (row) => row.type === "report"
    );
    expect(report).toMatchObject({
      authorId: "qa",
      toId: "handoff",
      verdict: "action-needed",
      cost: 0,
      findings: [
        {
          id: "f1",
          severity: "medium",
          title: "Public mutation has no rate limit",
          ref: "public-feedback.resolver.ts:12",
        },
      ],
    });
    expect(agentRow("qa")).toMatchObject({ status: "done" });
    const turns = scheduledNamed("orchestratorRuntime:turn");
    expect(turns).toHaveLength(1);
    expect(turns[0]?.args.agentKey).toBeUndefined();
    const { events: leadEvents } = await run<{
      events: { kind: string; text: string }[];
    }>(orchestratorRuntime.pendingEvents, { threadId });
    expect(leadEvents.map((event) => event.kind)).toEqual([
      "specialist-report",
    ]);
    expect(leadEvents[0]?.text).toContain("[medium] Public mutation");
    // A too-long summary is refused with a readable message.
    await expect(
      run(threadOps.postReport, {
        threadId,
        agentKey: "qa",
        verdict: "clear",
        summary: "x".repeat(201),
        findings: [],
      })
    ).rejects.toThrow();
  });

  test("the specialist's turn settles to done after waiting without workers", async () => {
    const threadId = await idleThread();
    await handOffToQa(threadId);
    expect(agentRow("qa")).toMatchObject({
      status: "working",
      activity: "Thinking",
    });
    const [job] = scheduledNamed("orchestratorRuntime:turn");
    const { events } = await run<{ events: { _id: string }[] }>(
      orchestratorRuntime.pendingEvents,
      { threadId, agentKey: "qa" }
    );
    await run(orchestratorRuntime.finishTurn, {
      threadId,
      turnSeq: job?.args.turnSeq,
      consumedIds: events.map((event) => event._id),
      agentKey: "qa",
    });
    expect(agentRow("qa")).toMatchObject({ status: "done" });
  });

  test("recall pauses the specialist, stops its workers and drops its queue", async () => {
    const threadId = await idleThread();
    await handOffToQa(threadId);
    await run(orchestratorWake.wake, { threadId, reason: "x", agentKey: "qa" });
    const sessionId = await db.insert("sessions", {
      organizationId: ORG,
      threadId,
      agentKey: "smoke-tester",
      roleId: "agentRoles:x",
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
      task: "Run e2e",
      state: "running",
      driver: { kind: "agent" },
      costUsd: 0,
      startedAt: 1,
      updatedAt: 1,
    });
    await db.insert("threadAgents", {
      threadId,
      organizationId: ORG,
      key: "smoke-tester",
      kind: "worker",
      orchestratorId: "orchestrators:x",
      modelId: "m",
      name: "Smoke tester",
      roleLabel: "e2e",
      status: "working",
      costUsd: 0,
      delegatedByKey: "qa",
      sessionId,
    });
    const result = await run<{ stopped: string[] }>(
      threadOps.recallSpecialist,
      { threadId, agentKey: "qa" }
    );
    expect(result.stopped).toEqual(["smoke-tester"]);
    expect(agentRow("qa")).toMatchObject({
      status: "paused",
      activity: "Recalled",
    });
    const session = rows("sessions").find((row) => row._id === sessionId);
    expect(session).toMatchObject({ state: "finished", endReason: "stopped" });
    expect(
      await run(orchestratorRuntime.pendingEvents, {
        threadId,
        agentKey: "qa",
      })
    ).toMatchObject({ events: [] });
    expect(
      rows("threadActivities").some(
        (row) => row.kind === "recalled" && row.text === "recalled @qa"
      )
    ).toBe(true);
    // Recalling the lead is refused.
    await expect(
      run(threadOps.recallSpecialist, { threadId, agentKey: "handoff" })
    ).rejects.toThrow();
  });

  test("a specialist delegates only to its own roles", async () => {
    const threadId = await idleThread();
    await handOffToQa(threadId);
    const repoId = await db.insert("repositories", {
      organizationId: ORG,
      fullName: "acme/shop",
      defaultBranch: "main",
    });
    let message = "";
    try {
      await run(threadOps.delegate, {
        threadId,
        roleSlug: "fixer",
        task: "Fix it",
        repositoryId: repoId,
        delegatedByKey: "qa",
      });
    } catch (error) {
      message = (error as { data?: { message?: string } }).data?.message ?? "";
    }
    expect(message).toContain('"fixer" isn\'t one of your roles');
    expect(rows("sessions")).toHaveLength(0);
  });

  test("tool sets: the lead hands off and recalls, a specialist reports", () => {
    const lead = toolNamesFor(false);
    const specialist = toolNamesFor(true);
    expect(lead).toContain("hand_off");
    expect(lead).toContain("recall_specialist");
    expect(lead).toContain("mark_pr_ready");
    expect(lead).not.toContain("report");
    expect(specialist).toContain("report");
    expect(specialist).toContain("delegate");
    expect(specialist).not.toContain("hand_off");
    expect(specialist).not.toContain("set_status");
  });

  test("a mention of the specialist wakes it, not the lead", async () => {
    const threadId = await idleThread();
    await handOffToQa(threadId);
    scheduled = [];
    await db.patch("threadAgents", agentRow("qa")._id, {
      turn: { running: false, pendingWakes: 0, turnSeq: 1 },
    });
    const result = await run<{ wokeOrchestrator: boolean }>(
      threads.sendMessage,
      { threadId, body: "@qa please also check the empty-input case" }
    );
    expect(result.wokeOrchestrator).toBe(true);
    const turns = scheduledNamed("orchestratorRuntime:turn");
    expect(turns.map((job) => job.args.agentKey)).toEqual(["qa"]);
  });
});

describe("specialist context", () => {
  test("shows the brief, own budget and own roles", () => {
    const text = buildTurnContext({
      now: 1000,
      thread: {
        key: "HND-3",
        title: "Review",
        status: "review",
        attention: "none",
        sourceLabel: "Manual",
        budgetLimitUsd: 10,
        costUsd: 1,
        permission: { mode: "bypassPermissions", explicit: false },
      },
      lead: {
        key: "qa",
        name: "QA",
        charter: "Keeps tests honest.",
        scope: [],
      },
      specialist: {
        leadKey: "handoff",
        budgetCapUsd: 2,
        spentUsd: 0.5,
        handoff: {
          fromKey: "handoff",
          task: "Read PR #19.",
          reason: "QA look",
        },
      },
      roles: [],
      repositories: [],
      specialists: [],
      agents: [
        {
          key: "qa",
          kind: "orchestrator",
          name: "QA",
          status: "working",
          specialist: true,
          delegatedBy: "handoff",
        },
        {
          key: "fixer",
          kind: "worker",
          name: "Fixer",
          roleSlug: "fixer",
          status: "done",
          session: {
            state: "waiting",
            driver: "agent",
            branch: "handoff/hnd-3-fixer",
            prNumber: 19,
            ci: "none",
            checks: { done: 0, total: 0, state: "passing" },
          },
        },
      ],
      people: [],
      timeline: [],
    });
    expect(text).toContain("a specialist orchestrator; @handoff is the lead");
    expect(text).toContain("Your budget: $0.50 of $2.00 spent, $1.50 left");
    expect(text).toContain("Your brief from @handoff");
    expect(text).toContain("Read PR #19.");
    expect(text).toContain("Your roles (you can delegate only to these)");
    expect(text).toContain("specialist orchestrator, handed off by @handoff");
    expect(text).toContain("session idle, can take follow-ups");
    expect(text).toContain("no CI configured on this repo");
  });

  test("the lead sees the routing rule's role prominently", () => {
    const text = buildTurnContext({
      now: 1000,
      thread: {
        key: "HND-4",
        title: "Bug",
        status: "todo",
        attention: "none",
        sourceLabel: "Sentry error",
        budgetLimitUsd: 10,
        costUsd: 0,
        permission: { mode: "acceptEdits", explicit: false },
      },
      lead: {
        key: "handoff",
        name: "Handoff",
        charter: "Triage.",
        scope: [],
      },
      suggestedRole: { slug: "fixer", name: "Fixer", rule: "level = error" },
      roles: [],
      repositories: [],
      specialists: [],
      agents: [],
      people: [],
      timeline: [],
    });
    expect(text).toContain(
      "Assigned by the routing rule (level = error): role fixer (Fixer). Delegate to it unless it clearly can't do the job."
    );
  });
});

/** A worker session on `handoff/hnd-1-fixer` with a PR card. */
const sessionWithPr = async () => {
  const threadId = await idleThread();
  const repositoryId = await db.insert("repositories", {
    organizationId: ORG,
    fullName: "acme/shop",
    defaultBranch: "main",
  });
  const sessionId = await db.insert("sessions", {
    organizationId: ORG,
    threadId,
    agentKey: "fixer",
    roleId: "agentRoles:x",
    harnessId: "claude-code",
    modelId: "claude-sonnet-5-5",
    task: "Fix it",
    repositoryId,
    branch: "handoff/hnd-1-fixer",
    prNumber: 19,
    prUrl: "https://github.com/acme/shop/pull/19",
    state: "waiting",
    driver: { kind: "agent" },
    costUsd: 0,
    startedAt: 1,
    updatedAt: 1,
  });
  await db.insert("threadAgents", {
    threadId,
    organizationId: ORG,
    key: "fixer",
    kind: "worker",
    orchestratorId: "orchestrators:x",
    modelId: "m",
    name: "Fixer",
    roleLabel: "Fixer",
    status: "done",
    costUsd: 0,
    sessionId,
  });
  await db.insert("threadActivities", {
    threadId,
    organizationId: ORG,
    at: 5,
    type: "pr",
    authorKey: "fixer",
    authorId: "fixer",
    additions: 10,
    deletions: 1,
    files: 2,
    branch: "handoff/hnd-1-fixer",
    checks: { done: 0, total: 0, state: "passing" },
    number: 19,
    state: "draft",
    title: "Fix",
    url: "https://github.com/acme/shop/pull/19",
    sessionId,
  });
  await db.insert("threadLinks", {
    threadId,
    organizationId: ORG,
    kind: "pull-request",
    provider: "github",
    ref: "#19",
    title: "Fix",
    url: "https://github.com/acme/shop/pull/19",
    state: "Draft",
    how: "opened the PR",
    prNumber: 19,
    at: 5,
  });
  const session = rows("sessions").find((row) => row._id === sessionId);
  await threadCiPoll.scheduleCiPoll(ctx as never, session as never, "sha1");
  return { threadId, sessionId };
};

const prCard = () => rows("threadActivities").find((row) => row.type === "pr");
const ciWakes = () =>
  rows("orchestratorEvents").filter((row) => row.kind === "ci");
const sessionRow = (id: string) =>
  rows("sessions").find((row) => row._id === id) as Row & {
    ci?: { seq: number; state: string };
  };

describe("CI poll fallback", () => {
  test("upserts checks, refreshes the PR card and wakes once on completion", async () => {
    const { sessionId } = await sessionWithPr();
    const [first] = scheduledNamed("threadCiPoll:poll");
    expect(first?.args).toMatchObject({ sessionId, seq: 1 });
    const pr = {
      additions: 30,
      deletions: 4,
      files: 3,
      title: "Fix checkout",
      state: "draft" as const,
    };
    const now = Date.now();
    const poll = async (
      status: "passed" | "running",
      at: number,
      extra: Record<string, unknown> = {}
    ) =>
      await threadCiPoll.applyPollResult(ctx as never, {
        sessionId: sessionId as never,
        seq: 1,
        headSha: "sha2",
        checks: [{ key: "check:1", name: "main", status }],
        pr,
        now: at,
        ...extra,
      });
    const running = await poll("running", now, { committedAt: now });
    expect(running).toBe("continue");
    expect(prCard()).toMatchObject({
      additions: 30,
      files: 3,
      title: "Fix checkout",
      checks: { done: 0, total: 1, state: "running" },
    });
    expect(scheduledNamed("threadCiPoll:poll")).toHaveLength(2);

    // Passed, but the set only just changed: not settled yet.
    expect(await poll("passed", now + 1000)).toBe("continue");
    expect(ciWakes()).toHaveLength(0);
    const done = await poll("passed", now + 1000 + SETTLE_MS);
    expect(done).toBe("complete");
    expect(rows("sessionChecks")).toHaveLength(1);
    expect(prCard()).toMatchObject({
      checks: { done: 1, total: 1, state: "passing" },
    });
    expect(ciWakes()).toHaveLength(1);
    expect(sessionRow(sessionId).ci?.state).toBe("complete");

    // The webhook for the same commit and outcome doesn't wake again.
    await run(threadCi.onGithubEvent, {
      event: {
        kind: "run",
        repo: "acme/shop",
        branch: "handoff/hnd-1-fixer",
        runKey: "run:9",
        headSha: "sha2",
        name: "CI",
        status: "passed",
      },
    });
    expect(ciWakes()).toHaveLength(1);
    // A poll of a retired chain is ignored.
    expect(
      await run(threadCiPoll.applyPoll, { sessionId, seq: 1, checks: [] })
    ).toBe("stale");
  });

  test("no checks after the grace period means no CI", async () => {
    const { sessionId } = await sessionWithPr();
    const [repository] = rows("repositories");
    await db.patch("repositories", repository?._id ?? "", {
      ciProfile: { checkNames: [], required: [], hasCi: false, learnedAt: 1 },
    });
    const early = await run(threadCiPoll.applyPoll, {
      sessionId,
      seq: 1,
      headSha: "sha1",
      committedAt: Date.now(),
      checks: [],
    });
    expect(early).toBe("continue");
    const session = sessionRow(sessionId);
    await db.patch("sessions", sessionId, {
      ci: { ...session.ci, since: Date.now() - 4 * 60_000 },
    });
    const late = await run(threadCiPoll.applyPoll, {
      sessionId,
      seq: 1,
      headSha: "sha1",
      committedAt: Date.now() - 4 * 60_000,
      checks: [],
    });
    expect(late).toBe("none");
    expect(sessionRow(sessionId).ci?.state).toBe("none");
    expect(ciWakes()).toHaveLength(0);
  });

  test("a merged PR seen by the poll updates card and link, wakes once", async () => {
    const { sessionId } = await sessionWithPr();
    const merged = {
      additions: 30,
      deletions: 4,
      files: 3,
      title: "Fix",
      state: "merged" as const,
    };
    await run(threadCiPoll.applyPoll, {
      sessionId,
      seq: 1,
      headSha: "sha2",
      committedAt: Date.now(),
      checks: [{ key: "check:1", name: "main", status: "running" }],
      pr: merged,
    });
    expect(prCard()).toMatchObject({ state: "merged" });
    expect(rows("threadLinks")[0]).toMatchObject({ state: "Merged" });
    await run(threadCi.onGithubEvent, {
      event: {
        kind: "pr",
        repo: "acme/shop",
        branch: "handoff/hnd-1-fixer",
        number: 19,
        action: "merged",
      },
    });
    expect(
      rows("orchestratorEvents").filter((row) => row.kind === "pr-merged")
    ).toHaveLength(1);
  });

  test("backoff grows from 30 s to 60 s", () => {
    expect(threadCiPoll.pollDelay(0)).toBe(30_000);
    expect(threadCiPoll.pollDelay(1)).toBe(45_000);
    expect(threadCiPoll.pollDelay(5)).toBe(60_000);
  });
});

describe("pull requests open as drafts", () => {
  test("open_pull_request defaults to draft; mark_pr_ready is gated", async () => {
    const actions: { args: Record<string, unknown>; name: string }[] = [];
    const fake = {
      runQuery: () =>
        Promise.resolve({
          sessionId: "s1",
          needsApproval: false,
          approved: false,
          pendingApproval: false,
          prNumber: 19,
        }),
      runMutation: () => Promise.resolve(null),
      runAction: (ref: never, args: Record<string, unknown>) => {
        actions.push({ name: getFunctionName(ref), args });
        return Promise.resolve({ number: 19, url: "u", draft: true });
      },
    } as unknown as ActionCtx;
    const scope = {
      threadId: "threads:1" as Id<"threads">,
      turn: newTurnState(),
      describeState: () => Promise.resolve(""),
    };
    const opened = await runTool("open_pull_request", fake, scope, {
      agent: "fixer",
      title: "Fix",
      body: "Body",
    });
    expect(opened).toMatchObject({ ok: true, number: 19, draft: true });
    expect(actions[0]).toMatchObject({
      name: "threadRuns:openPullRequest",
      args: { draft: true },
    });
    const ready = await runTool("mark_pr_ready", fake, scope, {
      agent: "fixer",
    });
    expect(ready).toMatchObject({ ok: true, ready: true });
    expect(actions[1]?.name).toBe("threadRuns:markPullRequestReady");

    const gated = {
      ...fake,
      runQuery: () =>
        Promise.resolve({
          sessionId: "s1",
          needsApproval: true,
          approved: false,
          pendingApproval: false,
        }),
    } as unknown as ActionCtx;
    const refused = await runTool("mark_pr_ready", gated, scope, {
      agent: "fixer",
    });
    expect(refused.ok).toBe(false);
    expect(refused.ok === false && refused.error).toContain(
      "approval given after it opened"
    );
  });

  test("a repo without draft PRs: the lead sees the open result's note", async () => {
    const fake = {
      runQuery: () =>
        Promise.resolve({
          sessionId: "s1",
          needsApproval: false,
          approved: false,
          pendingApproval: false,
        }),
      runMutation: () => Promise.resolve(null),
      runAction: () =>
        Promise.resolve({
          number: 20,
          url: "u",
          draft: false,
          note: "Drafts aren't supported here.",
        }),
    } as unknown as ActionCtx;
    const scope = {
      threadId: "threads:1" as Id<"threads">,
      turn: newTurnState(),
      describeState: () => Promise.resolve(""),
    };
    const opened = await runTool("open_pull_request", fake, scope, {
      agent: "fixer",
      title: "Fix",
      body: "Body",
    });
    expect(opened).toMatchObject({
      ok: true,
      draft: false,
      note: "Drafts aren't supported here.",
    });
  });
});

describe("update summaries", () => {
  test("cleanSummary strips markdown and clamps; bad answers fall back", () => {
    expect(
      threadSummaries.cleanSummary(
        "**Summary:** `createFeedback` was never implemented."
      )
    ).toBe("`createFeedback` was never implemented.");
    expect(
      threadSummaries.cleanSummary(
        "## Done\n- Raised `chunk_size` and ran `web:lint`, **all** green."
      )
    ).toBe("Done Raised `chunk_size` and ran `web:lint`, all green.");
    expect(threadSummaries.cleanSummary("   ")).toBe("");
    expect(
      threadSummaries.cleanSummary("x ".repeat(300)).length
    ).toBeLessThanOrEqual(200);
    expect(
      threadSummaries.parseCompletion({
        choices: [{ message: { content: "Found it." } }],
        usage: { cost: 0.0001 },
      })
    ).toEqual({ text: "Found it.", costUsd: 0.0001 });
    expect(threadSummaries.parseCompletion(null)).toEqual({
      text: "",
      costUsd: 0,
    });
  });

  const finishWith = async (sessionId: string, text: string) => {
    await sleep(2); // the card's key is session + turn-finished ms
    await run(sessions.applyRunEvent, {
      organizationId: ORG,
      userId: USER,
      sessionId,
      event: "turn-finished",
      result: { text, pushed: false, filesChanged: 0, costUsd: 0.5 },
    });
  };
  const POST = "threadSummaries:summarizeAndPostUpdate";
  const updateCards = () =>
    rows("threadActivities").filter((row) => row.type === "update");
  const RAW =
    "I made no commits, because this was read-only. The resolver never exposes createFeedback.";
  const runPost = async (summarized: string, costUsd = 0.001) => {
    const [job] = scheduledNamed(POST);
    const mutation = job?.args && {
      sessionId: job.args.sessionId,
      at: job.args.at,
      facts: job.args.facts,
      wake: job.args.wake,
      summary: summarized || job.args.fallback,
      costUsd,
    };
    await run(threadSummaries.postUpdate, mutation);
    return job;
  };

  test("a finished turn waits for its summary, then posts the card once", async () => {
    const { threadId, sessionId } = await sessionWithPr();
    scheduled = [];
    await finishWith(sessionId, RAW);
    // Nothing posted yet; the worker is wrapping up; the wake waits too.
    expect(updateCards()).toHaveLength(0);
    expect(agentRow("fixer")).toMatchObject({ activity: "Wrapping up…" });
    expect(
      rows("orchestratorEvents").filter((e) => e.kind === "worker-finished")
    ).toHaveLength(0);
    // Nothing changed or pushed: no branch/diff facts, no CI poll.
    expect(scheduledNamed("threadCiPoll:poll")).toHaveLength(0);
    const [job] = scheduledNamed(POST);
    expect(job?.args.fallback).toContain("I made no commits");
    expect(job?.args.text).toContain("createFeedback");

    await runPost("createFeedback was never exposed by the resolver.");
    const [card] = updateCards();
    expect(card).toMatchObject({
      summary: "createFeedback was never exposed by the resolver.",
      authorId: "fixer",
    });
    expect(card?.facts).toBeUndefined();
    expect(threadRow(threadId).lastUpdate).toMatchObject({
      text: "createFeedback was never exposed by the resolver.",
    });
    expect(agentRow("fixer")).toMatchObject({ status: "done" });
    // Turn cost 0.5 + summarizer 0.001.
    expect(threadRow(threadId).costUsd).toBeCloseTo(0.501);
    const wake = rows("orchestratorEvents").find(
      (e) => e.kind === "worker-finished"
    );
    expect(wake?.text).toContain("createFeedback was never exposed");
    expect(wake?.text).not.toContain("I made no commits");
  });

  test("a summarizer failure falls back to the clamp", async () => {
    const { sessionId } = await sessionWithPr();
    scheduled = [];
    await finishWith(sessionId, RAW);
    // No OPENROUTER_API_KEY in tests: the action's model call yields nothing.
    const [job] = scheduledNamed(POST);
    await run(threadSummaries.summarizeAndPostUpdate, job?.args);
    const [card] = updateCards();
    expect(card?.summary).toBe(job?.args.fallback);
    expect(card?.summary).toContain("I made no commits");
    expect(updateCards()).toHaveLength(1);
    const timeout = await threadSummaries.summarizeText("   ");
    expect(timeout).toEqual({ summary: "", costUsd: 0 });
  });

  test("a retry of the same turn does not post twice", async () => {
    const { sessionId } = await sessionWithPr();
    scheduled = [];
    await finishWith(sessionId, RAW);
    await runPost("First.");
    await runPost("Second.");
    expect(updateCards()).toHaveLength(1);
    expect(updateCards()[0]?.summary).toBe("First.");
    expect(
      rows("orchestratorEvents").filter((e) => e.kind === "worker-finished")
    ).toHaveLength(1);
  });

  test("a card posted after a follow-up event keeps the turn's time and order", async () => {
    const { threadId, sessionId } = await sessionWithPr();
    scheduled = [];
    await finishWith(sessionId, RAW);
    const [job] = scheduledNamed(POST);
    const turnAt = job?.args.at as number;
    // A later event for the session lands first: the next turn starts.
    await run(sessions.applyRunEvent, {
      organizationId: ORG,
      userId: USER,
      sessionId,
      event: "started",
    });
    await run(threads.sendMessage, { threadId, body: "and the tests?" });
    const messageAt = rows("threadActivities")
      .filter((row) => row.type === "message")
      .at(-1)?.at as number;
    db.patch("threads", threadId, {
      lastUpdate: {
        authorKey: "user:user_dana",
        text: "and the tests?",
        at: turnAt + 5,
      },
    });
    await runPost("Found it.");
    const [card] = updateCards();
    expect(card?.at).toBe(turnAt);
    expect(turnAt).toBeLessThanOrEqual(messageAt);
    // The newer message stays the thread's last update, and the running
    // worker keeps its live line (not flipped to "done").
    expect(threadRow(threadId).lastUpdate).toMatchObject({
      text: "and the tests?",
    });
    expect(agentRow("fixer").status).toBe("working");
    expect(agentRow("fixer").activity).not.toBe("Done");
    expect(
      rows("orchestratorEvents").filter((e) => e.kind === "worker-finished")
    ).toHaveLength(1);
  });

  test("a pushed turn on a PR branch starts a CI poll", async () => {
    const { sessionId } = await sessionWithPr();
    scheduled = [];
    await run(sessions.applyRunEvent, {
      organizationId: ORG,
      userId: USER,
      sessionId,
      event: "turn-finished",
      result: {
        text: "Added the guard.",
        pushed: true,
        branch: "handoff/hnd-1-fixer",
        commitSha: "abc1234",
        filesChanged: 2,
      },
    });
    const [poll] = scheduledNamed("threadCiPoll:poll");
    expect(poll?.args).toMatchObject({ sessionId, seq: 2 });
  });

  test("a new head pushed to a draft PR whose CI already failed is watched again (HND-92)", async () => {
    const { sessionId } = await sessionWithPr();
    // The first head failed, was reported, and its poll finished.
    await db.patch("sessions", sessionId, {
      ci: {
        seq: 1,
        state: "complete",
        since: 1,
        attempt: 2,
        headSha: "sha1",
        checksHash: "main:failed",
        settledAt: 2,
        verdict: "failing",
        notified: "sha1:failing",
      },
    });
    scheduled = [];
    await run(sessions.applyRunEvent, {
      organizationId: ORG,
      userId: USER,
      sessionId,
      event: "turn-finished",
      result: {
        text: "Added the Unicode specs.",
        pushed: true,
        branch: "handoff/hnd-1-fixer",
        commitSha: "sha2",
        filesChanged: 1,
      },
    });
    const ci = sessionRow(sessionId).ci as Record<string, unknown>;
    expect(ci).toMatchObject({ seq: 2, state: "polling", headSha: "sha2" });
    expect(ci.verdict).toBeUndefined();
    expect(ci.checksHash).toBeUndefined();
    expect(scheduledNamed("threadCiPoll:poll")[0]?.args).toMatchObject({
      sessionId,
      seq: 2,
    });
  });
});

describe("session end reasons", () => {
  test("stopped and failed sessions say why they ended", async () => {
    const { threadId, sessionId } = await sessionWithPr();
    await run(threadOps.stopWorker, { threadId, agentKey: "fixer" });
    expect(sessionRow(sessionId)).toMatchObject({
      state: "finished",
      endReason: "stopped",
    });
    const otherId = await db.insert("sessions", {
      organizationId: ORG,
      threadId,
      agentKey: "fixer-2",
      roleId: "agentRoles:x",
      harnessId: "claude-code",
      modelId: "m",
      task: "t",
      state: "running",
      driver: { kind: "agent" },
      runAsUserId: USER,
      costUsd: 0,
      startedAt: 1,
      updatedAt: 1,
    });
    await run(sessions.applyRunEvent, {
      organizationId: ORG,
      userId: USER,
      sessionId: otherId,
      event: "failed",
      error: "The CLI exited with code 1",
    });
    expect(sessionRow(otherId)).toMatchObject({
      state: "failed",
      endReason: "failed",
    });
  });
});
