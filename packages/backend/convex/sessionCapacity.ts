import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { harnessIdValidator } from "./harnessProtocol";
import { postEvent, sessionAgent, setAgentStatus } from "./threadCore";
import { CLOSED_THREAD_STATUSES } from "./threadModel";

// Run slots per workspace and harness (harnessCapacity): every worker
// session of a workspace runs on one subscription. `admit` decides whether
// a starting session runs now or queues (concurrency cap, usage limit),
// `release` frees its slot, `onUsageLimit` backs the harness off until the
// limit resets (then `resumeAfterLimit` restarts the sessions it stopped),
// and `drain` (cron, every minute) starts queued sessions and fails ones
// that waited too long.
//
// A session holds a slot while `running`, or while `starting` and not
// queued once it was claimed (`runAsUserId`) or picked by `drainOrg` (it
// keeps `queueReason` until `admit` lets it run). Follow-up turns to an
// idle session are not gated.
//
// Each slot holder also has a `runSlots` row, so `admit` (every claimed
// run) counts those rows instead of reading the running sessions, which
// their own progress writes keep changing. `release` drops the row and
// drainOrg matches the rows to the sessions (syncSlots), so a session that
// left running another way frees its slot at the next drain.

type HarnessId = Doc<"sessions">["harnessId"];
type QueueReason = NonNullable<Doc<"sessions">["queueReason"]>;

/** Concurrent runs per workspace and harness unless the row overrides it. */
export const DEFAULT_MAX_CONCURRENT = 4;
/** Sessions read per state when counting active runs. */
const STATE_SCAN = 50;
/** Slot rows read when counting runs (as many as the sessions counted). */
const SLOT_SCAN = 2 * STATE_SCAN;
/** `starting` sessions read when draining a workspace's queue. */
const QUEUE_SCAN = 200;
/** `starting` sessions read by the cron. */
const DRAIN_SCAN = 200;
/**
 * A queued session is failed after waiting this long for a run slot. One
 * queued for the usage limit is never failed while the limit lasts: its
 * wait counts from when the limit lifted (resumeAfterLimit).
 */
export const QUEUE_MAX_WAIT_MS = 6 * 60 * 60_000;
const QUEUE_GAVE_UP = "Waited 6 hours in the queue and never started.";
/** Back-off when the limit's reset time is unknown, per probe attempt. */
export const LIMIT_BACKOFF_MS = [30, 60, 120, 300].map(
  (minutes) => minutes * 60_000
);
/** Resume this long after the reset, so the plan is really usable again. */
const RESUME_GRACE_MS = 60_000;
/** Gap between restarted sessions after the canary. */
export const RESUME_STAGGER_MS = 20_000;
/** Failed sessions read when looking for ones to restart. */
const RESUME_SCAN = 100;
/** Sessions restarted after the canary. */
const RESUME_MAX_REST = 20;
/** Sibling sessions read to find an agent's newest session. */
const SIBLING_SCAN = 50;
const capacityRow = async (
  ctx: MutationCtx,
  organizationId: string,
  harnessId: HarnessId
): Promise<Doc<"harnessCapacity"> | null> =>
  await ctx.db
    .query("harnessCapacity")
    .withIndex("by_organizationId_and_harnessId", (q) =>
      q.eq("organizationId", organizationId).eq("harnessId", harnessId)
    )
    .first();

const maxConcurrentOf = (row: Doc<"harnessCapacity"> | null): number => {
  const configured = row?.maxConcurrent;
  if (configured === undefined || !Number.isFinite(configured)) {
    return DEFAULT_MAX_CONCURRENT;
  }
  return Math.max(1, Math.floor(configured));
};

const isLimited = (row: Doc<"harnessCapacity"> | null, now: number) =>
  row?.limitedUntil !== undefined && row.limitedUntil > now;

const sessionsIn = async (
  ctx: MutationCtx,
  organizationId: string,
  state: "running" | "starting",
  limit: number
): Promise<Doc<"sessions">[]> =>
  await ctx.db
    .query("sessions")
    .withIndex("by_organizationId_and_state_and_startedAt", (q) =>
      q.eq("organizationId", organizationId).eq("state", state)
    )
    .take(limit);

