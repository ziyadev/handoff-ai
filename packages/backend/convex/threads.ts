import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import { threadLiveRows, workspaceLiveRows } from "./agentLive";
import type { AskAnswer } from "./askFormModel";
import { MAX_MESSAGE_ATTACHMENTS } from "./attachmentModel";
import {
  attachmentLinks,
  attachmentNote,
  linkAttachments,
} from "./attachments";
import { recordAudit } from "./auditLog";
import { errorMessage, memberPermissions } from "./handoffTools/actor";
import { harnessIdValidator } from "./harnessProtocol";
import { resolveInboxApproval } from "./inboxNotify";
import { isCatalogModel, supportsReasoningEffort } from "./orchestratorModels";
import type { WakeInput } from "./orchestratorWake";
import {
  isSpecialistAgent,
  settleLead,
  startParkedTurns,
  WAKE_TEXT_MAX,
  wakeOrchestrator,
} from "./orchestratorWake";
import type { Capability } from "./permissions";
import { CAPABILITY_IDS, hasCapability } from "./permissions";
import { setActingUser } from "./runAs";
import schema from "./schema";
import { takeTasks } from "./taskThreads";
import { findLead, orchestratorIconValidator } from "./teamModel";
import type { ThreadActor } from "./threadAccess";
import {
  ownsThread,
  requirePermissionModeSetter,
  requireThread,
  requireThreadWriter,
  threadReader,
} from "./threadAccess";
import { answerHumanRequests, settleAttention } from "./threadAttention";
import { activeAutoApprove, dropAutoApprove } from "./threadAutoApprove";
import type { MemberInfo } from "./threadCore";
import {
  addHumanUser,
  attachLink,
  createThread,
  defaultRepositoryFor,
  insertActivity,
  involvedUsers,
  pickRepository,
  postEvent,
  reloadThread,
  requireRepository,
  setAgentStatus,
  threadAgents,
  threadLinks,
  threadPermissionOf,
  withAvatars,
  workspaceMembers,
  workspaceRepositories,
} from "./threadCore";
import { parseLinkUrl } from "./threadLinkParse";
import type {
  AutoApproveRule,
  OrchestratorModelChoice,
  PermissionMode,
  ReasoningEffort,
  ThreadKind,
  ThreadPriority,
  ThreadSource,
  ThreadStatus,
} from "./threadModel";
import {
  agentStatusValidator,
  approvalActivityValidator,
  attentionValidator,
  BRIEF_MAX,
  CHAT_HUMAN_MESSAGE_MAX,
  CLOSED_THREAD_STATUSES,
  delegationActivityValidator,
  eventActivityValidator,
  HUMAN_MESSAGE_MAX,
  handoffActivityValidator,
  isChatThread,
  isLeadAgent,
  isParkedThread,
  lastUpdateValidator,
  leadTurnState,
  liveValidator,
  MAX_LIST_THREADS,
  MAX_TIMELINE,
  messageActivityValidator,
  parseMentions,
  parseThreadKey,
  permissionModeValidator,
  prActivityValidator,
  reasoningEffortValidator,
  reportActivityValidator,
  signalActivityValidator,
  storedPriority,
  THREAD_PRIORITY_LABELS,
  THREAD_STATUS_LABELS,
  THREAD_STATUSES,
  TITLE_MAX,
  threadError,
  threadKey,
  threadPriorityValidator,
  threadSourceValidator,
  threadStatusValidator,
  updateActivityValidator,
  userKey,
} from "./threadModel";
import {
  haltThreadWork,
  handOffToSpecialist,
  parkedWorkers,
  setThreadStatus,
  takesHandoffs,
} from "./threadOps";
import {
  alwaysAllowableTool,
  approvalsOff,
  autoApproveEligible,
  autoApproveLabel,
  effectivePermissionMode,
  orchestratorDefaultMode,
  PERMISSION_MODE_LABELS,
} from "./threadPermissions";
import { clearTyping } from "./threadPresence";
import {
  clearFiredSchedule,
  clearThreadSchedule,
  scheduledStartError,
  scheduleThreadStart,
} from "./threadSchedule";
import { cardPlanCounts, settleTodosOnClose } from "./threadTodos";
import { resolveActive } from "./workspaces";

// Threads of the active workspace (docs/threads-runtime-design.md). Reads:
// any member. Writes (create, messages, approvals, status, links):
// `thread:create`, rate limited. Participant ids in activities are agent keys
// or `user:<userId>`; `get` resolves the humans.

const MAX_LIST_AGENTS = 20;
const MAX_APPROVALS = 100;

// ---- Views -------------------------------------------------------------------------

const listAgentValidator = v.object({
  key: v.string(),
  name: v.string(),
  kind: v.union(v.literal("orchestrator"), v.literal("worker")),
  status: agentStatusValidator,
  harnessId: v.optional(harnessIdValidator),
  /** The thread's lead orchestrator. */
  isLead: v.boolean(),
  /** A specialist orchestrator's chosen face. */
  icon: v.optional(orchestratorIconValidator),
});

const listRowValidator = v.object({
  _id: v.id("threads"),
  key: v.string(),
  number: v.number(),
  title: v.string(),
  status: threadStatusValidator,
  attention: attentionValidator,
  source: threadSourceValidator,
  repositoryId: v.optional(v.id("repositories")),
  repoFullName: v.optional(v.string()),
  /**
   * The thread works in a repository or folder. False: a research task
   * (no branch, pull request, merge or ship step; it closes with findings).
   */
  hasFolder: v.boolean(),
  costUsd: v.number(),
  priority: threadPriorityValidator,
  /** Plan progress (done items / items not cancelled); 0/0 = no plan. */
  planDone: v.number(),
  planTotal: v.number(),
  lastUpdate: v.optional(lastUpdateValidator),
  createdBy: v.optional(v.string()),
  assigneeUserId: v.optional(v.string()),
  createdAt: v.number(),
  updatedAt: v.number(),
  agents: v.array(listAgentValidator),
  /** The viewer created it or took part (posted, was mentioned, approved, drove). */
  involvesViewer: v.boolean(),
  /** When a backlog thread is scheduled to move to todo; unset = not scheduled. */
  scheduledStartAt: v.optional(v.number()),
});

const humanValidator = v.object({
  /** Participant id used in activities (`user:<userId>`). */
  key: v.string(),
  userId: v.string(),
  name: v.string(),
  handle: v.string(),
  image: v.union(v.string(), v.null()),
  isYou: v.boolean(),
});

const listAgents = async (ctx: QueryCtx, thread: Doc<"threads">) => {
  const threadId = thread._id;
  const agents = await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) => q.eq("threadId", threadId))
    .take(MAX_LIST_AGENTS);
  return await Promise.all(
    agents.map(async (agent) => {
      const { key, name, kind, status, harnessId, orchestratorId } = agent;
      const isOrchestrator = kind === "orchestrator";
      const isLead = isLeadAgent(agent, thread);
      const specialist =
        isOrchestrator && !isLead
          ? await ctx.db.get("orchestrators", orchestratorId)
          : null;
      return {
        key,
        name,
        kind,
        status,
        harnessId,
        isLead,
        icon: specialist?.icon,
      };
    })
  );
};

/** Threads of the active workspace, most recently updated first (max 100). */
export const list = query({
  args: { status: v.optional(threadStatusValidator) },
  returns: v.array(listRowValidator),
  handler: async (ctx, { status }) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return [];
    }
    const { organizationId } = actor;
    const rows = await takeTasks(
      status === undefined
        ? ctx.db
            .query("threads")
            .withIndex("by_organizationId_and_updatedAt", (q) =>
              q.eq("organizationId", organizationId)
            )
            .order("desc")
        : ctx.db
            .query("threads")
            .withIndex("by_organizationId_and_status_and_updatedAt", (q) =>
              q.eq("organizationId", organizationId).eq("status", status)
            )
            .order("desc"),
      MAX_LIST_THREADS
    );
    return await Promise.all(
      rows.map(async (thread) => ({
        _id: thread._id,
        key: threadKey(thread.number),
        number: thread.number,
        title: thread.title,
        status: thread.status,
        attention: thread.attention,
        source: thread.source,
        repositoryId: thread.repositoryId,
        repoFullName: thread.repoFullName,
        hasFolder: thread.repositoryId !== undefined,
        costUsd: thread.costUsd,
        priority: thread.priority ?? ("none" as const),
        ...(await cardPlanCounts(ctx, thread)),
        lastUpdate: thread.lastUpdate,
        createdBy: thread.createdBy,
        assigneeUserId: thread.assigneeUserId,
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
        agents: await listAgents(ctx, thread),
        involvesViewer:
          thread.createdBy === actor.userId ||
          (thread.humanUserIds ?? []).includes(actor.userId),
        scheduledStartAt: thread.scheduledStartAt,
      }))
    );
  },
});

const findThread = async (
  ctx: QueryCtx,
  organizationId: string,
  args: { id?: Id<"threads">; key?: string }
): Promise<Doc<"threads"> | null> => {
  if (args.id) {
    const thread = await ctx.db.get("threads", args.id);
    return thread?.organizationId === organizationId ? thread : null;
  }
  const number = args.key ? parseThreadKey(args.key) : null;
  if (number === null) {
    return null;
  }
  return await ctx.db
    .query("threads")
    .withIndex("by_organizationId_and_number", (q) =>
      q.eq("organizationId", organizationId).eq("number", number)
    )
    .unique();
};

