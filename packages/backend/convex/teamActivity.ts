import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { query } from "./_generated/server";
import {
  isClosedThread,
  orchestratorIsBusy,
  sessionEndOutcome,
  sessionIsActive,
} from "./agentActivity";
import { monthKey } from "./budgetModel";
import { harnessIdValidator } from "./harnessProtocol";
import { DAY_MS } from "./retention";
import { teamReader } from "./teamAccess";
import {
  agentKindValidator,
  attentionValidator,
  CLOSED_THREAD_STATUSES,
  isTerminalSession,
  MAX_THREAD_AGENTS,
  sessionStateValidator,
  threadKey,
  threadPriorityValidator,
  threadStatusValidator,
  withLeadTurn,
} from "./threadModel";

// Teammate pages and live counts (docs/plans/multica-learnings.md, 1.3 and
// 1.4). Orchestrators and agent roles share one layout: Now, Recent work,
// Stats. Everything is read with indexed, capped range queries (no rollup
// table):
//
// - Orchestrator: its orchestrator agent rows on threads (`threadAgents`,
//   kind `orchestrator`). Now = rows `working` / `needs-you`
//   (by_orchestratorId_and_kind_and_status). Recent = the threads it joined
//   most recently that are closed. Stats = threads it joined in the window
//   (index range on `_creationTime`), with each thread's outcome.
// - Role: its worker sessions. Now = open sessions by state
//   (`sessions.by_roleId_and_state_and_startedAt`, active states before
//   suspended). Recent / Stats = sessions that ended
//   (`sessions.by_roleId_and_endedAt`), newest first / in the window.
//
// Stats read at most STATS_CAP rows per 30 days and say `truncated` past
// that; a workspace that routinely hits it should move to a daily rollup.
// Queries can't read the clock, so stats take `now` (round it, e.g. to the
// minute, so the subscription isn't re-created every render).

const MAX_NOW = 50;
const DEFAULT_RECENT = 20;
const MAX_RECENT = 50;
/** Orchestrator memberships scanned for Recent (newest joined first). */
const RECENT_SCAN = 150;
/** Rows read for 30-day stats before `truncated`. */
const STATS_CAP = 500;
const STATS_DAYS = 30;
const SHORT_WINDOW_DAYS = 7;
/** Agents read by workingNow (one row = one agent working on a thread). */
const MAX_WORKING = 200;

// ---- Shared validators ---------------------------------------------------------------

const windowStatsValidator = v.object({
  /** Orchestrator: threads joined in the window. Role: sessions that ended in it. */
  runs: v.number(),
  /** Orchestrator: threads done. Role: sessions completed. */
  succeeded: v.number(),
  failed: v.number(),
  /** Orchestrator: threads cancelled. Role: sessions stopped before they reported. */
  stopped: v.number(),
  /** Orchestrator only: threads still open (always 0 for roles). */
  open: v.number(),
  /** succeeded / (succeeded + failed); null when neither happened. */
  successRate: v.union(v.number(), v.null()),
  costUsd: v.number(),
  /** Mean wall-clock duration of the finished runs; null when none. */
  avgDurationMs: v.union(v.number(), v.null()),
});
type WindowStats = Infer<typeof windowStatsValidator>;

const dailyValidator = v.object({
  /** UTC day, `YYYY-MM-DD`. */
  day: v.string(),
  runs: v.number(),
  costUsd: v.number(),
});

const statsResultValidator = v.object({
  last7: windowStatsValidator,
  last30: windowStatsValidator,
  /** The last 30 UTC days, oldest first (sparkline). */
  daily: v.array(dailyValidator),
  /** More than STATS_CAP rows in 30 days: the numbers cover the newest ones. */
  truncated: v.boolean(),
});

const subjectArgs = {
  /** One of `id` / `slug`. */
  slug: v.optional(v.string()),
};

// ---- Helpers ---------------------------------------------------------------------------

const dayKey = (at: number) => new Date(at).toISOString().slice(0, 10);

