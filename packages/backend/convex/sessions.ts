import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import { deleteSessionTokens } from "./apiTokens";
import { crossedCap, usd } from "./budgetModel";
import { WORKER_TOOL_NAMES } from "./handoffTools/worker";
import {
  findWorkspaceConnection,
  hasRemoteControlLogin,
  markRemoteControlReconnect,
} from "./harnesses";
import type { RunErrorClass } from "./harnessModels";
import { harnessLabel, runErrorSummary, runLabel } from "./harnessModels";
import {
  notifyConnectionNeeded,
  notifySessionFailed,
  resolveConnectionRows,
} from "./inboxNotify";
import { budgetNotice, spendOwnerOf } from "./orchestratorBudget";
import { wakeOwner } from "./orchestratorWake";
import {
  sessionSnapshotExpiresAt,
  sessionTranscriptExpiresAt,
} from "./retention";
import {
  BLOCKED_WAKE_NOTE,
  restartBlockedSession,
  setActingUser,
} from "./runAs";
import type {
  RemoteControlEndReason,
  RunEvent,
  RunFailureCode,
  RunItem,
  RunResult,
  TurnCommit,
} from "./runProtocol";
import { runEventArgs } from "./runProtocol";
import schema from "./schema";
import { onUsageLimit, release } from "./sessionCapacity";
import {
  requireSession,
  requireSessionDriver,
  requireThread,
  threadReader,
} from "./threadAccess";
import { scheduleCiPoll } from "./threadCiPoll";
import {
  addCost,
  addHumanUser,
  appendSessionItems,
  findAgent,
  forwardToSession,
  memberName,
  notePresentedPaths,
  postEvent,
  sessionAgent,
  setAgentStatus,
  threadAgents,
  workspaceMembers,
} from "./threadCore";
import type { Fact, SessionItemInput } from "./threadModel";
import {
  CLOSED_THREAD_STATUSES,
  clampSummary,
  clipLine,
  HUMAN_MESSAGE_MAX,
  isBlockedSession,
  isRemoteControlLive,
  isTerminalSession,
  MAX_LIST_SESSIONS,
  MAX_SESSION_ITEMS_READ,
  sessionStateValidator,
  threadError,
  threadKey,
  UPDATE_SUMMARY_MAX,
  userKey,
  WORKSPACE_RUN_AS,
} from "./threadModel";
import { afterCost, stopSession } from "./threadOps";
import { notPushedSummary, WRAPPING_UP } from "./threadSummaries";
import {
  clearPendingReports,
  mergeReportFacts,
  postReportedUpdate,
  takeReport,
} from "./workerReports";

// Harness sessions (one worker's run). Reads: any member. Driving (take over,
// hand back, driver messages, stop, suspend, resume, Continue in Claude):
// `thread:handoff`. `applyRunEvent` applies the runtime Worker's run callback
// (harnessCallback.ts, `kind: "run"`).

const ACTIVITY_MAX = 120;
const ERROR_MAX = 500;
const SHORT_SHA = 7;
/** Commits remembered per human-driven stretch (`sessions.driverCommits`). */
const MAX_DRIVER_COMMITS = 20;
/** Driver commits named in the hand-back wake / update. */
const COMMITS_IN_TEXT = 5;
const SUBJECT_MAX = 80;
const INSTRUCTION_MAX = 300;
/** Transcript items scanned for the driver's last instruction. */
const DRIVER_ITEMS_SCAN = 200;

// ---- Views ----------------------------------------------------------------------

const sessionDoc = schema.doc("sessions");

const sessionViewValidator = v.object({
  ...sessionDoc.fields,
  thread: v.object({
    _id: v.id("threads"),
    key: v.string(),
    title: v.string(),
  }),
  agent: v.union(
    v.null(),
    v.object({
      key: v.string(),
      name: v.string(),
      roleLabel: v.string(),
      status: v.string(),
      activity: v.optional(v.string()),
      /** This session is the agent's current run (older runs: false). */
      current: v.boolean(),
    })
  ),
  /**
   * `{ kind: "workspace" }` once the run is claimed (every run uses the
   * workspace's connection); null before (or when it was blocked). The
   * `member` variant is no longer produced.
   */
  runAs: v.union(
    v.null(),
    v.object({
      kind: v.literal("member"),
      userId: v.string(),
      name: v.string(),
    }),
    v.object({ kind: v.literal("workspace") })
  ),
  /** The member whose action caused the run (null: nobody, e.g. a signal). */
  requestedBy: v.union(
    v.null(),
    v.object({ userId: v.string(), name: v.string() })
  ),
  /** Suspended: when its saved workspace expires (retention.ts). */
  snapshotExpiresAt: v.optional(v.number()),
  /** When its saved CLI conversation expires (retention.ts). */
  transcriptExpiresAt: v.optional(v.number()),
});

const LAST_ITEM_TEXT_MAX = 120;

/** A session's latest transcript item, clamped (listForThread's live line). */
const lastItemValidator = v.object({
  type: v.union(
    v.literal("thought"),
    v.literal("tool-call"),
    v.literal("tool-result"),
    v.literal("message"),
    v.literal("review")
  ),
  text: v.optional(v.string()),
  command: v.optional(v.string()),
  tool: v.optional(v.string()),
});
type LastItem = typeof lastItemValidator.type;

const threadSessionViewValidator = v.object({
  ...sessionViewValidator.fields,
  lastItem: v.optional(lastItemValidator),
});

const clampItemText = (text: string) => clipLine(text, LAST_ITEM_TEXT_MAX);

/** The session's latest item (one indexed read), clamped to ~120 chars. */
const lastItemOf = async (
  ctx: QueryCtx,
  sessionId: Doc<"sessions">["_id"]
): Promise<LastItem | undefined> => {
  const item = await ctx.db
    .query("sessionItems")
    .withIndex("by_sessionId_and_seq", (q) => q.eq("sessionId", sessionId))
    .order("desc")
    .first();
  if (!item) {
    return;
  }
  switch (item.type) {
    case "tool-call":
      return {
        type: item.type,
        tool: clampItemText(item.tool),
        command: clampItemText(item.command),
      };
    case "tool-result":
      return { type: item.type, text: clampItemText(item.output) };
    case "thought":
    case "message":
      return { type: item.type, text: clampItemText(item.text) };
    default:
      return { type: item.type };
  }
};

type SessionView = typeof sessionViewValidator.type;

/** Member names by user id (one Better Auth read per query). */
type MemberNames = ReadonlyMap<string, string>;

const memberNamesOf = async (
  ctx: QueryCtx,
  organizationId: string
): Promise<MemberNames> =>
  new Map(
    (await workspaceMembers(ctx, organizationId)).map((member) => [
      member.userId,
      member.name,
    ])
  );

/** A member name for attribution; someone who left reads "A former member". */
const nameIn = (names: MemberNames, userId: string) =>
  names.get(userId) ?? "A former member";

/** `runAs` / `requestedBy` of a session view (docs/plans/team-launch.md 1.5). */
export const attributionOf = (
  session: Pick<Doc<"sessions">, "requestedByUserId" | "runAsUserId">,
  names: MemberNames
): Pick<SessionView, "requestedBy" | "runAs"> => {
  const { runAsUserId, requestedByUserId } = session;
  return {
    runAs: runAsUserId ? { kind: "workspace" } : null,
    requestedBy: requestedByUserId
      ? { userId: requestedByUserId, name: nameIn(names, requestedByUserId) }
      : null,
  };
};

const toView = async (
  ctx: QueryCtx,
  session: Doc<"sessions">,
  names: MemberNames,
  thread?: Doc<"threads"> | null
): Promise<SessionView | null> => {
  const owner = thread ?? (await ctx.db.get("threads", session.threadId));
  if (!owner) {
    return null;
  }
  const agent = await findAgent(ctx, owner._id, session.agentKey);
  const snapshotExpiresAt = sessionSnapshotExpiresAt(session);
  const transcriptExpiresAt = sessionTranscriptExpiresAt(session);
  return {
    ...session,
    ...attributionOf(session, names),
    ...(snapshotExpiresAt === undefined ? {} : { snapshotExpiresAt }),
    ...(transcriptExpiresAt === undefined ? {} : { transcriptExpiresAt }),
    thread: {
      _id: owner._id,
      key: threadKey(owner.number),
      title: owner.title,
    },
    agent: agent
      ? {
          key: agent.key,
          name: agent.name,
          roleLabel: agent.roleLabel,
          status: agent.status,
          activity: agent.activity,
          current: agent.sessionId === session._id,
        }
      : null,
  };
};

/** One session with its transcript (oldest first, last 1000 items). */
export const get = query({
  args: { sessionId: v.id("sessions") },
  returns: v.union(
    v.null(),
    v.object({
      session: sessionViewValidator,
      items: v.array(schema.doc("sessionItems")),
    })
  ),
  handler: async (ctx, { sessionId }) => {
    const actor = await threadReader(ctx);
    const session = actor ? await ctx.db.get("sessions", sessionId) : null;
    if (
      !(actor && session) ||
      session.organizationId !== actor.organizationId
    ) {
      return null;
    }
    const names = await memberNamesOf(ctx, actor.organizationId);
    const [view, items] = await Promise.all([
      toView(ctx, session, names),
      ctx.db
        .query("sessionItems")
        .withIndex("by_sessionId_and_seq", (q) => q.eq("sessionId", sessionId))
        .order("desc")
        .take(MAX_SESSION_ITEMS_READ),
    ]);
    return view ? { session: view, items: items.reverse() } : null;
  },
});

/**
 * The thread's sessions (every run of every worker), oldest first, each with
 * its latest transcript item (`lastItem`) for the agents panel's live line.
 */
