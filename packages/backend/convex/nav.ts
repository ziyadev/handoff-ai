import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { needsInputRows } from "./inbox";
import { INBOX_COUNT_CAP } from "./inboxModel";
import {
  findRecentThreads,
  findThreadsByTitle,
  markThreadRead,
  recentThreadsValidator,
  setThreadPinned,
  threadHitValidator,
} from "./navRecent";
import { onlyTasks } from "./taskThreads";
import type { ThreadActor } from "./threadAccess";
import { requireThread, threadReader } from "./threadAccess";
import type { SessionState, ThreadStatus } from "./threadModel";
import { threadKey, WORKSPACE_RUN_AS } from "./threadModel";
import { findActivityHits } from "./threadSearch";

// The navigation's badges in one read. Every count comes from an index range
// of its own and stops at a cap (a badge says "99+" past it), so the shell
// doesn't subscribe to whole thread, session and signal lists for numbers.

/** Counts stop here (the inbox ones at INBOX_COUNT_CAP, the same number). */
export const NAV_COUNT_CAP = 100;
/** One workspace connection row per harness. */
const MAX_CONNECTIONS = 10;

const OPEN_THREAD_STATUSES = [
  "backlog",
  "todo",
  "progress",
  "review",
] as const satisfies readonly ThreadStatus[];

/**
 * "Working now": sessions with a turn starting or running. A session done
 * with its turn (`waiting`), paused or saved away is idle, not working.
 */
const WORKING_SESSION_STATES = [
  "starting",
  "running",
] as const satisfies readonly SessionState[];

const navCountsValidator = v.object({
  /**
   * Open "Needs your input" items (`inbox.needsInput`: asks and pending
   * approvals). The Inbox badge and Home's "Needs you" show this number.
   */
  needsYou: v.number(),
  /** Unread inbox rows that still need something (`inbox.counts.unread`). */
  inboxUnread: v.number(),
  /** Approvals waiting for the viewer, read or not. */
  pendingApprovals: v.number(),
  /** Open threads the viewer started or is assigned to. */
  myOpenThreads: v.number(),
  /** Sessions working right now (a turn starting or running). */
  workingNow: v.number(),
  openSignals: v.number(),
  /** A coding agent's login is dead: runs wait until someone signs in again. */
  needsReconnect: v.boolean(),
});
export type NavCounts = Infer<typeof navCountsValidator>;

const EMPTY: NavCounts = {
  needsYou: 0,
  inboxUnread: 0,
  pendingApprovals: 0,
  myOpenThreads: 0,
  workingNow: 0,
  openSignals: 0,
  needsReconnect: false,
};

const capped = (count: number) => Math.min(count, NAV_COUNT_CAP);

const inboxUnread = async (ctx: QueryCtx, actor: ThreadActor) => {
  const rows = await ctx.db
    .query("inboxItems")
    .withIndex("by_organizationId_and_userId_and_readAt_and_createdAt", (q) =>
      q
        .eq("organizationId", actor.organizationId)
        .eq("userId", actor.userId)
        .eq("readAt", undefined)
    )
    .order("desc")
    .take(INBOX_COUNT_CAP);
  return rows.filter((row) => row.resolvedAt === undefined).length;
};

const pendingApprovals = async (ctx: QueryCtx, actor: ThreadActor) => {
  const rows = await ctx.db
    .query("inboxItems")
    .withIndex(
      "by_orgId_and_userId_and_kind_and_resolvedAt_and_archivedAt",
      (q) =>
        q
          .eq("organizationId", actor.organizationId)
          .eq("userId", actor.userId)
          .eq("kind", "approval")
          .eq("resolvedAt", undefined)
          .eq("archivedAt", undefined)
    )
    .take(INBOX_COUNT_CAP);
  return rows.length;
};

const myOpenThreads = async (ctx: QueryCtx, actor: ThreadActor) => {
  const { organizationId, userId } = actor;
  const lists = await Promise.all(
    OPEN_THREAD_STATUSES.flatMap((status) => [
      ctx.db
        .query("threads")
        .withIndex("by_organizationId_and_createdBy_and_status", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("createdBy", userId)
            .eq("status", status)
        )
        .take(NAV_COUNT_CAP),
      ctx.db
        .query("threads")
        .withIndex("by_organizationId_and_assigneeUserId_and_status", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("assigneeUserId", userId)
            .eq("status", status)
        )
        .take(NAV_COUNT_CAP),
    ])
  );
  return capped(
    new Set(onlyTasks(lists.flat()).map((thread) => thread._id)).size
  );
};

