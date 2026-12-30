import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { env } from "./_generated/server";
import { PERSON_APPROVED_MARK, withoutApprovalMark } from "./browserModel";
import type { SigninCard } from "./browserSigninModel";
import { notifyActivity } from "./inboxNotify";
import { withPendingParts } from "./messageParts";
import type { PresentedFile } from "./presentedFileModel";
import { mayPresentFiles } from "./presentedFileModel";
import { getAvatarUrl } from "./profile";
import { findLead } from "./teamModel";
import { ensureTeam, SYSTEM_USER } from "./teamSeed";
import type { ParsedLink } from "./threadLinkParse";
import { isSameLinkTarget, LINK_NOUN } from "./threadLinkParse";
import type {
  ActivityInput,
  AgentStatus,
  EventKind,
  OrchestratorModelChoice,
  SessionItemInput,
  StoredPriority,
  TeamCard,
  ThreadKind,
  ThreadSource,
  ThreadStatus,
} from "./threadModel";
import {
  CHAT_THREAD_NUMBER,
  isChatThread,
  isLeadAgent,
  isManuallySuspended,
  isRemoteControlLive,
  isTerminalSession,
  MAX_HUMAN_USERS,
  MAX_THREAD_AGENTS,
  MAX_THREAD_LINKS,
  memberHandles,
  parseMentions,
  stripPersonMentions,
  takeRunSlot,
  threadError,
  threadKey,
  userIdOfKey,
} from "./threadModel";
import { nextThreadNumber, takeReservedNumber } from "./threadNumbers";
import type { ThreadPermission } from "./threadPermissions";
import { threadPermission } from "./threadPermissions";

// Plain mutation/query helpers shared by the public API (threads.ts,
// sessions.ts), the orchestrator's internal API (threadOps.ts), signal
// dispatch and the runtime callback. No registered functions here.

const MAX_REPOSITORIES = 200;
const MAX_ROLE_SUFFIX = 99;
/** Runs read per worker (its sessions in this thread). */
const MAX_AGENT_RUNS = 50;
const LEADING_AT = /^@/u;

// ---- Activities -------------------------------------------------------------------

/** Messages and worker updates become the thread list's "last update". */
const lastUpdateOf = (
  activity: ActivityInput,
  at: number
): Doc<"threads">["lastUpdate"] => {
  if (activity.type === "message") {
    return { authorKey: activity.authorId, text: activity.body, at };
  }
  if (activity.type === "update") {
    return { authorKey: activity.authorId, text: activity.summary, at };
  }
};

/**
 * After a message is stored: an agent's (not a person's) message that may
 * link files gets them resolved on the computer (desktop app only).
 */
const schedulePresentedFiles = async (
  ctx: MutationCtx,
  activityId: Id<"threadActivities">,
  activity: { authorId?: string; body?: string; type: string }
): Promise<void> => {
  const isAgentMessage =
    activity.type === "message" &&
    userIdOfKey(activity.authorId) === null &&
    mayPresentFiles(activity.body ?? "");
  if (env.HANDOFF_DESKTOP !== "1" || !isAgentMessage) {
    return;
  }
  await ctx.scheduler.runAfter(0, internal.presentedFiles.resolveMessage, {
    activityId,
  });
};

/**
 * Remembers the paths a thread presented (message, update, report or
 * transcript attachments): `presentedFiles.urls` signs only those.
 */
export const notePresentedPaths = async (
  ctx: MutationCtx,
  thread: { _id: Id<"threads">; organizationId: string },
  files: readonly PresentedFile[] | undefined,
  /** The timeline row presenting them (the Results tab names its author). */
  activityId?: Id<"threadActivities">
): Promise<void> => {
  for (const { path } of files ?? []) {
    // biome-ignore lint/performance/noAwaitInLoops: at most MAX_PRESENTED_FILES.
    const known = await ctx.db
      .query("presentedPaths")
      .withIndex("by_organizationId_and_path", (q) =>
        q.eq("organizationId", thread.organizationId).eq("path", path)
      )
      .first();
    if (!known) {
      await ctx.db.insert("presentedPaths", {
        organizationId: thread.organizationId,
        threadId: thread._id,
        path,
        ...(activityId ? { activityId } : {}),
      });
    } else if (activityId && !known.activityId) {
      // A turn's files are noted from the session first, then on its update.
      await ctx.db.patch("presentedPaths", known._id, { activityId });
    }
  }
};

