import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { brainOf } from "./agentFiles";
import { teamHandoffContextOf } from "./agentHandoffContext";
import { AGENT_HANDOFF_LIST_MAX } from "./agentHandoffModel";
import { workspaceAskFirst } from "./askFirstLists";
import type { EscalationRoute } from "./budgetModel";
import { escalationPrompt, onCallFor } from "./budgetModel";
import { chainAbove, chainPath } from "./handOffChain";
import { runErrorSummary } from "./harnessModels";
import { hasOpenRequest } from "./inboxNotify";
import { handoffGrantFor } from "./mcpGrants";
import { profileBodyOf } from "./memberProfileModel";
import type { MemoryContext } from "./memoryModel";
import { handoffCatalog } from "./orchestratorHandoff";
import type { WaitOn } from "./orchestratorLive";
import { WAIT_MINUTES_MAX, WAIT_ON } from "./orchestratorLive";
import { loadMemoryContext } from "./orchestratorMemory";
import type {
  ChatContext,
  ChatPeer,
  ContextAgent,
  ContextAssignee,
  ContextChatTask,
  ContextPerson,
  ContextRepository,
  ContextRole,
  ContextRun,
  ContextTeamQuestion,
  SpecialistContext,
  TurnContext,
} from "./orchestratorPrompt";
import {
  clipMarked,
  formatActivity,
  TIMELINE_TAIL,
} from "./orchestratorPrompt";
import { isPausedTurn } from "./orchestratorSetup";
import { recordWait } from "./orchestratorWake";
import {
  childIds,
  descendantIds,
  handOffTargetIds,
  nestedTeamIds,
  teamIndex,
} from "./orgChartModel";
import { languageName, languageOf } from "./personLanguage";
import { ORIGINAL_ASK_MAX, personBrief } from "./sessionBrief";
import { orchestratorSkillIndex } from "./skillTables";
import { loadTaskCard } from "./taskCards";
import { openTeamAsks } from "./teamAsks";
import { activeOrchestrators } from "./teamModel";
import type { TeamMember } from "./teamWorkload";
import {
  availabilityOf,
  ownsOf,
  profileRows,
  repositoryNames,
  teamMembers,
  workloadOf,
} from "./teamWorkload";
import { ensureCiPoll, sessionChecksSummary } from "./threadCi";
import {
  agentSessions,
  findAgent,
  leadKey,
  postEvent,
  threadAgents,
  threadPermissionOf,
  workspaceRepositories,
} from "./threadCore";
import type { ReasoningEffort, ThreadActivity } from "./threadModel";
import {
  agentDisplayName,
  CLOSED_THREAD_STATUSES,
  clipLine,
  isChatThread,
  isLeadAgent,
  isSpecialistOf,
  threadKey,
  userIdOfKey,
} from "./threadModel";
import type { GateDecision } from "./threadPermissions";
import {
  approvalsOff,
  askFirstCheck,
  askFirstRefusal,
  needsYes,
  permissionGate,
  planModeRefusal,
} from "./threadPermissions";
import { todoId } from "./threadTodoModel";
import { listTodoRows } from "./threadTodos";

// Reads (and two small writes) for the orchestrator runtime
// (orchestratorAgent.ts): the per-turn context, tool gates (the thread's
// permission mode, threadPermissions.ts, and approvals), repository lookup, and the "not configured" note. Kept apart from threadOps.ts, which holds the tool effects.

const MAX_ROLES = 50;
const MAX_SPECIALISTS = 20;
const MAX_APPROVALS = 20;
/** Members on the Team roster (docs/plans/team-launch.md 2.6). */
export const TEAM_ROSTER_MAX = 30;
const LEADING_AT = /^@/u;

const loadTimelineTail = async (ctx: QueryCtx, threadId: Id<"threads">) => {
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_at", (q) => q.eq("threadId", threadId))
    .order("desc")
    .take(TIMELINE_TAIL);
  return rows.reverse().map((row) => {
    const {
      _id: _ignoredId,
      _creationTime: _ignoredTime,
      threadId: _ignoredThread,
      organizationId: _ignoredOrg,
      ...activity
    } = row;
    return activity as ThreadActivity & { at: number };
  });
};

/** The workspace's active (not archived) roles. */
const activeRoles = async (
  ctx: QueryCtx,
  organizationId: string
): Promise<Doc<"agentRoles">[]> =>
  await ctx.db
    .query("agentRoles")
    .withIndex("by_organizationId_and_archivedAt", (q) =>
      q.eq("organizationId", organizationId).eq("archivedAt", undefined)
    )
    .take(MAX_ROLES);

/**
 * Roles the orchestrator `orchestratorId` delegates to. A specialist only
 * ever gets its own. The lead gets every active role except those of the
 * specialists it can hand off to (they show on the specialist's roster
 * line): its own first, then roles of orchestrators it can't hand off to
 * (archived, not taking hand-offs). With none left, every role.
 */
export const rolesFor = (
  rows: readonly Doc<"agentRoles">[],
  orchestratorId: Id<"orchestrators">,
  isLead: boolean,
  specialistIds: ReadonlySet<Id<"orchestrators">>
): Doc<"agentRoles">[] => {
  const own = rows.filter((role) => role.orchestratorId === orchestratorId);
  if (!isLead) {
    return own;
  }
  const orphaned = rows.filter(
    (role) =>
      role.orchestratorId !== orchestratorId &&
      !specialistIds.has(role.orchestratorId)
  );
  const team = [...own, ...orphaned];
  return team.length > 0 ? team : [...rows];
};

type ApprovalRow = Extract<Doc<"threadActivities">, { type: "approval" }>;

/** The thread's latest approvals, newest first. */
const recentApprovals = async (
  ctx: QueryCtx,
  threadId: Id<"threads">
): Promise<ApprovalRow[]> =>
  (
    await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", threadId).eq("type", "approval")
      )
      .order("desc")
      .take(MAX_APPROVALS)
  ).filter((row): row is ApprovalRow => row.type === "approval");

export interface ApprovalMatch {
  /** The approved, unused approval that unlocks the tool (consume it after). */
  approvalId: Id<"threadActivities"> | null;
  /** A matching request is still waiting for an answer. */
  pending: boolean;
}

/**
 * Finds the approval a gated tool may use: approved, not used by an earlier
 * action, and `fits` (its purpose names this action; free-form approvals
 * only where the caller allows them).
 */
export const matchApproval = (
  approvals: readonly ApprovalRow[],
  fits: (row: ApprovalRow) => boolean
): ApprovalMatch => {
  const approved = approvals.find(
    (row) =>
      row.state === "approved" && row.consumedAt === undefined && fits(row)
  );
  return {
    approvalId: approved?._id ?? null,
    pending: approvals.some((row) => row.state === "pending" && fits(row)),
  };
};

const resolvedAfter = (row: ApprovalRow, since: number) =>
  (row.resolvedAt ?? row.at) > since;

