import { components, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { harnessLabel } from "./harnessModels";
import { notifyConnectionNeeded, resolveConnectionRows } from "./inboxNotify";
import { monthlyCapRefusal, spendOwnerOf } from "./orchestratorBudget";
import { wakeOwner } from "./orchestratorWake";
import {
  memberName,
  postEvent,
  sessionAgent,
  setAgentStatus,
} from "./threadCore";
import {
  CLOSED_THREAD_STATUSES,
  clipLine,
  isBlockedSession,
  isParkedThread,
  isRemoteControlLive,
  isTerminalSession,
  threadError,
  userKey,
  WORKSPACE_RUN_AS,
} from "./threadModel";

// Whose harness connection a new worker session runs on
// (docs/plans/team-launch.md section 1). A run uses the connection of the
// person who caused it (the session's requester, `threads.actingUserId`
// when it was delegated) and never anyone else's. Without one it uses the
// workspace key (`harnessConnections` row with `userId: "workspace"`,
// `scope: "workspace"`); a `preferred` key is used before any personal
// connection. Otherwise the run is blocked (`needs_connection`): the session
// fails, the requester gets a `connection` inbox item and the orchestrator
// is told to wait. The choice is stored on `sessions.runAsUserId` and never
// changes for that session.

type HarnessId = Doc<"sessions">["harnessId"];

type ConnectionLike = Pick<
  Doc<"harnessConnections">,
  "needsReconnect" | "preferred" | "scope" | "status"
>;

/** Who a session runs as: a member's own connection or the workspace key. */
export type RunAs = { kind: "member"; userId: string } | { kind: "workspace" };

/** Why a run can't start. */
export type BlockReason =
  /** Nobody has acted on the thread yet (signal threads). */
  | "no_requester"
  /** The requester is no longer a member of the workspace. */
  | "left"
  /** The requester has no connected row for the harness. */
  | "not_connected"
  /** The requester's login is dead (Claude `needsReconnect`). */
  | "needs_reconnect"
  /** "Always use the workspace key" is on and that key isn't working. */
  | "workspace_key_failing"
  /**
   * A started session's run-as account went away (the member left, or the
   * connection / workspace key was removed or stopped working). The session
   * never switches account, so it stops.
   */
  | "run_as_lost";

export type RunAsResolution =
  | { ok: true; runAs: RunAs }
  | {
      ok: false;
      reason: BlockReason;
      /** A workspace key exists but isn't working. */
      workspaceKeyFailing: boolean;
    };

/** A connection a run may use: connected and not waiting for a reconnect. */
export const isUsableConnection = (
  row: ConnectionLike | null | undefined
): boolean => row?.status === "connected" && row.needsReconnect !== true;

/** The run-as user id stored on the session. */
export const runAsUserIdOf = (runAs: RunAs): string =>
  runAs.kind === "workspace" ? WORKSPACE_RUN_AS : runAs.userId;

const requesterReason = (input: {
  requesterConnection: ConnectionLike | null;
  requesterIsMember: boolean;
  requesterUserId: string | undefined;
}): BlockReason => {
  if (!input.requesterUserId) {
    return "no_requester";
  }
  if (!input.requesterIsMember) {
    return "left";
  }
  return input.requesterConnection?.status === "connected" &&
    input.requesterConnection.needsReconnect === true
    ? "needs_reconnect"
    : "not_connected";
};

/**
 * The run-as rule, pure: the workspace key when it is `preferred`; else the
 * requester's own usable connection while they are a member; else the
 * workspace key; else blocked. Never another member.
 */
export const resolveRunAs = (input: {
  requesterConnection: ConnectionLike | null;
  requesterIsMember: boolean;
  requesterUserId: string | undefined;
  workspaceKey: ConnectionLike | null;
}): RunAsResolution => {
  const key =
    input.workspaceKey?.scope === "workspace" ? input.workspaceKey : null;
  const keyUsable = isUsableConnection(key);
  const workspaceKeyFailing = key !== null && !keyUsable;
  if (key?.preferred) {
    return keyUsable
      ? { ok: true, runAs: { kind: "workspace" } }
      : { ok: false, reason: "workspace_key_failing", workspaceKeyFailing };
  }
  const requesterUserId =
    input.requesterUserId === WORKSPACE_RUN_AS
      ? undefined
      : input.requesterUserId;
  const own =
    input.requesterConnection?.scope === "workspace"
      ? null
      : input.requesterConnection;
  if (requesterUserId && input.requesterIsMember && isUsableConnection(own)) {
    return { ok: true, runAs: { kind: "member", userId: requesterUserId } };
  }
  if (keyUsable) {
    return { ok: true, runAs: { kind: "workspace" } };
  }
  return {
    ok: false,
    reason: requesterReason({
      requesterConnection: own,
      requesterIsMember: input.requesterIsMember,
      requesterUserId,
    }),
    workspaceKeyFailing,
  };
};

// ---- Reads ------------------------------------------------------------------------

/** One member's (or the workspace key's) row for a harness. */
export const findHarnessConnection = async (
  ctx: QueryCtx | MutationCtx,
  key: { harnessId: HarnessId; organizationId: string; userId: string }
): Promise<Doc<"harnessConnections"> | null> =>
  await ctx.db
    .query("harnessConnections")
    .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
      q
        .eq("organizationId", key.organizationId)
        .eq("userId", key.userId)
        .eq("harnessId", key.harnessId)
    )
    .first();