/** A `starting` session that holds (or was given) a run slot. */
const holdsSlot = (session: Doc<"sessions">) =>
  session.state === "starting" &&
  session.queuedAt === undefined &&
  (session.runAsUserId !== undefined || session.queueReason !== undefined);

const isQueued = (session: Doc<"sessions">) =>
  session.state === "starting" && session.queuedAt !== undefined;

/** Sessions of the workspace's harness that occupy a slot (read from the sessions). */
const slotHolders = async (
  ctx: MutationCtx,
  organizationId: string,
  harnessId: HarnessId
): Promise<Doc<"sessions">[]> => {
  const running = await sessionsIn(ctx, organizationId, "running", STATE_SCAN);
  const starting = await sessionsIn(
    ctx,
    organizationId,
    "starting",
    STATE_SCAN
  );
  return [
    ...running.filter((session) => session.harnessId === harnessId),
    ...starting.filter(
      (session) => session.harnessId === harnessId && holdsSlot(session)
    ),
  ];
};

/** Runs of the workspace's harness that occupy a slot, except `exceptId`. */
const activeCount = async (
  ctx: MutationCtx,
  organizationId: string,
  harnessId: HarnessId,
  exceptId?: Id<"sessions">
): Promise<number> =>
  (await slotHolders(ctx, organizationId, harnessId)).filter(
    (session) => session._id !== exceptId
  ).length;

/**
 * Matches the slot rows to the sessions that hold a slot (some leave
 * running without `release`: a manual suspend, an idle watchdog, a follow-up
 * turn that runs without `admit`), writing only what differs, and marks the
 * capacity row synced. Returns the number of slots in use.
 */
const syncSlots = async (
  ctx: MutationCtx,
  organizationId: string,
  harnessId: HarnessId,
  row: Doc<"harnessCapacity"> | null
): Promise<number> => {
  const holders = await slotHolders(ctx, organizationId, harnessId);
  const slots = await slotRows(ctx, organizationId, harnessId);
  const holderIds = new Set<string>(holders.map((session) => session._id));
  const slotIds = new Set<string>(slots.map((slot) => slot.sessionId));
  await Promise.all([
    ...slots
      .filter((slot) => !holderIds.has(slot.sessionId))
      .map((slot) => ctx.db.delete("runSlots", slot._id)),
    ...holders
      .filter((session) => !slotIds.has(session._id))
      .map((session) =>
        ctx.db.insert("runSlots", {
          organizationId,
          harnessId,
          sessionId: session._id,
        })
      ),
  ]);
  if (row === null) {
    await ctx.db.insert("harnessCapacity", {
      organizationId,
      harnessId,
      slotsSyncedAt: Date.now(),
    });
  } else if (row.slotsSyncedAt === undefined) {
    await ctx.db.patch("harnessCapacity", row._id, {
      slotsSyncedAt: Date.now(),
    });
  }
  return holders.length;
};

const queuedAheadOf = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
): Promise<number> => {
  const starting = await sessionsIn(
    ctx,
    session.organizationId,
    "starting",
    QUEUE_SCAN
  );
  return starting.filter(
    (other) =>
      other._id !== session._id &&
      other.harnessId === session.harnessId &&
      isQueued(other)
  ).length;
};

const queuedText = (reason: QueueReason, ahead: number) => {
  if (reason === "usage_limit") {
    return "Queued until the usage limit resets";
  }
  return `Queued: ${ahead} ${ahead === 1 ? "run" : "runs"} ahead on this workspace's plan`;
};

/** Puts a session in the queue; its agent and thread hear about it once. */
const enqueue = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  reason: QueueReason,
  active: number
) => {
  const now = Date.now();
  const announced =
    session.queuedAt !== undefined || session.queueReason !== undefined;
  await ctx.db.patch("sessions", session._id, {
    queuedAt: session.queuedAt ?? now,
    queueReason: reason,
    updatedAt: now,
  });
  if (announced) {
    return;
  }
  const text = queuedText(reason, active + (await queuedAheadOf(ctx, session)));
  const agent = await sessionAgent(ctx, session);
  if (agent) {
    await setAgentStatus(ctx, agent, "working", text);
  }
  const thread = await ctx.db.get("threads", session.threadId);
  if (thread) {
    await postEvent(ctx, thread, {
      actorId: session.agentKey,
      kind: "status",
      text,
    });
  }
};