const sameHandle = (a: string, b: string) =>
  a.trim().replace(LEADING_AT, "") === b.trim().replace(LEADING_AT, "");

const toContextRole = (role: Doc<"agentRoles">): ContextRole => ({
  slug: role.slug,
  name: role.name,
  purpose: role.purpose,
  instructions: role.instructions,
  harnessId: role.harnessId,
  modelId: role.modelId,
  permission: role.permission,
  askFirst: role.askFirst ?? [],
});

/**
 * A Home chat's roster entry made after the chat started (most likely by one
 * of its tasks): marked so the lead doesn't present it as pre-existing.
 */
const newInChatOf = (
  thread: Doc<"threads">,
  row: { _creationTime: number }
): { newInChat?: true } =>
  thread.kind === "chat" && row._creationTime > thread._creationTime
    ? { newInChat: true }
    : {};

/** Tasks listed in a chat's turn state. */
const CHAT_TASKS_MAX = 10;

/**
 * A chat's tasks (create_task), newest first, for its lead; nothing for a
 * task thread or a specialist's turn.
 */
const chatTasksOf = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  lead: boolean
): Promise<{ chatTasks?: ContextChatTask[] }> => {
  if (!lead || thread.kind !== "chat") {
    return {};
  }
  const tasks = await ctx.db
    .query("threads")
    .withIndex("by_parentChatId", (q) => q.eq("parentChatId", thread._id))
    .order("desc")
    .take(CHAT_TASKS_MAX);
  return {
    chatTasks: await Promise.all(
      tasks.map(async (task) => {
        const card = await loadTaskCard(ctx, task);
        return {
          ref: threadKey(task.number),
          title: task.title,
          status: task.status,
          stand: `${card.statusLabel}: ${card.next}`,
        };
      })
    ),
  };
};

const RUN_ERROR_MAX = 120;

/** A worker's runs on this thread, oldest first (harness, model, outcome). */
const workerRuns = async (
  ctx: QueryCtx,
  agent: Doc<"threadAgents">
): Promise<ContextRun[]> => {
  if (agent.kind !== "worker") {
    return [];
  }
  const sessions = await agentSessions(ctx, agent.threadId, agent.key);
  return sessions.map((session) => ({
    harnessId: session.harnessId,
    modelId: session.modelId,
    state: session.state,
    endReason: session.endReason,
    error: session.error
      ? clipLine(
          runErrorSummary({ ...session, error: session.error }),
          RUN_ERROR_MAX
        )
      : undefined,
  }));
};

const toContextAgent = async (
  ctx: QueryCtx,
  agent: Doc<"threadAgents">,
  roleSlugs: Map<Id<"agentRoles">, string>,
  thread: Doc<"threads">
): Promise<ContextAgent> => {
  const session = agent.sessionId
    ? await ctx.db.get("sessions", agent.sessionId)
    : null;
  const checks =
    session?.branch === undefined
      ? undefined
      : await sessionChecksSummary(ctx, session._id);
  return {
    key: agent.key,
    kind: agent.kind,
    specialist: isSpecialistOf(agent, thread),
    delegatedBy: agent.delegatedByKey,
    name: agentDisplayName(agent.name, agent.key),
    status: agent.status,
    activity: agent.activity,
    roleSlug: agent.roleId ? roleSlugs.get(agent.roleId) : undefined,
    runs: await workerRuns(ctx, agent),
    session: session
      ? {
          state: session.state,
          driver: session.driver.kind,
          branch: session.branch,
          prNumber: session.prNumber,
          prUrl: session.prUrl,
          checks,
          ci: session.ci?.state,
          endReason: session.endReason,
        }
      : undefined,
  };
};

/**
 * The grant, the workspace tools catalog and the thread's decisions. The
 * orchestrator's enabled escalation conditions that only it can judge
 * (budgetModel.escalationPrompt) ride along with the catalog: both are
 * static per orchestrator (and the thread's Never ask mode, which turns
 * an escalation into an @mention), so they stay in the cached system prompt.
 */
const handoffContext = (
  thread: Doc<"threads">,
  self: Doc<"orchestrators">,
  escalation: EscalationRoute
): Pick<TurnContext, "decisions" | "handoff" | "handoffCatalog"> => {
  const grant = handoffGrantFor(self);
  const profileNotes = [
    handoffCatalog(grant),
    escalationPrompt(self.escalations, escalation),
  ].filter((part): part is string => Boolean(part));
  return {
    handoff: grant,
    handoffCatalog:
      profileNotes.length > 0 ? profileNotes.join("\n\n") : undefined,
    decisions: (thread.decisions ?? []).map(({ key, text, byKey }) => ({
      key,
      text,
      byKey,
    })),
  };
};

/** Who an escalation @mentions: the orchestrator's on-call (onCallFor), if a member. */
const escalationRoute = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  self: Doc<"orchestrators">,
  members: readonly { handle: string; userId: string }[]
): Promise<EscalationRoute> => {
  const lead = self.isLead
    ? self
    : await ctx.db.get("orchestrators", thread.leadOrchestratorId);
  const userId = onCallFor(self, lead);
  const handle = members.find((member) => member.userId === userId)?.handle;
  return handle ? { targetHandle: handle } : {};
};

/**
 * Who is on the Team roster: non-guests by handle, at most TEAM_ROSTER_MAX;
 * in a bigger workspace members with a profile come first.
 */
export const rosterOf = (
  members: readonly TeamMember[],
  hasProfile: (userId: string) => boolean
): TeamMember[] => {
  const byHandle = (a: TeamMember, b: TeamMember) =>
    a.handle.localeCompare(b.handle);
  const eligible = members.filter((member) => !member.isGuest).sort(byHandle);
  if (eligible.length <= TEAM_ROSTER_MAX) {
    return eligible;
  }
  const profiled = eligible.filter((member) => hasProfile(member.userId));
  const rest = eligible.filter((member) => !hasProfile(member.userId));
  return [...profiled, ...rest].slice(0, TEAM_ROSTER_MAX).sort(byHandle);
};

/**
 * The language the thread's person (who started it, or the chat's owner)
 * reads Handoff in, by its English name ("Arabic"); none when unknown.
 */
const personLanguageOf = async (
  ctx: QueryCtx,
  thread: Doc<"threads">
): Promise<{ personLanguage?: string }> => {
  if (!thread.createdBy) {
    return {};
  }
  const tag = await languageOf(ctx, thread.createdBy);
  const name = tag ? languageName(tag) : undefined;
  return name ? { personLanguage: name } : {};
};

/**
 * Every member (handles for the timeline); those on the roster also carry
 * what they own, their skills, load, capacity and availability.
 */
