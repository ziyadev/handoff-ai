import {
  afterAll,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import {
  ctx,
  db,
  ORG,
  OWNER,
  pending,
  reset,
  row,
  rows,
  run,
} from "./schedule-harness";

// Thread stall detector (threadStall.ts): classification of idle threads,
// the lost-wake kick, the two escalation levels and the reset.

const stall = await import("../convex/threadStall");

const NOW = Date.UTC(2026, 10, 24, 12, 0);
const MIN = 60_000;
const IDLE = 45 * MIN;

let clock = NOW;
const advance = (ms: number) => {
  clock += ms;
  setSystemTime(new Date(clock));
};

interface ThreadFields {
  [key: string]: unknown;
}

const insertThread = async (fields: ThreadFields = {}) =>
  String(
    await db.insert("threads", {
      organizationId: ORG,
      number: rows("threads").length + 1,
      title: "Fix login",
      status: "progress",
      attention: "none",
      source: { kind: "manual", label: "Manual" },
      budgetLimitUsd: 10,
      costUsd: 0,
      orchestrator: { running: false, pendingWakes: 0 },
      humanUserIds: [],
      createdBy: OWNER,
      createdAt: clock - IDLE,
      updatedAt: clock - IDLE,
      ...fields,
    })
  );

const insertSession = async (threadId: string, fields: ThreadFields = {}) =>
  String(
    await db.insert("sessions", {
      organizationId: ORG,
      threadId,
      agentKey: "worker-1",
      state: "running",
      costUsd: 0,
      startedAt: clock - IDLE,
      updatedAt: clock - IDLE,
      ...fields,
    })
  );

const insertEvent = async (threadId: string) =>
  await db.insert("orchestratorEvents", {
    threadId,
    organizationId: ORG,
    at: clock - IDLE,
    kind: "ci",
    text: "ci finished",
  });

const sweep = async () => await run(stall.sweep, {});
const thread = (id: string) =>
  row("threads", id) as ReturnType<typeof row> & {
    attention: string;
    stall?: { count: number; level: number };
  };
const stallEvents = () =>
  rows("orchestratorEvents").filter((item) => item.kind === "stall-check");
const failureRows = () =>
  rows("inboxItems").filter((item) => item.kind === "failure");
const escalations = () =>
  rows("threadActivities").filter((item) => item.kind === "escalated");
/** Keeps the thread idle past the threshold and lets the recheck gap pass. */
const idleAgain = async (id: string) => {
  advance(stall.STALL_RECHECK_MS + MIN);
  for (const event of rows("orchestratorEvents")) {
    // biome-ignore lint/performance/noAwaitInLoops: a couple of rows.
    await db.patch("orchestratorEvents", event._id, { consumedAt: clock });
  }
  await db.patch("threads", id, {
    updatedAt: clock - IDLE,
    orchestrator: { running: false, pendingWakes: 0 },
  });
};

beforeEach(() => {
  reset();
  clock = NOW;
  setSystemTime(new Date(clock));
});

afterAll(() => {
  setSystemTime();
});

describe("classify", () => {
  test("a running session is working", async () => {
    const id = await insertThread();
    await insertSession(id);
    const result = await stall.classify(
      ctx as never,
      thread(id) as never,
      clock
    );
    expect(result.kind).toBe("working");
  });

  test("a Backlog thread is never classified", async () => {
    const id = await insertThread({ status: "backlog" });
    await sweep();
    expect(stallEvents()).toHaveLength(0);
    expect(thread(id).stall).toBeUndefined();
  });
});

describe("sweep", () => {
  test("unconsumed events without a turn kick a turn", async () => {
    const id = await insertThread();
    await insertEvent(id);
    await sweep();
    expect(pending("orchestratorRuntime:turn")).toHaveLength(1);
    expect(stallEvents()).toHaveLength(0);
  });

  test("needs-you is skipped", async () => {
    const id = await insertThread({ attention: "needs-you" });
    await sweep();
    expect(stallEvents()).toHaveLength(0);
    expect(thread(id).stall).toBeUndefined();
  });

  test("a polling CI session is skipped", async () => {
    const id = await insertThread();
    await insertSession(id, {
      state: "waiting",
      ci: { seq: 1, state: "polling", since: clock },
    });
    await sweep();
    expect(stallEvents()).toHaveLength(0);
  });

  test("a future waitingOn.until is skipped", async () => {
    await insertThread({
      orchestrator: {
        running: false,
        pendingWakes: 0,
        waitingOn: { kind: "timer", until: clock + 10 * MIN },
      },
    });
    await sweep();
    expect(stallEvents()).toHaveLength(0);
  });

  test("a review thread with an open PR schedules refreshNow", async () => {
    const id = await insertThread({ status: "review" });
    const sessionId = await insertSession(id, {
      state: "waiting",
      prNumber: 7,
    });
    await db.insert("threadActivities", {
      threadId: id,
      organizationId: ORG,
      at: clock - IDLE,
      type: "pr",
      number: 7,
      state: "open",
    });
    await sweep();
    const jobs = pending("prFeedback:refreshNow");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.args).toEqual({ sessionId });
    expect(stallEvents()).toHaveLength(0);
  });

  test("an idle thread gets one stall-check wake", async () => {
    const id = await insertThread();
    await sweep();
    expect(stallEvents()).toHaveLength(1);
    expect(thread(id).stall).toMatchObject({ level: 1, count: 1 });
  });

  test("the third sweep escalates; level 2 happens once", async () => {
    const id = await insertThread();
    await sweep();
    await idleAgain(id);
    await sweep();
    expect(stallEvents()).toHaveLength(2);
    expect(thread(id).stall?.count).toBe(2);
    await idleAgain(id);
    await sweep();
    expect(stallEvents()).toHaveLength(2);
    expect(thread(id)).toMatchObject({
      attention: "needs-you",
      stall: { level: 2 },
    });
    expect(escalations()).toHaveLength(1);
    expect(failureRows()).toHaveLength(1);
    expect(failureRows()[0]).toMatchObject({
      title: "Stalled: no progress",
      userId: OWNER,
    });
    await idleAgain(id);
    await sweep();
    expect(escalations()).toHaveLength(1);
    expect(failureRows()).toHaveLength(1);
    expect(stallEvents()).toHaveLength(2);
  });

  test("a thread that is working again has its stall cleared", async () => {
    const id = await insertThread({ stall: { level: 1, at: clock, count: 1 } });
    await insertSession(id);
    await sweep();
    expect(thread(id).stall).toBeUndefined();
  });
});
