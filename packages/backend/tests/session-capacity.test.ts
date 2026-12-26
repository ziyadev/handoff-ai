import { beforeEach, describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import type { Doc } from "../convex/_generated/dataModel";
import type { MutationCtx } from "../convex/_generated/server";
import {
  admit,
  DEFAULT_MAX_CONCURRENT,
  drain,
  drainOrg,
  LIMIT_BACKOFF_MS,
  onUsageLimit,
  QUEUE_MAX_WAIT_MS,
  RESUME_STAGGER_MS,
  release,
  resumeAfterLimit,
  resumeNext,
} from "../convex/sessionCapacity";
import { restartAfterUsageLimit } from "../convex/sessions";
import { FakeDb } from "./fake-db";

// Run slots per workspace and harness (sessionCapacity.ts): the concurrency
// cap and its queue, and the restart after a usage limit resets. Handlers
// run against an in-memory db with rows seeded directly; scheduled
// functions are recorded, not run.

const ORG = "org_1";
const HARNESS = "claude-code";
const MINUTE = 60_000;

type Row = Record<string, unknown> & { _id: string };
type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;

let db: FakeDb;
let ctx: MutationCtx;
let scheduled: { args: Record<string, unknown>; ms: number; name: string }[];

beforeEach(() => {
  db = new FakeDb();
  scheduled = [];
  ctx = {
    db,
    scheduler: {
      runAfter: (ms: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({ name: getFunctionName(ref as never), args, ms });
        return Promise.resolve("job");
      },
    },
  } as unknown as MutationCtx;
});

const run = async (fn: unknown, args: unknown = {}) =>
  await (fn as { _handler: Handler })._handler(ctx, args);

const rows = (table: string) => db.rows(table) as Row[];
const row = (table: string, id: string) => {
  const found = rows(table).find((item) => item._id === id);
  if (!found) {
    throw new Error(`missing ${table} ${id}`);
  }
  return found;
};
const named = (name: string) => scheduled.filter((job) => job.name === name);
const statusEvents = (threadId: string) =>
  rows("threadActivities").filter(
    (item) => item.threadId === threadId && item.kind === "status"
  );

const seedThread = async (fields: Record<string, unknown> = {}) =>
  await db.insert("threads", {
    organizationId: ORG,
    number: 1,
    title: "Checkout fails",
    status: "progress",
    costUsd: 0,
    budgetLimitUsd: 10,
    createdAt: 1,
    updatedAt: 1,
    ...fields,
  });

let agentCounter = 0;

/** A session (and its agent) on `threadId`; a fresh thread by default. */
const seedSession = async (
  fields: Record<string, unknown> = {},
  threadId?: string
) => {
  agentCounter += 1;
  const thread = threadId ?? (await seedThread());
  const agentKey =
    (fields.agentKey as string | undefined) ?? `fixer-${agentCounter}`;
  const now = Date.now();
  const id = await db.insert("sessions", {
    organizationId: ORG,
    threadId: thread,
    agentKey,
    roleId: "agentRoles:1",
    harnessId: HARNESS,
    modelId: "claude-sonnet-5-5",
    task: "Fix the bug.",
    state: "starting",
    driver: { kind: "agent" },
    costUsd: 0,
    startedAt: now,
    updatedAt: now,
    ...fields,
  });
  if (
    !rows("threadAgents").some(
      (agent) => agent.threadId === thread && agent.key === agentKey
    )
  ) {
    await db.insert("threadAgents", {
      threadId: thread,
      key: agentKey,
      kind: "worker",
      status: "working",
      costUsd: 0,
      sessionId: id,
    });
  }
  return { id, threadId: thread };
};

const sessionDoc = (id: string) =>
  row("sessions", id) as unknown as Doc<"sessions">;

const seedRunning = async (
  count: number,
  fields: Record<string, unknown> = {}
) => {
  for (let index = 0; index < count; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: rows in insertion order.
    await seedSession({
      state: "running",
      runAsUserId: "workspace",
      ...fields,
    });
  }
};

const seedCapacity = async (fields: Record<string, unknown>) =>
  await db.insert("harnessCapacity", {
    organizationId: ORG,
    harnessId: HARNESS,
    ...fields,
  });

describe("concurrency cap", () => {
  test("a fifth session queues once, with one status event", async () => {
    expect(DEFAULT_MAX_CONCURRENT).toBe(4);
    await seedRunning(4);
    const { id, threadId } = await seedSession();
    expect(await admit(ctx, sessionDoc(id))).toBe("queued");
    const { queuedAt } = row("sessions", id);
    expect(row("sessions", id)).toMatchObject({ queueReason: "concurrency" });
    expect(queuedAt).toBeNumber();
    const events = statusEvents(threadId);
    expect(events).toHaveLength(1);
    expect(events[0]?.text).toBe(
      "Queued: 4 runs ahead on this workspace's plan"
    );
    const agent = rows("threadAgents").find((item) => item.sessionId === id);
    expect(agent?.activity).toBe(
      "Queued: 4 runs ahead on this workspace's plan"
    );

    expect(await admit(ctx, sessionDoc(id))).toBe("queued");
    expect(statusEvents(threadId)).toHaveLength(1);
    expect(row("sessions", id).queuedAt).toBe(queuedAt);
  });

  test("a claimed session's retried start runs without a second slot", async () => {
    await seedRunning(3);
    const { id } = await seedSession({ runAsUserId: "workspace" });
    expect(await admit(ctx, sessionDoc(id))).toBe("run");
    expect(await admit(ctx, sessionDoc(id))).toBe("run");
    const fifth = await seedSession();
    expect(await admit(ctx, sessionDoc(fifth.id))).toBe("queued");
  });

  test("starting sessions not yet claimed hold no slot", async () => {
    await seedRunning(3);
    await seedSession();
    const { id } = await seedSession();
    expect(await admit(ctx, sessionDoc(id))).toBe("run");
  });

  test("release drains the oldest queued session", async () => {
    await seedRunning(4);
    const older = await seedSession();
    const newer = await seedSession();
    await admit(ctx, sessionDoc(older.id));
    await db.patch("sessions", older.id, { queuedAt: 1000 });
    await admit(ctx, sessionDoc(newer.id));
    const done = rows("sessions").find((item) => item.state === "running");
    if (!done) {
      throw new Error("no running session");
    }
    await db.patch("sessions", done._id, { state: "waiting" });

    await release(ctx, sessionDoc(done._id));
    expect(named("sessionCapacity:drainOrg")).toEqual([
      {
        name: "sessionCapacity:drainOrg",
        args: { organizationId: ORG, harnessId: HARNESS },
        ms: 0,
      },
    ]);
    await run(drainOrg, { organizationId: ORG, harnessId: HARNESS });
    expect(named("threadRuns:startSessionRun").map((job) => job.args)).toEqual([
      { sessionId: older.id },
    ]);
    expect(row("sessions", older.id).queuedAt).toBeUndefined();
    expect(row("sessions", newer.id).queuedAt).toBeNumber();

    // The picked session holds its slot until it is claimed.
    const late = await seedSession();
    expect(await admit(ctx, sessionDoc(late.id))).toBe("queued");
    await run(drainOrg, { organizationId: ORG, harnessId: HARNESS });
    expect(named("threadRuns:startSessionRun")).toHaveLength(1);
    // Its own claim runs and clears the queue fields.
    expect(await admit(ctx, sessionDoc(older.id))).toBe("run");
    expect(row("sessions", older.id).queueReason).toBeUndefined();
  });

  test("an urgent thread's session goes first; closed threads are skipped", async () => {
    await seedRunning(2);
    const old = await seedSession({ queuedAt: 1, queueReason: "concurrency" });
    const closedThread = await seedThread({ status: "done", closedAt: 1 });
    const closed = await seedSession(
      { queuedAt: 0, queueReason: "concurrency" },
      closedThread
    );
    const urgentThread = await seedThread({ priority: "urgent" });
    const urgent = await seedSession(
      { queuedAt: 5, queueReason: "concurrency" },
      urgentThread
    );
    const later = await seedSession({
      queuedAt: 9,
      queueReason: "concurrency",
    });
    await run(drainOrg, { organizationId: ORG, harnessId: HARNESS });
    expect(
      named("threadRuns:startSessionRun").map((job) => job.args.sessionId)
    ).toEqual([urgent.id, old.id]);
    expect(row("sessions", closed.id).queuedAt).toBe(0);
    expect(row("sessions", later.id).queuedAt).toBe(9);
  });

  test("another harness is counted separately", async () => {
    await seedRunning(4);
    const { id } = await seedSession({ harnessId: "codex" });
    expect(await admit(ctx, sessionDoc(id))).toBe("run");
  });

  test("maxConcurrent on the capacity row overrides the default", async () => {
    await seedCapacity({ maxConcurrent: 2 });
    await seedRunning(2);
    const queued = await seedSession();
    expect(await admit(ctx, sessionDoc(queued.id))).toBe("queued");
    await db.patch("harnessCapacity", rows("harnessCapacity")[0]?._id ?? "", {
      maxConcurrent: 6,
    });
    await seedRunning(2);
    const next = await seedSession();
    expect(await admit(ctx, sessionDoc(next.id))).toBe("run");
  });

  test("a usage limit queues every start and drains nothing", async () => {
    await seedCapacity({ limitedUntil: Date.now() + 30 * MINUTE });
    const { id, threadId } = await seedSession();
    expect(await admit(ctx, sessionDoc(id))).toBe("queued");
    expect(row("sessions", id).queueReason).toBe("usage_limit");
    expect(statusEvents(threadId)[0]?.text).toBe(
      "Queued until the usage limit resets"
    );
    await run(drainOrg, { organizationId: ORG, harnessId: HARNESS });
    expect(named("threadRuns:startSessionRun")).toEqual([]);
  });
});

describe("drain (cron)", () => {
  test("fails sessions queued over 6 hours and drains each workspace once", async () => {
    const now = Date.now();
    const stale = await seedSession({
      queuedAt: now - QUEUE_MAX_WAIT_MS - MINUTE,
      queueReason: "concurrency",
    });
    await seedSession({ queuedAt: now - MINUTE, queueReason: "concurrency" });
    await seedSession({ queuedAt: now, queueReason: "concurrency" });
    await seedSession();
    await run(drain);
    expect(
      named("threadRuns:recordStartFailure").map((job) => job.args)
    ).toEqual([
      {
        sessionId: stale.id,
        error: "Waited 6 hours in the queue and never started.",
      },
    ]);
    expect(row("sessions", stale.id).queuedAt).toBeUndefined();
    expect(named("sessionCapacity:drainOrg").map((job) => job.args)).toEqual([
      { organizationId: ORG, harnessId: HARNESS },
    ]);
  });

  test("a usage-limit session waits out a multi-day limit, then 6 hours from its reset", async () => {
    const now = Date.now();
    const limitedUntil = now + 3 * 24 * 60 * MINUTE;
    await seedCapacity({
      limitedUntil,
      limitHitAt: now - 2 * 24 * 60 * MINUTE,
    });
    const waiting = await seedSession({
      queuedAt: now - 2 * 24 * 60 * MINUTE,
      queueReason: "usage_limit",
      updatedAt: now - 2 * 24 * 60 * MINUTE,
    });
    const crowded = await seedSession({
      queuedAt: now - QUEUE_MAX_WAIT_MS - MINUTE,
      queueReason: "concurrency",
    });
    await run(drain);
    expect(
      named("threadRuns:recordStartFailure").map((job) => job.args.sessionId)
    ).toEqual([crowded.id]);
    expect(row("sessions", waiting.id).queuedAt).toBeNumber();

    // The limit lifts: the queued session's wait starts over, order kept.
    scheduled = [];
    await run(resumeAfterLimit, {
      organizationId: ORG,
      harnessId: HARNESS,
      limitedUntil,
    });
    expect(row("sessions", waiting.id)).toMatchObject({
      queuedAt: now - 2 * 24 * 60 * MINUTE,
    });
    expect(
      row("sessions", waiting.id).updatedAt as number
    ).toBeGreaterThanOrEqual(now);
    scheduled = [];
    await run(drain);
    expect(named("threadRuns:recordStartFailure")).toEqual([]);

    // Six hours after the reset it gives up like any queued run.
    await db.patch("sessions", waiting.id, {
      updatedAt: Date.now() - QUEUE_MAX_WAIT_MS - MINUTE,
    });
    scheduled = [];
    await run(drain);
    expect(
      named("threadRuns:recordStartFailure").map((job) => job.args.sessionId)
    ).toEqual([waiting.id]);
  });
});

/**
 * Runs `admit` with a db that counts the running sessions it reads: each
 * one's progress writes would conflict with the claim (OCC retries).
 */
const otherSessionsReadBy = async (session: Doc<"sessions">) => {
  let read = 0;
  const counting = new Proxy(db, {
    get(target, key) {
      if (key === "query") {
        return (table: string) => {
          const builder = target.query(table) as unknown as Record<
            string,
            (...args: unknown[]) => unknown
          >;
          if (table !== "sessions") {
            return builder;
          }
          const wrap = (
            inner: Record<string, (...args: unknown[]) => unknown>
          ) =>
            new Proxy(inner, {
              get(innerTarget, name) {
                const fn = innerTarget[name as string];
                if (typeof fn !== "function") {
                  return fn;
                }
                return (...args: unknown[]) => {
                  const result = fn.apply(innerTarget, args);
                  if (result instanceof Promise) {
                    return result.then((found) => {
                      const docs = Array.isArray(found) ? found : [found];
                      read += docs.filter(
                        (doc) =>
                          doc &&
                          (doc as Row)._id !== session._id &&
                          (doc as Row).state === "running"
                      ).length;
                      return found;
                    });
                  }
                  return typeof result === "object" && result !== null
                    ? wrap(
                        result as Record<
                          string,
                          (...args: unknown[]) => unknown
                        >
                      )
                    : result;
                };
              },
            });
          return wrap(builder);
        };
      }
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const verdict = await admit(
    { ...ctx, db: counting } as unknown as MutationCtx,
    session
  );
  return { read, verdict };
};

const sync = async () =>
  await run(drainOrg, { organizationId: ORG, harnessId: HARNESS });

describe("run slots", () => {
  test("once synced, a claim reads no other session (before: every running one)", async () => {
    await seedRunning(3);
    const unsynced = await seedSession();
    const before = await otherSessionsReadBy(sessionDoc(unsynced.id));
    expect(before).toEqual({ read: 3, verdict: "run" });

    await db.delete("runSlots", rows("runSlots")[0]?._id ?? "");
    await db.patch("sessions", unsynced.id, { runAsUserId: "workspace" });
    await sync();
    expect(rows("runSlots")).toHaveLength(4);
    expect(rows("harnessCapacity")[0]?.slotsSyncedAt).toBeNumber();
    const late = await seedSession();
    const after = await otherSessionsReadBy(sessionDoc(late.id));
    expect(after.read).toBe(0);
    expect(after.verdict).toBe("queued");
  });

  test("the cap holds across many back-to-back claims", async () => {
    await sync();
    const sessions = await Promise.all(
      Array.from({ length: 10 }, () => seedSession())
    );
    const verdicts: string[] = [];
    for (const { id } of sessions) {
      // biome-ignore lint/performance/noAwaitInLoops: claims commit one by one, as conflicting transactions do.
      const { read, verdict } = await otherSessionsReadBy(sessionDoc(id));
      expect(read).toBe(0);
      verdicts.push(verdict);
      if (verdict === "run") {
        await db.patch("sessions", id, { runAsUserId: "workspace" });
      }
    }
    expect(verdicts.filter((verdict) => verdict === "run")).toHaveLength(4);
    expect(rows("runSlots")).toHaveLength(4);

    // One finishes: its slot goes, and the drain hands it to the oldest queued.
    const done = sessions[0]?.id ?? "";
    await db.patch("sessions", done, { state: "waiting" });
    await release(ctx, sessionDoc(done));
    expect(rows("runSlots")).toHaveLength(3);
    scheduled = [];
    await sync();
    expect(named("threadRuns:startSessionRun").map((job) => job.args)).toEqual([
      { sessionId: sessions[4]?.id },
    ]);
    expect(rows("runSlots")).toHaveLength(4);
    // The picked session's own claim takes no second slot.
    expect(await admit(ctx, sessionDoc(sessions[4]?.id ?? ""))).toBe("run");
    expect(rows("runSlots")).toHaveLength(4);
  });

  test("the drain frees slots of sessions that left running without release", async () => {
    await seedRunning(4);
    await sync();
    const queued = await seedSession();
    expect(await admit(ctx, sessionDoc(queued.id))).toBe("queued");
    const suspended = rows("sessions").find((item) => item.state === "running");
    await db.patch("sessions", suspended?._id ?? "", { state: "suspended" });
    scheduled = [];
    await sync();
    expect(
      rows("runSlots").some((slot) => slot.sessionId === suspended?._id)
    ).toBe(false);
    expect(named("threadRuns:startSessionRun").map((job) => job.args)).toEqual([
      { sessionId: queued.id },
    ]);
  });
});

describe("usage limit", () => {
  const capacity = () => rows("harnessCapacity")[0] ?? {};

  test("a known reset time schedules one resume, once", async () => {
    const { id } = await seedSession({ state: "failed" });
    const resetsAt = Date.now() + 90 * MINUTE;
    await onUsageLimit(ctx, sessionDoc(id), resetsAt);
    await onUsageLimit(ctx, sessionDoc(id), resetsAt);
    const jobs = named("sessionCapacity:resumeAfterLimit");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.args).toEqual({
      organizationId: ORG,
      harnessId: HARNESS,
      limitedUntil: resetsAt,
    });
    expect(jobs[0]?.ms).toBeGreaterThan(90 * MINUTE);
    expect(capacity()).toMatchObject({ limitedUntil: resetsAt });
    expect(capacity().limitHitAt).toBeNumber();
  });

  test("without a reset time the back-off grows per probe", async () => {
    const { id } = await seedSession({ state: "failed" });
    const before = Date.now();
    await onUsageLimit(ctx, sessionDoc(id), undefined);
    const first = capacity().limitedUntil as number;
    expect(first - before).toBeGreaterThanOrEqual(LIMIT_BACKOFF_MS[0] ?? 0);
    expect(first - before).toBeLessThan((LIMIT_BACKOFF_MS[0] ?? 0) + MINUTE);
    expect(capacity().probeAttempt).toBe(1);
    // Other sessions hitting it meanwhile keep the same time.
    await onUsageLimit(ctx, sessionDoc(id), undefined);
    expect(capacity()).toMatchObject({ limitedUntil: first, probeAttempt: 1 });
    expect(named("sessionCapacity:resumeAfterLimit")).toHaveLength(1);
    // The probe after the reset hits it again: twice as long.
    await db.patch("harnessCapacity", capacity()._id as string, {
      limitedUntil: undefined,
    });
    await onUsageLimit(ctx, sessionDoc(id), undefined);
    const second = (capacity().limitedUntil as number) - Date.now();
    expect(second).toBeGreaterThan((LIMIT_BACKOFF_MS[1] ?? 0) - MINUTE);
    expect(capacity().probeAttempt).toBe(2);
    expect(named("sessionCapacity:resumeAfterLimit")).toHaveLength(2);
  });

  const stopped = async (
    fields: Record<string, unknown> = {},
    threadId?: string
  ) =>
    await seedSession(
      {
        state: "failed",
        errorCode: "usage_limit",
        endReason: "failed",
        endedAt: 2000,
        runnerName: "runner",
        runAsUserId: "workspace",
        ...fields,
      },
      threadId
    );

  test("resumeAfterLimit restarts a canary now and staggers the rest", async () => {
    const limitedUntil = 5000;
    await seedCapacity({ limitedUntil, limitHitAt: 1000, probeAttempt: 1 });
    const oldest = await stopped({ startedAt: 10 });
    const middle = await stopped({ startedAt: 20 });
    const newest = await stopped({ startedAt: 30 });
    // Before the hit, another harness, a closed thread, a superseded one.
    await stopped({ startedAt: 40, endedAt: 500 });
    await stopped({ startedAt: 41, harnessId: "codex" });
    const closedThread = await seedThread({ status: "cancelled", closedAt: 1 });
    await stopped({ startedAt: 42 }, closedThread);
    const superseded = await stopped({ startedAt: 43, agentKey: "fixer-x" });
    await seedSession(
      { state: "running", agentKey: "fixer-x", startedAt: 44 },
      superseded.threadId
    );

    await run(resumeAfterLimit, {
      organizationId: ORG,
      harnessId: HARNESS,
      limitedUntil: 4000,
    });
    expect(scheduled).toEqual([]);

    await run(resumeAfterLimit, {
      organizationId: ORG,
      harnessId: HARNESS,
      limitedUntil,
    });
    expect(capacity().limitedUntil).toBeUndefined();
    expect(
      named("sessions:restartAfterUsageLimit").map((job) => job.args)
    ).toEqual([{ sessionId: newest.id }]);
    const next = named("sessionCapacity:resumeNext");
    expect(next).toHaveLength(1);
    expect(next[0]?.ms).toBe(RESUME_STAGGER_MS);
    expect(next[0]?.args.sessionIds).toEqual([middle.id, oldest.id]);
    expect(statusEvents(newest.threadId).map((item) => item.text)).toEqual([
      `usage limit reset; restarting @${row("sessions", newest.id).agentKey}`,
    ]);
  });

  test("resumeNext stops on a new limit, else restarts in turn and finally drains", async () => {
    const a = await stopped();
    const b = await stopped();
    const capacityId = await seedCapacity({
      limitedUntil: Date.now() + 30 * MINUTE,
      limitHitAt: 1000,
      probeAttempt: 2,
    });
    const args = {
      organizationId: ORG,
      harnessId: HARNESS,
      sessionIds: [a.id, b.id],
    };
    await run(resumeNext, args);
    expect(scheduled).toEqual([]);

    await db.patch("harnessCapacity", capacityId, { limitedUntil: undefined });
    await run(resumeNext, args);
    expect(
      named("sessions:restartAfterUsageLimit").map((job) => job.args)
    ).toEqual([{ sessionId: a.id }]);
    expect(named("sessionCapacity:resumeNext")[0]?.args.sessionIds).toEqual([
      b.id,
    ]);

    scheduled = [];
    await run(resumeNext, { ...args, sessionIds: [] });
    expect(capacity().limitHitAt).toBeUndefined();
    expect(capacity().probeAttempt).toBeUndefined();
    expect(named("sessionCapacity:drainOrg")).toHaveLength(1);
  });

  test("restartAfterUsageLimit reopens the session and sends the resume turn", async () => {
    const { id, threadId } = await stopped();
    await run(restartAfterUsageLimit, { sessionId: id });
    expect(row("sessions", id)).toMatchObject({ state: "running" });
    expect(row("sessions", id).errorCode).toBeUndefined();
    const message = named("threadRuns:messageRun")[0]?.args;
    expect(message?.sessionId).toBe(id);
    expect(message?.text).toContain("The usage limit has reset.");
    expect(statusEvents(threadId).map((item) => item.text)).toContain(
      `restarted @${row("sessions", id).agentKey}'s session`
    );
  });

  test("a session that never started can't be restarted: the thread is told", async () => {
    const { id, threadId } = await stopped({ runnerName: undefined });
    await run(restartAfterUsageLimit, { sessionId: id });
    expect(row("sessions", id).state).toBe("failed");
    expect(named("threadRuns:messageRun")).toEqual([]);
    expect(statusEvents(threadId).map((item) => item.text)).toEqual([
      `couldn't restart @${row("sessions", id).agentKey} after the usage limit reset; delegate again`,
    ]);
  });
});