const teamPeople = async (
  ctx: QueryCtx,
  organizationId: string,
  members: readonly TeamMember[],
  now: number
): Promise<ContextPerson[]> => {
  const rows = await profileRows(ctx, organizationId);
  const roster = new Set(
    rosterOf(members, (userId) => rows.has(userId)).map(
      (member) => member.userId
    )
  );
  return await Promise.all(
    members.map(async (member): Promise<ContextPerson> => {
      const person = {
        userId: member.userId,
        handle: member.handle,
        name: member.name,
      };
      if (!roster.has(member.userId)) {
        return person;
      }
      const profile = profileBodyOf(rows.get(member.userId) ?? null);
      const [names, work] = await Promise.all([
        repositoryNames(ctx, profile.ownership),
        workloadOf(ctx, organizationId, member.userId),
      ]);
      const state = availabilityOf(profile, now);
      const backup = members.find(
        (item) => item.userId === profile.backupUserId
      );
      return {
        ...person,
        owns: ownsOf(profile, names),
        skills: profile.skills,
        load: work.load,
        capacity:
          profile.availability === "limited"
            ? profile.capacity / 2
            : profile.capacity,
        availability: state.availability,
        away: state.away,
        ...(state.awayUntil === undefined
          ? {}
          : { awayUntil: state.awayUntil }),
        ...(profile.timezone === undefined
          ? {}
          : { timezone: profile.timezone }),
        ...(backup ? { backupHandle: backup.handle } : {}),
      };
    })
  );
};

/** The thread's assignee for the Team block (absent: unassigned or no longer a member). */
const assigneeOf = (
  thread: Doc<"threads">,
  members: readonly TeamMember[]
): ContextAssignee | undefined => {
  const assignee = members.find(
    (member) => member.userId === thread.assigneeUserId
  );
  if (!assignee) {
    return;
  }
  const byUserId = userIdOfKey(thread.assignedBy);
  const by = byUserId
    ? (members.find((member) => member.userId === byUserId)?.name ??
      "a former member")
    : `@${thread.assignedBy ?? "handoff"}`;
  return { handle: assignee.handle, by, byPerson: byUserId !== null };
};

export interface TurnSetup {
  agentThreadId?: string;
  context: TurnContext;
  /** A business manager's slug (add_department puts teams under it). */
  managerSlug?: string;
  /** The thread's pinned model for this orchestrator, else its configured one. */
  modelId: string;
  /** The orchestrator taking the turn (the lead or a specialist). */
  orchestratorId: Id<"orchestrators">;
  orchestratorPaused: boolean;
  /** The thread's workspace (Handoff tool actor). */
  organizationId: string;
  /** Effort the thread picked for this orchestrator (absent = model default). */
  reasoningEffort?: ReasoningEffort;
  /** Specialist turns: the key of the agent taking the turn. */
  specialistKey?: string;
  threadTitle: string;
}

const MAX_HANDOFFS = 20;

/** The latest hand-off to `key` (its brief). */
const latestHandoff = async (
  ctx: QueryCtx,
  threadId: Id<"threads">,
  key: string
) => {
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", "handoff")
    )
    .order("desc")
    .take(MAX_HANDOFFS);
  const row = rows.find(
    (activity) => activity.type === "handoff" && activity.toId === key
  );
  return row?.type === "handoff" ? row : null;
};

/** The role the routing rule that opened the thread assigned, if any. */
const suggestedRoleOf = async (ctx: QueryCtx, thread: Doc<"threads">) => {
  const { signalId } = thread.source;
  const signal = signalId ? await ctx.db.get("signals", signalId) : null;
  const roleId = signal?.decision.assignRoleId;
  const role = roleId ? await ctx.db.get("agentRoles", roleId) : null;
  if (!role || role.archivedAt !== undefined) {
    return;
  }
  return {
    slug: role.slug,
    name: role.name,
    rule: signal?.decision.ruleSnapshot?.condition,
  };
};

/**
 * The model and effort a turn runs on: what the thread picked for this
 * orchestrator agent at hand off (threads.create pins `modelId`), else the
 * orchestrator's configured model.
 */
const turnModel = (
  thread: Doc<"threads">,
  agents: readonly Doc<"threadAgents">[],
  selfAgent: Doc<"threadAgents"> | null,
  self: Doc<"orchestrators">
): { modelId: string; reasoningEffort?: ReasoningEffort } => {
  const ownRow =
    selfAgent ?? agents.find((agent) => isLeadAgent(agent, thread));
  return {
    modelId: ownRow?.modelPinned ? ownRow.modelId : self.modelId,
    reasoningEffort: ownRow?.reasoningEffort,
  };
};

/**
 * Teams the orchestrator hands off to (orgChartModel.ts) and the roles it
 * delegates to: the workspace lead reaches the top-level teams, everyone
 * else its own teams under it; their descendants' roles aren't its to
 * delegate to. A business manager has only its own roles (usually none).
 */
const teamOf = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  self: Doc<"orchestrators">,
  active: readonly Doc<"agentRoles">[]
) => {
  const teams = await teamIndex(ctx, thread.organizationId);
  const specialists = [...handOffTargetIds(teams, self._id)]
    .map((id) => teams.get(id))
    .filter(
      (row): row is Doc<"orchestrators"> =>
        row !== undefined && !row.isLead && row.acceptsHandoffs
    )
    .slice(0, MAX_SPECIALISTS);
  const reachedThrough = new Set<Id<"orchestrators">>([
    ...specialists.map((row) => row._id),
    ...specialists.flatMap((row) => [...descendantIds(teams, row._id)]),
    ...nestedTeamIds(teams),
  ]);
  reachedThrough.delete(self._id);
  const roles = self.manager
    ? active.filter((role) => role.orchestratorId === self._id)
    : rolesFor(
        active,
        self._id,
        self._id === thread.leadOrchestratorId,
        reachedThrough
      );
  return { teams, specialists, roles };
};

/** A specialist's place in the org chart, when it's below another team. */
const chainOf = (
  agents: readonly Doc<"threadAgents">[],
  thread: Doc<"threads">,
  agent: Doc<"threadAgents">,
  self: Doc<"orchestrators">
): string | undefined =>
  chainAbove(agents, thread, agent).length > 1 || self.parentOrchestratorId
    ? chainPath(agents, thread, agent)
    : undefined;

/** A business manager's profile fields (none for anyone else). */
const managerFieldsOf = (
  self: Doc<"orchestrators">
): { departmentIdeas?: string[]; manager?: boolean } =>
  self.manager
    ? { manager: true, departmentIdeas: self.departmentIdeas ?? [] }
    : {};

/** The names of the teams under `id` (a manager's departments). */
const departmentsOf = (
  teams: ReadonlyMap<Id<"orchestrators">, Doc<"orchestrators">>,
  id: Id<"orchestrators">
): { departments?: string[] } => {
  const names = childIds(teams, id)
    .map((child) => teams.get(child)?.name)
    .filter((name): name is string => name !== undefined);
  return names.length > 0 ? { departments: names } : {};
};

