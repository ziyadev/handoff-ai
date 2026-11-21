import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import { deleteSessionTokens } from "./apiTokens";
import { WORKER_TOOL_NAMES } from "./handoffTools/worker";
import { runErrorSummary, runLabel } from "./harnessModels";
import { notifySessionFailed } from "./inboxNotify";
import { wakeOwner } from "./orchestratorWake";
import type { RunEvent, RunItem, RunResult, TurnCommit } from "./runProtocol";
import { runEventArgs } from "./runProtocol";
import schema from "./schema";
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
  postEvent,
  sessionAgent,
  setAgentStatus,
  threadAgents,
  workspaceMembers,
} from "./threadCore";
import type { Fact, SessionItemInput } from "./threadModel";
import {
  clampSummary,
  clipLine,
  HUMAN_MESSAGE_MAX,
  isTerminalSession,
  MAX_LIST_SESSIONS,
  MAX_SESSION_ITEMS_READ,
  sessionStateValidator,
  threadError,
  threadKey,
  UPDATE_SUMMARY_MAX,
  userKey,
} from "./threadModel";
import { stopSession } from "./threadOps";
import { WRAPPING_UP } from "./threadSummaries";
import {
  clearPendingReports,
  mergeReportFacts,
  postReportedUpdate,
  takeReport,
} from "./workerReports";

// Harness sessions (one worker's run). Reads: any member. Driving (take over,
// hand back, driver messages, stop): `thread:handoff`. `applyRunEvent` applies
// the runtime Worker's run callback (harnessCallback.ts, `kind: "run"`).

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

const toView = async (
  ctx: QueryCtx,
  session: Doc<"sessions">,
  thread?: Doc<"threads"> | null
): Promise<SessionView | null> => {
  const owner = thread ?? (await ctx.db.get("threads", session.threadId));
  if (!owner) {
    return null;
  }
  const agent = await findAgent(ctx, owner._id, session.agentKey);
  return {
    ...session,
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
    const [view, items] = await Promise.all([
      toView(ctx, session),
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
    const views = await Promise.all(
      sessions.map(async (session) => {
        const view = await toView(ctx, session, thread);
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
    const views = await Promise.all(
      sessions.map((session) => toView(ctx, session))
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
    const driverId = session.driver.userId;
    const driverCommits = session.driverCommits ?? [];
    await ctx.db.patch("sessions", session._id, {
      driver: { kind: "agent" },
      driverCommits: [],
      updatedAt: Date.now(),
    });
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

// ---- Runtime callback ----------------------------------------------------------------

const RAW_ERROR_MAX = 4000;
const RAW_OUTPUT_MAX = 2000;
const WAKE_DETAIL_MAX = 300;
const EXIT_CODE = /exited with code (?<code>-?\d+)/u;

/**
 * Fails a session: the raw error stays on the session (and as a tool-result
 * in its transcript); the agent, the timeline event and the orchestrator get
 * one short sentence (harnessModels.summarizeRunError).
 */
/** A session that ended: its MCP session tokens and any unposted report go. */
const endWorkerAccess = async (ctx: MutationCtx, session: Doc<"sessions">) => {
  await deleteSessionTokens(ctx, session._id);
  await clearPendingReports(ctx, session._id);
};

export const failSession = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  rawError: string
) => {
  const raw = rawError.trim().slice(0, RAW_ERROR_MAX) || "The run failed.";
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
  if (raw !== summary) {
    const code = EXIT_CODE.exec(raw)?.groups?.code;
    await appendSessionItems(ctx, session, [
      {
        type: "tool-result",
        output: raw.slice(0, RAW_OUTPUT_MAX),
        ...(code === undefined ? {} : { exitCode: Number(code) }),
      },
    ]);
  }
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
  if (result.turnFilesChanged !== undefined) {
    facts.push({
      label: "Files changed",
      value: String(result.turnFilesChanged),
    });
  }
  if (
    result.turnAdditions !== undefined ||
    result.turnDeletions !== undefined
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
const isLatestAgentMessage = async (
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
  return (
    last?.type === "message" &&
    last.authorId === session.agentKey &&
    last.text.trim() === text
  );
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
  result: RunResult,
  branch: string | undefined
) => {
  if (session.driver.kind !== "human") {
    return;
  }
  const commits = pushedCommits(result);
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
    result: RunResult;
    session: Doc<"sessions">;
    thread: Doc<"threads">;
  }
) => {
  const { agent, branch, result, session, thread } = turn;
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
      report,
      facts: mergeReportFacts(report.facts, facts),
      wake,
    });
    return;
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
      wake,
    }
  );
};

const finishTurn = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  thread: Doc<"threads">,
  agent: Doc<"threadAgents"> | null,
  event: RunEvent
) => {
  const result: RunResult = event.result ?? { text: "", pushed: false };
  const text = result.text.trim();
  // The runtime streams the final message as an `items` post first (already
  // stored by now), so only add the result text when it isn't the agent's
  // latest message.
  const echoed = await isLatestAgentMessage(ctx, session, text);
  if (text && !echoed) {
    await appendSessionItems(ctx, session, [
      { type: "message", authorId: session.agentKey, text },
    ]);
  }
  const branch = result.branch ?? session.branch;
  await ctx.db.patch("sessions", session._id, {
    state: "waiting",
    branch,
    updatedAt: Date.now(),
  });
  await addCost(ctx, thread, result.costUsd ?? 0, { agent, session });
  if (session.driver.kind === "human") {
    await finishDriverTurn(ctx, session, thread, result, branch);
    if (agent) {
      await setAgentStatus(ctx, agent, "paused", "Waiting for its driver");
    }
    return;
  }
  await postAgentTurnUpdate(ctx, { session, thread, agent, result, branch });
  if (result.pushed || result.commitSha) {
    const fresh = await ctx.db.get("sessions", session._id);
    if (fresh) {
      await scheduleCiPoll(ctx, fresh, result.commitSha);
    }
  }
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
  const isRunAs =
    session.runAsUserId === undefined || session.runAsUserId === event.userId;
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

const applyProgress = async (ctx: MutationCtx, run: RunContext) => {
  const { agent, session, event } = run;
  await ctx.db.patch("sessions", session._id, {
    ...run.cli,
    state: "running",
    updatedAt: Date.now(),
  });
  if (!agent || session.driver.kind !== "agent") {
    return;
  }
  const fallback = event.event === "started" ? "Working" : agent.activity;
  await setAgentStatus(
    ctx,
    agent,
    "working",
    activityLine(run.items) ?? fallback
  );
};

const applyStopped = async (ctx: MutationCtx, run: RunContext) => {
  const now = Date.now();
  await endWorkerAccess(ctx, run.session);
  await ctx.db.patch("sessions", run.session._id, {
    ...run.cli,
    state: "finished",
    endReason: "stopped",
    updatedAt: now,
    endedAt: now,
  });
  if (run.agent && run.agent.status !== "error") {
    await setAgentStatus(ctx, run.agent, "done", "Stopped");
  }
};

/** Applies a validated run callback; exported for tests. */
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
    return "ignored";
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
      await failSession(ctx, session, event.error ?? "The harness run failed.");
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