/**
 * Humans on the thread: members who created it, posted, acted or were
 * mentioned (derived from the latest 500 timeline entries).
 */
const humanParticipants = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  members: readonly MemberInfo[]
): Promise<Set<string>> => {
  const userByHandle = new Map(
    members.map((member) => [member.handle, member.userId])
  );
  const activities = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_at", (q) => q.eq("threadId", thread._id))
    .order("desc")
    .take(MAX_TIMELINE);
  const ids = new Set<string>(thread.createdBy ? [thread.createdBy] : []);
  for (const activity of activities) {
    for (const id of involvedUsers(activity, userByHandle)) {
      ids.add(id);
    }
  }
  return ids;
};

/** The thread's effective mode, its lead's default and whether it's overridden. */
const permissionFields = async (ctx: QueryCtx, thread: Doc<"threads">) => {
  const lead = await ctx.db.get("orchestrators", thread.leadOrchestratorId);
  return {
    permissionMode: effectivePermissionMode(thread, lead),
    defaultPermissionMode: orchestratorDefaultMode(lead),
    permissionModeOverridden: thread.permissionMode !== undefined,
  };
};

/** One thread by key (`HND-12`) or id, with its agents and human participants. */
export const get = query({
  args: { key: v.optional(v.string()), id: v.optional(v.id("threads")) },
  returns: v.union(
    v.null(),
    v.object({
      // The scheduler job id stays server-side.
      thread: schema
        .doc("threads")
        .omit("scheduledStartJobId")
        .extend({ key: v.string() }),
      agents: v.array(schema.doc("threadAgents")),
      humans: v.array(humanValidator),
      /**
       * The permission mode every gate enforces: the thread's override, else
       * the lead's default (threadPermissions.ts).
       */
      permissionMode: permissionModeValidator,
      /** The lead's default mode (what the thread follows without an override). */
      defaultPermissionMode: permissionModeValidator,
      /** True when people overrode the mode on this thread. */
      permissionModeOverridden: v.boolean(),
      /** The viewer's participant id (`user:<userId>`). */
      viewerKey: v.string(),
      /**
       * The thread works in a repository or folder. False: a research task
       * (no branch, pull request, merge or ship step; it closes with its
       * findings). Hide PR, merge and branch UI then.
       */
      hasFolder: v.boolean(),
    })
  ),
  handler: async (ctx, args) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return null;
    }
    const thread = await findThread(ctx, actor.organizationId, args);
    if (!thread) {
      return null;
    }
    const agents = await threadAgents(ctx, thread._id);
    const members = await workspaceMembers(
      ctx,
      actor.organizationId,
      agents.map((agent) => agent.key)
    );
    const ids = await humanParticipants(ctx, thread, members);
    const humans = await withAvatars(
      ctx,
      members.filter((member) => ids.has(member.userId))
    );
    const {
      scheduledStartJobId: _job,
      autoApprove: _rules,
      ...visible
    } = thread;
    // Only the rules that count now: one whose giver lost the right is off.
    const autoApprove = await activeAutoApprove(ctx, thread);
    return {
      thread: {
        ...visible,
        ...(autoApprove.length > 0 ? { autoApprove } : {}),
        key: threadKey(thread.number),
      },
      agents,
      humans: humans.map((member) => ({
        key: userKey(member.userId),
        userId: member.userId,
        name: member.name,
        handle: member.handle,
        image: member.image,
        isYou: member.userId === actor.userId,
      })),
      ...(await permissionFields(ctx, thread)),
      viewerKey: userKey(actor.userId),
      hasFolder: thread.repositoryId !== undefined,
    };
  },
});

/** Thread keys one `refs` call resolves (the rest are ignored). */
const MAX_REFS = 40;

/**
 * Thread references ("HND-12" in a message) resolved in the active
 * workspace, in input order: unknown, malformed and duplicate keys are left
 * out. Live, so a card shows the referenced thread's current status.
 */
export const refs = query({
  args: { keys: v.array(v.string()) },
  returns: v.array(
    v.object({
      key: v.string(),
      title: v.string(),
      status: threadStatusValidator,
      attention: attentionValidator,
    })
  ),
  handler: async (ctx, { keys }) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return [];
    }
    const { organizationId } = actor;
    const numbers = [
      ...new Set(
        keys
          .map(parseThreadKey)
          .filter((number): number is number => number !== null)
      ),
    ].slice(0, MAX_REFS);
    const threads = await Promise.all(
      numbers.map((number) =>
        ctx.db
          .query("threads")
          .withIndex("by_organizationId_and_number", (q) =>
            q.eq("organizationId", organizationId).eq("number", number)
          )
          .first()
      )
    );
    return threads.flatMap((thread) =>
      thread
        ? [
            {
              key: threadKey(thread.number),
              title: thread.title,
              status: thread.status,
              attention: thread.attention,
            },
          ]
        : []
    );
  },
});

const canRead = async (ctx: QueryCtx, threadId: Id<"threads">) =>
  await ownsThread(ctx, await threadReader(ctx), threadId);

const liveRowValidator = v.object({
  threadId: v.id("threads"),
  agentKey: v.string(),
  live: liveValidator,
  /** The reply streaming in right now (liveFor only). */
  draft: v.optional(v.string()),
});

/**
 * Orchestrators of one thread that are mid-turn and what they're doing.
 * Kept apart from `get` so live steps (~1/s) don't re-run the heavy reads.
 */
export const liveFor = query({
  args: { threadId: v.id("threads") },
  returns: v.array(liveRowValidator),
  handler: async (ctx, { threadId }) => {
    if (!(await canRead(ctx, threadId))) {
      return [];
    }
    const rows = await threadLiveRows(ctx, threadId);
    return rows.map(({ agentKey, live, draft }) => ({
      threadId,
      agentKey,
      live,
      ...(draft ? { draft } : {}),
    }));
  },
});

/** Orchestrators mid-turn anywhere in the active workspace (list typing dots). */
export const liveForWorkspace = query({
  args: {},
  returns: v.array(liveRowValidator),
  handler: async (ctx) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return [];
    }
    const rows = await workspaceLiveRows(ctx, actor.organizationId);
    return rows.map(({ threadId, agentKey, live }) => ({
      threadId,
      agentKey,
      live,
    }));
  },
});

const activitySystemFields = {
  _id: v.id("threadActivities"),
  _creationTime: v.number(),
};
const timelineRowValidator = v.union(
  signalActivityValidator.extend(activitySystemFields),
  messageActivityValidator.extend(activitySystemFields),
  delegationActivityValidator.extend(activitySystemFields),
  updateActivityValidator.extend(activitySystemFields),
  approvalActivityValidator.extend({
    ...activitySystemFields,
    /** The viewer may answer it with "Always allow on this thread". */
    canAlways: v.boolean(),
  }),
  prActivityValidator.extend(activitySystemFields),
  eventActivityValidator.extend(activitySystemFields),
  handoffActivityValidator.extend(activitySystemFields),
  reportActivityValidator.extend(activitySystemFields)
);

type ActivityRow = Doc<"threadActivities">;

/** Entries one held timeline returns at most (`timeline` with `from`). */
const MAX_TIMELINE_HELD = 2000;

const clampLimit = (limit: number) =>
  Math.min(Math.max(1, Math.floor(limit)), MAX_TIMELINE);

/** Rows as the timeline shows them: a pending ask says if "Always" is offered. */
const toTimelineRows = async (ctx: QueryCtx, rows: readonly ActivityRow[]) => {
  // Only a pending ask can be answered, so most reads skip the lookups.
  const askable = rows.some(
    (row) =>
      row.type === "approval" &&
      row.state === "pending" &&
      autoApproveEligible(row.purpose)
  );
  const viewer = askable ? await resolveActive(ctx) : null;
  const manages =
    viewer?.access !== undefined &&
    viewer.access !== null &&
    hasCapability(viewer.permissions, "agent:manage");
  return rows.map((row) =>
    row.type === "approval"
      ? {
          ...row,
          canAlways:
            manages &&
            row.state === "pending" &&
            autoApproveEligible(row.purpose),
        }
      : row
  );
};

/**
 * The `limit` newest entries before `before` (all of them when unset), oldest
 * first, plus any that share the oldest one's moment: one write can post
 * several entries at the same `at`, and a page must never end between them.
 */
const newestRows = async (
  ctx: QueryCtx,
  threadId: Id<"threads">,
  limit: number,
  before = Number.POSITIVE_INFINITY
): Promise<ActivityRow[]> => {
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_at", (q) =>
      q.eq("threadId", threadId).lt("at", before)
    )
    .order("desc")
    .take(limit);
  const oldest = rows.at(-1);
  if (!oldest || rows.length < limit) {
    return rows.reverse();
  }
  const sameMoment = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_at", (q) =>
      q.eq("threadId", threadId).eq("at", oldest.at)
    )
    .take(MAX_TIMELINE);
  const known = new Set(rows.map((row) => row._id));
  return [
    ...sameMoment.filter((row) => !known.has(row._id)),
    ...rows.reverse(),
  ];
};

/**
 * The thread's timeline, oldest first: the latest `limit` entries (500), or
 * with `from` everything since that moment. The open thread page reads the
 * latest TIMELINE_PAGE, then holds its start with `from` so entries never
 * slide out of a growing thread; older ones come from `timelineBefore`.
 */