export const listForThread = query({
  args: { threadId: v.id("threads") },
  returns: v.array(threadSessionViewValidator),
  handler: async (ctx, { threadId }) => {
    const actor = await threadReader(ctx);
    const thread = actor ? await ctx.db.get("threads", threadId) : null;
    if (!(actor && thread) || thread.organizationId !== actor.organizationId) {
      return [];
    }
    const sessions = await ctx.db
      .query("sessions")
      .withIndex("by_threadId_and_agentKey", (q) => q.eq("threadId", threadId))
      .take(MAX_LIST_SESSIONS);
    sessions.sort((a, b) => a.startedAt - b.startedAt);
    const names = await memberNamesOf(ctx, actor.organizationId);
    const views = await Promise.all(
      sessions.map(async (session) => {
        const view = await toView(ctx, session, names, thread);
        if (!view) {
          return null;
        }
        const lastItem = await lastItemOf(ctx, session._id);
        return lastItem ? { ...view, lastItem } : view;
      })
    );
    return views.filter((view) => view !== null);
  },
});

/** Sessions of the active workspace, most recently updated first (max 100). */
export const listForWorkspace = query({
  args: { state: v.optional(sessionStateValidator) },
  returns: v.array(sessionViewValidator),
  handler: async (ctx, { state }) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return [];
    }
    const ordered = ctx.db
      .query("sessions")
      .withIndex("by_organizationId_and_updatedAt", (q) =>
        q.eq("organizationId", actor.organizationId)
      )
      .order("desc");
    const sessions = await (state === undefined
      ? ordered
      : ordered.filter((q) => q.eq(q.field("state"), state))
    ).take(MAX_LIST_SESSIONS);
    const names = await memberNamesOf(ctx, actor.organizationId);
    const views = await Promise.all(
      sessions.map((session) => toView(ctx, session, names))
    );
    return views.filter((view): view is SessionView => view !== null);
  },
});

// ---- Driving ---------------------------------------------------------------------

const loadDriven = async (
  ctx: MutationCtx,
  sessionId: Doc<"sessions">["_id"],
  organizationId: string
) => {
  const session = await requireSession(ctx, sessionId, organizationId);
  const thread = await requireThread(ctx, session.threadId, organizationId);
  return { session, thread };
};

const shortSha = (sha: string) => sha.slice(0, SHORT_SHA);

/** `c4e5728 "Document truncate()"` for up to five commits. */
const commitsText = (commits: readonly { sha: string; subject: string }[]) => {
  const named = commits
    .slice(-COMMITS_IN_TEXT)
    .map(
      (commit) =>
        `${shortSha(commit.sha)}${commit.subject ? ` "${clipLine(commit.subject, SUBJECT_MAX)}"` : ""}`
    );
  const more = commits.length - named.length;
  return `${named.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
};

/**
 * The orchestrator's hand-back wake: what was pushed while the person drove
 * and their last instruction to the CLI.
 */
export const handBackText = (input: {
  agentKey: string;
  commits: readonly { sha: string; subject: string }[];
  lastInstruction: string | null;
  name: string;
}): string => {
  const parts = [`${input.name} handed back @${input.agentKey}.`];
  parts.push(
    input.commits.length > 0
      ? `While they drove, it pushed ${commitsText(input.commits)}.`
      : "No new commits while they drove."
  );
  if (input.lastInstruction) {
    parts.push(
      `Their last instruction to it: "${clipLine(input.lastInstruction, INSTRUCTION_MAX)}"`
    );
  }
  return parts.join(" ");
};

/** The latest transcript message `authorKey` sent to the session. */
const lastDriverMessage = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  authorKey: string
): Promise<string | null> => {
  const recent = await ctx.db
    .query("sessionItems")
    .withIndex("by_sessionId_and_seq", (q) => q.eq("sessionId", session._id))
    .order("desc")
    .take(DRIVER_ITEMS_SCAN);
  const last = recent.find(
    (item) => item.type === "message" && item.authorId === authorKey
  );
  return last?.type === "message" ? last.text : null;
};

/**
 * While Remote Control is live only the person connected may end it (or
 * hand the session back): it runs under their own claude.ai login.
 */
const requireRemoteControlOwner = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  actorUserId: string
) => {
  const rc = session.remoteControl;
  if (!(rc && isRemoteControlLive(session)) || rc.userId === actorUserId) {
    return;
  }
  const name = await memberName(ctx, session.organizationId, rc.userId);
  throw threadError(
    "conflict",
    `${name} has this session open in Claude Code. Only they can end it.`
  );
};

/**
 * Continue in Claude opens the session in the claude.ai account of the
 * workspace's Claude connection, so only the member who connected it may
 * start it (D7). Everyone else is told who can.
 */
const requireClaudeConnector = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  actorUserId: string
) => {
  const row = await findWorkspaceConnection(ctx, {
    organizationId: session.organizationId,
    harnessId: "claude-code",
  });
  const connector = row?.status === "connected" ? row.addedByUserId : undefined;
  if (connector === actorUserId) {
    return;
  }
  if (!connector) {
    throw threadError(
      "REMOTE_CONTROL_LOGIN_REQUIRED",
      "Sign in to Claude in Settings > Harnesses for Continue in Claude first."
    );
  }
  const name = await memberName(ctx, session.organizationId, connector);
  const who = name === "Someone" ? "the member" : name;
  throw threadError(
    "forbidden",
    `Only ${who}, who connected Claude, can continue this in Claude.`
  );
};

/**
 * Marks Remote Control `ending` and asks the runtime to stop it (again, if
 * it was already ending: the runtime call is idempotent and only its
 * confirmation or callback ends it here).
 */
const requestRemoteControlStop = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
) => {
  const rc = session.remoteControl;
  if (!(rc && isRemoteControlLive(session))) {
    return;
  }
  if (rc.status !== "ending") {
    await ctx.db.patch("sessions", session._id, {
      remoteControl: { ...rc, status: "ending" },
      updatedAt: Date.now(),
    });
  }
  await ctx.scheduler.runAfter(0, internal.threadRuns.stopRemoteControlRun, {
    sessionId: session._id,
    startedAt: rc.startedAt,
    attempt: 0,
  });
};

/** A human drives the session: their messages go straight to the CLI. */
export const takeOver = mutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const actor = await requireSessionDriver(ctx);
    const { session, thread } = await loadDriven(
      ctx,
      sessionId,
      actor.organizationId
    );
    if (isTerminalSession(session.state)) {
      throw threadError("conflict", "This session has ended.");
    }
    if (session.driver.kind === "human") {
      if (session.driver.userId === actor.userId) {
        return null;
      }
      throw threadError(
        "conflict",
        "Someone else is driving this session. Ask them to hand it back."
      );
    }
    await ctx.db.patch("sessions", session._id, {
      driver: { kind: "human", userId: actor.userId },
      driverCommits: [],
      updatedAt: Date.now(),
    });
    await addHumanUser(ctx, thread, actor.userId);
    await setActingUser(ctx, thread, actor.userId);
    const agent = await sessionAgent(ctx, session);
    if (agent) {
      await setAgentStatus(
        ctx,
        agent,
        "paused",
        "Paused while a person drives"
      );
    }
    await postEvent(ctx, thread, {
      actorId: userKey(actor.userId),
      kind: "takeover",
      text: `took over @${session.agentKey}'s session`,
    });
    return null;
  },
});

/** Gives the session back to its agent and wakes the orchestrator. */
export const handBack = mutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const actor = await requireSessionDriver(ctx);
    const { session, thread } = await loadDriven(
      ctx,
      sessionId,
      actor.organizationId
    );
    if (session.driver.kind !== "human") {
      return null;
    }
    // Live Remote Control: only its person hands back, and it ends.
    await requireRemoteControlOwner(ctx, session, actor.userId);
    await requestRemoteControlStop(ctx, session);
    const driverId = session.driver.userId;
    const driverCommits = session.driverCommits ?? [];
    await ctx.db.patch("sessions", session._id, {
      driver: { kind: "agent" },
      driverCommits: [],
      updatedAt: Date.now(),
    });
    await setActingUser(ctx, thread, actor.userId);
    const agent = await sessionAgent(ctx, session);
    if (agent && !isTerminalSession(session.state)) {
      await setAgentStatus(
        ctx,
        agent,
        session.state === "running" ? "working" : "done",
        "Handed back"
      );
    }
    await postEvent(ctx, thread, {
      actorId: userKey(actor.userId),
      kind: "handback",
      text: `handed @${session.agentKey}'s session back`,
    });
    const name = await memberName(ctx, actor.organizationId, actor.userId);
    const lastInstruction = await lastDriverMessage(
      ctx,
      session,
      userKey(driverId)
    );
    await wakeOwner(ctx, thread._id, session.agentKey, {
      kind: "handback",
      text: handBackText({
        agentKey: session.agentKey,
        commits: driverCommits,
        lastInstruction,
        name,
      }),
      payload: { sessionId: session._id, agentKey: session.agentKey },
    });
    return null;
  },
});

/** The driver's message to the CLI (POST /run/message). */
export const sendAsDriver = mutation({
  args: { sessionId: v.id("sessions"), text: v.string() },
  returns: v.null(),
  handler: async (ctx, { sessionId, text }) => {
    const actor = await requireSessionDriver(ctx);
    const { session } = await loadDriven(ctx, sessionId, actor.organizationId);
    if (
      session.driver.kind !== "human" ||
      session.driver.userId !== actor.userId
    ) {
      throw threadError("conflict", "Take over the session first.");
    }
    const trimmed = text.trim();
    if (trimmed.length === 0 || trimmed.length > HUMAN_MESSAGE_MAX) {
      throw threadError(
        "invalid",
        `Messages are 1-${HUMAN_MESSAGE_MAX} characters.`
      );
    }
    const result = await forwardToSession(ctx, session, {
      asDriver: true,
      authorKey: userKey(actor.userId),
      text: trimmed,
    });
    if (result === "ended") {
      throw threadError("conflict", "This session has ended.");
    }
    if (result === "remote-control") {
      throw threadError(
        "conflict",
        "This session is open in Claude Code. Continue there, or end Remote Control first."
      );
    }
    if (result === "not-started") {
      throw threadError(
        "unavailable",
        "The session is still starting. Try again in a moment."
      );
    }
    return null;
  },
});

