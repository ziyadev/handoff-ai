import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb } from "./fake-db";

// Board and teammate pages (docs/plans/multica-learnings.md, Phase 1):
// priority, the backlog parking lot (no wake in, wake out), plan counts on
// the thread, board columns, working-now and the teammate activity / stats
// queries. Same in-memory setup as threads.test.ts.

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
const threadBoard = await import("../convex/threadBoard");
const threadTodos = await import("../convex/threadTodos");
const teamActivity = await import("../convex/teamActivity");
const { reportedAtOf, settleStaleAgent } = await import("../convex/migrations");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 20, 12);

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: string[];

const isRateLimitCall = (args: unknown) =>
  (args as { config?: { rate?: unknown } } | undefined)?.config?.rate !==
  undefined;

const makeCtx = (fakeDb: FakeDb) => ({
  db: fakeDb,
  runQuery: (_ref: unknown, args: unknown) =>
    Promise.resolve(isRateLimitCall(args) ? { ok: true } : MEMBERS),
  runMutation: (_ref: unknown, args: unknown) =>
    Promise.resolve(isRateLimitCall(args) ? { ok: true } : MEMBERS),
  scheduler: {
    runAfter: (_ms: number, ref: unknown) => {
      scheduled.push(getFunctionName(ref as never));
      return Promise.resolve("job");
    },
  },
});

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const rows = (table: string) => db.rows(table) as Row[];
const threadRow = (id: string) =>
  rows("threads").find((row) => row._id === id) as Row;
const turns = () =>
  scheduled.filter((name) => name === "orchestratorRuntime:turn").length;
const leadAgent = (threadId: string) =>
  rows("threadAgents").find(
    (row) => row.threadId === threadId && row.kind === "orchestrator"
  ) as Row;

const create = async (args: Record<string, unknown> = {}) =>
  await run<{ key: string; threadId: string }>(threads.create, {
    title: "Checkout fails",
    brief: "Saved cards fail at checkout.",
    ...args,
  });

beforeEach(() => {
  db = new FakeDb();
  ctx = makeCtx(db);
  scheduled = [];
});

describe("backlog is a parking lot", () => {
  test("a thread created in backlog wakes nobody and its lead rests", async () => {
    const { threadId } = await create({ status: "backlog", priority: "high" });
    expect(threadRow(threadId)).toMatchObject({
      status: "backlog",
      priority: "high",
    });
    expect(rows("orchestratorEvents")).toHaveLength(0);
    expect(turns()).toBe(0);
    expect(leadAgent(threadId).status).not.toBe("working");
    expect(rows("threadActivities").map((row) => row.type)).toEqual([
      "event",
      "message",
    ]);
  });

  test("leaving backlog wakes the lead as a new thread", async () => {
    const { threadId } = await create({ status: "backlog" });
    await run(threads.setStatus, { threadId, status: "todo" });
    const events = rows("orchestratorEvents");
    expect(events).toHaveLength(1);
    expect(events[0]?.kind).toBe("thread-created");
    expect(String(events[0]?.text)).toContain("out of Backlog to Todo");
    expect(turns()).toBe(1);
  });

  test("a thread that already ran wakes with a plain status move", async () => {
    const { threadId } = await create({ status: "backlog" });
    await db.patch("threads", threadId, {
      orchestrator: { running: false, pendingWakes: 0, lastTurnAt: 1 },
    });
    await run(threads.setStatus, { threadId, status: "progress" });
    expect(rows("orchestratorEvents").map((row) => row.kind)).toEqual([
      "status",
    ]);
  });

  test("moving a thread to backlog doesn't wake its orchestrator", async () => {
    const { threadId } = await create();
    const before = rows("orchestratorEvents").length;
    await run(threads.setStatus, { threadId, status: "backlog" });
    expect(threadRow(threadId).status).toBe("backlog");
    expect(rows("orchestratorEvents")).toHaveLength(before);
  });

  test("the first wake carries the brief's attachments", async () => {
    const { threadId } = await create({ status: "backlog" });
    const brief = rows("threadActivities").find(
      (row) => row.type === "message"
    ) as Row;
    await db.insert("threadAttachments", {
      organizationId: ORG,
      threadId,
      activityId: brief._id,
      name: "trace.png",
    });
    await run(threads.setStatus, { threadId, status: "todo" });
    const [event] = rows("orchestratorEvents");
    expect(event?.kind).toBe("thread-created");
    expect(event?.payload).toEqual({ userId: USER, activityId: brief._id });
    expect(String(event?.text)).toContain("[attached: trace.png]");
  });

  test("backlog -> cancelled -> todo still gets the first wake", async () => {
    const { threadId } = await create({ status: "backlog" });
    await run(threads.setStatus, { threadId, status: "cancelled" });
    expect(rows("orchestratorEvents")).toHaveLength(0);
    await run(threads.setStatus, { threadId, status: "todo" });
    expect(rows("orchestratorEvents").map((row) => row.kind)).toEqual([
      "thread-created",
    ]);
    // Started now: later moves are plain status wakes.
    await run(threads.setStatus, { threadId, status: "review" });
    expect(rows("orchestratorEvents").map((row) => row.kind)).toEqual([
      "thread-created",
      "status",
    ]);
  });

  test("a message on a never-started backlog thread holds a parked turn, then the first wake", async () => {
    const { threadId } = await create({ status: "backlog" });
    const sent = await run<{ wokeOrchestrator: boolean }>(threads.sendMessage, {
      threadId,
      body: "Check the EUR path too.",
    });
    // The lead answers in a parked turn once the debounce is over.
    expect(sent.wokeOrchestrator).toBe(true);
    expect(rows("orchestratorEvents").map((row) => row.kind)).toEqual([
      "human-message",
    ]);
    expect(
      scheduled.filter((name) => name === "orchestratorWake:releaseHold")
    ).toHaveLength(1);
    expect(turns()).toBe(0);
    await run(threads.setStatus, { threadId, status: "todo" });
    // Still a new thread: the brief wake, with the message read in the same turn.
    expect(rows("orchestratorEvents").map((row) => row.kind)).toEqual([
      "human-message",
      "thread-created",
    ]);
    expect(turns()).toBe(1);
  });

  test("closing a never-started backlog thread wakes nobody", async () => {
    const { threadId } = await create({ status: "backlog" });
    await run(threads.setStatus, { threadId, status: "cancelled" });
    expect(rows("orchestratorEvents")).toHaveLength(0);
    expect(typeof threadRow(threadId).closedAt).toBe("number");
    await run(threads.setStatus, { threadId, status: "backlog" });
    expect(threadRow(threadId).closedAt).toBeUndefined();
  });

  test("a person moving a never-run thread to Failed leaves its lead done, not error", async () => {
    const { threadId } = await create({ status: "backlog" });
    for (const status of ["done", "failed", "backlog", "cancelled"]) {
      // biome-ignore lint/performance/noAwaitInLoops: moves apply in order.
      await run(threads.setStatus, { threadId, status });
      expect(leadAgent(threadId).status).toBe("done");
    }
  });
});

