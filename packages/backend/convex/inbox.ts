import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { clientPurpose, describeApproval } from "./approvalPlain";
import type { AskQuestion } from "./askFormModel";
import type {
  InboxActor,
  InboxDetail,
  InboxFilter,
  InboxKind,
  InboxView,
} from "./inboxModel";
import {
  INBOX_BULK_MAX,
  INBOX_COUNT_CAP,
  INBOX_PAGE_MAX,
  inboxCountsValidator,
  inboxFilterValidator,
  inboxViewValidator,
  kindOfFilter,
  NEEDS_INPUT_KINDS,
  needsInputItemValidator,
  needsYourInput,
  STANDING_KINDS,
  tailOf,
} from "./inboxModel";
import { markThreadItemsRead, notifyActivity } from "./inboxNotify";
import { migrations } from "./migrations";
import { getAvatarUrl } from "./profile";
import type { ThreadActor } from "./threadAccess";
import { requireThread, threadReader } from "./threadAccess";
import type { MemberInfo } from "./threadCore";
import { workspaceMembers } from "./threadCore";
import type { ActivityInput } from "./threadModel";
import {
  agentDisplayName,
  changeRows,
  isLeadAgent,
  threadKey,
  userIdOfKey,
} from "./threadModel";

// The viewer's inbox in the active workspace (rows written by inboxNotify.ts).
// Reads and writes are limited to the viewer's own rows; approving, denying
// and replying go through threads.resolveApproval / threads.sendMessage.

const SESSION_TAIL_MAX = 1200;
const MAX_APPROVALS_PER_THREAD = 100;

// ---- Reads -------------------------------------------------------------------------

/** The viewer's unresolved, unarchived rows of one kind (capped). */
const unresolvedRows = (ctx: QueryCtx, actor: ThreadActor, kind: InboxKind) =>
  ctx.db
    .query("inboxItems")
    .withIndex(
      "by_orgId_and_userId_and_kind_and_resolvedAt_and_archivedAt",
      (q) =>
        q
          .eq("organizationId", actor.organizationId)
          .eq("userId", actor.userId)
          .eq("kind", kind)
          .eq("resolvedAt", undefined)
          .eq("archivedAt", undefined)
    )
    .take(INBOX_COUNT_CAP);

/** Unresolved rows of the STANDING_KINDS (all of them, or just `kind`). */
const standingRows = async (
  ctx: QueryCtx,
  actor: ThreadActor,
  kind: InboxKind | undefined
): Promise<Doc<"inboxItems">[]> => {
  const kinds = STANDING_KINDS.filter((item) => !kind || item === kind);
  const lists = await Promise.all(
    kinds.map((item) => unresolvedRows(ctx, actor, item))
  );
  return lists.flat();
};

// Rows the viewer still has to act on: unread and unresolved, plus standing
// rows (pending approvals, assignments, blocked runs) even once read. The
// reads are capped (a to-do list is small), then merged newest first.
const needsAttentionRows = async (
  ctx: QueryCtx,
  actor: ThreadActor,
  kind: InboxKind | undefined
): Promise<Doc<"inboxItems">[]> => {
  const [unread, pending] = await Promise.all([
    orderedRows(ctx, actor, "unread").take(INBOX_COUNT_CAP),
    standingRows(ctx, actor, kind),
  ]);
  const byId = new Map<Id<"inboxItems">, Doc<"inboxItems">>();
  for (const row of [...unread, ...pending]) {
    if (row.resolvedAt === undefined && (!kind || row.kind === kind)) {
      byId.set(row._id, row);
    }
  }
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt);
};

