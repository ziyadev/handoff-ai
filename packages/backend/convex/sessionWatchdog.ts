import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { statusRunRequest } from "./harnessWorker";
import { wakeOwner } from "./orchestratorWake";
import { parseRunEvent } from "./runProtocol";
import { applyRunEventTo, failSession, lastRunSeqOf } from "./sessions";
import { sessionAgent, setAgentStatus } from "./threadCore";
import { CLOSED_THREAD_STATUSES, isRemoteControlLive } from "./threadModel";

// Session watchdog (cron, every 2 minutes): finds sessions whose run went
// quiet or unreachable and retries delivery or fails them with a reason
// (sessions.startAttempts). Today: sessions stuck in `starting` (the start
// request timed out, the action died, the runtime never called back) are
// started again up to MAX_START_ATTEMPTS times, then failed (which stops any
// container and wakes the owner). Sessions silent in `running` (and `starting`
// ones the runtime may already know) are checked against the runtime's
// /run/status and reconciled (`check`, `reconcile`).

/** A `starting` session this quiet is retried. */
export const STARTING_STALE_MS = 3 * 60_000;
/** Restarts before the session is failed. */
export const MAX_START_ATTEMPTS = 2;
/** Sessions handled per sweep (oldest first). */
const SWEEP_BATCH = 50;
/** Rows read per sweep, counting skipped (queued, closed thread) ones. */
const SWEEP_SCAN = 200;
/** A `running` session this quiet is checked against the runtime. */
export const RUNNING_SILENT_MS = 12 * 60_000;
/** Silent running sessions checked per sweep (oldest first). */
const RUNNING_BATCH = 30;
const CHECK_STAGGER_MS = 300;
const FLUSH_DELAY_MS = 30_000;
const MAX_FLUSH_ROUNDS = 3;
const UNREACHABLE_LIMIT_MS = 20 * 60_000;
const IDLE_MISMATCH = "idle-mismatch";
const MISSING_NOTE = "missing";
const GAVE_UP = "The run did not start after 3 attempts.";

/** Whether the watchdog leaves this `starting` session alone. */
const isSkipped = async (ctx: MutationCtx, session: Doc<"sessions">) => {
  if (session.queuedAt !== undefined) {
    return true; // Waiting for a run slot (sessionCapacity.ts).
  }
  const thread = await ctx.db.get("threads", session.threadId);
  return !thread || CLOSED_THREAD_STATUSES.has(thread.status);
};

/** Starts a stuck session again, or fails it once out of attempts. */
const retryStart = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  now: number
) => {
  const attempts = session.startAttempts ?? 0;
  if (attempts >= MAX_START_ATTEMPTS) {
    await failSession(ctx, session, GAVE_UP);
    return;
  }
  await ctx.db.patch("sessions", session._id, {
    startAttempts: attempts + 1,
    updatedAt: now,
  });
  if (session.runnerName !== undefined) {
    // The runtime accepted it and a retried start is a no-op there (it
    // would also be refused here): give it until the attempts run out.
    return;
  }
  // /run/start is idempotent for a session the runtime already accepted.
  await ctx.scheduler.runAfter(0, internal.threadRuns.startSessionRun, {
    sessionId: session._id,
  });
};

export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const stuck = ctx.db
      .query("sessions")
      .withIndex("by_state_and_updatedAt", (q) =>
        q.eq("state", "starting").lt("updatedAt", now - STARTING_STALE_MS)
      )
      .order("asc");
    let scanned = 0;
    let handled = 0;
    let checks = 0;
    const scheduleCheck = async (session: Doc<"sessions">) => {
      await ctx.scheduler.runAfter(
        checks * CHECK_STAGGER_MS,
        internal.sessionWatchdog.check,
        { sessionId: session._id, seenUpdatedAt: session.updatedAt }
      );
      checks += 1;
    };
    for await (const session of stuck) {
      scanned += 1;
      if (scanned > SWEEP_SCAN || handled >= SWEEP_BATCH) {
        break;
      }
      if (await isSkipped(ctx, session)) {
        continue;
      }
      handled += 1;
      if (
        session.runAsUserId !== undefined &&
        session.runnerName === undefined
      ) {
        // The runtime may already know it: the check restarts it otherwise.
        await scheduleCheck(session);
        continue;
      }
      await retryStart(ctx, session, now);
    }
    const silent = ctx.db
      .query("sessions")
      .withIndex("by_state_and_updatedAt", (q) =>
        q.eq("state", "running").lt("updatedAt", now - RUNNING_SILENT_MS)
      )
      .order("asc");
    scanned = 0;
    handled = 0;
    for await (const session of silent) {
      scanned += 1;
      if (scanned > SWEEP_SCAN || handled >= RUNNING_BATCH) {
        break;
      }
      const skip =
        session.runAsUserId === undefined ||
        session.driver.kind === "human" ||
        isRemoteControlLive(session) ||
        (await isSkipped(ctx, session));
      if (skip) {
        continue;
      }
      handled += 1;
      await scheduleCheck(session);
    }
    return null;
  },
});