const workingSessions = async (ctx: QueryCtx, organizationId: string) => {
  const lists = await Promise.all(
    WORKING_SESSION_STATES.map((state) =>
      ctx.db
        .query("sessions")
        .withIndex("by_organizationId_and_state_and_startedAt", (q) =>
          q.eq("organizationId", organizationId).eq("state", state)
        )
        .take(NAV_COUNT_CAP)
    )
  );
  return capped(lists.flat().length);
};

const openSignals = async (ctx: QueryCtx, organizationId: string) => {
  const rows = await ctx.db
    .query("signals")
    .withIndex("by_organizationId_and_status_and_lastSeenAt", (q) =>
      q.eq("organizationId", organizationId).eq("status", "open")
    )
    .take(NAV_COUNT_CAP);
  return rows.length;
};

/** Lost its login: marked for a new sign-in, or refused by a check. */
const isDeadLogin = (row: Doc<"harnessConnections">) =>
  row.status === "error" ||
  (row.status === "connected" && row.needsReconnect === true);

const needsReconnect = async (ctx: QueryCtx, organizationId: string) => {
  const rows = await ctx.db
    .query("harnessConnections")
    .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", WORKSPACE_RUN_AS)
    )
    .take(MAX_CONNECTIONS);
  return rows.some(isDeadLogin);
};

/** Badge counts of the active workspace for the viewer (zeros without one). */
export const counts = query({
  args: {},
  returns: navCountsValidator,
  handler: async (ctx): Promise<NavCounts> => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return EMPTY;
    }
    const { organizationId } = actor;
    const [needs, unread, approvals, threads, sessions, signals, reconnect] =
      await Promise.all([
        needsInputRows(ctx, actor),
        inboxUnread(ctx, actor),
        pendingApprovals(ctx, actor),
        myOpenThreads(ctx, actor),
        workingSessions(ctx, organizationId),
        openSignals(ctx, organizationId),
        needsReconnect(ctx, organizationId),
      ]);
    return {
      needsYou: capped(needs.length),
      inboxUnread: unread,
      pendingApprovals: approvals,
      myOpenThreads: threads,
      workingNow: sessions,
      openSignals: signals,
      needsReconnect: reconnect,
    };
  },
});

/**
 * The sidebar's threads: the viewer's pinned threads, the ones that need
 * them, and the open ones they started, own or took part in, newest activity
 * first (navRecent.ts).
 */
export const recentThreads = query({
  args: {},
  returns: recentThreadsValidator,
  handler: async (ctx) => {
    const actor = await threadReader(ctx);
    return actor ? await findRecentThreads(ctx, actor) : [];
  },
});

/** Search hits come back at most this many (titles first, then what was said). */
const SEARCH_RESULTS_MAX = 12;
const SEARCH_TEXT_MAX = 200;

const searchHitValidator = v.object({
  ...threadHitValidator.fields,
  /** Where it matched when not in the title: a message, update or report line. */
  line: v.optional(v.string()),
});
export type SearchHit = Infer<typeof searchHitValidator>;

/**
 * Tasks of the active workspace by key, title, or anything said in them
 * (messages, agents' updates and reports; full-text). Title hits come
 * first; a task found only by what was said carries the matching line
 * (command palette, Tasks search).
 */
export const searchThreads = query({
  args: { text: v.string() },
  returns: v.array(searchHitValidator),
  handler: async (ctx, { text }): Promise<SearchHit[]> => {
    const actor = await threadReader(ctx);
    const search = text.trim().slice(0, SEARCH_TEXT_MAX);
    if (!actor || search.length === 0) {
      return [];
    }
    const [titles, said] = await Promise.all([
      findThreadsByTitle(ctx, actor.organizationId, search),
      findActivityHits(ctx, actor.organizationId, search, SEARCH_RESULTS_MAX),
    ]);
    const seen = new Set(titles.map((hit) => hit.key));
    const hits: SearchHit[] = [...titles];
    for (const { line, thread } of said) {
      const key = threadKey(thread.number);
      if (!seen.has(key)) {
        seen.add(key);
        hits.push({ key, title: thread.title, status: thread.status, line });
      }
    }
    return hits.slice(0, SEARCH_RESULTS_MAX);
  },
});

/** The viewer has read the thread up to now. Nothing without a workspace. */
export const markRead = mutation({
  args: { key: v.string() },
  returns: v.null(),
  handler: async (ctx, { key }) => {
    const actor = await threadReader(ctx);
    if (actor) {
      await markThreadRead(ctx, actor, key);
    }
    return null;
  },
});

/** Pins the thread to the top of the viewer's own sidebar, or unpins it. */
export const setPinned = mutation({
  args: { threadId: v.id("threads"), pinned: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { threadId, pinned }) => {
    const actor = await threadReader(ctx);
    if (actor) {
      await requireThread(ctx, threadId, actor.organizationId);
      await setThreadPinned(ctx, actor, threadId, pinned);
    }
    return null;
  },
});