export const timeline = query({
  args: {
    threadId: v.id("threads"),
    limit: v.optional(v.number()),
    from: v.optional(v.number()),
  },
  returns: v.array(timelineRowValidator),
  handler: async (ctx, { threadId, limit = MAX_TIMELINE, from }) => {
    if (!(await canRead(ctx, threadId))) {
      return [];
    }
    const rows =
      from === undefined
        ? await newestRows(ctx, threadId, clampLimit(limit))
        : (
            await ctx.db
              .query("threadActivities")
              .withIndex("by_threadId_and_at", (q) =>
                q.eq("threadId", threadId).gte("at", from)
              )
              .order("desc")
              .take(MAX_TIMELINE_HELD)
          ).reverse();
    return await toTimelineRows(ctx, rows);
  },
});

/** The entries right before `before`, oldest first (scrolling up). */
export const timelineBefore = query({
  args: { threadId: v.id("threads"), before: v.number(), limit: v.number() },
  returns: v.array(timelineRowValidator),
  handler: async (ctx, { threadId, before, limit }) =>
    (await canRead(ctx, threadId))
      ? await toTimelineRows(
          ctx,
          await newestRows(ctx, threadId, clampLimit(limit), before)
        )
      : [],
});

/**
 * What the page needs whether or not its part of the timeline is loaded: the
 * approvals still waiting on a person and the thread's pull requests, oldest
 * first.
 */
export const timelineCards = query({
  args: { threadId: v.id("threads") },
  returns: v.array(timelineRowValidator),
  handler: async (ctx, { threadId }) => {
    if (!(await canRead(ctx, threadId))) {
      return [];
    }
    const ofType = (type: "approval" | "pr") =>
      ctx.db
        .query("threadActivities")
        .withIndex("by_threadId_and_type_and_at", (q) =>
          q.eq("threadId", threadId).eq("type", type)
        )
        .order("desc")
        .take(MAX_APPROVALS);
    const [approvals, prs] = await Promise.all([
      ofType("approval"),
      ofType("pr"),
    ]);
    const pending = approvals.filter(
      (row) => row.type === "approval" && row.state === "pending"
    );
    return await toTimelineRows(
      ctx,
      [...pending, ...prs].sort((a, b) => a.at - b.at)
    );
  },
});

/** Links attached to the thread, oldest first (removed ones carry `removedAt`). */
export const links = query({
  args: { threadId: v.id("threads") },
  returns: v.array(schema.doc("threadLinks")),
  handler: async (ctx, { threadId }) =>
    (await canRead(ctx, threadId)) ? await threadLinks(ctx, threadId) : [],
});

// ---- Writes ------------------------------------------------------------------------------

type ApprovalRow = Extract<Doc<"threadActivities">, { type: "approval" }>;

const checkText = (label: string, value: string, max: number) => {
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw threadError("invalid", `${label} is too long (max ${max}).`);
  }
  return trimmed;
};

const nameOf = (members: readonly MemberInfo[], userId: string) =>
  members.find((member) => member.userId === userId)?.name ?? "Someone";

const nameWithHandle = (members: readonly MemberInfo[], userId: string) => {
  const member = members.find((row) => row.userId === userId);
  return member ? `${member.name} (@${member.handle})` : "Someone";
};

/** Who a thread write is attributed to when it isn't a signed-in member (agents). */
export interface ThreadAuthor {
  /** Participant key in activities ("handoff", or `user:<id>`). */
  key: string;
  /** How the wake text names them. */
  name: string;
}

const authorOf = async (
  ctx: MutationCtx,
  actor: ThreadActor,
  by: ThreadAuthor | undefined
): Promise<ThreadAuthor> => {
  if (by) {
    return by;
  }
  const members = await workspaceMembers(ctx, actor.organizationId);
  return { key: userKey(actor.userId), name: nameOf(members, actor.userId) };
};

/** Who picks a manual thread up, and on which model (composer hand off). */
export interface ManualThreadPick {
  effort?: ReasoningEffort;
  /** Catalog slug; pinned on that orchestrator's agent for this thread. */
  modelId?: string;
  /** The lead or a specialist that takes hand-offs; absent = the lead. */
  orchestratorId?: Id<"orchestrators">;
}

/**
 * Checks a hand-off pick: the orchestrator belongs to the workspace, isn't
 * archived and is the lead or a specialist that takes hand-offs; the model
 * is in the orchestrator catalog; an effort only goes with a model that
 * takes one. Returns the specialist (null = the lead) and the model choice.
 */
const resolvePick = async (
  ctx: MutationCtx,
  organizationId: string,
  pick: ManualThreadPick
): Promise<{
  model: OrchestratorModelChoice | undefined;
  specialist: Doc<"orchestrators"> | null;
}> => {
  const target = pick.orchestratorId
    ? await ctx.db.get("orchestrators", pick.orchestratorId)
    : null;
  if (pick.orchestratorId) {
    const isWorkspaceLead =
      target?.isLead === true &&
      target.organizationId === organizationId &&
      target.archivedAt === undefined;
    if (!(isWorkspaceLead || takesHandoffs(target, organizationId))) {
      throw threadError(
        "invalid",
        "Pick the lead or a specialist that takes hand-offs."
      );
    }
  }
  const modelId = pick.modelId?.trim();
  if (modelId !== undefined && !isCatalogModel(modelId)) {
    throw threadError(
      "invalid",
      `Unknown orchestrator model "${modelId.slice(0, 64)}". Pick one from the list.`
    );
  }
  if (pick.effort !== undefined) {
    const configured =
      target?.modelId ?? (await findLead(ctx, organizationId))?.modelId;
    if (!supportsReasoningEffort(modelId ?? configured)) {
      throw threadError("invalid", "This model doesn't take an effort level.");
    }
  }
  const model =
    modelId === undefined && pick.effort === undefined
      ? undefined
      : { modelId, reasoningEffort: pick.effort };
  return {
    model,
    specialist: target && !target.isLead ? target : null,
  };
};

/**
 * The repository when none was picked: the creator's last used one, else the
 * workspace's best guess (nobody is asked here).
 */
const repositoryForNewThread = async (
  ctx: MutationCtx,
  actor: { organizationId: string; userId: string }
): Promise<Doc<"repositories"> | null> => {
  const { organizationId, userId } = actor;
  const repositories = await workspaceRepositories(ctx, organizationId);
  return (
    (await defaultRepositoryFor(ctx, {
      organizationId,
      repositories,
      userId,
    })) ?? pickRepository(repositories, undefined)
  );
};

/** The picked repository, none (`null`), or the default when left out. */
const newThreadRepository = async (
  ctx: MutationCtx,
  actor: { organizationId: string; userId: string },
  picked: Id<"repositories"> | null | undefined
): Promise<Doc<"repositories"> | null> => {
  if (picked === null) {
    return null;
  }
  return picked
    ? await requireRepository(ctx, picked, actor.organizationId)
    : await repositoryForNewThread(ctx, actor);
};

/** The lead's wake text when a thread opens (a chat has no `HND-N`). */
const openedText = (
  author: ThreadAuthor,
  kind: ThreadKind | undefined,
  key: string,
  title: string
) =>
  kind === "chat"
    ? `${author.name} started a chat`
    : `${author.name} opened ${key} "${title}"`;

/**
 * Starts a thread by hand: opening event, the brief as the creator's first
 * message, then the lead wakes, or the picked specialist gets it as a
 * hand-off from the creator (the lead stays idle until it reports). Shared
 * by `create` and the Handoff tools; the caller checked `thread:create`.
 */