interface Run {
  at: number;
  costUsd: number;
  durationMs: number | null;
  outcome: "failed" | "open" | "stopped" | "succeeded";
}

const windowStats = (runs: readonly Run[], since: number): WindowStats => {
  const inWindow = runs.filter((run) => run.at >= since);
  const count = (outcome: Run["outcome"]) =>
    inWindow.filter((run) => run.outcome === outcome).length;
  const succeeded = count("succeeded");
  const failed = count("failed");
  const durations = inWindow.flatMap((run) =>
    run.durationMs === null ? [] : [run.durationMs]
  );
  return {
    runs: inWindow.length,
    succeeded,
    failed,
    stopped: count("stopped"),
    open: count("open"),
    successRate:
      succeeded + failed > 0 ? succeeded / (succeeded + failed) : null,
    costUsd: inWindow.reduce((total, run) => total + run.costUsd, 0),
    avgDurationMs:
      durations.length > 0
        ? durations.reduce((total, ms) => total + ms, 0) / durations.length
        : null,
  };
};

const statsOf = (runs: readonly Run[], now: number, truncated: boolean) => {
  const today = Date.UTC(
    new Date(now).getUTCFullYear(),
    new Date(now).getUTCMonth(),
    new Date(now).getUTCDate()
  );
  const daily = Array.from({ length: STATS_DAYS }, (_, index) => ({
    day: dayKey(today - (STATS_DAYS - 1 - index) * DAY_MS),
    runs: 0,
    costUsd: 0,
  }));
  const byDay = new Map(daily.map((row) => [row.day, row]));
  for (const run of runs) {
    const row = byDay.get(dayKey(run.at));
    if (row) {
      row.runs += 1;
      row.costUsd += run.costUsd;
    }
  }
  return {
    last7: windowStats(runs, now - SHORT_WINDOW_DAYS * DAY_MS),
    last30: windowStats(runs, now - STATS_DAYS * DAY_MS),
    daily,
    truncated,
  };
};

const clampLimit = (limit: number | undefined) =>
  Math.min(Math.max(Math.floor(limit ?? DEFAULT_RECENT), 1), MAX_RECENT);

/** Memoised thread reads (several rows often share a thread). */
const threadGetter = (ctx: QueryCtx) => {
  const cache = new Map<Id<"threads">, Promise<Doc<"threads"> | null>>();
  return (id: Id<"threads">) => {
    const hit = cache.get(id);
    if (hit) {
      return hit;
    }
    const next = ctx.db
      .get("threads", id)
      .then((thread) => (thread ? withLeadTurn(ctx, thread) : null));
    cache.set(id, next);
    return next;
  };
};

const findOrchestrator = async (
  ctx: QueryCtx,
  organizationId: string,
  args: { orchestratorId?: Id<"orchestrators">; slug?: string }
): Promise<Doc<"orchestrators"> | null> => {
  const { orchestratorId, slug } = args;
  let orchestrator: Doc<"orchestrators"> | null = null;
  if (orchestratorId) {
    orchestrator = await ctx.db.get("orchestrators", orchestratorId);
  } else if (slug) {
    orchestrator = await ctx.db
      .query("orchestrators")
      .withIndex("by_organizationId_and_slug", (q) =>
        q.eq("organizationId", organizationId).eq("slug", slug)
      )
      .first();
  }
  return orchestrator?.organizationId === organizationId ? orchestrator : null;
};

const findRole = async (
  ctx: QueryCtx,
  organizationId: string,
  args: { roleId?: Id<"agentRoles">; slug?: string }
): Promise<Doc<"agentRoles"> | null> => {
  const { roleId, slug } = args;
  let role: Doc<"agentRoles"> | null = null;
  if (roleId) {
    role = await ctx.db.get("agentRoles", roleId);
  } else if (slug) {
    role = await ctx.db
      .query("agentRoles")
      .withIndex("by_organizationId_and_slug", (q) =>
        q.eq("organizationId", organizationId).eq("slug", slug)
      )
      .first();
  }
  return role?.organizationId === organizationId ? role : null;
};

