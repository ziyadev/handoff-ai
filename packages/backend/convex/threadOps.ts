import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { settleFromReport, settleFromThreadClosed } from "./agentHandoffFinish";
import {
  clearAgentDraft,
  clearAgentLive,
  patchAgentLive,
  writeAgentDraft,
  writeAgentLive,
} from "./agentLive";
import { agentSaysValidator } from "./agentSays";
import { ASK_FIRST_ITEM_MAX } from "./askFirst";
import { recallPolicyOf, STALLED_HANDOFF_MS } from "./budgetModel";
import { agentsBelow, handOffProblem, rolledUpCost } from "./handOffChain";
import {
  harnessLabel,
  harnessModelLabel,
  runLabel,
  runModelId,
} from "./harnessModels";
import { isLiveHarnessId } from "./harnessProtocol";
import {
  notifyThreadStatus,
  resolveInboxApproval,
  retitleInboxApproval,
} from "./inboxNotify";
import { recordMemberSpend } from "./memberSpend";
import { recordSpend } from "./orchestratorBudget";
import { checkChatMessage, reportTaskToChat } from "./orchestratorChat";
import { LIVE_WRITING_LABEL } from "./orchestratorLive";
import { scheduleReflection } from "./orchestratorMemory";
import {
  dropPendingEvents,
  isSpecialistAgent,
  markTurnVisible,
  quietOrchestrators,
  settleLead,
  wakeOrchestrator,
  wakeOwner,
} from "./orchestratorWake";
import { emitTaskFinished } from "./routineEvents";
import { taskReviewIssues } from "./taskCards";
import { clearPendingAsk } from "./teamAsks";
import { activeRoles, teamRoles } from "./teamModel";
import { settleWorkerQuestion } from "./threadAttention";
import type { ForwardResult } from "./threadCore";
import {
  addCost,
  attachLink,
  findAgent,
  followSignalStatus,
  forwardToSession,
  insertActivity,
  leadKey,
  memberName,
  orchestratorModelFields,
  postEvent,
  reloadThread,
  requireAgent,
  requireAgentSession,
  requireRepository,
  sessionAgent,
  setAgentStatus,
  threadAgents,
  threadPermissionOf,
  uniqueAgentKey,
} from "./threadCore";
import { parseLinkUrl } from "./threadLinkParse";
import type {
  ApprovalPurpose,
  OrchestratorModelChoice,
  TeamCard,
  ThreadDecision,
  ThreadStatus,
} from "./threadModel";
import {
  agentDisplayName,
  approvalChangeValidator,
  approvalPurposeValidator,
  CLOSED_THREAD_STATUSES,
  checkOrchestratorMessage,
  clipLine,
  DECISION_KEY_MAX,
  DECISION_TEXT_MAX,
  delegationSummary,
  eventKindValidator,
  FINDING_DETAIL_MAX,
  FINDING_REF_MAX,
  FINDING_TITLE_MAX,
  findingValidator,
  isChatThread,
  isIdleSession,
  isLeadAgent,
  isManuallySuspended,
  isParkedThread,
  isRemoteControlLive,
  isTerminalSession,
  leadTurnState,
  liveValidator,
  MAX_DECISIONS,
  MAX_FINDINGS,
  REPORT_SUMMARY_MAX,
  TASK_MAX,
  THREAD_STATUS_LABELS,
  threadError,
  threadKey,
  threadStatusValidator,
  turnWorkValidator,
  withLeadTurn,
  workBranch,
} from "./threadModel";
import { approvalsOff, BYPASS_APPROVAL_REFUSAL } from "./threadPermissions";
import type { RoleRun } from "./threadRoleOverrides";
import { roleRunFor } from "./threadRoleOverrides";
import { clearScheduleOnLeavingBacklog } from "./threadSchedule";
import { linkTodos, openTodoIds, settleTodosOnClose } from "./threadTodos";
import { saveTurnWork } from "./turnWork";

// The orchestrator's internal API (docs/threads-runtime-design.md,
// "Orchestrator tools"): plain helpers plus thin internal mutations, so the
// LLM runtime's tools (and later an MCP server) call the same code. Every
// function takes the thread id; `*Key` arguments are thread agent keys
// (default: the thread's lead orchestrator). Errors are thrown with messages
// written for the model to read and act on.

const NOTE_MAX = 280;
const ROLE_LABEL_MAX = 80;
const REASON_MAX = 1000;
const WHITESPACE_RUN = /\s+/gu;
const LEADING_AT_SIGN = /^@+/u;
/** Hand-off / report rows scanned by the stalled check. */
const MAX_HANDOFF_SCAN = 50;

const requireThreadDoc = async (ctx: MutationCtx, threadId: Id<"threads">) =>
  await reloadThread(ctx, threadId);

const actorKeyOf = async (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">,
  key: string | undefined
) => key ?? (await leadKey(ctx, thread));

// ---- post_message / events ----------------------------------------------------------

/** Orchestrator message (<= 280 chars, plain sentences; throws otherwise). */
export const postAgentMessage = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  text: string,
  authorKey?: string
): Promise<Id<"threadActivities">> => {
  const thread = await requireThreadDoc(ctx, threadId);
  // A Home chat takes full answers (markdown, code); a task, short lines.
  const body = isChatThread(thread)
    ? checkChatMessage(text)
    : checkOrchestratorMessage(text);
  const author = await actorKeyOf(ctx, thread, authorKey);
  const id = await insertActivity(ctx, thread, {
    type: "message",
    authorKey: author,
    authorId: author,
    body,
  });
  // Same transaction: the streaming draft gives way to the message itself.
  await clearAgentDraft(ctx, threadId, author);
  return id;
};

export const postMessage = internalMutation({
  args: {
    threadId: v.id("threads"),
    text: v.string(),
    authorKey: v.optional(v.string()),
  },
  returns: v.id("threadActivities"),
  handler: async (ctx, { threadId, text, authorKey }) =>
    await postAgentMessage(ctx, threadId, text, authorKey),
});

export const addEvent = internalMutation({
  args: {
    threadId: v.id("threads"),
    kind: eventKindValidator,
    text: v.string(),
    actorKey: v.optional(v.string()),
  },
  returns: v.id("threadActivities"),
  handler: async (ctx, { threadId, kind, text, actorKey }) => {
    const thread = await requireThreadDoc(ctx, threadId);
    return await postEvent(ctx, thread, {
      actorId: actorKey,
      kind,
      text: clipLine(text, NOTE_MAX),
    });
  },
});

// ---- delegate ------------------------------------------------------------------------

export interface Delegated {
  agentKey: string;
  /** Ref the new work branch starts from (delegate `base`). */
  baseRef?: string;
  /** The work branch; absent without a repository (scratch workspace). */
  branch?: string;
  /** Sent as a follow-up turn in the worker's open session (no new run). */
  followUp: boolean;
  /** What `base` / `continue_branch` did, for the delegating agent. */
  note?: string;
  /** A new run for a worker whose last run failed. */
  retry?: boolean;
  sessionId: Id<"sessions">;
}

/** Another worker's work a delegation builds on (delegate `base`). */
interface BaseTarget {
  agentKey: string;
  branch: string;
  prNumber?: number;
  prUrl?: string;
  session: Doc<"sessions">;
}

const BASE_PR = /^pr:(?<number>\d+)$/iu;
const BASE_SESSION_SCAN = 10;
const PR_SESSION_SCAN = 200;
const DUPLICATE_DELEGATION_MS = 120_000;
const RECENT_DELEGATION_SCAN = 10;

const agentsWithBranches = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  repositoryId: Id<"repositories">
): Promise<string[]> => {
  const workers = (await threadAgents(ctx, thread._id)).filter(
    (agent) => agent.kind === "worker" && agent.sessionId
  );
  const sessions = await Promise.all(
    workers.map((agent) =>
      agent.sessionId ? ctx.db.get("sessions", agent.sessionId) : null
    )
  );
  return workers
    .filter((_, index) => {
      const session = sessions[index];
      return session?.branch && session.repositoryId === repositoryId;
    })
    .map((agent) => `@${agent.key}`);
};

/**
 * The session a `base` names: an agent key (`fixer`, `@fixer`: its newest
 * session with a branch) or `pr:<n>`, in this thread and repository.
 */
const resolveBase = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  repository: Doc<"repositories">,
  base: string
): Promise<BaseTarget> => {
  const ref = base.trim().replace(LEADING_AT_SIGN, "");
  const prNumber = BASE_PR.exec(ref)?.groups?.number;
  let session: Doc<"sessions"> | undefined;
  if (prNumber === undefined) {
    const candidates = await ctx.db
      .query("sessions")
      .withIndex("by_threadId_and_agentKey", (q) =>
        q.eq("threadId", thread._id).eq("agentKey", ref)
      )
      .order("desc")
      .take(BASE_SESSION_SCAN);
    session = candidates.find(
      (row) => row.branch && row.repositoryId === repository._id
    );
  } else {
    const all = await ctx.db
      .query("sessions")
      .withIndex("by_threadId_and_agentKey", (q) =>
        q.eq("threadId", thread._id)
      )
      .order("desc")
      .take(PR_SESSION_SCAN);
    session = all.find(
      (row) =>
        row.prNumber === Number(prNumber) &&
        row.branch &&
        row.repositoryId === repository._id
    );
  }
  if (!session?.branch) {
    const valid = await agentsWithBranches(ctx, thread, repository._id);
    throw threadError(
      "not_found",
      `delegate refused, nothing was started: base "${base}" matches no worker or pull request with a branch on this thread. ${valid.length > 0 ? `Workers with branches: ${valid.join(", ")} (or pr:<number>).` : "No worker has a branch yet, so leave base out."}`
    );
  }
  return {
    agentKey: session.agentKey,
    branch: session.branch,
    prNumber: session.prNumber,
    prUrl: session.prUrl,
    session,
  };
};

/**
 * `continue_branch` puts the new worker's commits on another worker's
 * branch: only for an editing role, while that worker is not running or
 * driven by a person.
 */
const continueRefusal = (
  role: Doc<"agentRoles">,
  target: BaseTarget
): string | null => {
  const other = `@${target.agentKey}`;
  if (role.permission === "read-only") {
    return `continue_branch needs an editing role; "${role.slug}" is read-only. Leave continue_branch out to review ${other}'s work on its own branch.`;
  }
  const { session } = target;
  if (session.state === "starting" || session.state === "running") {
    return `${other} is still ${session.state === "starting" ? "starting" : "working"} on that branch. Wait for it to report, then delegate again.`;
  }
  if (session.driver.kind === "human") {
    return `${other}'s session is being driven by a person right now. Wait until they hand it back.`;
  }
  return null;
};

/**
 * The same role was given the same task moments ago and that worker is
 * still starting or working on it: a repeated tool call, not new work.
 */
const recentDuplicate = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  role: Doc<"agentRoles">,
  task: string
): Promise<string | null> => {
  const recent = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q
        .eq("threadId", thread._id)
        .eq("type", "delegation")
        .gte("at", Date.now() - DUPLICATE_DELEGATION_MS)
    )
    .order("desc")
    .take(RECENT_DELEGATION_SCAN);
  for (const row of recent) {
    if (row.type !== "delegation" || row.task !== task) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: at most RECENT_DELEGATION_SCAN rows, usually one.
    const agent = await findAgent(ctx, thread._id, row.toId);
    const session = agent?.sessionId
      ? await ctx.db.get("sessions", agent.sessionId)
      : null;
    if (
      agent?.roleId === role._id &&
      (session?.state === "starting" || session?.state === "running")
    ) {
      return `delegate refused: already started as @${agent.key} a moment ago; nothing new was started.`;
    }
  }
  return null;
};

const findRole = async (
  ctx: MutationCtx,
  organizationId: string,
  roleSlug: string
) => {
  const role = await ctx.db
    .query("agentRoles")
    .withIndex("by_organizationId_and_slug", (q) =>
      q.eq("organizationId", organizationId).eq("slug", roleSlug)
    )
    .first();
  if (!role || role.archivedAt !== undefined) {
    throw threadError(
      "not_found",
      `No active agent role "${roleSlug}". Delegate to one of the role slugs listed in your context.`
    );
  }
  return role;
};

const moveToProgress = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  actorKey: string
) => {
  if (thread.status === "progress") {
    return;
  }
  await clearScheduleOnLeavingBacklog(ctx, thread, "progress");
  // Reopening a closed thread: it isn't closed any more.
  await ctx.db.patch("threads", thread._id, {
    status: "progress",
    closedAt: undefined,
  });
  await postEvent(ctx, thread, {
    actorId: actorKey,
    kind: "status",
    text: `moved the thread to ${THREAD_STATUS_LABELS.progress}`,
  });
};