export const createManualThread = async (
  ctx: MutationCtx,
  actor: ThreadActor,
  args: {
    brief: string;
    /** `null` = none on purpose; omitted = the creator's default. */
    repositoryId?: Id<"repositories"> | null;
    title: string;
    /** The composer's permission mode; omitted = from the lead's autonomy. */
    permissionMode?: PermissionMode;
    /** The creator's uploads (attachments.register), sent with the brief. */
    attachmentIds?: readonly Id<"threadAttachments">[];
    /** `backlog` parks it: nobody is woken until it moves out. Default `todo`. */
    status?: "backlog" | "todo";
    /** Default `none`. */
    priority?: ThreadPriority;
    /** Who drives it first; omitted = the creator (threadCore.createThread). */
    actingUserId?: string | null;
    /** Where it came from; omitted = manual (a routine run passes its own). */
    source?: ThreadSource;
    /** `chat` = a Home chat (chats.ts): no `HND-N` number, never a task. */
    kind?: ThreadKind;
    /** The chat this task was started from (the orchestrator's create_task). */
    parentChatId?: Id<"threads">;
    /** A task number the creator reserved (threadNumbers.reserve). */
    reservedNumber?: number;
    /** Runs right after the thread is created, before anyone wakes (chats.create picks who answers). */
    onCreated?: (thread: Doc<"threads">) => Promise<Doc<"threads">>;
  } & ManualThreadPick,
  by?: ThreadAuthor
): Promise<{ key: string; threadId: Id<"threads"> }> => {
  const title = checkText("Title", args.title, TITLE_MAX);
  if (title.length === 0) {
    throw threadError("invalid", "Give the thread a title.");
  }
  // A chat's brief is the person's first message.
  const brief =
    args.kind === "chat"
      ? checkText("Message", args.brief, CHAT_HUMAN_MESSAGE_MAX)
      : checkText("Brief", args.brief, BRIEF_MAX);
  const parked = args.status === "backlog";
  const { model, specialist } = await resolvePick(
    ctx,
    actor.organizationId,
    args
  );
  if (parked && specialist) {
    throw threadError(
      "invalid",
      "A backlog thread starts with the lead. Pick the lead, or start it now to hand it to a specialist."
    );
  }
  const repository = await newThreadRepository(ctx, actor, args.repositoryId);
  const created = await createThread(ctx, {
    organizationId: actor.organizationId,
    title,
    status: parked ? "backlog" : "todo",
    priority: args.priority ? storedPriority(args.priority) : undefined,
    source: args.source ?? { kind: "manual", label: "Manual" },
    repository,
    createdBy: actor.userId,
    kind: args.kind,
    parentChatId: args.parentChatId,
    ...(args.actingUserId === undefined
      ? {}
      : { actingUserId: args.actingUserId }),
    leadModel: specialist ? undefined : model,
    reservedNumber: args.reservedNumber,
  });
  const thread = args.onCreated ? await args.onCreated(created) : created;
  if (args.permissionMode) {
    await ctx.db.patch("threads", thread._id, {
      permissionMode: args.permissionMode,
    });
  }
  const author = await authorOf(ctx, actor, by);
  await postEvent(ctx, thread, {
    actorId: author.key,
    kind: "opened",
    text: "opened the thread",
  });
  const attachmentIds = args.attachmentIds ?? [];
  let briefId: Id<"threadActivities"> | undefined;
  let attached: Doc<"threadAttachments">[] = [];
  if (brief || attachmentIds.length > 0) {
    briefId = await insertActivity(ctx, thread, {
      type: "message",
      authorKey: author.key,
      authorId: author.key,
      body: brief,
    });
    attached = await linkAttachments(
      ctx,
      actor,
      thread,
      briefId,
      attachmentIds
    );
  }
  const key = threadKey(thread.number);
  if (parked) {
    // Parked: the lead joined but isn't woken; leaving backlog wakes it
    // (moveThreadStatus), and it reads the brief from the timeline then.
    await settleLead(ctx, await reloadThread(ctx, thread._id));
    return { threadId: thread._id, key };
  }
  if (specialist) {
    const task = brief ? `${title}\n\n${brief}` : title;
    await handOffToSpecialist(ctx, thread, specialist, {
      fromKey: author.key,
      fromName: author.name,
      model,
      reason: `${author.name} picked ${specialist.name} when opening the thread`,
      task: `${task}${await attachmentLinks(ctx, attached)}`,
    });
    // The lead joined but has nothing to do until the specialist reports.
    await settleLead(ctx, await reloadThread(ctx, thread._id));
    return { threadId: thread._id, key };
  }
  await wakeOrchestrator(ctx, thread._id, {
    kind: "thread-created",
    text: `${openedText(author, args.kind, key, title)}${brief ? `: ${brief}` : "."}${attachmentNote(attached)}`,
    payload: {
      userId: actor.userId,
      // The brief message (its attachments, if any, go into the turn prompt).
      ...(briefId ? { activityId: briefId } : {}),
    },
  });
  return { threadId: thread._id, key };
};

/**
 * Starts a thread by hand: opening event, the brief as the creator's first
 * message, the lead (or the picked specialist) picks it up. `orchestratorId`,
 * `modelId` and `effort` are the composer's hand-off choices; omitted, the
 * lead wakes on its configured model. `status: "backlog"` ("Add to
 * backlog") parks it without waking anyone (no specialist pick then);
 * `priority` defaults to `none`.
 */
export const create = mutation({
  args: {
    title: v.string(),
    brief: v.string(),
    /** `null` = no repository on purpose (the lead asks when it needs one). */
    repositoryId: v.optional(v.union(v.id("repositories"), v.null())),
    orchestratorId: v.optional(v.id("orchestrators")),
    modelId: v.optional(v.string()),
    effort: v.optional(reasoningEffortValidator),
    permissionMode: v.optional(permissionModeValidator),
    attachmentIds: v.optional(v.array(v.id("threadAttachments"))),
    status: v.optional(v.union(v.literal("backlog"), v.literal("todo"))),
    priority: v.optional(threadPriorityValidator),
    /**
     * Scheduled start (ms): the thread is parked in backlog and moves to
     * todo at this time (scheduleStart). Not with a specialist pick.
     */
    startAt: v.optional(v.number()),
    /**
     * A number from threadNumbers.reserve: taken outside this (long)
     * transaction so tasks started at once don't all retry on the counter.
     */
    number: v.optional(v.number()),
  },
  returns: v.object({ threadId: v.id("threads"), key: v.string() }),
  handler: async (ctx, { startAt, number, ...rest }) => {
    const actor = await requireThreadWriter(ctx, "threadCreate");
    const args = { ...rest, reservedNumber: number };
    await requirePermissionModeSetter(ctx, args.permissionMode);
    if (startAt === undefined) {
      return await createManualThread(ctx, actor, args);
    }
    const invalid = scheduledStartError(startAt, Date.now());
    if (invalid) {
      throw threadError("invalid", invalid);
    }
    const created = await createManualThread(ctx, actor, {
      ...args,
      status: "backlog",
    });
    await scheduleThreadStart(
      ctx,
      await reloadThread(ctx, created.threadId),
      startAt,
      actor.userId
    );
    return created;
  },
});

/** One orchestrator a human message wakes, and which of its workers it mentions. */
interface WakeTarget {
  /** A specialist orchestrator agent; undefined = the lead. */
  agentKey: string | undefined;
  workers: string[];
}

/**
 * Who a human message wakes. Mentioned workers aren't messaged directly:
 * the orchestrator that owns each one (the specialist that delegated to it
 * while not recalled, else the lead) wakes with the message and decides
 * (message_worker, delegate, or answer itself). Mentioned specialists wake
 * on their own; the lead also wakes when it's mentioned or nobody is. Every
 * orchestrator whose request_human the message answers (`askers`) wakes too.
 */
const wakeTargets = (
  thread: Doc<"threads">,
  agents: readonly Doc<"threadAgents">[],
  handles: readonly string[],
  askers: readonly string[] = []
): WakeTarget[] => {
  // A chat's message is for whoever the chat talks to (chats.send switched
  // to the one it @mentions): its lead, never a worker or a resting agent.
  if (isChatThread(thread)) {
    return [{ agentKey: undefined, workers: [] }];
  }
  const mentioned = agents.filter((agent) => handles.includes(agent.key));
  const byKey = new Map(agents.map((agent) => [agent.key, agent]));
  const targets = new Map<string | undefined, string[]>();
  const add = (agentKey: string | undefined, worker?: string) => {
    const workers = targets.get(agentKey) ?? [];
    if (worker) {
      workers.push(worker);
    }
    targets.set(agentKey, workers);
  };
  // A specialist that can take the wake, else the lead.
  const activeSpecialist = (agent: Doc<"threadAgents"> | undefined) =>
    agent && isSpecialistAgent(agent, thread) && agent.status !== "paused"
      ? agent.key
      : undefined;
  const ownerOf = (worker: Doc<"threadAgents">) =>
    activeSpecialist(
      worker.delegatedByKey ? byKey.get(worker.delegatedByKey) : undefined
    );
  for (const agent of mentioned) {
    if (agent.kind === "worker") {
      add(ownerOf(agent), agent.key);
    } else if (isSpecialistAgent(agent, thread)) {
      add(agent.key);
    } else {
      add(undefined);
    }
  }
  // Agents whose request for input this reply answered (request_human, or a
  // worker's ask_orchestrator: the orchestrator that owns it passes it on).
  for (const key of askers) {
    const asker = byKey.get(key);
    add(asker?.kind === "worker" ? ownerOf(asker) : activeSpecialist(asker));
  }
  const mentionsOnlyHumans = handles.length > 0 && mentioned.length === 0;
  if (targets.size === 0 && !mentionsOnlyHumans) {
    add(undefined);
  }
  return [...targets].map(([agentKey, workers]) => ({ agentKey, workers }));
};

/** The wake text: who said it, which of the orchestrator's workers it names. */
const mentionWakeText = (
  who: string,
  text: string,
  workers: readonly string[]
) =>
  workers.length > 0
    ? `${who} (mentions ${workers.map((key) => `@${key}`).join(", ")}, your worker${workers.length > 1 ? "s" : ""}; pass it on with message_worker unless you can answer from the thread): ${text}`
    : `${who}: ${text}`;

/** The author and the members a message @mentions take part in the thread. */
const noteHumans = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  authorId: string,
  handles: readonly string[]
) => {
  await addHumanUser(ctx, thread, authorId);
  if (handles.length === 0) {
    return;
  }
  const agents = await threadAgents(ctx, thread._id);
  const members = await workspaceMembers(
    ctx,
    thread.organizationId,
    agents.map((agent) => agent.key)
  );
  for (const member of members) {
    if (handles.includes(member.handle)) {
      // biome-ignore lint/performance/noAwaitInLoops: few mentions, one patch each.
      await addHumanUser(ctx, thread, member.userId);
    }
  }
};

/**
 * A form's wake: its "Q: … A: …" text, then the same answers as JSON when
 * both fit in one wake (long answers stay in the message, which the agent
 * reads in the thread).
 */
const withFormJson = (text: string, json: string | undefined): string => {
  if (!json) {
    return text;
  }
  const withJson = `${text}\n\nThe same answers as JSON: ${json}`;
  return withJson.length <= WAKE_TEXT_MAX ? withJson : text;
};

/**
 * Posts a member's message on a thread and wakes the orchestrators it
 * concerns (wakeTargets). Shared by `sendMessage` and `chats.send`; the
 * caller checked the writer and the thread.
 */