/** Whether `userId` is (still) a member of the workspace. */
export const isWorkspaceMember = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  userId: string
): Promise<boolean> => {
  const members = await ctx.runQuery(
    components.betterAuth.workspace.listMembers,
    { organizationId }
  );
  return members.some((member) => member.userId === userId);
};

/** Resolves who a session of `harnessId` requested by `requesterUserId` runs as. */
export const loadRunAs = async (
  ctx: QueryCtx | MutationCtx,
  input: {
    harnessId: HarnessId;
    organizationId: string;
    requesterUserId: string | undefined;
  }
): Promise<RunAsResolution> => {
  const { harnessId, organizationId } = input;
  const requesterUserId =
    input.requesterUserId === WORKSPACE_RUN_AS
      ? undefined
      : input.requesterUserId;
  const [requesterConnection, workspaceKey, requesterIsMember] =
    await Promise.all([
      requesterUserId
        ? findHarnessConnection(ctx, {
            organizationId,
            harnessId,
            userId: requesterUserId,
          })
        : null,
      findHarnessConnection(ctx, {
        organizationId,
        harnessId,
        userId: WORKSPACE_RUN_AS,
      }),
      requesterUserId
        ? isWorkspaceMember(ctx, organizationId, requesterUserId)
        : false,
    ]);
  return resolveRunAs({
    requesterConnection,
    requesterIsMember,
    requesterUserId,
    workspaceKey,
  });
};

/** The resolution for a session (its stored requester). */
export const loadSessionRunAs = async (
  ctx: QueryCtx | MutationCtx,
  session: Doc<"sessions">
): Promise<RunAsResolution> =>
  await loadRunAs(ctx, {
    harnessId: session.harnessId,
    organizationId: session.organizationId,
    requesterUserId: session.requestedByUserId,
  });

/**
 * Whether a started session's run-as account may still be used: the
 * workspace key while it is a usable `scope: "workspace"` row; a member while
 * they are in the workspace and their own connection is usable. Checked
 * before every turn, resume and Remote Control start (threadRuns.runHandle).
 */
export const runAsUsable = async (
  ctx: QueryCtx | MutationCtx,
  session: Pick<Doc<"sessions">, "harnessId" | "organizationId" | "runAsUserId">
): Promise<boolean> => {
  const userId = session.runAsUserId;
  if (!userId) {
    return false;
  }
  const row = await findHarnessConnection(ctx, {
    organizationId: session.organizationId,
    harnessId: session.harnessId,
    userId,
  });
  if (userId === WORKSPACE_RUN_AS) {
    return row?.scope === "workspace" && isUsableConnection(row);
  }
  return (
    row?.scope !== "workspace" &&
    isUsableConnection(row) &&
    (await isWorkspaceMember(ctx, session.organizationId, userId))
  );
};