const AT_SIGN = /@/gu;
const NAME_SPACE = /\s+/u;

/**
 * In a task thread an agent's message mentions a person only when it asks
 * for their input (an ask: threadModel "Asks"). Any other agent message (an
 * answer, an update, an FYI) loses its @mentions of people, so nobody is
 * pinged for it; agent handles stay. A person's own messages, asks and
 * Home chats are left as written.
 */
const withoutPersonMentions = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  activity: ActivityInput
): Promise<ActivityInput> => {
  if (
    activity.type !== "message" ||
    activity.ask !== undefined ||
    userIdOfKey(activity.authorId) !== null ||
    isChatThread(thread)
  ) {
    return activity;
  }
  const handles = parseMentions(activity.body);
  if (handles.length === 0) {
    return activity;
  }
  const agents = await threadAgents(ctx, thread._id);
  const agentKeys = new Set(agents.map((agent) => agent.key));
  if (handles.every((handle) => agentKeys.has(handle))) {
    return activity;
  }
  const members = await workspaceMembers(ctx, thread.organizationId, agentKeys);
  const people = new Map(
    members
      .filter((member) => handles.includes(member.handle))
      .map((member) => [
        member.handle,
        member.name.trim().split(NAME_SPACE)[0] || member.handle,
      ])
  );
  if (people.size === 0) {
    return activity;
  }
  const body = stripPersonMentions(activity.body, people);
  return { ...activity, body: body || activity.body.replace(AT_SIGN, "") };
};

/** How stale `threads.updatedAt` may get from timeline entries alone. */
const THREAD_TOUCH_MS = 2000;

/** Appends a timeline entry (at `options.at`, default now) and bumps `updatedAt`. */
export const insertActivity = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  input: ActivityInput,
  options: { at?: number } = {}
): Promise<Id<"threadActivities">> => {
  const activity = await withPendingParts(
    ctx,
    thread._id,
    await withoutPersonMentions(ctx, thread, input)
  );
  const now = Date.now();
  // A card posted late keeps its original time; it must not displace a
  // newer "last update" that arrived meanwhile.
  const at = options.at ?? now;
  const id = await ctx.db.insert("threadActivities", {
    ...activity,
    threadId: thread._id,
    organizationId: thread.organizationId,
    at,
  } as Doc<"threadActivities">);
  const lastUpdate = lastUpdateOf(activity, at);
  const superseded =
    options.at !== undefined && (thread.lastUpdate?.at ?? 0) > at;
  const newLastUpdate = lastUpdate && !superseded;
  // The thread row is read by nearly every thread mutation and list: a busy
  // team's status lines and tool cards must not rewrite it many times a
  // second (each write conflicts with every concurrent reader). `updatedAt`
  // moves at most every THREAD_TOUCH_MS for entries that change nothing else.
  if (newLastUpdate || now - thread.updatedAt >= THREAD_TOUCH_MS) {
    await ctx.db.patch("threads", thread._id, {
      updatedAt: now,
      ...(newLastUpdate ? { lastUpdate } : {}),
    });
  }
  if ("attachments" in activity) {
    await notePresentedPaths(ctx, thread, activity.attachments, id);
  }
  await notifyActivity(ctx, thread, id, activity); // inbox: approvals, @mentions, PRs
  await schedulePresentedFiles(ctx, id, activity); // files an agent's message links
  return id;
};

export const postEvent = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  event: {
    actorId?: string;
    kind: EventKind;
    signin?: SigninCard;
    team?: TeamCard;
    text: string;
  }
) =>
  await insertActivity(ctx, thread, {
    type: "event",
    authorKey: event.actorId,
    actorId: event.actorId,
    kind: event.kind,
    text: event.text,
    ...(event.team ? { team: event.team } : {}),
    ...(event.signin ? { signin: event.signin } : {}),
  });

