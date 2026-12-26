import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { ForwardResult } from "./threadCore";
import { deliverToSession } from "./threadCore";

// A person's messages to a session wait in `sessionQueue` while it works and
// go in as its next turn when the current one ends: never mid-turn, in the
// order they were sent, several at once as one turn. The queue lives in the
// database, so a restart loses nothing; delivery is one mutation (rows out,
// transcript items in, `/run/message` scheduled with a stable id), so a
// message is delivered once.

/** Queued messages per session (more are refused). */
export const MAX_QUEUED = 20;

/** A session that is in a turn (or not started yet): messages wait. */
export const isBusyForQueue = (session: Doc<"sessions">) =>
  session.state === "running" ||
  session.state === "starting" ||
  !session.runnerName;

/** The session's queued messages, oldest first. */
export const queuedOf = async (
  ctx: MutationCtx,
  session: Pick<Doc<"sessions">, "_id">
) =>
  await ctx.db
    .query("sessionQueue")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", session._id))
    .take(MAX_QUEUED);

/**
 * Delivers every queued message as one follow-up turn and removes them.
 * Nothing queued: "empty". Not deliverable now (ended, open in Claude Code,
 * not started): the messages stay queued and the reason is returned.
 */
export const flushQueue = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
): Promise<ForwardResult | "empty"> => {
  const rows = await queuedOf(ctx, session);
  const [first] = rows;
  if (!first) {
    return "empty";
  }
  const result = await deliverToSession(ctx, session, {
    asDriver: true,
    messageId: `queue:${first._id}`,
    messages: rows.map((row) => ({ authorKey: row.authorId, text: row.text })),
  });
  if (result === "sent") {
    for (const row of rows) {
      // biome-ignore lint/performance/noAwaitInLoops: one transaction either way.
      await ctx.db.delete("sessionQueue", row._id);
    }
  }
  return result;
};

/**
 * After a turn ended: the queued messages go in now if the session is
 * between turns (a budget pause or a continuation already sent keeps them).
 */
export const flushAfterTurn = async (
  ctx: MutationCtx,
  session: Pick<Doc<"sessions">, "_id">
) => {
  const fresh = await ctx.db.get("sessions", session._id);
  if (fresh?.state === "waiting") {
    await flushQueue(ctx, fresh);
  }
};
