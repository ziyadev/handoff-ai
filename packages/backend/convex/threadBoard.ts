import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { query } from "./_generated/server";
import { threadIsLive } from "./agentActivity";
import { harnessIdValidator } from "./harnessProtocol";
import { agentMarkValidator } from "./marks/stored";
import { roleIconValidator } from "./roleLook";
import { orchestratorIconValidator } from "./teamModel";
import { threadReader } from "./threadAccess";
import type { StoredPriority, ThreadStatus } from "./threadModel";
import {
  agentKindValidator,
  agentStatusValidator,
  attentionValidator,
  BOARD_PRIORITY_ORDER,
  isChatThread,
  threadKey,
  threadPriorityValidator,
  threadSourceKindValidator,
  threadSourceValidator,
  threadStatusValidator,
} from "./threadModel";
import { cardPlanCounts } from "./threadTodos";

// The board view of /threads (docs/plans/multica-learnings.md, 1.1): one
// query per status column, so a change in one column doesn't re-run the
// others and each column pages on its own ("Show more" = a higher limit).
// `threads.list` caps at 100 by recency and would starve columns.
//
// Order: priority (urgent, high, medium, low, none), newest first within a
// level, read one level at a time from
// `by_organizationId_and_status_and_priority_and_updatedAt`, so an old
// urgent thread is never pushed out by newer low ones. `sort: "recent"`
// reads by recency only (e.g. Done). Filters (repository, source, lead)
// are applied while reading, bounded by MAX_SCAN rows per call. An
// assignee filter ("Assigned to me") reads the assignee index instead and
// orders in memory (also bounded by MAX_SCAN).

const DEFAULT_COLUMN_LIMIT = 50;
const MAX_COLUMN_LIMIT = 200;
/** Rows read per call before giving up on filters (then `hasMore`). */
const MAX_SCAN = 1000;
/** Agents read per card (the same cap as threads.list). */
const MAX_CARD_AGENTS = 20;

const boardAgentValidator = v.object({
  key: v.string(),
  name: v.string(),
  kind: agentKindValidator,
  status: agentStatusValidator,
  activity: v.optional(v.string()),
  harnessId: v.optional(harnessIdValidator),
  orchestratorId: v.id("orchestrators"),
  /** Workers: their role, with its avatar look (unset = the web derives it). */
  roleId: v.optional(v.id("agentRoles")),
  roleSlug: v.optional(v.string()),
  roleMark: v.optional(agentMarkValidator),
  roleIcon: v.optional(roleIconValidator),
});

const boardLeadValidator = v.object({
  orchestratorId: v.id("orchestrators"),
  name: v.string(),
  slug: v.string(),
  icon: orchestratorIconValidator,
});

export const boardCardValidator = v.object({
  _id: v.id("threads"),
  key: v.string(),
  number: v.number(),
  title: v.string(),
  status: threadStatusValidator,
  priority: threadPriorityValidator,
  attention: attentionValidator,
  source: threadSourceValidator,
  repositoryId: v.optional(v.id("repositories")),
  repoFullName: v.optional(v.string()),
  /** Works in a repository or folder; false = a research task. */
  hasFolder: v.boolean(),
  lead: v.union(boardLeadValidator, v.null()),
  agents: v.array(boardAgentValidator),
  /** Plan progress: done items / items not cancelled (0/0 = no plan). */
  planDone: v.number(),
  planTotal: v.number(),
  costUsd: v.number(),
  budgetLimitUsd: v.number(),
  createdAt: v.number(),
  updatedAt: v.number(),
  /**
   * An agent of the open thread is working right now (pulsing dot); never
   * on a closed thread (agentActivity.threadIsLive).
   */
  live: v.boolean(),
  /** The viewer created it or took part. */
  involvesViewer: v.boolean(),
  /** The human assignee (threadAssign); unset = unassigned. */
  assigneeUserId: v.optional(v.string()),
  /** When a backlog thread is scheduled to move to todo; unset = not scheduled. */
  scheduledStartAt: v.optional(v.number()),
});

/** Board filter by assignee: the viewer, nobody, or a member's user id. */
const assigneeFilterValidator = v.union(
  v.literal("me"),
  v.literal("unassigned"),
  v.object({ userId: v.string() })
);
type AssigneeFilter = Infer<typeof assigneeFilterValidator>;

interface ColumnFilters {
  leadOrchestratorId?: Id<"orchestrators">;
  repositoryId?: Id<"repositories">;
  sourceKind?: Doc<"threads">["source"]["kind"];
}