/**
 * A worker is busy while its current session works or a person drives it:
 * then more work for its role runs in parallel under a new key. A finished,
 * failed or stopped session, or an agent-driven idle one (`waiting`: its
 * turn is done, the container idles; `suspended` by the idle watchdog),
 * leaves the worker free for the next task. A person's pause keeps it busy.
 */
export const isBusySession = (session: Doc<"sessions"> | null): boolean =>
  session !== null &&
  !isTerminalSession(session.state) &&
  (session.driver.kind === "human" ||
    isManuallySuspended(session) ||
    !isIdleSession(session.state));

/**
 * The thread's worker for `role` that can take new work: one with no busy
 * session (see isBusySession). The worker is the role inside the thread, so
 * the next task keeps its key (`fixer`) and work branch; a new key
 * (`fixer-2`) is only for parallel work while it is still busy.
 */
const idleWorkerOf = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  role: Doc<"agentRoles">
): Promise<{
  agent: Doc<"threadAgents">;
  last: Doc<"sessions"> | null;
} | null> => {
  const workers = (await threadAgents(ctx, threadId))
    .filter((agent) => agent.kind === "worker" && agent.roleId === role._id)
    // The role's own slug first, then fixer-2, fixer-3...
    .sort(
      (a, b) =>
        Number(b.key === role.slug) - Number(a.key === role.slug) ||
        a.key.localeCompare(b.key, undefined, { numeric: true })
    );
  const lasts = await Promise.all(
    workers.map((agent) =>
      agent.sessionId ? ctx.db.get("sessions", agent.sessionId) : null
    )
  );
  const index = lasts.findIndex((last) => !isBusySession(last));
  const idle = workers[index];
  return idle ? { agent: idle, last: lasts[index] ?? null } : null;
};

/**
 * Whether new work for an idle worker can go to its open session as a
 * follow-up turn: agent-driven, idle (a suspended one resumes for it),
 * already running in the runtime, and on the same harness, model and
 * repository the role would start now.
 */
const takesFollowUp = (
  last: Doc<"sessions"> | null | undefined,
  run: {
    harnessId: string;
    modelId: string;
    repositoryId: Id<"repositories"> | undefined;
  }
): last is Doc<"sessions"> =>
  last !== null &&
  last !== undefined &&
  isIdleSession(last.state) &&
  !isManuallySuspended(last) &&
  last.driver.kind === "agent" &&
  last.runnerName !== undefined &&
  last.harnessId === run.harnessId &&
  last.modelId === run.modelId &&
  last.repositoryId === run.repositoryId;

/**
 * Ends an idle worker's open session before its next run (new harness or
 * model): `completed`, and the runtime container stopped. No timeline
 * event: the `switched` event says what changed.
 */
const retireIdleSession = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
) => {
  if (isTerminalSession(session.state)) {
    return;
  }
  const now = Date.now();
  await ctx.db.patch("sessions", session._id, {
    state: "finished",
    endReason: "completed",
    updatedAt: now,
    endedAt: now,
  });
  if (session.runnerName && session.runAsUserId) {
    await ctx.scheduler.runAfter(0, internal.threadRuns.stopRun, {
      sessionId: session._id,
    });
  }
};

/** "switched from Cursor (GPT-6.2 Sol) to Claude Agent (Claude Sonnet 5.5)", or null. */
export const switchNote = (
  from: { harnessId: string; modelId: string },
  to: { harnessId: string; modelId: string }
): string | null => {
  if (from.harnessId !== to.harnessId) {
    return `switched from ${runLabel(from.harnessId, from.modelId)} to ${runLabel(to.harnessId, to.modelId)}`;
  }
  if (from.modelId !== to.modelId) {
    return `switched from ${harnessModelLabel(from.harnessId, from.modelId)} to ${harnessModelLabel(to.harnessId, to.modelId)} on ${harnessLabel(to.harnessId)}`;
  }
  return null;
};

/**
 * Gives `roleSlug` new work and posts the `delegation`. An idle worker of
 * the role is reused (same key and branch): when its session is open on the
 * same harness and model the task goes there as a follow-up turn; otherwise
 * that session is ended and a new run starts on the same branch (a `status`
 * event says what switched). With no idle worker one is added. A new run
 * creates the session (branch `handoff/hnd-<n>-<key>`, model mapped for the
 * harness, `default` when the harness can't run the role's model) and
 * schedules `threadRuns.startSessionRun`. Sessions stay the record of each
 * run.
 */
/**
 * The thread is parked in Backlog (its work is paused): an orchestrator
 * turn that was running when it was parked must not start or resume work.
 * No turn starts while it is parked (orchestratorWake.ts), so any turn that
 * sees it parked began before the move. A person moving it out resumes it.
 */
const refuseWhileParked = (thread: Doc<"threads">, tool: string) => {
  if (isParkedThread(thread)) {
    throw threadError(
      "conflict",
      `${tool} refused, nothing was started: the thread was parked in Backlog during your turn and its work is paused. Don't start new work; say one short line or wait. You'll be woken when a person moves it out of Backlog.`
    );
  }
};

/**
 * The thread is closed and that happened after the delegating
 * orchestrator's current turn started: the turn must not start work again
 * (a later turn, e.g. on a person's message, may reopen it).
 */
const closedDuringTurn = (
  thread: Doc<"threads">,
  from: Doc<"threadAgents"> | null
): boolean => {
  if (
    !CLOSED_THREAD_STATUSES.has(thread.status) ||
    thread.closedAt === undefined
  ) {
    return false;
  }
  const state = isSpecialistAgent(from, thread)
    ? from.turn
    : thread.orchestrator;
  return (
    state?.turnStartedAt !== undefined && state.turnStartedAt <= thread.closedAt
  );
};

const checkDelegation = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  input: {
    delegatedByKey?: string;
    repositoryId?: Id<"repositories">;
    roleSlug: string;
    task: string;
  }
) => {
  const task = input.task.trim();
  if (task.length === 0 || task.length > TASK_MAX) {
    throw threadError(
      "invalid",
      `delegate: the task must be 1-${TASK_MAX} characters.`
    );
  }
  const fromKey = await actorKeyOf(ctx, thread, input.delegatedByKey);
  const from = await findAgent(ctx, thread._id, fromKey);
  if (closedDuringTurn(await withLeadTurn(ctx, thread), from)) {
    throw threadError(
      "conflict",
      "delegate refused, nothing was started: the thread was closed during your turn. Don't start new work; say one short line or wait."
    );
  }
  refuseWhileParked(thread, "delegate");
  const role = await findRole(ctx, thread.organizationId, input.roleSlug);
  // A per-thread override (threadRoleOverrides.ts) wins over the role's own.
  const run = await roleRunFor(ctx, thread._id, role);
  if (!isLiveHarnessId(run.harnessId)) {
    throw threadError(
      "invalid",
      `delegate refused, nothing was started: role "${role.slug}" uses a harness that can't run yet. Change it with update_role or use another role.`
    );
  }
  // No repository (a research or discussion task): the worker runs in an
  // empty scratch workspace, with no branch, commit or pull request.
  const repositoryId = input.repositoryId ?? thread.repositoryId;
  const repository = repositoryId
    ? await requireRepository(ctx, repositoryId, thread.organizationId)
    : null;
  const isSpecialist =
    from?.kind === "orchestrator" &&
    from.orchestratorId !== thread.leadOrchestratorId;
  if (isSpecialist && role.orchestratorId !== from?.orchestratorId) {
    throw threadError(
      "invalid",
      `delegate: "${role.slug}" isn't one of your roles. Delegate only to the roles listed as yours, or report what you need instead.`
    );
  }
  const allowed = repository?.allowedRoleIds ?? [];
  if (repository && allowed.length > 0 && !allowed.includes(role._id)) {
    const slugs = (
      await Promise.all(allowed.map((id) => ctx.db.get("agentRoles", id)))
    )
      .filter((row) => row !== null && row.archivedAt === undefined)
      .map((row) => row?.slug);
    const next = isSpecialist
      ? `Report blocked and say that "${role.slug}" needs to be allowed there.`
      : `Use an allowed role, or ask a person (request_approval) to allow "${role.slug}" in the repository settings.`;
    throw threadError(
      "invalid",
      `delegate refused, nothing was started: role "${role.slug}" isn't allowed to work on ${repository.fullName} (allowed there: ${slugs.join(", ") || "none"}). ${next}`
    );
  }
  return { fromKey, repository, role, run, task };
};

/**
 * The pull request a new session inherits: the continued worker's, or (same
 * worker, same branch) the one its previous run opened.
 */
const carriedPr = (input: {
  continueBranch: boolean;
  ownBranch: string;
  repositoryId: Id<"repositories">;
  reused: Doc<"sessions"> | null;
  target: BaseTarget | null;
}): { prNumber?: number; prUrl?: string } => {
  const { reused, target } = input;
  const from = target
    ? input.continueBranch && target
    : reused?.branch === input.ownBranch &&
      reused.repositoryId === input.repositoryId;
  const source = target ? target : reused;
  if (!(from && source) || source.prNumber === undefined) {
    return {};
  }
  return { prNumber: source.prNumber, prUrl: source.prUrl };
};

/** Resolves and checks `base` / `continue_branch`; refuses a repeated delegation. */
const checkBase = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  input: {
    base?: string;
    continueBranch: boolean;
    repository: Doc<"repositories"> | null;
    role: Doc<"agentRoles">;
    task: string;
  }
): Promise<BaseTarget | null> => {
  const { continueBranch, role, repository } = input;
  if (!repository && input.base?.trim()) {
    throw threadError(
      "invalid",
      "delegate refused, nothing was started: base and continue_branch need a repository; this thread has none."
    );
  }
  if (continueBranch && !input.base?.trim()) {
    throw threadError(
      "invalid",
      "delegate refused, nothing was started: continue_branch needs a base (the worker whose branch to continue)."
    );
  }
  const target =
    repository && input.base?.trim()
      ? await resolveBase(ctx, thread, repository, input.base)
      : null;
  const refusal =
    target && continueBranch ? continueRefusal(role, target) : null;
  if (refusal) {
    throw threadError(
      "conflict",
      `delegate refused, nothing was started: ${refusal}`
    );
  }
  const duplicate = await recentDuplicate(ctx, thread, role, input.task);
  if (duplicate) {
    throw threadError("conflict", duplicate);
  }
  return target;
};

/** The new session's branch, and the ref it starts from when it has its own. */
const branchRefs = (
  target: BaseTarget | null,
  continueBranch: boolean,
  ownBranch: string
): { baseRef?: string; branch: string } => {
  if (!target) {
    return { branch: ownBranch };
  }
  return continueBranch
    ? { branch: target.branch }
    : { branch: ownBranch, baseRef: target.branch };
};

/** A reused session carries on only when it already works from that base. */
const worksFromBase = (
  last: Doc<"sessions"> | null,
  target: BaseTarget | null,
  continueBranch: boolean
): boolean =>
  !target ||
  last?.branch === target.branch ||
  (!continueBranch && last?.baseRef === target.branch);

const baseNote = (target: BaseTarget, continueBranch: boolean): string => {
  const owner = `@${target.agentKey}`;
  if (!continueBranch) {
    return `Starts from \`${target.branch}\` (${owner}'s work).`;
  }
  return target.prNumber === undefined
    ? `Commits on ${owner}'s branch \`${target.branch}\`.`
    : `Commits on ${owner}'s branch \`${target.branch}\`; its PR #${target.prNumber} will include this work.`;
};

/** Why the worker runs on another harness than its role's, if it does. */
const fallbackNote = (run: RoleRun): string | null =>
  run.fallbackFrom
    ? `runs on ${harnessLabel(run.harnessId)} because ${harnessLabel(run.fallbackFrom)} isn't connected`
    : null;

/**
 * A new session's repository, branches and carried PR; none without a
 * repository (a scratch session: no branch, commit or PR).
 */
const sessionGitFields = (input: {
  continueBranch: boolean;
  ownBranch: string;
  repository: Doc<"repositories"> | null;
  reused: Doc<"sessions"> | null;
  target: BaseTarget | null;
}): Partial<
  Pick<
    Doc<"sessions">,
    | "baseRef"
    | "branch"
    | "prNumber"
    | "prUrl"
    | "repositoryId"
    | "sharedBranchOf"
  >
> => {
  const { continueBranch, ownBranch, repository, target } = input;
  if (!repository) {
    return {};
  }
  const { branch, baseRef } = branchRefs(target, continueBranch, ownBranch);
  return {
    repositoryId: repository._id,
    branch,
    ...(baseRef ? { baseRef } : {}),
    ...(target && continueBranch ? { sharedBranchOf: target.branch } : {}),
    ...carriedPr({
      continueBranch,
      ownBranch,
      repositoryId: repository._id,
      reused: input.reused,
      target,
    }),
  };
};

