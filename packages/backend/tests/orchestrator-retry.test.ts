import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";
import type { ToolSet } from "ai";
import { getFunctionName } from "convex/server";
import { FakeDb, withLeadTurnRow } from "./fake-db";

// Failed orchestrator turns (orchestratorWake.ts endTurn / retryTurn): a turn
// that failed before acting keeps its events and is retried after a
// backoff; one that acted consumes them and tells the retry; past the
// retries (or when a retry can't help) the thread is escalated to a person.
// Same in-memory harness as orchestrator-hold.test.ts.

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
const orchestratorContext = await import("../convex/orchestratorContext");
const {
  idleLeadOutcome,
  idleReplyText,
  turnFailureKind,
  causeOfThrown,
  emptyTurnKind,
  modelFallbackNote,
} = await import("../convex/orchestratorAgent");
const {
  BLOCKED_FAILURES,
  MAX_CONTINUED_TURNS,
  MAX_DEAD_TURNS,
  turnFailureText,
  turnShowsAtStart,
} = await import("../convex/orchestratorLive");
const { guardRefusals, newTurnState, actedToolsOf, repeatedRefusal } =
  await import("../convex/orchestratorTools");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  orchestratorWake,
  orchestratorRuntime,
  orchestratorContext,
};

interface Job {
  args: Record<string, unknown>;
  at: number;
  name: string;
}
interface State {
  pendingWakes: number;
  retryAt?: number;
  retryAttempt?: number;
  retryKind?: string;
  running: boolean;
  turnSeq?: number;
}
type Row = Record<string, unknown> & { _id: string };

const T0 = 1_800_000_000_000;
/** More events than MAX_TURN_RETRIES, all during one backoff. */
const MAX_EVENTS_IN_BACKOFF = 6;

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
const retries = () => named("orchestratorWake:retryTurn");
const rows = (table: string) => db.rows(table) as Row[];
const threadRow = (threadId: string) =>
  withLeadTurnRow(
    db,
    rows("threads").find((row) => row._id === threadId) as Row
  ) as Row & {
    attention: string;
    orchestrator: State;
  };
const stateOf = (threadId: string) => threadRow(threadId).orchestrator;
const pending = async (threadId: string) =>
  (
    await run<{ events: { _id: string; kind: string; text: string }[] }>(
      orchestratorRuntime.pendingEvents,
      { threadId }
    )
  ).events;
const pendingKinds = async (threadId: string) =>
  (await pending(threadId)).map((event) => event.kind);
const eventTexts = () =>
  rows("threadActivities")
    .filter((row) => row.type === "event")
    .map((row) => row.text as string);

interface Result {
  acted: boolean;
  actedTools: string[];
  continued?: boolean;
  errorKind?: string;
  outcome: "blocked" | "done" | "retry";
}

/** Finishes the latest scheduled turn the way orchestratorRuntime.turn does. */
const finishWith = async (threadId: string, result: Result) => {
  const job = turns().at(-1);
  const events = await pending(threadId);
  const end = orchestratorRuntime.turnEndFor(
    result as never,
    events.map((event) => event._id) as never
  );
  const { interrupted, ...rest } = end;
  return await run<string>(orchestratorRuntime.finishTurn, {
    threadId,
    turnSeq: job?.args.turnSeq,
    ...rest,
    ...(interrupted ? { interrupted: [...interrupted] } : {}),
  });
};

const failed = (kind: string, actedTools: string[] = []): Result => ({
  outcome: "retry",
  errorKind: kind,
  acted: actedTools.length > 0,
  actedTools,
});
const DONE: Result = { outcome: "done", acted: false, actedTools: [] };

const runRetry = async (job: Job | undefined) => {
  if (!job) {
    throw new Error("no retryTurn scheduled");
  }
  setSystemTime(new Date(job.at));
  await run(orchestratorWake.retryTurn, job.args);
};

/** A new thread whose creation turn is scheduled (not finished). */
const newThread = async () => {
  const { threadId } = await run<{ threadId: string }>(threads.create, {
    title: "Retry test",
    brief: "Fix the checkout crash.",
  });
  expect(turns()).toHaveLength(1);
  return threadId;
};