/** Stops the session (container torn down by the runtime). */
export const stop = mutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const actor = await requireSessionDriver(ctx);
    const { session, thread } = await loadDriven(
      ctx,
      sessionId,
      actor.organizationId
    );
    await stopSession(ctx, thread, session, userKey(actor.userId));
    return null;
  },
});

// ---- Suspend / resume -------------------------------------------------------------

const SUSPENDED_ACTIVITY = "Paused (workspace saved)";

/**
 * Pauses a session: the runtime kills a running turn, saves the workspace
 * and the CLI conversation to R2 and frees the container. Not terminal: a
 * resume or any message brings it back with its context. Idempotent.
 */
export const suspend = mutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const actor = await requireSessionDriver(ctx);
    const { session, thread } = await loadDriven(
      ctx,
      sessionId,
      actor.organizationId
    );
    if (isTerminalSession(session.state)) {
      throw threadError("conflict", "This session has ended.");
    }
    if (session.state === "suspended") {
      return null;
    }
    if (isRemoteControlLive(session)) {
      throw threadError(
        "conflict",
        "This session is open in Claude Code. End Remote Control before pausing it."
      );
    }
    if (!(session.runnerName && session.runAsUserId)) {
      throw threadError(
        "unavailable",
        "The session is still starting. Try again in a moment."
      );
    }
    const wasRunning = session.state === "running";
    const now = Date.now();
    await ctx.db.patch("sessions", session._id, {
      state: "suspended",
      suspendedAt: now,
      suspendReason: "manual",
      suspendedBy: actor.userId,
      updatedAt: now,
    });
    const agent = await sessionAgent(ctx, session);
    if (agent && session.driver.kind === "agent") {
      await setAgentStatus(ctx, agent, "paused", SUSPENDED_ACTIVITY);
    }
    await ctx.scheduler.runAfter(0, internal.threadRuns.suspendRun, {
      sessionId: session._id,
    });
    await postEvent(ctx, thread, {
      actorId: userKey(actor.userId),
      kind: "status",
      text: `paused @${session.agentKey}'s session`,
    });
    if (wasRunning && session.driver.kind === "agent") {
      // Its turn was cut: no turn-finished wake will come.
      await wakeOwner(ctx, thread._id, session.agentKey, {
        kind: "worker-suspended",
        text: `A person paused @${session.agentKey}'s session mid-turn; its workspace is saved and they will start it again when ready (the cut turn re-runs then if it hadn't started). You can't message it while it is paused: wait for them, or delegate work that can't wait (it goes to a new worker).`,
        payload: { sessionId: session._id, agentKey: session.agentKey },
      });
    }
    return null;
  },
});

const RESTARTING_ACTIVITY = "Restarting";

/**
 * Whether a finished or failed session can be reopened: it ran in the
 * runtime (runner + run-as user) and it is its agent's newest session in
 * the thread (a newer one is the one to continue).
 */
const requireReopenable = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
) => {
  if (!(session.runnerName && session.runAsUserId)) {
    throw threadError(
      "conflict",
      "This session never started, so it can't be restarted."
    );
  }
  const siblings = await ctx.db
    .query("sessions")
    .withIndex("by_threadId_and_agentKey", (q) =>
      q.eq("threadId", session.threadId).eq("agentKey", session.agentKey)
    )
    .take(MAX_LIST_SESSIONS);
  const newer = siblings.some(
    (other) => other._id !== session._id && other.startedAt > session.startedAt
  );
  if (newer) {
    throw threadError(
      "conflict",
      `@${session.agentKey} has a newer session. Restart that one instead.`
    );
  }
};

/**
 * Reopens a finished / failed session (the runtime restores its kept
 * workspace and conversation, or clones the branch and starts a new
 * conversation): `waiting`, end fields cleared, the agent active again,
 * a timeline event. Returns the reopened document.
 */
/** Who reopens a session: a member, or the system (e.g. PR feedback). */
export type ReopenActor =
  | { kind: "user"; userId: string }
  | { kind: "system"; label: string };

export const reopenSession = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  thread: Doc<"threads">,
  actor: ReopenActor
): Promise<Doc<"sessions">> => {
  await requireReopenable(ctx, session);
  const wasBlocked = isBlockedSession(session);
  const now = Date.now();
  await ctx.db.patch("sessions", session._id, {
    state: "waiting",
    endedAt: undefined,
    endReason: undefined,
    error: undefined,
    errorCode: undefined,
    limitResetsAt: undefined,
    suspendedAt: undefined,
    suspendReason: undefined,
    suspendedBy: undefined,
    reopenPending: true,
    updatedAt: now,
  });
  if (wasBlocked) {
    // Its `connection` inbox row is done (it runs again).
    await resolveConnectionRows(ctx, thread._id, session._id);
  }
  const agent = await sessionAgent(ctx, session);
  if (agent) {
    if (agent.sessionId !== session._id) {
      await ctx.db.patch("threadAgents", agent._id, { sessionId: session._id });
    }
    await setAgentStatus(ctx, agent, "working", RESTARTING_ACTIVITY);
  }
  await postEvent(ctx, thread, {
    ...(actor.kind === "user" ? { actorId: userKey(actor.userId) } : {}),
    kind: "status",
    text: `restarted @${session.agentKey}'s session`,
  });
  return (await ctx.db.get("sessions", session._id)) ?? session;
};

/**
 * Brings a session back (state `waiting`). Suspended: its container is
 * restored. Finished or failed: reopened when it is its agent's newest
 * session in the thread and it ran in the runtime (see `reopenSession`).
 * Idempotent for a session that is already live.
 */
export const resume = mutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const actor = await requireSessionDriver(ctx);
    const { session, thread } = await loadDriven(
      ctx,
      sessionId,
      actor.organizationId
    );
    if (isBlockedSession(session) && !session.runnerName) {
      // Never started: started again as the person restarting it.
      await restartBlockedSession(ctx, session, thread, actor.userId);
      return null;
    }
    if (isTerminalSession(session.state)) {
      await setActingUser(ctx, thread, actor.userId);
      await reopenSession(ctx, session, thread, {
        kind: "user",
        userId: actor.userId,
      });
      await ctx.scheduler.runAfter(0, internal.threadRuns.resumeRun, {
        sessionId: session._id,
      });
      return null;
    }
    if (session.state !== "suspended") {
      return null;
    }
    await ctx.db.patch("sessions", session._id, {
      state: "waiting",
      suspendedAt: undefined,
      suspendReason: undefined,
      suspendedBy: undefined,
      updatedAt: Date.now(),
    });
    await setActingUser(ctx, thread, actor.userId);
    await restoreAgentAfterResume(ctx, session);
    await ctx.scheduler.runAfter(0, internal.threadRuns.resumeRun, {
      sessionId: session._id,
    });
    await postEvent(ctx, thread, {
      actorId: userKey(actor.userId),
      kind: "status",
      text: `resumed @${session.agentKey}'s session`,
    });
    return null;
  },
});

const USAGE_LIMIT_RESUME_TEXT =
  "The usage limit has reset. Check `git status` and `git log` to see what you already did, then continue the task from where you stopped.";

/**
 * Restarts a session the usage limit stopped, once the limit reset
 * (scheduled by sessionCapacity.resumeAfterLimit / resumeNext; lives here
 * because it reopens the session). A session restarted or replaced since,
 * or on a closed thread, is left alone; one that can't be reopened gets a
 * status event instead.
 */
export const restartAfterUsageLimit = internalMutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (session?.state !== "failed" || session.errorCode !== "usage_limit") {
      return null;
    }
    const thread = await ctx.db.get("threads", session.threadId);
    if (!thread || CLOSED_THREAD_STATUSES.has(thread.status)) {
      return null;
    }
    let reopened: Doc<"sessions">;
    try {
      reopened = await reopenSession(ctx, session, thread, {
        kind: "system",
        label: "usage limit reset",
      });
    } catch {
      await postEvent(ctx, thread, {
        kind: "status",
        text: `couldn't restart @${session.agentKey} after the usage limit reset; delegate again`,
      });
      return null;
    }
    await forwardToSession(ctx, reopened, {
      authorKey: "handoff",
      text: USAGE_LIMIT_RESUME_TEXT,
    });
    return null;
  },
});

/** The agent's line after a resume (only if the suspend set it). */
const restoreAgentAfterResume = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
) => {
  const agent = await sessionAgent(ctx, session);
  if (agent?.status !== "paused") {
    return;
  }
  if (session.driver.kind === "human") {
    await setAgentStatus(ctx, agent, "paused", "Waiting for its driver");
    return;
  }
  if (agent.activity === SUSPENDED_ACTIVITY) {
    await setAgentStatus(ctx, agent, "done", "Resumed");
  }
};

// ---- Runtime callback ----------------------------------------------------------------

const RAW_ERROR_MAX = 4000;
const RAW_OUTPUT_MAX = 2000;
const WAKE_DETAIL_MAX = 300;
const EXIT_CODE = /exited with code (?<code>-?\d+)/u;

/**
 * A session that ended: its MCP session tokens and any unposted report go,
 * and a Remote Control still marked on is closed (the runtime ends it with
 * the container).
 */
const endWorkerAccess = async (ctx: MutationCtx, session: Doc<"sessions">) => {
  await deleteSessionTokens(ctx, session._id);
  await clearPendingReports(ctx, session._id);
  const rc = session.remoteControl;
  if (rc && isRemoteControlLive(session)) {
    await ctx.db.patch("sessions", session._id, {
      remoteControl: {
        ...rc,
        status: "ended",
        endedAt: Date.now(),
        endReason: "session-ended",
        url: undefined,
      },
    });
  }
};

/** A structured reason the runtime reported with `failed` (runProtocol.ts). */
export interface ReportedFailure {
  errorCode?: RunFailureCode;
  resetsAt?: number;
}

/** The structured reason a `failed` callback carried, if any. */
const reportedFailureOf = (event: RunEvent): ReportedFailure => ({
  ...(event.errorCode ? { errorCode: event.errorCode } : {}),
  ...(event.resetsAt === undefined ? {} : { resetsAt: event.resetsAt }),
});