export const delegateWork = async (
  ctx: MutationCtx,
  input: {
    /** A worker's agent key or `pr:<n>`: the work the new session builds on. */
    base?: string;
    /** Commit on the `base` worker's branch instead of a branch of its own. */
    continueBranch?: boolean;
    delegatedByKey?: string;
    repositoryId?: Id<"repositories">;
    roleSlug: string;
    summary?: string;
    task: string;
    threadId: Id<"threads">;
  }
): Promise<Delegated> => {
  const thread = await requireThreadDoc(ctx, input.threadId);
  const { fromKey, repository, role, run, task } = await checkDelegation(
    ctx,
    thread,
    input
  );
  const continueBranch = input.continueBranch === true;
  const target = await checkBase(ctx, thread, {
    base: input.base,
    continueBranch,
    repository,
    role,
    task,
  });
  const reused = await idleWorkerOf(ctx, thread._id, role);
  const key =
    reused?.agent.key ?? (await uniqueAgentKey(ctx, thread._id, role.slug));
  const ownBranch = workBranch(thread.number, key);
  const git = sessionGitFields({
    continueBranch,
    ownBranch,
    repository,
    reused: reused?.last ?? null,
    target,
  });
  const { branch, baseRef } = git;
  const harnessId = run.harnessId as Doc<"sessions">["harnessId"];
  const modelId = runModelId(harnessId, run.modelId);
  const summary = delegationSummary(input.summary, task);
  if (
    reused &&
    worksFromBase(reused.last, target, continueBranch) &&
    takesFollowUp(reused.last, {
      harnessId,
      modelId,
      repositoryId: repository?._id,
    })
  ) {
    return await delegateFollowUp(ctx, thread, {
      agent: reused.agent,
      fromKey,
      session: reused.last,
      summary,
      task,
    });
  }
  if (reused?.last) {
    await retireIdleSession(ctx, reused.last);
  }
  const now = Date.now();
  const sessionId = await ctx.db.insert("sessions", {
    organizationId: thread.organizationId,
    threadId: thread._id,
    agentKey: key,
    roleId: role._id,
    harnessId,
    modelId,
    task,
    ...git,
    state: "starting",
    driver: { kind: "agent" },
    // The requester: the member who last drove the thread (kept for
    // attribution). The session always runs on the workspace's connection
    // for its harness (runAs.ts); a retry re-reads it here.
    ...(thread.actingUserId ? { requestedByUserId: thread.actingUserId } : {}),
    costUsd: 0,
    startedAt: now,
    updatedAt: now,
  });
  const worker = {
    roleId: role._id,
    harnessId,
    modelId,
    name: agentDisplayName(role.name, key),
    roleLabel: clipLine(role.purpose, ROLE_LABEL_MAX) || role.name,
    status: "working" as const,
    activity: "Starting a session",
    activityStartedAt: now,
    delegatedByKey: fromKey,
    sessionId,
    lastActiveAt: now,
  };
  if (reused) {
    await ctx.db.patch("threadAgents", reused.agent._id, worker);
  } else {
    await ctx.db.insert("threadAgents", {
      ...worker,
      threadId: thread._id,
      organizationId: thread.organizationId,
      key,
      kind: "worker",
      orchestratorId: role.orchestratorId,
      costUsd: 0,
    });
  }
  if (repository && !thread.repositoryId) {
    await ctx.db.patch("threads", thread._id, {
      repositoryId: repository._id,
      repoFullName: repository.fullName,
    });
  }
  await insertActivity(ctx, thread, {
    type: "delegation",
    authorKey: fromKey,
    fromId: fromKey,
    toId: key,
    summary,
    task,
  });
  const switched =
    fallbackNote(run) ??
    (reused?.last ? switchNote(reused.last, { harnessId, modelId }) : null);
  if (switched) {
    await postEvent(ctx, thread, {
      actorId: key,
      kind: "status",
      text: switched,
    });
  }
  await moveToProgress(ctx, thread, fromKey);
  await ctx.scheduler.runAfter(0, internal.threadRuns.startSessionRun, {
    sessionId,
  });
  return {
    agentKey: key,
    ...(branch ? { branch } : {}),
    followUp: false,
    sessionId,
    ...(baseRef ? { baseRef } : {}),
    ...(target ? { note: baseNote(target, continueBranch) } : {}),
    ...(reused?.last?.state === "failed" ? { retry: true } : {}),
  };
};

/** New work for an idle worker whose session is open: one follow-up turn. */
const delegateFollowUp = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  input: {
    agent: Doc<"threadAgents">;
    fromKey: string;
    session: Doc<"sessions">;
    summary: string;
    task: string;
  }
): Promise<Delegated> => {
  const { agent, fromKey, session } = input;
  await insertActivity(ctx, thread, {
    type: "delegation",
    authorKey: fromKey,
    fromId: fromKey,
    toId: agent.key,
    summary: input.summary,
    task: input.task,
  });
  await ctx.db.patch("threadAgents", agent._id, { delegatedByKey: fromKey });
  const result = await forwardToSession(ctx, session, {
    authorKey: fromKey,
    text: input.task,
  });
  if (result !== "sent") {
    throw threadError(
      "conflict",
      `@${agent.key}'s session ${FORWARD_ERRORS[result]}`
    );
  }
  await moveToProgress(ctx, thread, fromKey);
  return {
    agentKey: agent.key,
    ...(session.repositoryId
      ? { branch: session.branch ?? workBranch(thread.number, agent.key) }
      : {}),
    followUp: true,
    sessionId: session._id,
  };
};

export const delegate = internalMutation({
  args: {
    threadId: v.id("threads"),
    roleSlug: v.string(),
    summary: v.optional(v.string()),
    task: v.string(),
    repositoryId: v.optional(v.id("repositories")),
    delegatedByKey: v.optional(v.string()),
    /** Plan items this task covers (threadTodos.linkTodos). */
    todoIds: v.optional(v.array(v.string())),
    /** A worker's agent key or `pr:<n>`: the work the new session builds on. */
    base: v.optional(v.string()),
    /** Commit on the `base` worker's branch instead of a branch of its own. */
    continueBranch: v.optional(v.boolean()),
  },
  returns: v.object({
    agentKey: v.string(),
    baseRef: v.optional(v.string()),
    note: v.optional(v.string()),
    branch: v.optional(v.string()),
    followUp: v.boolean(),
    retry: v.optional(v.boolean()),
    sessionId: v.id("sessions"),
    linkedTodos: v.array(v.string()),
    unknownTodos: v.array(v.string()),
    /** The worker's other plan items still in progress (reused worker). */
    stillOpenTodos: v.array(v.string()),
  }),
  handler: async (ctx, { todoIds, ...args }) => {
    const result = await delegateWork(ctx, args);
    const { linked, stillOpen, unknown } = await linkTodos(
      ctx,
      args.threadId,
      todoIds ?? [],
      { agentKey: result.agentKey, sessionId: result.sessionId }
    );
    return {
      ...result,
      linkedTodos: linked,
      unknownTodos: unknown,
      stillOpenTodos: stillOpen,
    };
  },
});

// ---- message_worker / stop_worker ---------------------------------------------------------

const FORWARD_ERRORS: Record<Exclude<ForwardResult, "sent">, string> = {
  ended: "has ended. Delegate again to start a new session.",
  "human-driving":
    "is being driven by a person right now. Wait until they hand it back.",
  "not-started": "is still starting. Wait for it to report before messaging.",
  paused:
    "was paused by a person. Ask them to start it again, or delegate the work (it goes to a new worker).",
  "remote-control":
    "is open in Claude Code (Remote Control) with a person. Ask them to end it, or delegate the work (it goes to a new worker).",
};

export const messageWorkerSession = async (
  ctx: MutationCtx,
  input: {
    agentKey: string;
    /** The worker's own step this answers (threads.ts answerApproval). */
    approvalId?: Id<"threadActivities">;
    /** A person said yes to the worker's own step (threads.ts). */
    approved?: boolean;
    fromKey?: string;
    text: string;
    threadId: Id<"threads">;
  }
) => {
  const thread = await requireThreadDoc(ctx, input.threadId);
  const agent = await requireAgent(ctx, thread._id, input.agentKey);
  if (agent.kind !== "worker") {
    throw threadError("invalid", `@${agent.key} isn't a worker.`);
  }
  const text = input.text.trim();
  if (text.length === 0 || text.length > TASK_MAX) {
    throw threadError(
      "invalid",
      `message_worker: the text must be 1-${TASK_MAX} characters.`
    );
  }
  const session = await requireAgentSession(ctx, agent);
  // A follow-up would resume a session the parking paused.
  refuseWhileParked(thread, "message_worker");
  const fromKey = await actorKeyOf(ctx, thread, input.fromKey);
  const result = await forwardToSession(ctx, session, {
    authorKey: fromKey,
    text,
    ...(input.approved ? { approved: true } : {}),
    ...(input.approvalId ? { approvalId: input.approvalId } : {}),
  });
  if (result === "paused" && session.suspendedBy) {
    const name = await memberName(
      ctx,
      thread.organizationId,
      session.suspendedBy
    );
    throw threadError(
      "conflict",
      `@${agent.key} was paused by ${name}. Ask them to start it again, or delegate the work (it goes to a new worker).`
    );
  }
  if (result === "paused") {
    // Suspended without a person (a legacy pause): a person starts it again.
    throw threadError(
      "conflict",
      `@${agent.key} is paused. Delegate the work (it goes to a new worker) or ask a person to start it again.`
    );
  }
  if (result === "remote-control" && session.remoteControl) {
    const name = await memberName(
      ctx,
      thread.organizationId,
      session.remoteControl.userId
    );
    throw threadError(
      "conflict",
      `@${agent.key} is open in Claude Code (Remote Control) with ${name}. Ask them to end it, or delegate the work (it goes to a new worker).`
    );
  }
  if (result !== "sent") {
    throw threadError(
      "conflict",
      `@${agent.key}'s session ${FORWARD_ERRORS[result]}`
    );
  }
  // The worker works again (a follow-up, or resuming one the parking paused
  // once the thread left Backlog): like delegating, the thread is in progress.
  await moveToProgress(ctx, thread, fromKey);
  await settleWorkerQuestion(ctx, thread._id, agent.key, {
    state: "answered",
    answeredBy: fromKey,
  });
  await postEvent(ctx, thread, {
    actorId: fromKey,
    kind: "routed",
    text: `passed a message to @${agent.key}`,
  });
};

export const messageWorker = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentKey: v.string(),
    text: v.string(),
    fromKey: v.optional(v.string()),
    approved: v.optional(v.boolean()),
    approvalId: v.optional(v.id("threadActivities")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await messageWorkerSession(ctx, args);
    return null;
  },
});

/** Stops a session now (state finished, agent done) and tells the runtime. */
export const stopSession = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  session: Doc<"sessions">,
  actorKey: string,
  /** False when the whole thread closes: nobody is woken per worker. */
  wakeOwnerOnHumanStop = true,
  /** The timeline event; default "stopped @x's session". */
  eventText = `stopped @${session.agentKey}'s session`
) => {
  if (isTerminalSession(session.state)) {
    return;
  }
  const now = Date.now();
  await ctx.db.patch("sessions", session._id, {
    state: "finished",
    endReason: "stopped",
    updatedAt: now,
    endedAt: now,
  });
  const agent = await sessionAgent(ctx, session);
  // A worker that really errored keeps showing it (like a runtime stop).
  if (agent && agent.status !== "error") {
    await setAgentStatus(ctx, agent, "done", "Stopped");
  }
  await settleWorkerQuestion(ctx, thread._id, session.agentKey, {
    state: "closed",
  });
  if (session.runnerName && session.runAsUserId) {
    await ctx.scheduler.runAfter(0, internal.threadRuns.stopRun, {
      sessionId: session._id,
    });
  }
  await postEvent(ctx, thread, {
    actorId: actorKey,
    kind: "recalled",
    text: eventText,
  });
  if (wakeOwnerOnHumanStop && actorKey.startsWith(USER_KEY_PREFIX)) {
    await afterHumanStop(ctx, thread._id, session.agentKey);
  }
};

const USER_KEY_PREFIX = "user:";

/**
 * A person stopped a worker: the lead's line must not keep "Waiting on
 * @worker" (settled now unless its turn runs), and the lead (or the
 * specialist that owns the worker) is woken to say one short line, move
 * the thread's status when nothing else runs, or wait.
 */
