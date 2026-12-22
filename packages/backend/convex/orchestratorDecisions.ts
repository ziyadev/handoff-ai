import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { query } from "./_generated/server";
import { sessionEndOutcome } from "./agentActivity";
import { teamReader } from "./teamAccess";
import type { AgentStatus } from "./threadModel";
import { clipLine, threadKey } from "./threadModel";

// "Recent decisions" on an orchestrator's page: what it decided, merged from
// the rows that already record it, newest first. Sources:
// - signal routing (`signals.decision`, rules owned by this orchestrator);
// - timeline rows it wrote in threads it joined: delegations, hand-offs,
//   reports, approval requests, PRs its workers opened, merges, escalations;
// - standing decisions it noted on a thread (`threads.decisions`).
// Everything is bounded: the most recently joined threads, a few rows per
// activity type in each, and the newest signals of the workspace.

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
/** Threads the orchestrator joined most recently. */
const THREAD_SCAN = 15;
/** Agents read per thread (names, and which workers it owns). */
const AGENT_SCAN = 50;
/** Newest signals of the workspace checked for its routing decisions. */
const SIGNAL_SCAN = 200;
const DETAIL_MAX = 200;

/** Timeline types that record an orchestrator decision. */
const DECISION_TYPES = [
  "delegation",
  "handoff",
  "report",
  "approval",
  "pr",
  "event",
] as const;

const MERGED_PREFIX = "merged PR";

export const decisionKindValidator = v.union(
  v.literal("opened"),
  v.literal("delegated"),
  v.literal("handed-off"),
  v.literal("reported"),
  v.literal("approval"),
  v.literal("pr"),
  v.literal("merged"),
  v.literal("escalated"),
  v.literal("ignored"),
  v.literal("noted")
);
export type DecisionKind = Infer<typeof decisionKindValidator>;

const outcomeValidator = v.object({
  label: v.string(),
  tone: v.union(
    v.literal("success"),
    v.literal("warning"),
    v.literal("danger"),
    v.literal("neutral")
  ),
});
type Outcome = Infer<typeof outcomeValidator>;

export const decisionViewValidator = v.object({
  id: v.string(),
  kind: decisionKindValidator,
  summary: v.string(),
  detail: v.optional(v.string()),
  outcome: v.optional(outcomeValidator),
  /** The thread it happened in (`key` is "HND-12"). */
  thread: v.optional(v.object({ key: v.string(), title: v.string() })),
  /** The signal it routed (signal decisions). */
  signalId: v.optional(v.id("signals")),
  prUrl: v.optional(v.string()),
  at: v.number(),
});
export type DecisionView = Infer<typeof decisionViewValidator>;

type Activity = Doc<"threadActivities">;
type ActivityOf<T extends Activity["type"]> = Extract<Activity, { type: T }>;

const agentOutcome: Record<AgentStatus, Outcome> = {
  working: { label: "Working", tone: "neutral" },
  "needs-you": { label: "Needs you", tone: "warning" },
  done: { label: "Done", tone: "success" },
  error: { label: "Failed", tone: "danger" },
  paused: { label: "Paused", tone: "neutral" },
};

const verdictOutcome: Record<ActivityOf<"report">["verdict"], Outcome> = {
  clear: { label: "Clear", tone: "success" },
  "action-needed": { label: "Action needed", tone: "warning" },
  blocked: { label: "Blocked", tone: "danger" },
};

const approvalOutcome: Record<ActivityOf<"approval">["state"], Outcome> = {
  pending: { label: "Waiting", tone: "warning" },
  suggested: { label: "Suggested", tone: "neutral" },
  approved: { label: "Approved", tone: "success" },
  denied: { label: "Denied", tone: "danger" },
  superseded: { label: "Superseded", tone: "neutral" },
};

const prOutcome: Record<ActivityOf<"pr">["state"], Outcome> = {
  draft: { label: "Draft", tone: "neutral" },
  open: { label: "Open", tone: "neutral" },
  merged: { label: "Merged", tone: "success" },
  closed: { label: "Closed", tone: "neutral" },
};

const detailText = (text: string | undefined) =>
  text ? clipLine(text, DETAIL_MAX) : undefined;

/** What one thread tells the mapper: its key, the agents and who is "us". */
interface ThreadScope {
  agents: ReadonlyMap<string, Doc<"threadAgents">>;
  isLead: boolean;
  /** Agent keys this orchestrator answers for (its own and its workers'). */
  ownedKeys: ReadonlySet<string>;
  /** This orchestrator's agent key in the thread. */
  ownKey: string;
  ref: { key: string; title: string };
  /**
   * Workers whose current session was stopped before it delivered any
   * result (a stop, often the thread being cancelled): "Stopped", not Done.
   */
  stoppedKeys: ReadonlySet<string>;
}

const nameOf = (scope: ThreadScope, key: string) =>
  scope.agents.get(key)?.name ?? `@${key}`;

const STOPPED: Outcome = { label: "Stopped", tone: "neutral" };

