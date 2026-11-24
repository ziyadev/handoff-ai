import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { env, internalMutation } from "./_generated/server";
import { authComponent } from "./auth";
import { sendDigestEmail } from "./email";
import type { InboxKind } from "./inboxModel";
import {
  DIGEST_ITEMS_MAX,
  DIGEST_USERS_PER_BATCH,
  digestSince,
  selectDigestItems,
} from "./inboxModel";
import { threadKey } from "./threadModel";

// Daily digest email (Settings > Preferences > "Daily digest"). The cron in
// crons.ts runs `sendDigests` on weekdays at 08:00 UTC. Each opted-in user
// (userPreferences.notifyDigest === true) with unread, unarchived inbox rows
// created since their last digest gets one email listing them; users with
// nothing new are skipped and keep their last-sent time. Muted kinds arrive
// already read (inboxNotify.ts), so they never show up here, and rows from
// workspaces the user has left are dropped.
//
// Each user's digest is one scheduled mutation (`sendDigestTo`) that picks
// the rows, enqueues the email with the Resend component and advances
// `inboxDigests.lastSentAt` in the same transaction: a failed send leaves
// the window where it was (the next run picks the rows up again), and a
// committed send can't be repeated. The Resend component retries delivery.

const KIND_LABEL: Record<InboxKind, string> = {
  approval: "Approval",
  mention: "Mention",
  review: "Review",
  failure: "Failure",
  assignment: "Assigned",
  connection: "Connect",
  routine: "Routine",
  request: "Needs your input",
};

/** Workspaces the user is currently a member of. */
const memberOrgIds = async (
  ctx: MutationCtx,
  userId: string
): Promise<Set<string>> => {
  const rows = await ctx.runQuery(
    components.betterAuth.workspace.listUserOrganizations,
    { userId }
  );
  return new Set(rows.map((row) => row.organization.id));
};

/**
 * Picks the user's digest rows and, when there are any, enqueues the email
 * and records the send (one transaction). Returns how many rows it listed.
 */
export const sendDigestFor = async (
  ctx: MutationCtx,
  userId: string,
  now: number
): Promise<number> => {
  const state = await ctx.db
    .query("inboxDigests")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
  const since = digestSince(state?.lastSentAt, now);
  // Unread rows only (archiving marks read); extra headroom covers resolved
  // rows and rows from workspaces the user has left.
  const rows = await ctx.db
    .query("inboxItems")
    .withIndex("by_userId_and_readAt_and_createdAt", (q) =>
      q.eq("userId", userId).eq("readAt", undefined).gt("createdAt", since)
    )
    .order("desc")
    .take(DIGEST_ITEMS_MAX * 5);
  const orgIds = await memberOrgIds(ctx, userId);
  const { items, total } = selectDigestItems(
    rows.filter((row) => orgIds.has(row.organizationId)),
    since
  );
  if (total === 0) {
    return 0;
  }
  const user = await authComponent.getAnyUserById(ctx, userId);
  if (!user?.email) {
    return 0;
  }
  const lines = await Promise.all(
    items.map(async (item) => {
      const thread = item.threadId
        ? await ctx.db.get("threads", item.threadId)
        : null;
      const routine = item.routineId
        ? await ctx.db.get("routines", item.routineId)
        : null;
      const fallback = item.routineId ? "Routine" : "Thread";
      return {
        label: KIND_LABEL[item.kind],
        thread: thread
          ? `${threadKey(thread.number)} · ${thread.title}`
          : (routine?.name ?? fallback),
        title: item.title,
      };
    })
  );
  await sendDigestEmail(ctx, {
    to: user.email,
    url: `${env.SITE_URL}/inbox`,
    lines,
    total,
    idempotencyKey: `digest:${userId}:${since}`,
  });
  if (state) {
    await ctx.db.patch("inboxDigests", state._id, { lastSentAt: now });
  } else {
    await ctx.db.insert("inboxDigests", { userId, lastSentAt: now });
  }
  return total;
};

/** One user's digest; scheduled per user so one failure can't sink the batch. */
export const sendDigestTo = internalMutation({
  args: { userId: v.string(), now: v.number() },
  returns: v.null(),
  handler: async (ctx, { userId, now }) => {
    await sendDigestFor(ctx, userId, now);
    return null;
  },
});

/** Cron entry: schedules one page of opted-in users, then the next page. */
export const sendDigests = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const now = Date.now();
    const page = await ctx.db
      .query("userPreferences")
      .withIndex("by_notifyDigest", (q) => q.eq("notifyDigest", true))
      .paginate({ cursor: cursor ?? null, numItems: DIGEST_USERS_PER_BATCH });
    for (const prefs of page.page) {
      // biome-ignore lint/performance/noAwaitInLoops: bounded page, one schedule each.
      await ctx.scheduler.runAfter(0, internal.inboxDigest.sendDigestTo, {
        userId: prefs.userId,
        now,
      });
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.inboxDigest.sendDigests, {
        cursor: page.continueCursor,
      });
    }
    return null;
  },
});
