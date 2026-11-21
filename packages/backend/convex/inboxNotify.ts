import { components } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { InboxKind } from "./inboxModel";
import {
  COLLAPSED_KINDS,
  clampLine,
  INBOX_BULK_MAX,
  INBOX_PREVIEW_MAX,
  INBOX_TITLE_MAX,
  MAX_FALLBACK_RECIPIENTS,
  pickRecipients,
  tailOf,
  VIEW_FRESH_MS,
} from "./inboxModel";
import { effectivePermissions, hasCapability } from "./permissions";
import type { ActivityInput, ThreadStatus } from "./threadModel";
import {
  MAX_THREAD_AGENTS,
  MAX_TIMELINE,
  memberHandles,
  parseMentions,
  threadKey,
  userIdOfKey,
} from "./threadModel";

// Writes inbox rows from the thread runtime. Each export is a one-line hook
// called where the event happens (marked `// inbox:` at the call site):
//   threadCore.insertActivity      -> notifyActivity (approvals, @mentions, PR opened)
//   threads.answerApproval         -> resolveInboxApproval
//   sessions.failSession           -> notifySessionFailed
//   threadOps.setThreadStatus      -> notifyThreadStatus (failed / recovered)
//   threadRuns.recordPullRequestReady -> notifyPrReady
// Rows are deduped per (recipient, activity) and never go to the person who
// caused them. Members viewing the thread (threadViewers heartbeat) get no
// mention/review/failure rows and get approvals pre-read; failures and
// reviews collapse into one open row per (recipient, thread). Resolving an
// approval or recovering a failure also marks its rows read.
// No threadCore import here (threadCore imports this file).

interface Member {
  name: string;
  role: string;
  userId: string;
}

const listMembers = async (
  ctx: MutationCtx,
  organizationId: string
): Promise<Member[]> => {
  const rows = await ctx.runQuery(components.betterAuth.workspace.listMembers, {
    organizationId,
  });
  return [...rows].sort((a, b) => a.createdAt - b.createdAt);
};

/** Members who may answer approvals (`thread:create`), oldest first. */
const threadWriters = async (
  ctx: MutationCtx,
  organizationId: string,
  members: readonly Member[]
): Promise<string[]> => {
  const roles = await ctx.runQuery(components.betterAuth.workspace.listRoles, {
    organizationId,
  });
  return members
    .filter((member) =>
      hasCapability(effectivePermissions(member.role, roles), "thread:create")
    )
    .slice(0, MAX_FALLBACK_RECIPIENTS)
    .map((member) => member.userId);
};

/**
 * Humans involved in a thread: `threads.humanUserIds` (creator, posters,
 * people mentioned, approvers, drivers), or for older rows the creator plus
 * the humans who authored recent timeline entries.
 */
const involvedHumans = async (
  ctx: MutationCtx,
  thread: Doc<"threads">
): Promise<string[]> => {
  if (thread.humanUserIds && thread.humanUserIds.length > 0) {
    return thread.humanUserIds;
  }
  const ids = thread.createdBy ? [thread.createdBy] : [];
  const recent = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_at", (q) => q.eq("threadId", thread._id))
    .order("desc")
    .take(MAX_TIMELINE);
  for (const activity of recent) {
    const id = userIdOfKey(activity.authorKey);
    if (id && !ids.includes(id)) {
      ids.push(id);
    }
  }
  return ids;
};

interface Delivery {
  activityId?: Id<"threadActivities">;
  actorKey?: string;
  /** Defaults to now; the backfill keeps the activity's own time. */
  createdAt?: number;
  kind: InboxKind;
  preview: string;
  recipients: readonly string[];
  sessionId?: Id<"sessions">;
  thread: Doc<"threads">;
  title: string;
}

/** True when `userId` has the thread page open (heartbeat within VIEW_FRESH_MS). */
export const isViewing = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  userId: string,
  now: number
): Promise<boolean> => {
  const row = await ctx.db
    .query("threadViewers")
    .withIndex("by_threadId_and_userId", (q) =>
      q.eq("threadId", threadId).eq("userId", userId)
    )
    .first();
  return row !== null && now - row.lastViewedAt < VIEW_FRESH_MS;
};