// ---- Threads ----------------------------------------------------------------------

/** The workspace's lead orchestrator, seeding the default team if needed. */
export const requireLead = async (
  ctx: MutationCtx,
  organizationId: string,
  userId: string | undefined
): Promise<Doc<"orchestrators">> => {
  const existing = await findLead(ctx, organizationId);
  if (existing) {
    return existing;
  }
  await ensureTeam(ctx, organizationId, userId ?? SYSTEM_USER);
  const seeded = await findLead(ctx, organizationId);
  if (!seeded) {
    throw threadError("unavailable", "This workspace has no orchestrator.");
  }
  return seeded;
};

export interface NewThread {
  /**
   * Who drives it first (runAs.ts requester). Omitted: `createdBy` when that
   * is a current member. `null`: nobody (e.g. an agent's split whose source
   * thread had no acting user).
   */
  actingUserId?: string | null;
  createdBy?: string;
  /** Unset = a task. A chat takes no `HND-N` number (CHAT_THREAD_NUMBER). */
  kind?: ThreadKind;
  /** Thread-level model / effort for the lead (composer hand off). */
  leadModel?: OrchestratorModelChoice;
  organizationId: string;
  /** The chat a task was started from (chats.ts). */
  parentChatId?: Id<"threads">;
  /** Unset = `none`. */
  priority?: StoredPriority;
  repository: Doc<"repositories"> | null;
  /** A number `createdBy` reserved for it (threadNumbers.reserve). */
  reservedNumber?: number;
  source: ThreadSource;
  status: ThreadStatus;
  title: string;
}

/**
 * Model fields of a new orchestrator agent row: the configured model as a
 * snapshot, or the thread's choice pinned (read by orchestratorContext.load).
 */
export const orchestratorModelFields = (
  configuredModelId: string,
  choice: OrchestratorModelChoice | undefined
): Pick<
  Doc<"threadAgents">,
  "modelId" | "modelPinned" | "reasoningEffort"
> => ({
  modelId: choice?.modelId ?? configuredModelId,
  ...(choice?.modelId ? { modelPinned: true } : {}),
  ...(choice?.reasoningEffort
    ? { reasoningEffort: choice.reasoningEffort }
    : {}),
});

/**
 * A new thread's first acting user: the explicit one (an agent's split
 * inherits its source thread's), else the creator when they are a current
 * member (never an agent id like `agent:<key>`).
 */
const firstActingUser = async (
  ctx: MutationCtx,
  input: NewThread
): Promise<string | undefined> => {
  if (input.actingUserId !== undefined) {
    return input.actingUserId ?? undefined;
  }
  const { createdBy } = input;
  if (!createdBy) {
    return;
  }
  const members = await ctx.runQuery(
    components.betterAuth.workspace.listMembers,
    { organizationId: input.organizationId }
  );
  return members.some((member) => member.userId === createdBy)
    ? createdBy
    : undefined;
};

/** Inserts a thread with its lead orchestrator agent; returns the row. */
export const createThread = async (
  ctx: MutationCtx,
  input: NewThread
): Promise<Doc<"threads">> => {
  const lead = await requireLead(ctx, input.organizationId, input.createdBy);
  const isChat = input.kind === "chat";
  const number = isChat
    ? CHAT_THREAD_NUMBER
    : ((await takeReservedNumber(
        ctx,
        input.organizationId,
        input.createdBy,
        input.reservedNumber
      )) ?? (await nextThreadNumber(ctx, input.organizationId)));
  const actingUserId = await firstActingUser(ctx, input);
  const now = Date.now();
  const threadId = await ctx.db.insert("threads", {
    organizationId: input.organizationId,
    number,
    title: input.title,
    status: input.status,
    ...(input.priority ? { priority: input.priority } : {}),
    attention: "none",
    source: input.source,
    repositoryId: input.repository?._id,
    repoFullName: input.repository?.fullName,
    leadOrchestratorId: lead._id,
    costUsd: 0,
    orchestrator: { running: false, pendingWakes: 0 },
    createdBy: input.createdBy,
    ...(input.createdBy ? { humanUserIds: [input.createdBy] } : {}),
    // Its first workers run on this member's harness connection (runAs.ts).
    // Unset (signal threads, agent splits of such threads) = nobody yet.
    ...(actingUserId ? { actingUserId } : {}),
    ...(isChat ? { kind: "chat" as const } : {}),
    ...(input.parentChatId ? { parentChatId: input.parentChatId } : {}),
    createdAt: now,
    updatedAt: now,
  });
  await ctx.db.insert("threadAgents", {
    threadId,
    organizationId: input.organizationId,
    key: lead.slug,
    kind: "orchestrator",
    orchestratorId: lead._id,
    ...orchestratorModelFields(lead.modelId, input.leadModel),
    name: lead.name,
    roleLabel: "Lead",
    // Resting until a turn shows it working (orchestratorWake): a lead that
    // is never woken (backlog, a specialist pick) must not look busy.
    status: "done",
    costUsd: 0,
    lastActiveAt: now,
  });
  const thread = await ctx.db.get("threads", threadId);
  if (!thread) {
    throw threadError("not_found", "Thread not found.");
  }
  return thread;
};

