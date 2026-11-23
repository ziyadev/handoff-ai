import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FakeDb } from "./fake-db";

// The thread plan (threadTodos.ts): update_todos merge-upserts items with
// short ids (t1, t2...), replace re-plans, delegate links items to the
// worker, and the web reads it scoped to the viewer's workspace.

const ORG = "org_1";
const OTHER_ORG = "org_2";

let viewerOrg: string | null = ORG;

const active = () =>
  viewerOrg
    ? {
        userId: "user_1",
        access: { organization: { id: viewerOrg } },
        permissions: {},
        isFallback: false,
      }
    : null;
const writer = () =>
  Promise.resolve({
    ...active(),
    permissions: { thread: ["create", "handoff"] },
  });

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: writer,
  requirePermission: writer,
}));

const { linkTodos, list, write } = await import("../convex/threadTodos");
const { setStatus } = await import("../convex/threadOps");
const threads = await import("../convex/threads");

interface WrittenTodo {
  assignee?: string;
  id: string;
  status: string;
  title: string;
}

interface ListedTodo {
  assigneeKey?: string;
  id: string;
  roleId?: string;
  sessionId?: string;
  status: string;
  title: string;
  updatedAt: number;
}

interface TodoItem {
  assignee?: string;
  id?: string;
  status?: string;
  title?: string;
}

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;

let db: FakeDb;
let threadId: string;

const runWrite = async (items: TodoItem[], replace?: boolean) =>
  (
    (await handlerOf(write)({ db }, { threadId, items, replace })) as {
      todos: WrittenTodo[];
    }
  ).todos;

const runList = async (id: string) =>
  (await handlerOf(list)({ db }, { threadId: id })) as ListedTodo[];

const todoRows = () =>
  db
    .rows("threadTodos")
    .sort((a, b) => (a.position as number) - (b.position as number));

const addAgent = (fields: {
  key: string;
  kind: "orchestrator" | "worker";
  roleId?: string;
  sessionId?: string;
}) =>
  db.insert("threadAgents", {
    threadId,
    organizationId: ORG,
    orchestratorId: "orchestrators:1",
    name: fields.key,
    roleLabel: "",
    modelId: "m",
    costUsd: 0,
    status: "working",
    ...fields,
  });

beforeEach(async () => {
  db = new FakeDb();
  viewerOrg = ORG;
  threadId = await db.insert("threads", {
    organizationId: ORG,
    number: 7,
    title: "Checkout crash",
    orchestrator: { running: false, pendingWakes: 0 },
  });
});

const expectError = async (
  items: TodoItem[],
  message: string,
  replace?: boolean
) => {
  const before = JSON.stringify(todoRows());
  await expect(runWrite(items, replace)).rejects.toMatchObject({
    data: { code: "invalid", message },
  });
  expect(JSON.stringify(todoRows())).toBe(before);
};

test("adds items as t1..tn, pending, in order", async () => {
  const todos = await runWrite([
    { title: "Find why checkout 500s" },
    { title: "  Fix it   with a\nregression test " },
    { title: "Open the PR", status: "in_progress" },
  ]);
  expect(todos).toEqual([
    { id: "t1", title: "Find why checkout 500s", status: "pending" },
    { id: "t2", title: "Fix it with a regression test", status: "pending" },
    { id: "t3", title: "Open the PR", status: "in_progress" },
  ]);
  const more = await runWrite([{ title: "Cover the cron path" }]);
  expect(more.map((todo) => todo.id)).toEqual(["t1", "t2", "t3", "t4"]);
  expect(todoRows().map((row) => row.position)).toEqual([0, 1, 2, 3]);
});

test("an item with an id changes only the fields passed", async () => {
  await runWrite([{ title: "Find it" }, { title: "Fix it" }]);
  const todos = await runWrite([{ id: "t1", status: "done" }]);
  expect(todos[0]).toEqual({ id: "t1", title: "Find it", status: "done" });
  expect(todos[1]).toEqual({ id: "t2", title: "Fix it", status: "pending" });
  const renamed = await runWrite([{ id: "T2", title: "Fix it properly" }]);
  expect(renamed[1]).toEqual({
    id: "t2",
    title: "Fix it properly",
    status: "pending",
  });
  expect(todoRows().map((row) => [row.seq, row.position])).toEqual([
    [1, 0],
    [2, 1],
  ]);
});

