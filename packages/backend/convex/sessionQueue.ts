import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { setActingUser } from "./runAs";
import {
  flushQueue,
  isBusyForQueue,
  MAX_QUEUED,
  queuedOf,
} from "./sessionQueueCore";
import { reopenSession } from "./sessions";
import {
  requireSession,
  requireSessionDriver,
  requireThread,
  threadReader,
} from "./threadAccess";
import { addHumanUser } from "./threadCore";
import {
  HUMAN_MESSAGE_MAX,
  isRemoteControlLive,
  isTerminalSession,
  threadError,
  userKey,
} from "./threadModel";

// The session view's composer: anyone who can hand off work talks to a
// worker's session like another participant. While it works the message is
// queued (sessionQueueCore.ts) and goes in when its turn ends; an idle or
// finished session takes it at once (a finished one is reopened). Stop stays
// the way to interrupt it.

const queuedView = v.object({
  _id: v.id("sessionQueue"),
  _creationTime: v.number(),
  authorId: v.string(),
  text: v.string(),
  /** The viewer wrote it (may edit or cancel it). */
  mine: v.boolean(),
});

/** The session's queued messages, oldest first. */
export const list = query({
  args: { sessionId: v.id("sessions") },
  returns: v.array(queuedView),
  handler: async (ctx, { sessionId }) => {
    const actor = await threadReader(ctx);
    const session = actor ? await ctx.db.get("sessions", sessionId) : null;
    if (
      !(actor && session) ||
      session.organizationId !== actor.organizationId
    ) {
      return [];
    }
    const rows = await ctx.db
      .query("sessionQueue")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .take(MAX_QUEUED);
    const self = userKey(actor.userId);
    return rows.map((row) => ({
      _id: row._id,
      _creationTime: row._creationTime,
      authorId: row.authorId,
      text: row.text,
      mine: row.authorId === self,
    }));
  },
});

/**
 * Sends a message to the session: queued while it is in a turn, delivered
 * (with anything queued before it, in order) when it is between turns. A
 * finished or failed session is reopened with it.
 */
export const send = mutation({
  args: { sessionId: v.id("sessions"), text: v.string() },
  returns: v.object({ queued: v.boolean() }),
  handler: async (ctx, { sessionId, text }) => {
    const actor = await requireSessionDriver(ctx);
    let session = await requireSession(ctx, sessionId, actor.organizationId);
    const thread = await requireThread(
      ctx,
      session.threadId,
      actor.organizationId
    );
    const trimmed = text.trim();
    if (trimmed.length === 0 || trimmed.length > HUMAN_MESSAGE_MAX) {
      throw threadError(
        "invalid",
        `Messages are 1-${HUMAN_MESSAGE_MAX} characters.`
      );
    }
    if (isRemoteControlLive(session)) {
      throw threadError(
        "conflict",
        "This session is open in Claude Code. Continue there, or end Remote Control first."
      );
    }
    const queued = await queuedOf(ctx, session);
    if (queued.length >= MAX_QUEUED) {
      throw threadError(
        "conflict",
        `${MAX_QUEUED} messages are already waiting. Cancel one or wait for this step to finish.`
      );
    }
    await ctx.db.insert("sessionQueue", {
      organizationId: session.organizationId,
      threadId: thread._id,
      sessionId: session._id,
      authorId: userKey(actor.userId),
      text: trimmed,
    });
    await addHumanUser(ctx, thread, actor.userId);
    if (isBusyForQueue(session)) {
      return { queued: true };
    }
    if (isTerminalSession(session.state)) {
      await setActingUser(ctx, thread, actor.userId);
      session = await reopenSession(ctx, session, thread, {
        kind: "user",
        userId: actor.userId,
      });
    }
    const result = await flushQueue(ctx, session);
    return { queued: result !== "sent" };
  },
});

/** Takes back a queued message (its author only); returns its text to edit. */
export const cancel = mutation({
  args: { id: v.id("sessionQueue") },
  returns: v.union(v.null(), v.object({ text: v.string() })),
  handler: async (ctx, { id }) => {
    const actor = await requireSessionDriver(ctx);
    const row = await ctx.db.get("sessionQueue", id);
    if (!row || row.organizationId !== actor.organizationId) {
      // Already delivered (or cancelled): nothing to take back.
      return null;
    }
    if (row.authorId !== userKey(actor.userId)) {
      throw threadError(
        "forbidden",
        "Only the person who sent it can cancel it."
      );
    }
    await ctx.db.delete("sessionQueue", row._id);
    return { text: row.text };
  },
});