describe("a failed turn keeps its events and retries", () => {
  test("a backend failure (this computer busy) retries in 5 s, then backs off", async () => {
    const threadId = await newThread();
    expect(await finishWith(threadId, failed("backend"))).toBe("retry");
    expect(await pendingKinds(threadId)).toEqual(["thread-created"]);
    expect(stateOf(threadId)).toMatchObject({
      retryAttempt: 1,
      retryKind: "backend",
      retryAt: T0 + 5000,
    });
    expect(retries()[0]?.at).toBe(T0 + 5000);
  });

  test("a provider 503 leaves the events unconsumed and retries in 20 s", async () => {
    const threadId = await newThread();
    const error = Object.assign(new Error("Service Unavailable"), {
      statusCode: 503,
    });
    const kind = turnFailureKind(error, {
      fromModel: true,
      inTool: false,
      timedOut: null,
    });
    expect(kind).toBe("server");
    expect(await finishWith(threadId, failed(kind))).toBe("retry");
    expect(await pendingKinds(threadId)).toEqual(["thread-created"]);
    const state = stateOf(threadId);
    expect(state.running).toBe(false);
    expect(state.retryAttempt).toBe(1);
    expect(state.retryKind).toBe("server");
    expect(state.retryAt).toBe(T0 + 20_000);
    expect(retries()).toHaveLength(1);
    expect(retries()[0]?.at).toBe(T0 + 20_000);
    expect(retries()[0]?.args).toMatchObject({ threadId, attempt: 1 });
    expect(eventTexts().at(-1)).toBe(
      "The model provider had an error; retrying in 20 seconds."
    );
    // No "send a message to retry" note anywhere.
    expect(eventTexts().some((text) => text.includes("send a message"))).toBe(
      false
    );
  });

  test("the retries back off 20 s, 1 min, 3 min, 10 min, 30 min", async () => {
    const threadId = await newThread();
    const delays: number[] = [];
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: one failed turn after another.
      await finishWith(threadId, failed("rate_limit"));
      const job = retries().at(-1);
      delays.push((job?.at ?? 0) - Date.now());
      expect(job?.args.attempt).toBe(attempt);
      await runRetry(job);
      expect(turns()).toHaveLength(attempt + 1);
    }
    expect(delays).toEqual([20_000, 60_000, 180_000, 600_000, 1_800_000]);
    expect(eventTexts()).toContain(
      "The model provider is rate-limiting; retrying in 1 minute."
    );
  });

  test("a wake during the backoff is queued for the retry; no attempt is used", async () => {
    const threadId = await newThread();
    await finishWith(threadId, failed("network"));
    const retry = retries().at(-1);
    for (let index = 1; index <= MAX_EVENTS_IN_BACKOFF; index += 1) {
      at(index * 1000);
      // biome-ignore lint/performance/noAwaitInLoops: one event after another.
      await run(orchestratorWake.wake, { threadId, reason: "worker-finished" });
    }
    expect(turns()).toHaveLength(1);
    expect(stateOf(threadId)).toMatchObject({
      running: false,
      retryAttempt: 1,
      retryAt: T0 + 20_000,
      pendingWakes: MAX_EVENTS_IN_BACKOFF + 1,
    });
    await runRetry(retry);
    expect(turns()).toHaveLength(2);
    expect(stateOf(threadId).retryAt).toBeUndefined();
    expect(await pendingKinds(threadId)).toHaveLength(
      MAX_EVENTS_IN_BACKOFF + 1
    );
    // The retry's own failure is the next attempt.
    expect(await finishWith(threadId, failed("network"))).toBe("retry");
    expect(stateOf(threadId).retryAttempt).toBe(2);
  });

  test("a person's message during the backoff starts a turn that uses no attempt", async () => {
    const threadId = await newThread();
    await finishWith(threadId, failed("server"));
    const retry = retries().at(-1);
    at(2000);
    await run(orchestratorWake.wake, {
      threadId,
      reason: "human-message",
      text: "Dana: still there?",
    });
    const hold = named("orchestratorWake:releaseHold").at(-1);
    setSystemTime(new Date(hold?.at ?? 0));
    await run(orchestratorWake.releaseHold, hold?.args);
    expect(turns()).toHaveLength(2);
    expect(stateOf(threadId)).toMatchObject({
      running: true,
      retryAttempt: 1,
      retryAt: T0 + 20_000,
    });
    // It fails before the retry is due: the scheduled retry stays.
    at(10_000);
    expect(await finishWith(threadId, failed("server"))).toBe("retry");
    expect(retries()).toHaveLength(1);
    expect(stateOf(threadId)).toMatchObject({
      retryAttempt: 1,
      retryAt: T0 + 20_000,
    });
    await runRetry(retry);
    expect(turns()).toHaveLength(3);
    expect(await finishWith(threadId, failed("server"))).toBe("retry");
    expect(stateOf(threadId).retryAttempt).toBe(2);
  });

  test("a person's turn still running when the retry is due reschedules that attempt", async () => {
    const threadId = await newThread();
    await finishWith(threadId, failed("server"));
    const retry = retries().at(-1);
    at(2000);
    await run(orchestratorWake.wake, {
      threadId,
      reason: "human-message",
      text: "Dana: still there?",
    });
    const hold = named("orchestratorWake:releaseHold").at(-1);
    setSystemTime(new Date(hold?.at ?? 0));
    await run(orchestratorWake.releaseHold, hold?.args);
    await runRetry(retry);
    expect(turns()).toHaveLength(2);
    at(30_000);
    expect(await finishWith(threadId, failed("server"))).toBe("retry");
    const again = retries().at(-1);
    expect(retries()).toHaveLength(2);
    expect(again?.args).toMatchObject({ threadId, attempt: 1 });
    expect(again?.at).toBe(T0 + 30_000 + 20_000);
    expect(stateOf(threadId).retryAttempt).toBe(1);
  });

  test("the sixth failure escalates once and leaves the events queued", async () => {
    const threadId = await newThread();
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: one failed turn after another.
      await finishWith(threadId, failed("server"));
      await runRetry(retries().at(-1));
    }
    expect(retries()).toHaveLength(5);
    const inboxBefore = rows("inboxItems").length;
    expect(await finishWith(threadId, failed("server"))).toBe("escalated");
    expect(retries()).toHaveLength(5);
    expect(threadRow(threadId).attention).toBe("needs-you");
    const escalations = eventTexts().filter((text) =>
      text.startsWith("Couldn't reply")
    );
    expect(escalations).toEqual([
      "Couldn't reply: The model provider had an error. Reply here to try again.",
    ]);
    expect(rows("inboxItems").length).toBeGreaterThan(inboxBefore);
    expect(await pendingKinds(threadId)).toEqual(["thread-created"]);
    const state = stateOf(threadId);
    expect(state.running).toBe(false);
    expect(state.retryAt).toBeUndefined();
    expect(state.retryAttempt).toBeUndefined();
  });

  test("a blocked failure escalates without retrying", async () => {
    const threadId = await newThread();
    const outcome = await finishWith(threadId, {
      outcome: "blocked",
      errorKind: "not_configured",
      acted: false,
      actedTools: [],
    });
    expect(outcome).toBe("escalated");
    expect(retries()).toHaveLength(0);
    expect(threadRow(threadId).attention).toBe("needs-you");
    expect(eventTexts().at(-1)).toContain(
      "Couldn't reply: The orchestrator is not configured"
    );
    expect(await pendingKinds(threadId)).toEqual(["thread-created"]);
  });

  test("a turn that delegated before failing consumes its events and is told so", async () => {
    const threadId = await newThread();
    await finishWith(threadId, failed("model_timeout", ["delegate", "wait"]));
    // The brief that led to the delegation is consumed: the retry reads only
    // the interruption, so it doesn't delegate a second time.
    const queued = await pending(threadId);
    expect(queued.map((event) => event.kind)).toEqual(["turn-interrupted"]);
    expect(queued[0]?.text).toBe(
      "Your last turn was cut off after these actions: delegate, wait. Read the thread state, finish what is left, and do not repeat them."
    );
    expect(eventTexts().at(-1)).toBe(
      "The model did not answer in time; retrying in 20 seconds."
    );
    await runRetry(retries().at(-1));
    expect(turns()).toHaveLength(2);
  });

  test("a successful turn clears the retry fields", async () => {
    const threadId = await newThread();
    await finishWith(threadId, failed("server"));
    await runRetry(retries().at(-1));
    expect(stateOf(threadId).retryAttempt).toBe(1);
    expect(await finishWith(threadId, DONE)).toBe("idle");
    const state = stateOf(threadId);
    expect(state.retryAttempt).toBeUndefined();
    expect(state.retryKind).toBeUndefined();
    expect(state.retryAt).toBeUndefined();
    expect(await pendingKinds(threadId)).toEqual([]);
  });

  test("the watchdog's restart queues a turn-interrupted event", async () => {
    const threadId = await newThread();
    const [job] = turns();
    at(10 * 60 * 1000);
    await run(orchestratorWake.recover, job?.args);
    expect(turns()).toHaveLength(2);
    expect(await pendingKinds(threadId)).toEqual([
      "thread-created",
      "turn-interrupted",
    ]);
  });
  test("on the app's next start, a turn that died with it is replaced at once", async () => {
    const threadId = await newThread();
    expect(turns()).toHaveLength(1);
    const before = process.env.HANDOFF_STARTED_AT;
    try {
      // Restarted a minute later: far from the watchdog's 6 minutes.
      at(60 * 1000);
      process.env.HANDOFF_STARTED_AT = String(Date.now() - 1000);
      expect(await run(orchestratorWake.recoverAfterRestart)).toBe(1);
      expect(turns()).toHaveLength(2);
      expect(await pendingKinds(threadId)).toEqual([
        "thread-created",
        "turn-interrupted",
      ]);
      // The new turn started after the restart: a second pass leaves it.
      expect(await run(orchestratorWake.recoverAfterRestart)).toBe(0);
      expect(turns()).toHaveLength(2);
    } finally {
      if (before === undefined) {
        delete process.env.HANDOFF_STARTED_AT;
      } else {
        process.env.HANDOFF_STARTED_AT = before;
      }
    }
  });
});