/** The slot rows of a workspace's harness (sessions holding a run slot). */
const slotRows = async (
  ctx: MutationCtx,
  organizationId: string,
  harnessId: HarnessId
): Promise<Doc<"runSlots">[]> =>
  await ctx.db
    .query("runSlots")
    .withIndex("by_organizationId_and_harnessId", (q) =>
      q.eq("organizationId", organizationId).eq("harnessId", harnessId)
    )
    .take(SLOT_SCAN);

const slotOf = async (
  ctx: MutationCtx,
  sessionId: Id<"sessions">
): Promise<Doc<"runSlots"> | null> =>
  await ctx.db
    .query("runSlots")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
    .first();

/** Records that `session` holds a run slot (once). */
const takeSlot = async (ctx: MutationCtx, session: Doc<"sessions">) => {
  if (await slotOf(ctx, session._id)) {
    return;
  }
  await ctx.db.insert("runSlots", {
    organizationId: session.organizationId,
    harnessId: session.harnessId,
    sessionId: session._id,
  });
};

/**
 * Runs holding a slot, except `exceptId`. Once drainOrg has matched the
 * slot rows to the sessions (`slotsSyncedAt`) they are counted instead of
 * the running sessions themselves: those change with every progress write,
 * and reading them made each claim conflict with every running session.
 */
const slotsInUse = async (
  ctx: MutationCtx,
  row: Doc<"harnessCapacity"> | null,
  session: Doc<"sessions">
): Promise<number> => {
  if (row?.slotsSyncedAt === undefined) {
    return await activeCount(
      ctx,
      session.organizationId,
      session.harnessId,
      session._id
    );
  }
  const slots = await slotRows(ctx, session.organizationId, session.harnessId);
  return slots.filter((slot) => slot.sessionId !== session._id).length;
};

/**
 * Whether a session about to start may run now: `"queued"` while the
 * harness is past its usage limit or the workspace already runs its cap.
 * Idempotent per session: a session that already holds a slot (a retried
 * start, or one drainOrg picked) runs without taking a second one.
 */
export const admit = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
): Promise<"run" | "queued"> => {
  const now = Date.now();
  const row = await capacityRow(ctx, session.organizationId, session.harnessId);
  if (isLimited(row, now)) {
    await enqueue(ctx, session, "usage_limit", 0);
    return "queued";
  }
  const claimed =
    session.queuedAt === undefined && session.runAsUserId !== undefined;
  const active = claimed ? 0 : await slotsInUse(ctx, row, session);
  if (active >= maxConcurrentOf(row)) {
    await enqueue(ctx, session, "concurrency", active);
    return "queued";
  }
  await takeSlot(ctx, session);
  if (session.queuedAt !== undefined || session.queueReason !== undefined) {
    await ctx.db.patch("sessions", session._id, {
      queuedAt: undefined,
      queueReason: undefined,
      updatedAt: now,
    });
  }
  return "run";
};

/** The session no longer occupies a run slot (idle, failed, stopped, suspended). */
export const release = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
): Promise<void> => {
  const slot = await slotOf(ctx, session._id);
  if (slot) {
    await ctx.db.delete("runSlots", slot._id);
  }
  await ctx.scheduler.runAfter(0, internal.sessionCapacity.drainOrg, {
    organizationId: session.organizationId,
    harnessId: session.harnessId,
  });
};

/**
 * The harness hit its plan's usage limit (resets at `resetsAt`, when
 * known): no new runs until then, and the stopped sessions restart after
 * it (resumeAfterLimit). Without a reset time the back-off grows with each
 * probe that hits the limit again. Hits while already limited keep the
 * current time unless they bring a reset time.
 */