/**
 * The blocked-run class of a failure: only the runtime's `errorCode` (no
 * guessing from text; an uncoded failure is an ordinary one).
 */
const failureClassOf = (reported: ReportedFailure): RunErrorClass | null => {
  if (reported.errorCode === "auth") {
    return { code: "needs_reconnect" };
  }
  if (reported.errorCode === "usage_limit") {
    return reported.resetsAt === undefined
      ? { code: "usage_limit" }
      : { code: "usage_limit", resetsAt: reported.resetsAt };
  }
  return null;
};

const USAGE_LIMIT_WAKE_NOTE =
  "The harness hit its plan's usage limit. Handoff restarts this run by itself when the limit resets. Do not retry or delegate this again: post once that it is waiting for the limit to reset, then wait.";

/** The transcript keeps the raw output when the stored line differs. */
const keepRawOutput = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  raw: string,
  shown: string
) => {
  if (raw === shown) {
    return;
  }
  const code = EXIT_CODE.exec(raw)?.groups?.code;
  await appendSessionItems(ctx, session, [
    {
      type: "tool-result",
      output: raw.slice(0, RAW_OUTPUT_MAX),
      ...(code === undefined ? {} : { exitCode: Number(code) }),
    },
  ]);
};

/**
 * A run stopped by its harness connection (rejected login or usage limit):
 * the session fails with the structured code (no `failure` inbox rows), its
 * agent and the timeline say why, one `connection` inbox item goes out and
 * the orchestrator is told to wait. A rejected login also asks the runtime
 * for the connection's real status, so Settings shows "reconnect".
 */
const blockFailedSession = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  raw: string,
  failure: RunErrorClass
) => {
  const label = harnessLabel(session.harnessId);
  const limited = failure.code === "usage_limit";
  const message = limited
    ? `${label} usage limit reached. The run can continue once it resets.`
    : `${label} rejected the workspace's login. Reconnect it in Settings > Harnesses, then retry.`;
  const now = Date.now();
  await endWorkerAccess(ctx, session);
  await ctx.db.patch("sessions", session._id, {
    state: "failed",
    endReason: "failed",
    error: message,
    errorCode: failure.code,
    limitResetsAt:
      failure.code === "usage_limit" ? failure.resetsAt : undefined,
    updatedAt: now,
    endedAt: now,
  });
  await release(ctx, session);
  if (failure.code === "usage_limit") {
    await onUsageLimit(ctx, session, failure.resetsAt);
  }
  if (session.runAsUserId) {
    // Claimed, maybe never confirmed started: stop whatever the runtime runs.
    await ctx.scheduler.runAfter(0, internal.threadRuns.stopRun, {
      sessionId: session._id,
    });
  }
  if (!limited) {
    await ctx.scheduler.runAfter(
      0,
      internal.harnesses.checkWorkspaceConnection,
      { organizationId: session.organizationId, harnessId: session.harnessId }
    );
  }
  await keepRawOutput(ctx, session, raw, message);
  const thread = await ctx.db.get("threads", session.threadId);
  if (!thread) {
    return;
  }
  const agent = await sessionAgent(ctx, session);
  if (agent) {
    await setAgentStatus(
      ctx,
      agent,
      "error",
      clipLine(
        limited
          ? `${label} usage limit reached`
          : `Waiting for ${label} to be reconnected`,
        ACTIVITY_MAX
      )
    );
  }
  const activityId = await postEvent(ctx, thread, {
    actorId: session.agentKey,
    kind: "status",
    text: `stopped: ${clipLine(message, ERROR_MAX)}`,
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
      text: `@${session.agentKey}'s run on ${label} stopped: ${message} ${limited ? USAGE_LIMIT_WAKE_NOTE : BLOCKED_WAKE_NOTE}`,
      payload: {
        sessionId: session._id,
        agentKey: session.agentKey,
        errorCode: failure.code,
      },
    });
  }
};

/**
 * Fails a session. A rejected login or a usage limit (the runtime's
 * `errorCode` on the `failed` callback) is a blocked run
 * (`needs_reconnect` / `usage_limit`, see blockFailedSession). Otherwise
 * the raw error stays on the session (and as a tool-result in its
 * transcript); the agent, the timeline event and the orchestrator get one
 * short sentence (harnessModels.summarizeRunError).
 */
export const failSession = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  rawError: string,
  reported: ReportedFailure = {}
) => {
  const raw = rawError.trim().slice(0, RAW_ERROR_MAX) || "The run failed.";
  const failure = failureClassOf(reported);
  if (failure) {
    await blockFailedSession(ctx, session, raw, failure);
    return;
  }
  const summary = runErrorSummary({ ...session, error: raw });
  const now = Date.now();
  await endWorkerAccess(ctx, session);
  await ctx.db.patch("sessions", session._id, {
    state: "failed",
    endReason: "failed",
    error: raw,
    updatedAt: now,
    endedAt: now,
  });
  await release(ctx, session);
  if (session.runAsUserId) {
    // The runtime frees the container and drops any suspend snapshot (also
    // for a run whose start request timed out: its runner name is derived).
    await ctx.scheduler.runAfter(0, internal.threadRuns.stopRun, {
      sessionId: session._id,
    });
  }
  await keepRawOutput(ctx, session, raw, summary);
  const thread = await ctx.db.get("threads", session.threadId);
  if (!thread) {
    return;
  }
  const agent = await sessionAgent(ctx, session);
  if (agent) {
    await setAgentStatus(ctx, agent, "error", clipLine(summary, ACTIVITY_MAX));
  }
  await postEvent(ctx, thread, {
    actorId: session.agentKey,
    kind: "status",
    text: `hit an error and stopped: ${clipLine(summary, ERROR_MAX)}`,
  });
  await notifySessionFailed(ctx, session, summary); // inbox: failure rows
  if (session.driver.kind === "agent") {
    await wakeOwner(ctx, thread._id, session.agentKey, {
      kind: "worker-failed",
      text: `@${session.agentKey}'s run on ${runLabel(session.harnessId, session.modelId)} failed: ${summary}. Raw output: ${clipLine(raw, WAKE_DETAIL_MAX)}`,
      payload: { sessionId: session._id, agentKey: session.agentKey },
    });
  }
};

const toSessionItem = (item: RunItem, agentKey: string): SessionItemInput =>
  item.type === "message"
    ? { type: "message", authorId: agentKey, text: item.text }
    : item;

/** A call of a handoff worker tool (`mcp__handoff__post_progress`, ...). */
const isHandoffToolCall = (tool: string) =>
  tool.includes("handoff") &&
  WORKER_TOOL_NAMES.some((name) => tool.endsWith(name));

/**
 * One line for the agent panel from the latest transcript item. Handoff
 * worker tool calls keep the current line (post_progress just set it).
 */
const activityLine = (items: readonly RunItem[]): string | undefined => {
  const last = items.at(-1);
  if (!last) {
    return;
  }
  if (last.type === "tool-call" && isHandoffToolCall(last.tool)) {
    return;
  }
  switch (last.type) {
    case "tool-call":
      return clipLine(`${last.tool}: ${last.command}`, ACTIVITY_MAX);
    case "tool-result":
      return;
    default:
      return clipLine(last.text, ACTIVITY_MAX);
  }
};

const MERGE_SUBJECT =
  /^Merge (?:remote-tracking )?(?:branch )?'?(?:origin\/)?(?<base>[^\s',]+)/u;

/**
 * "Merged main into the branch" when every commit of the turn is a merge
 * (`Merge branch 'main' into ...`) and the turn's diff is empty; undefined
 * otherwise. An empty "+0 -0, 0 files" card says nothing.
 */
export const mergeOnlyFact = (
  result: RunResult,
  commits: readonly TurnCommit[]
): Fact | undefined => {
  const emptyDiff =
    (result.turnFilesChanged ?? 0) === 0 &&
    (result.turnAdditions ?? 0) === 0 &&
    (result.turnDeletions ?? 0) === 0;
  if (!emptyDiff || commits.length === 0) {
    return;
  }
  const bases: string[] = [];
  for (const commit of commits) {
    const base = MERGE_SUBJECT.exec(commit.subject)?.groups?.base;
    if (!base) {
      return;
    }
    bases.push(base);
  }
  return {
    label: "Merge",
    value: `Merged ${bases[0] ?? "the base branch"} into the branch`,
  };
};

/** Facts for a turn the runtime reported its own commits for. */
const turnFacts = (
  result: RunResult,
  commits: readonly TurnCommit[],
  branch: string | undefined
): Fact[] => {
  const [newest] = commits;
  if (!newest) {
    return [];
  }
  const facts: Fact[] = [];
  const resultBranch = result.branch ?? branch;
  if (resultBranch) {
    facts.push({ label: "Branch", value: resultBranch, mono: true });
  }
  const merged = mergeOnlyFact(result, commits);
  if (merged) {
    facts.push(merged);
  } else if (result.turnFilesChanged !== undefined) {
    facts.push({
      label: "Files changed",
      value: String(result.turnFilesChanged),
    });
  }
  if (
    !merged &&
    (result.turnAdditions !== undefined || result.turnDeletions !== undefined)
  ) {
    facts.push({
      label: "Diff",
      value: `+${result.turnAdditions ?? 0} -${result.turnDeletions ?? 0}`,
      mono: true,
    });
  }
  facts.push({
    label: commits.length > 1 ? `Commits (${commits.length})` : "Commit",
    value: shortSha(newest.sha),
    mono: true,
  });
  return facts;
};

/**
 * Facts for the `update` activity (branch, files changed, diff, commit) of
 * the commits this turn added. A turn that added no commits (a read-only
 * investigation, a re-run of the tests) gets none, even on a branch that
 * already has work. Older runtimes don't list the turn's commits: then any
 * change vs the base counts.
 */
