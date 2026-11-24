import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { failSession } from "./sessions";
import { CLOSED_THREAD_STATUSES } from "./threadModel";

// Session watchdog (cron, every 2 minutes): finds sessions whose run went
// quiet or unreachable and retries delivery or fails them with a reason
// (sessions.startAttempts). Today: sessions stuck in `starting` (the start
// request timed out, the action died, the runtime never called back) are
// started again up to MAX_START_ATTEMPTS times, then failed (which stops any
// container and wakes the owner). Running sessions are left to the
// status-based check of a later stream.

/** A `starting` session this quiet is retried. */
export const STARTING_STALE_MS = 3 * 60_000;
/** Restarts before the session is failed. */
export const MAX_START_ATTEMPTS = 2;
/** Sessions handled per sweep (oldest first). */
const SWEEP_BATCH = 50;
/** Rows read per sweep, counting skipped (queued, closed thread) ones. */
const SWEEP_SCAN = 200;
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
    for await (const session of stuck) {
      scanned += 1;
      if (scanned > SWEEP_SCAN || handled >= SWEEP_BATCH) {
        break;
      }
      if (await isSkipped(ctx, session)) {
        continue;
      }
      handled += 1;
      await retryStart(ctx, session, now);
    }
    return null;
  },
});