const keepThread = (thread: Doc<"threads">, filters: ColumnFilters) =>
  !isChatThread(thread) &&
  (filters.repositoryId === undefined ||
    thread.repositoryId === filters.repositoryId) &&
  (filters.sourceKind === undefined ||
    thread.source.kind === filters.sourceKind) &&
  (filters.leadOrchestratorId === undefined ||
    thread.leadOrchestratorId === filters.leadOrchestratorId);

interface ColumnRead {
  organizationId: string;
  status: ThreadStatus;
  /** Only threads updated at or after this (e.g. Done: the last 14 days). */
  updatedSince: number;
}

const levelQuery = (
  ctx: QueryCtx,
  read: ColumnRead,
  priority: StoredPriority | undefined
) =>
  ctx.db
    .query("threads")
    .withIndex("by_organizationId_and_status_and_priority_and_updatedAt", (q) =>
      q
        .eq("organizationId", read.organizationId)
        .eq("status", read.status)
        .eq("priority", priority)
        .gte("updatedAt", read.updatedSince)
    )
    .order("desc");

const recentQuery = (ctx: QueryCtx, read: ColumnRead) =>
  ctx.db
    .query("threads")
    .withIndex("by_organizationId_and_status_and_updatedAt", (q) =>
      q
        .eq("organizationId", read.organizationId)
        .eq("status", read.status)
        .gte("updatedAt", read.updatedSince)
    )
    .order("desc");

/**
 * Reads up to `want` matching threads from the sources in order, stopping
 * after MAX_SCAN rows (`capped`).
 */
const readColumn = async (
  sources: (() => AsyncIterable<Doc<"threads">>)[],
  want: number,
  filters: ColumnFilters
): Promise<{ capped: boolean; threads: Doc<"threads">[] }> => {
  const threads: Doc<"threads">[] = [];
  let scanned = 0;
  for (const source of sources) {
    // biome-ignore lint/performance/noAwaitInLoops: levels are read in order and stop early; bounded by MAX_SCAN.
    for await (const thread of source()) {
      scanned += 1;
      if (keepThread(thread, filters)) {
        threads.push(thread);
        if (threads.length >= want) {
          return { capped: false, threads };
        }
      }
      if (scanned >= MAX_SCAN) {
        return { capped: true, threads };
      }
    }
  }
  return { capped: false, threads };
};

const PRIORITY_RANK = new Map(
  BOARD_PRIORITY_ORDER.map((priority, index) => [priority, index])
);

/**
 * One column filtered by assignee, from
 * `by_organizationId_and_assigneeUserId_and_status` (at most MAX_SCAN rows),
 * then ordered like the board: priority then newest, or newest only.
 */
const readAssigneeColumn = async (
  ctx: QueryCtx,
  read: ColumnRead,
  input: {
    assigneeUserId: string | undefined;
    filters: ColumnFilters;
    recent: boolean;
    want: number;
  }
): Promise<{ capped: boolean; threads: Doc<"threads">[] }> => {
  const rows = await ctx.db
    .query("threads")
    .withIndex("by_organizationId_and_assigneeUserId_and_status", (q) =>
      q
        .eq("organizationId", read.organizationId)
        .eq("assigneeUserId", input.assigneeUserId)
        .eq("status", read.status)
    )
    // Newest first, so a long tail (unassigned Done threads) keeps its
    // most recent MAX_SCAN rows.
    .order("desc")
    .take(MAX_SCAN);
  const rank = (thread: Doc<"threads">) =>
    PRIORITY_RANK.get(thread.priority) ?? BOARD_PRIORITY_ORDER.length;
  const threads = rows
    .filter(
      (thread) =>
        thread.updatedAt >= read.updatedSince &&
        keepThread(thread, input.filters)
    )
    .sort(
      (a, b) =>
        (input.recent ? 0 : rank(a) - rank(b)) || b.updatedAt - a.updatedAt
    )
    .slice(0, input.want);
  return { capped: rows.length >= MAX_SCAN, threads };
};

const assigneeIdOf = (
  filter: AssigneeFilter,
  viewerId: string
): string | undefined => {
  if (filter === "me") {
    return viewerId;
  }
  return filter === "unassigned" ? undefined : filter.userId;
};