export const updateFacts = (
  result: RunResult,
  branch: string | undefined
): Fact[] => {
  if (result.newCommits !== undefined) {
    return turnFacts(result, result.newCommits, branch);
  }
  const facts: Fact[] = [];
  const changedNothing =
    result.filesChanged === 0 ||
    (!result.pushed && result.filesChanged === undefined);
  if (changedNothing) {
    return facts;
  }
  const resultBranch = result.branch ?? branch;
  if (resultBranch) {
    facts.push({ label: "Branch", value: resultBranch, mono: true });
  }
  if (result.filesChanged !== undefined) {
    facts.push({ label: "Files changed", value: String(result.filesChanged) });
  }
  if (result.additions !== undefined || result.deletions !== undefined) {
    facts.push({
      label: "Diff",
      value: `+${result.additions ?? 0} -${result.deletions ?? 0}`,
      mono: true,
    });
  }
  if (result.commitSha) {
    facts.push({
      label: "Commit",
      value: result.commitSha.slice(0, SHORT_SHA),
      mono: true,
    });
  }
  return facts;
};

const RECENT_ITEMS = 20;
/** Final text sent to the summary model. */
const SUMMARY_SOURCE_MAX = 4000;

/** Whether the session's latest `message` item is the agent's, with `text`. */
const latestAgentMessage = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  text: string
) => {
  const recent = await ctx.db
    .query("sessionItems")
    .withIndex("by_sessionId_and_seq", (q) => q.eq("sessionId", session._id))
    .order("desc")
    .take(RECENT_ITEMS);
  const last = recent.find((item) => item.type === "message");
  return last?.type === "message" &&
    last.authorId === session.agentKey &&
    last.text.trim() === text
    ? last
    : null;
};

/**
 * The turn's final message in the session transcript, with the files it
 * presents. The runtime streams it as an `items` post first (already stored
 * by now), so the result text is only added when it isn't the agent's
 * latest message; then the files go on that one.
 */
const storeFinalMessage = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  result: RunResult
): Promise<void> => {
  const text = result.text.trim();
  const { attachments } = result;
  await notePresentedPaths(
    ctx,
    { _id: session.threadId, organizationId: session.organizationId },
    attachments
  );
  const echoed = await latestAgentMessage(ctx, session, text);
  if (echoed) {
    if (attachments) {
      await ctx.db.patch("sessionItems", echoed._id, { attachments });
    }
    return;
  }
  if (text) {
    await appendSessionItems(ctx, session, [
      {
        type: "message",
        authorId: session.agentKey,
        text,
        ...(attachments ? { attachments } : {}),
      },
    ]);
  }
};

/** Commits a human-driven turn pushed (the runtime's list, else HEAD). */
const pushedCommits = (result: RunResult): TurnCommit[] => {
  if (!(result.pushed || result.commitSha)) {
    return [];
  }
  if (result.newCommits !== undefined) {
    return result.newCommits;
  }
  return result.pushed && result.commitSha
    ? [{ sha: result.commitSha, subject: "" }]
    : [];
};

/**
 * A human-driven turn: no orchestrator wake, but commits it pushed are
 * remembered for the hand-back and shown as a short `update` from the
 * worker ("Pushed c4e5728 while @ziyad drove: ...").
 */
const finishDriverTurn = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  thread: Doc<"threads">,
  turn: { branch: string | undefined; pushFailed: boolean; result: RunResult }
) => {
  if (session.driver.kind !== "human") {
    return;
  }
  const { branch, result } = turn;
  // A failed push is reported by reportPushFailure: nothing reached GitHub.
  const commits = turn.pushFailed ? [] : pushedCommits(result);
  if (commits.length === 0) {
    return;
  }
  // Oldest first, so the hand-back reads in order.
  const ordered = [...commits].reverse();
  await ctx.db.patch("sessions", session._id, {
    driverCommits: [...(session.driverCommits ?? []), ...ordered].slice(
      -MAX_DRIVER_COMMITS
    ),
  });
  const { userId } = session.driver;
  const members = await workspaceMembers(
    ctx,
    thread.organizationId,
    (await threadAgents(ctx, thread._id)).map((row) => row.key)
  );
  const handle = members.find((member) => member.userId === userId)?.handle;
  const [newest] = commits;
  if (!newest) {
    return;
  }
  const earlier = commits.length - 1;
  const earlierText =
    earlier > 0 ? ` (+${earlier} earlier commit${earlier > 1 ? "s" : ""})` : "";
  const base = `Pushed ${shortSha(newest.sha)}${earlierText} while ${handle ? `@${handle}` : "a teammate"} drove`;
  // The commit subject is dropped whole when it would not fit: no cut-off card.
  const withSubject = newest.subject ? `${base}: ${newest.subject}` : "";
  const summary =
    withSubject && withSubject.length <= UPDATE_SUMMARY_MAX
      ? withSubject
      : `${base}.`;
  const facts = updateFacts(
    result.newCommits === undefined
      ? result
      : { ...result, newCommits: commits },
    branch
  );
  // Posted by the same scheduled path as agent turns (no model call: the
  // summary is already a plain sentence about the push).
  await ctx.scheduler.runAfter(
    0,
    internal.threadSummaries.summarizeAndPostUpdate,
    {
      sessionId: session._id,
      at: Date.now(),
      text: "",
      fallback: summary,
      ...(facts.length > 0 ? { facts } : {}),
    }
  );
  const fresh = await ctx.db.get("sessions", session._id);
  if (fresh) {
    await scheduleCiPoll(ctx, fresh, result.commitSha);
  }
};

/**
 * An agent turn's `update` card. With a `report_result` report for the turn
 * (handoff MCP worker tool), its own summary is the card, posted now
 * (workerReports.ts). Without one, the card is posted once, already
 * summarized (threadSummaries.ts), and the worker shows "Wrapping up…"
 * until then. `at` orders it by turn end.
 */
const postAgentTurnUpdate = async (
  ctx: MutationCtx,
  turn: {
    agent: Doc<"threadAgents"> | null;
    branch: string | undefined;
    /** The worker is sent on (cut-off turn): the summarized card wakes nobody. */
    continuing: boolean;
    /** The turn's commits didn't reach GitHub: the card says "(not pushed)". */
    pushFailed: boolean;
    result: RunResult;
    session: Doc<"sessions">;
    thread: Doc<"threads">;
  }
): Promise<"reported" | "summarizing"> => {
  const { agent, branch, pushFailed, result, session, thread } = turn;
  const facts = updateFacts(result, branch);
  const wake = {
    ...(branch ? { branch } : {}),
    pushed: result.pushed,
    ...(result.filesChanged === undefined
      ? {}
      : { filesChanged: result.filesChanged }),
  };
  const report = await takeReport(ctx, session._id);
  if (report) {
    const fresh = (await ctx.db.get("threads", thread._id)) ?? thread;
    await postReportedUpdate(ctx, session, fresh, {
      at: Date.now(),
      ...(result.attachments ? { attachments: result.attachments } : {}),
      report: pushFailed
        ? { ...report, summary: notPushedSummary(report.summary) }
        : report,
      facts: mergeReportFacts(report.facts, facts),
      wake,
    });
    return "reported";
  }
  if (agent) {
    await setAgentStatus(ctx, agent, "working", WRAPPING_UP);
  }
  const text = result.text.trim();
  await ctx.scheduler.runAfter(
    0,
    internal.threadSummaries.summarizeAndPostUpdate,
    {
      sessionId: session._id,
      at: Date.now(),
      text: text.slice(0, SUMMARY_SOURCE_MAX),
      fallback: clampSummary(text) || "Finished its turn.",
      ...(facts.length > 0 ? { facts } : {}),
      ...(result.attachments ? { attachments: result.attachments } : {}),
      ...(pushFailed ? { notPushed: true } : {}),
      ...(turn.continuing ? {} : { wake }),
    }
  );
  return "summarizing";
};

const BUDGET_ACTIVITY = "Paused at its session budget";
/** A read-only role's turn left changes: the runtime dropped them, nothing was pushed. */
export const READ_ONLY_DISCARD_TEXT =
  "uncommitted changes discarded (read-only role)";
const PUSH_FAILED_ACTIVITY = "Couldn't push its work";
const PUSH_STATUS_MAX = 200;
/** The branch on GitHub moved on: merge it in, then commit. */
const PUSH_DIVERGED_CODES: ReadonlySet<string> = new Set([
  "rejected",
  "diverged",
]);
/** Only a person can fix repository access. */
const PUSH_ACCESS_CODES: ReadonlySet<string> = new Set([
  "protected",
  "auth",
  "no_token",
]);
const TRAILING_STOP = /[.\s]+$/u;
/** Automatic continuations of cut-off turns in a row (then the owner decides). */
const MAX_CONTINUATIONS = 3;
const CONTINUE_TEXT =
  "You hit the per-turn time limit (or the turn was interrupted). Your work so far is committed. Continue from where you stopped; run long commands with a timeout.";

/**
 * The role's per-session budget (`budgetPerSessionUsd`): the turn that
 * reaches it leaves an agent-driven session suspended (workspace saved, no
 * more turns; isManuallySuspended keeps the orchestrator from messaging it)
 * with an `escalated` event, an inbox row for the escalation target, and its
 * orchestrator woken; when the turn already reported its result, only an
 * informational `status` event. A person who starts it again overrides the budget for
 * that session. `before` is the session's cost before this turn.
 */