export const onUsageLimit = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  resetsAt: number | undefined
): Promise<void> => {
  const now = Date.now();
  const { organizationId, harnessId } = session;
  const row = await capacityRow(ctx, organizationId, harnessId);
  const probeAttempt = row?.probeAttempt ?? 0;
  const current = row?.limitedUntil;
  let limitedUntil: number;
  let nextProbe = probeAttempt;
  if (resetsAt !== undefined && resetsAt > now) {
    limitedUntil = resetsAt;
  } else if (current !== undefined && current > now) {
    limitedUntil = current;
  } else {
    const step = Math.min(probeAttempt, LIMIT_BACKOFF_MS.length - 1);
    limitedUntil = now + (LIMIT_BACKOFF_MS[step] ?? 0);
    nextProbe = probeAttempt + 1;
  }
  const fields = {
    limitHitAt: row?.limitHitAt ?? now,
    limitedUntil,
    probeAttempt: nextProbe,
  };
  if (row) {
    await ctx.db.patch("harnessCapacity", row._id, fields);
  } else {
    await ctx.db.insert("harnessCapacity", {
      organizationId,
      harnessId,
      ...fields,
    });
  }
  if (current === limitedUntil) {
    return;
  }
  await ctx.scheduler.runAfter(
    limitedUntil + RESUME_GRACE_MS - now,
    internal.sessionCapacity.resumeAfterLimit,
    { organizationId, harnessId, limitedUntil }
  );
};

/** Whether the thread is gone or closed (closing it stops its sessions). */
const isClosed = (thread: Doc<"threads"> | null) =>
  !thread || CLOSED_THREAD_STATUSES.has(thread.status);

/**
 * Starts the workspace's queued sessions of a harness while slots are
 * free: urgent threads first, then the longest waiting. A picked session
 * keeps its `queueReason` (it holds the slot) until `admit` lets it run.
 */
export const drainOrg = internalMutation({
  args: { organizationId: v.string(), harnessId: harnessIdValidator },
  returns: v.null(),
  handler: async (ctx, { organizationId, harnessId }) => {
    const now = Date.now();
    const row = await capacityRow(ctx, organizationId, harnessId);
    if (isLimited(row, now)) {
      return null;
    }
    const free =
      maxConcurrentOf(row) -
      (await syncSlots(ctx, organizationId, harnessId, row));
    if (free <= 0) {
      return null;
    }
    const starting = await sessionsIn(
      ctx,
      organizationId,
      "starting",
      QUEUE_SCAN
    );
    const queued = starting.filter(
      (session) => session.harnessId === harnessId && isQueued(session)
    );
    const threads = await Promise.all(
      queued.map((session) => ctx.db.get("threads", session.threadId))
    );
    const candidates = queued
      .map((session, index) => ({ session, thread: threads[index] ?? null }))
      .filter(({ thread }) => !isClosed(thread))
      .map(({ session, thread }) => ({
        session,
        urgent: thread?.priority === "urgent",
      }));
    candidates.sort((a, b) => {
      if (a.urgent !== b.urgent) {
        return a.urgent ? -1 : 1;
      }
      return (a.session.queuedAt ?? 0) - (b.session.queuedAt ?? 0);
    });
    await Promise.all(
      candidates.slice(0, free).map(async ({ session }) => {
        await ctx.db.patch("sessions", session._id, {
          queuedAt: undefined,
          updatedAt: now,
        });
        await takeSlot(ctx, session);
        await ctx.scheduler.runAfter(0, internal.threadRuns.startSessionRun, {
          sessionId: session._id,
        });
      })
    );
    return null;
  },
});

/** Fails a session that waited QUEUE_MAX_WAIT_MS (out of the queue first). */
const giveUpQueued = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  now: number
) => {
  await ctx.db.patch("sessions", session._id, {
    queuedAt: undefined,
    queueReason: undefined,
    updatedAt: now,
  });
  await ctx.scheduler.runAfter(0, internal.threadRuns.recordStartFailure, {
    sessionId: session._id,
    error: QUEUE_GAVE_UP,
  });
};

/**
 * Whether a queued session waited too long. A `usage_limit` one waits out
 * the limit, then QUEUE_MAX_WAIT_MS from when it lifted (resumeAfterLimit
 * bumps `updatedAt` then); a concurrency one QUEUE_MAX_WAIT_MS from
 * `queuedAt`.
 */
