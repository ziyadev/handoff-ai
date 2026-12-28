import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { NotifySource } from "./desktopNotifyModel";
import {
  NOTIFY_BODY_MAX,
  NOTIFY_KEEP_MS,
  NOTIFY_PRUNE_BATCH,
  NOTIFY_TITLE_MAX,
  notificationPath,
  notifyLine,
  throttleDecision,
} from "./desktopNotifyModel";

// Queues one native OS notification (desktopNotifyModel.ts has the design).
// No Better Auth import: inboxNotify.ts calls it from the thread runtime.
//
// Throttle: at most one notification per (recipient, thread) per
// NOTIFY_WINDOW_MS. A later event inside the window replaces the text of the
// one not shown yet, or is only counted once it was shown. The decision
// reads the recipient's last row for the thread through an index inside the
// mutation, so concurrent events serialize on it (Convex OCC); the row
// itself holds the coalesced text, which a token bucket couldn't.

/** "Desktop notifications" in Settings (unset = on). */
const wantsDesktop = async (
  ctx: MutationCtx,
  userId: string
): Promise<boolean> => {
  const prefs = await ctx.db
    .query("userPreferences")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .first();
  return prefs?.notifyDesktop !== false;
};

/** Deletes a few of the recipient's rows older than NOTIFY_KEEP_MS. */
const pruneOld = async (ctx: MutationCtx, userId: string, now: number) => {
  const old = await ctx.db
    .query("desktopNotifications")
    .withIndex("by_userId_and_createdAt", (q) =>
      q.eq("userId", userId).lt("createdAt", now - NOTIFY_KEEP_MS)
    )
    .take(NOTIFY_PRUNE_BATCH);
  for (const row of old) {
    // biome-ignore lint/performance/noAwaitInLoops: small bounded batch.
    await ctx.db.delete("desktopNotifications", row._id);
  }
};

export type QueueResult = "sent" | "merged" | "dropped" | "off";

/**
 * Queues one notification for `userId` about `thread`, throttled per
 * (recipient, thread). Returns what happened to it.
 */
export const queueNotification = async (
  ctx: MutationCtx,
  input: {
    body: string;
    source: NotifySource;
    thread: Doc<"threads">;
    title: string;
    userId: string;
  }
): Promise<QueueResult> => {
  const { thread, userId } = input;
  if (!(await wantsDesktop(ctx, userId))) {
    return "off";
  }
  const now = Date.now();
  const title = notifyLine(input.title, NOTIFY_TITLE_MAX) || "Handoff";
  const body = notifyLine(input.body, NOTIFY_BODY_MAX);
  const last = await ctx.db
    .query("desktopNotifications")
    .withIndex("by_userId_and_threadId_and_createdAt", (q) =>
      q.eq("userId", userId).eq("threadId", thread._id)
    )
    .order("desc")
    .first();
  const decision = throttleDecision(last, now);
  if (last && decision !== "send") {
    await ctx.db.patch("desktopNotifications", last._id, {
      coalesced: (last.coalesced ?? 0) + 1,
      ...(decision === "merge" ? { title, body } : {}),
    });
    return decision === "merge" ? "merged" : "dropped";
  }
  await pruneOld(ctx, userId, now);
  await ctx.db.insert("desktopNotifications", {
    organizationId: thread.organizationId,
    userId,
    threadId: thread._id,
    path: notificationPath(thread),
    title,
    body,
    source: input.source,
    createdAt: now,
  });
  return "sent";
};