describe("a turn cut off mid-work goes on, within bounds", () => {
  const CUT: Result & { continued: true } = {
    outcome: "done",
    acted: true,
    actedTools: ["browser_navigate"],
    continued: true,
  };

  test("the next turn starts at once with a turn-continue event, shown from its start", async () => {
    const threadId = await newThread();
    expect(await finishWith(threadId, CUT)).toBe("rescheduled");
    expect(turns()).toHaveLength(2);
    const queued = await pending(threadId);
    expect(queued.map((event) => event.kind)).toEqual(["turn-continue"]);
    expect(queued[0]?.text).toBe(orchestratorWake.CONTINUE_TEXT);
    expect(stateOf(threadId).running).toBe(true);
    expect(
      (stateOf(threadId) as State & { continued?: number }).continued
    ).toBe(1);
    expect(turnShowsAtStart(["turn-continue"])).toBe(true);
  });

  test("past MAX_CONTINUED_TURNS the work pauses with a note and Try again", async () => {
    const threadId = await newThread();
    for (let turn = 0; turn < MAX_CONTINUED_TURNS; turn += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: one turn after another.
      expect(await finishWith(threadId, CUT)).toBe("rescheduled");
    }
    expect(await finishWith(threadId, CUT)).toBe("escalated");
    expect(turns()).toHaveLength(MAX_CONTINUED_TURNS + 1);
    expect(eventTexts().at(-1)).toBe(
      `Couldn't reply: ${turnFailureText("unfinished")}. Reply here to try again.`
    );
    const state = stateOf(threadId) as State & { continued?: number };
    expect(state.running).toBe(false);
    // The continue event stays queued: Try again goes on from there.
    expect(await pendingKinds(threadId)).toEqual(["turn-continue"]);
    expect(state.continued).toBeUndefined();
  });

  test("a turn that ends on its own clears the chain", async () => {
    const threadId = await newThread();
    await finishWith(threadId, CUT);
    expect(await finishWith(threadId, DONE)).toBe("idle");
    expect(
      (stateOf(threadId) as State & { continued?: number }).continued
    ).toBeUndefined();
  });

  test("a turn that keeps dying is not started over silently forever", async () => {
    const threadId = await newThread();
    for (let dead = 1; dead <= MAX_DEAD_TURNS; dead += 1) {
      const job = turns().at(-1);
      at(dead * 10 * 60 * 1000);
      // biome-ignore lint/performance/noAwaitInLoops: one watchdog after another.
      await run(orchestratorWake.recover, job?.args);
      expect(turns()).toHaveLength(dead + 1);
    }
    const last = turns().at(-1);
    at((MAX_DEAD_TURNS + 1) * 10 * 60 * 1000);
    await run(orchestratorWake.recover, last?.args);
    expect(turns()).toHaveLength(MAX_DEAD_TURNS + 1);
    expect(eventTexts().at(-1)).toBe(
      `Couldn't reply: ${turnFailureText("no_progress")}. Reply here to try again.`
    );
    expect(stateOf(threadId).running).toBe(false);
    expect((await pendingKinds(threadId)).length).toBeGreaterThan(0);
  });
});

