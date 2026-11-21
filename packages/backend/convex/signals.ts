import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { closedSignalDeletesAt } from "./retention";
import type { SignalActor } from "./signalAccess";
import { requireSignalTriager, signalReader } from "./signalAccess";
import type {
  SignalDetail,
  SignalStats,
  SignalStatus,
  SignalView,
} from "./signalModel";
import {
  MAX_SOURCES,
  STATS_CAP,
  severityValidator,
  signalDetailValidator,
  signalError,
  signalSourceKindValidator,
  signalStatsValidator,
  signalStatusValidator,
  signalViewValidator,
} from "./signalModel";
import { openThreadForSignal } from "./threadDispatch";
import { threadKey } from "./threadModel";

// The signal feed (docs/signals-design.md section 4). Reads: any member of
// the active workspace. Triage (`setStatus`): `thread:create`.

const RECENT_EVENTS = 20;
const REMOVED_SOURCE = "Removed source";

const sourceNames = async (
  ctx: QueryCtx,
  organizationId: string
): Promise<Map<Id<"signalSources">, string>> => {
  const sources = await ctx.db
    .query("signalSources")
    .withIndex("by_organizationId_and_kind", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_SOURCES);
  return new Map(sources.map((source) => [source._id, source.name]));
};

const toView = (
  doc: Doc<"signals">,
  names: Map<Id<"signalSources">, string>
): SignalView => {
  const { organizationId: _org, payloadExcerpt: _payload, ...fields } = doc;
  const deletesAt = closedSignalDeletesAt(doc);
  const closed =
    deletesAt === undefined
      ? {}
      : { closedAt: doc.statusChangedAt ?? doc.lastSeenAt, deletesAt };
  return {
    ...fields,
    ...closed,
    sourceName: names.get(doc.sourceId) ?? REMOVED_SOURCE,
  };
};