const enforceSessionBudget = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  turn: {
    before: number;
    deltaUsd: number;
    /** The turn already reported its result: pause quietly. */
    reported: boolean;
    session: Doc<"sessions">;
  }
): Promise<void> => {
  const { before, deltaUsd, session } = turn;
  if (
    !(Number.isFinite(deltaUsd) && deltaUsd > 0) ||
    session.driver.kind !== "agent"
  ) {
    return;
  }
  const role = await ctx.db.get("agentRoles", session.roleId);
  if (!role) {
    return;
  }
  const cap = role.budgetPerSessionUsd;
  const spent = before + deltaUsd;
  if (!crossedCap(before, spent, cap)) {
    return;
  }
  const fresh = await ctx.db.get("sessions", session._id);
  if (
    !fresh ||
    isTerminalSession(fresh.state) ||
    fresh.state === "suspended" ||
    fresh.driver.kind !== "agent" ||
    isRemoteControlLive(fresh)
  ) {
    return;
  }
  const now = Date.now();
  await ctx.db.patch("sessions", fresh._id, {
    state: "suspended",
    suspendedAt: now,
    suspendReason: "manual",
    updatedAt: now,
  });
  const agent = await sessionAgent(ctx, fresh);
  if (agent) {
    await setAgentStatus(ctx, agent, "paused", BUDGET_ACTIVITY);
  }
  if (fresh.runnerName && fresh.runAsUserId) {
    await ctx.scheduler.runAfter(0, internal.threadRuns.suspendRun, {
      sessionId: fresh._id,
    });
  }
  if (turn.reported) {
    // Its work is reported (and its orchestrator woken with it): no alarm.
    await postEvent(ctx, thread, {
      actorId: fresh.agentKey,
      kind: "status",
      text: `reached its ${usd(cap)} session budget (${usd(spent)} spent) after reporting; its session is paused`,
    });
    return;
  }
  const owner = await ctx.db.get(
    "orchestrators",
    await spendOwnerOf(ctx, thread, agent)
  );
  await budgetNotice(ctx, thread._id, owner, {
    actorKey: fresh.agentKey,
    kind: "escalated",
    text: `stopped at its ${usd(cap)} session budget (${usd(spent)} spent); its session is paused`,
    title: `@${fresh.agentKey} stopped at its ${usd(cap)} session budget`,
    preview: `${usd(spent)} spent on this session. Start it again to let it continue, or raise the ${role.name} role's budget.`,
    sessionId: fresh._id,
  });
  await wakeOwner(ctx, thread._id, fresh.agentKey, {
    kind: "worker-budget",
    text: `@${fresh.agentKey}'s session reached its role's ${usd(cap)} per-session budget (${usd(spent)} spent) and was paused: it takes no more turns unless a person starts it again. Delegate what's left (it starts a new session with its own budget) or tell the people in the thread.`,
    payload: { sessionId: fresh._id, agentKey: fresh.agentKey },
  });
};

/** The runtime reported a failed commit or push for this turn. */
const isPushFailure = (event: RunEvent, result: RunResult): boolean =>
  Boolean(event.error) || result.pushState === "failed";

/** `sessions.pushError` for this turn: set, cleared by a push, or untouched. */
const pushErrorPatch = (
  session: Doc<"sessions">,
  turn: { event: RunEvent; pushFailed: boolean; result: RunResult },
  now: number
): Pick<Doc<"sessions">, "pushError"> | Record<string, never> => {
  if (turn.pushFailed) {
    const code = turn.result.pushErrorCode;
    return {
      pushError: {
        ...(code ? { code } : {}),
        message: pushErrorMessage(turn.event),
        at: now,
      },
    };
  }
  return turn.result.pushed && session.pushError
    ? { pushError: undefined }
    : {};
};

const pushErrorMessage = (event: RunEvent): string =>
  (event.error?.trim() || "The push failed.").slice(0, ERROR_MAX);

/** What the orchestrator should do about a failed push, by its code. */
const pushRetryNote = (
  code: string | undefined,
  branch: string | undefined
): string => {
  if (code !== undefined && PUSH_DIVERGED_CODES.has(code)) {
    const merge = `git merge origin/${branch ?? "<its branch>"}`;
    return `The branch on GitHub has commits the sandbox does not. Message the worker to run \`${merge}\` (never rebase), resolve conflicts and commit.`;
  }
  if (code !== undefined && PUSH_ACCESS_CODES.has(code)) {
    return "A person has to fix repository access: use request_human.";
  }
  return "Message the worker once to end a turn with no changes: Handoff pushes any unpushed commits at the end of every turn, so no new commit is needed (never an empty one). If it fails again, use request_human.";
};

/**
 * A turn whose commits didn't reach GitHub (the runtime's `error` on
 * `turn-finished`, or `pushState: "failed"`): the CI poll on the branch is
 * retired, the worker shows the error, the timeline says so, and an
 * agent-driven worker's orchestrator is told not to report the work as
 * done (queued in the same mutation as a reported turn's
 * `worker-finished`).
 */
const reportPushFailure = async (
  ctx: MutationCtx,
  turn: {
    branch: string | undefined;
    event: RunEvent;
    result: RunResult;
    session: Doc<"sessions">;
  }
) => {
  const { branch, session } = turn;
  const message = pushErrorMessage(turn.event);
  const code = turn.result.pushErrorCode;
  const fresh = await ctx.db.get("sessions", session._id);
  if (fresh?.ci?.state === "polling") {
    // Same seq with another state: the running poll chain retires.
    await ctx.db.patch("sessions", fresh._id, {
      ci: { ...fresh.ci, state: "timeout" },
    });
  }
  const agentDriven = session.driver.kind === "agent";
  const agent = agentDriven ? await sessionAgent(ctx, session) : null;
  if (agent) {
    await setAgentStatus(ctx, agent, "error", PUSH_FAILED_ACTIVITY);
  }
  const thread = await ctx.db.get("threads", session.threadId);
  if (!thread) {
    return;
  }
  await postEvent(ctx, thread, {
    actorId: session.agentKey,
    kind: "status",
    text: `couldn't push to ${branch ?? "its branch"}: ${clipLine(message, PUSH_STATUS_MAX)}`,
  });
  if (!agentDriven) {
    return;
  }
  const said = clipLine(message, WAKE_DETAIL_MAX).replace(TRAILING_STOP, "");
  await wakeOwner(ctx, thread._id, session.agentKey, {
    kind: "worker-push-failed",
    text: `@${session.agentKey}'s commits from this turn are NOT on GitHub: ${said}. Do not tell anyone this work is done, do not open or update a PR, and do not wait for CI on it. ${pushRetryNote(code, branch)}`,
    payload: {
      sessionId: session._id,
      agentKey: session.agentKey,
      code: code ?? null,
    },
  });
};

/** A push that only went through after Handoff merged rewritten history back. */
const noteHistoryRewrite = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  turn: { pushFailed: boolean; result: RunResult }
) => {
  if (
    turn.pushFailed ||
    !(turn.result.pushed && turn.result.historyRewritten)
  ) {
    return;
  }
  const thread = await ctx.db.get("threads", session.threadId);
  if (thread) {
    await postEvent(ctx, thread, {
      actorId: session.agentKey,
      kind: "status",
      text: "rewrote history; Handoff merged it back so it could be pushed",
    });
  }
};

/**
 * A turn cut short (`result.cutOff`: time limit or interruption). Up to
 * MAX_CONTINUATIONS times in a row the worker is sent on by Handoff (no
 * `worker-finished` wake for that turn); past that, or when it can't be
 * sent, the orchestrator gets a `worker-timeout` wake. A turn that
 * reported its result, or whose push failed, is left to those paths.
 */
const continueCutOffTurn = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  turn: {
    continuing: boolean;
    cutOff: RunResult["cutOff"];
    pushFailed: boolean;
    session: Doc<"sessions">;
    update: "reported" | "summarizing";
  }
) => {
  const { cutOff } = turn;
  if (cutOff === undefined || turn.pushFailed || turn.update === "reported") {
    return;
  }
  const session = await ctx.db.get("sessions", turn.session._id);
  if (!session) {
    return;
  }
  const done = session.continuations ?? 0;
  if (turn.continuing) {
    const sent = await forwardToSession(ctx, session, {
      authorKey: "handoff",
      text: CONTINUE_TEXT,
    });
    if (sent === "sent") {
      await ctx.db.patch("sessions", session._id, { continuations: done + 1 });
      return;
    }
  }
  const why =
    cutOff === "timeout" ? "hit the per-turn time limit" : "was interrupted";
  const again =
    done > 0
      ? ` again after ${done} automatic continuation${done > 1 ? "s" : ""}`
      : "";
  await wakeOwner(ctx, thread._id, session.agentKey, {
    kind: "worker-timeout",
    text: `@${session.agentKey}'s turn ${why}${again}. Its work so far is committed. Message it to continue (with long commands run under a timeout) or split the task; if it keeps happening, use request_human.`,
    payload: { sessionId: session._id, agentKey: session.agentKey, cutOff },
  });
};

const finishTurn = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  thread: Doc<"threads">,
  agent: Doc<"threadAgents"> | null,
  event: RunEvent
) => {
  const result: RunResult = event.result ?? { text: "", pushed: false };
  await storeFinalMessage(ctx, session, result);
  const branch = result.branch ?? session.branch;
  const pushFailed = isPushFailure(event, result);
  const now = Date.now();
  await ctx.db.patch("sessions", session._id, {
    state: "waiting",
    branch,
    updatedAt: now,
    ...pushErrorPatch(session, { event, pushFailed, result }, now),
    // A turn that ran to its end starts the continuation count over.
    ...(result.cutOff === undefined && session.continuations
      ? { continuations: 0 }
      : {}),
  });
  await release(ctx, session);
  if (result.discardedChanges) {
    await postEvent(ctx, thread, {
      actorId: session.agentKey,
      kind: "status",
      text: READ_ONLY_DISCARD_TEXT,
    });
  }
  const deltaUsd = result.costUsd ?? 0;
  const costs = { thread: thread.costUsd, session: session.costUsd };
  await addCost(ctx, thread, deltaUsd, { agent, session });
  const spend = {
    thread,
    agent,
    deltaUsd,
    threadCostBefore: costs.thread,
    session,
    sessionCostBefore: costs.session,
  };
  await noteHistoryRewrite(ctx, session, { pushFailed, result });
  if (session.driver.kind === "human") {
    await finishDriverTurn(ctx, session, thread, {
      branch,
      pushFailed,
      result,
    });
    if (agent) {
      await setAgentStatus(ctx, agent, "paused", "Waiting for its driver");
    }
    if (pushFailed) {
      await reportPushFailure(ctx, { branch, event, result, session });
    }
    await afterCost(ctx, spend);
    return;
  }
  const continuing =
    result.cutOff !== undefined &&
    !pushFailed &&
    (session.continuations ?? 0) < MAX_CONTINUATIONS;
  const update = await postAgentTurnUpdate(ctx, {
    session,
    thread,
    agent,
    result,
    branch,
    continuing,
    pushFailed,
  });
  if (pushFailed) {
    await reportPushFailure(ctx, { branch, event, result, session });
  } else if (result.pushed || result.commitSha) {
    const fresh = await ctx.db.get("sessions", session._id);
    if (fresh) {
      await scheduleCiPoll(ctx, fresh, result.commitSha);
    }
  }
  await enforceSessionBudget(ctx, thread, {
    session,
    before: costs.session,
    deltaUsd,
    reported: update === "reported",
  });
  await continueCutOffTurn(ctx, thread, {
    continuing,
    cutOff: result.cutOff,
    pushFailed,
    session,
    update,
  });
  await afterCost(ctx, spend);
};