const statusValidator = v.union(
  v.object({
    kind: v.literal("status"),
    status: v.union(
      v.literal("idle"),
      v.literal("running"),
      v.literal("stopped"),
      v.literal("suspending"),
      v.literal("suspended")
    ),
    turns: v.number(),
    queueLength: v.number(),
    inFlight: v.boolean(),
    active: v.boolean(),
    lastActivityAt: v.number(),
    outbox: v.object({
      pending: v.number(),
      lastSeq: v.number(),
      oldestAt: v.optional(v.number()),
    }),
    lastTerminal: v.optional(v.any()),
  }),
  v.object({ kind: v.literal("missing") }),
  v.object({ kind: v.literal("unsupported") }),
  v.object({ kind: v.literal("unreachable"), error: v.string() })
);

export const loadTarget = internalQuery({
  args: { sessionId: v.id("sessions") },
  returns: v.union(
    v.null(),
    v.object({
      organizationId: v.string(),
      runAsUserId: v.string(),
      runnerName: v.string(),
    })
  ),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (
      !session ||
      session.runAsUserId === undefined ||
      (session.state !== "running" && session.state !== "starting")
    ) {
      return null;
    }
    return {
      organizationId: session.organizationId,
      runAsUserId: session.runAsUserId,
      runnerName: session.runnerName ?? `session:${session._id}`,
    };
  },
});

/** Asks the runtime about one session and hands the answer to `reconcile`. */
export const check = internalAction({
  args: {
    sessionId: v.id("sessions"),
    seenUpdatedAt: v.number(),
    flush: v.optional(v.boolean()),
    flushRound: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const target = await ctx.runQuery(internal.sessionWatchdog.loadTarget, {
      sessionId: args.sessionId,
    });
    if (!target) {
      return null;
    }
    const status = await statusRunRequest(
      { organizationId: target.organizationId, userId: target.runAsUserId },
      {
        runnerName: target.runnerName,
        sessionId: args.sessionId,
        ...(args.flush ? { flush: true } : {}),
      }
    );
    await ctx.runMutation(internal.sessionWatchdog.reconcile, {
      sessionId: args.sessionId,
      seenUpdatedAt: args.seenUpdatedAt,
      flushRound: args.flushRound,
      status,
    });
    return null;
  },
});

/**
 * The watchdog's marks, unless the session moved since they were written
 * (a callback or a follow-up bumped `updatedAt`): a run that came back to
 * life starts over, so an old `unreachableSince` or note isn't counted
 * against it later.
 */
const liveWatchdog = (session: Doc<"sessions">) => {
  const { watchdog } = session;
  return watchdog && watchdog.checkedAt >= session.updatedAt
    ? watchdog
    : undefined;
};

/** Marks the first sighting of `note`; true when it was already marked. */
const secondSighting = (session: Doc<"sessions">, note: string) =>
  liveWatchdog(session)?.note === note;

const idleMismatchText = (agentKey: string) =>
  `@${agentKey} never received the last message (the runtime has no turn running or queued). Its session is idle. Send the message again with message_worker.`;

const recoverIdle = async (ctx: MutationCtx, session: Doc<"sessions">) => {
  await ctx.db.patch("sessions", session._id, {
    state: "waiting",
    updatedAt: Date.now(),
  });
  const agent = await sessionAgent(ctx, session);
  if (agent) {
    await setAgentStatus(ctx, agent, "error", "Lost its last message");
  }
  await wakeOwner(ctx, session.threadId, session.agentKey, {
    kind: "worker-failed",
    text: idleMismatchText(session.agentKey),
    payload: { sessionId: session._id, agentKey: session.agentKey },
  });
};

