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
import { FakeDb } from "./fake-db";

// Human-message wakes are held (orchestratorWake.ts): debounced, held while
// someone types (threadPresence.ts), capped at HOLD_MAX_MS; other events
// start the turn at once with the held messages. Same in-memory harness as
// specialists.test.ts.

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
const orchestratorWake = await import("../convex/orchestratorWake");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");
const threadPresence = await import("../convex/threadPresence");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  orchestratorWake,
  orchestratorRuntime,
  threadPresence,
};

interface Job {
  args: Record<string, unknown>;
  at: number;
  name: string;
}
interface State {
  heldSeq?: number;
  heldSince?: number;
  heldUntil?: number;
  pendingWakes: number;
  running: boolean;
  turnSeq?: number;
}

const T0 = 1_800_000_000_000;

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: Job[];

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
  if (keys.length === 1 && keys[0] === "userId") {
    return Promise.resolve(null);
  }
  return handlerOf(getFunctionName(ref as never))(ctx, args);
};

const at = (ms: number) => setSystemTime(new Date(T0 + ms));

beforeEach(() => {
  at(0);
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  scheduled = [];
  ctx = {
    db,
    auth: { getUserIdentity: () => Promise.resolve(null) },
    runQuery: callRef,
    runMutation: callRef,
    scheduler: {
      runAfter: (ms: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({
          name: getFunctionName(ref as never),
          args,
          at: Date.now() + ms,
        });
        return Promise.resolve("job");
      },
    },
  };
});

afterEach(() => {
  setSystemTime();
});

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;
const named = (name: string) => scheduled.filter((job) => job.name === name);
const turns = () => named("orchestratorRuntime:turn");
/** Pending holds at the moment they are due (releaseHold is HOLD_GRACE_MS behind). */
const holds = () =>
  named("orchestratorWake:releaseHold").map((job) => ({
    ...job,
    at: job.at - orchestratorWake.HOLD_GRACE_MS,
  }));
const lastHold = () => holds().at(-1);
const stateOf = (threadId: string) =>
  (
    db.rows("threads").find((row) => row._id === threadId) as {
      orchestrator: State;
    }
  ).orchestrator;

const pendingKinds = async (threadId: string) =>
  (
    await run<{ events: { kind: string }[] }>(
      orchestratorRuntime.pendingEvents,
      { threadId }
    )
  ).events.map((event) => event.kind);

/** Runs a scheduled releaseHold as if it were due with its hold. */
const release = async (job: Job | undefined) => {
  if (!job) {
    throw new Error("no releaseHold scheduled");
  }
  setSystemTime(new Date(job.at));
  await run(orchestratorWake.releaseHold, job.args);
};

/** Finishes the latest scheduled turn, consuming what it would have read. */
const finishLatestTurn = async (threadId: string) => {
  const job = turns().at(-1);
  const { events } = await run<{ events: { _id: string }[] }>(
    orchestratorRuntime.pendingEvents,
    { threadId }
  );
  return await run<string>(orchestratorRuntime.finishTurn, {
    threadId,
    turnSeq: job?.args.turnSeq,
    consumedIds: events.map((event) => event._id),
  });
};

/** A thread whose creation turn already finished (lead idle). */
const idleThread = async () => {
  const { threadId } = await run<{ threadId: string }>(threads.create, {
    title: "Typing test",
    brief: "Check the debounce.",
  });
  await finishLatestTurn(threadId);
  scheduled = [];
  return threadId;
};

const send = async (threadId: string, body: string) =>
  await run(threads.sendMessage, { threadId, body });