describe("priority", () => {
  test("setPriority stores it, posts one event, never wakes; none clears", async () => {
    const { threadId } = await create();
    const turnsBefore = turns();
    await run(threads.setPriority, { threadId, priority: "urgent" });
    expect(threadRow(threadId).priority).toBe("urgent");
    await run(threads.setPriority, { threadId, priority: "urgent" });
    await run(threads.setPriority, { threadId, priority: "none" });
    expect(threadRow(threadId).priority).toBeUndefined();
    const texts = rows("threadActivities")
      .filter((row) => row.kind === "status")
      .map((row) => row.text);
    expect(texts).toEqual([
      "set the priority to Urgent",
      "cleared the priority",
    ]);
    expect(turns()).toBe(turnsBefore);
    const [listed] = await run<Row[]>(threads.list, {});
    expect(listed).toMatchObject({ priority: "none", planDone: 0 });
  });
});

const planRow = (id: string) =>
  rows("threadPlans").find((row) => row.threadId === id) as Row;

describe("plan counts on the plan row", () => {
  test("write and closing keep planDone / planTotal in step, off the thread doc", async () => {
    const { threadId } = await create();
    const before = threadRow(threadId);
    await run(threadTodos.write, {
      threadId,
      items: [
        { title: "Find it", status: "done" },
        { title: "Fix it", status: "in_progress" },
        { title: "Ship it" },
      ],
    });
    expect(planRow(threadId)).toMatchObject({ planDone: 1, planTotal: 3 });
    // The plan never writes the thread doc (no conflict with its other writes).
    expect(threadRow(threadId).planDone).toBeUndefined();
    expect(threadRow(threadId).todoSeq).toBeUndefined();
    expect(threadRow(threadId).updatedAt).toBe(before.updatedAt);
    const [listed] = await run<Row[]>(threads.list, {});
    expect(listed).toMatchObject({ planDone: 1, planTotal: 3 });
    await run(threads.setStatus, { threadId, status: "cancelled" });
    // Open items are cancelled: they leave the total.
    expect(planRow(threadId)).toMatchObject({ planDone: 1, planTotal: 1 });
  });
});

