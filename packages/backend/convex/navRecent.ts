import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { isClosedThread } from "./agentActivity";
import { onlyTasks } from "./taskThreads";
import type { ThreadActor } from "./threadAccess";
import type { SessionState, ThreadStatus } from "./threadModel";
import {
  isChatThread,
  parseThreadKey,
  threadError,
  threadKey,
  threadStatusValidator,
  userKey,
} from "./threadModel";

// The sidebar's recent threads (nav.recentThreads) and the viewer's own marks
// on them (read, pinned). Every read is an index range with a cap, and no row
// costs a read of its own except a pinned thread outside those ranges.
//
// It never reads threadAgents: a worker's row changes with every progress
// flush and would re-run this for everyone. Whether a thread is working comes
// from the lead's turn (on the thread) and running sessions, whose rows are
// rewritten at most every PROGRESS_TOUCH_MS while they stream.

/** Rows under "Recent". */
export const RECENT_MAX = 15;
/** Rows under "Needs you". */
export const NEEDS_YOU_MAX = 10;
/** Pins per member and workspace. */
export const PINS_MAX = 20;
/** The viewer's started / assigned threads read per open status. */
const OWN_PER_STATUS = 40;
/**
 * The workspace's newest threads per open status, searched for ones the
 * viewer only took part in (`humanUserIds` is a list, so it has no index).
 */
const TOOK_PART_WINDOW = 50;
/** Running sessions read per state. */
const BUSY_SESSIONS_MAX = 50;
/** Read marks loaded, most recently read first. */
export const READ_MARKS_MAX = 200;
const SEARCH_HITS = 8;
const SEARCH_TEXT_MAX = 200;

const OPEN_STATUSES = [
  "backlog",
  "todo",
  "progress",
  "review",
] as const satisfies readonly ThreadStatus[];

const BUSY_STATES = [
  "starting",
  "running",
] as const satisfies readonly SessionState[];

const recentThreadValidator = v.object({
  _id: v.id("threads"),
  key: v.string(),
  title: v.string(),
  status: threadStatusValidator,
  /** An agent's turn or session is running on it right now. */
  working: v.boolean(),
  /** An approval, a question or the budget waits on a person. */
  needsYou: v.boolean(),
  /** Someone else wrote since the viewer last read it. */
  unread: v.boolean(),
  pinned: v.boolean(),
  /** Last activity (ms). */
  at: v.number(),
});
export const recentThreadsValidator = v.array(recentThreadValidator);
export type RecentThread = Infer<typeof recentThreadValidator>;

export const threadHitValidator = v.object({
  key: v.string(),
  title: v.string(),
  status: threadStatusValidator,
});

type Mark = Doc<"threadMarks">;

const ownThreads = (ctx: QueryCtx, actor: ThreadActor, status: ThreadStatus) =>
  Promise.all([
    ctx.db
      .query("threads")
      .withIndex(
        "by_organizationId_and_createdBy_and_status_and_updatedAt",
        (q) =>
          q
            .eq("organizationId", actor.organizationId)
            .eq("createdBy", actor.userId)
            .eq("status", status)
      )
      .order("desc")
      .take(OWN_PER_STATUS),
    ctx.db
      .query("threads")
      .withIndex(
        "by_organizationId_and_assigneeUserId_and_status_and_updatedAt",
        (q) =>
          q
            .eq("organizationId", actor.organizationId)
            .eq("assigneeUserId", actor.userId)
            .eq("status", status)
      )
      .order("desc")
      .take(OWN_PER_STATUS),
  ]);

const tookPart = async (
  ctx: QueryCtx,
  actor: ThreadActor,
  status: ThreadStatus
) => {
  const newest = await ctx.db
    .query("threads")
    .withIndex("by_organizationId_and_status_and_updatedAt", (q) =>
      q.eq("organizationId", actor.organizationId).eq("status", status)
    )
    .order("desc")
    .take(TOOK_PART_WINDOW);
  return newest.filter(
    (thread) =>
      !isChatThread(thread) && thread.humanUserIds?.includes(actor.userId)
  );
};