/**
 * Records that member `userId` took part in the thread (`humanUserIds`,
 * for "My threads"). Re-reads the thread so several calls in one mutation
 * all land.
 */
export const addHumanUser = async (
  ctx: MutationCtx,
  thread: Pick<Doc<"threads">, "_id">,
  userId: string
): Promise<void> => {
  const fresh = await ctx.db.get("threads", thread._id);
  const ids = fresh?.humanUserIds ?? [];
  if (!fresh || ids.includes(userId)) {
    return;
  }
  await ctx.db.patch("threads", fresh._id, {
    humanUserIds: [...ids, userId].slice(-MAX_HUMAN_USERS),
  });
};

/** User ids a timeline entry involves (author, actor, resolver, mentions). */
export const involvedUsers = (
  activity: Doc<"threadActivities">,
  userByHandle: ReadonlyMap<string, string>
): string[] => {
  const keys = [activity.authorKey];
  if (activity.type === "event") {
    keys.push(activity.actorId);
  }
  if (activity.type === "approval") {
    keys.push(activity.resolvedBy);
  }
  const ids = keys
    .map((key) => userIdOfKey(key))
    .filter((id): id is string => id !== null);
  if (activity.type === "message") {
    for (const handle of parseMentions(activity.body)) {
      const userId = userByHandle.get(handle);
      if (userId) {
        ids.push(userId);
      }
    }
  }
  return ids;
};

/** `signals.statusChangedBy` for changes that follow the signal's thread. */
const threadStatusActor = (threadId: Id<"threads">) => `thread:${threadId}`;

/**
 * Moves a thread's source signal along with the thread: `acknowledged` once
 * the thread opens, `resolved` when it's done. A status a person set on the
 * signal is never overridden, and only open/acknowledged signals move.
 */
export const followSignalStatus = async (
  ctx: MutationCtx,
  thread: Pick<Doc<"threads">, "_id" | "source">,
  next: "acknowledged" | "resolved"
): Promise<void> => {
  const { signalId } = thread.source;
  const signal = signalId ? await ctx.db.get("signals", signalId) : null;
  if (!signal || signal.status === next) {
    return;
  }
  const setByPerson =
    signal.statusChangedBy !== undefined &&
    !signal.statusChangedBy.startsWith("thread:");
  const movable =
    signal.status === "open" ||
    (next === "resolved" && signal.status === "acknowledged");
  if (setByPerson || !movable) {
    return;
  }
  await ctx.db.patch("signals", signal._id, {
    status: next,
    statusChangedAt: Date.now(),
    statusChangedBy: threadStatusActor(thread._id),
  });
};

export const threadLabel = (thread: Doc<"threads">) =>
  `${threadKey(thread.number)} "${thread.title}"`;

/** Re-reads a thread inside a mutation (after earlier writes). */
export const reloadThread = async (
  ctx: MutationCtx,
  threadId: Id<"threads">
): Promise<Doc<"threads">> => {
  const thread = await ctx.db.get("threads", threadId);
  if (!thread) {
    throw threadError("not_found", "Thread not found.");
  }
  return thread;
};