/** Memoised `ctx.db.get` for docs many cards share (leads, roles). */
const cachedGet = <T extends "agentRoles" | "orchestrators">(
  ctx: QueryCtx,
  table: T
) => {
  const cache = new Map<Id<T>, Promise<Doc<T> | null>>();
  return (id: Id<T>): Promise<Doc<T> | null> => {
    const hit = cache.get(id);
    if (hit) {
      return hit;
    }
    const next = ctx.db.get(table, id) as Promise<Doc<T> | null>;
    cache.set(id, next);
    return next;
  };
};

/**
 * One board column: the threads of `status` in the active workspace,
 * priority first then newest (or newest only with `sort: "recent"`), at most
 * `limit` (default 50, max 200) cards. `hasMore`: more cards exist (or the
 * filters hit the scan cap); ask again with a higher limit. `updatedSince`
 * bounds by recency (Done: pass now minus 14 days; queries can't read the
 * clock). Filters: repository, source kind, lead orchestrator.
 */
export const column = query({
  args: {
    status: threadStatusValidator,
    limit: v.optional(v.number()),
    sort: v.optional(v.union(v.literal("priority"), v.literal("recent"))),
    updatedSince: v.optional(v.number()),
    repositoryId: v.optional(v.id("repositories")),
    sourceKind: v.optional(threadSourceKindValidator),
    leadOrchestratorId: v.optional(v.id("orchestrators")),
    /** "me" (Assigned to me), "unassigned", or `{ userId }`. */
    assignee: v.optional(assigneeFilterValidator),
  },
  returns: v.object({
    cards: v.array(boardCardValidator),
    hasMore: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return { cards: [], hasMore: false };
    }
    const limit = Math.min(
      Math.max(Math.floor(args.limit ?? DEFAULT_COLUMN_LIMIT), 1),
      MAX_COLUMN_LIMIT
    );
    const read: ColumnRead = {
      organizationId: actor.organizationId,
      status: args.status,
      updatedSince: args.updatedSince ?? 0,
    };
    const sources =
      args.sort === "recent"
        ? [() => recentQuery(ctx, read)]
        : BOARD_PRIORITY_ORDER.map(
            (priority) => () => levelQuery(ctx, read, priority)
          );
    const { capped, threads } = args.assignee
      ? await readAssigneeColumn(ctx, read, {
          assigneeUserId: assigneeIdOf(args.assignee, actor.userId),
          filters: args,
          recent: args.sort === "recent",
          want: limit + 1,
        })
      : await readColumn(sources, limit + 1, args);
    const getOrchestrator = cachedGet(ctx, "orchestrators");
    const getRole = cachedGet(ctx, "agentRoles");
    const cards = await Promise.all(
      threads.slice(0, limit).map(async (thread) => {
        const [agents, lead] = await Promise.all([
          ctx.db
            .query("threadAgents")
            .withIndex("by_threadId_and_key", (q) =>
              q.eq("threadId", thread._id)
            )
            .take(MAX_CARD_AGENTS),
          getOrchestrator(thread.leadOrchestratorId),
        ]);
        const cardAgents = await Promise.all(
          agents.map(async (agent) => {
            const role = agent.roleId ? await getRole(agent.roleId) : null;
            return {
              key: agent.key,
              name: agent.name,
              kind: agent.kind,
              status: agent.status,
              activity: agent.activity,
              harnessId: agent.harnessId,
              orchestratorId: agent.orchestratorId,
              roleId: agent.roleId,
              roleSlug: role?.slug,
              roleMark: role?.mark,
              roleIcon: role?.icon,
            };
          })
        );
        return {
          _id: thread._id,
          key: threadKey(thread.number),
          number: thread.number,
          title: thread.title,
          status: thread.status,
          priority: thread.priority ?? ("none" as const),
          attention: thread.attention,
          source: thread.source,
          repositoryId: thread.repositoryId,
          repoFullName: thread.repoFullName,
          hasFolder: thread.repositoryId !== undefined,
          lead: lead
            ? {
                orchestratorId: lead._id,
                name: lead.name,
                slug: lead.slug,
                icon: lead.icon,
              }
            : null,
          agents: cardAgents,
          ...(await cardPlanCounts(ctx, thread)),
          costUsd: thread.costUsd,
          budgetLimitUsd: thread.budgetLimitUsd,
          createdAt: thread.createdAt,
          updatedAt: thread.updatedAt,
          live: threadIsLive(thread, agents),
          involvesViewer:
            thread.createdBy === actor.userId ||
            (thread.humanUserIds ?? []).includes(actor.userId),
          assigneeUserId: thread.assigneeUserId,
          scheduledStartAt: thread.scheduledStartAt,
        };
      })
    );
    return { cards, hasMore: capped || threads.length > limit };
  },
});