interface BoardResult {
  cards: (Row & { key: string; live: boolean; priority: string })[];
  hasMore: boolean;
}

describe("board columns", () => {
  const seed = async () => {
    const made: Record<string, string> = {};
    const plan: [string, string | undefined, number][] = [
      ["old-urgent", "urgent", 10],
      ["new-low", "low", 50],
      ["new-none", undefined, 60],
      ["mid-high", "high", 30],
      ["newer-high", "high", 40],
    ];
    for (const [name, priority, updatedAt] of plan) {
      // biome-ignore lint/performance/noAwaitInLoops: thread numbers in order.
      const { threadId } = await create({ title: name, status: "backlog" });
      await db.patch("threads", threadId, { priority, updatedAt });
      made[name] = threadId;
    }
    return made;
  };
  const titles = (result: BoardResult) =>
    result.cards.map((card) => card.title);

  test("orders by priority, then newest; none last", async () => {
    await seed();
    const result = await run<BoardResult>(threadBoard.column, {
      status: "backlog",
    });
    expect(titles(result)).toEqual([
      "old-urgent",
      "newer-high",
      "mid-high",
      "new-low",
      "new-none",
    ]);
    expect(result.hasMore).toBe(false);
    expect(result.cards[4]?.priority).toBe("none");
    expect(result.cards[0]).toMatchObject({
      lead: { slug: "handoff" },
      planDone: 0,
      planTotal: 0,
      live: false,
    });
  });

  test("limit, recent sort, updatedSince and filters", async () => {
    const made = await seed();
    const limited = await run<BoardResult>(threadBoard.column, {
      status: "backlog",
      limit: 2,
    });
    expect(titles(limited)).toEqual(["old-urgent", "newer-high"]);
    expect(limited.hasMore).toBe(true);
    const recent = await run<BoardResult>(threadBoard.column, {
      status: "backlog",
      sort: "recent",
      updatedSince: 35,
    });
    expect(titles(recent)).toEqual(["new-none", "new-low", "newer-high"]);
    await db.patch("threads", made["mid-high"], {
      source: { kind: "sentry", label: "Sentry" },
    });
    const sentry = await run<BoardResult>(threadBoard.column, {
      status: "backlog",
      sourceKind: "sentry",
    });
    expect(titles(sentry)).toEqual(["mid-high"]);
    const todo = await run<BoardResult>(threadBoard.column, {
      status: "todo",
    });
    expect(todo.cards).toHaveLength(0);
  });

  test("a card is live while one of its agents works", async () => {
    const { threadId } = await create();
    await db.patch("threadAgents", leadAgent(threadId)._id, {
      status: "working",
    });
    const result = await run<BoardResult>(threadBoard.column, {
      status: "todo",
    });
    expect(result.cards[0]?.live).toBe(true);
    const working = await run<{
      agents: Row[];
      threadIds: string[];
    }>(teamActivity.workingNow, {});
    expect(working.threadIds).toEqual([threadId]);
    expect(working.agents[0]).toMatchObject({
      threadKey: "HND-1",
      kind: "orchestrator",
    });
  });
});

const addSessionRow = async (
  threadId: string,
  roleId: string,
  fields: Record<string, unknown>
) =>
  await db.insert("sessions", {
    organizationId: ORG,
    threadId,
    agentKey: "fixer",
    roleId,
    harnessId: "claude-code",
    modelId: "m",
    task: "Fix it",
    driver: { kind: "agent" },
    costUsd: 1,
    startedAt: NOW - 2 * DAY,
    updatedAt: NOW,
    ...fields,
  });