// ---- Working now ---------------------------------------------------------------------------

const workingAgentValidator = v.object({
  threadId: v.id("threads"),
  threadKey: v.string(),
  threadTitle: v.string(),
  threadStatus: threadStatusValidator,
  agentKey: v.string(),
  name: v.string(),
  kind: agentKindValidator,
  /** Own id for orchestrators; the owning orchestrator for workers. */
  orchestratorId: v.id("orchestrators"),
  roleId: v.optional(v.id("agentRoles")),
  /** "Thinking", "Waiting on @fixer", a worker's current step... */
  activity: v.optional(v.string()),
  activityStartedAt: v.optional(v.number()),
});

/**
 * Agents working right now in the active workspace (thread agents with
 * status `working`, checked against real activity: an orchestrator mid-turn
 * or waiting on a worker whose session is open, a worker whose session is
 * open; never on a closed thread). `threadIds` are the distinct threads
 * (the nav count and the board's live filter); group `agents` by
 * `orchestratorId` / `roleId` for the Working / Idle state on team cards.
 */
export const workingNow = query({
  args: {},
  returns: v.object({
    threadIds: v.array(v.id("threads")),
    agents: v.array(workingAgentValidator),
  }),
  handler: async (ctx) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return { threadIds: [], agents: [] };
    }
    const rows = await ctx.db
      .query("threadAgents")
      .withIndex("by_organizationId_and_status", (q) =>
        q.eq("organizationId", actor.organizationId).eq("status", "working")
      )
      .take(MAX_WORKING);
    const getThread = threadGetter(ctx);
    // Cross-check every row against real activity (agentActivity.ts):
    // workers by their session, orchestrators by their turn or a busy
    // worker on the thread; nothing on a closed thread.
    const checked = await Promise.all(
      rows.map(async (agent) => {
        const thread = await getThread(agent.threadId);
        if (!thread || isClosedThread(thread)) {
          return null;
        }
        const busy =
          agent.kind === "worker"
            ? sessionIsActive(
                agent.sessionId
                  ? await ctx.db.get("sessions", agent.sessionId)
                  : null
              )
            : undefined;
        return { agent, thread, busy };
      })
    );
    const live = checked.filter((row) => row !== null);
    const busyWorkerThreads = new Set(
      live.filter((row) => row.busy === true).map((row) => row.thread._id)
    );
    const agents = live
      .filter(({ agent, thread, busy }) =>
        agent.kind === "worker"
          ? busy === true
          : orchestratorIsBusy(agent, thread, busyWorkerThreads.has(thread._id))
      )
      .map(({ agent, thread }) => ({
        threadId: thread._id,
        threadKey: threadKey(thread.number),
        threadTitle: thread.title,
        threadStatus: thread.status,
        agentKey: agent.key,
        name: agent.name,
        kind: agent.kind,
        orchestratorId: agent.orchestratorId,
        roleId: agent.roleId,
        activity: agent.activity,
        activityStartedAt: agent.activityStartedAt,
      }));
    return {
      threadIds: [...new Set(agents.map((agent) => agent.threadId))],
      agents,
    };
  },
});

// ---- Orchestrators ---------------------------------------------------------------------------

/** Whether a worker of the thread is working (its agent row). */
const hasWorkingWorker = async (
  ctx: QueryCtx,
  threadId: Id<"threads">
): Promise<boolean> =>
  (
    await ctx.db
      .query("threadAgents")
      .withIndex("by_threadId_and_key", (q) => q.eq("threadId", threadId))
      .take(MAX_THREAD_AGENTS)
  ).some((agent) => agent.kind === "worker" && agent.status === "working");