const afterHumanStop = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  workerKey: string
) => {
  const thread = await requireThreadDoc(ctx, threadId);
  const agents = await threadAgents(ctx, threadId);
  const stillRunning = agents.some(
    (agent) =>
      agent.key !== workerKey &&
      (agent.kind === "worker" || isSpecialistAgent(agent, thread)) &&
      agent.status === "working"
  );
  if (!(await leadTurnState(ctx, thread)).running) {
    await settleLead(ctx, thread);
  }
  await wakeOwner(ctx, threadId, workerKey, {
    kind: "worker-stopped",
    text: stillRunning
      ? `A person stopped @${workerKey}'s session. Don't restart it unless they ask; say one short line if useful, or wait.`
      : `A person stopped @${workerKey}'s session and nothing else is running. Don't restart it unless they ask. If the work is over or paused, move the thread with set_status (e.g. backlog, done or cancelled); otherwise say one short line or wait.`,
  });
};

export const stopWorker = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentKey: v.string(),
    actorKey: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, agentKey, actorKey }) => {
    const thread = await requireThreadDoc(ctx, threadId);
    const agent = await requireAgent(ctx, threadId, agentKey);
    const session = await requireAgentSession(ctx, agent);
    await stopSession(
      ctx,
      thread,
      session,
      await actorKeyOf(ctx, thread, actorKey)
    );
    return null;
  },
});

/** The agent's line for a worker paused by parking its thread. */
export const PARKED_ACTIVITY = "Paused (thread in Backlog)";
/** Same, when the parking cut a turn short (it needs a follow-up to go on). */
export const PARKED_MID_TURN_ACTIVITY = "Paused mid-turn (thread in Backlog)";

/**
 * Parks one agent-driven worker session with the suspend mechanism
 * (sessions.suspend): the runtime kills a running turn, saves the workspace
 * and CLI conversation and frees the container. `parked` (not `manual`), so
 * once the thread leaves Backlog a follow-up (message_worker, or delegating
 * to the role again) resumes it. A session that never reached the runtime
 * can't be saved away: it is stopped instead. Returns what happened.
 */
const parkSession = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  session: Doc<"sessions">,
  actorKey: string
): Promise<"paused" | "stopped"> => {
  if (!(session.runnerName && session.runAsUserId)) {
    await stopSession(
      ctx,
      thread,
      session,
      actorKey,
      false,
      `stopped @${session.agentKey}'s session: it hadn't started yet, so it couldn't be paused`
    );
    return "stopped";
  }
  const midTurn = session.state === "running";
  const now = Date.now();
  await ctx.db.patch("sessions", session._id, {
    state: "suspended",
    suspendedAt: now,
    suspendReason: "parked",
    suspendedBy: undefined,
    updatedAt: now,
  });
  const agent = await sessionAgent(ctx, session);
  if (agent) {
    await setAgentStatus(
      ctx,
      agent,
      "paused",
      midTurn ? PARKED_MID_TURN_ACTIVITY : PARKED_ACTIVITY
    );
  }
  await ctx.scheduler.runAfter(0, internal.threadRuns.suspendRun, {
    sessionId: session._id,
  });
  await postEvent(ctx, thread, {
    actorId: actorKey,
    kind: "status",
    text: midTurn
      ? `paused @${session.agentKey}'s session mid-turn (workspace saved)`
      : `paused @${session.agentKey}'s session (workspace saved)`,
  });
  return "paused";
};

/**
 * Whether parking leaves the session alone: a person drives it (or has its
 * conversation open in Claude Code), or it is already saved away. A
 * person's pause stays theirs; an idle-suspended
 * one is resumed by the next follow-up like a parked one.
 */
const keepsRunningWhenParked = (session: Doc<"sessions">) =>
  session.driver.kind !== "agent" ||
  isRemoteControlLive(session) ||
  session.state === "suspended";

export interface HaltedWork {
  /** Workers whose sessions were saved away (resumable). */
  paused: string[];
  /** Workers whose sessions ended. */
  stopped: string[];
}

/**
 * Halts a thread's work, shared by closing and parking (the orchestrator's
 * set_status and a person's move, threads.moveThreadStatus):
 * - `stop` (closed: done / failed / cancelled): every agent-driven worker
 *   session that hasn't ended is stopped (`stopped`, its agent `done`),
 *   suspended ones too, so nothing is left to resume. Reopening later
 *   starts fresh work as usual.
 * - `pause` (parked in Backlog): every live agent-driven worker session is
 *   suspended as `parked` (parkSession), resumable once the thread leaves
 *   Backlog; one that hadn't reached the runtime yet is stopped instead.
 * Sessions a person drives are left to them either way. Then the
 * orchestrators go quiet (quietOrchestrators): with `dropWakes` their
 * queued events are dropped, and every one not mid-turn is settled. A turn
 * still running can't start work again (closedDuringTurn /
 * refuseWhileParked).
 */
export const haltThreadWork = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  actorKey: string,
  mode: "pause" | "stop",
  dropWakes: boolean
): Promise<HaltedWork> => {
  const thread = await requireThreadDoc(ctx, threadId);
  const halted: HaltedWork = { paused: [], stopped: [] };
  for (const agent of await threadAgents(ctx, threadId)) {
    const session =
      agent.kind === "worker" && agent.sessionId
        ? // biome-ignore lint/performance/noAwaitInLoops: few workers, halted in order.
          await ctx.db.get("sessions", agent.sessionId)
        : null;
    if (
      !session ||
      isTerminalSession(session.state) ||
      session.driver.kind !== "agent"
    ) {
      continue;
    }
    if (mode === "stop") {
      await stopSession(ctx, thread, session, actorKey, false);
      halted.stopped.push(agent.key);
      continue;
    }
    if (keepsRunningWhenParked(session)) {
      continue;
    }
    const result = await parkSession(ctx, thread, session, actorKey);
    halted[result].push(agent.key);
  }
  await quietOrchestrators(ctx, threadId, dropWakes);
  return halted;
};

/**
 * The thread's workers its parking paused that are still saved away, for
 * the wake when it leaves Backlog: "@fixer (mid-turn)", "@reviewer".
 */
export const parkedWorkers = async (
  ctx: MutationCtx,
  threadId: Id<"threads">
): Promise<string[]> => {
  const parked: string[] = [];
  for (const agent of await threadAgents(ctx, threadId)) {
    const session =
      agent.kind === "worker" && agent.sessionId
        ? // biome-ignore lint/performance/noAwaitInLoops: few workers.
          await ctx.db.get("sessions", agent.sessionId)
        : null;
    if (session?.state !== "suspended" || session.suspendReason !== "parked") {
      continue;
    }
    parked.push(
      agent.activity === PARKED_MID_TURN_ACTIVITY
        ? `@${agent.key} (mid-turn)`
        : `@${agent.key}`
    );
  }
  return parked;
};

// ---- request_approval / set_status ----------------------------------------------------------

/** Trims a purpose's names (no `@`); throws when a required one is empty. */
const normalizePurpose = (purpose: ApprovalPurpose): ApprovalPurpose => {
  switch (purpose.kind) {
    case "update_role": {
      const role = purpose.role.trim();
      if (!role) {
        throw threadError(
          "invalid",
          "request_approval: an update_role purpose needs the role slug."
        );
      }
      return {
        kind: "update_role",
        role,
        ...(purpose.harness?.trim() ? { harness: purpose.harness.trim() } : {}),
        ...(purpose.model?.trim() ? { model: purpose.model.trim() } : {}),
      };
    }
    case "open_pr":
    case "mark_ready": {
      const agent = purpose.agent.trim().replace(LEADING_AT_SIGN, "");
      if (!agent) {
        throw threadError(
          "invalid",
          `request_approval: a ${purpose.kind} purpose needs the worker's handle.`
        );
      }
      return { kind: purpose.kind, agent };
    }
    // [orchestrator MCP] MCP write calls and merges (orchestratorMcp.ts,
    // orchestratorMerge.ts).
    case "mcp_write": {
      const tool = purpose.tool.trim();
      if (!tool) {
        throw threadError(
          "invalid",
          "request_approval: an mcp_write purpose needs the tool name."
        );
      }
      return { kind: "mcp_write", tool };
    }
    case "file_move":
      return { kind: "file_move" };
    case "merge": {
      const agent = purpose.agent.trim().replace(LEADING_AT_SIGN, "");
      if (!agent) {
        throw threadError(
          "invalid",
          "request_approval: a merge purpose needs the worker's handle."
        );
      }
      return {
        kind: "merge",
        agent,
        ...(purpose.overrideCi ? { overrideCi: true } : {}),
      };
    }
    case "step": {
      const agent = purpose.agent.trim().replace(LEADING_AT_SIGN, "");
      if (!agent) {
        throw threadError(
          "invalid",
          "request_approval: a step purpose needs the worker's handle."
        );
      }
      return { kind: "step", agent };
    }
    // [handoff tools] filed by handoff_call with a server-computed preview.
    case "workspace_change":
      return purpose;
    // Filed with its draft by customerInbox.ts, never from model input.
    case "customer_reply":
      return purpose;
    default:
      return { kind: "delegate" };
  }
};

const MAX_PENDING_APPROVALS_READ = 20;

/**
 * Files an approval request at the end of the timeline. Whatever the same
 * asker still has pending is superseded first (state `superseded`, pointing
 * at the new row, its inbox rows resolved): an unanswered card far up the
 * timeline never blocks the asker, and the only open ask is the newest one
 * where people are (asking the same thing again re-surfaces it there).
 * Askers file at most one approval per turn, so older pending ones are
 * always from an earlier turn. Refused in Never ask mode (approvals are
 * off) unless it's a `workspace_change`, which always asks a person.
 */
/** The worker a PR-scoped purpose (open_pr, mark_ready, merge) is about. */
const prScopedAgent = (purpose: ApprovalPurpose | undefined) => {
  if (
    purpose?.kind === "open_pr" ||
    purpose?.kind === "mark_ready" ||
    purpose?.kind === "merge"
  ) {
    return purpose.agent.trim().replace(LEADING_AT_SIGN, "");
  }
  return null;
};

/** The worker's latest known PR head ("" when not known yet). */
const workerHeadSha = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  agentKey: string
): Promise<string> => {
  const agent = await findAgent(ctx, threadId, agentKey);
  const session = agent?.sessionId
    ? await ctx.db.get("sessions", agent.sessionId)
    : null;
  return session?.ci?.headSha ?? "";
};

/**
 * A pending request with the same PR-scoped purpose (kind and worker,
 * whoever asked) filed for the same PR head, if any: asking again returns
 * it instead of a second card.
 */
const pendingForHead = async (
  ctx: MutationCtx,
  rows: readonly Doc<"threadActivities">[],
  purpose: ApprovalPurpose,
  agentKey: string,
  headSha: string
): Promise<Id<"threadActivities"> | null> => {
  for (const row of rows) {
    const same =
      row.type === "approval" &&
      row.state === "pending" &&
      row.purpose?.kind === purpose.kind &&
      prScopedAgent(row.purpose) === agentKey;
    if (!same) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: a few pending rows, newest first.
    const head = await ctx.db
      .query("approvalHeads")
      .withIndex("by_activityId", (q) => q.eq("activityId", row._id))
      .first();
    if (head?.headSha === headSha) {
      return row._id;
    }
  }
  return null;
};