describe("teammate pages", () => {
  test("suspended sessions never push running ones out of Now", async () => {
    const { threadId } = await create();
    const roleId = rows("agentRoles")[0]?._id ?? "";
    for (let index = 0; index < 60; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: seeding in order.
      await addSessionRow(threadId, roleId, {
        state: "suspended",
        startedAt: NOW - DAY + index,
      });
    }
    await addSessionRow(threadId, roleId, {
      state: "running",
      startedAt: NOW - 30 * DAY,
    });
    const activity = await run<{ now: Row[] }>(teamActivity.roleActivity, {
      roleId,
    });
    expect(activity.now).toHaveLength(50);
    expect(activity.now.filter((row) => row.state === "running")).toHaveLength(
      1
    );
    // Suspended ones fill the rest, newest started first.
    expect(activity.now[0]?.startedAt).toBe(NOW - DAY + 59);
  });

  test("a role's Now, Recent work and stats come from its sessions", async () => {
    const { threadId } = await create();
    const roleId = rows("agentRoles")[0]?._id ?? "";
    await addSessionRow(threadId, roleId, { state: "running" });
    await addSessionRow(threadId, roleId, {
      state: "finished",
      endReason: "completed",
      endedAt: NOW - DAY,
      costUsd: 2,
    });
    await addSessionRow(threadId, roleId, {
      state: "failed",
      endReason: "failed",
      error: "tests failed",
      endedAt: NOW - 10 * DAY,
      startedAt: NOW - 11 * DAY,
    });
    await addSessionRow(threadId, roleId, {
      state: "finished",
      endReason: "stopped",
      endedAt: NOW - 40 * DAY,
      startedAt: NOW - 41 * DAY,
    });
    const activity = await run<{ now: Row[]; recent: Row[] }>(
      teamActivity.roleActivity,
      { roleId }
    );
    expect(activity.now).toHaveLength(1);
    expect(activity.now[0]?.state).toBe("running");
    expect(activity.now[0]).toMatchObject({
      state: "running",
      threadKey: "HND-1",
    });
    expect(activity.recent.map((row) => row.outcome)).toEqual([
      "completed",
      "failed",
      "stopped",
    ]);
    expect(activity.recent[1]).toMatchObject({
      error: "tests failed",
      durationMs: DAY,
    });
    const stats = await run<{
      daily: Row[];
      last30: Row;
      last7: Row;
      truncated: boolean;
    }>(teamActivity.roleStats, { roleId, now: NOW });
    expect(stats.last7).toMatchObject({
      runs: 1,
      succeeded: 1,
      successRate: 1,
      costUsd: 2,
    });
    expect(stats.last30).toMatchObject({
      runs: 2,
      succeeded: 1,
      failed: 1,
      successRate: 0.5,
    });
    expect(stats.daily).toHaveLength(30);
    expect(stats.truncated).toBe(false);
    const bySlug = await run(teamActivity.roleActivity, {
      slug: rows("agentRoles")[0]?.slug,
    });
    expect(bySlug).toEqual(activity);
  });

  test("a session stopped after it reported is completed work", async () => {
    const { threadId } = await create();
    const roleId = rows("agentRoles")[0]?._id ?? "";
    // The orchestrator stopped it once its report was in.
    await addSessionRow(threadId, roleId, {
      state: "finished",
      endReason: "stopped",
      reportedAt: NOW - DAY - 1000,
      endedAt: NOW - DAY,
    });
    // Stopped before it reported anything.
    await addSessionRow(threadId, roleId, {
      state: "finished",
      endReason: "stopped",
      endedAt: NOW - 2 * DAY,
    });
    const activity = await run<{ recent: Row[] }>(teamActivity.roleActivity, {
      roleId,
    });
    expect(activity.recent.map((row) => row.outcome)).toEqual([
      "completed",
      "stopped",
    ]);
    const stats = await run<{ last7: Row }>(teamActivity.roleStats, {
      roleId,
      now: NOW,
    });
    expect(stats.last7).toMatchObject({
      runs: 2,
      succeeded: 1,
      stopped: 1,
    });
  });

  test("the reportedAt backfill finds the session's own update card in its run", async () => {
    const { threadId } = await create();
    const roleId = rows("agentRoles")[0]?._id ?? "";
    const startedAt = NOW - DAY;
    const endedAt = NOW - DAY + 5000;
    const sessionId = await addSessionRow(threadId, roleId, {
      state: "finished",
      endReason: "stopped",
      startedAt,
      endedAt,
    });
    const card = (at: number, forSession: string) =>
      db.insert("threadActivities", {
        threadId,
        organizationId: ORG,
        type: "update",
        authorKey: "fixer",
        authorId: "fixer",
        summary: "Done",
        sessionId: forSession,
        at,
      });
    const session = () =>
      rows("sessions").find((row) => row._id === sessionId) as never;
    // Another session's card, and one of its own outside the run, don't count.
    await card(startedAt + 1000, "sessions:other");
    await card(endedAt + 1000, sessionId);
    expect(await reportedAtOf(ctx as never, session())).toBeUndefined();
    await card(startedAt + 2000, sessionId);
    expect(await reportedAtOf(ctx as never, session())).toBe(startedAt + 2000);
  });

  test("an orchestrator's Now, Recent work and stats come from its threads", async () => {
    const open = await create();
    const closed = await create({ title: "Done one" });
    await run(threads.setStatus, { threadId: closed.threadId, status: "done" });
    // Parked and closed without a turn: never worked on, so not a run.
    const parked = await create({ title: "Parked", status: "backlog" });
    await run(threads.setStatus, { threadId: parked.threadId, status: "done" });
    await db.patch("threadAgents", leadAgent(open.threadId)._id, {
      status: "needs-you",
    });
    await db.patch("threadAgents", leadAgent(closed.threadId)._id, {
      status: "done",
      costUsd: 0.5,
    });
    const lead = rows("orchestrators").find((row) => row.isLead) as Row;
    const activity = await run<{ now: Row[]; recent: Row[] }>(
      teamActivity.orchestratorActivity,
      { orchestratorId: lead._id }
    );
    expect(activity.now.map((row) => row.key)).toEqual(["HND-1"]);
    expect(activity.now[0]?.agentStatus).toBe("needs-you");
    expect(activity.recent).toHaveLength(1);
    expect(activity.recent[0]).toMatchObject({
      key: "HND-2",
      outcome: "done",
      costUsd: 0.5,
    });
    // FakeDb's _creationTime is a small counter: a `now` 30 days after the
    // epoch puts every membership inside the 30-day window.
    const stats = await run<{ last30: Row; monthSpendUsd: number }>(
      teamActivity.orchestratorStats,
      { orchestratorId: lead._id, now: 30 * DAY }
    );
    expect(stats.last30).toMatchObject({
      runs: 2,
      succeeded: 1,
      open: 1,
      successRate: 1,
    });
    expect(stats.monthSpendUsd).toBe(0);
  });
});

