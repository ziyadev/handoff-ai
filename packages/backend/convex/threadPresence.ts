import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import { VIEW_THROTTLE_MS } from "./inboxModel";
import { markThreadItemsRead } from "./inboxNotify";
import { ownsThread, requireThread, threadReader } from "./threadAccess";
import { withAvatars, workspaceMembers } from "./threadCore";
import { requirePermission } from "./workspaces";

// Typing presence in a thread. The composer calls `typing` while keys are
// pressed (throttled client-side to one call per TYPING_THROTTLE_MS); one row
// per (thread, member) keeps `lastTypedAt`. Readers see who typed in the last
// TYPING_FRESH_MS (`typingIn`), and the orchestrator holds a debounced
// human-message wake while someone is still typing (orchestratorWake.ts).
// Sending a message clears the sender's row; `sweep` (cron) drops old rows.
//
// Viewing presence: the open thread page calls `viewing` on mount, every
// ~25s while the tab is visible and on focus. It keeps `threadViewers`
// `lastViewedAt` (rewritten at most once per VIEW_THROTTLE_MS) and marks the
// caller's inbox rows for the thread read. Inbox delivery reads it
// (inboxNotify.isViewing) to skip or pre-read rows for people looking.

/** A typing report counts for this long (the client re-checks every second). */
export const TYPING_FRESH_MS = 5000;
/** Rows untouched for this long are swept (typing and viewing). */
const TYPING_TTL_MS = 10 * 60 * 1000;
const MAX_TYPERS = 20;
const SWEEP_BATCH = 200;

const typingRow = (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">,
  userId: string
) =>
  ctx.db
    .query("threadPresence")
    .withIndex("by_threadId_and_userId", (q) =>
      q.eq("threadId", threadId).eq("userId", userId)
    )
    .first();

/** The latest typing report in the thread (any member), or null. */
export const lastTypedAt = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">
): Promise<number | null> => {
  const latest = await ctx.db
    .query("threadPresence")
    .withIndex("by_threadId_and_lastTypedAt", (q) => q.eq("threadId", threadId))
    .order("desc")
    .first();
  return latest?.lastTypedAt ?? null;
};

/** Clears a member's typing state (they sent their message). */
export const clearTyping = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  userId: string
) => {
  const row = await typingRow(ctx, threadId, userId);
  if (row) {
    await ctx.db.delete("threadPresence", row._id);
  }
};

/**
 * How long a checked typing row stands in for the full permission check.
 * Reports come every 2 s while keys are pressed and the check reads five
 * auth rows, so it runs on the first one and then about once a minute.
 */
const TYPING_CHECK_MS = 60 * 1000;
/** A report this soon after the last one changes nothing readers would see. */
const TYPING_MIN_GAP_MS = 1000;

/** The caller is typing in the thread (writers only; not rate limited). */
export const typing = mutation({
  args: { threadId: v.id("threads") },
  returns: v.null(),
  handler: async (ctx, { threadId }) => {
    const now = Date.now();
    const identity = await ctx.auth.getUserIdentity();
    const known = identity
      ? await typingRow(ctx, threadId, identity.subject)
      : null;
    if (known?.checkedAt && now - known.checkedAt < TYPING_CHECK_MS) {
      if (now - known.lastTypedAt >= TYPING_MIN_GAP_MS) {
        await ctx.db.patch("threadPresence", known._id, { lastTypedAt: now });
      }
      return null;
    }
    const current = await requirePermission(ctx, { thread: ["create"] });
    const organizationId = current.access.organization.id;
    await requireThread(ctx, threadId, organizationId);
    const row =
      known?.userId === current.userId
        ? known
        : await typingRow(ctx, threadId, current.userId);
    if (row) {
      await ctx.db.patch("threadPresence", row._id, {
        lastTypedAt: now,
        checkedAt: now,
      });
    } else {
      await ctx.db.insert("threadPresence", {
        threadId,
        organizationId,
        userId: current.userId,
        lastTypedAt: now,
        checkedAt: now,
      });
    }
    return null;
  },
});

/**
 * The caller has the thread open and visible (any workspace member who can
 * read it). Refreshes their viewing heartbeat and marks their unread inbox
 * rows for the thread read; pending approvals stay pending. Returns how many
 * rows it marked.
 */
export const viewing = mutation({
  args: { threadId: v.id("threads") },
  returns: v.number(),
  handler: async (ctx, { threadId }) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return 0;
    }
    await requireThread(ctx, threadId, actor.organizationId);
    const now = Date.now();
    const row = await ctx.db
      .query("threadViewers")
      .withIndex("by_threadId_and_userId", (q) =>
        q.eq("threadId", threadId).eq("userId", actor.userId)
      )
      .first();
    if (!row) {
      await ctx.db.insert("threadViewers", {
        threadId,
        organizationId: actor.organizationId,
        userId: actor.userId,
        lastViewedAt: now,
      });
    } else if (now - row.lastViewedAt >= VIEW_THROTTLE_MS) {
      await ctx.db.patch("threadViewers", row._id, { lastViewedAt: now });
    }
    return await markThreadItemsRead(
      ctx,
      actor.userId,
      actor.organizationId,
      threadId
    );
  },
});

const typerValidator = v.object({
  userId: v.string(),
  name: v.string(),
  image: v.union(v.string(), v.null()),
  lastTypedAt: v.number(),
});

/** Members other than the viewer who typed in the thread recently. */
export const typingIn = query({
  args: { threadId: v.id("threads") },
  returns: v.array(typerValidator),
  handler: async (ctx, { threadId }) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return [];
    }
    if (!(await ownsThread(ctx, actor, threadId))) {
      return [];
    }
    const since = Date.now() - TYPING_FRESH_MS;
    const rows = await ctx.db
      .query("threadPresence")
      .withIndex("by_threadId_and_lastTypedAt", (q) =>
        q.eq("threadId", threadId).gt("lastTypedAt", since)
      )
      .take(MAX_TYPERS);
    const others = rows.filter((row) => row.userId !== actor.userId);
    if (others.length === 0) {
      return [];
    }
    const members = await workspaceMembers(ctx, actor.organizationId);
    const typers = members.filter((member) =>
      others.some((row) => row.userId === member.userId)
    );
    const withImages = await withAvatars(ctx, typers);
    return others.flatMap((row) => {
      const member = withImages.find((item) => item.userId === row.userId);
      return member
        ? [
            {
              userId: row.userId,
              name: member.name,
              image: member.image,
              lastTypedAt: row.lastTypedAt,
            },
          ]
        : [];
    });
  },
});

/** Cron: drops typing and viewing rows nobody touched for TYPING_TTL_MS. */
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const before = Date.now() - TYPING_TTL_MS;
    const [typers, viewers] = await Promise.all([
      ctx.db
        .query("threadPresence")
        .withIndex("by_lastTypedAt", (q) => q.lt("lastTypedAt", before))
        .take(SWEEP_BATCH),
      ctx.db
        .query("threadViewers")
        .withIndex("by_lastViewedAt", (q) => q.lt("lastViewedAt", before))
        .take(SWEEP_BATCH),
    ]);
    await Promise.all([
      ...typers.map((row) => ctx.db.delete("threadPresence", row._id)),
      ...viewers.map((row) => ctx.db.delete("threadViewers", row._id)),
    ]);
    return null;
  },
});