export const postHumanMessage = async (
  ctx: MutationCtx,
  actor: ThreadActor,
  thread: Doc<"threads">,
  body: string,
  attachmentIds: readonly Id<"threadAttachments">[] = [],
  /** The message answers this form (askForms.answerAsk). */
  form?: { askId: Id<"threadActivities">; answers: AskAnswer[]; json: string }
): Promise<{
  activityId: Id<"threadActivities">;
  forwardedTo: string[];
  wokeOrchestrator: boolean;
}> => {
  const text = checkText(
    "Message",
    body,
    isChatThread(thread) ? CHAT_HUMAN_MESSAGE_MAX : HUMAN_MESSAGE_MAX
  );
  if (text.length === 0 && attachmentIds.length === 0) {
    throw threadError("invalid", "Write a message first.");
  }
  const author = userKey(actor.userId);
  const activityId = await insertActivity(ctx, thread, {
    type: "message",
    authorKey: author,
    authorId: author,
    body: text,
    ...(form ? { answersAskId: form.askId } : {}),
  });
  const attached = await linkAttachments(
    ctx,
    actor,
    thread,
    activityId,
    attachmentIds
  );
  // The sender drives the thread now: work delegated next runs on their
  // harness connection (runAs.ts).
  await setActingUser(ctx, thread, actor.userId);
  // Sent: no longer typing (else the typing hold would delay this wake).
  await clearTyping(ctx, thread._id, actor.userId);
  const handles = parseMentions(text);
  await noteHumans(ctx, thread, actor.userId, handles);
  // A person replied: the agents' open requests for input are answered,
  // and each agent that asked wakes with the reply.
  const askers = await answerHumanRequests(ctx, thread._id, {
    answer: text,
    byKey: author,
  });
  if (form) {
    // The form settled with this reply above; its answers stay on it.
    const ask = await ctx.db.get("threadActivities", form.askId);
    if (ask?.type === "message" && ask.ask) {
      await ctx.db.patch("threadActivities", ask._id, {
        ask: { ...ask.ask, answers: form.answers },
      });
    }
  }
  const agents = await threadAgents(ctx, thread._id);
  const targets = wakeTargets(thread, agents, handles, askers);
  if (targets.length > 0) {
    const members = await workspaceMembers(
      ctx,
      actor.organizationId,
      agents.map((agent) => agent.key)
    );
    const who = nameWithHandle(members, actor.userId);
    for (const target of targets) {
      // biome-ignore lint/performance/noAwaitInLoops: one wake per orchestrator.
      await wakeOrchestrator(ctx, thread._id, {
        agentKey: target.agentKey,
        kind: "human-message",
        text: withFormJson(
          `${mentionWakeText(who, text, target.workers)}${attachmentNote(attached)}`,
          form?.json
        ),
        payload: {
          activityId,
          userId: actor.userId,
          ...(target.workers.length > 0
            ? { mentionedWorkers: target.workers.join(",") }
            : {}),
        },
      });
    }
  }
  return {
    activityId,
    // Workers are no longer messaged directly; their orchestrator decides.
    forwardedTo: [],
    // Parked: the lead answers in a parked turn; specialists' messages
    // are queued until the thread leaves Backlog.
    wokeOrchestrator:
      targets.length > 0 &&
      (!isParkedThread(thread) ||
        targets.some((target) => target.agentKey === undefined)),
  };
};

/**
 * A human message. It wakes the orchestrators it concerns (wakeTargets):
 * a mentioned worker's owner gets it and decides whether to pass it on
 * (message_worker posts the `routed` event then). On a thread parked in
 * Backlog only the lead wakes, for a parked turn (a planning conversation
 * with a restricted toolset, orchestratorParked.ts); a specialist's copy is
 * queued until the thread leaves Backlog (`wokeOrchestrator` false when
 * only specialists were addressed). `forwardedTo` stays empty (kept for
 * older clients).
 */
export const sendMessage = mutation({
  args: {
    threadId: v.id("threads"),
    body: v.string(),
    attachmentIds: v.optional(v.array(v.id("threadAttachments"))),
  },
  returns: v.object({
    activityId: v.id("threadActivities"),
    forwardedTo: v.array(v.string()),
    wokeOrchestrator: v.boolean(),
  }),
  handler: async (ctx, { threadId, body, attachmentIds = [] }) => {
    const actor = await requireThreadWriter(ctx);
    const thread = await requireThread(ctx, threadId, actor.organizationId);
    return await postHumanMessage(ctx, actor, thread, body, attachmentIds);
  },
});

const isCapability = (value: string): value is Capability =>
  (CAPABILITY_IDS as readonly string[]).includes(value);

/** Refuses a yes from a member who doesn't hold `capability` now. */
const requireApproverCapability = async (
  ctx: MutationCtx,
  organizationId: string,
  userId: string,
  capability: string
) => {
  if (capability === "member") {
    return;
  }
  const permissions = await memberPermissions(ctx, organizationId, userId);
  if (
    !(
      permissions &&
      isCapability(capability) &&
      hasCapability(permissions, capability)
    )
  ) {
    throw threadError(
      "forbidden",
      `Approving this needs the "${capability}" permission. Ask someone who has it.`
    );
  }
};

const auditThread = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  input: {
    after?: Record<string, unknown>;
    approvalId?: string;
    before?: Record<string, unknown>;
    summary: string;
    tool: string;
    userId: string;
  }
) => {
  const { approvalId, userId, ...entry } = input;
  await recordAudit(ctx, {
    ...entry,
    organizationId: thread.organizationId,
    actor: {
      kind: "user",
      userId,
      threadId: thread._id,
      ...(approvalId ? { approvalId } : {}),
    },
    target: {
      kind: "thread",
      ref: threadKey(thread.number),
      label: thread.title,
    },
    outcome: "ok",
  });
};

/**
 * "Always allow on this thread": the approver, who must also hold
 * `agent:manage` (it lifts an approval gate, like Never ask mode does),
 * allows the purpose's action from now on. Refused for anything
 * autoApproveEligible leaves out, whatever the client shows.
 */
const alwaysAllow = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  activity: ApprovalRow,
  userId: string
) => {
  const { purpose } = activity;
  if (!autoApproveEligible(purpose)) {
    throw threadError(
      "forbidden",
      "This needs a yes every time. Approve it once instead."
    );
  }
  await requireApproverCapability(
    ctx,
    thread.organizationId,
    userId,
    "agent:manage"
  );
  // Rules no longer in force go; the giver of a new one is this approver.
  const rules = await activeAutoApprove(ctx, thread);
  const rule: AutoApproveRule = {
    kind: purpose.kind,
    ...(purpose.kind === "mcp_write"
      ? { tool: alwaysAllowableTool(purpose.tool) }
      : {}),
    byUserId: userId,
    at: Date.now(),
  };
  if (rules.some((row) => row.kind === rule.kind && row.tool === rule.tool)) {
    return;
  }
  await ctx.db.patch("threads", thread._id, { autoApprove: [...rules, rule] });
  const label = autoApproveLabel(rule);
  await postEvent(ctx, thread, {
    actorId: userKey(userId),
    kind: "status",
    text: `always allows ${label} on this thread`,
  });
  await auditThread(ctx, thread, {
    tool: "thread_always_allow",
    summary: `Always allow ${label} on ${threadKey(thread.number)}`,
    after: { kind: rule.kind, ...(rule.tool ? { tool: rule.tool } : {}) },
    approvalId: activity._id,
    userId,
  });
};

const requirePending = (activity: ApprovalRow) => {
  if (activity.state === "superseded") {
    throw threadError(
      "conflict",
      activity.supersededReason === "bypass"
        ? "This request was withdrawn: approvals are off in Don't ask mode."
        : "This request was replaced by a newer one. Answer that one instead."
    );
  }
  if (activity.state !== "pending") {
    throw threadError("conflict", "Someone already answered this.");
  }
};

/** The workspace's approval; "always" only makes sense with a yes. */
const requireApproval = async (
  ctx: MutationCtx,
  organizationId: string,
  input: {
    activityId: Id<"threadActivities">;
    always?: boolean;
    approve: boolean;
  }
): Promise<ApprovalRow> => {
  const activity = await ctx.db.get("threadActivities", input.activityId);
  if (
    activity?.organizationId !== organizationId ||
    activity.type !== "approval"
  ) {
    throw threadError("not_found", "Approval not found.");
  }
  if (input.always && !input.approve) {
    throw threadError("invalid", "Only an approval can be made permanent.");
  }
  return activity;
};

/**
 * Answers a pending approval as member `userId`: state, attention, the
 * asker's status, and the asking orchestrator woken with the decision.
 * `always` also allows the action for the rest of the thread (alwaysAllow).
 */