test("bad items throw and write nothing", async () => {
  await runWrite([{ title: "Find it" }, { title: "Fix it" }]);
  await expectError([], "update_todos: pass at least one item.");
  await expectError(
    [{ title: "New one" }, { id: "t9", status: "done" }],
    'update_todos: no item "t9" (ids: t1, t2).'
  );
  await expectError(
    [{ id: "t1", status: "done" }, { status: "pending" }],
    "update_todos: a new item needs a title."
  );
  await expectError(
    [{ title: "x".repeat(121) }],
    "update_todos: titles are 1-120 characters."
  );
  await expectError(
    [{ id: " ", title: "   " }],
    "update_todos: a new item needs a title."
  );
  await expectError(
    Array.from({ length: 24 }, (_, index) => ({ title: `Step ${index}` })),
    "update_todos: at most 25 items; re-plan with replace: true to drop finished ones."
  );
});

test("a blank id adds an item; a blank title on an existing item is ignored", async () => {
  await runWrite([{ title: "Find it" }]);
  const todos = await runWrite([
    { id: "  ", title: "Fix it" },
    { id: "t1", title: "  ", status: "done" },
  ]);
  expect(todos).toEqual([
    { id: "t1", title: "Find it", status: "done" },
    { id: "t2", title: "Fix it", status: "pending" },
  ]);
});

test("ids are never reused after a re-plan drops the newest items", async () => {
  await runWrite([{ title: "One" }, { title: "Two" }, { title: "Three" }]);
  await runWrite([{ id: "t1" }, { id: "t2" }], true);
  const todos = await runWrite([{ title: "Four" }]);
  expect(todos.map((todo) => todo.id)).toEqual(["t1", "t2", "t4"]);
  // A status change that keeps the card counts leaves the thread doc alone.
  const before = JSON.stringify(await db.get("threads", threadId));
  await runWrite([{ id: "t4", status: "in_progress" }]);
  expect(JSON.stringify(await db.get("threads", threadId))).toBe(before);
  // Marking it done moves only the counts.
  await runWrite([{ id: "t4", status: "done" }]);
  expect(await db.get("threads", threadId)).toMatchObject({
    planDone: 1,
    planTotal: 3,
  });
});

test("replace drops unlisted items and reorders the rest", async () => {
  await runWrite([
    { title: "Find it" },
    { title: "Fix it" },
    { title: "Open the PR" },
  ]);
  const todos = await runWrite(
    [{ id: "t3" }, { title: "Cover the cron path" }, { id: "t1" }],
    true
  );
  expect(todos.map((todo) => [todo.id, todo.title])).toEqual([
    ["t3", "Open the PR"],
    ["t4", "Cover the cron path"],
    ["t1", "Find it"],
  ]);
  expect(todoRows().map((row) => row.position)).toEqual([0, 1, 2]);
  // Replacing counts only what stays: 25 new items fit after a re-plan.
  const full = await runWrite(
    Array.from({ length: 25 }, (_, index) => ({ title: `Step ${index}` })),
    true
  );
  expect(full).toHaveLength(25);
  expect(full[0]?.id).toBe("t5");
});

test("assignee resolves a thread agent, stamps its role and clears with ''", async () => {
  await addAgent({
    key: "fixer",
    kind: "worker",
    roleId: "agentRoles:9",
    sessionId: "sessions:5",
  });
  await runWrite([{ title: "Fix it" }]);
  const todos = await runWrite([{ id: "t1", assignee: "@fixer" }]);
  expect(todos[0]?.assignee).toBe("fixer");
  expect(todoRows()[0]).toMatchObject({
    assigneeKey: "fixer",
    roleId: "agentRoles:9",
    sessionId: "sessions:5",
  });
  await expectError(
    [{ id: "t1", assignee: "@ghost" }],
    'update_todos: no agent @ghost on this thread and no role "ghost" (roles: none).'
  );
  const cleared = await runWrite([{ id: "t1", assignee: "" }]);
  expect(cleared[0]?.assignee).toBeUndefined();
  const [row] = todoRows();
  expect(row?.assigneeKey).toBeUndefined();
  expect(row?.roleId).toBeUndefined();
  expect(row?.sessionId).toBeUndefined();
});