// ---- Agents -----------------------------------------------------------------------

export const threadAgents = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">
): Promise<Doc<"threadAgents">[]> =>
  await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) => q.eq("threadId", threadId))
    .take(MAX_THREAD_AGENTS);

/**
 * The thread's permission: its override, else its lead's default mode.
 * Always the lead's, whichever orchestrator acts (threadPermissions.ts).
 */
export const threadPermissionOf = async (
  ctx: QueryCtx,
  thread: Doc<"threads">
): Promise<ThreadPermission> =>
  threadPermission(
    thread,
    await ctx.db.get("orchestrators", thread.leadOrchestratorId)
  );

export const findAgent = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">,
  key: string
): Promise<Doc<"threadAgents"> | null> =>
  await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) =>
      q.eq("threadId", threadId).eq("key", key)
    )
    .unique();

/**
 * The worker agent a session belongs to, while it is that agent's current
 * session. A worker keeps its key across runs, so an older run's late events
 * must not change what the agent shows now.
 */
export const sessionAgent = async (
  ctx: QueryCtx | MutationCtx,
  session: Doc<"sessions">
): Promise<Doc<"threadAgents"> | null> => {
  const agent = await findAgent(ctx, session.threadId, session.agentKey);
  return agent?.sessionId === session._id ? agent : null;
};

/**
 * Records that a session delivered a turn's result (its `update` card was
 * posted), once: a later stop then still counts as completed work
 * (agentActivity.sessionEndOutcome). Leaves `updatedAt` alone.
 */
export const markSessionReported = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  at: number
): Promise<void> => {
  if (session.reportedAt !== undefined) {
    return;
  }
  await ctx.db.patch("sessions", session._id, { reportedAt: at });
};

/** A thread's sessions for one agent key (its runs), oldest first. */
export const agentSessions = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">,
  agentKey: string
): Promise<Doc<"sessions">[]> => {
  const rows = await ctx.db
    .query("sessions")
    .withIndex("by_threadId_and_agentKey", (q) =>
      q.eq("threadId", threadId).eq("agentKey", agentKey)
    )
    .take(MAX_AGENT_RUNS);
  return rows.sort((a, b) => a.startedAt - b.startedAt);
};

export const requireAgent = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">,
  key: string
): Promise<Doc<"threadAgents">> => {
  const agent = await findAgent(ctx, threadId, key.replace(LEADING_AT, ""));
  if (!agent) {
    throw threadError("not_found", `No agent @${key} on this thread.`);
  }
  return agent;
};

/** Key of the thread's lead orchestrator agent. */
export const leadKey = async (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">
): Promise<string> => {
  const agents = await threadAgents(ctx, thread._id);
  const lead = agents.find((agent) => isLeadAgent(agent, thread));
  return lead?.key ?? "handoff";
};

/** `base`, else `base-2`, `base-3`... not used by another agent of the thread. */
export const uniqueAgentKey = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  base: string
): Promise<string> => {
  const agents = await threadAgents(ctx, threadId);
  if (agents.length >= MAX_THREAD_AGENTS) {
    throw threadError(
      "limit",
      `A thread can have up to ${MAX_THREAD_AGENTS} agents.`
    );
  }
  const taken = new Set(agents.map((agent) => agent.key));
  for (let suffix = 1; suffix <= MAX_ROLE_SUFFIX; suffix += 1) {
    const key = suffix === 1 ? base : `${base}-${suffix}`;
    if (!taken.has(key)) {
      return key;
    }
  }
  throw threadError("limit", "Too many agents with this role.");
};

export const setAgentStatus = async (
  ctx: MutationCtx,
  agent: Doc<"threadAgents">,
  status: AgentStatus,
  activity?: string
) => {
  const now = Date.now();
  await ctx.db.patch("threadAgents", agent._id, {
    status,
    lastActiveAt: now,
    ...(activity === undefined ? {} : { activity, activityStartedAt: now }),
  });
};

// ---- Cost -----------------------------------------------------------------------------

/**
 * Adds spend to the thread (and agent/session). Informational only: cost
 * never pauses, stops or escalates anything.
 */