const answerApproval = async (
  ctx: MutationCtx,
  organizationId: string,
  input: {
    activityId: Id<"threadActivities">;
    always?: boolean;
    approve: boolean;
    userId: string;
  }
) => {
  const { always = false, approve, userId } = input;
  const activity = await requireApproval(ctx, organizationId, input);
  requirePending(activity);
  // [handoff tools] a workspace change runs as the approver, so only a
  // member holding the tool's capability may say yes (anyone may say no).
  const change =
    activity.purpose?.kind === "workspace_change" ? activity.purpose : null;
  if (approve && change) {
    await requireApproverCapability(
      ctx,
      organizationId,
      userId,
      change.capability
    );
  }
  const thread = await requireThread(ctx, activity.threadId, organizationId);
  if (always) {
    await alwaysAllow(ctx, thread, activity, userId);
  }
  await ctx.db.patch("threadActivities", activity._id, {
    state: approve ? "approved" : "denied",
    resolvedBy: userKey(userId),
    resolvedAt: Date.now(),
  });
  await addHumanUser(ctx, thread, userId);
  if (approve) {
    // A yes drives the thread (a denial doesn't): runAs.ts requester.
    await setActingUser(ctx, thread, userId);
  }
  await resolveInboxApproval(ctx, activity._id, userId); // inbox: resolve its rows
  const approvals = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "approval")
    )
    .order("desc")
    .take(MAX_APPROVALS);
  const stillPending = approvals.some(
    (row) =>
      row._id !== activity._id &&
      row.type === "approval" &&
      row.state === "pending"
  );
  if (!stillPending) {
    // Still needs-you while a request for input is open.
    await settleAttention(ctx, thread._id);
  }
  const asker = await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) =>
      q.eq("threadId", thread._id).eq("key", activity.authorId)
    )
    .unique();
  if (asker?.status === "needs-you") {
    await setAgentStatus(
      ctx,
      asker,
      "working",
      approve ? "Approved, continuing" : "Denied"
    );
  }
  const members = await workspaceMembers(ctx, organizationId);
  if (approve && change) {
    // Applied right away as the approver; the outcome wakes the asker.
    await ctx.scheduler.runAfter(
      0,
      internal.orchestratorHandoff.applyApproved,
      { activityId: activity._id, approverName: nameOf(members, userId) }
    );
    return;
  }
  // The orchestrator that asked (the lead, or a specialist) gets the answer.
  await wakeOrchestrator(ctx, thread._id, {
    agentKey: asker?.kind === "orchestrator" ? asker.key : undefined,
    kind: "approval",
    text: `${nameOf(members, userId)} ${approve ? "approved" : "denied"}: "${activity.question}"`,
    payload: { activityId: activity._id, approved: approve, userId },
  });
};

/**
 * Answers a pending approval and wakes the orchestrator with the decision
 * (a suggested team note: saves or drops it, no wake). `always` with a yes
 * allows the same action for the rest of the thread (`agent:manage`).
 */
export const resolveApproval = mutation({
  args: {
    activityId: v.id("threadActivities"),
    approve: v.boolean(),
    always: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, { activityId, approve, always }) => {
    const actor = await requireThreadWriter(ctx);
    await answerApproval(ctx, actor.organizationId, {
      activityId,
      approve,
      always,
      userId: actor.userId,
    });
    return null;
  },
});

/**
 * Stops always allowing an action on the thread: the rule at `index` of the
 * `autoApprove` that `get` returns (the rules in force), or all of them. Anyone who can write in the thread may, as
 * it only brings the question back.
 */
export const revokeAutoApprove = mutation({
  args: { threadId: v.id("threads"), index: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { threadId, index }) => {
    const actor = await requireThreadWriter(ctx);
    const thread = await requireThread(ctx, threadId, actor.organizationId);
    const removed =
      index === undefined
        ? (thread.autoApprove ?? [])
        : (await activeAutoApprove(ctx, thread)).slice(index, index + 1);
    if (removed.length === 0) {
      if (index === undefined) {
        return null;
      }
      throw threadError("not_found", "That action is no longer allowed.");
    }
    await dropAutoApprove(ctx, thread, removed, {
      event: (label) => `stopped always allowing ${label}`,
      userId: actor.userId,
    });
    return null;
  },
});

/**
 * Dev/test helper: `resolveApproval` as member `userId` without auth
 * (internal only; `bunx convex run threads:devResolveApproval`).
 */
export const devResolveApproval = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    activityId: v.id("threadActivities"),
    approve: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, userId, activityId, approve }) => {
    await answerApproval(ctx, organizationId, { activityId, approve, userId });
    return null;
  },
});

/** The thread's first lead event of `kind` (consumed only, or any). */
const firstLeadEvent = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  kind: string,
  consumedOnly: boolean
) =>
  await ctx.db
    .query("orchestratorEvents")
    .withIndex(
      "by_threadId_and_agentKey_and_kind_and_consumedAt_and_at",
      (q) => {
        const range = q
          .eq("threadId", threadId)
          .eq("agentKey", undefined)
          .eq("kind", kind);
        return consumedOnly ? range.gte("consumedAt", 0) : range;
      }
    )
    .first();

/**
 * Whether the thread's work never started (it was created in backlog and
 * hasn't left it). People may have talked with the lead meanwhile: a parked
 * turn (orchestratorWake.ts) leaves `lastTurnAt` unset and only reads human
 * messages. A real start always queues the lead a `thread-created` wake
 * (kept until the thread is deleted, consumed or not: e.g. backlog -> todo
 * -> review before the first turn), or a `signal` wake for a thread a
 * signal opened (it counts once a turn read it, or when the thread isn't
 * parked, so its turn is about to read it).
 */
const neverStarted = async (ctx: MutationCtx, thread: Doc<"threads">) => {
  if ((await leadTurnState(ctx, thread)).lastTurnAt !== undefined) {
    return false;
  }
  if (await firstLeadEvent(ctx, thread._id, "thread-created", false)) {
    return false;
  }
  const signal = await firstLeadEvent(
    ctx,
    thread._id,
    "signal",
    isParkedThread(thread)
  );
  return signal === null;
};

/**
 * The first-turn wake of a thread that was parked from the start: like
 * `createManualThread`'s, with the brief's attachments (payload
 * `activityId`) so the lead sees them inlined.
 */
const firstWake = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  label: string,
  authorName: string,
  userId: string
): Promise<WakeInput> => {
  const brief = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "message")
    )
    .first();
  const attached = brief
    ? await ctx.db
        .query("threadAttachments")
        .withIndex("by_activityId", (q) => q.eq("activityId", brief._id))
        .take(MAX_MESSAGE_ATTACHMENTS)
    : [];
  const key = threadKey(thread.number);
  return {
    kind: "thread-created",
    text: `${authorName} moved ${key} "${thread.title}" out of Backlog to ${label}: pick it up (the brief and anything discussed while it was parked are in the thread).${attachmentNote(attached)}`,
    payload: {
      userId,
      ...(brief && attached.length > 0 ? { activityId: brief._id } : {}),
    },
  };
};

/**
 * What the status wake says about the workers parking paused: who to
 * resume (their workspace and conversation are saved; a follow-up resumes
 * them, a mid-turn one needs to be told to go on).
 */
const parkedWorkersNote = (parked: readonly string[]) =>
  parked.length > 0
    ? ` Paused while it was parked (workspace and conversation saved): ${parked.join(", ")}. Resume the ones still needed with message_worker (say what to continue; a mid-turn one's turn was cut short) or by delegating to their role again; stop_worker the rest.`
    : "";

/**
 * The wake for a status move, or null for none. Backlog is a parking lot
 * and closing a thread stops its work, so moving it to backlog or a closed
 * status wakes nobody (the status event in the timeline tells the
 * orchestrator on its next turn). A thread that never started (created in
 * backlog, never woken) wakes as a new thread once it moves to an open
 * status, so it reads the brief and plans. Otherwise it wakes with the
 * status move; out of Backlog it also lists the workers parking paused.
 */
const statusWake = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  move: { fromBacklog: boolean; status: ThreadStatus },
  authorName: string,
  userId: string
): Promise<WakeInput | null> => {
  const { status } = move;
  // Parked (its work was paused), or closed (its work was stopped,
  // haltThreadWork): nothing for the orchestrator to do; it reads the
  // status event on its next turn.
  if (status === "backlog" || CLOSED_THREAD_STATUSES.has(status)) {
    return null;
  }
  const label = THREAD_STATUS_LABELS[status];
  if (await neverStarted(ctx, thread)) {
    return await firstWake(ctx, thread, label, authorName, userId);
  }
  if (move.fromBacklog) {
    return {
      kind: "status",
      text: `${authorName} moved the thread out of Backlog to ${label}: its work resumes.${parkedWorkersNote(await parkedWorkers(ctx, thread._id))}`,
      payload: { status },
    };
  }
  return {
    kind: "status",
    text: `${authorName} moved the thread to ${label}.`,
    payload: { status },
  };
};

/**
 * Moves a thread to another status (event + orchestrator wake; false when
 * unchanged). Closing it (done / failed / cancelled) cancels open plan
 * items and stops its work like the orchestrator's own set_status: worker
 * sessions stopped, queued wakes dropped, agents settled (haltThreadWork
 * `stop`), no wake. Parking it in Backlog pauses its work the same way
 * (haltThreadWork `pause`: worker sessions suspended, resumable) and wakes
 * nobody; events that arrive while parked queue. Leaving Backlog wakes the
 * lead (statusWake, naming the paused workers) and starts every queue that
 * collected events meanwhile. Shared by `setStatus` and the Handoff tools.
 */
