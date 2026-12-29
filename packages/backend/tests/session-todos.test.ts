import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb } from "./fake-db";

// Agents' own to-do lists (sessionTodoWrites.ts, sessionTodos.ts): the run callback's `todos` is
// written on its own, newest `seq` wins, an unchanged list writes nothing,
// and nothing but the session's own row is read or written once it exists
// (no thread doc: a busy thread can't hold progress back). The web reads
// them per thread, scoped to the viewer's workspace.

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

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

const { listForThread } = await import("../convex/sessionTodos");
const { apply } = await import("../convex/sessionTodoWrites");
const { handleHarnessCallback } = await import("../convex/harnessCallback");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;

interface Todo {
  activeForm?: string;
  id: string;
  status: "pending" | "in_progress" | "done" | "cancelled";
  title: string;
}

let db: FakeDb;
let threadId: string;
let sessionId: string;
/** Tables each call read or wrote, in order. */
let touched: string[];

/** The db, recording which tables a handler reads and writes. */
const tracked = () =>
  new Proxy(db, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (
        typeof value !== "function" ||
        !["get", "insert", "patch", "delete", "query", "replace"].includes(
          String(prop)
        )
      ) {
        return typeof value === "function" ? value.bind(target) : value;
      }
      return (table: string, ...rest: unknown[]) => {
        touched.push(`${String(prop)}:${table}`);
        return value.call(target, table, ...rest);
      };
    },
  });

const plan = (statuses: Todo["status"][]): Todo[] =>
  statuses.map((status, index) => ({
    id: String(index + 1),
    title: `Step ${index + 1}`,
    status,
    ...(status === "in_progress"
      ? { activeForm: `Doing step ${index + 1}` }
      : {}),
  }));

const runApply = async (todos: Todo[], seq?: number, organizationId = ORG) =>
  await handlerOf(apply)(
    { db: tracked() },
    { organizationId, sessionId, seq, turn: 1, todos }
  );

const listed = async (id = threadId) =>
  (await handlerOf(listForThread)({ db }, { threadId: id })) as {
    agentKey: string;
    items: Todo[];
    sessionId: string;
  }[];

beforeEach(async () => {
  db = new FakeDb();
  viewerOrg = ORG;
  touched = [];
  threadId = await db.insert("threads", {
    organizationId: ORG,
    number: 7,
    title: "Checkout crash",
    orchestrator: { running: false, pendingWakes: 0 },
  });
  sessionId = await db.insert("sessions", {
    threadId,
    organizationId: ORG,
    agentKey: "fixer",
    state: "running",
  });
});

describe("apply", () => {
  test("the first list makes the session's row; later ones replace it", async () => {
    expect(await runApply(plan(["in_progress", "pending"]), 3)).toBe("ok");
    expect(await runApply(plan(["done", "in_progress"]), 4)).toBe("ok");
    const rows = db.rows("sessionTodos");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sessionId,
      threadId,
      agentKey: "fixer",
      seq: 4,
      turn: 1,
      items: plan(["done", "in_progress"]),
    });
  });

  test("an older or repeated seq is stale; an unchanged list writes nothing", async () => {
    await runApply(plan(["done", "in_progress"]), 5);
    expect(await runApply(plan(["in_progress", "pending"]), 4)).toBe("stale");
    expect(await runApply(plan(["in_progress", "pending"]), 5)).toBe("stale");
    touched = [];
    expect(await runApply(plan(["done", "in_progress"]), 6)).toBe("unchanged");
    expect(touched).toEqual(["query:sessionTodos"]);
    expect(db.rows("sessionTodos")[0]?.items).toEqual(
      plan(["done", "in_progress"])
    );
  });

  test("callbacks without seq (older runtimes) always apply", async () => {
    await runApply(plan(["done", "in_progress"]), 5);
    expect(await runApply(plan(["done", "done"]))).toBe("ok");
    expect(db.rows("sessionTodos")[0]?.items).toEqual(plan(["done", "done"]));
  });

  test("an update touches only its own row: no thread, session or agent doc", async () => {
    await runApply(plan(["in_progress", "pending"]), 1);
    // The first list reads the session once, for its thread and agent.
    expect(touched).toEqual([
      "query:sessionTodos",
      "get:sessions",
      "insert:sessionTodos",
    ]);
    touched = [];
    await runApply(plan(["done", "in_progress"]), 2);
    expect(touched).toEqual(["query:sessionTodos", "patch:sessionTodos"]);
  });

  test("another workspace's or an unknown session is not_found", async () => {
    expect(await runApply(plan(["pending"]), 1, OTHER_ORG)).toBe("not_found");
    await runApply(plan(["pending"]), 1);
    expect(await runApply(plan(["done"]), 2, OTHER_ORG)).toBe("not_found");
    expect(
      await handlerOf(apply)(
        { db },
        { organizationId: ORG, sessionId: "nope", todos: [] }
      )
    ).toBe("not_found");
  });

  test("callbacks delivered out of order end on the newest list", async () => {
    // 40 updates (0/40 .. 40/40), delivered shuffled with retries.
    const total = 40;
    const updates = Array.from({ length: total + 1 }, (_, done) => ({
      seq: done + 1,
      todos: Array.from({ length: total }, (_unused, index) => ({
        id: String(index + 1),
        title: `Item ${index + 1}`,
        status: index < done ? ("done" as const) : ("pending" as const),
      })),
    }));
    const shuffled = [...updates, ...updates.slice(10, 20)].sort(
      (a, b) => ((a.seq * 7919) % 31) - ((b.seq * 7919) % 31)
    );
    for (const update of shuffled) {
      // biome-ignore lint/performance/noAwaitInLoops: deliveries one at a time, like the outbox.
      await runApply(update.todos, update.seq);
    }
    // The newest wins even if it came first; only when it came last is
    // every list seen, but never an older one after a newer.
    const [row] = db.rows("sessionTodos");
    expect(row?.seq).toBe(total + 1);
    const items = (row?.items ?? []) as Todo[];
    expect(items.filter((todo) => todo.status === "done")).toHaveLength(total);
  });
});