export const requestApproval = internalMutation({
  args: {
    threadId: v.id("threads"),
    question: v.string(),
    detail: v.string(),
    authorKey: v.optional(v.string()),
    purpose: v.optional(approvalPurposeValidator),
    /** `workspace_change`: the server-computed diff the card shows. */
    change: v.optional(approvalChangeValidator),
    /** Whether the person can take it back afterwards (the agent's word). */
    canUndo: v.optional(v.boolean()),
    /** The Ask me first line that made the agent ask. */
    askFirst: v.optional(v.string()),
  },
  returns: v.object({
    activityId: v.id("threadActivities"),
    /** Older pending requests of this asker it replaced. */
    superseded: v.number(),
    /** A pending request for the same purpose and PR head already existed. */
    existing: v.optional(v.boolean()),
  }),
  handler: async (
    ctx,
    {
      threadId,
      question,
      detail,
      authorKey,
      purpose,
      change,
      canUndo,
      askFirst,
    }
  ) => {
    const thread = await requireThreadDoc(ctx, threadId);
    // A Done/Cancelled thread needs nobody: an ask racing the close is refused.
    if (thread.status === "done" || thread.status === "cancelled") {
      throw threadError(
        "invalid",
        "request_approval: the thread is closed. Move it back to In progress (set_status) first if work remains."
      );
    }
    const trimmed = question.trim();
    if (trimmed.length === 0 || trimmed.length > NOTE_MAX) {
      throw threadError(
        "invalid",
        `request_approval: the question must be 1-${NOTE_MAX} characters.`
      );
    }
    // Never ask mode sits on top of every approval rule: only workspace
    // changes and merges (the merge gate asks a person for risky or red-base
    // merges in every mode, orchestratorMerge.ts) still file one.
    // A reply to a customer asks a person in every mode too: the send gate
    // has no other way through (customerInboxModel.sendGate).
    if (
      purpose?.kind !== "workspace_change" &&
      purpose?.kind !== "merge" &&
      purpose?.kind !== "customer_reply" &&
      approvalsOff(await threadPermissionOf(ctx, thread))
    ) {
      throw threadError("forbidden", BYPASS_APPROVAL_REFUSAL);
    }
    const author = await actorKeyOf(ctx, thread, authorKey);
    const normalized = purpose ? normalizePurpose(purpose) : undefined;
    const recent = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", thread._id).eq("type", "approval")
      )
      .order("desc")
      .take(MAX_PENDING_APPROVALS_READ);
    const prAgent = prScopedAgent(normalized);
    const headSha =
      normalized && prAgent
        ? await workerHeadSha(ctx, thread._id, prAgent)
        : null;
    if (normalized && prAgent && headSha !== null) {
      const existing = await pendingForHead(
        ctx,
        recent,
        normalized,
        prAgent,
        headSha
      );
      if (existing) {
        return { activityId: existing, superseded: 0, existing: true };
      }
    }
    // Replies to customers wait side by side (one per conversation; a new
    // draft replaces its own conversation's, customerInbox.ts): they never
    // supersede, or get superseded by, the asker's other asks.
    const pending = recent.filter(
      (row) =>
        row.type === "approval" &&
        row.state === "pending" &&
        row.authorId === author &&
        row.purpose?.kind !== "customer_reply" &&
        normalized?.kind !== "customer_reply"
    );
    const id = await insertActivity(ctx, thread, {
      type: "approval",
      authorKey: author,
      authorId: author,
      question: trimmed,
      detail: detail.trim().slice(0, REASON_MAX),
      state: "pending",
      ...(normalized ? { purpose: normalized } : {}),
      ...(change ? { change } : {}),
      ...(canUndo === undefined ? {} : { canUndo }),
      ...(askFirst?.trim()
        ? { askFirst: clipLine(askFirst, ASK_FIRST_ITEM_MAX) }
        : {}),
    });
    if (headSha !== null) {
      await ctx.db.insert("approvalHeads", {
        threadId: thread._id,
        activityId: id,
        headSha,
      });
    }
    const now = Date.now();
    for (const row of pending) {
      // biome-ignore lint/performance/noAwaitInLoops: few pending asks per asker.
      await ctx.db.patch("threadActivities", row._id, {
        state: "superseded",
        resolvedAt: now,
        supersededBy: id,
      });
      await resolveInboxApproval(ctx, row._id, author);
    }
    await ctx.db.patch("threads", thread._id, { attention: "needs-you" });
    const agent = await findAgent(ctx, thread._id, author);
    if (agent) {
      await setAgentStatus(ctx, agent, "needs-you", "Waiting for approval");
      await clearAgentLive(ctx, thread._id, agent.key);
    }
    return { activityId: id, superseded: pending.length };
  },
});

/** Marks an approval used by the gated action it unlocked (one yes, one action). */
export const consumeApproval = internalMutation({
  args: { activityId: v.id("threadActivities") },
  returns: v.null(),
  handler: async (ctx, { activityId }) => {
    const row = await ctx.db.get("threadActivities", activityId);
    if (row?.type === "approval" && row.consumedAt === undefined) {
      await ctx.db.patch("threadActivities", activityId, {
        consumedAt: Date.now(),
      });
    }
    return null;
  },
});

// ---- note_decision ------------------------------------------------------------------

const DECISION_KEY = /^[a-z][a-z0-9_]*$/u;
/** Check names one decision may waive. */
const MAX_DECISION_CHECKS = 20;

/**
 * Records a standing decision on the thread (one per key, newest last):
 * the orchestrator's context lists them under "Decisions so far" every
 * turn. An empty text removes the key.
 */
export const noteDecision = internalMutation({
  args: {
    threadId: v.id("threads"),
    key: v.string(),
    text: v.string(),
    byKey: v.optional(v.string()),
    /** Exact CI check names the decision waives (`ci_scope`, merge gate). */
    checks: v.optional(v.array(v.string())),
  },
  returns: v.object({ decisions: v.number() }),
  handler: async (ctx, { threadId, key, text, byKey, checks }) => {
    const thread = await requireThreadDoc(ctx, threadId);
    const name = key.trim().toLowerCase();
    if (name.length > DECISION_KEY_MAX || !DECISION_KEY.test(name)) {
      throw threadError(
        "invalid",
        `note_decision: key must be snake_case, at most ${DECISION_KEY_MAX} characters (e.g. "ci_scope").`
      );
    }
    const body = text.trim().replace(WHITESPACE_RUN, " ");
    if (body.length > DECISION_TEXT_MAX) {
      throw threadError(
        "invalid",
        `note_decision: text must be at most ${DECISION_TEXT_MAX} characters.`
      );
    }
    const others = (thread.decisions ?? []).filter((row) => row.key !== name);
    const names = [
      ...new Set(
        (checks ?? [])
          .map((check) => check.trim())
          .filter((check) => check.length > 0)
      ),
    ].slice(0, MAX_DECISION_CHECKS);
    const next: ThreadDecision[] = body
      ? [
          ...others,
          {
            key: name,
            text: body,
            byKey: await actorKeyOf(ctx, thread, byKey),
            at: Date.now(),
            ...(names.length > 0 ? { checks: names } : {}),
          },
        ]
      : others;
    await ctx.db.patch("threads", thread._id, {
      decisions: next.slice(-MAX_DECISIONS),
    });
    return { decisions: Math.min(next.length, MAX_DECISIONS) };
  },
});

// ---- workspace_change outcome -----------------------------------------------------------

/** Tools whose approved change gets a "Team created" card. */
const TEAM_CARD_TOOLS = new Set(["roles_create", "roles_create_many"]);

const namesOfNewRoles = (tool: string, input: unknown): string[] => {
  const record =
    input && typeof input === "object"
      ? (input as Record<string, unknown>)
      : {};
  if (tool === "roles_create") {
    return typeof record.name === "string" ? [record.name] : [];
  }
  const roles = Array.isArray(record.roles) ? record.roles : [];
  return roles
    .map((role) =>
      role && typeof role === "object"
        ? (role as Record<string, unknown>).name
        : undefined
    )
    .filter((name): name is string => typeof name === "string");
};

/** Newest first, one role per name. */
const newestByName = (roles: readonly Doc<"agentRoles">[]) => {
  const seen = new Set<string>();
  return [...roles]
    .sort((a, b) => b._creationTime - a._creationTime)
    .filter((role) => {
      const key = role.name.toLowerCase();
      const fresh = !seen.has(key);
      seen.add(key);
      return fresh;
    });
};

/**
 * The team and the agents an approved role proposal just made, for the
 * `team-created` card (null when they can't be found).
 */
const teamCardOf = async (
  ctx: MutationCtx,
  organizationId: string,
  tool: string,
  input: unknown
): Promise<TeamCard | null> => {
  if (!TEAM_CARD_TOOLS.has(tool)) {
    return null;
  }
  const names = new Set(
    namesOfNewRoles(tool, input).map((name) => name.toLowerCase())
  );
  const roles = newestByName(
    (await activeRoles(ctx, organizationId)).filter((role) =>
      names.has(role.name.toLowerCase())
    )
  );
  const teamId = roles[0]?.orchestratorId;
  const team = teamId ? await ctx.db.get("orchestrators", teamId) : null;
  if (!team) {
    return null;
  }
  const agents = roles
    .filter((role) => role.orchestratorId === team._id)
    .reverse()
    .map((role) => ({
      name: role.name,
      slug: role.slug,
      purpose: role.purpose,
    }));
  const onTeam = (await teamRoles(ctx, team._id)).length;
  return {
    name: team.name,
    slug: team.slug,
    isNew: onTeam <= agents.length && agents.length > 1,
    agents,
  };
};

/** "set up the Marketing team with 3 agents", "added Poster Designer to …". */
const teamCardText = (card: TeamCard, approverName?: string): string => {
  const count = card.agents.length;
  const agents =
    count === 1 ? (card.agents[0]?.name ?? "1 agent") : `${count} agents`;
  const what = card.isNew
    ? `set up the ${card.name} team with ${agents}`
    : `added ${agents} to the ${card.name} team`;
  return approverName ? `${what} (approved by ${approverName})` : what;
};

/** The card in the task and, for a task started from a chat, in that chat. */
const postTeamCard = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  actorId: string,
  card: TeamCard,
  approverName?: string
): Promise<void> => {
  const text = teamCardText(card, approverName);
  await postEvent(ctx, thread, {
    actorId,
    kind: "team-created",
    text,
    team: card,
  });
  if (!thread.parentChatId || isChatThread(thread)) {
    return;
  }
  const chat = await ctx.db.get("threads", thread.parentChatId);
  if (chat && isChatThread(chat)) {
    await postEvent(ctx, chat, { kind: "team-created", text, team: card });
  }
};

/**
 * After an approved `workspace_change` ran (orchestratorHandoff.applyApproved):
 * consumes the approval, posts one compact event and wakes the orchestrator
 * that asked with the outcome. Runs once per approval.
 */
export const finishWorkspaceChange = internalMutation({
  args: {
    activityId: v.id("threadActivities"),
    outcome: v.union(
      v.literal("applied"),
      v.literal("conflict"),
      v.literal("refused"),
      v.literal("failed")
    ),
    /** One short sentence for the orchestrator (the tool error, or the result). */
    message: v.string(),
    approverName: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { activityId, outcome, message, approverName }) => {
    const row = await ctx.db.get("threadActivities", activityId);
    if (
      row?.type !== "approval" ||
      row.purpose?.kind !== "workspace_change" ||
      row.consumedAt !== undefined
    ) {
      return null;
    }
    const thread = await requireThreadDoc(ctx, row.threadId);
    await ctx.db.patch("threadActivities", activityId, {
      consumedAt: Date.now(),
    });
    const { summary } = row.purpose;
    const what = `${summary.charAt(0).toLowerCase()}${summary.slice(1)}`;
    const eventText: Record<typeof outcome, string> = {
      applied: `${clipLine(what, NOTE_MAX - 40)} (approved by ${approverName})`,
      conflict: `couldn't apply "${clipLine(summary, NOTE_MAX - 80)}": it changed since it was approved, so nothing changed`,
      refused: `couldn't apply "${clipLine(summary, NOTE_MAX - 80)}": ${clipLine(message, 120)}`,
      failed: `couldn't apply "${clipLine(summary, NOTE_MAX - 80)}": ${clipLine(message, 120)}`,
    };
    // Some tools post their own event (a thread override); one is enough.
    const latestEvent = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q
          .eq("threadId", thread._id)
          .eq("type", "event")
          .gte("at", row.resolvedAt ?? row.at)
      )
      .order("desc")
      .first();
    const toolPosted =
      outcome === "applied" &&
      latestEvent?.type === "event" &&
      latestEvent.actorId === row.authorId;
    const card =
      outcome === "applied" && row.purpose?.kind === "workspace_change"
        ? await teamCardOf(
            ctx,
            row.organizationId,
            row.purpose.tool,
            row.purpose.input
          )
        : null;
    if (card) {
      await postTeamCard(ctx, thread, row.authorId, card, approverName);
    } else if (!toolPosted) {
      await postEvent(ctx, thread, {
        actorId: row.authorId,
        kind: outcome === "applied" ? "status" : "escalated",
        text: eventText[outcome],
      });
    }
    const wakeText: Record<typeof outcome, string> = {
      applied: `${approverName} approved and it was applied: ${summary}. ${message}`,
      conflict: `${approverName} approved "${summary}", but it changed since the preview, so nothing was applied. Preview again and ask for a new approval if it's still needed.`,
      refused: `${approverName} approved "${summary}", but it was refused: ${message}`,
      failed: `${approverName} approved "${summary}", but applying it failed: ${message}`,
    };
    const asker = await findAgent(ctx, thread._id, row.authorId);
    await wakeOrchestrator(ctx, thread._id, {
      agentKey: isSpecialistAgent(asker, thread) ? asker.key : undefined,
      kind: "approval",
      text: wakeText[outcome],
      payload: { activityId, approved: true },
    });
    return null;
  },
});

const MAX_CANCEL_PRS = 20;

/**
 * Cancelling: each worker's draft PR is closed on GitHub (an internal
 * action; failures are logged there). Returns the numbers of PRs that
 * stay open (ready for review): a person decides about those.
 */