export const addCost = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  deltaUsd: number,
  targets: { agent?: Doc<"threadAgents"> | null; session?: Doc<"sessions"> }
) => {
  if (!(Number.isFinite(deltaUsd) && deltaUsd > 0)) {
    return;
  }
  await ctx.db.patch("threads", thread._id, {
    costUsd: thread.costUsd + deltaUsd,
  });
  if (targets.agent) {
    await ctx.db.patch("threadAgents", targets.agent._id, {
      costUsd: targets.agent.costUsd + deltaUsd,
    });
  }
  if (targets.session) {
    await ctx.db.patch("sessions", targets.session._id, {
      costUsd: targets.session.costUsd + deltaUsd,
    });
  }
};

// ---- Links ----------------------------------------------------------------------------

export const threadLinks = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">
): Promise<Doc<"threadLinks">[]> =>
  await ctx.db
    .query("threadLinks")
    .withIndex("by_threadId_and_at", (q) => q.eq("threadId", threadId))
    .take(MAX_THREAD_LINKS);

/**
 * Attaches a link (restores it if it was removed; `conflict` if it's already
 * there). Posts a `linked` event unless `silent`.
 */
export const attachLink = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  parsed: ParsedLink,
  options: {
    how: string;
    linkedByKey?: string;
    prNumber?: number;
    silent?: boolean;
    source?: boolean;
    title?: string;
  }
): Promise<Id<"threadLinks">> => {
  const existing = await threadLinks(ctx, thread._id);
  const same = existing.find((link) => isSameLinkTarget(link, parsed));
  if (same && same.removedAt === undefined) {
    throw threadError("conflict", "That's already linked to this thread.");
  }
  if (same) {
    await ctx.db.patch("threadLinks", same._id, { removedAt: undefined });
    return same._id;
  }
  if (existing.length >= MAX_THREAD_LINKS) {
    throw threadError(
      "limit",
      `A thread can have up to ${MAX_THREAD_LINKS} links.`
    );
  }
  const id = await ctx.db.insert("threadLinks", {
    threadId: thread._id,
    organizationId: thread.organizationId,
    ...parsed,
    title: options.title?.trim() || parsed.title,
    how: options.how,
    linkedByKey: options.linkedByKey,
    source: options.source,
    prNumber: options.prNumber,
    at: Date.now(),
  });
  if (!options.silent) {
    await postEvent(ctx, thread, {
      actorId: options.linkedByKey,
      kind: "linked",
      text: `linked ${LINK_NOUN[parsed.kind]} \`${parsed.ref}\``,
    });
  }
  return id;
};

// ---- Repositories -----------------------------------------------------------------------