const orderedRows = (
  ctx: QueryCtx,
  actor: ThreadActor,
  filter: InboxFilter
) => {
  const { organizationId, userId } = actor;
  if (filter === "unread") {
    return ctx.db
      .query("inboxItems")
      .withIndex("by_organizationId_and_userId_and_readAt_and_createdAt", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("userId", userId)
          .eq("readAt", undefined)
      )
      .order("desc");
  }
  if (filter === "read") {
    // Read and not archived, most recently read first.
    return ctx.db
      .query("inboxItems")
      .withIndex("by_organizationId_and_userId_and_readAt_and_createdAt", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("userId", userId)
          .gt("readAt", 0)
      )
      .order("desc")
      .filter((q) => q.eq(q.field("archivedAt"), undefined));
  }
  if (filter === "archived") {
    return ctx.db
      .query("inboxItems")
      .withIndex(
        "by_organizationId_and_userId_and_archivedAt_and_createdAt",
        (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("userId", userId)
            .gt("archivedAt", 0)
      )
      .order("desc");
  }
  return ctx.db
    .query("inboxItems")
    .withIndex(
      "by_organizationId_and_userId_and_archivedAt_and_createdAt",
      (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("userId", userId)
          .eq("archivedAt", undefined)
    )
    .order("desc");
};

const SYSTEM_ACTOR: InboxActor = {
  kind: "system",
  key: "system",
  name: "Handoff",
  image: null,
};

/**
 * What one inbox read shares across its rows: the members, and each
 * person's avatar and each thread looked up once.
 */
interface ReadScope {
  avatars: Map<string, Promise<string | null>>;
  members: readonly MemberInfo[];
  threads: Map<Id<"threads">, Promise<Doc<"threads"> | null>>;
}

const readScope = (members: readonly MemberInfo[]): ReadScope => ({
  avatars: new Map(),
  members,
  threads: new Map(),
});

const avatarOf = (ctx: QueryCtx, scope: ReadScope, userId: string) => {
  const known = scope.avatars.get(userId);
  if (known) {
    return known;
  }
  const url = getAvatarUrl(ctx, userId);
  scope.avatars.set(userId, url);
  return url;
};

/** The live thread doc (older rows, assignments), read once per inbox read. */
const threadDoc = (
  ctx: QueryCtx,
  scope: ReadScope,
  threadId: Id<"threads">
) => {
  const known = scope.threads.get(threadId);
  if (known) {
    return known;
  }
  const doc = ctx.db.get("threads", threadId);
  scope.threads.set(threadId, doc);
  return doc;
};

/**
 * A row's thread as the inbox shows it: from the row itself (written with
 * it), else (older rows) the live thread. Null when the thread is gone.
 */
const threadRefOf = async (
  ctx: QueryCtx,
  scope: ReadScope,
  row: Doc<"inboxItems">,
  threadId: Id<"threads">
): Promise<{ _id: Id<"threads">; key: string; title: string } | null> => {
  if (row.threadNumber !== undefined && row.threadTitle !== undefined) {
    return {
      _id: threadId,
      key: threadKey(row.threadNumber),
      title: row.threadTitle,
    };
  }
  const thread = await threadDoc(ctx, scope, threadId);
  return thread
    ? { _id: thread._id, key: threadKey(thread.number), title: thread.title }
    : null;
};

const actorOf = async (
  ctx: QueryCtx,
  scope: ReadScope,
  row: Doc<"inboxItems">,
  threadId: Id<"threads">,
  viewerId: string
): Promise<InboxActor> => {
  const { actorKey } = row;
  if (!actorKey) {
    return SYSTEM_ACTOR;
  }
  const userId = userIdOfKey(actorKey);
  if (userId) {
    const member = scope.members.find((item) => item.userId === userId);
    return {
      kind: "human",
      key: actorKey,
      userId,
      isYou: userId === viewerId,
      name: member?.name ?? "Former member",
      image: (await avatarOf(ctx, scope, userId)) ?? member?.image ?? null,
    };
  }
  if (row.actorView?.key === actorKey) {
    return { ...row.actorView, image: null };
  }
  // An older row: the agent as it is now.
  const thread = await threadDoc(ctx, scope, threadId);
  if (!thread) {
    return { kind: "system", key: actorKey, name: `@${actorKey}`, image: null };
  }
  const agent = await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) =>
      q.eq("threadId", thread._id).eq("key", actorKey)
    )
    .unique();
  if (!agent) {
    return { kind: "system", key: actorKey, name: `@${actorKey}`, image: null };
  }
  if (agent.kind === "orchestrator") {
    const orchestrator = await ctx.db.get(
      "orchestrators",
      agent.orchestratorId
    );
    return {
      kind: "orchestrator",
      key: agent.key,
      name: agent.name,
      image: null,
      icon: orchestrator?.icon,
      isLead: isLeadAgent(agent, thread),
    };
  }
  return {
    kind: "worker",
    key: agent.key,
    name: agentDisplayName(agent.name, agent.key),
    image: null,
    harnessId: agent.harnessId,
  };
};

const nameOfKey = (key: string | undefined, members: readonly MemberInfo[]) => {
  const userId = userIdOfKey(key);
  if (!userId) {
    return key ? `@${key}` : undefined;
  }
  return members.find((row) => row.userId === userId)?.name ?? "Former member";
};