describe("turn outcomes", () => {
  test("an idle lead turn with prose answers a person; on a report it fails", () => {
    expect(idleLeadOutcome("Yes, it's fixed.", ["human-message"])).toBe("post");
    expect(idleLeadOutcome("  ", ["human-message"])).toBe("retry");
    expect(idleLeadOutcome("All good.", ["worker-finished"])).toBe("retry");
  });

  test("a turn whose model said nothing names why, never 'did nothing'", () => {
    // Thinking used the whole output cap: retrying the same can't help.
    expect(emptyTurnKind("length")).toBe("output_limit");
    expect(emptyTurnKind("content-filter")).toBe("refused");
    expect(emptyTurnKind("stop")).toBe("empty_reply");
    expect(emptyTurnKind(undefined)).toBe("empty_reply");
    const text = (kind: string) => turnFailureText(kind, true);
    expect(text("empty_reply")).toBe("The model sent back an empty reply");
    expect(text("output_limit")).toContain("output limit");
    expect(BLOCKED_FAILURES.has("output_limit")).toBe(true);
    expect(BLOCKED_FAILURES.has("empty_reply")).toBe(false);
  });

  test("subscription failures say what to do, and the ones a retry can't fix stop", () => {
    const text = (kind: string) => turnFailureText(kind, true);
    expect(text("auth")).toContain("sign in again under Settings");
    expect(text("model_unavailable")).toContain("isn't available");
    expect(text("usage_limit")).toContain("usage limit");
    expect(text("refused")).toBe("The model declined to answer this request");
    for (const kind of [
      "auth",
      "model_unavailable",
      "usage_limit",
      "refused",
      "rejected",
    ]) {
      expect(BLOCKED_FAILURES.has(kind)).toBe(true);
    }
  });

  test("the gateway's model fallback note is read from the steps", () => {
    const step = (headers?: Record<string, string>) =>
      ({ response: { headers } }) as never;
    expect(modelFallbackNote([step(), step({})])).toBeUndefined();
    expect(
      modelFallbackNote([
        step({ "x-handoff-model-fallback": "a isn't available; using b" }),
      ])
    ).toBe("a isn't available; using b");
  });

  test("an idle reply keeps its Markdown, so it matches the draft that streamed", () => {
    const reply = "Sure:\n\n- **one**\n- two\n\nDone.";
    // The streamed draft is the trimmed text (orchestratorLive.shownDraft).
    expect(idleReplyText(`  ${reply}\n`, true)).toBe(reply);
    expect(idleReplyText("Fixed.\nIt builds now.", false)).toBe(
      "Fixed.\nIt builds now."
    );
    // Only a reply over the cap is cut down.
    const long = `${"A sentence that goes on. ".repeat(40)}\n\nEnd.`;
    expect(idleReplyText(long, false).length).toBeLessThanOrEqual(280);
  });

  test("failures are attributed to where they arose", () => {
    const where = { fromModel: false, inTool: false, timedOut: null };
    expect(
      turnFailureKind(new Error("orchestrator turn timeout"), {
        ...where,
        timedOut: "turn",
      })
    ).toBe("model_timeout");
    // The model went silent mid-turn: stalled, a person tries again.
    expect(
      turnFailureKind(new Error("orchestrator silent timeout"), {
        ...where,
        timedOut: "silent",
      })
    ).toBe("stalled");
    expect(
      turnFailureKind(new Error("orchestrator turn timeout"), {
        ...where,
        timedOut: "turn",
        inTool: true,
      })
    ).toBe("backend");
    expect(
      turnFailureKind(
        Object.assign(new Error("Too Many"), { statusCode: 429 }),
        where
      )
    ).toBe("rate_limit");
    expect(
      turnFailureKind(
        Object.assign(new Error("nope"), { statusCode: 401 }),
        where
      )
    ).toBe("auth");
    expect(
      causeOfThrown(new Error("[Request ID: abc] Server Error\nUncaught Error"))
    ).toBe("backend");
    expect(causeOfThrown(new TypeError("x is undefined"))).toBe("internal");
  });

  test("read-only tools don't count as acting", () => {
    const turn = newTurnState();
    turn.toolCalls.push("thread_state", "read_thread", "wait");
    expect(actedToolsOf(turn)).toEqual([]);
    turn.toolCalls.push("delegate", "post_message", "delegate");
    expect(actedToolsOf(turn)).toEqual(["delegate", "post_message"]);
  });

  test("a turn from before the desktop app last started is stale at once", () => {
    const now = 1_000_000_000;
    const state = { running: true, pendingWakes: 0, turnStartedAt: now - 1000 };
    const before = process.env.HANDOFF_STARTED_AT;
    try {
      delete process.env.HANDOFF_STARTED_AT;
      expect(orchestratorWake.isStaleState(state, now)).toBe(false);
      process.env.HANDOFF_STARTED_AT = String(now - 500);
      expect(orchestratorWake.isStaleState(state, now)).toBe(true);
      expect(
        orchestratorWake.isStaleState(
          { ...state, turnStartedAt: now - 100 },
          now
        )
      ).toBe(false);
      expect(
        orchestratorWake.isStaleState({ ...state, running: false }, now)
      ).toBe(false);
    } finally {
      if (before === undefined) {
        delete process.env.HANDOFF_STARTED_AT;
      } else {
        process.env.HANDOFF_STARTED_AT = before;
      }
    }
  });

  test("a reply posted as plain text counts as acting", () => {
    const turn = newTurnState();
    turn.toolCalls.push("wait");
    turn.posted = 1;
    expect(actedToolsOf(turn)).toEqual(["post_message"]);
  });
});