/** The viewer's open threads, each once, newest activity first. */
const openThreadsOf = async (ctx: QueryCtx, actor: ThreadActor) => {
  const lists = await Promise.all(
    OPEN_STATUSES.map(async (status) => {
      const [own, others] = await Promise.all([
        ownThreads(ctx, actor, status),
        tookPart(ctx, actor, status),
      ]);
      return onlyTasks([...own.flat(), ...others]);
    })
  );
  const byId = new Map(lists.flat().map((thread) => [thread._id, thread]));
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
};

const busyThreadIds = async (ctx: QueryCtx, organizationId: string) => {
  const lists = await Promise.all(
    BUSY_STATES.map((state) =>
      ctx.db
        .query("sessions")
        .withIndex("by_organizationId_and_state_and_startedAt", (q) =>
          q.eq("organizationId", organizationId).eq("state", state)
        )
        .order("desc")
        .take(BUSY_SESSIONS_MAX)
    )
  );
  return new Set(lists.flat().map((session) => session.threadId));
};

const pinnedMarks = (ctx: QueryCtx, actor: ThreadActor) =>
  ctx.db
    .query("threadMarks")
    .withIndex("by_organizationId_and_userId_and_pinnedAt", (q) =>
      q
        .eq("organizationId", actor.organizationId)
        .eq("userId", actor.userId)
        .gt("pinnedAt", 0)
    )
    .take(PINS_MAX);

/**
 * When the viewer last read each thread. A thread without a mark counts as
 * read up to the viewer's first mark (so threads from before marks existed
 * aren't all unread), or up to the oldest mark loaded when there are more.
 */
const readTimes = async (ctx: QueryCtx, actor: ThreadActor) => {
  const marks = await ctx.db
    .query("threadMarks")
    .withIndex("by_organizationId_and_userId_and_readAt", (q) =>
      q
        .eq("organizationId", actor.organizationId)
        .eq("userId", actor.userId)
        .gt("readAt", 0)
    )
    .order("desc")
    .take(READ_MARKS_MAX);
  const byThread = new Map(marks.map((mark) => [mark.threadId, mark.readAt]));
  const floor =
    marks.length === READ_MARKS_MAX
      ? (marks.at(-1)?.readAt ?? 0)
      : Math.min(...marks.map((mark) => mark._creationTime));
  return (threadId: Id<"threads">) => byThread.get(threadId) ?? floor;
};

/** Pinned threads in pin order; the ones not already loaded are fetched. */
const pinnedThreads = async (
  ctx: QueryCtx,
  organizationId: string,
  pins: readonly Mark[],
  loaded: readonly Doc<"threads">[]
) => {
  const byId = new Map(loaded.map((thread) => [thread._id, thread]));
  const threads = await Promise.all(
    pins.map(
      async ({ threadId }) =>
        byId.get(threadId) ?? (await ctx.db.get("threads", threadId))
    )
  );
  return threads.filter(
    (thread) => thread !== null && thread.organizationId === organizationId
  ) as Doc<"threads">[];
};

const waitsOnPerson = (thread: Doc<"threads">) =>
  thread.attention === "needs-you" && !isClosedThread(thread);

/**
 * What the sidebar lists: threads that need a person first, then the pinned
 * ones in pin order, then the rest, newest activity first.
 */
export const findRecentThreads = async (
  ctx: QueryCtx,
  actor: ThreadActor
): Promise<RecentThread[]> => {
  const { organizationId, userId } = actor;
  const [open, busy, pins, readAt] = await Promise.all([
    openThreadsOf(ctx, actor),
    busyThreadIds(ctx, organizationId),
    pinnedMarks(ctx, actor),
    readTimes(ctx, actor),
  ]);
  const pinned = await pinnedThreads(ctx, organizationId, pins, open);
  const pinnedIds = new Set(pinned.map((thread) => thread._id));
  const waiting = [
    ...open,
    ...pinned.filter((thread) => !open.includes(thread)),
  ]
    .filter(waitsOnPerson)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, NEEDS_YOU_MAX);
  const shown = new Set(waiting.map((thread) => thread._id));
  const rows = [
    ...waiting,
    ...pinned.filter((thread) => !shown.has(thread._id)),
    ...open
      .filter((thread) => !(shown.has(thread._id) || pinnedIds.has(thread._id)))
      .slice(0, RECENT_MAX),
  ];
  const viewer = userKey(userId);
  return rows.map((thread) => {
    const { lastUpdate } = thread;
    return {
      _id: thread._id,
      key: threadKey(thread.number),
      title: thread.title,
      status: thread.status,
      working:
        !isClosedThread(thread) &&
        (thread.orchestrator.running || busy.has(thread._id)),
      needsYou: waitsOnPerson(thread),
      unread:
        lastUpdate !== undefined &&
        lastUpdate.authorKey !== viewer &&
        lastUpdate.at > readAt(thread._id),
      pinned: pinnedIds.has(thread._id),
      at: thread.updatedAt,
    };
  });
};

