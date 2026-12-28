import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import { authComponent } from "./auth";
import {
  isInAppPath,
  NOTIFY_CLAIM_MAX,
  NOTIFY_MAX_RECIPIENTS,
  NOTIFY_STALE_MS,
} from "./desktopNotifyModel";
import type { QueueResult } from "./desktopNotifyQueue";
import { queueNotification } from "./desktopNotifyQueue";

// Queues native OS notifications (desktopNotifyModel.ts has the design).
// Two producers: an agent's notify_user tool (notifyFromAgent) and an inbox
// row that needs a person now (inboxNotify.deliver -> queueNotification).
// Two consumers: the desktop host (claimForDesktop, admin key, polled) and a
// browser tab outside the desktop app (pending + claim).

// The throttle is in desktopNotifyQueue.ts.

const notificationView = v.object({
  id: v.id("desktopNotifications"),
  title: v.string(),
  body: v.string(),
  path: v.string(),
});

interface NotificationView {
  body: string;
  id: Id<"desktopNotifications">;
  path: string;
  title: string;
}

const viewOf = (row: Doc<"desktopNotifications">): NotificationView => ({
  id: row._id,
  title: row.title,
  body: row.body,
  path: row.path,
});

/** The people an agent's notification is for: the thread's humans. */
const threadPeople = (thread: Doc<"threads">): string[] => {
  const ids = [
    thread.assigneeUserId,
    thread.createdBy,
    ...(thread.humanUserIds ?? []),
  ].filter((id): id is string => typeof id === "string" && id.length > 0);
  return [...new Set(ids)].slice(0, NOTIFY_MAX_RECIPIENTS);
};

/** notify_user (orchestrator and worker tools): one throttled notification. */
export const notifyFromAgent = internalMutation({
  args: { threadId: v.id("threads"), title: v.string(), body: v.string() },
  returns: v.object({
    ok: v.boolean(),
    message: v.string(),
  }),
  handler: async (ctx, { threadId, title, body }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return { ok: false, message: "Thread not found." };
    }
    const people = threadPeople(thread);
    if (people.length === 0) {
      return { ok: false, message: "Nobody is on this thread to notify." };
    }
    const results: QueueResult[] = [];
    for (const userId of people) {
      results.push(
        // biome-ignore lint/performance/noAwaitInLoops: a few recipients, a few indexed reads each.
        await queueNotification(ctx, {
          thread,
          userId,
          title,
          body,
          source: "agent",
        })
      );
    }
    if (results.includes("sent")) {
      return {
        ok: true,
        message:
          "Sent. It shows only if Handoff is in the background; don't notify again for the same thing.",
      };
    }
    if (results.includes("merged") || results.includes("dropped")) {
      return {
        ok: true,
        message:
          "Folded into a notification sent less than a minute ago. Don't retry.",
      };
    }
    return {
      ok: true,
      message:
        "Not sent: desktop notifications are off for the people on this thread.",
    };
  },
});

/**
 * The desktop host (apps/desktop/host/src/notifications.ts) polls this with
 * the admin key: the oldest queued rows, marked delivered so they show once.
 * Stale rows (queued while the app was closed) are marked delivered unseen.
 */
export const claimForDesktop = internalMutation({
  args: {},
  returns: v.array(notificationView),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("desktopNotifications")
      .withIndex("by_deliveredAt_and_createdAt", (q) =>
        q.eq("deliveredAt", undefined)
      )
      .take(NOTIFY_CLAIM_MAX);
    const now = Date.now();
    const shown: NotificationView[] = [];
    for (const row of rows) {
      // biome-ignore lint/performance/noAwaitInLoops: bounded batch.
      await ctx.db.patch("desktopNotifications", row._id, {
        deliveredAt: now,
      });
      if (now - row.createdAt < NOTIFY_STALE_MS && isInAppPath(row.path)) {
        shown.push(viewOf(row));
      }
    }
    return shown;
  },
});

/** A browser tab's queued notifications (outside the desktop app). */
export const pending = query({
  args: {},
  returns: v.array(notificationView),
  handler: async (ctx) => {
    const user = await authComponent.safeGetAuthUser(ctx);
    if (!user) {
      return [];
    }
    const rows = await ctx.db
      .query("desktopNotifications")
      .withIndex("by_userId_and_deliveredAt_and_createdAt", (q) =>
        q.eq("userId", user._id).eq("deliveredAt", undefined)
      )
      .take(NOTIFY_CLAIM_MAX);
    return rows.map(viewOf);
  },
});

/**
 * A browser tab claims one before showing it: only the first tab to claim
 * gets it back (null: another tab did, it isn't yours, or it went stale).
 */
export const claim = mutation({
  args: { id: v.id("desktopNotifications") },
  returns: v.union(v.null(), notificationView),
  handler: async (ctx, { id }) => {
    const user = await authComponent.safeGetAuthUser(ctx);
    if (!user) {
      return null;
    }
    const row = await ctx.db.get("desktopNotifications", id);
    if (!row || row.userId !== user._id || row.deliveredAt !== undefined) {
      return null;
    }
    const now = Date.now();
    await ctx.db.patch("desktopNotifications", id, { deliveredAt: now });
    return now - row.createdAt < NOTIFY_STALE_MS ? viewOf(row) : null;
  },
});