/**
 * Who may drive (take over, reopen, Continue in Claude) a session that runs
 * on an account: its run-as member, or anyone when it runs on the workspace
 * key. Before it runs, its requester counts as the owner. Anyone else gets
 * `needs_connection`, and the UI offers "Run on my connection" (restart on
 * their own account, sessions.runOnMyConnection) instead.
 */
export const requireRunAsDriver = async (
  ctx: QueryCtx | MutationCtx,
  session: Doc<"sessions">,
  actorUserId: string
): Promise<void> => {
  const owner = session.runAsUserId ?? session.requestedByUserId;
  if (!owner || owner === WORKSPACE_RUN_AS || owner === actorUserId) {
    return;
  }
  const name = await memberName(ctx, session.organizationId, owner);
  throw threadError(
    "needs_connection",
    `This session runs on ${name === "Someone" ? "another member" : name}'s ${harnessLabel(session.harnessId)} account. Use "Run on my connection" to continue it on yours.`
  );
};

// ---- Blocked runs ----------------------------------------------------------------

/** The session's error line for a blocked run (also the inbox preview). */
export const blockedMessage = (input: {
  harnessId: string;
  reason: BlockReason;
  requesterName: string;
  workspaceKeyFailing: boolean;
}): string => {
  const label = harnessLabel(input.harnessId);
  const keyNote = input.workspaceKeyFailing
    ? `, and the workspace key for ${label} isn't working`
    : "";
  switch (input.reason) {
    case "run_as_lost":
      return `This session ran on ${input.requesterName}'s ${label} account, which is no longer available. Run it on your own connection to continue.`;
    case "workspace_key_failing":
      return `This workspace always uses its ${label} workspace key, and that key isn't working. Ask an admin to replace it.`;
    case "no_requester":
      return `Nobody has picked this thread up yet${keyNote}.`;
    case "left":
      return `${input.requesterName} is no longer in this workspace${keyNote}.`;
    case "needs_reconnect":
      return `${input.requesterName}'s ${label} connection needs to be reconnected${keyNote}.`;
    default:
      return `${input.requesterName} hasn't connected ${label}${keyNote}.`;
  }
};

/** The name the blocked message uses (requester, or the lost run-as account). */
const blockedNameOf = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  reason: BlockReason
): Promise<string> => {
  const userId =
    reason === "run_as_lost" ? session.runAsUserId : session.requestedByUserId;
  if (userId === WORKSPACE_RUN_AS) {
    return "the workspace key";
  }
  const name = userId
    ? await memberName(ctx, session.organizationId, userId)
    : "Someone";
  if (name !== "Someone") {
    return name;
  }
  return reason === "run_as_lost"
    ? "a former member"
    : "The person who asked for this";
};

/** What the orchestrator is told when a worker's run is blocked. */
export const BLOCKED_WAKE_NOTE =
  "Waiting for a person to connect a harness. Don't retry or delegate this again: post once that it is waiting, then wait.";

const ERROR_MAX = 500;
const ACTIVITY_MAX = 120;

/**
 * Blocks a session that can't start (`needs_connection`), in one mutation:
 * the session fails with the structured error (excluded from failure
 * notifications), its agent shows why, a timeline event, one `connection`
 * inbox item for the requester (inboxNotify picks the fallback recipients)
 * and a `worker-blocked` wake telling the orchestrator to wait.
 */