/** Teams waiting on the person through the lead (teamAsks.ts). */
const teamQuestionsOf = (
  agents: readonly Doc<"threadAgents">[],
  thread: Doc<"threads">,
  selfAgent: Doc<"threadAgents"> | null
): { teamQuestions?: ContextTeamQuestion[] } => {
  const open = selfAgent ? [] : openTeamAsks(agents);
  if (open.length === 0) {
    return {};
  }
  return {
    teamQuestions: open.map((agent) => ({
      key: agent.key,
      path: chainPath(agents, thread, agent),
      question: agent.pendingAsk?.question ?? "",
      ...(agent.pendingAsk?.choices
        ? { choices: agent.pendingAsk.choices }
        : {}),
      forwarded: agent.pendingAsk?.forwardedId !== undefined,
    })),
  };
};

/** A specialist's turn context: its lead and brief. */
const specialistContext = (input: {
  chain?: string;
  handoff: Awaited<ReturnType<typeof latestHandoff>>;
  lead: string;
}): SpecialistContext => ({
  leadKey: input.lead,
  ...(input.chain ? { chain: input.chain } : {}),
  handoff: input.handoff
    ? {
        fromKey: input.handoff.fromId,
        task: input.handoff.task,
        reason: input.handoff.reason,
      }
    : undefined,
});

/**
 * The thread's original ask, pinned in every turn: the person-written brief
 * (sessionBrief.personBrief), else the signal that opened the thread.
 */
const originalAskOf = async (
  ctx: QueryCtx,
  thread: Doc<"threads">
): Promise<string | undefined> => {
  const brief = await personBrief(ctx, thread);
  if (brief) {
    return clipMarked(brief.body.trim(), ORIGINAL_ASK_MAX);
  }
  const signal = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "signal")
    )
    .first();
  return signal
    ? clipMarked(formatActivity(signal, []), ORIGINAL_ASK_MAX)
    : undefined;
};

/**
 * The orchestrator's memory for the prompt (orchestratorMemory.ts), ranked
 * against the thread's title and ask; none when its Handoff grant is off.
 */
const memoryOf = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  self: Doc<"orchestrators">,
  originalAsk: string | undefined
): Promise<MemoryContext | undefined> =>
  handoffGrantFor(self).mode === "off"
    ? undefined
    : {
        ...(await loadMemoryContext(ctx, {
          organizationId: thread.organizationId,
          orchestratorId: self._id,
          queryText: `${thread.title}\n${originalAsk ?? ""}`,
        })),
        installedSkills: await orchestratorSkillIndex(ctx, self._id),
      };

/**
 * Everything one turn needs (null when the thread or the orchestrator is
 * gone). `agentKey` names a specialist orchestrator agent; absent = the lead.
 */

/** The thread as the turn's logs name it: "HND-12 Fix login", or "Chat <title>". */
/**
 * A Home chat's turn: who answers (Handoff, another orchestrator, or an
 * agent role with its own instructions) and the others the person can
 * switch the chat to (chatTargets.ts). Undefined for a task.
 */
const chatContextOf = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  self: Doc<"orchestrators">,
  roles: readonly Doc<"agentRoles">[]
): Promise<ChatContext | undefined> => {
  if (!isChatThread(thread)) {
    return;
  }
  const persona = thread.chatRoleId
    ? await ctx.db.get("agentRoles", thread.chatRoleId)
    : null;
  const orchestrators = await activeOrchestrators(ctx, thread.organizationId);
  const peers: ChatPeer[] = [
    ...orchestrators
      .filter((row) => persona !== null || row._id !== self._id)
      .map((row) => ({
        kind: "orchestrator" as const,
        slug: row.slug,
        name: row.name,
        about: row.charter,
      })),
    ...roles
      .filter((role) => role._id !== persona?._id)
      .map((role) => ({
        kind: "role" as const,
        slug: role.slug,
        name: role.name,
        about: role.purpose,
      })),
  ];
  if (persona) {
    return {
      as: "role",
      peers,
      persona: {
        name: persona.name,
        purpose: persona.purpose,
        instructions: persona.instructions,
      },
    };
  }
  return { as: self.isLead ? "lead" : "orchestrator", peers };
};

/** The name and charter a turn speaks with: an agent role's in a chat with it. */
const profileOf = (
  self: Doc<"orchestrators">,
  chat: ChatContext | undefined
): { charter: string; name: string } =>
  chat?.persona
    ? { name: chat.persona.name, charter: chat.persona.purpose }
    : { name: self.name, charter: self.charter };

const turnThreadName = (thread: Doc<"threads">): string =>
  `${isChatThread(thread) ? "Chat" : threadKey(thread.number)} ${thread.title}`;