export const moveThreadStatus = async (
  ctx: MutationCtx,
  actor: ThreadActor,
  thread: Doc<"threads">,
  status: ThreadStatus,
  by?: ThreadAuthor
): Promise<boolean> => {
  const author = await authorOf(ctx, actor, by);
  const fromBacklog = isParkedThread(thread);
  const changed = await setThreadStatus(ctx, thread, status, author.key);
  if (changed && fromBacklog && author.key === userKey(actor.userId)) {
    // A person moving it out of Backlog drives it (runAs.ts requester).
    await setActingUser(ctx, thread, actor.userId);
  }
  // A person (or another thread's orchestrator) closing it: nobody checked
  // the open plan items, so they're cancelled, never marked done.
  await settleTodosOnClose(ctx, thread._id, status);
  if (changed && CLOSED_THREAD_STATUSES.has(status)) {
    await haltThreadWork(ctx, thread._id, author.key, "stop", true);
  }
  if (changed && status === "backlog") {
    await haltThreadWork(ctx, thread._id, author.key, "pause", true);
  }
  // A backlog ticket planned for a specialist: it gets the task now, and
  // the lead isn't woken.
  const handedOff =
    changed && fromBacklog && (await handOffPlanned(ctx, thread, author));
  const wake =
    changed && !handedOff
      ? await statusWake(
          ctx,
          thread,
          { fromBacklog, status },
          author.name,
          actor.userId
        )
      : null;
  if (wake) {
    await wakeOrchestrator(ctx, thread._id, wake);
  }
  if (changed && fromBacklog) {
    // Out of Backlog: specialists (and the lead, on a move with no wake)
    // read what queued while it was parked.
    await startParkedTurns(ctx, thread._id);
  }
  return changed;
};

/**
 * Leaving Backlog: hands the thread to its planned specialist (create_task's
 * `orchestrator`) with its title and first message, and clears the plan.
 * False when none was planned or it no longer takes hand-offs.
 */
const handOffPlanned = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  author: { key: string; name: string }
): Promise<boolean> => {
  const planned = thread.plannedOrchestratorId;
  if (!planned) {
    return false;
  }
  await ctx.db.patch("threads", thread._id, {
    plannedOrchestratorId: undefined,
  });
  const specialist = await ctx.db.get("orchestrators", planned);
  if (!takesHandoffs(specialist, thread.organizationId)) {
    return false;
  }
  const first = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "message")
    )
    .first();
  const body = first?.type === "message" ? first.body.trim() : "";
  await handOffToSpecialist(ctx, thread, specialist, {
    fromKey: author.key,
    fromName: author.name,
    reason: "planned when the ticket was created",
    task: body ? `${thread.title}\n\n${body}` : thread.title,
  });
  return true;
};

/** Who turned approvals off, and how (wake text: "<name> <how>: ..."). */
interface BypassSwitch {
  how: string;
  organizationId: string;
  userId: string;
}

/**
 * Whether Never ask mode withdraws this pending ask: any ask for a
 * gated action, except workspace changes and merges, which always ask a person. A
 * plain yes/no question (no purpose) stays open: withdrawing it would read
 * as a yes.
 */
const withdrawnByBypass = (row: ApprovalRow): boolean =>
  row.purpose !== undefined &&
  row.purpose.kind !== "workspace_change" &&
  // The merge gate asks a person for risky or red-base merges in every mode.
  row.purpose.kind !== "merge";

/**
 * The asker's status once its asks were withdrawn and no turn will follow
 * (closed): the lead settles from the thread's state, a
 * specialist rests done; neither keeps "Waiting for approval".
 */
const settleAsker = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  asker: Doc<"threadAgents">
) => {
  if (isSpecialistAgent(asker, thread)) {
    await setAgentStatus(ctx, asker, "done");
    return;
  }
  await settleLead(ctx, await reloadThread(ctx, thread._id));
};

/**
 * Turning approvals off (Never ask mode sits on top of every approval
 * rule) withdraws the thread's pending asks for gated actions (`superseded`,
 * reason `bypass`; their inbox rows resolved). Workspace changes and plain
 * questions stay pending. The needs-you flag clears when nothing else holds
 * it (a remaining ask). Each orchestrator whose ask was
 * withdrawn is woken to carry on; on a closed thread nobody
 * is woken and the askers are settled instead (a parked one queues the
 * wake: wakeOrchestrator). Returns how many asks were withdrawn.
 */
const withdrawApprovalsForBypass = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  by: BypassSwitch
): Promise<number> => {
  const pending = (
    await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", thread._id).eq("type", "approval")
      )
      .order("desc")
      .take(MAX_APPROVALS)
  ).filter(
    (row): row is ApprovalRow =>
      row.type === "approval" && row.state === "pending"
  );
  const withdrawn = pending.filter(withdrawnByBypass);
  if (withdrawn.length === 0) {
    return 0;
  }
  const now = Date.now();
  for (const row of withdrawn) {
    // biome-ignore lint/performance/noAwaitInLoops: few pending asks per thread.
    await ctx.db.patch("threadActivities", row._id, {
      state: "superseded",
      supersededReason: "bypass",
      resolvedAt: now,
    });
    await resolveInboxApproval(ctx, row._id, by.userId);
  }
  const stillPending = pending.filter((row) => !withdrawnByBypass(row));
  if (stillPending.length === 0) {
    await settleAttention(ctx, thread._id);
  }
  const noTurn = CLOSED_THREAD_STATUSES.has(thread.status);
  const members = noTurn ? [] : await workspaceMembers(ctx, by.organizationId);
  const who = nameOf(members, by.userId);
  const askers = [...new Set(withdrawn.map((row) => row.authorId))];
  for (const key of askers) {
    // biome-ignore lint/performance/noAwaitInLoops: one asker at a time.
    const asker = await ctx.db
      .query("threadAgents")
      .withIndex("by_threadId_and_key", (q) =>
        q.eq("threadId", thread._id).eq("key", key)
      )
      .unique();
    const waiting = stillPending.some((row) => row.authorId === key);
    if (noTurn) {
      if (asker?.status === "needs-you" && !waiting) {
        await settleAsker(ctx, thread, asker);
      }
      continue;
    }
    if (asker?.status === "needs-you" && !waiting) {
      await setAgentStatus(ctx, asker, "working", "Approvals off, continuing");
    }
    const asked = withdrawn
      .filter((row) => row.authorId === key)
      .map((row) => `"${row.question}"`)
      .join(", ");
    await wakeOrchestrator(ctx, thread._id, {
      agentKey: asker?.kind === "orchestrator" ? asker.key : undefined,
      kind: "approval",
      text: `${who} ${by.how}: approvals are off, so your pending ask (${asked}) was withdrawn. Carry on and do it directly without asking.`,
      payload: { permissionMode: "bypassPermissions" },
    });
  }
  return withdrawn.length;
};

const LEAD_DEFAULT_BATCH = 50;
const OPEN_THREAD_STATUSES: readonly ThreadStatus[] = THREAD_STATUSES.filter(
  (status) => !CLOSED_THREAD_STATUSES.has(status)
);

/**
 * The lead's default became Never ask mode: withdraws pending asks on
 * the workspace's open threads that follow that default (no override of
 * their own), one page of one status per run, rescheduling itself for the
 * next page (orchestrators.updateOrchestrator schedules the first run).
 * Each thread's effective mode is re-read, so a later change back wins.
 */
export const withdrawApprovalsForLeadDefault = internalMutation({
  args: {
    organizationId: v.string(),
    orchestratorId: v.id("orchestrators"),
    userId: v.string(),
    statusIndex: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const statusIndex = args.statusIndex ?? 0;
    const status = OPEN_THREAD_STATUSES[statusIndex];
    if (status === undefined) {
      return null;
    }
    const page = await ctx.db
      .query("threads")
      .withIndex("by_organizationId_and_status_and_updatedAt", (q) =>
        q.eq("organizationId", args.organizationId).eq("status", status)
      )
      .paginate({ numItems: LEAD_DEFAULT_BATCH, cursor: args.cursor ?? null });
    for (const thread of page.page) {
      if (
        thread.leadOrchestratorId !== args.orchestratorId ||
        thread.permissionMode !== undefined
      ) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: one thread at a time.
      const permission = await threadPermissionOf(ctx, thread);
      if (!approvalsOff(permission)) {
        continue;
      }
      await withdrawApprovalsForBypass(ctx, thread, {
        how: "made Don't ask the lead's default",
        organizationId: args.organizationId,
        userId: args.userId,
      });
    }
    const next = page.isDone
      ? { statusIndex: statusIndex + 1, cursor: null }
      : { statusIndex, cursor: page.continueCursor };
    if (next.statusIndex < OPEN_THREAD_STATUSES.length) {
      await ctx.scheduler.runAfter(
        0,
        internal.threads.withdrawApprovalsForLeadDefault,
        { ...args, ...next }
      );
    }
    return null;
  },
});

const AUTO_APPROVE_BATCH = 100;

/**
 * Takes "Always allow" rules given up to `before` off the workspace's
 * threads, closed ones included (they can be reopened), a page per run:
 * those a removed member gave (`grantedBy`), or all of them on the threads
 * following a lead whose default mode got stricter (`leadDefault`).
 */
