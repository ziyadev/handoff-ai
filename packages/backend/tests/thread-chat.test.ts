import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb, withLeadTurnRow } from "./fake-db";

// The chat's hot paths: timeline pages, who may read them, typing reports
// and the turn a held message's action claims (orchestratorRuntime.heldTurn).

const ORG = "org_1";
const USER = "user_dana";
let organizationId = ORG;
let guarded = 0;

const active = () => ({
  userId: USER,
  access: { organization: { id: organizationId } },
  permissions: { thread: ["create", "handoff"] },
  isFallback: false,
});

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => {
    guarded += 1;
    return Promise.resolve(active());
  },
}));

const threads = await import("../convex/threads");
const { patchAgentLive } = await import("../convex/agentLive");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");
const threadPresence = await import("../convex/threadPresence");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
interface Row {
  _id: string;
  at: number;
  type: string;
}

const T0 = 1_700_000_000_000;

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: string[];

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

beforeEach(() => {
  setSystemTime(new Date(T0));
  organizationId = ORG;
  guarded = 0;
  scheduled = [];
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  ctx = {
    db,
    auth: { getUserIdentity: () => Promise.resolve({ subject: USER }) },
    runQuery: () => Promise.resolve([]),
    runMutation: () => Promise.resolve({ ok: true }),
    scheduler: {
      runAfter: (_ms: number, ref: unknown) => {
        scheduled.push(getFunctionName(ref as never));
        return Promise.resolve("job");
      },
    },
  };
});

afterEach(() => {
  setSystemTime();
});

const insert = async (table: string, value: Record<string, unknown>) =>
  (await db.insert(table as never, value as never)) as string;

const messages = async (threadId: string, count: number) => {
  for (let index = 0; index < count; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: inserted in order
    await insert("threadActivities", {
      threadId,
      organizationId: ORG,
      type: "message",
      at: T0 + index,
      author: { kind: "system" },
      body: `m${index}`,
    });
  }
};

const thread = async () =>
  await insert("threads", {
    organizationId: ORG,
    number: 1,
    title: "Chat",
    status: "in_progress",
    createdBy: USER,
    orchestrator: { running: false, pendingWakes: 0 },
    updatedAt: T0,
  });

describe("timeline pages", () => {
  test("the newest page, oldest first; the page before it joins up", async () => {
    const threadId = await thread();
    await messages(threadId, 12);
    const page = await run<Row[]>(threads.timeline, { threadId, limit: 5 });
    expect(page.map((row) => row.at - T0)).toEqual([7, 8, 9, 10, 11]);
    const older = await run<Row[]>(threads.timelineBefore, {
      threadId,
      before: page[0]?.at,
      limit: 5,
    });
    expect(older.map((row) => row.at - T0)).toEqual([2, 3, 4, 5, 6]);
  });

  test("from keeps every row since it, however many arrived", async () => {
    const threadId = await thread();
    await messages(threadId, 12);
    const held = await run<Row[]>(threads.timeline, {
      threadId,
      limit: 5,
      from: T0 + 3,
    });
    expect(held).toHaveLength(9);
    expect(held[0]?.at).toBe(T0 + 3);
  });

  test("another workspace reads nothing, with or without entries", async () => {
    const threadId = await thread();
    organizationId = "org_2";
    expect(await run(threads.timeline, { threadId })).toEqual([]);
    await messages(threadId, 2);
    expect(await run(threads.timeline, { threadId })).toEqual([]);
    expect(
      await run(threads.timelineBefore, { threadId, before: T0 + 9, limit: 5 })
    ).toEqual([]);
    expect(await run(threads.timelineCards, { threadId })).toEqual([]);
    expect(await run(threads.links, { threadId })).toEqual([]);
    expect(await run(threads.liveFor, { threadId })).toEqual([]);
  });
});

describe("typing reports", () => {
  test("are checked once, then only patch the time", async () => {
    const threadId = await thread();
    await run(threadPresence.typing, { threadId });
    expect(guarded).toBe(1);
    setSystemTime(new Date(T0 + 5000));
    await run(threadPresence.typing, { threadId });
    expect(guarded).toBe(1);
    const [row] = db.rows("threadPresence");
    expect(row?.lastTypedAt).toBe(T0 + 5000);
    setSystemTime(new Date(T0 + 10 * 60_000));
    await run(threadPresence.typing, { threadId });
    expect(guarded).toBe(2);
    expect(db.rows("threadPresence")).toHaveLength(1);
  });
});

test("a draft write touches only the agent's own live row", async () => {
  const threadId = await thread();
  const patch = async () =>
    await patchAgentLive(ctx as never, threadId as never, "lead", {
      draft: "Hi",
    });
  expect(await patch()).toBe(false);
  await insert("agentLive", {
    threadId,
    organizationId: ORG,
    agentKey: "lead",
    live: { kind: "thinking", label: "Thinking", at: T0 },
  });
  expect(await patch()).toBe(true);
  expect(db.rows("agentLive")[0]?.draft).toBe("Hi");
});

describe("a held turn", () => {
  const hold = async () => {
    const threadId = await insert("threads", {
      organizationId: ORG,
      number: 2,
      title: "Held",
      status: "in_progress",
      createdBy: USER,
      orchestrator: {
        running: false,
        pendingWakes: 1,
        heldSince: T0 - 1000,
        heldUntil: T0,
        heldSeq: 3,
        turnSeq: 7,
      },
      updatedAt: T0,
    });
    await insert("orchestratorEvents", {
      threadId,
      organizationId: ORG,
      kind: "human_message",
      text: "Hello",
      at: T0 - 1000,
    });
    return threadId;
  };

  test("is claimed once, with its events, without another action", async () => {
    const threadId = await hold();
    const claim = { threadId, heldSeq: 3 };
    const first = await run<{
      pending: { events: unknown[] };
      turnSeq: number;
    } | null>(orchestratorRuntime.claimHeldTurn, claim);
    expect(first?.turnSeq).toBe(8);
    expect(first?.pending.events).toHaveLength(1);
    const [row] = db.rows("threads").filter(({ _id }) => _id === threadId);
    expect(row ? withLeadTurnRow(db, row).orchestrator : null).toMatchObject({
      turnSeq: 8,
    });
    expect(scheduled).not.toContain("orchestratorRuntime:turn");
    expect(await run(orchestratorRuntime.claimHeldTurn, claim)).toBeNull();
  });

  test("a newer message's hold replaces an older one", async () => {
    const threadId = await hold();
    expect(
      await run(orchestratorRuntime.claimHeldTurn, { threadId, heldSeq: 2 })
    ).toBeNull();
  });
});