const assignmentDetail = (
  row: Doc<"inboxItems">,
  thread: Doc<"threads">
): InboxDetail => ({
  kind: "assignment",
  current: thread.assigneeUserId === row.userId,
  ...(thread.assigneeUserId ? { assigneeUserId: thread.assigneeUserId } : {}),
});

const connectionDetail = async (
  ctx: QueryCtx,
  row: Doc<"inboxItems">
): Promise<InboxDetail> => {
  const session = row.sessionId
    ? await ctx.db.get("sessions", row.sessionId)
    : null;
  return {
    kind: "connection",
    harnessId: session?.harnessId ?? "",
    reason: session?.error ?? row.preview,
    ...(session ? { sessionAgentKey: session.agentKey } : {}),
    ...(session?.errorCode ? { errorCode: session.errorCode } : {}),
    ...(session?.limitResetsAt === undefined
      ? {}
      : { resetsAt: session.limitResetsAt }),
  };
};

/** A review row's PR card: its own entry, or ("ready for review") the session's card. */
const prCardOf = async (
  ctx: QueryCtx,
  row: Doc<"inboxItems">,
  activity: Doc<"threadActivities"> | null
): Promise<Doc<"threadActivities"> | null> => {
  if (activity?.type === "pr") {
    return activity;
  }
  const { threadId } = row;
  if (!threadId) {
    return null;
  }
  const cards = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", "pr")
    )
    .order("desc")
    .take(MAX_APPROVALS_PER_THREAD);
  return (
    cards.find(
      (item) => item.type === "pr" && item.sessionId === row.sessionId
    ) ?? null
  );
};

type ApprovalRow = Extract<Doc<"threadActivities">, { type: "approval" }>;

/** An approval's live detail: its state, the old diff rows and the structured ask. */
const approvalDetail = (
  activity: ApprovalRow,
  members: readonly MemberInfo[]
): InboxDetail => ({
  kind: "approval",
  question: activity.question,
  detail: activity.detail,
  state: activity.state,
  ...(activity.supersededReason
    ? { supersededReason: activity.supersededReason }
    : {}),
  resolvedByName: nameOfKey(activity.resolvedBy, members),
  resolvedAt: activity.resolvedAt,
  ...(activity.change && activity.purpose?.kind === "workspace_change"
    ? {
        change: {
          target: activity.change.target.label,
          rows: changeRows(activity.change.before, activity.change.after),
          capability: activity.purpose.capability,
        },
      }
    : {}),
  ...(activity.purpose ? { purpose: clientPurpose(activity.purpose) } : {}),
  ...(activity.change ? { rawChange: activity.change } : {}),
  ...(activity.canUndo === undefined ? {} : { canUndo: activity.canUndo }),
  ...(activity.askFirst ? { askFirst: activity.askFirst } : {}),
});

/** Detail of the kinds that point at a timeline entry or a failed session. */
const activityDetailOf = async (
  ctx: QueryCtx,
  row: Doc<"inboxItems">,
  members: readonly MemberInfo[]
): Promise<InboxDetail | null> => {
  const activity = row.activityId
    ? await ctx.db.get("threadActivities", row.activityId)
    : null;
  if (row.kind === "failure") {
    const session = row.sessionId
      ? await ctx.db.get("sessions", row.sessionId)
      : null;
    const raw = session?.error ?? "";
    return {
      kind: "failure",
      reason: row.title,
      ...(raw && raw !== row.title
        ? { tail: tailOf(raw, SESSION_TAIL_MAX) }
        : {}),
      ...(session ? { sessionAgentKey: session.agentKey } : {}),
    };
  }
  if (activity?.type === "approval") {
    return approvalDetail(activity, members);
  }
  if (activity?.type === "message") {
    return { kind: "mention", body: activity.body };
  }
  if (row.kind !== "review") {
    return null;
  }
  const card = await prCardOf(ctx, row, activity);
  if (card?.type !== "pr") {
    return null;
  }
  return {
    kind: "review",
    number: card.number,
    title: card.title,
    url: card.url,
    branch: card.branch,
    state: card.state,
    additions: card.additions,
    deletions: card.deletions,
    files: card.files,
    checks: card.checks,
  };
};