describe("refused calls", () => {
  const refusing = (calls: { count: number }) =>
    ({
      merge_pull_request: {
        execute: () => {
          calls.count += 1;
          return Promise.resolve({ ok: false, error: "CI is failing." });
        },
      },
      wait: {
        execute: () => {
          calls.count += 1;
          return Promise.resolve({ ok: false, error: "Nothing will wake it." });
        },
      },
    }) as unknown as ToolSet;
  const call = async (tools: ToolSet, name: string) => {
    const execute = tools[name]?.execute as
      | ((input: unknown, options: unknown) => unknown)
      | undefined;
    if (!execute) {
      throw new Error(`no tool ${name}`);
    }
    return await execute({}, {});
  };

  test("the third identical refused call is not run", async () => {
    const turn = newTurnState();
    const calls = { count: 0 };
    const tools = guardRefusals(refusing(calls), turn);
    await call(tools, "merge_pull_request");
    await call(tools, "merge_pull_request");
    const third = await call(tools, "merge_pull_request");
    expect(calls.count).toBe(2);
    expect(third).toEqual({
      ok: false,
      error: repeatedRefusal("CI is failing."),
    });
    expect(repeatedRefusal("CI is failing.")).toStartWith(
      "Already refused twice this turn: CI is failing. Stop calling it."
    );
    expect(turn.lastRefusal).toBe("CI is failing.");
    expect(turn.toolsRunning).toBe(0);
  });

  test("the forced last step can still run wait", async () => {
    const turn = newTurnState();
    const calls = { count: 0 };
    const tools = guardRefusals(refusing(calls), turn);
    await call(tools, "wait");
    await call(tools, "wait");
    await call(tools, "wait");
    expect(calls.count).toBe(2);
    turn.finalStep = true;
    await call(tools, "wait");
    expect(calls.count).toBe(3);
  });

  test("a turn eaten by refusals leaves a Blocked: line and flags the stall sweep", async () => {
    const threadId = await newThread();
    await run(orchestratorContext.postBlockedStatus, {
      threadId,
      refusal: `CI is failing on PR #3 (web:lint). ${"x".repeat(400)}`,
    });
    const line = eventTexts().at(-1) ?? "";
    expect(line).toStartWith("Blocked: CI is failing on PR #3 (web:lint).");
    expect(line.length).toBeLessThanOrEqual("Blocked: ".length + 240);
    expect(threadRow(threadId).stall).toEqual({ level: 1, at: T0, count: 0 });
  });
});