const closeDraftPrsOfCancelled = async (
  ctx: MutationCtx,
  thread: Doc<"threads">
): Promise<number[]> => {
  const cards = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "pr")
    )
    .order("desc")
    .take(MAX_CANCEL_PRS);
  const stateOf = new Map<number, string>();
  for (const card of cards) {
    if (card.type === "pr" && !stateOf.has(card.number)) {
      stateOf.set(card.number, card.state);
    }
  }
  const stillOpen: number[] = [];
  for (const agent of await threadAgents(ctx, thread._id)) {
    const session = agent.sessionId
      ? // biome-ignore lint/performance/noAwaitInLoops: few workers, read in order.
        await ctx.db.get("sessions", agent.sessionId)
      : null;
    if (!session || session.prNumber === undefined) {
      continue;
    }
    const cardState = stateOf.get(session.prNumber);
    if (cardState === "draft") {
      await ctx.scheduler.runAfter(
        0,
        internal.orchestratorGitTools.closeCancelledPullRequest,
        { sessionId: session._id, threadKey: threadKey(thread.number) }
      );
    } else if (cardState === "open") {
      stillOpen.push(session.prNumber);
    }
  }
  return stillOpen;
};

/** Hand-offs one task's cancel reaches at most (MAX_OPEN_AGENT_HANDOFFS, with room). */
const CANCEL_HANDOFFS_MAX = 20;

/**
 * A cancelled task's open hand-offs (handoff_to_agent): each team's task it
 * opened is cancelled the way a person closing it is (workers stopped,
 * queued turns dropped, plan items cancelled), which settles the hand-off
 * and goes on down the chain. Without this, the teams it handed work to
 * kept working, and spending, for a task nobody wanted any more.
 */
const cancelHandedOnWork = async (
  ctx: MutationCtx,
  source: Doc<"threads">
): Promise<void> => {
  const open = (
    await ctx.db
      .query("agentHandoffs")
      .withIndex("by_fromThreadId_and_createdAt", (q) =>
        q.eq("fromThreadId", source._id)
      )
      .take(CANCEL_HANDOFFS_MAX)
  ).filter((row) => row.status === "working");
  for (const row of open) {
    // biome-ignore lint/performance/noAwaitInLoops: few per task, in order.
    const target = await ctx.db.get("threads", row.toThreadId);
    if (!target || CLOSED_THREAD_STATUSES.has(target.status)) {
      continue;
    }
    const actor = await leadKey(ctx, target);
    await postEvent(ctx, target, {
      actorId: actor,
      kind: "status",
      text: `stopped this: ${threadKey(source.number)}, which handed it over, was cancelled`,
    });
    await setThreadStatus(ctx, target, "cancelled", actor);
    await settleTodosOnClose(ctx, target._id, "cancelled");
    await haltThreadWork(ctx, target._id, actor, "stop", true);
  }
};

/**
 * Sets the thread's status with a `status` event (no-op when unchanged).
 * Closing it stamps `closedAt`; reopening clears it.
 */
export const setThreadStatus = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  status: ThreadStatus,
  actorKey: string | undefined
) => {
  if (thread.status === status) {
    return false;
  }
  // Leaving backlog ends its scheduled start (cancels the job).
  await clearScheduleOnLeavingBacklog(ctx, thread, status);
  // Done/Cancelled: nothing waits on a person any more (threadAttention.ts).
  const finished = status === "done" || status === "cancelled";
  await ctx.db.patch("threads", thread._id, {
    status,
    closedAt: CLOSED_THREAD_STATUSES.has(status) ? Date.now() : undefined,
    ...(finished ? { attention: "none" as const } : {}),
  });
  const openPrs =
    status === "cancelled" ? await closeDraftPrsOfCancelled(ctx, thread) : [];
  const stillOpen = openPrs
    .map((number) => ` PR #${number} is still open on GitHub.`)
    .join("");
  await postEvent(ctx, thread, {
    actorId: actorKey,
    kind: "status",
    text: `moved the thread to ${THREAD_STATUS_LABELS[status]}${stillOpen ? "." : ""}${stillOpen}`,
  });
  await notifyThreadStatus(ctx, thread._id, status, actorKey); // inbox: resolve on close
  // A task another team handed over closed before its agent reported.
  if (CLOSED_THREAD_STATUSES.has(status)) {
    await settleFromThreadClosed(ctx, { ...thread, status }, status);
  }
  // The work it handed to other teams was for it: that stops too.
  if (status === "cancelled") {
    await cancelHandedOnWork(ctx, thread);
  }
  if (status === "done") {
    await followSignalStatus(ctx, thread, "resolved");
  }
  // Learn from it (orchestratorReflection.ts), once it settles.
  if (status === "done" || status === "failed") {
    await scheduleReflection(ctx, thread);
    // A task started from a chat tells the chat how it ended.
    await reportTaskToChat(ctx, { ...thread, status }, status);
    // "When a task finishes" routines (routineEvents.ts).
    await emitTaskFinished(
      ctx,
      { ...thread, status },
      status,
      threadKey(thread.number)
    );
  }
  return true;
};

/**
 * The status gate before done: no agent whose latest report says the work
 * isn't ready, no open plan items. Throws a conflict to act on.
 */
const assertDoneAllowed = async (
  ctx: MutationCtx,
  thread: Doc<"threads">
): Promise<void> => {
  // The status gate: never "done" while an agent says it isn't ready.
  const reviewers = await taskReviewIssues(ctx, thread._id);
  if (reviewers.length > 0) {
    throw threadError(
      "conflict",
      `set_status refused: ${reviewers.map((key) => `@${key}`).join(", ")} still reported issues (its latest report says not ready: something to fix, or steps instead of the result). Have it finished, then have the same role report again with ready, before set_status done. Don't tell the person it isn't ready; their card shows Working meanwhile.`
    );
  }
  const open = await openTodoIds(ctx, thread._id);
  if (open.length > 0) {
    const one = open.length === 1;
    throw threadError(
      "conflict",
      `${one ? "Plan item" : "Plan items"} ${open.join(", ")} ${one ? "is" : "are"} still open: mark ${one ? "it" : "them"} done or cancelled first.`
    );
  }
};

export const setStatus = internalMutation({
  args: {
    threadId: v.id("threads"),
    status: threadStatusValidator,
    note: v.optional(v.string()),
    actorKey: v.optional(v.string()),
  },
  /**
   * Closing stops the workers, parking in Backlog pauses them
   * (haltThreadWork); their keys.
   */
  returns: v.object({
    stoppedWorkers: v.array(v.string()),
    pausedWorkers: v.array(v.string()),
  }),
  handler: async (ctx, { threadId, status, note, actorKey }) => {
    const thread = await requireThreadDoc(ctx, threadId);
    if (
      isParkedThread(thread) &&
      status !== "backlog" &&
      !CLOSED_THREAD_STATUSES.has(status)
    ) {
      // Parked (during this turn, or a parked turn answering a person):
      // only a person takes it out of Backlog (start_thread on their ask).
      throw threadError(
        "conflict",
        "set_status refused: the thread is parked in Backlog and its work is paused. Only a person moves it out of Backlog; you'll be woken then. If a person asked you in this conversation to start it, call start_thread. Otherwise say one short line or wait."
      );
    }
    if (status === "done") {
      await assertDoneAllowed(ctx, thread);
    }
    const actor = await actorKeyOf(ctx, thread, actorKey);
    if (note?.trim()) {
      await postAgentMessage(ctx, threadId, note, actor);
    }
    const changed = await setThreadStatus(ctx, thread, status, actor);
    await settleTodosOnClose(ctx, threadId, status);
    // Its own turn is running: events that arrive meanwhile stay queued
    // (while parked, until a person moves it out of Backlog).
    const none: HaltedWork = { paused: [], stopped: [] };
    let halted = none;
    if (CLOSED_THREAD_STATUSES.has(status)) {
      halted = await haltThreadWork(ctx, threadId, actor, "stop", false);
    } else if (changed && status === "backlog") {
      halted = await haltThreadWork(ctx, threadId, actor, "pause", false);
    }
    return { stoppedWorkers: halted.stopped, pausedWorkers: halted.paused };
  },
});

// ---- hand_off --------------------------------------------------------------------------------

/** Whether `orchestrator` is a specialist of the workspace that takes hand-offs. */
export const takesHandoffs = (
  orchestrator: Doc<"orchestrators"> | null,
  organizationId: string
): orchestrator is Doc<"orchestrators"> =>
  orchestrator !== null &&
  orchestrator.organizationId === organizationId &&
  orchestrator.archivedAt === undefined &&
  !orchestrator.isLead &&
  orchestrator.acceptsHandoffs;

export interface HandOffInput {
  /** Who hands it off: an orchestrator agent key or `user:<userId>`. */
  fromKey: string;
  /** How the specialist's wake text names the sender (default `@fromKey`). */
  fromName?: string;
  /** Thread-level model / effort for a specialist joining now. */
  model?: OrchestratorModelChoice;
  reason: string;
  summary?: string;
  task: string;
}

/**
 * Hands the thread to `specialist`: its orchestrator agent joins (or is
 * reused), a `handoff` card, and the specialist wakes for its own turn. The
 * lead isn't woken. Shared by the `hand_off` tool and `threads.create`.
 */
export const handOffToSpecialist = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  specialist: Doc<"orchestrators">,
  input: HandOffInput
): Promise<string> => {
  const task = input.task.trim();
  if (task.length === 0 || task.length > TASK_MAX) {
    throw threadError(
      "invalid",
      `hand_off: the task must be 1-${TASK_MAX} characters.`
    );
  }
  const reason = input.reason.trim().slice(0, REASON_MAX);
  const { fromKey } = input;
  const agents = await threadAgents(ctx, thread._id);
  const existing = agents.find(
    (agent) =>
      agent.kind === "orchestrator" && agent.orchestratorId === specialist._id
  );
  const key =
    existing?.key ?? (await uniqueAgentKey(ctx, thread._id, specialist.slug));
  const now = Date.now();
  if (existing) {
    await setAgentStatus(ctx, existing, "working", "Picking up the hand-off");
    await ctx.db.patch("threadAgents", existing._id, {
      delegatedByKey: fromKey,
      // New work (or the answer to its question): nothing left to ask.
      pendingAsk: undefined,
    });
  } else {
    await ctx.db.insert("threadAgents", {
      threadId: thread._id,
      organizationId: thread.organizationId,
      key,
      kind: "orchestrator",
      orchestratorId: specialist._id,
      ...orchestratorModelFields(specialist.modelId, input.model),
      name: agentDisplayName(specialist.name, key),
      roleLabel: "Team lead",
      status: "working",
      activity: "Picking up the hand-off",
      activityStartedAt: now,
      costUsd: 0,
      delegatedByKey: fromKey,
      lastActiveAt: now,
    });
  }
  const handoffId = await insertActivity(ctx, thread, {
    type: "handoff",
    authorKey: fromKey,
    fromId: fromKey,
    toId: key,
    summary: delegationSummary(input.summary, task),
    task,
    reason,
    scope: specialist.scope,
  });
  // Recall policy `stalled` (checked when it fires, so a later change counts).
  await ctx.scheduler.runAfter(
    STALLED_HANDOFF_MS,
    internal.threadOps.checkStalledHandoff,
    { threadId: thread._id, agentKey: key, handoffId }
  );
  // The specialist takes its own turn; the lead isn't woken again.
  await wakeOrchestrator(ctx, thread._id, {
    agentKey: key,
    kind: "handoff",
    text: `${input.fromName ?? `@${fromKey}`} handed you this (why: ${reason}): ${task}`,
    payload: { orchestratorId: specialist._id, fromKey },
  });
  return key;
};

export const handOff = internalMutation({
  args: {
    threadId: v.id("threads"),
    orchestratorSlug: v.string(),
    summary: v.optional(v.string()),
    task: v.string(),
    reason: v.string(),
    fromKey: v.optional(v.string()),
  },
  returns: v.object({ agentKey: v.string() }),
  handler: async (ctx, args) => {
    const thread = await requireThreadDoc(ctx, args.threadId);
    refuseWhileParked(thread, "hand_off");
    const specialist = await ctx.db
      .query("orchestrators")
      .withIndex("by_organizationId_and_slug", (q) =>
        q
          .eq("organizationId", thread.organizationId)
          .eq("slug", args.orchestratorSlug)
      )
      .first();
    if (!takesHandoffs(specialist, thread.organizationId)) {
      throw threadError(
        "not_found",
        `hand_off: "${args.orchestratorSlug}" isn't a specialist that takes hand-offs.`
      );
    }
    const from = args.fromKey
      ? await findAgent(ctx, thread._id, args.fromKey)
      : null;
    const problem = await handOffProblem(ctx, {
      from: from && isSpecialistAgent(from, thread) ? from : null,
      target: specialist,
      thread,
    });
    if (problem) {
      throw threadError("invalid", `hand_off: ${problem}`);
    }
    const agentKey = await handOffToSpecialist(ctx, thread, specialist, {
      fromKey: await actorKeyOf(ctx, thread, args.fromKey),
      summary: args.summary,
      task: args.task,
      reason: args.reason,
    });
    return { agentKey };
  },
});