/** An ask's quick replies, or an approval's capability, from its timeline row. */
const answerOf = async (
  ctx: QueryCtx,
  row: Doc<"inboxItems">
): Promise<{
  approveLabel?: string;
  capability?: string;
  choices?: string[];
  headline?: string;
  questions?: AskQuestion[];
  intro?: string;
}> => {
  const activity = row.activityId
    ? await ctx.db.get("threadActivities", row.activityId)
    : null;
  if (activity?.type === "message" && activity.ask?.questions) {
    return { questions: activity.ask.questions, intro: activity.body };
  }
  if (activity?.type === "message" && activity.ask?.choices) {
    return { choices: activity.ask.choices };
  }
  if (activity?.type !== "approval") {
    return {};
  }
  const plain = describeApproval(activity);
  return {
    headline: plain.headline,
    approveLabel: plain.yes,
    ...(activity.purpose?.kind === "workspace_change"
      ? { capability: activity.purpose.capability }
      : {}),
  };
};

const detailOf = async (
  ctx: QueryCtx,
  scope: ReadScope,
  row: Doc<"inboxItems">,
  threadId: Id<"threads">
): Promise<InboxDetail | null> => {
  if (row.kind === "assignment") {
    // Whether it is still theirs: the live assignee.
    const thread = await threadDoc(ctx, scope, threadId);
    return thread ? assignmentDetail(row, thread) : null;
  }
  if (row.kind === "connection") {
    return await connectionDetail(ctx, row);
  }
  if (row.kind === "request") {
    const open = row.resolvedAt === undefined;
    const { choices, questions, intro } = open ? await answerOf(ctx, row) : {};
    return {
      kind: "request",
      question: row.title,
      open,
      ...(choices ? { choices } : {}),
      ...(questions ? { questions } : {}),
      ...(intro ? { intro } : {}),
      ...(row.activityId ? { activityId: row.activityId } : {}),
    };
  }
  return await activityDetailOf(ctx, row, scope.members);
};

/** Fields every view shares. */
const baseView = (row: Doc<"inboxItems">) => ({
  _id: row._id,
  kind: row.kind,
  title: row.title,
  preview: row.preview,
  createdAt: row.createdAt,
  readAt: row.readAt,
  archivedAt: row.archivedAt,
  activityId: row.activityId,
  sessionId: row.sessionId,
});

/** A `routine` row: no thread; the routine, live (null detail status once removed). */
const routineView = async (
  ctx: QueryCtx,
  row: Doc<"inboxItems">
): Promise<InboxView | null> => {
  if (!row.routineId) {
    return null;
  }
  const routine = await ctx.db.get("routines", row.routineId);
  return {
    ...baseView(row),
    resolvedAt: row.resolvedAt,
    routine: { _id: row.routineId, name: routine?.name ?? "Removed routine" },
    actor: SYSTEM_ACTOR,
    detail: {
      kind: "routine",
      status: routine?.status ?? null,
      ...(routine?.pauseReason ? { pauseReason: routine.pauseReason } : {}),
    },
  };
};

const toView = async (
  ctx: QueryCtx,
  scope: ReadScope,
  row: Doc<"inboxItems">
): Promise<InboxView | null> => {
  const { threadId } = row;
  if (!threadId) {
    return await routineView(ctx, row);
  }
  const [thread, actor, detail] = await Promise.all([
    threadRefOf(ctx, scope, row, threadId),
    actorOf(ctx, scope, row, threadId, row.userId),
    detailOf(ctx, scope, row, threadId),
  ]);
  if (!thread) {
    return null;
  }
  return {
    ...baseView(row),
    resolvedAt:
      row.resolvedAt ??
      (detail?.kind === "approval" && detail.state !== "pending"
        ? (detail.resolvedAt ?? row.createdAt)
        : undefined),
    thread,
    actor,
    detail,
  };
};

const EMPTY_PAGE = { page: [], isDone: true, continueCursor: "" };

/**
 * The viewer's inbox, newest first, one filter at a time (paginated). `open`
 * and the kind filters are capped lists of what still needs attention, so
 * they come back as a single final page.
 */