const orchestratorNowValidator = v.object({
  threadId: v.id("threads"),
  key: v.string(),
  title: v.string(),
  threadStatus: threadStatusValidator,
  attention: attentionValidator,
  priority: threadPriorityValidator,
  agentKey: v.string(),
  /** `working` (thinking or waiting on its workers) or `needs-you`. */
  agentStatus: v.union(v.literal("working"), v.literal("needs-you")),
  activity: v.optional(v.string()),
  /** When the current activity started (else when it was last active). */
  since: v.number(),
  joinedAt: v.number(),
  costUsd: v.number(),
});

const orchestratorRecentValidator = v.object({
  threadId: v.id("threads"),
  key: v.string(),
  title: v.string(),
  outcome: v.union(
    v.literal("done"),
    v.literal("failed"),
    v.literal("cancelled")
  ),
  joinedAt: v.number(),
  /** `closedAt`, or the last update on threads closed before it existed. */
  closedAt: v.number(),
  durationMs: v.number(),
  /** This orchestrator's own model spend on the thread. */
  costUsd: v.number(),
  threadCostUsd: v.number(),
});

const closedAtOf = (thread: Doc<"threads">) =>
  thread.closedAt ?? thread.updatedAt;

/**
 * Whether this orchestrator agent ever took (or is taking) a turn on the
 * thread. The lead's turn state lives on the thread, a specialist's on its
 * agent row. A thread parked in backlog and closed without a turn was never
 * worked on: it isn't Recent work and isn't a run.
 */
const tookTurn = (agent: Doc<"threadAgents">, thread: Doc<"threads">) => {
  const state =
    agent.orchestratorId === thread.leadOrchestratorId
      ? thread.orchestrator
      : agent.turn;
  return (
    state?.lastTurnAt !== undefined ||
    state?.turnStartedAt !== undefined ||
    agent.costUsd > 0
  );
};

/**
 * An orchestrator's Now and Recent work (null when it isn't in the active
 * workspace). Now: open threads where it is working (mid-turn or waiting on
 * a working worker) or needs a person. Recent:
 * closed threads it took a turn on, among the RECENT_SCAN it joined last,
 * newest closed first.
 * Live phase labels come from threads.liveForWorkspace.
 */
export const orchestratorActivity = query({
  args: {
    orchestratorId: v.optional(v.id("orchestrators")),
    ...subjectArgs,
    recentLimit: v.optional(v.number()),
  },
  returns: v.union(
    v.null(),
    v.object({
      now: v.array(orchestratorNowValidator),
      recent: v.array(orchestratorRecentValidator),
    })
  ),
  handler: async (ctx, args) => {
    const actor = await teamReader(ctx);
    const orchestrator = actor
      ? await findOrchestrator(ctx, actor.organizationId, args)
      : null;
    if (!orchestrator) {
      return null;
    }
    const activeRows = async (status: "needs-you" | "working") =>
      await ctx.db
        .query("threadAgents")
        .withIndex("by_orchestratorId_and_kind_and_status", (q) =>
          q
            .eq("orchestratorId", orchestrator._id)
            .eq("kind", "orchestrator")
            .eq("status", status)
        )
        .take(MAX_NOW);
    const [working, needsYou, memberships] = await Promise.all([
      activeRows("working"),
      activeRows("needs-you"),
      ctx.db
        .query("threadAgents")
        .withIndex("by_orchestratorId_and_kind", (q) =>
          q.eq("orchestratorId", orchestrator._id).eq("kind", "orchestrator")
        )
        .order("desc")
        .take(RECENT_SCAN),
    ]);
    const getThread = threadGetter(ctx);
    const now = (
      await Promise.all(
        [...working, ...needsYou].map(async (agent) => {
          const thread = await getThread(agent.threadId);
          if (!thread || isClosedThread(thread)) {
            return [];
          }
          if (
            agent.status === "working" &&
            !orchestratorIsBusy(
              agent,
              thread,
              await hasWorkingWorker(ctx, thread._id)
            )
          ) {
            return [];
          }
          return [
            {
              threadId: thread._id,
              key: threadKey(thread.number),
              title: thread.title,
              threadStatus: thread.status,
              attention: thread.attention,
              priority: thread.priority ?? ("none" as const),
              agentKey: agent.key,
              agentStatus:
                agent.status === "needs-you"
                  ? ("needs-you" as const)
                  : ("working" as const),
              activity: agent.activity,
              since:
                agent.activityStartedAt ??
                agent.lastActiveAt ??
                agent._creationTime,
              joinedAt: agent._creationTime,
              costUsd: agent.costUsd,
            },
          ];
        })
      )
    )
      .flat()
      .sort((a, b) => b.since - a.since);
    const recent = (
      await Promise.all(
        memberships.map(async (agent) => {
          const thread = await getThread(agent.threadId);
          if (
            !(
              thread &&
              CLOSED_THREAD_STATUSES.has(thread.status) &&
              tookTurn(agent, thread)
            )
          ) {
            return [];
          }
          const closedAt = closedAtOf(thread);
          return [
            {
              threadId: thread._id,
              key: threadKey(thread.number),
              title: thread.title,
              outcome: thread.status as "cancelled" | "done" | "failed",
              joinedAt: agent._creationTime,
              closedAt,
              durationMs: Math.max(0, closedAt - agent._creationTime),
              costUsd: agent.costUsd,
              threadCostUsd: thread.costUsd,
            },
          ];
        })
      )
    )
      .flat()
      .sort((a, b) => b.closedAt - a.closedAt)
      .slice(0, clampLimit(args.recentLimit));
    return { now, recent };
  },
});