/** The recipient's open (unresolved, unarchived) row of a kind in the thread. */
const openRowOf = async (
  ctx: MutationCtx,
  userId: string,
  threadId: Id<"threads">,
  kind: InboxKind
) =>
  await ctx.db
    .query("inboxItems")
    .withIndex(
      "by_userId_and_threadId_and_kind_and_resolvedAt_and_archivedAt",
      (q) =>
        q
          .eq("userId", userId)
          .eq("threadId", threadId)
          .eq("kind", kind)
          .eq("resolvedAt", undefined)
          .eq("archivedAt", undefined)
    )
    .first();

/**
 * Folds a new failure/review into the recipient's open row: newest content
 * and time, unread again. A generic "moved to Failed" keeps the session
 * failure's reason and error tail (it is the same failure, escalated).
 */
const refreshOpenRow = async (
  ctx: MutationCtx,
  row: Doc<"inboxItems">,
  input: Delivery,
  now: number
): Promise<void> => {
  const keepContent =
    input.kind === "failure" &&
    input.sessionId === undefined &&
    row.sessionId !== undefined;
  await ctx.db.patch("inboxItems", row._id, {
    createdAt: now,
    readAt: undefined,
    ...(keepContent
      ? {}
      : {
          activityId: input.activityId,
          sessionId: input.sessionId,
          actorKey: input.actorKey,
          title:
            clampLine(input.title, INBOX_TITLE_MAX) ||
            threadKey(input.thread.number),
          preview: clampLine(input.preview, INBOX_PREVIEW_MAX),
        }),
  });
};

/**
 * True when the recipient already has a row for this: their open
 * failure/review row in the thread (refreshed here unless it is this very
 * activity) or a row for the same activity.
 */
const coveredByExistingRow = async (
  ctx: MutationCtx,
  input: Delivery,
  userId: string,
  now: number
): Promise<boolean> => {
  if (COLLAPSED_KINDS.includes(input.kind)) {
    const open = await openRowOf(ctx, userId, input.thread._id, input.kind);
    if (open) {
      const sameActivity =
        open.activityId !== undefined && open.activityId === input.activityId;
      if (!sameActivity) {
        await refreshOpenRow(ctx, open, input, now);
      }
      return true;
    }
  }
  if (!input.activityId) {
    return false;
  }
  const existing = await ctx.db
    .query("inboxItems")
    .withIndex("by_userId_and_activityId", (q) =>
      q.eq("userId", userId).eq("activityId", input.activityId)
    )
    .first();
  return existing !== null;
};

/**
 * One row per recipient, skipping (recipient, activity) repeats. Members
 * viewing the thread get no mention/review/failure row (they see it there)
 * and get approvals already read (still pending and actionable, but no
 * unread badge). Failures and reviews keep one open row per (recipient,
 * thread), refreshed in place instead of stacking.
 */
const deliver = async (ctx: MutationCtx, input: Delivery): Promise<number> => {
  const now = input.createdAt ?? Date.now();
  const wallClock = Date.now();
  const threadId = input.thread._id;
  let inserted = 0;
  for (const userId of input.recipients) {
    // biome-ignore lint/performance/noAwaitInLoops: a few indexed reads per recipient.
    const viewing = await isViewing(ctx, threadId, userId, wallClock);
    if (viewing && input.kind !== "approval") {
      continue;
    }
    if (await coveredByExistingRow(ctx, input, userId, now)) {
      continue;
    }
    await ctx.db.insert("inboxItems", {
      organizationId: input.thread.organizationId,
      userId,
      kind: input.kind,
      threadId,
      activityId: input.activityId,
      sessionId: input.sessionId,
      actorKey: input.actorKey,
      title:
        clampLine(input.title, INBOX_TITLE_MAX) ||
        threadKey(input.thread.number),
      preview: clampLine(input.preview, INBOX_PREVIEW_MAX),
      createdAt: now,
      ...(viewing ? { readAt: wallClock } : {}),
    });
    inserted += 1;
  }
  return inserted;
};

/**
 * Marks the member's unread rows on a thread read (they are looking at it).
 * Pending approvals stay pending; only `readAt` changes. Bounded per call.
 */
