import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { harnessLabel } from "./harnessModels";
import { notifyConnectionNeeded, resolveConnectionRows } from "./inboxNotify";
import { monthlyCapRefusal, spendOwnerOf } from "./orchestratorBudget";
import { wakeOwner } from "./orchestratorWake";
import { postEvent, sessionAgent, setAgentStatus } from "./threadCore";
import {
  CLOSED_THREAD_STATUSES,
  clipLine,
  isBlockedSession,
  isParkedThread,
  isRemoteControlLive,
  threadError,
  userKey,
  WORKSPACE_RUN_AS,
} from "./threadModel";

// Which harness connection a worker session runs on: always the
// workspace's one connection for the session's harness (`harnessConnections`
// row with `userId: "workspace"`, `scope: "workspace"`; runtime vault
// `${orgId}:workspace`), whoever asked for the run. Without a usable one the
// run is blocked (`needs_connection`): the session fails, a `connection`
// inbox item goes out and the orchestrator is told to wait. There is no
// fallback to any member's own login.

type HarnessId = Doc<"sessions">["harnessId"];

type ConnectionLike = Pick<
  Doc<"harnessConnections">,
  "needsReconnect" | "scope" | "status"
>;

/** Why a run can't use the workspace connection. */
export type BlockReason =
  /** No connected workspace row for the harness. */
  | "not_connected"
  /** The workspace login is dead (Claude `needsReconnect`). */
  | "needs_reconnect";

export type RunAsResolution = { ok: true } | { ok: false; reason: BlockReason };

/** A connection a run may use: connected and not waiting for a reconnect. */
export const isUsableConnection = (
  row: ConnectionLike | null | undefined
): boolean => row?.status === "connected" && row.needsReconnect !== true;

/** The rule, pure: a usable workspace row runs; anything else blocks. */
export const resolveRunAs = (
  connection: ConnectionLike | null | undefined
): RunAsResolution => {
  const row = connection?.scope === "workspace" ? connection : null;
  if (isUsableConnection(row)) {
    return { ok: true };
  }
  return {
    ok: false,
    reason:
      row?.status === "connected" && row.needsReconnect === true
        ? "needs_reconnect"
        : "not_connected",
  };
};

// ---- Reads ------------------------------------------------------------------------

/** The workspace's connection row for a harness (null when there is none). */
export const findHarnessConnection = async (
  ctx: QueryCtx | MutationCtx,
  key: { harnessId: HarnessId; organizationId: string }
): Promise<Doc<"harnessConnections"> | null> =>
  await ctx.db
    .query("harnessConnections")
    .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
      q
        .eq("organizationId", key.organizationId)
        .eq("userId", WORKSPACE_RUN_AS)
        .eq("harnessId", key.harnessId)
    )
    .first();

/** The resolution for a session's harness in its workspace. */
export const loadSessionRunAs = async (
  ctx: QueryCtx | MutationCtx,
  session: Pick<Doc<"sessions">, "harnessId" | "organizationId">
): Promise<RunAsResolution> =>
  resolveRunAs(
    await findHarnessConnection(ctx, {
      organizationId: session.organizationId,
      harnessId: session.harnessId,
    })
  );

/**
 * Whether a started session may still run: the workspace connection for its
 * harness is usable. Checked before every turn, resume and Remote Control
 * start (threadRuns.runHandle).
 */
export const runAsUsable = async (
  ctx: QueryCtx | MutationCtx,
  session: Pick<Doc<"sessions">, "harnessId" | "organizationId">
): Promise<boolean> => (await loadSessionRunAs(ctx, session)).ok;

// ---- Blocked runs ----------------------------------------------------------------

/** The session's error line for a blocked run (also the inbox preview). */
export const blockedMessage = (input: {
  harnessId: string;
  reason: BlockReason;
}): string => {
  const label = harnessLabel(input.harnessId);
  return input.reason === "needs_reconnect"
    ? `${label} needs to be reconnected.`
    : `${label} isn't connected for this workspace.`;
};

/** What the orchestrator is told when a worker's run is blocked. */
export const BLOCKED_WAKE_NOTE =
  "Waiting for a person to connect a harness. Don't retry or delegate this again: post once that it is waiting, then wait.";

const ERROR_MAX = 500;
const ACTIVITY_MAX = 120;

/**
 * Blocks a session that can't run (`needs_connection`), in one mutation:
 * the session fails with the structured error (excluded from failure
 * notifications), its agent shows why, a timeline event, one `connection`
 * inbox item (inboxNotify picks the recipients) and a `worker-blocked` wake
 * telling the orchestrator to wait.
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
    limitResetsAt: undefined,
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
 * of the sessions delegated next: attribution and inbox recipients, not
 * whose credential runs). Never for mentions, views or assignment.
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
 * Starts a blocked session that never ran again as `actorUserId` (who
 * becomes the thread's acting user and the session's requester): back to
 * `starting`, the error cleared, open `connection` inbox rows resolved and
 * the start scheduled (it checks the workspace connection again).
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
    limitResetsAt: undefined,
    endReason: undefined,
    endedAt: undefined,
    runAsUserId: undefined,
    updatedAt: now,
  });
  await setActingUser(ctx, thread, actorUserId);
  const agent = await sessionAgent(ctx, session);
  if (agent) {
    if (agent.sessionId !== session._id) {
      await ctx.db.patch("threadAgents", agent._id, {
        sessionId: session._id,
      });
    }
    await setAgentStatus(ctx, agent, "working", "Starting a session");
  }
  await postEvent(ctx, thread, {
    actorId: userKey(actorUserId),
    kind: "status",
    text: `restarted @${session.agentKey}'s session`,
  });
  await resolveConnectionRows(ctx, thread._id, session._id);
  await ctx.scheduler.runAfter(0, internal.threadRuns.startSessionRun, {
    sessionId: session._id,
  });
};

/**
 * A session can start again: the thread is open and out of Backlog, it is
 * its agent's newest session, and the monthly cap of the orchestrator it
 * spends for isn't reached (as for a new delegation).
 */
export const requireRestartable = async (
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