test("linkTodos puts known items in progress on the worker, reports unknown ones", async () => {
  await addAgent({ key: "fixer-2", kind: "worker", roleId: "agentRoles:9" });
  await runWrite([{ title: "Find it" }, { title: "Fix it" }]);
  const result = await linkTodos(
    { db } as never,
    threadId as never,
    ["t2", "t9"],
    { agentKey: "fixer-2", sessionId: "sessions:3" as never }
  );
  expect(result).toEqual({ linked: ["t2"], stillOpen: [], unknown: ["t9"] });
  const [first, second] = todoRows();
  expect(first?.status).toBe("pending");
  expect(second).toMatchObject({
    status: "in_progress",
    assigneeKey: "fixer-2",
    roleId: "agentRoles:9",
    sessionId: "sessions:3",
  });
});

test("list returns the plan in order for the viewer's workspace only", async () => {
  await runWrite([{ title: "Find it" }, { title: "Fix it" }]);
  await runWrite([{ id: "t2" }, { id: "t1", status: "done" }], true);
  const todos = await runList(threadId);
  expect(todos.map((todo) => [todo.id, todo.title, todo.status])).toEqual([
    ["t2", "Fix it", "pending"],
    ["t1", "Find it", "done"],
  ]);
  expect(typeof todos[0]?.updatedAt).toBe("number");
  viewerOrg = OTHER_ORG;
  expect(await runList(threadId)).toEqual([]);
  viewerOrg = null;
  expect(await runList(threadId)).toEqual([]);
});

test("linkTodos reports the worker's other items still in progress", async () => {
  await addAgent({ key: "fixer", kind: "worker" });
  await runWrite([{ title: "Fix it" }, { title: "Fix the cron path" }]);
  const link = (ids: string[]) =>
    linkTodos({ db } as never, threadId as never, ids, {
      agentKey: "fixer",
      sessionId: "sessions:3" as never,
    });
  expect((await link(["t1"])).stillOpen).toEqual([]);
  expect(await link(["t2"])).toEqual({
    linked: ["t2"],
    stillOpen: ["t1"],
    unknown: [],
  });
});

describe("set_status and the plan", () => {
  const runSetStatus = async (status: string) =>
    await handlerOf(setStatus)(
      { db },
      { threadId, status, actorKey: "handoff" }
    );

  test("done is refused while items are open", async () => {
    await runWrite([
      { title: "Find it", status: "done" },
      { title: "Fix it", status: "in_progress" },
      { title: "Open the PR" },
    ]);
    const activities = db.rows("threadActivities").length;
    await expect(runSetStatus("done")).rejects.toMatchObject({
      data: {
        code: "conflict",
        message:
          "Plan items t2, t3 are still open: mark them done or cancelled first.",
      },
    });
    expect(db.rows("threadActivities")).toHaveLength(activities);
    await runWrite([
      { id: "t2", status: "done" },
      { id: "t3", status: "cancelled" },
    ]);
    await db.patch("threads", threadId, { status: "done" });
    expect(await runSetStatus("done")).toEqual({
      stoppedWorkers: [],
      pausedWorkers: [],
    });
  });

  test("cancelled closes the open items", async () => {
    await runWrite([
      { title: "Find it", status: "done" },
      { title: "Fix it", status: "in_progress" },
      { title: "Open the PR" },
    ]);
    // Already cancelled: the status write is a no-op, the plan still closes.
    await db.patch("threads", threadId, { status: "cancelled" });
    await runSetStatus("cancelled");
    expect(todoRows().map((row) => row.status)).toEqual([
      "done",
      "cancelled",
      "cancelled",
    ]);
  });
});