export const load = internalQuery({
  args: {
    threadId: v.id("threads"),
    now: v.number(),
    agentKey: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { threadId, now, agentKey }
  ): Promise<TurnSetup | null> => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return null;
    }
    const agents = await threadAgents(ctx, threadId);
    const selfAgent = agentKey
      ? (agents.find(
          (agent) => agent.key === agentKey && isSpecialistOf(agent, thread)
        ) ?? null)
      : null;
    if (agentKey && !selfAgent) {
      return null;
    }
    const self = await ctx.db.get(
      "orchestrators",
      selfAgent?.orchestratorId ?? thread.leadOrchestratorId
    );
    if (!self) {
      return null;
    }
    const { modelId, reasoningEffort } = turnModel(
      thread,
      agents,
      selfAgent,
      self
    );
    const active = await activeRoles(ctx, thread.organizationId);
    const allRoles = await ctx.db
      .query("agentRoles")
      .withIndex("by_organizationId_and_archivedAt", (q) =>
        q.eq("organizationId", thread.organizationId)
      )
      .take(MAX_ROLES * 2);
    const roleSlugs = new Map(allRoles.map((role) => [role._id, role.slug]));
    const repositories = await workspaceRepositories(
      ctx,
      thread.organizationId
    );
    const { teams, specialists, roles } = await teamOf(
      ctx,
      thread,
      self,
      active
    );
    const members = await teamMembers(
      ctx,
      thread.organizationId,
      agents.map((agent) => agent.key)
    );
    const lead = await leadKey(ctx, thread);
    const handoff = selfAgent
      ? await latestHandoff(ctx, threadId, selfAgent.key)
      : null;
    const permission = await threadPermissionOf(ctx, thread);
    const escalation = await escalationRoute(ctx, thread, self, members);
    const originalAsk = await originalAskOf(ctx, thread);
    const memory = await memoryOf(ctx, thread, self, originalAsk);
    // A chat has no specialists: its turns are always the lead's.
    const chat = await chatContextOf(ctx, thread, self, active);
    const persona =
      chat?.as === "role" && thread.chatRoleId
        ? await ctx.db.get("agentRoles", thread.chatRoleId)
        : null;
    const brain = await brainOf(
      ctx,
      persona
        ? { kind: "role", doc: persona }
        : { kind: "orchestrator", doc: self }
    );
    const context: TurnContext = {
      brain,
      chat,
      now,
      thread: {
        key: threadKey(thread.number),
        ...(thread.kind === "chat" ? { kind: "chat" as const } : {}),
        title: thread.title,
        status: thread.status,
        attention: thread.attention,
        sourceLabel: thread.source.label,
        repoFullName: thread.repoFullName,
        permission,
        askFirst: await workspaceAskFirst(ctx, thread.organizationId),
        priority: thread.priority ?? "none",
        assignee: assigneeOf(thread, members),
      },
      lead: {
        key: selfAgent?.key ?? lead,
        ...profileOf(self, chat),
        scope: self.scope,
        ...managerFieldsOf(self),
      },
      specialist: selfAgent
        ? specialistContext({
            lead,
            handoff,
            chain: chainOf(agents, thread, selfAgent, self),
          })
        : undefined,
      ...teamQuestionsOf(agents, thread, selfAgent),
      suggestedRole: selfAgent ? undefined : await suggestedRoleOf(ctx, thread),
      roles: roles.map((role) => ({
        ...toContextRole(role),
        ...newInChatOf(thread, role),
      })),
      repositories: repositories.map(
        (repo): ContextRepository => ({
          fullName: repo.fullName,
          defaultBranch: repo.defaultBranch,
          ...(repo.kind === "local"
            ? {
                local: true,
                ...(repo.localPath ? { localPath: repo.localPath } : {}),
                ...(repo.localMode === "direct" ? { direct: true } : {}),
              }
            : {}),
          snapshotReady: repo.snapshot !== undefined,
          allowedRoles: (repo.allowedRoleIds ?? [])
            .map((id) => roleSlugs.get(id))
            .filter((slug): slug is string => slug !== undefined),
        })
      ),
      specialists: specialists.map((row) => ({
        slug: row.slug,
        name: row.name,
        charter: row.charter,
        scope: row.scope,
        paused: row.status === "paused",
        ...newInChatOf(thread, row),
        roles: active
          .filter((role) => role.orchestratorId === row._id)
          .map((role) => ({ slug: role.slug, permission: role.permission })),
        ...departmentsOf(teams, row._id),
      })),
      agents: await Promise.all(
        agents.map((agent) => toContextAgent(ctx, agent, roleSlugs, thread))
      ),
      people: await teamPeople(ctx, thread.organizationId, members, now),
      ...(await personLanguageOf(ctx, thread)),
      timeline: await loadTimelineTail(ctx, threadId),
      originalAsk,
      memory,
      ...(await chatTasksOf(ctx, thread, selfAgent === null)),
      todos: selfAgent
        ? undefined
        : (await listTodoRows(ctx, threadId)).map((row) => ({
            id: todoId(row.seq),
            title: row.title,
            status: row.status,
            assigneeKey: row.assigneeKey,
            plannedRole:
              row.assigneeKey === undefined && row.roleId !== undefined
                ? roleSlugs.get(row.roleId)
                : undefined,
          })),
      teamHandoffs: await teamHandoffContextOf(ctx, thread, self._id),
      ...handoffContext(thread, self, {
        ...escalation,
        bypass: approvalsOff(permission),
      }),
    };
    return {
      context,
      agentThreadId: selfAgent ? selfAgent.agentThreadId : thread.agentThreadId,
      orchestratorId: self._id,
      organizationId: thread.organizationId,
      modelId,
      reasoningEffort,
      orchestratorPaused: isPausedTurn(self, selfAgent),
      managerSlug: self.manager ? self.slug : undefined,
      specialistKey: selfAgent?.key,
      threadTitle: `${turnThreadName(thread)}${selfAgent ? ` (@${selfAgent.key})` : ""}`,
    };
  },
});

// ---- Tool gates ---------------------------------------------------------------------

/**
 * The orchestrator acting in a tool call: the specialist behind `agentKey`
 * (a non-lead orchestrator agent of the thread), else the lead.
 */
const actingOrchestrator = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  agentKey: string | undefined
): Promise<Doc<"orchestrators"> | null> => {
  if (agentKey) {
    const agent = await findAgent(ctx, thread._id, agentKey);
    if (agent && isSpecialistOf(agent, thread)) {
      return await ctx.db.get("orchestrators", agent.orchestratorId);
    }
  }
  return await ctx.db.get("orchestrators", thread.leadOrchestratorId);
};

export interface DelegateGate {
  /** An unused `delegate` approval (or a free-form one given after the last delegation). */
  approvalId: Id<"threadActivities"> | null;
  /** By `approvalId`. */
  approved: boolean;
  pendingApproval: boolean;
  /** What the thread's permission mode says about this delegation. */
  policy: GateDecision;
  /** Why it's refused (policy refuse). */
  refusal?: string;
  repositoryId: Id<"repositories"> | null;
}

/** Whether a role (by slug) only reads; unknown roles count as editing. */
const roleIsReadOnly = async (
  ctx: QueryCtx,
  organizationId: string,
  slug: string | undefined
): Promise<boolean> => {
  if (!slug) {
    return false;
  }
  const role = await ctx.db
    .query("agentRoles")
    .withIndex("by_organizationId_and_slug", (q) =>
      q.eq("organizationId", organizationId).eq("slug", slug.trim())
    )
    .first();
  return role?.permission === "read-only";
};

/** Permission-mode check for `delegate` + the repository named by the model. */
export const delegateGate = internalQuery({
  args: {
    threadId: v.id("threads"),
    repository: v.optional(v.string()),
    agentKey: v.optional(v.string()),
    role: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { threadId, repository, agentKey, role }
  ): Promise<DelegateGate | null> => {
    const thread = await ctx.db.get("threads", threadId);
    const lead = thread
      ? await actingOrchestrator(ctx, thread, agentKey)
      : null;
    if (!(thread && lead)) {
      return null;
    }
    const lastDelegation = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", threadId).eq("type", "delegation")
      )
      .order("desc")
      .first();
    const approvals = await recentApprovals(ctx, threadId);
    const since = lastDelegation?.at ?? 0;
    let repositoryId: Id<"repositories"> | null = null;
    if (repository) {
      const wanted = repository.trim().toLowerCase();
      const repos = await workspaceRepositories(ctx, thread.organizationId);
      repositoryId =
        repos.find((repo) => repo.fullName.toLowerCase() === wanted)?._id ??
        null;
    }
    const match = matchApproval(approvals, (row) =>
      row.purpose
        ? row.purpose.kind === "delegate"
        : row.state === "pending" || resolvedAfter(row, since)
    );
    const readOnly = await roleIsReadOnly(ctx, thread.organizationId, role);
    const policy = permissionGate(
      await threadPermissionOf(ctx, thread),
      readOnly ? "delegate_read_only" : "delegate"
    );
    return {
      policy,
      ...(policy === "refuse"
        ? {
            refusal: planModeRefusal(
              "delegating to a role that can change code"
            ),
          }
        : {}),
      approvalId: match.approvalId,
      approved: match.approvalId !== null,
      pendingApproval: match.pending,
      repositoryId,
    };
  },
});