export const blockSession = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  resolution: Extract<RunAsResolution, { ok: false }>
): Promise<void> => {
  const thread = await ctx.db.get("threads", session.threadId);
  const message = blockedMessage({
    harnessId: session.harnessId,
    reason: resolution.reason,
    requesterName: await blockedNameOf(ctx, session, resolution.reason),
    workspaceKeyFailing: resolution.workspaceKeyFailing,
  });
  const now = Date.now();
  // A started session keeps its run-as so its container is stopped there.
  const started = Boolean(session.runnerName && session.runAsUserId);
  const rc = session.remoteControl;
  await ctx.db.patch("sessions", session._id, {
    state: "failed",
    endReason: "failed",
    error: message,
    errorCode: "needs_connection",
    ...(started ? {} : { runAsUserId: undefined }),
    ...(rc && isRemoteControlLive(session)
      ? {
          remoteControl: {
            ...rc,
            status: "ended" as const,
            endedAt: now,
            endReason: "session-ended",
            url: undefined,
          },
        }
      : {}),
    updatedAt: now,
    endedAt: now,
  });
  if (started) {
    await ctx.scheduler.runAfter(0, internal.threadRuns.stopRun, {
      sessionId: session._id,
    });
  }
  if (!thread) {
    return;
  }
  const label = harnessLabel(session.harnessId);
  const agent = await sessionAgent(ctx, session);
  if (agent) {
    await setAgentStatus(
      ctx,
      agent,
      "error",
      clipLine(`Waiting for a ${label} connection`, ACTIVITY_MAX)
    );
  }
  const activityId = await postEvent(ctx, thread, {
    actorId: session.agentKey,
    kind: "status",
    text: `can't start: ${clipLine(message, ERROR_MAX)}`,
  });
  const blocked = (await ctx.db.get("sessions", session._id)) ?? session;
  await notifyConnectionNeeded(ctx, thread, {
    session: blocked,
    recipients: session.requestedByUserId ? [session.requestedByUserId] : [],
    harnessId: session.harnessId,
    activityId,
  });
  if (session.driver.kind === "agent") {
    await wakeOwner(ctx, thread._id, session.agentKey, {
      kind: "worker-blocked",
      text: `@${session.agentKey}'s run on ${label} didn't start: ${message} ${BLOCKED_WAKE_NOTE}`,
      payload: {
        sessionId: session._id,
        agentKey: session.agentKey,
        errorCode: "needs_connection",
      },
    });
  }
};

// ---- Acting user -----------------------------------------------------------------

/**
 * Records `userId` as the member who drives the thread now (the requester
 * of the sessions delegated next). Only for the actions in
 * docs/plans/team-launch.md 1.2; never for mentions, views or assignment.
 */
export const setActingUser = async (
  ctx: MutationCtx,
  thread: Pick<Doc<"threads">, "_id">,
  userId: string
): Promise<void> => {
  if (userId === WORKSPACE_RUN_AS) {
    return;
  }
  const fresh = await ctx.db.get("threads", thread._id);
  if (fresh && fresh.actingUserId !== userId) {
    await ctx.db.patch("threads", thread._id, { actingUserId: userId });
  }
};

// ---- Restarting a blocked run ----------------------------------------------------

const MAX_AGENT_SESSIONS = 50;

/**
 * Starts a blocked session again as `actorUserId` (who becomes the thread's
 * acting user and the session's requester): back to `starting`, the error
 * cleared, open `connection` inbox rows resolved and the start scheduled
 * (it resolves the run-as again). Used by "Run on my connection" and by a
 * restart of a blocked session.
 */
export const restartBlockedSession = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  thread: Doc<"threads">,
  actorUserId: string
): Promise<void> => {
  if (
    !(
      isBlockedSession(session) &&
      session.state === "failed" &&
      !session.runnerName
    )
  ) {
    throw threadError("conflict", "This run isn't waiting for a connection.");
  }
  await requireRestartable(ctx, session, thread);
  const now = Date.now();
  await ctx.db.patch("sessions", session._id, {
    state: "starting",
    requestedByUserId: actorUserId,
    error: undefined,
    errorCode: undefined,
    endReason: undefined,
    endedAt: undefined,
    runAsUserId: undefined,
    updatedAt: now,
  });
  await afterRestart(ctx, session, thread, actorUserId, session._id);
};

/**
 * A session can start again: the thread is open and out of Backlog, it is
 * its agent's newest session, and the monthly cap of the orchestrator it
 * spends for isn't reached (as for a new delegation).
 */