const orchestratorOutcome = (thread: Doc<"threads"> | null): Run["outcome"] => {
  switch (thread?.status) {
    case "done":
      return "succeeded";
    case "failed":
      return "failed";
    case "cancelled":
      return "stopped";
    default:
      return "open";
  }
};

/**
 * An orchestrator's 7 / 30-day stats from the threads it joined in the
 * window and took a turn on: runs = those threads, succeeded = done, failed, stopped =
 * cancelled, open; cost = its own model spend on them (its agent rows' cost:
 * orchestrator turns only, no workers), by the day it joined; duration =
 * joined to closed. `monthSpendUsd`: this UTC month's budget spend, what its
 * monthly cap enforces (its model calls plus the worker sessions it delegated
 * and their update summaries, orchestratorBudget.recordSpend). Null outside
 * the workspace.
 */
export const orchestratorStats = query({
  args: {
    orchestratorId: v.optional(v.id("orchestrators")),
    ...subjectArgs,
    now: v.number(),
  },
  returns: v.union(
    v.null(),
    v.object({ ...statsResultValidator.fields, monthSpendUsd: v.number() })
  ),
  handler: async (ctx, args) => {
    const actor = await teamReader(ctx);
    const orchestrator = actor
      ? await findOrchestrator(ctx, actor.organizationId, args)
      : null;
    if (!orchestrator) {
      return null;
    }
    const since = args.now - STATS_DAYS * DAY_MS;
    const [rows, spend] = await Promise.all([
      ctx.db
        .query("threadAgents")
        .withIndex("by_orchestratorId_and_kind", (q) =>
          q
            .eq("orchestratorId", orchestrator._id)
            .eq("kind", "orchestrator")
            .gte("_creationTime", since)
        )
        .order("desc")
        .take(STATS_CAP + 1),
      ctx.db
        .query("orchestratorSpend")
        .withIndex("by_orchestratorId_and_month", (q) =>
          q
            .eq("orchestratorId", orchestrator._id)
            .eq("month", monthKey(args.now))
        )
        .first(),
    ]);
    const getThread = threadGetter(ctx);
    const runs = (
      await Promise.all(
        rows.slice(0, STATS_CAP).map(async (agent): Promise<Run[]> => {
          const thread = await getThread(agent.threadId);
          if (!(thread && tookTurn(agent, thread))) {
            return [];
          }
          const outcome = orchestratorOutcome(thread);
          return [
            {
              at: agent._creationTime,
              costUsd: agent.costUsd,
              outcome,
              durationMs:
                outcome === "open"
                  ? null
                  : Math.max(0, closedAtOf(thread) - agent._creationTime),
            },
          ];
        })
      )
    ).flat();
    return {
      ...statsOf(runs, args.now, rows.length > STATS_CAP),
      monthSpendUsd: spend?.spentUsd ?? 0,
    };
  },
});