describe("a person closing the thread", () => {
  const isRateLimitCall = (args: unknown) =>
    (args as { config?: { rate?: unknown } } | undefined)?.config?.rate !==
    undefined;
  // Rate limiter ok, no workspace members, scheduled work dropped.
  const webCtx = () => {
    const call = (_ref: unknown, args: unknown) =>
      Promise.resolve(isRateLimitCall(args) ? { ok: true } : []);
    return {
      db,
      runQuery: call,
      runMutation: call,
      scheduler: { runAfter: () => Promise.resolve("job") },
    };
  };
  const moveTo = async (status: string) =>
    await handlerOf(threads.setStatus)(webCtx(), { threadId, status });

  const seedPlan = async () => {
    await db.patch("threads", threadId, {
      status: "progress",
      attention: "none",
      leadOrchestratorId: "orchestrators:1",
      orchestrator: { running: false, pendingWakes: 0 },
      source: { kind: "manual", label: "Manual" },
    });
    await runWrite([
      { title: "Find it", status: "done" },
      { title: "Fix it", status: "in_progress" },
      { title: "Open the PR" },
    ]);
  };

  test.each(["done", "failed", "cancelled"])(
    "moving it to %s cancels the open items",
    async (status) => {
      await seedPlan();
      await moveTo(status);
      expect((await db.get("threads", threadId))?.status).toBe(status);
      expect(todoRows().map((row) => row.status)).toEqual([
        "done",
        "cancelled",
        "cancelled",
      ]);
    }
  );

  test("moving it to review leaves the plan alone", async () => {
    await seedPlan();
    await moveTo("review");
    expect(todoRows().map((row) => row.status)).toEqual([
      "done",
      "in_progress",
      "pending",
    ]);
  });
});

describe("plan timeline anchors", () => {
  const planEvents = () =>
    db
      .rows("threadActivities")
      .filter(
        (row) =>
          row.type === "event" &&
          (row.kind === "plan-started" || row.kind === "plan-finished")
      )
      .map((row) => ({ kind: row.kind, plan: row.plan }));

  test("started on the first open item, finished with counts when all settle", async () => {
    await runWrite([{ title: "Find it" }, { title: "Fix it" }]);
    expect(planEvents()).toEqual([
      { kind: "plan-started", plan: { done: 0, cancelled: 0, total: 2 } },
    ]);
    await runWrite([{ id: "t1", status: "in_progress" }]);
    await runWrite([{ id: "t1", status: "done" }]);
    expect(planEvents()).toHaveLength(1);
    await runWrite([{ id: "t2", status: "cancelled" }]);
    expect(planEvents()[1]).toEqual({
      kind: "plan-finished",
      plan: { done: 1, cancelled: 1, total: 2 },
    });
    // Settled-to-settled flips say nothing.
    await runWrite([{ id: "t2", status: "done" }]);
    expect(planEvents()).toHaveLength(2);
    // Adding an item reopens it.
    await runWrite([{ title: "Open the PR" }]);
    expect(planEvents().map((row) => row.kind)).toEqual([
      "plan-started",
      "plan-finished",
      "plan-started",
    ]);
    const [event] = db.rows("threadActivities");
    expect(event).toMatchObject({ text: "Plan started", threadId });
    expect((await db.get("threads", threadId))?.lastUpdate).toBeUndefined();
  });

  test("a plan created already settled, or a re-plan that settles, finishes once", async () => {
    await runWrite([{ title: "Done already", status: "done" }]);
    expect(planEvents()).toEqual([]);
    await runWrite([{ title: "Fix it" }]);
    await runWrite([{ id: "t1" }], true);
    expect(planEvents().map((row) => row.kind)).toEqual([
      "plan-started",
      "plan-finished",
    ]);
    expect(planEvents()[1]?.plan).toEqual({ done: 1, cancelled: 0, total: 1 });
  });

  test("closing the thread finishes the plan; nothing when it was settled", async () => {
    await runWrite([{ title: "Find it", status: "done" }, { title: "Fix it" }]);
    await db.patch("threads", threadId, { status: "cancelled" });
    await handlerOf(setStatus)(
      { db },
      { threadId, status: "cancelled", actorKey: "handoff" }
    );
    expect(planEvents()).toEqual([
      { kind: "plan-started", plan: { done: 1, cancelled: 0, total: 2 } },
      { kind: "plan-finished", plan: { done: 1, cancelled: 1, total: 2 } },
    ]);
    await handlerOf(setStatus)(
      { db },
      { threadId, status: "cancelled", actorKey: "handoff" }
    );
    expect(planEvents()).toHaveLength(2);
  });

  test("delegating a settled item reopens the plan", async () => {
    await addAgent({ key: "fixer", kind: "worker" });
    await runWrite([{ title: "Fix it", status: "done" }]);
    await linkTodos({ db } as never, threadId as never, ["t1"], {
      agentKey: "fixer",
      sessionId: "sessions:3" as never,
    });
    expect(planEvents().map((row) => row.kind)).toEqual(["plan-started"]);
  });
});