export interface PullRequestGate {
  /** The unused approval that unlocks it (consume it after the action). */
  approvalId: Id<"threadActivities"> | null;
  /**
   * An `open_pr` / `mark_ready` approval for this worker, or a free-form one
   * given after the worker's session started (mark_pr_ready: after the PR
   * opened), not used yet.
   */
  approved: boolean;
  /** Why it has to ask (the tool's refusal), when it does and isn't approved. */
  askReason?: string;
  needsApproval: boolean;
  pendingApproval: boolean;
  prNumber?: number;
  sessionId: Id<"sessions">;
}

/**
 * Resolves `agentKey` to its session for `open_pull_request` and says
 * whether an approval is required first: as the thread's permission mode
 * says (Plan only mode refuses).
 */
export const pullRequestGate = internalQuery({
  args: {
    threadId: v.id("threads"),
    agentKey: v.string(),
    actorKey: v.optional(v.string()),
    /** mark_pr_ready: the approval must come after the PR was opened. */
    forReady: v.optional(v.boolean()),
    /** The call's `ask_first`: an Ask me first line, or "none". */
    askFirst: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { threadId, agentKey, actorKey, forReady, askFirst }
  ): Promise<PullRequestGate | { error: string }> => {
    const thread = await ctx.db.get("threads", threadId);
    const lead = thread
      ? await actingOrchestrator(ctx, thread, actorKey)
      : null;
    if (!(thread && lead)) {
      return { error: "Thread not found." };
    }
    const permission = await threadPermissionOf(ctx, thread);
    const policy = permissionGate(permission, "pull_request");
    if (policy === "refuse") {
      return {
        error: planModeRefusal(
          forReady ? "marking a PR ready" : "opening a pull request"
        ),
      };
    }
    const key = agentKey.trim().replace(LEADING_AT, "");
    const agent = (await threadAgents(ctx, threadId)).find(
      (row) => row.key === key
    );
    if (!agent) {
      return { error: `No agent @${key} on this thread.` };
    }
    const session = agent.sessionId
      ? await ctx.db.get("sessions", agent.sessionId)
      : null;
    if (!session) {
      return { error: `@${key} has no session (only workers have branches).` };
    }
    const approvals = await recentApprovals(ctx, threadId);
    let since = session.startedAt;
    if (forReady) {
      if (session.prNumber === undefined) {
        return { error: `@${key} has no pull request yet. Open one first.` };
      }
      since = (await prOpenedAt(ctx, threadId, session.prNumber)) ?? since;
    }
    const kind = forReady ? "mark_ready" : "open_pr";
    const match = matchApproval(approvals, (row) => {
      if (row.purpose) {
        return (
          row.purpose.kind === kind &&
          "agent" in row.purpose &&
          sameHandle(row.purpose.agent, key)
        );
      }
      // Free-form approvals (older requests) still cover PRs.
      return row.state === "pending" || resolvedAfter(row, since);
    });
    const lines =
      policy === "ask_first"
        ? await workspaceAskFirst(ctx, thread.organizationId)
        : [];
    const needsApproval = needsYes(policy, () =>
      askFirstCheck({ declared: askFirst, lines })
    );
    const approved = match.approvalId !== null;
    return {
      sessionId: session._id,
      prNumber: session.prNumber,
      needsApproval,
      approvalId: match.approvalId,
      approved,
      ...(needsApproval && !approved && policy === "ask_first"
        ? {
            askReason: askFirstRefusal(
              forReady ? "Marking this PR ready" : "Opening this PR",
              lines
            ),
          }
        : {}),
      pendingApproval: match.pending,
    };
  },
});

/**
 * Whether `message_worker` may reach `workerKey` under the thread's
 * permission mode: Plan only mode only lets read-only workers take messages
 * (anything else could start edits). Null = go ahead, else the refusal.
 */
export const workerMessageGate = internalQuery({
  args: {
    threadId: v.id("threads"),
    workerKey: v.string(),
    actorKey: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { threadId, workerKey, actorKey }
  ): Promise<string | null> => {
    const thread = await ctx.db.get("threads", threadId);
    const acting = thread
      ? await actingOrchestrator(ctx, thread, actorKey)
      : null;
    if (!(thread && acting)) {
      return null;
    }
    const agent = await findAgent(
      ctx,
      threadId,
      workerKey.trim().replace(LEADING_AT, "")
    );
    const session = agent?.sessionId
      ? await ctx.db.get("sessions", agent.sessionId)
      : null;
    const role = session
      ? await ctx.db.get("agentRoles", session.roleId)
      : null;
    const policy = permissionGate(
      await threadPermissionOf(ctx, thread),
      role?.permission === "read-only"
        ? "message_read_only_worker"
        : "message_worker"
    );
    if (policy === "refuse") {
      return planModeRefusal("messaging a worker that can change code");
    }
    // A worker waiting on a person's yes for its own step gets that answer
    // from the person, never from an orchestrator.
    const waiting = agent
      ? (await recentApprovals(ctx, threadId)).find(
          (row) =>
            row.state === "pending" &&
            row.purpose?.kind === "step" &&
            sameHandle(row.purpose.agent, agent.key)
        )
      : undefined;
    return waiting
      ? `@${agent?.key} is waiting for a person's yes on "${waiting.question}". Only a person can answer it; wait with on approval.`
      : null;
  },
});

const prOpenedAt = async (
  ctx: QueryCtx,
  threadId: Id<"threads">,
  prNumber: number
) => {
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", "pr")
    )
    .order("desc")
    .take(MAX_APPROVALS);
  return rows.find((row) => row.type === "pr" && row.number === prNumber)?.at;
};

export interface WorkspaceChangeGate {
  /** A legacy `update_role` approval that unlocks it (consume it after). */
  approvalId: Id<"threadActivities"> | null;
  /** Who approved `approvalId` (the change runs as them). */
  approvedBy: string | null;
  /**
   * The same change is waiting for an answer, or was approved and is being
   * applied right now (orchestratorHandoff.applyApproved).
   */
  pending: boolean;
}

const USER_KEY_PREFIX = "user:";

/**
 * Whether a Handoff workspace write already has an approval: a
 * `workspace_change` for this exact tool + input (pending, or approved and
 * not applied yet), or for `legacyRole` an approved `update_role` request
 * (the old update_role purpose, still accepted for thread overrides).
 */
