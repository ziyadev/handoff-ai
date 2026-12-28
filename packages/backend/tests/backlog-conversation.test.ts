import {
  afterAll,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { getFunctionName } from "convex/server";
import type { ActionCtx } from "../convex/_generated/server";
import { withLeadTurnRow } from "./fake-db";
import {
  ctx,
  db,
  OWNER,
  pending,
  reset,
  row,
  rows,
  run,
  runJob,
  state,
  threads,
} from "./schedule-harness";

// Backlog conversations (backlog-schedule plan, package C): a person's
// message on a thread parked in Backlog wakes the lead for a parked turn
// that reads only the human messages; worker reports, CI and other events
// keep queueing; the planning tools run as the person who asked; parked
// replies never reach an inbox; a `parkedTurn` rate limit caps the turns.

const orchestratorWake = await import("../convex/orchestratorWake");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");
const threadOps = await import("../convex/threadOps");
const threadDispatch = await import("../convex/threadDispatch");
const planning = await import("../convex/threadPlanning");
const parkedModule = await import("../convex/orchestratorParked");
const { buildPlanningTools } = await import("../convex/orchestratorPlanning");
const { buildOrchestratorTools, newTurnState } = await import(
  "../convex/orchestratorTools"
);

const NOW = Date.UTC(2026, 10, 24, 12, 0);
const AFTER_DEBOUNCE_MS = orchestratorWake.HUMAN_WAKE_DEBOUNCE_MS + 100;
const MINUTE = 60_000;
const TURN = "orchestratorRuntime:turn";
const RELEASE = "orchestratorWake:releaseHold";

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const EXTRA: Record<string, Record<string, unknown>> = {
  threadPlanning: planning,
  orchestratorParked: parkedModule,
  orchestratorRuntime,
  threadOps,
};

/** An action ctx over the harness (planning + parked modules included). */
const actionCtx = (() => {
  const call = (ref: unknown, args: unknown) => {
    const [module = "", fn = ""] = getFunctionName(ref as never).split(":");
    const registered = EXTRA[module]?.[fn] as
      | { _handler?: Handler }
      | undefined;
    if (registered?._handler) {
      return registered._handler(ctx, args);
    }
    return (ctx.runMutation as (r: unknown, a: unknown) => Promise<unknown>)(
      ref,
      args
    );
  };
  return { runMutation: call, runQuery: call } as unknown as ActionCtx;
})();

let clock = NOW;
const advance = (ms: number) => {
  clock += ms;
  setSystemTime(new Date(clock));
};

const createBacklog = async () =>
  await run<{ key: string; threadId: string }>(threads.create, {
    title: "Upgrade the SDK",
    brief: "Bump to v5.",
    status: "backlog",
  });

const thread = (id: string) =>
  withLeadTurnRow(db, row("threads", id)) as ReturnType<typeof row> & {
    attention?: string;
    orchestrator: {
      heldUntil?: number;
      lastTurnAt?: number;
      pendingWakes: number;
      running: boolean;
      turnSeq?: number;
    };
    status: string;
  };
const pendingKinds = () =>
  rows("orchestratorEvents")
    .filter((item) => item.consumedAt === undefined)
    .map((item) => item.kind);
const say = async (threadId: string, body: string) =>
  await run<{ wokeOrchestrator: boolean }>(threads.sendMessage, {
    threadId,
    body,
  });
/** The debounce is over: runs the pending hold checks. */
const releaseHolds = async () => {
  advance(AFTER_DEBOUNCE_MS);
  for (const job of pending(RELEASE)) {
    // biome-ignore lint/performance/noAwaitInLoops: one hold per queue.
    await runJob(job);
  }
};
const leadEvents = async (threadId: string) =>
  (
    await run<{
      events: { _id: string; kind: string; payload?: { userId?: string } }[];
    }>(orchestratorRuntime.pendingEvents, { threadId })
  ).events;
const finishTurn = async (threadId: string, consumedIds: string[]) =>
  await run(orchestratorRuntime.finishTurn, {
    threadId,
    turnSeq: thread(threadId).orchestrator.turnSeq,
    consumedIds,
  });

const planningTools = (
  threadId: string,
  requestedBy: string | undefined,
  turn = newTurnState()
) =>
  buildPlanningTools(actionCtx, {
    threadId: threadId as never,
    turn,
    parked: true,
    report: () => undefined,
    ...(requestedBy ? { requestedBy } : {}),
  });
const exec = async (
  tools: Record<string, unknown>,
  name: string,
  input: Record<string, unknown> = {}
) =>
  (await (
    tools[name] as {
      execute: (input: unknown, options: unknown) => Promise<unknown>;
    }
  ).execute(input, {})) as Record<string, unknown>;

beforeEach(() => {
  reset();
  clock = NOW;
  setSystemTime(new Date(clock));
});

afterAll(() => {
  setSystemTime();
});

describe("waking the lead in Backlog", () => {
  test("creating a thread in Backlog wakes nobody", async () => {
    const { threadId } = await createBacklog();
    expect(rows("orchestratorEvents")).toHaveLength(0);
    expect(pending(TURN)).toHaveLength(0);
    expect(pending(RELEASE)).toHaveLength(0);
    expect(thread(threadId).orchestrator.running).toBe(false);
  });

  test("a person's message holds, then starts a parked turn that reads only it", async () => {
    const { threadId } = await createBacklog();
    // A worker report and CI arrived while it was parked: queued, no turn.
    await run(orchestratorWake.wake, { threadId, reason: "worker-finished" });
    await run(orchestratorWake.wake, { threadId, reason: "ci" });
    expect(pending(TURN)).toHaveLength(0);
    expect(pending(RELEASE)).toHaveLength(0);

    const sent = await say(threadId, "Can you make the title clearer?");
    expect(sent.wokeOrchestrator).toBe(true);
    expect(pending(TURN)).toHaveLength(0);
    expect(pending(RELEASE)).toHaveLength(1);

    await releaseHolds();
    expect(pending(TURN)).toHaveLength(1);
    expect(thread(threadId).orchestrator.running).toBe(true);
    const events = await leadEvents(threadId);
    expect(events.map((event) => event.kind)).toEqual(["human-message"]);
    expect(events[0]?.payload?.userId).toBe(OWNER);
    expect(parkedModule.lastRequester(events)).toBe(OWNER);

    await finishTurn(
      threadId,
      events.map((event) => event._id)
    );
    // The rest stays queued; no new turn; the thread didn't "start".
    expect(pendingKinds()).toEqual(["worker-finished", "ci"]);
    expect(thread(threadId).orchestrator).toMatchObject({
      running: false,
      pendingWakes: 2,
    });
    expect(thread(threadId).orchestrator.lastTurnAt).toBeUndefined();
    expect(pending(TURN)).toHaveLength(1);
    expect(thread(threadId).status).toBe("backlog");
  });

  test("an event arriving during the hold keeps it (the message still gets its turn)", async () => {
    const { threadId } = await createBacklog();
    await say(threadId, "Is this still needed?");
    await run(orchestratorWake.wake, { threadId, reason: "ci" });
    expect(thread(threadId).orchestrator.heldUntil).toBeDefined();
    await releaseHolds();
    expect(pending(TURN)).toHaveLength(1);
    expect((await leadEvents(threadId)).map((event) => event.kind)).toEqual([
      "human-message",
    ]);
  });

  test("the parkedTurn limit holds the message until the retry time, without stacking checks", async () => {
    const { threadId } = await createBacklog();
    await say(threadId, "First question.");
    state.rateLimited = true;
    await releaseHolds();
    expect(pending(TURN)).toHaveLength(0);
    expect(thread(threadId).orchestrator).toMatchObject({
      running: false,
      pendingWakes: 1,
      heldUntil: clock + 30_000,
    });
    // The harness limiter answers retryAfter 30 s: one retry check queued.
    const [retry] = pending(RELEASE);
    expect(retry?.at).toBe(clock + 30_000);
    expect(pending(RELEASE)).toHaveLength(1);
    // More messages while limited (devMessage: the harness limiter would
    // refuse sendMessage too): queued, the same single retry check.
    advance(5000);
    for (const body of ["Second question.", "Third."]) {
      // biome-ignore lint/performance/noAwaitInLoops: messages in order.
      await run(threadDispatch.devMessage, { threadId, userId: OWNER, body });
    }
    expect(pending(RELEASE)).toHaveLength(1);
    expect(thread(threadId).orchestrator.pendingWakes).toBe(3);
    expect(pending(TURN)).toHaveLength(0);
    // Retry time: the limiter allows again, so the turn starts.
    state.rateLimited = false;
    advance(25_000);
    await releaseHolds();
    expect(pending(TURN)).toHaveLength(1);
    expect((await leadEvents(threadId)).map((event) => event.kind)).toEqual([
      "human-message",
      "human-message",
      "human-message",
    ]);
  });

  test("60 queued reports can't hide a person's message", async () => {
    const { threadId } = await createBacklog();
    for (let index = 0; index < 60; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: queued in order.
      await run(orchestratorWake.wake, { threadId, reason: "worker-finished" });
    }
    expect(pending(TURN)).toHaveLength(0);
    await say(threadId, "What's the status?");
    await releaseHolds();
    expect(pending(TURN)).toHaveLength(1);
    const events = await leadEvents(threadId);
    expect(events.map((event) => event.kind)).toEqual(["human-message"]);
    await finishTurn(
      threadId,
      events.map((event) => event._id)
    );
    expect(
      pendingKinds().filter((kind) => kind === "worker-finished")
    ).toHaveLength(60);
    expect(pendingKinds()).not.toContain("human-message");
    expect(thread(threadId).orchestrator.running).toBe(false);
  });

  test("a stale parked turn is replaced for the human message; later events queue", async () => {
    const { threadId } = await createBacklog();
    await say(threadId, "Plan it for Monday.");
    await releaseHolds();
    const { turnSeq } = thread(threadId).orchestrator;
    advance(10 * MINUTE);
    await run(orchestratorWake.recover, { threadId, turnSeq });
    expect(thread(threadId).orchestrator.turnSeq).toBe((turnSeq ?? 0) + 1);
    // The replacement turn answers; a CI event after it only queues.
    await finishTurn(
      threadId,
      (await leadEvents(threadId)).map((event) => event._id)
    );
    await run(orchestratorWake.wake, { threadId, reason: "ci" });
    expect(pendingKinds()).toEqual(["ci"]);
    expect(thread(threadId).orchestrator.running).toBe(false);
  });
});

describe("start_thread and the planning tools", () => {
  test("start_thread moves it to Todo as the requester; the next turn is a normal first turn", async () => {
    const { threadId } = await createBacklog();
    await run(orchestratorWake.wake, { threadId, reason: "worker-finished" });
    await say(threadId, "Looks good, start it now.");
    await releaseHolds();
    const events = await leadEvents(threadId);
    const tools = planningTools(threadId, parkedModule.lastRequester(events));
    const started = await exec(tools, "start_thread");
    expect(started).toMatchObject({ ok: true, status: "todo" });
    expect(thread(threadId).status).toBe("todo");
    // Never started before: the first wake, coalesced behind the parked turn.
    expect(pendingKinds()).toContain("thread-created");
    expect(pending(TURN)).toHaveLength(1);

    await finishTurn(
      threadId,
      events.map((event) => event._id)
    );
    expect(pending(TURN)).toHaveLength(2);
    expect(thread(threadId).orchestrator.running).toBe(true);
    // Unparked: the next turn reads everything that queued meanwhile.
    expect(
      (await leadEvents(threadId)).map((event) => event.kind).sort()
    ).toEqual(["thread-created", "worker-finished"]);
    const created = rows("orchestratorEvents").find(
      (item) => item.kind === "thread-created"
    );
    expect(String(created?.text)).toContain(
      "anything discussed while it was parked"
    );
  });

  test("start_thread is refused without a fresh message from the requester", async () => {
    const { threadId } = await createBacklog();
    await say(threadId, "Start it now.");
    const nobody = await exec(
      planningTools(threadId, undefined),
      "start_thread"
    );
    expect(nobody.ok).toBe(false);
    advance(11 * MINUTE);
    const stale = await exec(planningTools(threadId, OWNER), "start_thread");
    expect(stale).toMatchObject({ ok: false });
    expect(String(stale.error)).toContain("nobody asked");
    expect(thread(threadId).status).toBe("backlog");
  });

  test("planning tools record their moves for the action note", async () => {
    const { threadId } = await createBacklog();
    await say(threadId, "Call it 'SDK v5 upgrade' and make it high.");
    const turn = newTurnState();
    const tools = planningTools(threadId, OWNER, turn);
    expect(Object.keys(tools).sort()).toEqual([
      "cancel_scheduled_start",
      "schedule_start",
      "set_priority",
      "start_thread",
      "update_thread",
    ]);
    expect(
      await exec(tools, "update_thread", { title: "SDK v5 upgrade" })
    ).toMatchObject({ ok: true, renamed: true });
    expect(
      await exec(tools, "set_priority", { priority: "high" })
    ).toMatchObject({ ok: true, changed: true });
    expect(turn.toolCalls).toEqual(["update_thread", "set_priority"]);
    expect(turn.actions).toEqual([
      "Renamed the thread.",
      "Set the priority to High.",
    ]);
    expect(thread(threadId).status).toBe("backlog");
  });
});

describe("parked replies", () => {
  test("a parked reply @mentioning people creates no inbox row and no needs-you", async () => {
    const { threadId } = await createBacklog();
    await say(threadId, "Who should own this?");
    const turn = newTurnState();
    const scope = {
      threadId: threadId as never,
      turn,
      describeState: () => Promise.resolve(""),
    };
    const tools = parkedModule.parkedToolset(
      actionCtx,
      scope,
      buildOrchestratorTools(actionCtx, scope)
    );
    const before = rows("inboxItems").length;
    const posted = await exec(tools, "post_message", {
      text: "@sam owns the SDK area; I'd assign it to them when it starts.",
    });
    expect(posted).toEqual({ ok: true, posted: true });
    expect(turn.posted).toBe(1);
    const reply = rows("threadActivities").at(-1);
    expect(reply).toMatchObject({ type: "message" });
    expect(String(reply?.body)).toContain("@sam");
    expect(rows("inboxItems")).toHaveLength(before);
    expect(thread(threadId).attention).not.toBe("needs-you");
    // A second message in the same turn is refused, as usual.
    expect(
      await exec(tools, "post_message", { text: "One more thing." })
    ).toMatchObject({ ok: false });
  });

  test("a normal agent message pings nobody either: its @mention of a person goes", async () => {
    const { threadId } = await createBacklog();
    const before = rows("inboxItems").length;
    await run(threadOps.postMessage, {
      threadId,
      text: "@sam owns the SDK area.",
    });
    expect(rows("inboxItems")).toHaveLength(before);
    expect(rows("threadActivities").at(-1)?.body).toBe(
      "Sam owns the SDK area."
    );
  });

  test("postReply updates the thread's last update and checks the message rules", async () => {
    const { threadId } = await createBacklog();
    await run(parkedModule.postReply, { threadId, text: "Sounds good." });
    expect(
      (thread(threadId) as { lastUpdate?: { text: string } }).lastUpdate?.text
    ).toBe("Sounds good.");
    expect(db.rows("inboxItems")).toHaveLength(0);
    await expect(
      run(parkedModule.postReply, { threadId, text: "x".repeat(300) })
    ).rejects.toThrow();
  });
});