type Status = Extract<typeof statusValidator.type, { kind: "status" }>;

/** Applies the runtime's last terminal callback when Convex never saw it. */
const applyLostTerminal = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  status: Status
) => {
  const event = parseRunEvent(status.lastTerminal);
  if (
    event?.seq === undefined ||
    event.seq <= (await lastRunSeqOf(ctx, session))
  ) {
    return false;
  }
  await applyRunEventTo(ctx, event);
  return true;
};

const reconcileStarting = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  status: typeof statusValidator.type,
  now: number
) => {
  if (status.kind === "status") {
    await ctx.db.patch("sessions", session._id, {
      runnerName: `session:${session._id}`,
      watchdog: { checkedAt: now },
      updatedAt: now,
    });
    return;
  }
  await ctx.db.patch("sessions", session._id, {
    watchdog: { checkedAt: now },
  });
  await retryStart(ctx, session, now);
};

/** Reconciles a `running` session with what the runtime reports. */
const reconcileRunning = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  status: typeof statusValidator.type,
  flushRound: number,
  now: number
) => {
  const watchdog = liveWatchdog(session);
  const checked = (extra: { note?: string; unreachableSince?: number } = {}) =>
    ctx.db.patch("sessions", session._id, {
      watchdog: { checkedAt: now, ...extra },
    });
  if (status.kind === "unsupported") {
    await checked({ note: "runtime has no status route" });
    return;
  }
  if (status.kind === "unreachable") {
    const since = watchdog?.unreachableSince ?? now;
    if (now - since > UNREACHABLE_LIMIT_MS) {
      await failSession(
        ctx,
        session,
        "The harness runtime has been unreachable for 20 minutes."
      );
      return;
    }
    await checked({ unreachableSince: since });
    return;
  }
  if (status.kind === "missing") {
    if (secondSighting(session, MISSING_NOTE)) {
      await failSession(
        ctx,
        session,
        "The run was lost in the harness runtime."
      );
      return;
    }
    await checked({ note: MISSING_NOTE });
    return;
  }
  if (status.active) {
    await checked();
    return;
  }
  if (status.outbox.pending > 0) {
    // Callbacks are still queued in the runtime: replaying the terminal
    // event now would mark the lower-seq ones as replays and drop them. Ask
    // it to flush; after MAX_FLUSH_ROUNDS the next sweep checks again.
    await checked();
    if (flushRound < MAX_FLUSH_ROUNDS) {
      await ctx.scheduler.runAfter(
        FLUSH_DELAY_MS,
        internal.sessionWatchdog.check,
        {
          sessionId: session._id,
          seenUpdatedAt: session.updatedAt,
          flush: true,
          flushRound: flushRound + 1,
        }
      );
    }
    return;
  }
  if (await applyLostTerminal(ctx, session, status)) {
    await checked();
    return;
  }
  if (status.status === "stopped") {
    await failSession(
      ctx,
      session,
      "The run stopped in the runtime without reporting."
    );
    return;
  }
  const idle = status.status === "idle" || status.status === "suspended";
  if (idle && status.queueLength === 0) {
    if (secondSighting(session, IDLE_MISMATCH)) {
      await recoverIdle(ctx, session);
      return;
    }
    await checked({ note: IDLE_MISMATCH });
    return;
  }
  await checked();
};

export const reconcile = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    status: statusValidator,
    seenUpdatedAt: v.optional(v.number()),
    flushRound: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const session = await ctx.db.get("sessions", args.sessionId);
    if (!session) {
      return null;
    }
    const moved =
      args.seenUpdatedAt !== undefined &&
      session.updatedAt !== args.seenUpdatedAt;
    if (moved) {
      // It is alive: drop marks from before it moved.
      if (session.watchdog !== undefined) {
        await ctx.db.patch("sessions", session._id, { watchdog: undefined });
      }
      return null;
    }
    const now = Date.now();
    if (session.state === "starting" && session.runnerName === undefined) {
      await reconcileStarting(ctx, session, args.status, now);
      return null;
    }
    if (session.state !== "running") {
      return null;
    }
    await reconcileRunning(
      ctx,
      session,
      args.status,
      args.flushRound ?? 0,
      now
    );
    return null;
  },
});