/** A specialist orchestrator agent of the thread, or a readable error. */
const requireSpecialist = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  agentKey: string
): Promise<Doc<"threadAgents">> => {
  const agent = await requireAgent(ctx, thread._id, agentKey);
  if (isSpecialistAgent(agent, thread)) {
    return agent;
  }
  throw threadError(
    "invalid",
    `@${agentKey.replace(LEADING_AT_SIGN, "")} isn't a specialist orchestrator on this thread.`
  );
};

/**
 * A specialist's spend: its own model cost plus everything below it (its
 * workers, the teams it handed work to and theirs), so a manager's report
 * carries the whole department's cost.
 */
const specialistCost = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  agent: Doc<"threadAgents">
) => rolledUpCost(await threadAgents(ctx, thread._id), agent);

const reportVerdictValidator = v.union(
  v.literal("clear"),
  v.literal("action-needed"),
  v.literal("blocked")
);

/** The specialist's status line once it reported, in plain words. */
const VERDICT_WORDS = {
  clear: "Finished",
  "action-needed": "Finished, needs a decision",
  blocked: "Couldn't finish",
} as const;

/**
 * A specialist's `report`: the `report` activity to whoever handed it the
 * work (the lead), the agent done, and the lead woken with the report.
 */
export const postReport = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentKey: v.string(),
    verdict: reportVerdictValidator,
    summary: v.string(),
    /** What the specialist states for the person (agentSays.ts). */
    says: v.optional(agentSaysValidator),
    findings: v.array(
      v.object({
        title: v.string(),
        severity: findingValidator.fields.severity,
        detail: v.optional(v.string()),
        ref: v.optional(v.string()),
      })
    ),
  },
  returns: v.id("threadActivities"),
  handler: async (ctx, args) => {
    const thread = await requireThreadDoc(ctx, args.threadId);
    const agent = await requireSpecialist(ctx, thread, args.agentKey);
    const summary = args.summary.replace(WHITESPACE_RUN, " ").trim();
    if (summary.length === 0 || summary.length > REPORT_SUMMARY_MAX) {
      throw threadError(
        "invalid",
        `report: the summary must be 1-${REPORT_SUMMARY_MAX} characters (one or two plain sentences).`
      );
    }
    const findings = args.findings
      .slice(0, MAX_FINDINGS)
      .map((finding, index) => ({
        id: `f${index + 1}`,
        severity: finding.severity,
        title: clipLine(finding.title, FINDING_TITLE_MAX),
        ...(finding.detail?.trim()
          ? { detail: finding.detail.trim().slice(0, FINDING_DETAIL_MAX) }
          : {}),
        ...(finding.ref?.trim()
          ? { ref: clipLine(finding.ref, FINDING_REF_MAX) }
          : {}),
      }));
    const lead = await leadKey(ctx, thread);
    const toKey = agent.delegatedByKey ?? lead;
    const id = await insertActivity(ctx, thread, {
      type: "report",
      authorKey: agent.key,
      authorId: agent.key,
      toId: toKey,
      verdict: args.verdict,
      summary,
      findings,
      ...(args.says ? { says: args.says } : {}),
      cost: await specialistCost(ctx, thread, agent),
    });
    await setAgentStatus(
      ctx,
      agent,
      "done",
      clipLine(VERDICT_WORDS[args.verdict], ROLE_LABEL_MAX)
    );
    const findingText =
      findings.length > 0
        ? ` Findings: ${findings.map((finding) => `[${finding.severity}] ${finding.title}${finding.ref ? ` (${finding.ref})` : ""}${finding.detail ? ` - ${clipLine(finding.detail, 200)}` : ""}`).join("; ")}`
        : "";
    // Work another team handed over (handoff_to_agent): the report goes
    // back to it too.
    await settleFromReport(ctx, thread, agent.key, args.verdict, summary);
    // Up the chain: the team that handed it the work (a department lead
    // under a manager), else the thread's lead.
    const to = toKey === lead ? null : await findAgent(ctx, thread._id, toKey);
    await wakeOrchestrator(ctx, thread._id, {
      ...(to && isSpecialistAgent(to, thread) && to.status !== "paused"
        ? { agentKey: to.key }
        : {}),
      kind: "specialist-report",
      text: `@${agent.key} reported (${args.verdict}): ${summary}${findingText}`,
      payload: { agentKey: agent.key, verdict: args.verdict, activityId: id },
    });
    return id;
  },
});

/** Sets a report's cost to the specialist's spend once its turn is recorded. */
export const refreshReportCost = internalMutation({
  args: { reportId: v.id("threadActivities") },
  returns: v.null(),
  handler: async (ctx, { reportId }) => {
    const report = await ctx.db.get("threadActivities", reportId);
    if (report?.type !== "report") {
      return null;
    }
    const thread = await requireThreadDoc(ctx, report.threadId);
    const agent = await findAgent(ctx, thread._id, report.authorId);
    if (agent) {
      await ctx.db.patch("threadActivities", reportId, {
        cost: await specialistCost(ctx, thread, agent),
      });
    }
    return null;
  },
});

/**
 * Recalls a specialist: its workers' open sessions stop, its queued events
 * are dropped, it shows as paused and a `recalled` event says so (with
 * `why` when the recall policy did it). A later hand_off resumes it.
 */
const recallSpecialistAgent = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  agent: Doc<"threadAgents">,
  actor: string,
  why?: string
): Promise<string[]> => {
  const all = await threadAgents(ctx, thread._id);
  // Everything below it: its workers, and the teams it handed work to with
  // their workers (a recalled department takes its sub-teams with it).
  const below = agentsBelow(all, agent.key);
  const workers = below.filter((row) => row.kind === "worker");
  const stopped: string[] = [];
  for (const team of below.filter(
    (row) => row.kind === "orchestrator" && row.status !== "paused"
  )) {
    // biome-ignore lint/performance/noAwaitInLoops: a few teams, in order.
    await dropPendingEvents(ctx, thread._id, team.key);
    await setAgentStatus(ctx, team, "paused", "Recalled");
    await clearPendingAsk(ctx, team);
  }
  for (const worker of workers) {
    const session = worker.sessionId
      ? // biome-ignore lint/performance/noAwaitInLoops: few workers, in order.
        await ctx.db.get("sessions", worker.sessionId)
      : null;
    if (session && !isTerminalSession(session.state)) {
      await stopSession(ctx, thread, session, actor);
      stopped.push(worker.key);
    }
  }
  await dropPendingEvents(ctx, thread._id, agent.key);
  await setAgentStatus(ctx, agent, "paused", "Recalled");
  await postEvent(ctx, thread, {
    actorId: actor,
    kind: "recalled",
    text: why ? `recalled @${agent.key} (${why})` : `recalled @${agent.key}`,
  });
  return stopped;
};

/** Busy team rows a removed team leaves behind, per status. */
const REMOVED_TEAM_ROWS_MAX = 100;

/**
 * A team was removed (archived) while it had work going: on every open
 * thread it's recalled (its workers and sub-teams stop) and whoever handed
 * it the work is woken to take it back or tell the person. Returns the
 * threads touched.
 */
export const releaseRemovedTeam = async (
  ctx: MutationCtx,
  team: Doc<"orchestrators">,
  actorUserId: string
): Promise<Id<"threads">[]> => {
  const rows = (
    await Promise.all(
      (["working", "needs-you"] as const).map((status) =>
        ctx.db
          .query("threadAgents")
          .withIndex("by_orchestratorId_and_kind_and_status", (q) =>
            q
              .eq("orchestratorId", team._id)
              .eq("kind", "orchestrator")
              .eq("status", status)
          )
          .take(REMOVED_TEAM_ROWS_MAX)
      )
    )
  ).flat();
  const touched: Id<"threads">[] = [];
  for (const agent of rows) {
    // biome-ignore lint/performance/noAwaitInLoops: a few busy threads, in order.
    const thread = await ctx.db.get("threads", agent.threadId);
    if (
      !thread ||
      CLOSED_THREAD_STATUSES.has(thread.status) ||
      !isSpecialistAgent(agent, thread)
    ) {
      continue;
    }
    await recallSpecialistAgent(
      ctx,
      thread,
      agent,
      `user:${actorUserId}`,
      "its team was removed"
    );
    await clearPendingAsk(ctx, agent);
    const by = agent.delegatedByKey
      ? await findAgent(ctx, thread._id, agent.delegatedByKey)
      : null;
    await wakeOrchestrator(ctx, thread._id, {
      ...(by && isSpecialistAgent(by, thread) && by.status !== "paused"
        ? { agentKey: by.key }
        : {}),
      kind: "team-removed",
      text: `${team.name} (@${agent.key}) was removed from the team while it worked on this, so its work stopped. Take the work back with your own roles or another team, or tell the person plainly what's left.`,
      payload: { agentKey: agent.key },
    });
    touched.push(thread._id);
  }
  return touched;
};

/** The lead recalls a specialist (the recall_specialist tool). */
export const recallSpecialist = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentKey: v.string(),
    actorKey: v.optional(v.string()),
  },
  returns: v.object({ stopped: v.array(v.string()) }),
  handler: async (ctx, { threadId, agentKey, actorKey }) => {
    const thread = await requireThreadDoc(ctx, threadId);
    const agent = await requireSpecialist(ctx, thread, agentKey);
    const actor = await actorKeyOf(ctx, thread, actorKey);
    // A department lead recalls only the teams below it.
    const acting = actorKey ? await findAgent(ctx, thread._id, actorKey) : null;
    if (
      acting &&
      isSpecialistAgent(acting, thread) &&
      !agentsBelow(await threadAgents(ctx, thread._id), acting.key).some(
        (row) => row.key === agent.key
      )
    ) {
      throw threadError(
        "invalid",
        `@${agent.key} isn't one of your teams on this thread.`
      );
    }
    return {
      stopped: await recallSpecialistAgent(ctx, thread, agent, actor),
    };
  },
});

/**
 * The lead's recall policy recalls `agent` on its own: the recall, then the
 * lead woken to take the work back.
 */
const autoRecall = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  agent: Doc<"threadAgents">,
  why: string
) => {
  const lead = await leadKey(ctx, thread);
  const stopped = await recallSpecialistAgent(ctx, thread, agent, lead, why);
  await wakeOrchestrator(ctx, thread._id, {
    kind: "specialist-recalled",
    text: `Your recall policy recalled @${agent.key} (${why})${stopped.length > 0 ? `; stopped ${stopped.map((key) => `@${key}`).join(", ")}` : ""}. Take the work back and finish it with your own roles, or tell the people in the thread.`,
    payload: { agentKey: agent.key },
  });
};

/**
 * Recall policy `stalled`, STALLED_HANDOFF_MS after a hand-off: recalls the
 * specialist when it hasn't reported since, is still working (not paused,
 * not needs-you, no approval of its own pending), and this is still its
 * latest hand-off.
 */
export const checkStalledHandoff = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentKey: v.string(),
    handoffId: v.id("threadActivities"),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, agentKey, handoffId }) => {
    const thread = await ctx.db.get("threads", threadId);
    const lead = thread
      ? await ctx.db.get("orchestrators", thread.leadOrchestratorId)
      : null;
    if (!(thread && lead) || recallPolicyOf(lead) !== "stalled") {
      return null;
    }
    const agent = await findAgent(ctx, threadId, agentKey);
    // Paused, or waiting on a person (needs-you): not stalled.
    if (
      !isSpecialistAgent(agent, thread) ||
      agent.status === "paused" ||
      agent.status === "needs-you"
    ) {
      return null;
    }
    const pendingApprovals = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", threadId).eq("type", "approval")
      )
      .order("desc")
      .take(MAX_HANDOFF_SCAN);
    if (
      pendingApprovals.some(
        (row) =>
          row.type === "approval" &&
          row.state === "pending" &&
          row.authorKey === agentKey
      )
    ) {
      return null;
    }
    const handoff = await ctx.db.get("threadActivities", handoffId);
    const handoffs = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", threadId).eq("type", "handoff")
      )
      .order("desc")
      .take(MAX_HANDOFF_SCAN);
    const latest = handoffs.find(
      (row) => row.type === "handoff" && row.toId === agentKey
    );
    if (!handoff || latest?._id !== handoffId) {
      return null;
    }
    const reported = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", threadId).eq("type", "report").gte("at", handoff.at)
      )
      .take(MAX_HANDOFF_SCAN);
    if (
      reported.some((row) => row.type === "report" && row.authorId === agentKey)
    ) {
      return null;
    }
    await autoRecall(
      ctx,
      thread,
      agent,
      `no report ${STALLED_HANDOFF_MS / 60_000} minutes after the hand-off`
    );
    return null;
  },
});