// ---- Roles ---------------------------------------------------------------------------------

const roleNowValidator = v.object({
  sessionId: v.id("sessions"),
  threadId: v.id("threads"),
  threadKey: v.string(),
  threadTitle: v.string(),
  threadStatus: threadStatusValidator,
  agentKey: v.string(),
  state: sessionStateValidator,
  /** A person is driving it (took over). */
  humanDriven: v.boolean(),
  harnessId: harnessIdValidator,
  modelId: v.string(),
  startedAt: v.number(),
  costUsd: v.number(),
  prUrl: v.optional(v.string()),
});

const roleOutcomeValidator = v.union(
  v.literal("completed"),
  v.literal("stopped"),
  v.literal("failed")
);

const roleRecentValidator = v.object({
  sessionId: v.id("sessions"),
  threadId: v.id("threads"),
  threadKey: v.string(),
  threadTitle: v.string(),
  agentKey: v.string(),
  outcome: roleOutcomeValidator,
  /** Why it failed, when it did. */
  error: v.optional(v.string()),
  startedAt: v.number(),
  endedAt: v.number(),
  durationMs: v.number(),
  costUsd: v.number(),
  prUrl: v.optional(v.string()),
  prNumber: v.optional(v.number()),
});

/** Stopped after it reported = completed (agentActivity.sessionEndOutcome). */
const sessionOutcome = (
  session: Doc<"sessions">
): Infer<typeof roleOutcomeValidator> => sessionEndOutcome(session);

const RUN_OUTCOME: Record<
  Infer<typeof roleOutcomeValidator>,
  Run["outcome"]
> = {
  completed: "succeeded",
  failed: "failed",
  stopped: "stopped",
};

/** Ended sessions of a role, newest ended first, ended at or after `since`. */
const endedSessions = (ctx: QueryCtx, roleId: Id<"agentRoles">, since = 0) =>
  ctx.db
    .query("sessions")
    .withIndex("by_roleId_and_endedAt", (q) =>
      q.eq("roleId", roleId).gte("endedAt", since)
    )
    .order("desc");

/** Session states that count as active work (suspended ones are saved away). */
const ACTIVE_SESSION_STATES = [
  "starting",
  "running",
  "waiting",
  "paused",
] as const;

const sessionsInState = (
  ctx: QueryCtx,
  roleId: Id<"agentRoles">,
  state: Doc<"sessions">["state"]
) =>
  ctx.db
    .query("sessions")
    .withIndex("by_roleId_and_state_and_startedAt", (q) =>
      q.eq("roleId", roleId).eq("state", state)
    )
    .order("desc")
    .take(MAX_NOW);

/**
 * A role's open sessions for Now, at most MAX_NOW: active ones first
 * (newest started), then suspended ones in the room left. Suspended
 * sessions never get `endedAt` and can sit for days, so they must not push
 * running work out.
 */
const openSessions = async (
  ctx: QueryCtx,
  roleId: Id<"agentRoles">
): Promise<Doc<"sessions">[]> => {
  const active = (
    await Promise.all(
      ACTIVE_SESSION_STATES.map((state) => sessionsInState(ctx, roleId, state))
    )
  )
    .flat()
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, MAX_NOW);
  const room = MAX_NOW - active.length;
  const suspended =
    room > 0
      ? (await sessionsInState(ctx, roleId, "suspended")).slice(0, room)
      : [];
  return [...active, ...suspended];
};