export const clearAutoApprove = internalMutation({
  args: {
    organizationId: v.string(),
    before: v.number(),
    cursor: v.optional(v.string()),
    target: v.union(
      v.object({ kind: v.literal("grantedBy"), userId: v.string() }),
      v.object({
        kind: v.literal("leadDefault"),
        orchestratorId: v.id("orchestrators"),
        changedBy: v.string(),
      })
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { before, cursor, organizationId, target } = args;
    const page = await ctx.db
      .query("threads")
      .withIndex("by_organizationId_and_number", (q) =>
        q.eq("organizationId", organizationId)
      )
      .paginate({ numItems: AUTO_APPROVE_BATCH, cursor: cursor ?? null });
    for (const thread of page.page) {
      const rules = (thread.autoApprove ?? []).filter(
        (rule) => rule.at <= before
      );
      if (target.kind === "grantedBy") {
        // biome-ignore lint/performance/noAwaitInLoops: one thread at a time.
        await dropAutoApprove(
          ctx,
          thread,
          rules.filter((rule) => rule.byUserId === target.userId),
          {
            event: (label) =>
              `${label} asks again: whoever always allowed it left the workspace`,
            why: "the member who allowed it left",
          }
        );
      } else if (
        thread.leadOrchestratorId === target.orchestratorId &&
        thread.permissionMode === undefined
      ) {
        await dropAutoApprove(ctx, thread, rules, {
          event: (label) =>
            `made the default permission mode stricter, so ${label} asks again`,
          userId: target.changedBy,
          why: "default permission mode changed",
        });
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.threads.clearAutoApprove, {
        ...args,
        cursor: page.continueCursor,
      });
    }
    return null;
  },
});

/**
 * Sets the thread's permission mode (the composer's picker): a mode always
 * persists as the thread's override, even one equal to the lead's default;
 * `null` drops the override so the thread follows the lead's default again.
 * The next orchestrator turn, every tool gate and every later worker turn
 * read it; a change of the effective mode posts a small status event. No
 * wake, except that switching to Never ask mode withdraws pending asks
 * and wakes whoever asked (withdrawApprovalsForBypass). Actions people always
 * allowed under the old mode ask again.
 */
export const setPermissionMode = mutation({
  args: {
    threadId: v.id("threads"),
    mode: v.union(permissionModeValidator, v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, mode }) => {
    const actor = await requireThreadWriter(ctx);
    const thread = await requireThread(ctx, threadId, actor.organizationId);
    if ((thread.permissionMode ?? null) === mode) {
      return null;
    }
    const lead = await ctx.db.get("orchestrators", thread.leadOrchestratorId);
    const before = effectivePermissionMode(thread, lead);
    const after = mode ?? orchestratorDefaultMode(lead);
    await requirePermissionModeSetter(ctx, after);
    await ctx.db.patch("threads", thread._id, {
      permissionMode: mode ?? undefined,
    });
    await dropAutoApprove(ctx, thread, thread.autoApprove ?? [], {
      event: (label) => `changed the permission mode, so ${label} asks again`,
      userId: actor.userId,
      why: "permission mode changed",
    });
    if (before !== after) {
      await postEvent(ctx, thread, {
        actorId: userKey(actor.userId),
        kind: "status",
        text:
          mode === null
            ? `switched back to the default, ${PERMISSION_MODE_LABELS[after]}`
            : `switched to ${PERMISSION_MODE_LABELS[after]}`,
      });
    }
    if (after === "bypassPermissions" && before !== after) {
      await withdrawApprovalsForBypass(ctx, thread, {
        how: "switched the task to Don't ask",
        organizationId: actor.organizationId,
        userId: actor.userId,
      });
    }
    return null;
  },
});

/** Moves the thread to another status (event + orchestrator wake). */
export const setStatus = mutation({
  args: { threadId: v.id("threads"), status: threadStatusValidator },
  returns: v.null(),
  handler: async (ctx, { threadId, status }) => {
    const actor = await requireThreadWriter(ctx);
    const thread = await requireThread(ctx, threadId, actor.organizationId);
    await moveThreadStatus(ctx, actor, thread, status);
    return null;
  },
});

// ---- Scheduled start (docs/plans/routines.md) -----------------------------------------

/**
 * Schedules a backlog thread to move to todo at `at` (now + 1 minute ..
 * now + 365 days); reschedules when one is set. "Start now" is
 * setStatus(todo), which clears the schedule.
 */
export const scheduleStart = mutation({
  args: { threadId: v.id("threads"), at: v.number() },
  returns: v.null(),
  handler: async (ctx, { threadId, at }) => {
    const actor = await requireThreadWriter(ctx);
    const thread = await requireThread(ctx, threadId, actor.organizationId);
    await scheduleThreadStart(ctx, thread, at, actor.userId);
    return null;
  },
});

/** Cancels a thread's scheduled start (a no-op when none is set). */
export const clearScheduledStart = mutation({
  args: { threadId: v.id("threads") },
  returns: v.null(),
  handler: async (ctx, { threadId }) => {
    const actor = await requireThreadWriter(ctx);
    const thread = await requireThread(ctx, threadId, actor.organizationId);
    await clearThreadSchedule(ctx, thread, userKey(actor.userId));
    return null;
  },
});

/**
 * The scheduled start job: a no-op unless the thread is still in backlog
 * waiting for `at`. Moves it to todo as the member who scheduled it, or,
 * when they left or lost `thread:create`, clears the schedule and says so.
 */
export const fireScheduledStart = internalMutation({
  args: { threadId: v.id("threads"), at: v.number() },
  returns: v.null(),
  handler: async (ctx, { threadId, at }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (thread?.scheduledStartAt !== at) {
      return null;
    }
    if (thread.status !== "backlog" || !thread.scheduledStartBy) {
      // Left over on a thread that already left backlog: just clear it.
      await clearFiredSchedule(ctx, thread);
      return null;
    }
    const userId = thread.scheduledStartBy;
    await clearFiredSchedule(ctx, thread);
    const permissions = await memberPermissions(
      ctx,
      thread.organizationId,
      userId
    );
    if (!(permissions && hasCapability(permissions, "thread:create"))) {
      await postEvent(ctx, thread, {
        kind: "status",
        // No actor: rendered "Handoff skipped ...".
        text: "skipped the scheduled start: the member who scheduled it can no longer start threads",
      });
      return null;
    }
    try {
      // Its own subtransaction: if the move throws, its writes roll back
      // but the cleared schedule stays (no overdue start retried forever).
      const started: null = await ctx.runMutation(
        internal.threads.startOnSchedule,
        { threadId, userId }
      );
      return started;
    } catch (error) {
      await postEvent(ctx, await reloadThread(ctx, thread._id), {
        kind: "status",
        // No actor: rendered "Handoff couldn't start ...".
        text: `couldn't start the thread on schedule: ${errorMessage(error)}`,
      });
      return null;
    }
  },
});

/** The move of a scheduled start (fireScheduledStart's subtransaction). */
export const startOnSchedule = internalMutation({
  args: { threadId: v.id("threads"), userId: v.string() },
  returns: v.null(),
  handler: async (ctx, { threadId, userId }) => {
    const thread = await reloadThread(ctx, threadId);
    await postEvent(ctx, thread, {
      actorId: userKey(userId),
      kind: "status",
      text: "started the thread on schedule",
    });
    await moveThreadStatus(
      ctx,
      { organizationId: thread.organizationId, userId },
      await reloadThread(ctx, threadId),
      "todo"
    );
    return null;
  },
});

/**
 * Sets the thread's priority (people only; the orchestrator has no tool for
 * it). `none` clears it. Posts a small event; doesn't wake the orchestrator.
 */
export const setPriority = mutation({
  args: { threadId: v.id("threads"), priority: threadPriorityValidator },
  returns: v.null(),
  handler: async (ctx, { threadId, priority }) => {
    const actor = await requireThreadWriter(ctx);
    const thread = await requireThread(ctx, threadId, actor.organizationId);
    const next = storedPriority(priority);
    if (thread.priority === next) {
      return null;
    }
    await ctx.db.patch("threads", thread._id, { priority: next });
    await postEvent(ctx, thread, {
      actorId: userKey(actor.userId),
      kind: "status",
      text:
        next === undefined
          ? "cleared the priority"
          : `set the priority to ${THREAD_PRIORITY_LABELS[priority]}`,
    });
    return null;
  },
});

/** Attaches a pasted GitHub PR/issue, Linear ticket or Sentry issue link. */
export const addLink = mutation({
  args: { threadId: v.id("threads"), url: v.string() },
  returns: v.id("threadLinks"),
  handler: async (ctx, { threadId, url }) => {
    const actor = await requireThreadWriter(ctx);
    const thread = await requireThread(ctx, threadId, actor.organizationId);
    const parsed = parseLinkUrl(url);
    if (!parsed) {
      throw threadError(
        "invalid",
        "Paste a GitHub pull request or issue, Linear ticket or Sentry issue link."
      );
    }
    return await attachLink(ctx, thread, parsed, {
      how: "linked it",
      linkedByKey: userKey(actor.userId),
    });
  },
});

const ownedLink = async (
  ctx: MutationCtx,
  linkId: Id<"threadLinks">,
  organizationId: string
) => {
  const link = await ctx.db.get("threadLinks", linkId);
  if (link?.organizationId !== organizationId) {
    throw threadError("not_found", "Link not found.");
  }
  return link;
};

/** Unlinks (soft: `removedAt`, restorable). The source signal stays. */
export const removeLink = mutation({
  args: { linkId: v.id("threadLinks") },
  returns: v.null(),
  handler: async (ctx, { linkId }) => {
    const actor = await requireThreadWriter(ctx);
    const link = await ownedLink(ctx, linkId, actor.organizationId);
    if (link.source) {
      throw threadError(
        "invalid",
        "The signal that opened the thread can't be unlinked."
      );
    }
    if (link.removedAt === undefined) {
      await ctx.db.patch("threadLinks", link._id, { removedAt: Date.now() });
    }
    return null;
  },
});

export const restoreLink = mutation({
  args: { linkId: v.id("threadLinks") },
  returns: v.null(),
  handler: async (ctx, { linkId }) => {
    const actor = await requireThreadWriter(ctx);
    const link = await ownedLink(ctx, linkId, actor.organizationId);
    if (link.removedAt !== undefined) {
      await ctx.db.patch("threadLinks", link._id, { removedAt: undefined });
    }
    return null;
  },
});