const threadByKey = async (
  ctx: QueryCtx,
  organizationId: string,
  key: string
) => {
  const number = parseThreadKey(key);
  return number === null
    ? null
    : await ctx.db
        .query("threads")
        .withIndex("by_organizationId_and_number", (q) =>
          q.eq("organizationId", organizationId).eq("number", number)
        )
        .unique();
};

/** Title search over the whole workspace, an exact key first. */
export const findThreadsByTitle = async (
  ctx: QueryCtx,
  organizationId: string,
  text: string
): Promise<Infer<typeof threadHitValidator>[]> => {
  const search = text.trim().slice(0, SEARCH_TEXT_MAX);
  if (search.length === 0) {
    return [];
  }
  const [exact, hits] = await Promise.all([
    threadByKey(ctx, organizationId, search.toUpperCase()),
    ctx.db
      .query("threads")
      .withSearchIndex("search_title", (q) =>
        q.search("title", search).eq("organizationId", organizationId)
      )
      .take(SEARCH_HITS),
  ]);
  const found = [
    ...(exact ? [exact] : []),
    ...hits.filter(
      (thread) => thread._id !== exact?._id && !isChatThread(thread)
    ),
  ];
  return found.slice(0, SEARCH_HITS).map((thread) => ({
    key: threadKey(thread.number),
    title: thread.title,
    status: thread.status,
  }));
};

const markOf = (
  ctx: MutationCtx,
  actor: ThreadActor,
  threadId: Id<"threads">
) =>
  ctx.db
    .query("threadMarks")
    .withIndex("by_organizationId_and_userId_and_threadId", (q) =>
      q
        .eq("organizationId", actor.organizationId)
        .eq("userId", actor.userId)
        .eq("threadId", threadId)
    )
    .unique();

/**
 * Marks the thread read. No write when nothing was said since the last time,
 * so opening a quiet thread again doesn't re-run the sidebar.
 */
export const markThreadRead = async (
  ctx: MutationCtx,
  actor: ThreadActor,
  key: string
): Promise<void> => {
  const thread = await threadByKey(ctx, actor.organizationId, key);
  if (!thread) {
    return;
  }
  const mark = await markOf(ctx, actor, thread._id);
  if (!mark) {
    await ctx.db.insert("threadMarks", {
      ...actor,
      threadId: thread._id,
      readAt: Date.now(),
    });
  } else if (mark.readAt === 0 || mark.readAt < (thread.lastUpdate?.at ?? 0)) {
    await ctx.db.patch("threadMarks", mark._id, { readAt: Date.now() });
  }
};

export const setThreadPinned = async (
  ctx: MutationCtx,
  actor: ThreadActor,
  threadId: Id<"threads">,
  pinned: boolean
): Promise<void> => {
  const mark = await markOf(ctx, actor, threadId);
  if ((mark?.pinnedAt !== undefined) === pinned) {
    return;
  }
  if (!pinned) {
    if (mark) {
      await ctx.db.patch("threadMarks", mark._id, { pinnedAt: undefined });
    }
    return;
  }
  if ((await pinnedMarks(ctx, actor)).length >= PINS_MAX) {
    throw threadError(
      "invalid",
      `You can pin ${PINS_MAX} threads. Unpin one first.`
    );
  }
  const pinnedAt = Date.now();
  if (mark) {
    await ctx.db.patch("threadMarks", mark._id, { pinnedAt });
  } else {
    await ctx.db.insert("threadMarks", {
      ...actor,
      threadId,
      readAt: 0,
      pinnedAt,
    });
  }
};