/**
 * Spend bookkeeping after `addCost`: the orchestrator's month
 * (orchestratorBudget.recordSpend) and the member's usage (memberSpend).
 * Informational only: cost never pauses, recalls or escalates anything.
 */
export const afterCost = async (
  ctx: MutationCtx,
  input: {
    agent: Doc<"threadAgents"> | null;
    deltaUsd: number;
    /** A worker turn's session: per-member usage (memberSpend). */
    session?: Doc<"sessions">;
    /** The session's cost before `addCost` (0 = its first cost). */
    sessionCostBefore?: number;
    thread: Doc<"threads">;
  }
): Promise<void> => {
  const { agent, deltaUsd, thread, session } = input;
  if (!(Number.isFinite(deltaUsd) && deltaUsd > 0)) {
    return;
  }
  await recordSpend(ctx, { thread, agent, deltaUsd });
  if (session) {
    await recordMemberSpend(
      ctx,
      session,
      deltaUsd,
      (input.sessionCostBefore ?? session.costUsd) === 0
    );
  }
};

// ---- link / cost ----------------------------------------------------------------------------

export const addLink = internalMutation({
  args: {
    threadId: v.id("threads"),
    url: v.string(),
    title: v.optional(v.string()),
    linkedByKey: v.optional(v.string()),
  },
  returns: v.id("threadLinks"),
  handler: async (ctx, { threadId, url, title, linkedByKey }) => {
    const thread = await requireThreadDoc(ctx, threadId);
    const parsed = parseLinkUrl(url);
    if (!parsed) {
      throw threadError(
        "invalid",
        "link: only GitHub pull requests and issues, Linear tickets and Sentry issues can be linked."
      );
    }
    const actor = await actorKeyOf(ctx, thread, linkedByKey);
    return await attachLink(ctx, thread, parsed, {
      how: "linked it",
      linkedByKey: actor,
      title,
    });
  },
});

export const recordCost = internalMutation({
  args: {
    threadId: v.id("threads"),
    deltaUsd: v.number(),
    agentKey: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, deltaUsd, agentKey }) => {
    const thread = await requireThreadDoc(ctx, threadId);
    const key = await actorKeyOf(ctx, thread, agentKey);
    const agent = await findAgent(ctx, thread._id, key);
    await addCost(ctx, thread, deltaUsd, { agent });
    await afterCost(ctx, { thread, agent, deltaUsd });
    return null;
  },
});

/**
 * A chat's former speaker: the chat was handed to someone else
 * (chatTargets.applyChatTarget) while its turn was still wrapping up. Its
 * late live steps and drafts are dropped, so only the one answering now
 * shows as working.
 */
const formerSpeaker = (
  agent: Doc<"threadAgents">,
  thread: Doc<"threads">
): boolean => isChatThread(thread) && !isLeadAgent(agent, thread);

/**
 * Whether a live write from turn `turnSeq` may (re)create the agent's live
 * row: that turn is still the one running. A write that arrives after its
 * turn ended (a throttled draft or step still on its way, a turn the
 * watchdog replaced) is dropped, so it can't put the agent back to working.
 * Writes without a `turnSeq` (older callers) are let through.
 */
const fromCurrentTurn = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  agent: Doc<"threadAgents">,
  turnSeq: number | undefined
): Promise<boolean> => {
  if (turnSeq === undefined) {
    return true;
  }
  const state = isSpecialistAgent(agent, thread)
    ? agent.turn
    : await leadTurnState(ctx, thread);
  return state?.running === true && state.turnSeq === turnSeq;
};

/** A live write that must not show `agent` working: a former speaker or an ended turn. */
const lateWrite = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  agent: Doc<"threadAgents">,
  turnSeq: number | undefined
): Promise<boolean> =>
  formerSpeaker(agent, thread) ||
  !(await fromCurrentTurn(ctx, thread, agent, turnSeq));

/**
 * An orchestrator agent's live progress during its turn (`agentLive` row), or unset
 * it (`live` omitted) when the turn ends. `agentKey` absent = the lead.
 */
export const setLive = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentKey: v.optional(v.string()),
    live: v.optional(liveValidator),
    /**
     * The turn's steps so far; with no `live` (the turn ended), its final
     * steps, kept for the chat's "Worked for …" summary (turnWork.ts).
     */
    work: v.optional(turnWorkValidator),
    /** When the turn ended (with the final `work`). */
    endedAt: v.optional(v.number()),
    /** The turn's first visible step: the agent also shows as working. */
    visible: v.optional(v.boolean()),
    /** The writing turn: a write after it ended creates nothing. */
    turnSeq: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { threadId, agentKey, live, work, endedAt, visible, turnSeq }
  ) => {
    // With its key known, an update or the clear touches only the live row.
    if (agentKey !== undefined && !live) {
      if (work) {
        await saveTurnWork(ctx, {
          threadId,
          agentKey,
          work,
          endedAt: endedAt ?? Date.now(),
        });
      }
      await clearAgentLive(ctx, threadId, agentKey);
      return null;
    }
    if (
      agentKey !== undefined &&
      live &&
      !visible &&
      (await patchAgentLive(ctx, threadId, agentKey, {
        live,
        ...(work ? { work } : {}),
      }))
    ) {
      return null;
    }
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return null;
    }
    const agent = await findAgent(
      ctx,
      threadId,
      agentKey ?? (await leadKey(ctx, thread))
    );
    if (agent?.kind !== "orchestrator") {
      return null;
    }
    if (live && (await lateWrite(ctx, thread, agent, turnSeq))) {
      return null;
    }
    if (live) {
      if (visible) {
        await markTurnVisible(ctx, agent);
      }
      await writeAgentLive(ctx, thread, agent.key, live, work);
    } else {
      await clearAgentLive(ctx, threadId, agent.key);
    }
    return null;
  },
});

/**
 * An orchestrator agent's draft reply while it streams ("" clears it). A
 * draft before the turn's first live step shows the agent writing.
 */
export const setDraft = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentKey: v.optional(v.string()),
    draft: v.string(),
    /** The writing turn: a draft after it ended creates nothing. */
    turnSeq: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, agentKey, draft, turnSeq }) => {
    if (
      agentKey !== undefined &&
      (await patchAgentLive(ctx, threadId, agentKey, { draft }))
    ) {
      return null;
    }
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return null;
    }
    const agent = await findAgent(
      ctx,
      threadId,
      agentKey ?? (await leadKey(ctx, thread))
    );
    if (
      agent?.kind !== "orchestrator" ||
      !draft ||
      (await lateWrite(ctx, thread, agent, turnSeq))
    ) {
      return null;
    }
    const created = await writeAgentDraft(ctx, thread, agent.key, draft, {
      phase: "writing",
      label: LIVE_WRITING_LABEL,
      at: Date.now(),
      step: 0,
    });
    if (created) {
      await markTurnVisible(ctx, agent);
    }
    return null;
  },
});

// ---- Reads for the runtime ---------------------------------------------------------------------

/** Compact thread state for a turn's context (agents, sessions, open PRs). */
export const getState = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.union(
    v.null(),
    v.object({
      thread: v.object({
        _id: v.id("threads"),
        organizationId: v.string(),
        number: v.number(),
        title: v.string(),
        status: threadStatusValidator,
        repositoryId: v.optional(v.id("repositories")),
        repoFullName: v.optional(v.string()),
        leadOrchestratorId: v.id("orchestrators"),
        costUsd: v.number(),
        agentThreadId: v.optional(v.string()),
      }),
      agents: v.array(
        v.object({
          key: v.string(),
          kind: v.union(v.literal("orchestrator"), v.literal("worker")),
          name: v.string(),
          status: v.string(),
          activity: v.optional(v.string()),
          sessionId: v.optional(v.id("sessions")),
          sessionState: v.optional(v.string()),
          driver: v.optional(v.string()),
          branch: v.optional(v.string()),
          prNumber: v.optional(v.number()),
        })
      ),
    })
  ),
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return null;
    }
    const agents = await threadAgents(ctx, threadId);
    const sessions = await Promise.all(
      agents.map((agent) =>
        agent.sessionId ? ctx.db.get("sessions", agent.sessionId) : null
      )
    );
    return {
      thread: {
        _id: thread._id,
        organizationId: thread.organizationId,
        number: thread.number,
        title: thread.title,
        status: thread.status,
        repositoryId: thread.repositoryId,
        repoFullName: thread.repoFullName,
        leadOrchestratorId: thread.leadOrchestratorId,
        costUsd: thread.costUsd,
        agentThreadId: thread.agentThreadId,
      },
      agents: agents.map((agent, index) => {
        const session = sessions[index];
        return {
          key: agent.key,
          kind: agent.kind,
          name: agent.name,
          status: agent.status,
          activity: agent.activity,
          sessionId: agent.sessionId,
          sessionState: session?.state,
          driver: session?.driver.kind,
          branch: session?.branch,
          prNumber: session?.prNumber,
        };
      }),
    };
  },
});

/**
 * Records the @convex-dev/agent thread id once the runtime creates it: on
 * the thread for the lead, on the agent row for a specialist (`agentKey`).
 */
export const setAgentThreadId = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentThreadId: v.string(),
    agentKey: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, agentThreadId, agentKey }) => {
    if (agentKey) {
      const agent = await findAgent(ctx, threadId, agentKey);
      if (agent) {
        await ctx.db.patch("threadAgents", agent._id, { agentThreadId });
      }
      return null;
    }
    await ctx.db.patch("threads", threadId, { agentThreadId });
    return null;
  },
});

// ---- Role proposals ---------------------------------------------------------------------

/**
 * A role write that needed no approval (an autonomous team, or a tool with
 * no gate) still gets its "Team created" card: people see what got built.
 */
export const postTeamCreated = internalMutation({
  args: {
    threadId: v.id("threads"),
    authorKey: v.optional(v.string()),
    tool: v.string(),
    input: v.any(),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, authorKey, tool, input }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return null;
    }
    const card = await teamCardOf(ctx, thread.organizationId, tool, input);
    if (card) {
      const author = await actorKeyOf(ctx, thread, authorKey);
      await postTeamCard(ctx, thread, author, card);
    }
    return null;
  },
});

/** Tools that add roles: pending ones of one asker fold into one approval. */
const ROLE_PROPOSAL_TOOLS = new Set(["roles_create", "roles_create_many"]);

/**
 * The asker's pending role proposal on this thread (roles_create or
 * roles_create_many, not answered yet), so the next role for the same team
 * joins it instead of filing another approval.
 */
export const pendingRoleProposal = internalQuery({
  args: { threadId: v.id("threads"), authorKey: v.optional(v.string()) },
  returns: v.union(
    v.null(),
    v.object({
      activityId: v.id("threadActivities"),
      tool: v.string(),
      input: v.any(),
      teamName: v.string(),
    })
  ),
  handler: async (ctx, { threadId, authorKey }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return null;
    }
    const author = await actorKeyOf(ctx, thread, authorKey);
    const recent = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", threadId).eq("type", "approval")
      )
      .order("desc")
      .take(MAX_PENDING_APPROVALS_READ);
    for (const row of recent) {
      if (
        row.type !== "approval" ||
        row.state !== "pending" ||
        row.authorId !== author ||
        row.purpose?.kind !== "workspace_change" ||
        !ROLE_PROPOSAL_TOOLS.has(row.purpose.tool)
      ) {
        continue;
      }
      const after = (row.change?.after ?? {}) as Record<string, unknown>;
      const teamName =
        row.purpose.tool === "roles_create_many"
          ? row.change?.target.label
          : after.team;
      if (typeof teamName !== "string") {
        return null;
      }
      return {
        activityId: row._id,
        tool: row.purpose.tool,
        input: row.purpose.input,
        teamName,
      };
    }
    return null;
  },
});

/**
 * Replaces a still-pending approval's ask in place (a role proposal that
 * grew to more roles): same card, same inbox rows, the new question. False
 * once someone answered it.
 */
export const replacePendingApproval = internalMutation({
  args: {
    activityId: v.id("threadActivities"),
    question: v.string(),
    detail: v.string(),
    purpose: approvalPurposeValidator,
    change: approvalChangeValidator,
  },
  returns: v.boolean(),
  handler: async (ctx, { activityId, question, detail, purpose, change }) => {
    const row = await ctx.db.get("threadActivities", activityId);
    if (row?.type !== "approval" || row.state !== "pending") {
      return false;
    }
    await ctx.db.patch("threadActivities", activityId, {
      question,
      detail,
      purpose,
      change,
    });
    await retitleInboxApproval(ctx, activityId, question, detail);
    return true;
  },
});