export const workspaceRepositories = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string
): Promise<Doc<"repositories">[]> =>
  await ctx.db
    .query("repositories")
    .withIndex("by_organizationId_and_githubRepoId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_REPOSITORIES);

/** A repository of the workspace by id, or `not_found`. */
export const requireRepository = async (
  ctx: QueryCtx | MutationCtx,
  repositoryId: Id<"repositories">,
  organizationId: string
): Promise<Doc<"repositories">> => {
  const repository = await ctx.db.get("repositories", repositoryId);
  if (repository?.organizationId !== organizationId) {
    throw threadError("not_found", "Repository not found.");
  }
  return repository;
};

/**
 * The repository named `fullName` (case-insensitive), else the workspace's
 * only repository, else its first one with a ready sandbox snapshot, else
 * its first one; null when it has none.
 */
export const pickRepository = (
  repositories: readonly Doc<"repositories">[],
  fullName: string | undefined
): Doc<"repositories"> | null => {
  const wanted = fullName?.toLowerCase();
  const named = wanted
    ? repositories.find((repo) => repo.fullName.toLowerCase() === wanted)
    : undefined;
  if (named) {
    return named;
  }
  return (
    repositories.find((repo) => repo.snapshot !== undefined) ??
    repositories[0] ??
    null
  );
};

/** Newest threads read to find the viewer's last one with a repository. */
const RECENT_THREAD_SCAN = 50;

/**
 * The repository a new thread by `userId` gets when none was picked: the
 * one their latest thread uses, else the workspace's only one, else null
 * (ask; callers that can't ask use `pickRepository`).
 */
export const defaultRepositoryFor = async (
  ctx: QueryCtx | MutationCtx,
  input: {
    organizationId: string;
    repositories: readonly Doc<"repositories">[];
    userId: string;
  }
): Promise<Doc<"repositories"> | null> => {
  const { organizationId, repositories, userId } = input;
  if (repositories.length <= 1) {
    return repositories[0] ?? null;
  }
  let scanned = 0;
  // Iterated, not `take`n: stops at the viewer's own latest thread, so a
  // subscribed query depends on as few threads as possible.
  for await (const thread of ctx.db
    .query("threads")
    .withIndex("by_organizationId_and_number", (q) =>
      q.eq("organizationId", organizationId)
    )
    .order("desc")) {
    const last =
      thread.createdBy === userId
        ? repositories.find((repo) => repo._id === thread.repositoryId)
        : undefined;
    if (last) {
      return last;
    }
    scanned += 1;
    if (scanned >= RECENT_THREAD_SCAN) {
      break;
    }
  }
  return null;
};

// ---- Sessions -----------------------------------------------------------------------------

/** Appends transcript items with consecutive `seq` numbers. */
export const appendSessionItems = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  items: readonly SessionItemInput[]
) => {
  if (items.length === 0) {
    return;
  }
  const last = await ctx.db
    .query("sessionItems")
    .withIndex("by_sessionId_and_seq", (q) => q.eq("sessionId", session._id))
    .order("desc")
    .first();
  const now = Date.now();
  let seq = (last?.seq ?? -1) + 1;
  for (const item of items) {
    // biome-ignore lint/performance/noAwaitInLoops: items keep their order.
    await ctx.db.insert("sessionItems", {
      ...item,
      sessionId: session._id,
      organizationId: session.organizationId,
      seq,
      at: now,
    } as Doc<"sessionItems">);
    seq += 1;
  }
};

// ---- Members ----------------------------------------------------------------------------------

export interface MemberInfo {
  handle: string;
  image: string | null;
  name: string;
  userId: string;
}

/** Workspace members with their mention handles (agent keys stay reserved). */
export const workspaceMembers = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  reservedHandles: Iterable<string> = []
): Promise<MemberInfo[]> => {
  const rows = await ctx.runQuery(components.betterAuth.workspace.listMembers, {
    organizationId,
  });
  const sorted = [...rows].sort((a, b) => a.createdAt - b.createdAt);
  const handles = memberHandles(sorted, reservedHandles);
  return sorted.map((row) => ({
    userId: row.userId,
    name: row.name,
    image: row.image,
    handle: handles.get(row.userId) ?? row.userId,
  }));
};

/** Members with their uploaded avatar URL resolved (queries only need this). */
export const withAvatars = async (
  ctx: QueryCtx | MutationCtx,
  members: readonly MemberInfo[]
): Promise<MemberInfo[]> =>
  await Promise.all(
    members.map(async (member) => ({
      ...member,
      image: (await getAvatarUrl(ctx, member.userId)) ?? member.image,
    }))
  );

export const memberName = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  userId: string
): Promise<string> => {
  const members = await workspaceMembers(ctx, organizationId);
  return members.find((member) => member.userId === userId)?.name ?? "Someone";
};

// ---- Session follow-ups ---------------------------------------------------------------------

export type ForwardResult =
  | "ended"
  | "human-driving"
  | "not-started"
  | "paused"
  | "remote-control"
  | "sent";

/** One message of a follow-up turn and who wrote it. */
export interface FollowUpMessage {
  /** A person's yes to the worker's own step (PERSON_APPROVED_MARK). */
  approved?: boolean;
  authorKey: string;
  text: string;
}

/**
 * The text of a follow-up turn of several messages (oldest first). Only a
 * person's yes carries the approval line.
 */
export const followUpText = (messages: readonly FollowUpMessage[]) => {
  const text = messages
    .map((message) => withoutApprovalMark(message.text))
    .join("\n\n");
  return messages.some((message) => message.approved)
    ? `${text}\n\n${PERSON_APPROVED_MARK}`
    : text;
};