type ApplyResult = "ignored" | "not_found" | "ok";

/** The callback's session, checked against its workspace and run-as user. */
const findRunSession = async (
  ctx: MutationCtx,
  event: RunEvent
): Promise<Doc<"sessions"> | null> => {
  const sessionId = ctx.db.normalizeId("sessions", event.sessionId);
  const session = sessionId ? await ctx.db.get("sessions", sessionId) : null;
  if (session?.organizationId !== event.organizationId) {
    return null;
  }
  // Every run is the workspace's; a runtime session started under a
  // member's login (before the workspace connection) may still report that
  // member until it is re-homed on its next request.
  const isRunAs =
    session.runAsUserId === undefined ||
    session.runAsUserId === event.userId ||
    session.runAsUserId === WORKSPACE_RUN_AS ||
    event.userId === WORKSPACE_RUN_AS;
  return isRunAs ? session : null;
};

interface RunContext {
  agent: Doc<"threadAgents"> | null;
  cli: { cliSessionId?: string };
  event: RunEvent;
  items: RunItem[];
  session: Doc<"sessions">;
  thread: Doc<"threads">;
}

/**
 * While a run streams its transcript, `updatedAt` moves at most this often:
 * each write to the session re-runs every list that shows it. The readers of
 * `updatedAt` work in minutes (sessionWatchdog.ts: 3 and 12), and any real
 * change (state, CLI conversation, a new start) is still written at once.
 */
export const PROGRESS_TOUCH_MS = 15_000;

const applyProgress = async (ctx: MutationCtx, run: RunContext) => {
  const { agent, session, event } = run;
  const now = Date.now();
  // A suspended session's killed turn may still flush its last items.
  const suspended = session.state === "suspended";
  const { cliSessionId } = run.cli;
  const changed =
    event.event === "started" ||
    !(suspended || session.state === "running") ||
    (cliSessionId !== undefined && cliSessionId !== session.cliSessionId);
  if (changed || now - session.updatedAt >= PROGRESS_TOUCH_MS) {
    await ctx.db.patch("sessions", session._id, {
      ...run.cli,
      ...(suspended ? {} : { state: "running" as const }),
      updatedAt: now,
    });
  }
  if (!agent || session.driver.kind !== "agent" || suspended) {
    return;
  }
  const fallback = event.event === "started" ? "Working" : agent.activity;
  const activity = activityLine(run.items) ?? fallback;
  // The same line again: the agent row (part of the same lists) can wait too.
  const shown =
    !changed &&
    agent.status === "working" &&
    agent.activity === activity &&
    now - (agent.lastActiveAt ?? 0) < PROGRESS_TOUCH_MS;
  if (!shown) {
    await setAgentStatus(ctx, agent, "working", activity);
  }
};

const applyStopped = async (ctx: MutationCtx, run: RunContext) => {
  if (run.session.reopenPending) {
    return; // The stop before the reopen, reported late.
  }
  const now = Date.now();
  await endWorkerAccess(ctx, run.session);
  await ctx.db.patch("sessions", run.session._id, {
    ...run.cli,
    state: "finished",
    endReason: "stopped",
    updatedAt: now,
    endedAt: now,
  });
  await release(ctx, run.session);
  if (run.agent && run.agent.status !== "error") {
    await setAgentStatus(ctx, run.agent, "done", "Stopped");
  }
};

/**
 * The runtime saved the session away (manual suspend confirmed, or its idle
 * watchdog). Idle suspends leave the agent's line alone.
 */
const applySuspended = async (ctx: MutationCtx, run: RunContext) => {
  const { session } = run;
  const now = Date.now();
  await ctx.db.patch("sessions", session._id, {
    ...run.cli,
    state: "suspended",
    suspendedAt: session.suspendedAt ?? now,
    suspendReason: session.suspendReason ?? run.event.reason ?? "idle",
    // Absent: this suspend left no snapshot (the resume clones).
    snapshotSavedAt: run.event.snapshotSavedAt,
    updatedAt: now,
  });
  await release(ctx, session);
};

/** The runtime woke the session (resume or a message): idle until a turn. */
const applyResumed = async (ctx: MutationCtx, run: RunContext) => {
  const { session, agent } = run;
  if (session.reopenPending) {
    // The runtime took the reopen: a late `stopped` applies again.
    await ctx.db.patch("sessions", session._id, {
      ...run.cli,
      reopenPending: undefined,
      updatedAt: Date.now(),
    });
    if (agent?.activity === RESTARTING_ACTIVITY) {
      await setAgentStatus(ctx, agent, "done", "Restarted");
    }
    return;
  }
  if (session.state !== "suspended") {
    return;
  }
  await ctx.db.patch("sessions", session._id, {
    ...run.cli,
    state: "waiting",
    suspendedAt: undefined,
    suspendReason: undefined,
    suspendedBy: undefined,
    updatedAt: Date.now(),
  });
  await restoreAgentAfterResume(ctx, session);
};

// ---- Continue in Claude (Remote Control) ------------------------------------------------

const RC_ACTIVITY = "In Claude Code (Remote Control)";
/** Sessions scanned for a user's live Remote Control (recently updated). */
const RC_SCAN_SESSIONS = 200;
/** Fresh git token for the runtime while Remote Control runs (they last 1 h). */
const RC_TOKEN_REFRESH_MS = 40 * 60_000;
const RC_NAME_MAX = 80;

/**
 * "Continue in Claude": the worker's Claude Code conversation opens in
 * claude.ai/code (Remote Control) under the caller's own claude.ai login.
 * Like `takeOver`, the caller becomes the driver (the orchestrator can't
 * message the worker meanwhile); the runtime refuses while a turn runs.
 * Watch `session.remoteControl` (`get` / `listForThread`): `starting`, then
 * `active` with `url`, then `ended` or `error`. Idempotent for the same
 * person. Errors: `REMOTE_CONTROL_LOGIN_REQUIRED` (sign in with
 * `harnesses.startLogin({ harnessId: "claude-code", mode:
 * "remote-control" })`), `REMOTE_CONTROL_UNSUPPORTED` (not a Claude Agent worker),
 * `conflict` (ended, busy, someone else drives), `unavailable` (starting).
 */
export const startRemoteControl = mutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const actor = await requireSessionDriver(ctx);
    const loaded = await loadDriven(ctx, sessionId, actor.organizationId);
    const { thread } = loaded;
    let { session } = loaded;
    if (session.harnessId !== "claude-code") {
      throw threadError(
        "REMOTE_CONTROL_UNSUPPORTED",
        "Continue in Claude only works for Claude Agent workers."
      );
    }
    if (isRemoteControlLive(session)) {
      if (session.remoteControl?.userId === actor.userId) {
        return null;
      }
      throw threadError(
        "conflict",
        "Someone else has this session open in Claude Code."
      );
    }
    if (
      session.driver.kind === "human" &&
      session.driver.userId !== actor.userId
    ) {
      throw threadError(
        "conflict",
        "Someone else is driving this session. Ask them to hand it back."
      );
    }
    await requireClaudeConnector(ctx, session, actor.userId);
    if (!(session.runnerName && session.runAsUserId)) {
      throw threadError(
        "unavailable",
        "The session is still starting. Try again in a moment."
      );
    }
    if (session.state === "running") {
      throw threadError(
        "conflict",
        "The worker is busy with a turn. Try again when it is idle."
      );
    }
    const hasLogin = await hasRemoteControlLogin(ctx, {
      organizationId: actor.organizationId,
    });
    if (!hasLogin) {
      throw threadError(
        "REMOTE_CONTROL_LOGIN_REQUIRED",
        "Sign in to Claude in Settings > Harnesses for Continue in Claude first."
      );
    }
    // Finished / failed: reopened here; the runtime reopens it and starts
    // Remote Control in one go (a fresh conversation if none was kept).
    if (isTerminalSession(session.state)) {
      session = await reopenSession(ctx, session, thread, {
        kind: "user",
        userId: actor.userId,
      });
    }
    const now = Date.now();
    const tookOver = session.driver.kind === "agent";
    await ctx.db.patch("sessions", session._id, {
      driver: { kind: "human", userId: actor.userId },
      ...(tookOver ? { driverCommits: [] } : {}),
      remoteControl: {
        status: "starting",
        userId: actor.userId,
        startedAt: now,
        tookOver,
      },
      updatedAt: now,
    });
    if (tookOver) {
      await addHumanUser(ctx, thread, actor.userId);
    }
    await setActingUser(ctx, thread, actor.userId);
    const agent = await sessionAgent(ctx, session);
    if (agent) {
      await setAgentStatus(ctx, agent, "paused", "Opening in Claude Code");
    }
    await postEvent(ctx, thread, {
      actorId: userKey(actor.userId),
      kind: "takeover",
      text: `continued @${session.agentKey}'s session in Claude Code`,
    });
    const name = clipLine(
      `${threadKey(thread.number)} @${session.agentKey}: ${thread.title}`,
      RC_NAME_MAX
    );
    await ctx.scheduler.runAfter(0, internal.threadRuns.startRemoteControlRun, {
      sessionId: session._id,
      driverUserId: actor.userId,
      name,
    });
    return null;
  },
});