const statusOf = (scope: ThreadScope, key: string): Outcome | undefined => {
  const agent = scope.agents.get(key);
  if (!agent) {
    return;
  }
  return agent.status === "done" && scope.stoppedKeys.has(key)
    ? STOPPED
    : agentOutcome[agent.status];
};

const eventDecision = (
  scope: ThreadScope,
  row: ActivityOf<"event">
): Omit<DecisionView, "id" | "at" | "thread"> | null => {
  if (
    row.kind === "status" &&
    row.authorKey === scope.ownKey &&
    row.text.startsWith(MERGED_PREFIX)
  ) {
    return {
      kind: "merged",
      summary: `Merged ${row.text.slice("merged ".length)}`,
      detail: detailText(scope.ref.title),
      outcome: { label: "Merged", tone: "success" },
    };
  }
  // Escalations are posted by the runtime without an actor, on the lead's behalf.
  const ours =
    row.authorKey === scope.ownKey ||
    (row.authorKey === undefined && scope.isLead);
  if (row.kind === "escalated" && ours) {
    return {
      kind: "escalated",
      summary: "Escalated to people",
      detail: detailText(row.text),
    };
  }
  return null;
};

/** One timeline row as a decision, or null when it isn't this orchestrator's. */
const activityDecision = (
  scope: ThreadScope,
  row: Activity
): Omit<DecisionView, "id" | "at" | "thread"> | null => {
  switch (row.type) {
    case "delegation":
      return row.fromId === scope.ownKey
        ? {
            kind: "delegated",
            summary: `Delegated to ${nameOf(scope, row.toId)}`,
            detail: detailText(row.summary ?? row.task),
            outcome: statusOf(scope, row.toId),
          }
        : null;
    case "handoff":
      return row.fromId === scope.ownKey
        ? {
            kind: "handed-off",
            summary: `Handed off to ${nameOf(scope, row.toId)}`,
            detail: detailText(row.summary ?? row.reason),
            outcome: statusOf(scope, row.toId),
          }
        : null;
    case "report":
      return row.authorId === scope.ownKey
        ? {
            kind: "reported",
            summary: `Reported back to ${nameOf(scope, row.toId)}`,
            detail: detailText(row.summary),
            outcome: verdictOutcome[row.verdict],
          }
        : null;
    case "approval":
      return row.authorId === scope.ownKey
        ? {
            kind: "approval",
            summary: "Asked for approval",
            detail: detailText(row.question),
            outcome: approvalOutcome[row.state],
          }
        : null;
    case "pr":
      return scope.ownedKeys.has(row.authorId)
        ? {
            kind: "pr",
            summary: `Opened PR #${row.number}`,
            detail: detailText(row.title),
            outcome: prOutcome[row.state],
            prUrl: row.url,
          }
        : null;
    case "event":
      return eventDecision(scope, row);
    default:
      return null;
  }
};

/**
 * Which of `keys` (delegation targets) are workers whose current session
 * ended stopped before it reported: one session read per done worker.
 */
const stoppedWorkers = async (
  ctx: QueryCtx,
  agents: ReadonlyMap<string, Doc<"threadAgents">>,
  keys: ReadonlySet<string>
): Promise<Set<string>> => {
  const stopped = await Promise.all(
    [...keys].map(async (key) => {
      const agent = agents.get(key);
      if (!(agent?.kind === "worker" && agent.status === "done")) {
        return null;
      }
      const session = agent.sessionId
        ? await ctx.db.get("sessions", agent.sessionId)
        : null;
      return session && sessionEndOutcome(session) === "stopped" ? key : null;
    })
  );
  return new Set(stopped.filter((key) => key !== null));
};

const threadScope = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  orchestratorId: Id<"orchestrators">,
  ownKey: string,
  delegatedTo: ReadonlySet<string>
): Promise<ThreadScope> => {
  const agents = await ctx.db
    .query("threadAgents")
    .withIndex("by_threadId_and_key", (q) => q.eq("threadId", thread._id))
    .take(AGENT_SCAN);
  const ownedKeys = new Set(
    agents
      .filter((agent) => agent.orchestratorId === orchestratorId)
      .map((agent) => agent.key)
  );
  ownedKeys.add(ownKey);
  const byKey = new Map(agents.map((agent) => [agent.key, agent]));
  return {
    ownKey,
    ownedKeys,
    agents: byKey,
    stoppedKeys: await stoppedWorkers(ctx, byKey, delegatedTo),
    isLead: thread.leadOrchestratorId === orchestratorId,
    ref: { key: threadKey(thread.number), title: thread.title },
  };
};

