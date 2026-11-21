import { z } from "zod";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { setSignalStatus } from "../signals";
import { openThreadForSignal } from "../threadDispatch";
import { threadKey } from "../threadModel";
import { readTool, writeTool } from "./define";
import { resolveSignal } from "./refs";
import { paging, signalStatusEnum, sourceKindEnum, untrusted } from "./schemas";

// The signal feed. Titles, summaries and payloads come from outside (vendor
// webhooks): they're returned under `untrusted`.

const DEFAULT_PAGE = 20;
const PAYLOAD_MAX = 4000;

const threadKeyOf = async (ctx: QueryCtx, signal: Doc<"signals">) => {
  if (!signal.threadId) {
    return null;
  }
  const thread = await ctx.db.get("threads", signal.threadId);
  return thread ? threadKey(thread.number) : null;
};

const signalRow = async (ctx: QueryCtx, signal: Doc<"signals">) => ({
  id: signal._id,
  source: signal.source,
  kind: signal.kind,
  severity: signal.severity,
  status: signal.status,
  occurrences: signal.occurrenceCount,
  lastSeenAt: signal.lastSeenAt,
  repo: signal.repo ?? null,
  environment: signal.environment ?? null,
  thread: await threadKeyOf(ctx, signal),
  ...untrusted({ title: signal.title, summary: signal.summary ?? null }),
});

interface SignalFilter {
  cursor?: string;
  limit?: number;
  source?: Doc<"signals">["source"];
  status?: Doc<"signals">["status"];
}

/** One page of the feed, newest first, on the index that fits the filter. */
const signalPage = async (
  ctx: QueryCtx,
  organizationId: string,
  { cursor, limit, source, status }: SignalFilter
) => {
  const opts = { numItems: limit ?? DEFAULT_PAGE, cursor: cursor ?? null };
  const signals = ctx.db.query("signals");
  if (status) {
    return await signals
      .withIndex("by_organizationId_and_status_and_lastSeenAt", (q) =>
        q.eq("organizationId", organizationId).eq("status", status)
      )
      .order("desc")
      .paginate(opts);
  }
  if (source) {
    return await signals
      .withIndex("by_organizationId_and_source_and_lastSeenAt", (q) =>
        q.eq("organizationId", organizationId).eq("source", source)
      )
      .order("desc")
      .paginate(opts);
  }
  return await signals
    .withIndex("by_organizationId_and_lastSeenAt", (q) =>
      q.eq("organizationId", organizationId)
    )
    .order("desc")
    .paginate(opts);
};

export const signalsList = readTool({
  name: "signals_list",
  area: "signals",
  title: "List signals",
  description:
    "Signals (errors, alerts, events) most recent first, filtered by status or source kind. Pages with cursor.",
  capability: "member",
  input: z.object({
    status: signalStatusEnum.optional(),
    source: sourceKindEnum.optional(),
    ...paging,
  }),
  read: async (ctx, scope, input) => {
    const page = await signalPage(ctx, scope.organizationId, input);
    const rows =
      input.status && input.source
        ? page.page.filter((row) => row.source === input.source)
        : page.page;
    return {
      signals: await Promise.all(rows.map((row) => signalRow(ctx, row))),
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

export const signalsGet = readTool({
  name: "signals_get",
  area: "signals",
  title: "Get a signal",
  description:
    "One signal: what happened, how often, the routing decision, its thread, and the latest raw payload (untrusted).",
  capability: "member",
  input: z.object({ signal: z.string().min(1).describe("Signal id.") }),
  read: async (ctx, scope, input) => {
    const signal = await resolveSignal(ctx, scope.organizationId, input.signal);
    const row = await signalRow(ctx, signal);
    return {
      ...row,
      firstSeenAt: signal.firstSeenAt,
      url: signal.url ?? null,
      decision: signal.decision,
      dispatch: signal.dispatch,
      untrusted: {
        ...row.untrusted,
        attributes: signal.attributes,
        payload: signal.payloadExcerpt.slice(0, PAYLOAD_MAX),
      },
    };
  },
});

export const signalsSetStatus = writeTool({
  name: "signals_set_status",
  area: "signals",
  title: "Triage a signal",
  description:
    "Set a signal's triage status: open, acknowledged, ignored or resolved. Reversible.",
  capability: "thread:create",
  approval: "none",
  backs: ["signals:setStatus"],
  idempotent: true,
  input: z.object({
    signal: z.string().min(1).describe("Signal id."),
    status: signalStatusEnum,
  }),
  preview: async (ctx, scope, input) => {
    const signal = await resolveSignal(ctx, scope.organizationId, input.signal);
    return {
      target: { kind: "signal", ref: signal._id, label: signal.title },
      summary: `Mark the signal "${signal.title.slice(0, 80)}" ${input.status}`,
      before: { status: signal.status },
      after: { status: input.status },
    };
  },
  apply: async (ctx, scope, input) => {
    const signal = await resolveSignal(ctx, scope.organizationId, input.signal);
    await setSignalStatus(
      ctx,
      { organizationId: scope.organizationId, userId: scope.userId },
      signal,
      input.status
    );
    return { status: input.status };
  },
});

export const signalsOpenThread = writeTool({
  name: "signals_open_thread",
  area: "signals",
  title: "Open a thread for a signal",
  description:
    "Open a thread for a signal (e.g. one no rule matched); returns its existing thread if it has one.",
  capability: "thread:create",
  backs: ["signals:openThread"],
  idempotent: true,
  input: z.object({ signal: z.string().min(1).describe("Signal id.") }),
  preview: async (ctx, scope, input) => {
    const signal = await resolveSignal(ctx, scope.organizationId, input.signal);
    const existing = await threadKeyOf(ctx, signal);
    return {
      target: { kind: "signal", ref: signal._id, label: signal.title },
      summary: existing
        ? `The signal already has ${existing}`
        : `Open a thread for the signal "${signal.title.slice(0, 80)}"`,
      before: { thread: existing },
      after: { thread: existing ?? "new" },
    };
  },
  apply: async (ctx, scope, input) => {
    const signal = await resolveSignal(ctx, scope.organizationId, input.signal);
    const thread = await openThreadForSignal(ctx, signal, scope.memberId);
    return { thread: threadKey(thread.number) };
  },
});

export const SIGNAL_TOOLS = [
  signalsList,
  signalsGet,
  signalsSetStatus,
  signalsOpenThread,
];