export const list = query({
  args: {
    filter: inboxFilterValidator,
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(inboxViewValidator),
  handler: async (ctx, { filter, paginationOpts }) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return EMPTY_PAGE;
    }
    if (paginationOpts.numItems > INBOX_PAGE_MAX) {
      throw new ConvexError(`Ask for at most ${INBOX_PAGE_MAX} items.`);
    }
    const kind = kindOfFilter[filter];
    const isOpenView = filter === "open" || kind !== undefined;
    // Bound each page's reads; a short page comes back with a splitCursor.
    const result = isOpenView
      ? {
          page: await needsAttentionRows(ctx, actor, kind),
          isDone: true,
          continueCursor: "",
        }
      : await orderedRows(ctx, actor, filter).paginate({
          ...paginationOpts,
          maximumRowsRead: Math.min(
            paginationOpts.maximumRowsRead ?? INBOX_PAGE_MAX,
            INBOX_PAGE_MAX
          ),
        });
    const scope = readScope(await workspaceMembers(ctx, actor.organizationId));
    const views = await Promise.all(
      result.page.map((row) => toView(ctx, scope, row))
    );
    return {
      ...result,
      page: views.filter((view): view is InboxView => view !== null),
    };
  },
});

/** Badge numbers: unread (per kind too) and approvals still waiting (capped at 100). */
export const counts = query({
  args: {},
  returns: inboxCountsValidator,
  handler: async (ctx) => {
    const byKind: Record<InboxKind, number> = {
      approval: 0,
      mention: 0,
      review: 0,
      failure: 0,
      assignment: 0,
      connection: 0,
      routine: 0,
      request: 0,
    };
    const actor = await threadReader(ctx);
    if (!actor) {
      return { unread: 0, approvalsPending: 0, open: 0, byKind };
    }
    const [unread, standing] = await Promise.all([
      orderedRows(ctx, actor, "unread").take(INBOX_COUNT_CAP),
      standingRows(ctx, actor, undefined),
    ]);
    const pending = standing.filter((row) => row.kind === "approval");
    // Resolved rows (answered approvals, recovered failures) need nothing;
    // older ones may predate resolve-implies-read, so they never count.
    const open = unread.filter((row) => row.resolvedAt === undefined);
    // Default view: unread open rows, plus standing rows already read.
    const openRows = new Map(open.map((row) => [row._id, row]));
    for (const row of standing) {
      openRows.set(row._id, row);
    }
    for (const row of openRows.values()) {
      byKind[row.kind] += 1;
    }
    return {
      unread: open.length,
      approvalsPending: pending.length,
      open: openRows.size,
      byKind,
    };
  },
});

/**
 * The viewer's open "Needs your input" rows, newest first: the ONE
 * definition of "needs you" (inboxModel.needsYourInput). `needsInput`
 * lists them and `nav.counts` counts them (the Inbox badge and Home's
 * "Needs you" are the same set).
 */
export const needsInputRows = async (
  ctx: QueryCtx,
  actor: ThreadActor
): Promise<Doc<"inboxItems">[]> => {
  const lists = await Promise.all(
    NEEDS_INPUT_KINDS.map((kind) => unresolvedRows(ctx, actor, kind))
  );
  return lists
    .flat()
    .filter((row) => row.threadId !== undefined && needsYourInput(row))
    .sort((a, b) => b.createdAt - a.createdAt);
};

/**
 * The viewer's open "Needs your input" items, newest first: an agent's ask
 * (request_human, a worker's question) or a pending approval. Nothing else
 * belongs here, so this is the feed OS notifications subscribe to (notify
 * on a new `_id`; it leaves the list once answered or the thread closes).
 * Each item carries what answering it from Home or the Inbox needs: who
 * asked, the quick replies, an approval's capability.
 */
export const needsInput = query({
  args: {},
  returns: v.array(needsInputItemValidator),
  handler: async (ctx) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return [];
    }
    const rows = await needsInputRows(ctx, actor);
    const scope = readScope(await workspaceMembers(ctx, actor.organizationId));
    const items = await Promise.all(
      rows.map(async (row) => {
        const { threadId } = row;
        if (!threadId || (row.kind !== "request" && row.kind !== "approval")) {
          return null;
        }
        const [thread, from, answer] = await Promise.all([
          threadRefOf(ctx, scope, row, threadId),
          actorOf(ctx, scope, row, threadId, actor.userId),
          answerOf(ctx, row),
        ]);
        if (!thread) {
          return null;
        }
        return {
          _id: row._id,
          kind: row.kind,
          title: row.title,
          createdAt: row.createdAt,
          unread: row.readAt === undefined,
          threadId: thread._id,
          threadKey: thread.key,
          threadTitle: thread.title,
          ...(row.activityId ? { activityId: row.activityId } : {}),
          actor: from,
          ...answer,
        };
      })
    );
    return items.filter((item) => item !== null);
  },
});

// ---- Writes ------------------------------------------------------------------------