export const markThreadItemsRead = async (
  ctx: MutationCtx,
  userId: string,
  organizationId: string,
  threadId: Id<"threads">
): Promise<number> => {
  const rows = await ctx.db
    .query("inboxItems")
    .withIndex("by_userId_and_threadId_and_readAt", (q) =>
      q.eq("userId", userId).eq("threadId", threadId).eq("readAt", undefined)
    )
    .take(INBOX_BULK_MAX);
  const now = Date.now();
  let marked = 0;
  for (const row of rows) {
    if (row.organizationId !== organizationId) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: bounded batch, one patch each.
    await ctx.db.patch("inboxItems", row._id, { readAt: now });
    marked += 1;
  }
  return marked;
};

/** Involved humans (fresh thread read), minus the actor, still members. */
const involvedRecipients = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  actorKey: string | undefined,
  options: { fallbackToWriters?: boolean } = {}
): Promise<string[]> => {
  const members = await listMembers(ctx, thread.organizationId);
  const memberIds = new Set(members.map((member) => member.userId));
  const actorUserId = userIdOfKey(actorKey);
  const candidates = await involvedHumans(ctx, thread);
  const primary = pickRecipients({
    actorUserId,
    candidates,
    members: memberIds,
  });
  if (primary.length > 0 || !options.fallbackToWriters) {
    return primary;
  }
  return pickRecipients({
    actorUserId,
    candidates: [],
    fallback: await threadWriters(ctx, thread.organizationId, members),
    members: memberIds,
  });
};

/** Members a message @mentions (handles as threadCore.workspaceMembers makes them). */
const mentionedMembers = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  handles: readonly string[]
): Promise<{ ids: string[]; members: Set<string> }> => {
  const [members, agents] = await Promise.all([
    listMembers(ctx, thread.organizationId),
    ctx.db
      .query("threadAgents")
      .withIndex("by_threadId_and_key", (q) => q.eq("threadId", thread._id))
      .take(MAX_THREAD_AGENTS),
  ]);
  const byUser = memberHandles(
    members,
    agents.map((agent) => agent.key)
  );
  const ids = members
    .filter((member) => handles.includes(byUser.get(member.userId) ?? ""))
    .map((member) => member.userId);
  return { ids, members: new Set(members.map((member) => member.userId)) };
};

const freshThread = async (
  ctx: MutationCtx,
  threadId: Id<"threads">
): Promise<Doc<"threads"> | null> => await ctx.db.get("threads", threadId);

/** The newest `event` entry of a thread (the one a hook just posted). */
const latestEvent = async (ctx: MutationCtx, threadId: Id<"threads">) =>
  await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", "event")
    )
    .order("desc")
    .first();

/**
 * Hook in `insertActivity`: approvals go to the thread's humans (or every
 * thread writer when it has none), `@member` mentions to those members, a new
 * PR to the thread's humans as a review. Other entry types are ignored.
 */
export const notifyActivity = async (
  ctx: MutationCtx,
  thread: Pick<Doc<"threads">, "_id">,
  activityId: Id<"threadActivities">,
  activity: ActivityInput,
  options: { at?: number } = {}
): Promise<void> => {
  if (
    activity.type !== "approval" &&
    activity.type !== "message" &&
    activity.type !== "pr"
  ) {
    return;
  }
  const handles =
    activity.type === "message" ? parseMentions(activity.body) : [];
  if (activity.type === "message" && handles.length === 0) {
    return;
  }
  const current = await freshThread(ctx, thread._id);
  if (!current) {
    return;
  }
  const actorKey = activity.authorKey;
  if (activity.type === "approval") {
    if (activity.state !== "pending") {
      return;
    }
    await deliver(ctx, {
      thread: current,
      kind: "approval",
      activityId,
      actorKey,
      createdAt: options.at,
      title: activity.question,
      preview: activity.detail,
      recipients: await involvedRecipients(ctx, current, actorKey, {
        fallbackToWriters: true,
      }),
    });
    return;
  }
  if (activity.type === "message") {
    const { ids, members } = await mentionedMembers(ctx, current, handles);
    await deliver(ctx, {
      thread: current,
      kind: "mention",
      activityId,
      actorKey,
      title: activity.body,
      preview: current.title,
      recipients: pickRecipients({
        actorUserId: userIdOfKey(actorKey),
        candidates: ids,
        members,
      }),
    });
    return;
  }
  await deliver(ctx, {
    thread: current,
    kind: "review",
    activityId,
    sessionId: activity.sessionId,
    actorKey,
    title: activity.title,
    preview: `${activity.state === "draft" ? "Draft PR" : "PR"} #${activity.number} · ${activity.branch}`,
    recipients: await involvedRecipients(ctx, current, actorKey),
  });
};