describe("listForThread", () => {
  test("the thread's lists, in the viewer's workspace only", async () => {
    await runApply(plan(["done", "in_progress", "pending"]), 1);
    expect(await listed()).toMatchObject([
      {
        sessionId,
        agentKey: "fixer",
        items: plan(["done", "in_progress", "pending"]),
      },
    ]);
    viewerOrg = OTHER_ORG;
    expect(await listed()).toEqual([]);
    viewerOrg = null;
    expect(await listed()).toEqual([]);
  });
});

describe("POST /harness/callback", () => {
  const SECRET = "service-secret";
  process.env.SERVICE_SECRET = SECRET;

  const post = async (body: unknown) => {
    const calls: { args: Record<string, unknown>; name: string }[] = [];
    const response = await handleHarnessCallback(
      {
        runMutation: ((ref: unknown, args: Record<string, unknown>) => {
          const name = getFunctionName(ref as never);
          calls.push({ name, args });
          return Promise.resolve("ok");
        }) as never,
      },
      new Request("http://localhost/harness/callback", {
        method: "POST",
        headers: { Authorization: `Bearer ${SECRET}` },
        body: JSON.stringify(body),
      })
    );
    return { calls, status: response.status };
  };

  const callback = {
    kind: "run",
    organizationId: ORG,
    userId: "user_1",
    sessionId: "sessions:1",
    event: "items",
    seq: 9,
    turn: 2,
    items: [{ type: "tool-call", tool: "TodoWrite", command: "{}" }],
  };

  test("todos go first, on their own; the event goes on without them", async () => {
    const todos = plan(["done", "in_progress", "pending", "pending"]);
    const { calls, status } = await post({ ...callback, todos });
    expect(status).toBe(200);
    expect(calls.map((call) => call.name)).toEqual([
      "sessionTodoWrites:apply",
      "sessions:applyRunEvent",
    ]);
    expect(calls[0]?.args).toEqual({
      organizationId: ORG,
      sessionId: "sessions:1",
      seq: 9,
      turn: 2,
      todos,
    });
    expect(calls[1]?.args).not.toHaveProperty("todos");
  });

  test("no todos: only the event; bad entries are dropped", async () => {
    expect((await post(callback)).calls.map((call) => call.name)).toEqual([
      "sessions:applyRunEvent",
    ]);
    const { calls } = await post({
      ...callback,
      todos: [
        { id: "1", title: "Fine", status: "done" },
        { id: "2", title: "Bad status", status: "completed" },
        { title: "No id", status: "pending" },
      ],
    });
    expect(calls[0]?.args.todos).toEqual([
      { id: "1", title: "Fine", status: "done" },
    ]);
  });

  test("a list sent ahead of its callback writes only the list", async () => {
    const todos = plan(["done", "in_progress"]);
    const ahead = {
      kind: "run-todos",
      organizationId: ORG,
      userId: "user_1",
      sessionId: "sessions:1",
      seq: 4,
      turn: 1,
      todos,
    };
    const { calls, status } = await post(ahead);
    expect(status).toBe(200);
    expect(calls).toEqual([
      {
        name: "sessionTodoWrites:apply",
        args: {
          organizationId: ORG,
          sessionId: "sessions:1",
          seq: 4,
          turn: 1,
          todos,
        },
      },
    ]);
    // Unnumbered, it could undo a newer list: refused.
    const { seq: _seq, ...unnumbered } = ahead;
    expect(await post(unnumbered)).toEqual({ calls: [], status: 400 });
    expect(await post({ ...ahead, todos: "x" })).toEqual({
      calls: [],
      status: 400,
    });
  });

  test("todos only ride on items events", async () => {
    const { calls } = await post({
      ...callback,
      event: "turn-finished",
      result: { text: "done", pushed: false },
      todos: plan(["done"]),
    });
    expect(calls.map((call) => call.name)).toEqual(["sessions:applyRunEvent"]);
  });
});