describe("planned owners", () => {
  const addRole = (slug: string, archivedAt?: number) =>
    db.insert("agentRoles", {
      organizationId: ORG,
      orchestratorId: "orchestrators:1",
      slug,
      name: slug,
      ...(archivedAt ? { archivedAt } : {}),
    });

  test("a workspace role not on the thread is the planned owner", async () => {
    const reviewer = await addRole("reviewer");
    const todos = await runWrite([
      { title: "Review it", assignee: "@Reviewer" },
    ]);
    expect(todos[0]?.assignee).toBeUndefined();
    const [row] = todoRows();
    expect(row?.roleId).toBe(reviewer);
    expect(row?.assigneeKey).toBeUndefined();
    expect(row?.sessionId).toBeUndefined();
    const [listed] = await runList(threadId);
    expect(listed).toMatchObject({ id: "t1", roleId: reviewer });
    expect(listed?.assigneeKey).toBeUndefined();
  });

  test("an agent on the thread wins over a role with the same handle", async () => {
    await addRole("fixer");
    await addAgent({
      key: "fixer",
      kind: "worker",
      roleId: "agentRoles:99",
      sessionId: "sessions:5",
    });
    await runWrite([{ title: "Fix it", assignee: "fixer" }]);
    expect(todoRows()[0]).toMatchObject({
      assigneeKey: "fixer",
      roleId: "agentRoles:99",
      sessionId: "sessions:5",
    });
  });

  test("planning a role replaces an actual owner; unknown names list the roles", async () => {
    await addRole("reviewer");
    await addRole("fixer");
    await addRole("retired", 1);
    await addAgent({ key: "fixer-2", kind: "worker", sessionId: "sessions:5" });
    await runWrite([{ title: "Fix it", assignee: "fixer-2" }]);
    await runWrite([{ id: "t1", assignee: "reviewer" }]);
    const [row] = todoRows();
    expect(row?.assigneeKey).toBeUndefined();
    expect(row?.sessionId).toBeUndefined();
    await expectError(
      [{ id: "t1", assignee: "retired" }],
      'update_todos: no agent @retired on this thread and no role "retired" (roles: reviewer, fixer).'
    );
  });

  test("delegate swaps a planned role for the worker, even another role's", async () => {
    await addRole("reviewer");
    const fixer = await addRole("fixer");
    await addAgent({ key: "fixer", kind: "worker", roleId: fixer });
    await runWrite([{ title: "Review it", assignee: "reviewer" }]);
    const result = await linkTodos({ db } as never, threadId as never, ["t1"], {
      agentKey: "fixer",
      sessionId: "sessions:3" as never,
    });
    expect(result.linked).toEqual(["t1"]);
    expect(todoRows()[0]).toMatchObject({
      status: "in_progress",
      assigneeKey: "fixer",
      roleId: fixer,
      sessionId: "sessions:3",
    });
  });
});

test("a re-plan that leaves open items starts the plan again", async () => {
  await runWrite([{ title: "Find it" }, { title: "Fix it" }]);
  await runWrite([{ id: "t2" }, { title: "Cover the cron path" }], true);
  const kinds = () =>
    db
      .rows("threadActivities")
      .filter((row) => row.type === "event")
      .map((row) => [row.kind, row.plan]);
  expect(kinds()).toEqual([
    ["plan-started", { done: 0, cancelled: 0, total: 2 }],
    ["plan-started", { done: 0, cancelled: 0, total: 2 }],
  ]);
  // A re-plan that settles everything only finishes it.
  await runWrite([{ id: "t2", status: "done" }], true);
  expect(kinds().map(([kind]) => kind)).toEqual([
    "plan-started",
    "plan-started",
    "plan-finished",
  ]);
});