/**
 * Ends Remote Control (the runtime types `/exit`, then kills it). The
 * session stays with its human driver; hand it back as usual. Idempotent.
 */
export const stopRemoteControl = mutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const actor = await requireSessionDriver(ctx);
    const { session } = await loadDriven(ctx, sessionId, actor.organizationId);
    await requireRemoteControlOwner(ctx, session, actor.userId);
    await requestRemoteControlStop(ctx, session);
    return null;
  },
});

/**
 * Ends live Remote Control runs in the workspace: every one (the Claude
 * connection was disconnected or replaced), or only `userId`'s.
 */
export const stopRemoteControlsOf = internalMutation({
  args: { organizationId: v.string(), userId: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { organizationId, userId }) => {
    const recent = await ctx.db
      .query("sessions")
      .withIndex("by_organizationId_and_updatedAt", (q) =>
        q.eq("organizationId", organizationId)
      )
      .order("desc")
      .take(RC_SCAN_SESSIONS);
    const live = recent.filter(
      (session) =>
        (userId === undefined || session.remoteControl?.userId === userId) &&
        isRemoteControlLive(session)
    );
    for (const session of live) {
      // biome-ignore lint/performance/noAwaitInLoops: a handful of sessions.
      await requestRemoteControlStop(ctx, session);
    }
    return null;
  },
});

const RC_END_TEXT: Record<RemoteControlEndReason, string> = {
  exited: "closed Claude Code",
  stopped: "ended Remote Control",
  timeout: "Remote Control reached its time limit",
  error: "Remote Control failed",
  "session-ended": "Remote Control ended with the session",
};

/**
 * Remote Control ended (runtime callback, or a refused start). The person
 * keeps driving (they hand back when done, which wakes the orchestrator
 * with what was pushed); only a start that failed before it ever connected
 * gives a worker it took over back to its agent. Commits pushed after it
 * are recorded like a driven turn's.
 */
export const endRemoteControl = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  end: {
    credentialsLost?: boolean;
    error?: string;
    errorCode?: string;
    reason: RemoteControlEndReason;
    result?: RunResult;
  }
) => {
  const rc = session.remoteControl;
  if (end.credentialsLost && rc) {
    await markRemoteControlReconnect(ctx, {
      organizationId: session.organizationId,
    });
  }
  if (!(rc && isRemoteControlLive(session))) {
    return;
  }
  const now = Date.now();
  const failed = end.reason === "error";
  const giveBack = failed && rc.tookOver === true && rc.url === undefined;
  const branch = end.result?.branch ?? session.branch;
  await ctx.db.patch("sessions", session._id, {
    remoteControl: {
      status: failed ? "error" : "ended",
      userId: rc.userId,
      startedAt: rc.startedAt,
      endedAt: now,
      endReason: end.reason,
      ...(end.error ? { error: clipLine(end.error, ERROR_MAX) } : {}),
      ...(end.errorCode ? { errorCode: end.errorCode } : {}),
    },
    ...(giveBack
      ? { driver: { kind: "agent" as const }, driverCommits: [] }
      : {}),
    branch,
    updatedAt: now,
  });
  if (isTerminalSession(session.state)) {
    return;
  }
  const thread = await ctx.db.get("threads", session.threadId);
  if (!thread) {
    return;
  }
  const fresh = (await ctx.db.get("sessions", session._id)) ?? session;
  if (end.result) {
    await finishDriverTurn(ctx, fresh, thread, {
      branch,
      pushFailed: end.result.pushState === "failed",
      result: end.result,
    });
  }
  const agent = await sessionAgent(ctx, session);
  if (agent) {
    if (giveBack || fresh.driver.kind === "agent") {
      await setAgentStatus(ctx, agent, "done", "Back with its agent");
    } else {
      await setAgentStatus(ctx, agent, "paused", "Waiting for its driver");
    }
  }
  await postEvent(ctx, thread, {
    actorId: userKey(rc.userId),
    kind: "status",
    text: `${RC_END_TEXT[end.reason]} for @${session.agentKey}${end.error ? `: ${clipLine(end.error, ERROR_MAX)}` : ""}`,
  });
};

const applyRemoteControlStarted = async (ctx: MutationCtx, run: RunContext) => {
  const { session, event, agent } = run;
  const rc = session.remoteControl;
  if (rc?.status !== "starting" || !event.url) {
    return;
  }
  await ctx.db.patch("sessions", session._id, {
    ...run.cli,
    remoteControl: { ...rc, status: "active", url: event.url },
    updatedAt: Date.now(),
  });
  // Keeps the runtime's git token fresh for the push after it ends.
  await ctx.scheduler.runAfter(
    RC_TOKEN_REFRESH_MS,
    internal.threadRuns.refreshRemoteControlToken,
    { sessionId: session._id, startedAt: rc.startedAt }
  );
  if (agent) {
    await setAgentStatus(ctx, agent, "paused", RC_ACTIVITY);
  }
};

/** Applies a validated run callback; exported for tests. */
/**
 * The runtime uploads a Claude Code session's CLI conversation to R2 after
 * every turn and when Remote Control ends (session.ts `saveTranscript`):
 * these callbacks mark it saved (best effort there, approximate here).
 */
const markTranscriptSaved = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  event: RunEvent
): Promise<void> => {
  const saves =
    session.harnessId === "claude-code" &&
    (event.event === "turn-finished" ||
      event.event === "remote-control-ended") &&
    (event.cliSessionId ?? session.cliSessionId) !== undefined;
  if (saves) {
    await ctx.db.patch("sessions", session._id, {
      transcriptSavedAt: Date.now(),
    });
  }
};

const runSeqRow = async (
  ctx: QueryCtx | MutationCtx,
  sessionId: Doc<"sessions">["_id"]
) =>
  await ctx.db
    .query("sessionRunSeqs")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
    .first();

/**
 * The newest callback `seq` applied to a session (0 = none). It lives in its
 * own row because every callback moves it and a write to the session re-runs
 * every session list; `sessions.lastRunSeq` is where older sessions kept it.
 */
export const lastRunSeqOf = async (
  ctx: QueryCtx | MutationCtx,
  session: Doc<"sessions">
): Promise<number> =>
  Math.max(
    (await runSeqRow(ctx, session._id))?.seq ?? 0,
    session.lastRunSeq ?? 0
  );

/**
 * A callback with a `seq` at or below the last one applied was applied
 * already (a retried delivery) or is stale; a newer one is recorded. Events
 * without `seq` (older runtimes) always apply. `seq` must only grow over a
 * session's life (it is never reset here, also not on reopen).
 */
const isReplayedEvent = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  event: RunEvent
): Promise<boolean> => {
  if (event.seq === undefined) {
    return false;
  }
  const row = await runSeqRow(ctx, session._id);
  if (event.seq <= Math.max(row?.seq ?? 0, session.lastRunSeq ?? 0)) {
    return true;
  }
  if (row) {
    await ctx.db.patch("sessionRunSeqs", row._id, { seq: event.seq });
  } else {
    await ctx.db.insert("sessionRunSeqs", {
      sessionId: session._id,
      seq: event.seq,
    });
  }
  return false;
};

export const applyRunEventTo = async (
  ctx: MutationCtx,
  event: RunEvent
): Promise<ApplyResult> => {
  const session = await findRunSession(ctx, event);
  if (!session) {
    return "not_found";
  }
  if (isTerminalSession(session.state)) {
    // Ended elsewhere (e.g. stopped by the orchestrator): drop its MCP token.
    await endWorkerAccess(ctx, session);
    if (event.event === "remote-control-ended" && event.credentialsLost) {
      await markRemoteControlReconnect(ctx, {
        organizationId: session.organizationId,
      });
    }
    return "ignored";
  }
  if (await isReplayedEvent(ctx, session, event)) {
    return "ok";
  }
  const thread = await ctx.db.get("threads", session.threadId);
  if (!thread) {
    return "not_found";
  }
  const items = event.items ?? [];
  await appendSessionItems(
    ctx,
    session,
    items.map((item) => toSessionItem(item, session.agentKey))
  );
  const run: RunContext = {
    agent: await sessionAgent(ctx, session),
    cli: event.cliSessionId ? { cliSessionId: event.cliSessionId } : {},
    event,
    items,
    session,
    thread,
  };
  await markTranscriptSaved(ctx, session, event);
  switch (event.event) {
    case "started":
    case "items":
      await applyProgress(ctx, run);
      return "ok";
    case "turn-finished":
      await ctx.db.patch("sessions", session._id, run.cli);
      await finishTurn(ctx, session, thread, run.agent, event);
      return "ok";
    case "failed":
      await ctx.db.patch("sessions", session._id, run.cli);
      await failSession(
        ctx,
        session,
        event.error ?? "The harness run failed.",
        reportedFailureOf(event)
      );
      return "ok";
    case "suspended":
      await applySuspended(ctx, run);
      return "ok";
    case "resumed":
      await applyResumed(ctx, run);
      return "ok";
    case "remote-control-started":
      await applyRemoteControlStarted(ctx, run);
      return "ok";
    case "remote-control-ended":
      await endRemoteControl(ctx, session, {
        reason: event.remoteControlReason ?? "exited",
        ...(event.credentialsLost ? { credentialsLost: true } : {}),
        ...(event.error ? { error: event.error } : {}),
        ...(event.result ? { result: event.result } : {}),
      });
      return "ok";
    default:
      await applyStopped(ctx, run);
      return "ok";
  }
};

/** POST /harness/callback `kind: "run"` (harnessCallback.ts). */
export const applyRunEvent = internalMutation({
  args: runEventArgs,
  returns: v.union(
    v.literal("ok"),
    v.literal("ignored"),
    v.literal("not_found")
  ),
  handler: async (ctx, event) => await applyRunEventTo(ctx, event),
});