const requireRestartable = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  thread: Doc<"threads">
): Promise<void> => {
  if (CLOSED_THREAD_STATUSES.has(thread.status)) {
    throw threadError("conflict", "This thread is closed.");
  }
  if (isParkedThread(thread)) {
    throw threadError(
      "conflict",
      "This thread is in Backlog. Move it out of Backlog first."
    );
  }
  const siblings = await ctx.db
    .query("sessions")
    .withIndex("by_threadId_and_agentKey", (q) =>
      q.eq("threadId", session.threadId).eq("agentKey", session.agentKey)
    )
    .take(MAX_AGENT_SESSIONS);
  if (
    siblings.some(
      (other) =>
        other._id !== session._id && other.startedAt > session.startedAt
    )
  ) {
    throw threadError(
      "conflict",
      `@${session.agentKey} has a newer session. Restart that one instead.`
    );
  }
  const agent = await sessionAgent(ctx, session);
  const capped = await monthlyCapRefusal(
    ctx,
    await spendOwnerOf(ctx, thread, agent)
  );
  if (capped) {
    throw threadError("limit", `Restart ${capped}`);
  }
};

/** Acting user, agent line, event, inbox rows and the scheduled start. */
const afterRestart = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  thread: Doc<"threads">,
  actorUserId: string,
  startId: Doc<"sessions">["_id"]
): Promise<void> => {
  await setActingUser(ctx, thread, actorUserId);
  const agent = await sessionAgent(ctx, session);
  if (agent) {
    if (agent.sessionId !== startId) {
      await ctx.db.patch("threadAgents", agent._id, { sessionId: startId });
    }
    await setAgentStatus(ctx, agent, "working", "Starting a session");
  }
  await postEvent(ctx, thread, {
    actorId: userKey(actorUserId),
    kind: "status",
    text:
      startId === session._id
        ? `restarted @${session.agentKey}'s session`
        : `restarted @${session.agentKey}'s session on their own connection`,
  });
  await resolveConnectionRows(ctx, thread._id, session._id);
  await ctx.scheduler.runAfter(0, internal.threadRuns.startSessionRun, {
    sessionId: startId,
  });
};

/**
 * "Run on my connection" for a session that runs (or ran) on someone
 * else's account: that session ends where it is (its container stopped on
 * its own account; one session never switches account) and a new session
 * of the same worker, branch and task starts as `actorUserId`.
 */
export const restartOnOwnConnection = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  thread: Doc<"threads">,
  actorUserId: string
): Promise<Doc<"sessions">["_id"]> => {
  await requireRestartable(ctx, session, thread);
  const now = Date.now();
  if (!isTerminalSession(session.state)) {
    const rc = session.remoteControl;
    await ctx.db.patch("sessions", session._id, {
      state: "finished",
      endReason: "stopped",
      ...(rc && isRemoteControlLive(session)
        ? {
            remoteControl: {
              ...rc,
              status: "ended" as const,
              endedAt: now,
              endReason: "session-ended",
              url: undefined,
            },
          }
        : {}),
      updatedAt: now,
      endedAt: now,
    });
    if (session.runnerName && session.runAsUserId) {
      await ctx.scheduler.runAfter(0, internal.threadRuns.stopRun, {
        sessionId: session._id,
      });
    }
  }
  const sessionId = await ctx.db.insert("sessions", {
    organizationId: session.organizationId,
    threadId: session.threadId,
    agentKey: session.agentKey,
    roleId: session.roleId,
    harnessId: session.harnessId,
    modelId: session.modelId,
    task: session.task,
    ...(session.repositoryId ? { repositoryId: session.repositoryId } : {}),
    ...(session.branch ? { branch: session.branch } : {}),
    ...(session.prNumber === undefined
      ? {}
      : { prNumber: session.prNumber, prUrl: session.prUrl }),
    state: "starting",
    driver: { kind: "agent" },
    requestedByUserId: actorUserId,
    costUsd: 0,
    startedAt: now,
    updatedAt: now,
  });
  await afterRestart(ctx, session, thread, actorUserId, sessionId);
  return sessionId;
};