/**
 * A role's Now and Recent work (null when it isn't in the active
 * workspace). Now: its sessions that haven't ended (starting, running,
 * waiting, paused first, then suspended), newest started first. Recent: ended sessions, newest first, with
 * outcome, failure reason, duration, cost and PR.
 */
export const roleActivity = query({
  args: {
    roleId: v.optional(v.id("agentRoles")),
    ...subjectArgs,
    recentLimit: v.optional(v.number()),
  },
  returns: v.union(
    v.null(),
    v.object({
      now: v.array(roleNowValidator),
      recent: v.array(roleRecentValidator),
    })
  ),
  handler: async (ctx, args) => {
    const actor = await teamReader(ctx);
    const role = actor ? await findRole(ctx, actor.organizationId, args) : null;
    if (!role) {
      return null;
    }
    const [open, ended] = await Promise.all([
      openSessions(ctx, role._id),
      endedSessions(ctx, role._id).take(clampLimit(args.recentLimit)),
    ]);
    const getThread = threadGetter(ctx);
    const now = (
      await Promise.all(
        open
          .filter((session) => !isTerminalSession(session.state))
          .map(async (session) => {
            const thread = await getThread(session.threadId);
            // A closed thread's work was stopped (only a person-driven
            // session may outlive it): it isn't Now.
            return thread && !isClosedThread(thread)
              ? [
                  {
                    sessionId: session._id,
                    threadId: thread._id,
                    threadKey: threadKey(thread.number),
                    threadTitle: thread.title,
                    threadStatus: thread.status,
                    agentKey: session.agentKey,
                    state: session.state,
                    humanDriven: session.driver.kind === "human",
                    harnessId: session.harnessId,
                    modelId: session.modelId,
                    startedAt: session.startedAt,
                    costUsd: session.costUsd,
                    prUrl: session.prUrl,
                  },
                ]
              : [];
          })
      )
    )
      .flat()
      .sort((a, b) => b.startedAt - a.startedAt);
    const recent = (
      await Promise.all(
        ended.map(async (session) => {
          const thread = await getThread(session.threadId);
          const endedAt = session.endedAt ?? session.updatedAt;
          const outcome = sessionOutcome(session);
          return thread
            ? [
                {
                  sessionId: session._id,
                  threadId: thread._id,
                  threadKey: threadKey(thread.number),
                  threadTitle: thread.title,
                  agentKey: session.agentKey,
                  outcome,
                  error: outcome === "failed" ? session.error : undefined,
                  startedAt: session.startedAt,
                  endedAt,
                  durationMs: Math.max(0, endedAt - session.startedAt),
                  costUsd: session.costUsd,
                  prUrl: session.prUrl,
                  prNumber: session.prNumber,
                },
              ]
            : [];
        })
      )
    ).flat();
    return { now, recent };
  },
});

/**
 * A role's 7 / 30-day stats from its sessions that ended in the window:
 * runs, succeeded = completed (stopped after reporting included), failed,
 * stopped (before it reported anything); cost and
 * wall-clock duration (start to end, idle time included). Null outside the
 * workspace.
 */
export const roleStats = query({
  args: {
    roleId: v.optional(v.id("agentRoles")),
    ...subjectArgs,
    now: v.number(),
  },
  returns: v.union(v.null(), statsResultValidator),
  handler: async (ctx, args) => {
    const actor = await teamReader(ctx);
    const role = actor ? await findRole(ctx, actor.organizationId, args) : null;
    if (!role) {
      return null;
    }
    const rows = await endedSessions(
      ctx,
      role._id,
      args.now - STATS_DAYS * DAY_MS
    ).take(STATS_CAP + 1);
    const runs = rows.slice(0, STATS_CAP).map((session): Run => {
      const endedAt = session.endedAt ?? session.updatedAt;
      return {
        at: endedAt,
        costUsd: session.costUsd,
        outcome: RUN_OUTCOME[sessionOutcome(session)],
        durationMs: Math.max(0, endedAt - session.startedAt),
      };
    });
    return statsOf(runs, args.now, rows.length > STATS_CAP);
  },
});