/** Decisions this orchestrator made in one thread it joined. */
const threadDecisions = async (
  ctx: QueryCtx,
  membership: Doc<"threadAgents">,
  orchestratorId: Id<"orchestrators">,
  limit: number
): Promise<DecisionView[]> => {
  const thread = await ctx.db.get("threads", membership.threadId);
  if (!thread) {
    return [];
  }
  const perType = await Promise.all(
    DECISION_TYPES.map((type) =>
      ctx.db
        .query("threadActivities")
        .withIndex("by_threadId_and_type_and_at", (q) =>
          q.eq("threadId", thread._id).eq("type", type)
        )
        .order("desc")
        .take(limit)
    )
  );
  const rows = perType.flat();
  const delegatedTo = new Set(
    rows.flatMap((row) =>
      row.type === "delegation" && row.fromId === membership.key
        ? [row.toId]
        : []
    )
  );
  const scope = await threadScope(
    ctx,
    thread,
    orchestratorId,
    membership.key,
    delegatedTo
  );
  const decisions: DecisionView[] = [];
  for (const row of rows) {
    const decision = activityDecision(scope, row);
    if (decision) {
      decisions.push({
        ...decision,
        id: row._id,
        at: row.at,
        thread: scope.ref,
      });
    }
  }
  for (const noted of thread.decisions ?? []) {
    if (noted.byKey === scope.ownKey) {
      decisions.push({
        id: `${thread._id}:${noted.key}`,
        kind: "noted",
        summary: `Noted a decision: ${noted.key}`,
        detail: detailText(
          noted.checks?.length
            ? `${noted.text} (waives: ${noted.checks.join(", ")})`
            : noted.text
        ),
        at: noted.at,
        thread: scope.ref,
      });
    }
  }
  return decisions;
};

const signalDecision = async (
  ctx: QueryCtx,
  signal: Doc<"signals">
): Promise<DecisionView | null> => {
  const { decision } = signal;
  const thread = signal.threadId
    ? await ctx.db.get("threads", signal.threadId)
    : null;
  const base = {
    id: `signal:${signal._id}`,
    signalId: signal._id,
    detail: detailText(signal.title),
    at: decision.decidedAt,
    ...(thread
      ? { thread: { key: threadKey(thread.number), title: thread.title } }
      : {}),
  };
  switch (decision.action) {
    case "open-thread":
      return {
        ...base,
        kind: "opened",
        summary: "Opened a thread for a signal",
        outcome:
          signal.dispatch === "dispatched"
            ? { label: "Thread opened", tone: "success" }
            : { label: "Queued", tone: "neutral" },
      };
    case "ignore":
      return {
        ...base,
        kind: "ignored",
        summary: "Ignored a signal",
        outcome: { label: "Ignored", tone: "neutral" },
      };
    case "notify":
      return { ...base, kind: "escalated", summary: "Notified on-call" };
    case "hand-off": {
      const target = decision.routeToOrchestratorId
        ? await ctx.db.get("orchestrators", decision.routeToOrchestratorId)
        : null;
      return {
        ...base,
        kind: "handed-off",
        summary: `Handed a signal to ${target?.name ?? "another team"}`,
      };
    }
    default:
      return null;
  }
};

/** Routing decisions from rules this orchestrator owns, among recent signals. */
const signalDecisions = async (
  ctx: QueryCtx,
  organizationId: string,
  orchestratorId: Id<"orchestrators">
): Promise<DecisionView[]> => {
  const signals = await ctx.db
    .query("signals")
    .withIndex("by_organizationId_and_lastSeenAt", (q) =>
      q.eq("organizationId", organizationId)
    )
    .order("desc")
    .take(SIGNAL_SCAN);
  const ours = signals.filter(
    (signal) => signal.decision.orchestratorId === orchestratorId
  );
  const decisions = await Promise.all(
    ours.map((signal) => signalDecision(ctx, signal))
  );
  return decisions.filter((item): item is DecisionView => item !== null);
};

/** An orchestrator's latest decisions, newest first (any workspace member). */
export const recent = query({
  args: {
    orchestratorId: v.id("orchestrators"),
    limit: v.optional(v.number()),
  },
  returns: v.array(decisionViewValidator),
  handler: async (ctx, args) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    const orchestrator = await ctx.db.get("orchestrators", args.orchestratorId);
    if (!orchestrator || orchestrator.organizationId !== actor.organizationId) {
      return [];
    }
    const limit = Math.min(
      Math.max(Math.floor(args.limit ?? DEFAULT_LIMIT), 1),
      MAX_LIMIT
    );
    const memberships = await ctx.db
      .query("threadAgents")
      .withIndex("by_orchestratorId_and_kind", (q) =>
        q.eq("orchestratorId", orchestrator._id).eq("kind", "orchestrator")
      )
      .order("desc")
      .take(THREAD_SCAN);
    const [fromThreads, fromSignals] = await Promise.all([
      Promise.all(
        memberships.map((membership) =>
          threadDecisions(ctx, membership, orchestrator._id, limit)
        )
      ),
      signalDecisions(ctx, actor.organizationId, orchestrator._id),
    ]);
    return [...fromThreads.flat(), ...fromSignals]
      .sort((a, b) => b.at - a.at)
      .slice(0, limit);
  },
});