const requireReader = async (ctx: MutationCtx): Promise<ThreadActor> => {
  const actor = await threadReader(ctx);
  if (!actor) {
    throw new ConvexError("No active workspace.");
  }
  return actor;
};

/** One of the viewer's own rows, or "not found". */
const ownRow = async (
  ctx: MutationCtx,
  id: Id<"inboxItems">
): Promise<Doc<"inboxItems">> => {
  const actor = await requireReader(ctx);
  const row = await ctx.db.get("inboxItems", id);
  if (
    row?.userId !== actor.userId ||
    row.organizationId !== actor.organizationId
  ) {
    throw new ConvexError("Inbox item not found.");
  }
  return row;
};

export const markRead = mutation({
  args: { id: v.id("inboxItems") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const row = await ownRow(ctx, id);
    if (row.readAt === undefined) {
      await ctx.db.patch("inboxItems", row._id, { readAt: Date.now() });
    }
    return null;
  },
});

/** Back to unread (not for archived rows: unarchive first). */
export const markUnread = mutation({
  args: { id: v.id("inboxItems") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const row = await ownRow(ctx, id);
    if (row.archivedAt === undefined && row.readAt !== undefined) {
      await ctx.db.patch("inboxItems", row._id, { readAt: undefined });
    }
    return null;
  },
});

/** Marks up to 200 unread rows read; returns how many were left unread. */
export const markAllRead = mutation({
  args: {},
  returns: v.object({ marked: v.number(), remaining: v.boolean() }),
  handler: async (ctx) => {
    const actor = await requireReader(ctx);
    const rows = await ctx.db
      .query("inboxItems")
      .withIndex("by_organizationId_and_userId_and_readAt_and_createdAt", (q) =>
        q
          .eq("organizationId", actor.organizationId)
          .eq("userId", actor.userId)
          .eq("readAt", undefined)
      )
      .take(INBOX_BULK_MAX + 1);
    const batch = rows.slice(0, INBOX_BULK_MAX);
    const now = Date.now();
    for (const row of batch) {
      // biome-ignore lint/performance/noAwaitInLoops: bounded batch, one patch each.
      await ctx.db.patch("inboxItems", row._id, { readAt: now });
    }
    return { marked: batch.length, remaining: rows.length > INBOX_BULK_MAX };
  },
});

/**
 * Marks the viewer's unread rows on one thread read (at most 200 per call).
 * Pending approvals stay pending. The thread page uses threadPresence.viewing,
 * which does this too.
 */
export const markThreadRead = mutation({
  args: { threadId: v.id("threads") },
  returns: v.object({ marked: v.number() }),
  handler: async (ctx, { threadId }) => {
    const actor = await requireReader(ctx);
    await requireThread(ctx, threadId, actor.organizationId);
    const marked = await markThreadItemsRead(
      ctx,
      actor.userId,
      actor.organizationId,
      threadId
    );
    return { marked };
  },
});

/** Archives (and marks read) one row. */
export const archive = mutation({
  args: { id: v.id("inboxItems") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const row = await ownRow(ctx, id);
    if (row.archivedAt === undefined) {
      const now = Date.now();
      await ctx.db.patch("inboxItems", row._id, {
        archivedAt: now,
        readAt: row.readAt ?? now,
      });
    }
    return null;
  },
});

export const unarchive = mutation({
  args: { id: v.id("inboxItems") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const row = await ownRow(ctx, id);
    if (row.archivedAt !== undefined) {
      await ctx.db.patch("inboxItems", row._id, { archivedAt: undefined });
    }
    return null;
  },
});

// ---- Backfill ------------------------------------------------------------------------

/**
 * Inbox rows for approvals that were already pending before the inbox
 * existed (no historical mentions). Idempotent (rows dedupe per activity).
 * Run: bunx convex run migrations:run '{fn: "inbox:backfillPendingApprovals"}'
 */
export const backfillPendingApprovals = migrations.define({
  table: "threads",
  migrateOne: async (ctx, thread) => {
    const approvals = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", thread._id).eq("type", "approval")
      )
      .order("desc")
      .take(MAX_APPROVALS_PER_THREAD);
    for (const row of approvals) {
      if (row.type !== "approval" || row.state !== "pending") {
        continue;
      }
      const { _id, _creationTime, at, threadId, organizationId, ...input } =
        row;
      // biome-ignore lint/performance/noAwaitInLoops: few pending approvals per thread.
      await notifyActivity(ctx, thread, _id, input as ActivityInput, { at });
    }
  },
});