/** Hook in `answerApproval`: every inbox row for it is resolved and read (nothing left to do). */
export const resolveInboxApproval = async (
  ctx: MutationCtx,
  activityId: Id<"threadActivities">,
  _answeredBy: string
): Promise<void> => {
  const now = Date.now();
  const rows = await ctx.db
    .query("inboxItems")
    .withIndex("by_activityId", (q) => q.eq("activityId", activityId))
    .take(INBOX_BULK_MAX);
  for (const row of rows) {
    if (row.resolvedAt !== undefined) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: one patch per recipient.
    await ctx.db.patch("inboxItems", row._id, {
      resolvedAt: now,
      readAt: row.readAt ?? now,
    });
  }
};

const FAILURE_TAIL_MAX = INBOX_PREVIEW_MAX;

/** Hook in `failSession` (after its timeline event): the thread's humans hear about it. */
export const notifySessionFailed = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  summary: string
): Promise<void> => {
  const thread = await freshThread(ctx, session.threadId);
  if (!thread) {
    return;
  }
  const event = await latestEvent(ctx, thread._id);
  const actorKey = session.agentKey;
  const raw = (await ctx.db.get("sessions", session._id))?.error ?? "";
  await deliver(ctx, {
    thread,
    kind: "failure",
    activityId: event?._id,
    sessionId: session._id,
    actorKey,
    title: summary,
    preview: raw && raw !== summary ? tailOf(raw, FAILURE_TAIL_MAX) : "",
    recipients: await involvedRecipients(ctx, thread, actorKey),
  });
};

/**
 * Hook in `setThreadStatus` (after its event): moving to Failed notifies the
 * thread's humans; any other status resolves the thread's open failure rows.
 */
export const notifyThreadStatus = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  status: ThreadStatus,
  actorKey: string | undefined
): Promise<void> => {
  const thread = await freshThread(ctx, threadId);
  if (!thread) {
    return;
  }
  if (status !== "failed") {
    const open = await ctx.db
      .query("inboxItems")
      .withIndex("by_threadId_and_kind_and_resolvedAt", (q) =>
        q
          .eq("threadId", threadId)
          .eq("kind", "failure")
          .eq("resolvedAt", undefined)
      )
      .take(INBOX_BULK_MAX);
    const now = Date.now();
    for (const row of open) {
      // biome-ignore lint/performance/noAwaitInLoops: one patch per open row.
      await ctx.db.patch("inboxItems", row._id, {
        resolvedAt: now,
        readAt: row.readAt ?? now,
      });
    }
    return;
  }
  const event = await latestEvent(ctx, threadId);
  await deliver(ctx, {
    thread,
    kind: "failure",
    activityId: event?._id,
    actorKey,
    title: "The thread was moved to Failed",
    preview: thread.lastUpdate?.text ?? "",
    recipients: await involvedRecipients(ctx, thread, actorKey),
  });
};

/** Hook in `recordPullRequestReady` (after its event): a review for the thread's humans. */
export const notifyPrReady = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
): Promise<void> => {
  const thread = await freshThread(ctx, session.threadId);
  if (!thread || session.prNumber === undefined) {
    return;
  }
  const event = await latestEvent(ctx, thread._id);
  const prs = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "pr")
    )
    .order("desc")
    .take(MAX_THREAD_AGENTS);
  const card = prs.find(
    (row) => row.type === "pr" && row.number === session.prNumber
  );
  const title = card?.type === "pr" ? card.title : `PR #${session.prNumber}`;
  const branch = card?.type === "pr" ? card.branch : (session.branch ?? "");
  await deliver(ctx, {
    thread,
    kind: "review",
    activityId: event?._id,
    sessionId: session._id,
    actorKey: card?.authorKey,
    title,
    preview: `Ready for review · PR #${session.prNumber}${branch ? ` · ${branch}` : ""}`,
    recipients: await involvedRecipients(ctx, thread, card?.authorKey),
  });
};