const waitedTooLong = (
  session: Doc<"sessions">,
  row: Doc<"harnessCapacity"> | null,
  now: number
) => {
  const queuedAt = session.queuedAt ?? now;
  if (session.queueReason !== "usage_limit") {
    return now - queuedAt > QUEUE_MAX_WAIT_MS;
  }
  if (isLimited(row, now)) {
    return false;
  }
  return now - Math.max(queuedAt, session.updatedAt) > QUEUE_MAX_WAIT_MS;
};

/** Queued sessions past their wait (waitedTooLong), capacity rows read once. */
const expiredQueued = async (
  ctx: MutationCtx,
  queued: Doc<"sessions">[],
  now: number
): Promise<Doc<"sessions">[]> => {
  const overdue = queued.filter(
    (session) => now - (session.queuedAt ?? now) > QUEUE_MAX_WAIT_MS
  );
  const rows = new Map<string, Promise<Doc<"harnessCapacity"> | null>>();
  const rowOf = (session: Doc<"sessions">) => {
    const key = `${session.organizationId}:${session.harnessId}`;
    let row = rows.get(key);
    if (!row) {
      row = capacityRow(ctx, session.organizationId, session.harnessId);
      rows.set(key, row);
    }
    return row;
  };
  const expired = await Promise.all(
    overdue.map(async (session) =>
      waitedTooLong(session, await rowOf(session), now) ? session : null
    )
  );
  return expired.filter((session) => session !== null);
};

/**
 * Cron (every minute): drains every workspace with queued sessions and
 * fails sessions that waited too long (waitedTooLong).
 */
export const drain = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const starting = await ctx.db
      .query("sessions")
      .withIndex("by_state_and_updatedAt", (q) => q.eq("state", "starting"))
      .take(DRAIN_SCAN);
    const queued = starting.filter((session) => session.queuedAt !== undefined);
    const expired = await expiredQueued(ctx, queued, now);
    await Promise.all(
      expired.map((session) => giveUpQueued(ctx, session, now))
    );
    const workspaces = new Map<
      string,
      { organizationId: string; harnessId: HarnessId }
    >();
    for (const { organizationId, harnessId } of queued) {
      workspaces.set(`${organizationId}:${harnessId}`, {
        organizationId,
        harnessId,
      });
    }
    await Promise.all(
      [...workspaces.values()].map((target) =>
        ctx.scheduler.runAfter(0, internal.sessionCapacity.drainOrg, target)
      )
    );
    return null;
  },
});

/** The agent's newest session on the thread is this one. */
const isNewestOfAgent = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
): Promise<boolean> => {
  const siblings = await ctx.db
    .query("sessions")
    .withIndex("by_threadId_and_agentKey", (q) =>
      q.eq("threadId", session.threadId).eq("agentKey", session.agentKey)
    )
    .take(SIBLING_SCAN);
  return !siblings.some(
    (other) => other._id !== session._id && other.startedAt > session.startedAt
  );
};

/**
 * Sessions the usage limit stopped since `limitHitAt` (newest first, at
 * most a canary plus RESUME_MAX_REST): on open threads and still their
 * agent's newest session.
 */
const sessionsToResume = async (
  ctx: MutationCtx,
  row: Doc<"harnessCapacity">
): Promise<Doc<"sessions">[]> => {
  const hitAt = row.limitHitAt ?? 0;
  const failed = await ctx.db
    .query("sessions")
    .withIndex("by_organizationId_and_state_and_startedAt", (q) =>
      q.eq("organizationId", row.organizationId).eq("state", "failed")
    )
    .order("desc")
    .take(RESUME_SCAN);
  const stopped = failed.filter(
    (session) =>
      session.harnessId === row.harnessId &&
      session.errorCode === "usage_limit" &&
      (session.endedAt ?? 0) >= hitAt
  );
  const resumable = await Promise.all(
    stopped.map(async (session) => {
      const thread = await ctx.db.get("threads", session.threadId);
      return !isClosed(thread) && (await isNewestOfAgent(ctx, session));
    })
  );
  return stopped
    .filter((_session, index) => resumable[index])
    .slice(0, RESUME_MAX_REST + 1);
};

