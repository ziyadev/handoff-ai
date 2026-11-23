import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  ESCALATION_KEYS,
  escalationOn,
  ON_CALL_GRACE_MS,
  onCallFor,
} from "./budgetModel";
import { harnessLabel } from "./harnessModels";
import type { InboxKind, NotifyPrefs } from "./inboxModel";
import {
  COLLAPSED_KINDS,
  clampLine,
  INBOX_BULK_MAX,
  INBOX_PREVIEW_MAX,
  INBOX_TITLE_MAX,
  KEPT_WHILE_VIEWING,
  MAX_FALLBACK_RECIPIENTS,
  pickConnectionRecipients,
  pickRecipients,
  tailOf,
  VIEW_FRESH_MS,
  wantsKind,
} from "./inboxModel";
import { effectivePermissions, hasCapability, OWNER_ROLE } from "./permissions";
import type { ActivityInput, ThreadStatus } from "./threadModel";
import {
  CLOSED_THREAD_STATUSES,
  isBlockedSession,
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
//   threadAssign.assign            -> notifyAssigned / resolveAssignmentRows
//   threadRuns (needs_connection)  -> notifyConnectionNeeded / resolveConnectionRows
// Rows are deduped per (recipient, activity) and never go to the person who
// caused them. Members viewing the thread (threadViewers heartbeat) get no
// mention/review/failure rows and get approvals pre-read; failures and
// reviews collapse into one open row per (recipient, thread). Resolving an
// approval or recovering a failure also marks its rows read. A recipient who
// turned the kind's notification toggle off (inboxModel.NOTIFY_PREF_OF_KIND)
// still gets the row, but already read: no badge, no digest (except
// approvals for members who can answer them, which always arrive unread).
// Escalation routing (budgetModel.onCallFor): approvals always reach the
// thread's people at once; an on-call of the orchestrator behind the actor
// who isn't one of them gets it after ON_CALL_GRACE_MS if still pending
// (inboxEscalation.approvalFallback). Thread failures, budget notices
// (notifyEscalation) and, with "Repeated failures" on, a second failed
// session in a row also reach the on-call. A session blocked for want of a
// harness connection (`needs_connection`) is not a failure here: it gets a
// `connection` row instead and never counts toward "Repeated failures".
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

/** Every member who may answer approvals (`thread:create`). */
const approverIds = async (
  ctx: MutationCtx,
  organizationId: string
): Promise<Set<string>> => {
  const [members, roles] = await Promise.all([
    listMembers(ctx, organizationId),
    ctx.runQuery(components.betterAuth.workspace.listRoles, { organizationId }),
  ]);
  return new Set(
    members
      .filter((member) =>
        hasCapability(effectivePermissions(member.role, roles), "thread:create")
      )
      .map((member) => member.userId)
  );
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
  now: number,
  muted: boolean
): Promise<void> => {
  const keepContent =
    input.kind === "failure" &&
    input.sessionId === undefined &&
    row.sessionId !== undefined;
  await ctx.db.patch("inboxItems", row._id, {
    createdAt: now,
    readAt: muted ? (row.readAt ?? Date.now()) : undefined,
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
  now: number,
  muted: boolean
): Promise<boolean> => {
  if (COLLAPSED_KINDS.includes(input.kind)) {
    const open = await openRowOf(ctx, userId, input.thread._id, input.kind);
    if (open) {
      const sameActivity =
        open.activityId !== undefined && open.activityId === input.activityId;
      if (!sameActivity) {
        await refreshOpenRow(ctx, open, input, now, muted);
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

/** The recipient's notification toggles (null = no prefs row, all on). */
const notifyPrefsOf = async (
  ctx: MutationCtx,
  userId: string
): Promise<NotifyPrefs | null> =>
  await ctx.db
    .query("userPreferences")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .first();

/**
 * One row per recipient, skipping (recipient, activity) repeats. Members
 * viewing the thread get no mention/review/failure row (they see it there)
 * and get approvals already read (still pending and actionable, but no
 * unread badge). Failures and reviews keep one open row per (recipient,
 * thread), refreshed in place instead of stacking. Recipients who muted
 * the kind get it already read (approvals stay pending and actionable).
 */
const deliver = async (ctx: MutationCtx, input: Delivery): Promise<number> => {
  const now = input.createdAt ?? Date.now();
  const wallClock = Date.now();
  const threadId = input.thread._id;
  // Approvals stay unread for anyone who can answer them, muted or not.
  const approvers =
    input.kind === "approval"
      ? await approverIds(ctx, input.thread.organizationId)
      : new Set<string>();
  let inserted = 0;
  for (const userId of input.recipients) {
    // biome-ignore lint/performance/noAwaitInLoops: a few indexed reads per recipient.
    const viewing = await isViewing(ctx, threadId, userId, wallClock);
    if (viewing && !KEPT_WHILE_VIEWING.includes(input.kind)) {
      continue;
    }
    const muted = !(
      approvers.has(userId) ||
      wantsKind(await notifyPrefsOf(ctx, userId), input.kind)
    );
    if (await coveredByExistingRow(ctx, input, userId, now, muted)) {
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
      ...(viewing || muted ? { readAt: wallClock } : {}),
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

const agentByKey = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  key: string
) =>
  await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) =>
      q.eq("threadId", threadId).eq("key", key)
    )
    .first();

/**
 * The orchestrator `actorKey` acts for: its own (an orchestrator agent), the
 * one that delegated a worker, else the thread's lead.
 */
export const escalatingOrchestrator = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  actorKey: string | undefined
): Promise<Doc<"orchestrators"> | null> => {
  let agent =
    actorKey && !userIdOfKey(actorKey)
      ? await agentByKey(ctx, thread._id, actorKey)
      : null;
  if (agent?.kind === "worker" && agent.delegatedByKey) {
    agent = await agentByKey(ctx, thread._id, agent.delegatedByKey);
  }
  const id =
    agent?.kind === "orchestrator"
      ? agent.orchestratorId
      : thread.leadOrchestratorId;
  return await ctx.db.get("orchestrators", id);
};

/** Its on-call member (onCallFor), unless they left or caused it. */
const onCallMember = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  orchestrator: Doc<"orchestrators"> | null,
  members: ReadonlySet<string>,
  actorKey: string | undefined
): Promise<string | null> => {
  if (!orchestrator) {
    return null;
  }
  const lead = orchestrator.isLead
    ? orchestrator
    : await ctx.db.get("orchestrators", thread.leadOrchestratorId);
  const userId = onCallFor(orchestrator, lead);
  return userId && members.has(userId) && userId !== userIdOfKey(actorKey)
    ? userId
    : null;
};

const memberIdsOf = async (ctx: MutationCtx, organizationId: string) =>
  new Set(
    (await listMembers(ctx, organizationId)).map((member) => member.userId)
  );

/** The on-call for whoever `actorKey` acts for, or null. */
const onCallOf = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  actorKey: string | undefined
): Promise<string | null> =>
  await onCallMember(
    ctx,
    thread,
    await escalatingOrchestrator(ctx, thread, actorKey),
    await memberIdsOf(ctx, thread.organizationId),
    actorKey
  );

const withFirst = (first: string | null, rest: readonly string[]) =>
  first ? [first, ...rest.filter((id) => id !== first)] : [...rest];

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
    const recipients = await involvedRecipients(ctx, current, actorKey, {
      fallbackToWriters: true,
    });
    await deliver(ctx, {
      thread: current,
      kind: "approval",
      activityId,
      actorKey,
      createdAt: options.at,
      title: activity.question,
      preview: activity.detail,
      recipients,
    });
    // An on-call who isn't on the thread is pulled in if nobody answers.
    const onCall = await onCallOf(ctx, current, actorKey);
    if (onCall && !recipients.includes(onCall)) {
      await ctx.scheduler.runAfter(
        ON_CALL_GRACE_MS,
        internal.inboxEscalation.approvalFallback,
        { activityId }
      );
    }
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

/**
 * Resolves (and reads) the thread's open rows of a kind, except those of
 * `keepUserId`. Bounded per call.
 */
const resolveOpenRows = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  kind: InboxKind,
  keepUserId?: string
): Promise<void> => {
  const open = await ctx.db
    .query("inboxItems")
    .withIndex("by_threadId_and_kind_and_resolvedAt", (q) =>
      q.eq("threadId", threadId).eq("kind", kind).eq("resolvedAt", undefined)
    )
    .take(INBOX_BULK_MAX);
  const now = Date.now();
  for (const row of open) {
    if (row.userId === keepUserId) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: one patch per open row.
    await ctx.db.patch("inboxItems", row._id, {
      resolvedAt: now,
      readAt: row.readAt ?? now,
    });
  }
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

/** Newest ended sessions looked at for "two failures in a row". */
const RECENT_SESSIONS = 10;

/** Whether the thread's previous session to end (before `session`) failed too. */
const previousSessionFailed = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
): Promise<boolean> => {
  // Newest ended first (sessions still open have no endedAt and sort last).
  const rows = await ctx.db
    .query("sessions")
    .withIndex("by_threadId_and_endedAt", (q) =>
      q.eq("threadId", session.threadId)
    )
    .order("desc")
    .take(RECENT_SESSIONS);
  const previous = rows.find(
    (row) =>
      row._id !== session._id &&
      !isBlockedSession(row) &&
      (row.state === "failed" || row.state === "finished")
  );
  return previous?.state === "failed";
};

/**
 * The on-call, when the failing session's orchestrator has "Repeated
 * failures" on and this is the thread's second failed session in a row.
 */
const repeatedFailureOnCall = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  session: Doc<"sessions">
): Promise<string | null> => {
  const orchestrator = await escalatingOrchestrator(
    ctx,
    thread,
    session.agentKey
  );
  if (
    !(
      orchestrator &&
      escalationOn(orchestrator.escalations, ESCALATION_KEYS.repeatedFailures)
    )
  ) {
    return null;
  }
  if (!(await previousSessionFailed(ctx, session))) {
    return null;
  }
  return await onCallMember(
    ctx,
    thread,
    orchestrator,
    await memberIdsOf(ctx, thread.organizationId),
    undefined
  );
};

/** Hook in `failSession` (after its timeline event): the thread's humans hear about it. */
export const notifySessionFailed = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  summary: string
): Promise<void> => {
  const stored = await ctx.db.get("sessions", session._id);
  // A blocked run gets a `connection` row (notifyConnectionNeeded) instead.
  if (isBlockedSession(stored ?? session)) {
    return;
  }
  const thread = await freshThread(ctx, session.threadId);
  if (!thread) {
    return;
  }
  const event = await latestEvent(ctx, thread._id);
  const actorKey = session.agentKey;
  const raw = stored?.error ?? "";
  await deliver(ctx, {
    thread,
    kind: "failure",
    activityId: event?._id,
    sessionId: session._id,
    actorKey,
    title: summary,
    preview: raw && raw !== summary ? tailOf(raw, FAILURE_TAIL_MAX) : "",
    recipients: withFirst(
      await repeatedFailureOnCall(ctx, thread, session),
      await involvedRecipients(ctx, thread, actorKey)
    ),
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
  if (CLOSED_THREAD_STATUSES.has(status)) {
    // Closed: nothing left to own or to connect for.
    await resolveOpenRows(ctx, threadId, "assignment");
    await resolveOpenRows(ctx, threadId, "connection");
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
    recipients: withFirst(
      await onCallOf(ctx, thread, actorKey),
      await involvedRecipients(ctx, thread, actorKey)
    ),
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

/**
 * Scheduled ON_CALL_GRACE_MS after an approval went to the thread's people:
 * still pending, so the on-call (not on the thread) gets it too.
 */
export const notifyApprovalFallback = async (
  ctx: MutationCtx,
  activityId: Id<"threadActivities">
): Promise<void> => {
  const activity = await ctx.db.get("threadActivities", activityId);
  if (activity?.type !== "approval" || activity.state !== "pending") {
    return;
  }
  const thread = await freshThread(ctx, activity.threadId);
  if (!thread) {
    return;
  }
  await deliver(ctx, {
    thread,
    kind: "approval",
    activityId,
    actorKey: activity.authorKey,
    title: activity.question,
    preview: activity.detail,
    recipients: withFirst(await onCallOf(ctx, thread, activity.authorKey), []),
  });
};

/**
 * Budget notices (orchestratorBudget.ts): the on-call of `orchestrator`
 * first, then the thread's people (or every thread writer when it has none),
 * as a mention row pointing at the thread event.
 */
export const notifyEscalation = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  orchestrator: Doc<"orchestrators"> | null,
  input: {
    activityId?: Id<"threadActivities">;
    actorKey?: string;
    preview: string;
    sessionId?: Id<"sessions">;
    title: string;
  }
): Promise<void> => {
  const current = await freshThread(ctx, thread._id);
  if (!current) {
    return;
  }
  const onCall = await onCallMember(
    ctx,
    current,
    orchestrator,
    await memberIdsOf(ctx, current.organizationId),
    undefined
  );
  await deliver(ctx, {
    thread: current,
    kind: "mention",
    activityId: input.activityId,
    sessionId: input.sessionId,
    actorKey: input.actorKey,
    title: input.title,
    preview: input.preview,
    recipients: withFirst(
      onCall,
      await involvedRecipients(ctx, current, undefined, {
        fallbackToWriters: true,
      })
    ),
  });
};

// ---- Assignment and blocked runs (docs/plans/team-launch.md 1.4, 2.7) -----------

/** Display name of an actor key: a member's name, an agent's name, or `@key`. */
const actorNameOf = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  actorKey: string,
  members: readonly Member[]
): Promise<string> => {
  const userId = userIdOfKey(actorKey);
  if (userId) {
    return (
      members.find((member) => member.userId === userId)?.name ?? "Someone"
    );
  }
  const agent = await agentByKey(ctx, thread._id, actorKey);
  return agent?.name ?? `@${actorKey}`;
};

/**
 * Unassigning: the thread's open `assignment` rows are resolved (except
 * `keepUserId`'s), so they leave the To-do view.
 */
export const resolveAssignmentRows = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  keepUserId?: string
): Promise<void> => {
  await resolveOpenRows(ctx, threadId, "assignment", keepUserId);
};

/**
 * Hook in `threadAssign.assign` (after the thread is patched): one
 * `assignment` row for the new assignee, with who assigned it and why. Any
 * other member's open assignment row on the thread is resolved (reassigned).
 * No row when someone assigns themselves, when the assignee already has an
 * open one for this thread, or when they are not a member. Muted
 * (`notifyAssignments` off) rows arrive read. The row stays in the To-do
 * view until the thread closes or is reassigned.
 */
export const notifyAssigned = async (
  ctx: MutationCtx,
  thread: Pick<Doc<"threads">, "_id">,
  input: {
    /** The status line the assignment posted (deep link). */
    activityId?: Id<"threadActivities">;
    /** `user:<id>` or an agent key. */
    actorKey: string;
    assigneeUserId: string;
    reason: string;
  }
): Promise<void> => {
  const current = await freshThread(ctx, thread._id);
  if (!current) {
    return;
  }
  await resolveOpenRows(ctx, current._id, "assignment", input.assigneeUserId);
  if (userIdOfKey(input.actorKey) === input.assigneeUserId) {
    return;
  }
  const open = await openRowOf(
    ctx,
    input.assigneeUserId,
    current._id,
    "assignment"
  );
  if (open) {
    return;
  }
  const members = await listMembers(ctx, current.organizationId);
  const recipients = pickRecipients({
    actorUserId: userIdOfKey(input.actorKey),
    candidates: [input.assigneeUserId],
    members: new Set(members.map((member) => member.userId)),
  });
  if (recipients.length === 0) {
    return;
  }
  const who = await actorNameOf(ctx, current, input.actorKey, members);
  const reason = input.reason.trim();
  await deliver(ctx, {
    thread: current,
    kind: "assignment",
    activityId: input.activityId,
    actorKey: input.actorKey,
    title: `${threadKey(current.number)} ${current.title}`,
    preview: reason ? `${who} assigned you: ${reason}` : `${who} assigned you`,
    recipients,
  });
};

/** Workspace owners still in the workspace, oldest first. */
const ownerIdsOf = (members: readonly Member[]): string[] =>
  members
    .filter((member) =>
      member.role
        .split(",")
        .map((name) => name.trim())
        .includes(OWNER_ROLE)
    )
    .map((member) => member.userId);

/**
 * Hook where a run is blocked with `needs_connection` (threadRuns.ts, after
 * the session is failed with `errorCode: "needs_connection"` and its card is
 * posted): one `connection` row, kept as one open row per (recipient,
 * thread). `recipients` is the requester (`[session.requestedByUserId]`, or
 * [] when nobody has acted); when none of them is still a member it falls
 * back to the thread's assignee, then the lead orchestrator's on-call, then
 * the workspace owners. Governed by `notifyRunFailures`.
 */
export const notifyConnectionNeeded = async (
  ctx: MutationCtx,
  thread: Pick<Doc<"threads">, "_id">,
  input: {
    /** The blocked-run card on the timeline (deep link). */
    activityId?: Id<"threadActivities">;
    harnessId: string;
    recipients: readonly string[];
    session: Doc<"sessions">;
  }
): Promise<void> => {
  const current = await freshThread(ctx, thread._id);
  if (!current) {
    return;
  }
  const members = await listMembers(ctx, current.organizationId);
  const lead = await ctx.db.get("orchestrators", current.leadOrchestratorId);
  const recipients = pickConnectionRecipients({
    requesterUserIds: input.recipients,
    assigneeUserId: current.assigneeUserId,
    onCallUserId: lead?.onCallUserId,
    ownerIds: ownerIdsOf(members),
    members: new Set(members.map((member) => member.userId)),
  });
  const stored = await ctx.db.get("sessions", input.session._id);
  const label = harnessLabel(input.harnessId);
  await deliver(ctx, {
    thread: current,
    kind: "connection",
    activityId: input.activityId,
    sessionId: input.session._id,
    actorKey: input.session.agentKey,
    title: `Connect ${label} so @${input.session.agentKey} can run`,
    preview: stored?.error ?? input.session.error ?? "",
    recipients,
  });
};

/**
 * A blocked run went ahead (someone connected, "Run on my connection", a
 * restart that resolved a connection): the thread's open `connection` rows
 * are resolved and read. With `sessionId`, only the rows about that session
 * (another blocked run of the thread keeps its row).
 */
export const resolveConnectionRows = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  sessionId?: Id<"sessions">
): Promise<void> => {
  if (sessionId === undefined) {
    await resolveOpenRows(ctx, threadId, "connection");
    return;
  }
  const open = await ctx.db
    .query("inboxItems")
    .withIndex("by_threadId_and_kind_and_resolvedAt", (q) =>
      q
        .eq("threadId", threadId)
        .eq("kind", "connection")
        .eq("resolvedAt", undefined)
    )
    .take(INBOX_BULK_MAX);
  const now = Date.now();
  for (const row of open) {
    if (row.sessionId !== sessionId) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: one patch per open row.
    await ctx.db.patch("inboxItems", row._id, {
      resolvedAt: now,
      readAt: row.readAt ?? now,
    });
  }
};