export const workspaceChangeGate = internalQuery({
  args: {
    threadId: v.id("threads"),
    tool: v.string(),
    inputHash: v.string(),
    legacyRole: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { threadId, tool, inputHash, legacyRole }
  ): Promise<WorkspaceChangeGate> => {
    const approvals = await recentApprovals(ctx, threadId);
    const sameChange = ({ purpose }: ApprovalRow) =>
      purpose?.kind === "workspace_change" &&
      purpose.tool === tool &&
      purpose.inputHash === inputHash;
    const applying = approvals.some(
      (row) =>
        sameChange(row) &&
        row.state === "approved" &&
        row.consumedAt === undefined
    );
    const legacy = legacyRole
      ? matchApproval(
          approvals,
          ({ purpose }) =>
            purpose?.kind === "update_role" && purpose.role === legacyRole
        )
      : { approvalId: null, pending: false };
    const legacyRow = approvals.find((row) => row._id === legacy.approvalId);
    const approvedBy = legacyRow?.resolvedBy?.startsWith(USER_KEY_PREFIX)
      ? legacyRow.resolvedBy.slice(USER_KEY_PREFIX.length)
      : null;
    return {
      approvalId: approvedBy ? legacy.approvalId : null,
      approvedBy,
      pending:
        applying ||
        legacy.pending ||
        approvals.some((row) => row.state === "pending" && sameChange(row)),
    };
  },
});

// ---- Notes -------------------------------------------------------------------------------

/** System `escalated` event, skipped when the latest event already says it. */
export const noteOnce = internalMutation({
  args: { threadId: v.id("threads"), text: v.string() },
  returns: v.null(),
  handler: async (ctx, { threadId, text }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return null;
    }
    const latest = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", threadId).eq("type", "event")
      )
      .order("desc")
      .first();
    if (latest?.type === "event" && latest.text === text) {
      return null;
    }
    await postEvent(ctx, thread, { kind: "escalated", text });
    return null;
  },
});

/**
 * A turn's tool refusals ate it and it said nothing: one system line with
 * the last refusal ("Blocked: ..."), and the stall sweep (threadStall.ts)
 * looks at this thread first.
 */
export const postBlockedStatus = internalMutation({
  args: { threadId: v.id("threads"), refusal: v.string() },
  returns: v.null(),
  handler: async (ctx, { threadId, refusal }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return null;
    }
    await postEvent(ctx, thread, {
      kind: "status",
      text: blockedLine(refusal),
    });
    await ctx.db.patch("threads", threadId, {
      stall: { level: 1, at: Date.now(), count: 0 },
    });
    return null;
  },
});

/**
 * A status line about the turn's model ("Model: X isn't available on this
 * subscription; using Y."), posted once: not again while it is the
 * thread's latest event.
 */
export const postModelNote = internalMutation({
  args: { threadId: v.id("threads"), text: v.string() },
  returns: v.null(),
  handler: async (ctx, { threadId, text }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return null;
    }
    const latest = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", threadId).eq("type", "event")
      )
      .order("desc")
      .first();
    const line = clipLine(text, BLOCKED_REFUSAL_MAX);
    if (latest?.type === "event" && latest.text === line) {
      return null;
    }
    await postEvent(ctx, thread, { kind: "status", text: line });
    return null;
  },
});

const BLOCKED_REFUSAL_MAX = 240;

/** "Blocked: <refusal>" (clipped to BLOCKED_REFUSAL_MAX). */
export const blockedLine = (refusal: string): string =>
  `Blocked: ${clipLine(refusal, BLOCKED_REFUSAL_MAX)}`;

// ---- Event text ----------------------------------------------------------------------

/** Activities expanded per turn (each event names at most one). */
const MAX_EXPANDED = 50;

/**
 * The full bodies of the messages behind `thread-created` / `human-message`
 * events (`payload.activityId`): the event row keeps only its first 2,000
 * characters, the turn reads them whole (orchestratorAgent.ts).
 */
export const expandEvents = internalQuery({
  args: { threadId: v.id("threads"), activityIds: v.array(v.string()) },
  returns: v.array(v.object({ activityId: v.string(), body: v.string() })),
  handler: async (ctx, { threadId, activityIds }) => {
    const ids = [...new Set(activityIds)].slice(0, MAX_EXPANDED);
    const rows = await Promise.all(
      ids.map(async (raw) => {
        const id = ctx.db.normalizeId("threadActivities", raw);
        const row = id ? await ctx.db.get("threadActivities", id) : null;
        return row?.type === "message" && row.threadId === threadId
          ? { activityId: raw, body: row.body }
          : null;
      })
    );
    return rows.filter((row) => row !== null);
  },
});

// ---- Waits ---------------------------------------------------------------------------------

export type WaitRegistration =
  | { kind: string; minutes: number; ok: true; until: number }
  | { error: string; ok: false };

const MINUTES_PER_DAY = 1440;
/** A timer wait's cap; also the forced final step's wait. */
export const TIMER_MAX_MINUTES = 60;
const FORCED_WAIT_MINUTES = 30;
/** When each kind of wait times out by default (minutes). */
export const WAIT_DEFAULT_MINUTES: Record<WaitOn, number> = {
  worker: 75,
  ci: 45,
  specialist: 60,
  // Another team's task: it can take a while.
  handoff: 240,
  timer: FORCED_WAIT_MINUTES,
  person: MINUTES_PER_DAY,
  approval: MINUTES_PER_DAY,
  pr_review: MINUTES_PER_DAY,
};
const MAX_WAIT_SESSIONS = 100;
const MAX_WAIT_CARDS = 50;
const LIVE_SESSION_STATES: ReadonlySet<string> = new Set([
  "starting",
  "running",
]);
const OPEN_PR_STATES: ReadonlySet<string> = new Set(["open", "draft"]);

/** CI verdicts after which nothing more is coming for that head. */
const SETTLED_CI_VERDICTS: ReadonlySet<string> = new Set([
  "passing",
  "failing",
  "none",
]);

/**
 * Whether the session's head failed CI and its failing wake hasn't gone out
 * yet (threadCi.notifyFailing waits for the failure details): that wake
 * will end a `wait` on ci, with no poll needed.
 */
const failingWakePending = (session: Doc<"sessions">): boolean => {
  const { ci } = session;
  return (
    ci?.verdict === "failing" &&
    ci.headSha !== undefined &&
    ci.notified !== `${ci.headSha}:failing`
  );
};

/**
 * Sessions (of `agent`, when given) whose PR is open, draft or not, and
 * whose CI hasn't settled: never polled, no verdict yet, still pending, or
 * the poll timed out. `wait` on ci starts their poll (threadCi.ensureCiPoll).
 */
const unsettledCiSessions = (
  sessions: readonly Doc<"sessions">[],
  openPrs: ReadonlySet<number>,
  agent: string | undefined
): Doc<"sessions">[] =>
  sessions.filter((session) => {
    const ofAgent = agent === undefined || session.agentKey === agent;
    const openPr =
      session.prNumber !== undefined && openPrs.has(session.prNumber);
    const { ci } = session;
    const unsettled =
      ci === undefined ||
      ci.state === "timeout" ||
      ci.verdict === undefined ||
      !SETTLED_CI_VERDICTS.has(ci.verdict);
    const pollable =
      session.branch !== undefined && session.repositoryId !== undefined;
    return ofAgent && openPr && pollable && unsettled;
  });

interface WaitContext {
  blockers: Record<WaitOn, string | null>;
  /** Open PRs whose CI hasn't settled and isn't being polled. */
  unwatchedCi: Doc<"sessions">[];
}