/**
 * Sends `messages` to a session as one follow-up turn: a transcript
 * `message` item each (by its author), session back to running, then
 * `/run/message` (threadRuns.messageRun) with their text joined. `asDriver`
 * sends even while a human drives or a person paused it (a person's own
 * messages); otherwise such a session is left alone. Nobody sends while the
 * conversation is open in Claude Code (Remote Control): it is driven from
 * claude.ai until that ends. `messageId` keeps a retried delivery from being
 * queued twice by the runtime (default: the first transcript item's).
 */
export const deliverToSession = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  input: {
    /**
     * The approval whose answer this is (a worker's own step): the answer is
     * marked undelivered until the runtime takes it (approvalRestart.ts).
     */
    approvalId?: Id<"threadActivities">;
    asDriver?: boolean;
    messageId?: string;
    messages: readonly FollowUpMessage[];
  }
): Promise<ForwardResult> => {
  if (isTerminalSession(session.state)) {
    return "ended";
  }
  if (isRemoteControlLive(session)) {
    return "remote-control";
  }
  if (session.driver.kind === "human" && !input.asDriver) {
    return "human-driving";
  }
  if (isManuallySuspended(session) && !input.asDriver) {
    return "paused";
  }
  if (!session.runnerName) {
    return "not-started";
  }
  await appendSessionItems(
    ctx,
    session,
    input.messages.map((message) => ({
      type: "message" as const,
      authorId: message.authorKey,
      text: message.text,
    }))
  );
  // A suspended session wakes up: the runtime restores it for this turn,
  // which holds a run slot until it ends (sessionCapacity.ts).
  await takeRunSlot(ctx, session);
  await ctx.db.patch("sessions", session._id, {
    state: "running",
    suspendedAt: undefined,
    suspendReason: undefined,
    suspendedBy: undefined,
    updatedAt: Date.now(),
  });
  if (session.driver.kind === "agent") {
    const agent = await sessionAgent(ctx, session);
    if (agent) {
      await setAgentStatus(ctx, agent, "working", "Working on a follow-up");
    }
  }
  const text = followUpText(input.messages);
  if (input.approvalId && input.messageId) {
    await ctx.db.patch("threadActivities", input.approvalId, {
      undeliveredAnswer: {
        sessionId: session._id,
        text,
        messageId: input.messageId,
        at: Date.now(),
      },
    });
  }
  await ctx.scheduler.runAfter(0, internal.threadRuns.messageRun, {
    sessionId: session._id,
    text,
    ...(input.messageId ? { messageId: input.messageId } : {}),
    ...(input.approvalId ? { approvalId: input.approvalId } : {}),
  });
  return "sent";
};

/** The runtime's dedupe id for an approval's answer. */
export const approvalMessageId = (approvalId: Id<"threadActivities">) =>
  `approval:${approvalId}`;

/** `deliverToSession` with one message (`text` by `authorKey`). */
export const forwardToSession = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  input: {
    approvalId?: Id<"threadActivities">;
    approved?: boolean;
    asDriver?: boolean;
    authorKey: string;
    text: string;
  }
): Promise<ForwardResult> =>
  await deliverToSession(ctx, session, {
    ...(input.asDriver ? { asDriver: true } : {}),
    // An approval's answer: one stable id, so delivering it again after a
    // restart never runs it twice (approvalRestart.ts).
    ...(input.approvalId
      ? {
          approvalId: input.approvalId,
          messageId: approvalMessageId(input.approvalId),
        }
      : {}),
    messages: [
      {
        authorKey: input.authorKey,
        text: input.text,
        ...(input.approved ? { approved: true } : {}),
      },
    ],
  });

/** The session of a worker agent, or `not_found`. */
export const requireAgentSession = async (
  ctx: QueryCtx | MutationCtx,
  agent: Doc<"threadAgents">
): Promise<Doc<"sessions">> => {
  const session = agent.sessionId
    ? await ctx.db.get("sessions", agent.sessionId)
    : null;
  if (!session) {
    throw threadError("not_found", `@${agent.key} has no session.`);
  }
  return session;
};