describe("human-message debounce", () => {
  test("a burst is held and read in one turn; each message resets the timer", async () => {
    const threadId = await idleThread();
    await send(threadId, "First thought");
    expect(turns()).toHaveLength(0);
    expect(stateOf(threadId).running).toBe(false);
    expect(lastHold()?.at).toBe(T0 + orchestratorWake.HUMAN_WAKE_DEBOUNCE_MS);
    const first = lastHold();

    at(2000);
    await send(threadId, "Second thought");
    expect(holds()).toHaveLength(2);
    expect(lastHold()?.at).toBe(
      T0 + 2000 + orchestratorWake.HUMAN_WAKE_DEBOUNCE_MS
    );

    // A replaced hold's action loads nothing (a burst on a busy computer
    // would otherwise load a whole turn per message).
    expect(await run(orchestratorWake.holdIsCurrent, first?.args)).toBe(false);
    expect(await run(orchestratorWake.holdIsCurrent, lastHold()?.args)).toBe(
      true
    );

    // The first timer is superseded: nothing starts.
    await release(first);
    expect(turns()).toHaveLength(0);

    await release(lastHold());
    expect(turns()).toHaveLength(1);
    expect(stateOf(threadId).running).toBe(true);
    expect(stateOf(threadId).heldSince).toBeUndefined();
    expect(await pendingKinds(threadId)).toEqual([
      "human-message",
      "human-message",
    ]);
  });

  test("an immediate event during a hold starts the turn with the held messages", async () => {
    const threadId = await idleThread();
    await send(threadId, "Can you check the logs?");
    const hold = lastHold();
    at(1000);
    await run(orchestratorWake.wake, { threadId, reason: "worker-finished" });
    expect(turns()).toHaveLength(1);
    expect(await pendingKinds(threadId)).toEqual([
      "human-message",
      "worker-finished",
    ]);
    // The pending debounce timer is a no-op now: no second turn.
    await release(hold);
    expect(turns()).toHaveLength(1);
  });
});

describe("hold times", () => {
  test("a reply starts in well under a second, and typing can't stall it", () => {
    expect(orchestratorWake.HUMAN_WAKE_DEBOUNCE_MS).toBe(150);
    expect(orchestratorWake.HOLD_MAX_MS).toBe(5000);
  });
});

describe("typing hold", () => {
  test("someone typing holds the turn; it starts once they stop", async () => {
    const threadId = await idleThread();
    at(500);
    await run(threadPresence.typing, { threadId });
    expect(db.rows("threadPresence")).toHaveLength(1);
    await send(threadId, "One more thing");
    // Sending clears the sender's typing state.
    expect(db.rows("threadPresence")).toHaveLength(0);

    at(1500);
    await run(threadPresence.typing, { threadId });
    await release(lastHold());
    expect(turns()).toHaveLength(0);
    // Re-checked when the typing report goes stale.
    expect(lastHold()?.at).toBe(T0 + 1500 + orchestratorWake.HOLD_TYPING_MS);

    await release(lastHold());
    expect(turns()).toHaveLength(1);
  });

  test("the hold never lasts past HOLD_MAX_MS after the first message", async () => {
    const threadId = await idleThread();
    await send(threadId, "Hold on");
    let now = 0;
    while (turns().length === 0 && now < 60_000) {
      now += 2000;
      at(now);
      // biome-ignore lint/performance/noAwaitInLoops: simulated keystrokes in order.
      await run(threadPresence.typing, { threadId });
      const due = lastHold();
      if (due && due.at <= T0 + now) {
        await release(due);
        at(now);
      }
    }
    expect(turns()).toHaveLength(1);
    expect(now).toBeLessThanOrEqual(orchestratorWake.HOLD_MAX_MS + 2000);
    expect(now).toBeGreaterThanOrEqual(orchestratorWake.HOLD_MAX_MS);
  });
});

describe("no double turns", () => {
  test("messages during a turn are held after it, not run twice", async () => {
    const threadId = await idleThread();
    await run(orchestratorWake.wake, { threadId, reason: "signal" });
    expect(turns()).toHaveLength(1);
    at(1000);
    await send(threadId, "While you work");
    expect(turns()).toHaveLength(1);
    expect(holds()).toHaveLength(0);

    // The turn only read the signal; the message waits for its hold.
    const [job] = turns();
    const {
      events: [signal],
    } = await run<{ events: { _id: string }[] }>(
      orchestratorRuntime.pendingEvents,
      { threadId }
    );
    at(1100);
    const result = await run(orchestratorRuntime.finishTurn, {
      threadId,
      turnSeq: job?.args.turnSeq,
      consumedIds: [signal?._id],
    });
    expect(result).toBe("idle");
    expect(stateOf(threadId).running).toBe(false);
    expect(turns()).toHaveLength(1);
    expect(lastHold()?.at).toBe(
      T0 + 1000 + orchestratorWake.HUMAN_WAKE_DEBOUNCE_MS
    );

    // The watchdog of the finished turn does nothing to a held state.
    at(10 * 60 * 1000);
    await run(orchestratorWake.recover, {
      threadId,
      turnSeq: job?.args.turnSeq,
    });
    expect(turns()).toHaveLength(1);

    await release(lastHold());
    expect(turns()).toHaveLength(2);
    // A duplicate delivery of the same check is a no-op.
    await release(lastHold());
    expect(turns()).toHaveLength(2);
  });
});