/** Signals of the active workspace, most recently seen first. */
export const list = query({
  args: {
    status: v.optional(signalStatusValidator),
    source: v.optional(signalSourceKindValidator),
    severity: v.optional(severityValidator),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(signalViewValidator),
  handler: async (ctx, { status, source, severity, paginationOpts }) => {
    const actor = await signalReader(ctx);
    if (!actor) {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const { organizationId } = actor;
    let ordered = ctx.db
      .query("signals")
      .withIndex("by_organizationId_and_lastSeenAt", (q) =>
        q.eq("organizationId", organizationId)
      )
      .order("desc");
    if (status !== undefined) {
      ordered = ctx.db
        .query("signals")
        .withIndex("by_organizationId_and_status_and_lastSeenAt", (q) =>
          q.eq("organizationId", organizationId).eq("status", status)
        )
        .order("desc");
    } else if (source !== undefined) {
      ordered = ctx.db
        .query("signals")
        .withIndex("by_organizationId_and_source_and_lastSeenAt", (q) =>
          q.eq("organizationId", organizationId).eq("source", source)
        )
        .order("desc");
    }
    const needsSourceFilter = status !== undefined && source !== undefined;
    const filtered =
      needsSourceFilter || severity !== undefined
        ? ordered.filter((q) =>
            q.and(
              needsSourceFilter ? q.eq(q.field("source"), source) : true,
              severity === undefined
                ? true
                : q.eq(q.field("severity"), severity)
            )
          )
        : ordered;
    const [result, names] = await Promise.all([
      filtered.paginate(paginationOpts),
      sourceNames(ctx, organizationId),
    ]);
    return { ...result, page: result.page.map((doc) => toView(doc, names)) };
  },
});

/** One signal with its payload, recent events and the decision's names. */
export const get = query({
  args: { id: v.id("signals") },
  returns: v.union(signalDetailValidator, v.null()),
  handler: async (ctx, { id }): Promise<SignalDetail | null> => {
    const actor = await signalReader(ctx);
    if (!actor) {
      return null;
    }
    const doc = await ctx.db.get("signals", id);
    if (!doc || doc.organizationId !== actor.organizationId) {
      return null;
    }
    const { decision } = doc;
    const [names, events, orchestrator, assignRole, routeTo] =
      await Promise.all([
        sourceNames(ctx, actor.organizationId),
        ctx.db
          .query("signalEvents")
          .withIndex("by_signalId_and_receivedAt", (q) => q.eq("signalId", id))
          .order("desc")
          .take(RECENT_EVENTS),
        decision.orchestratorId
          ? ctx.db.get("orchestrators", decision.orchestratorId)
          : null,
        decision.assignRoleId
          ? ctx.db.get("agentRoles", decision.assignRoleId)
          : null,
        decision.routeToOrchestratorId
          ? ctx.db.get("orchestrators", decision.routeToOrchestratorId)
          : null,
      ]);
    return {
      ...toView(doc, names),
      payloadExcerpt: doc.payloadExcerpt,
      recentEvents: events.map((event) => ({
        _id: event._id,
        receivedAt: event.receivedAt,
        deliveryId: event.deliveryId,
        state: event.state,
        title: event.normalized.title,
        severity: event.normalized.severity,
        occurredAt: event.normalized.occurredAt,
        test: event.test,
      })),
      decisionNames: {
        orchestrator: orchestrator?.name,
        assignRole: assignRole?.name,
        routeToOrchestrator: routeTo?.name,
      },
    };
  },
});

const EMPTY_STATS: SignalStats = {
  open: 0,
  acknowledged: 0,
  openBySeverity: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
  unmatchedOpen: 0,
  pendingDispatch: 0,
  sources: { total: 0, active: 0, failing: 0 },
  capped: false,
};

/** Counts for the Signals header (each capped at STATS_CAP). */
export const stats = query({
  args: {},
  returns: signalStatsValidator,
  handler: async (ctx): Promise<SignalStats> => {
    const actor = await signalReader(ctx);
    if (!actor) {
      return EMPTY_STATS;
    }
    const { organizationId } = actor;
    const byStatus = (status: "acknowledged" | "open") =>
      ctx.db
        .query("signals")
        .withIndex("by_organizationId_and_status_and_lastSeenAt", (q) =>
          q.eq("organizationId", organizationId).eq("status", status)
        )
        .take(STATS_CAP + 1);
    const [open, acknowledged, pending, sources] = await Promise.all([
      byStatus("open"),
      byStatus("acknowledged"),
      ctx.db
        .query("signals")
        .withIndex("by_organizationId_and_dispatch", (q) =>
          q.eq("organizationId", organizationId).eq("dispatch", "pending")
        )
        .take(STATS_CAP + 1),
      ctx.db
        .query("signalSources")
        .withIndex("by_organizationId_and_kind", (q) =>
          q.eq("organizationId", organizationId)
        )
        .take(MAX_SOURCES),
    ]);
    const openRows = open.slice(0, STATS_CAP);
    const openBySeverity = { ...EMPTY_STATS.openBySeverity };
    for (const row of openRows) {
      openBySeverity[row.severity] += 1;
    }
    return {
      open: openRows.length,
      acknowledged: Math.min(acknowledged.length, STATS_CAP),
      openBySeverity,
      unmatchedOpen: openRows.filter((row) => row.decision.kind === "unmatched")
        .length,
      pendingDispatch: Math.min(pending.length, STATS_CAP),
      sources: {
        total: sources.length,
        active: sources.filter((row) => row.status === "active").length,
        failing: sources.filter(
          (row) => row.status === "error" || row.status === "needs-setup"
        ).length,
      },
      capped: [open, acknowledged, pending].some(
        (rows) => rows.length > STATS_CAP
      ),
    };
  },
});

/** A signal of the actor's workspace, or `not_found`. */
export const requireOwnedSignal = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  id: Id<"signals">
): Promise<Doc<"signals">> => {
  const doc = await ctx.db.get("signals", id);
  if (!doc || doc.organizationId !== organizationId) {
    throw signalError("not_found", "Signal not found.");
  }
  return doc;
};

/** Triage a signal (no-op when unchanged). Shared by `setStatus` and the tools. */
export const setSignalStatus = async (
  ctx: MutationCtx,
  actor: SignalActor,
  doc: Doc<"signals">,
  status: SignalStatus
): Promise<void> => {
  if (doc.status === status) {
    return;
  }
  await ctx.db.patch("signals", doc._id, {
    status,
    statusChangedAt: Date.now(),
    statusChangedBy: actor.userId,
  });
};

/** Triage: open / acknowledged / ignored / resolved. */
export const setStatus = mutation({
  args: { id: v.id("signals"), status: signalStatusValidator },
  returns: v.null(),
  handler: async (ctx, { id, status }) => {
    const actor = await requireSignalTriager(ctx);
    const doc = await requireOwnedSignal(ctx, actor.organizationId, id);
    await setSignalStatus(ctx, actor, doc, status);
    return null;
  },
});

/**
 * Opens a thread from a signal by hand (e.g. one no rule matched), or returns
 * the signal's existing thread. `thread:create`.
 */
export const openThread = mutation({
  args: { signalId: v.id("signals") },
  returns: v.object({ threadId: v.id("threads"), key: v.string() }),
  handler: async (ctx, { signalId }) => {
    const actor = await requireSignalTriager(ctx);
    const doc = await requireOwnedSignal(ctx, actor.organizationId, signalId);
    const thread = await openThreadForSignal(ctx, doc, actor.userId);
    return { threadId: thread._id, key: threadKey(thread.number) };
  },
});