describe("working now only counts real activity", () => {
  interface Working {
    agents: (Row & { agentKey: string })[];
    threadIds: string[];
  }
  const workingNow = async () =>
    await run<Working>(teamActivity.workingNow, {});
  const idle = { running: false, pendingWakes: 0, lastTurnAt: 1 };

  const addWorker = async (threadId: string, sessionState: string) => {
    const sessionId = await addSessionRow(threadId, "agentRoles:1", {
      state: sessionState,
    });
    const agentId = await db.insert("threadAgents", {
      threadId,
      organizationId: ORG,
      key: `fixer-${sessionState}`,
      kind: "worker",
      orchestratorId: leadAgent(threadId).orchestratorId,
      roleId: "agentRoles:1",
      modelId: "m",
      name: "Fixer",
      roleLabel: "Fixer",
      status: "working",
      costUsd: 0,
      sessionId,
    });
    return agentId;
  };

  test("a closed thread with a row left working isn't working", async () => {
    const { threadId } = await create();
    await db.patch("threads", threadId, { status: "done", orchestrator: idle });
    await db.patch("threadAgents", leadAgent(threadId)._id, {
      status: "working",
    });
    expect(await workingNow()).toEqual({ threadIds: [], agents: [] });
    const done = await run<BoardResult>(threadBoard.column, {
      status: "done",
    });
    expect(done.cards[0]?.live).toBe(false);
    const lead = rows("orchestrators").find((row) => row.isLead) as Row;
    const activity = await run<{ now: Row[] }>(
      teamActivity.orchestratorActivity,
      { orchestratorId: lead._id }
    );
    expect(activity.now).toEqual([]);
  });

  test("an idle lead and an ended session aren't working; an open session is", async () => {
    const { threadId } = await create();
    await db.patch("threads", threadId, { orchestrator: idle });
    await db.patch("threadAgents", leadAgent(threadId)._id, {
      status: "working",
    });
    await addWorker(threadId, "finished");
    expect((await workingNow()).agents).toEqual([]);
    await addWorker(threadId, "running");
    const working = await workingNow();
    // The lead waits on a worker whose session really runs.
    expect(working.agents.map((agent) => agent.agentKey).sort()).toEqual([
      "fixer-running",
      "handoff",
    ]);
    expect(working.threadIds).toEqual([threadId]);
  });

  test("the migration settles stale rows and leaves real ones", async () => {
    const { threadId } = await create();
    await db.patch("threads", threadId, { status: "done", orchestrator: idle });
    const lead = leadAgent(threadId);
    await db.patch("threadAgents", lead._id, { status: "working" });
    const ended = await addWorker(threadId, "failed");
    const open = await addWorker(threadId, "running");
    const agent = (id: string) =>
      rows("threadAgents").find((row) => row._id === id) as never;
    expect(
      await settleStaleAgent(ctx as never, agent(lead._id))
    ).toBeUndefined();
    expect(leadAgent(threadId).status).toBe("done");
    expect(await settleStaleAgent(ctx as never, agent(ended))).toMatchObject({
      status: "error",
    });
    expect(await settleStaleAgent(ctx as never, agent(open))).toBeUndefined();
    expect((agent(open) as Row).status).toBe("working");
  });
});