/** For each kind: null when something can end that wait now, else why not. */
const waitBlockers = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  input: { agent?: string; postedThisTurn: boolean; selfKey?: string }
): Promise<WaitContext> => {
  const { agent } = input;
  const sessions = await ctx.db
    .query("sessions")
    .withIndex("by_threadId_and_agentKey", (q) => q.eq("threadId", thread._id))
    .take(MAX_WAIT_SESSIONS);
  const agents = await threadAgents(ctx, thread._id);
  const running = sessions.filter(
    (session) =>
      LIVE_SESSION_STATES.has(session.state) &&
      (agent === undefined || session.agentKey === agent)
  );
  const approvals = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "approval")
    )
    .order("desc")
    .take(MAX_APPROVALS);
  const cards = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "pr")
    )
    .order("desc")
    .take(MAX_WAIT_CARDS);
  const openPrs = new Set(
    cards.flatMap((card) =>
      card.type === "pr" && OPEN_PR_STATES.has(card.state) ? [card.number] : []
    )
  );
  const specialists = agents.filter(
    (row) =>
      isSpecialistOf(row, thread) &&
      row.status === "working" &&
      (agent === undefined || row.key === agent)
  );
  const handoffs = (
    await ctx.db
      .query("agentHandoffs")
      .withIndex("by_fromThreadId_and_createdAt", (q) =>
        q.eq("fromThreadId", thread._id)
      )
      .take(AGENT_HANDOFF_LIST_MAX)
  ).filter(
    (row) =>
      row.status === "working" &&
      (input.selfKey === undefined || row.fromAgentKey === input.selfKey)
  );
  const person =
    input.postedThisTurn ||
    thread.attention === "needs-you" ||
    (await hasOpenRequest(ctx, thread._id));
  const named = agent ? `@${agent} is not running` : "no worker is running";
  const ofAgent = sessions.filter(
    (session) => agent === undefined || session.agentKey === agent
  );
  const watched = ofAgent.some(
    (session) => session.ci?.state === "polling" || failingWakePending(session)
  );
  const unwatchedCi = watched
    ? []
    : unsettledCiSessions(sessions, openPrs, agent);
  const blockers: Record<WaitOn, string | null> = {
    worker: running.length > 0 ? null : named,
    ci:
      watched || unwatchedCi.length > 0
        ? null
        : "no CI is being watched and no open pull request has CI still to finish",
    person: person
      ? null
      : "nobody was asked: you haven't posted or used request_human, and the thread isn't waiting on a person",
    approval: approvals.some(
      (row) => row.type === "approval" && row.state === "pending"
    )
      ? null
      : "no approval is pending",
    pr_review: sessions.some(
      (session) =>
        session.prNumber !== undefined && openPrs.has(session.prNumber)
    )
      ? null
      : "no open pull request",
    specialist:
      specialists.length > 0
        ? null
        : `${agent ? `@${agent} is not a working specialist` : "no specialist is working"}`,
    handoff:
      handoffs.length > 0
        ? null
        : "no hand-off to a teammate is working (handoff_to_agent)",
    timer: null,
  };
  return { blockers, unwatchedCi };
};

/** "worker, person (after you post or request_human), timer" */
const validWaitsText = (blockers: Record<WaitOn, string | null>): string =>
  WAIT_ON.flatMap((kind) => {
    if (kind === "person" && blockers.person !== null) {
      return ["person (after you post or request_human)"];
    }
    if (kind === "timer") {
      return [`timer (minutes, at most ${TIMER_MAX_MINUTES})`];
    }
    return blockers[kind] === null ? [kind] : [];
  }).join(", ");

const isWaitOn = (value: string): value is WaitOn =>
  (WAIT_ON as readonly string[]).includes(value);

/**
 * `wait`'s check: something must be able to end the wait (a running worker,
 * CI being watched, a person who was asked...). A valid wait is recorded on
 * the orchestrator's state with its timeout (orchestratorWake.recordWait);
 * an invalid one returns what is actually pending and the valid kinds. The
 * forced last step's wait is always accepted, as a 30 minute timer.
 */
export const registerWait = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentKey: v.optional(v.string()),
    on: v.string(),
    agent: v.optional(v.string()),
    minutes: v.optional(v.number()),
    postedThisTurn: v.boolean(),
    forced: v.boolean(),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      kind: v.string(),
      minutes: v.number(),
      until: v.number(),
    }),
    v.object({ ok: v.literal(false), error: v.string() })
  ),
  handler: async (ctx, args): Promise<WaitRegistration> => {
    const thread = await ctx.db.get("threads", args.threadId);
    if (!thread) {
      return { ok: false, error: "The thread is gone." };
    }
    const record = async (
      kind: WaitOn,
      forMinutes: number
    ): Promise<WaitRegistration> => {
      const until = await recordWait(ctx, args.threadId, args.agentKey, {
        kind,
        minutes: forMinutes,
        ...(args.agent ? { agentKey: args.agent } : {}),
      });
      return until === null
        ? { ok: false, error: "The thread is gone." }
        : { ok: true, kind, minutes: forMinutes, until };
    };
    if (args.forced || CLOSED_THREAD_STATUSES.has(thread.status)) {
      // The last step must end the turn; a closed thread has nothing to wait on.
      return await record("timer", FORCED_WAIT_MINUTES);
    }
    if (!isWaitOn(args.on)) {
      return {
        ok: false,
        error: `wait: on must be one of ${WAIT_ON.join(", ")}.`,
      };
    }
    const minutes =
      args.minutes === undefined
        ? undefined
        : Math.min(Math.max(1, Math.round(args.minutes)), WAIT_MINUTES_MAX);
    if (args.on === "timer") {
      if (minutes === undefined || minutes > TIMER_MAX_MINUTES) {
        return {
          ok: false,
          error: `wait: a timer needs minutes, at most ${TIMER_MAX_MINUTES}.`,
        };
      }
      return await record("timer", minutes);
    }
    const { blockers, unwatchedCi } = await waitBlockers(ctx, thread, {
      ...(args.agent ? { agent: args.agent } : {}),
      ...(args.agentKey ? { selfKey: args.agentKey } : {}),
      postedThisTurn: args.postedThisTurn,
    });
    const blocker = blockers[args.on];
    if (blocker !== null) {
      return {
        ok: false,
        error: `Nothing will wake this thread for that: ${blocker}. Valid now: ${validWaitsText(blockers)}. If you are blocked, say so with post_message or request_human first.`,
      };
    }
    if (args.on === "ci") {
      // An open PR whose CI hasn't settled: watch it so the wait can end.
      for (const session of unwatchedCi) {
        // biome-ignore lint/performance/noAwaitInLoops: few sessions per thread.
        await ensureCiPoll(ctx, session);
      }
    }
    return await record(args.on, minutes ?? WAIT_DEFAULT_MINUTES[args.on]);
  },
});