/** One status event per thread naming the agents being restarted. */
const announceResumes = async (
  ctx: MutationCtx,
  sessions: Doc<"sessions">[]
) => {
  const keysByThread = new Map<Id<"threads">, string[]>();
  for (const session of sessions) {
    const keys = keysByThread.get(session.threadId) ?? [];
    keys.push(`@${session.agentKey}`);
    keysByThread.set(session.threadId, keys);
  }
  await Promise.all(
    [...keysByThread].map(async ([threadId, keys]) => {
      const thread = await ctx.db.get("threads", threadId);
      if (thread) {
        await postEvent(ctx, thread, {
          kind: "status",
          text: `usage limit reset; restarting ${keys.join(", ")}`,
        });
      }
    })
  );
};

/**
 * The limit lifted: sessions queued for it start their QUEUE_MAX_WAIT_MS
 * wait now (`updatedAt`), keeping their `queuedAt` (queue order).
 */
const restartQueueClocks = async (
  ctx: MutationCtx,
  organizationId: string,
  harnessId: HarnessId
) => {
  const now = Date.now();
  const starting = await sessionsIn(
    ctx,
    organizationId,
    "starting",
    QUEUE_SCAN
  );
  const waiting = starting.filter(
    (session) =>
      session.harnessId === harnessId &&
      isQueued(session) &&
      session.queueReason === "usage_limit"
  );
  await Promise.all(
    waiting.map((session) =>
      ctx.db.patch("sessions", session._id, { updatedAt: now })
    )
  );
};

/**
 * The usage limit should have reset (scheduled by onUsageLimit): restarts
 * the newest stopped session at once as a canary
 * (sessions.restartAfterUsageLimit), the others RESUME_STAGGER_MS apart
 * (resumeNext). A later limit hit replaced `limitedUntil`, which makes
 * this a no-op.
 */
export const resumeAfterLimit = internalMutation({
  args: {
    organizationId: v.string(),
    harnessId: harnessIdValidator,
    limitedUntil: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, harnessId, limitedUntil }) => {
    const row = await capacityRow(ctx, organizationId, harnessId);
    if (!row || row.limitedUntil !== limitedUntil) {
      return null;
    }
    await ctx.db.patch("harnessCapacity", row._id, {
      limitedUntil: undefined,
    });
    await restartQueueClocks(ctx, organizationId, harnessId);
    const [canary, ...rest] = await sessionsToResume(ctx, row);
    if (canary) {
      await announceResumes(ctx, [canary, ...rest]);
      await ctx.scheduler.runAfter(
        0,
        internal.sessions.restartAfterUsageLimit,
        { sessionId: canary._id }
      );
    }
    await ctx.scheduler.runAfter(
      RESUME_STAGGER_MS,
      internal.sessionCapacity.resumeNext,
      {
        organizationId,
        harnessId,
        sessionIds: rest.map((session) => session._id),
      }
    );
    return null;
  },
});

/**
 * Restarts the next stopped session, unless the limit was hit again (the
 * canary or a queued run re-armed it). Once the list is done the back-off
 * resets and the queue drains.
 */
export const resumeNext = internalMutation({
  args: {
    organizationId: v.string(),
    harnessId: harnessIdValidator,
    sessionIds: v.array(v.id("sessions")),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, harnessId, sessionIds }) => {
    const now = Date.now();
    const row = await capacityRow(ctx, organizationId, harnessId);
    if (!row || isLimited(row, now)) {
      return null;
    }
    const [next, ...rest] = sessionIds;
    if (next === undefined) {
      await ctx.db.patch("harnessCapacity", row._id, {
        limitHitAt: undefined,
        probeAttempt: undefined,
      });
      await ctx.scheduler.runAfter(0, internal.sessionCapacity.drainOrg, {
        organizationId,
        harnessId,
      });
      return null;
    }
    await ctx.scheduler.runAfter(0, internal.sessions.restartAfterUsageLimit, {
      sessionId: next,
    });
    await ctx.scheduler.runAfter(
      RESUME_STAGGER_MS,
      internal.sessionCapacity.resumeNext,
      { organizationId, harnessId, sessionIds: rest }
    );
    return null;
  },
});
