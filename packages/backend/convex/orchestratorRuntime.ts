import type { Infer } from "convex/values";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import type { TurnResult } from "./orchestratorAgent";
import {
  causeOfThrown,
  loadSetup,
  runOrchestratorTurn,
} from "./orchestratorAgent";
import type { TurnSetup } from "./orchestratorContext";
import { turnPaused } from "./orchestratorContext";
import type { TurnEnd } from "./orchestratorWake";
import {
  endTurn,
  parkedTurnEventsQuery,
  pendingEventsQuery,
} from "./orchestratorWake";
import type { ThreadStatus } from "./threadModel";
import {
  isParkedThread,
  MAX_PENDING_EVENTS,
  threadStatusValidator,
  wakePayloadValidator,
} from "./threadModel";

// One turn per orchestrator agent of a thread at a time (orchestratorWake.ts
// schedules it; `agentKey` names a specialist, absent = the lead). `turn`
// reads `pendingEvents`, runs the model (orchestratorAgent.ts), then calls
// `finishTurn` with the ids of the events it handled. A failed turn keeps
// its events when it did nothing (retried after a backoff), or consumes
// them and tells the retry what it already did (orchestratorWake.ts).

const pendingEventValidator = v.object({
  _id: v.id("orchestratorEvents"),
  at: v.number(),
  kind: v.string(),
  text: v.string(),
  payload: v.optional(wakePayloadValidator),
});

/**
 * Unconsumed events for one orchestrator's queue, oldest first (max 50).
 * On a thread parked in Backlog the lead's turn is a parked turn: it reads
 * only the human messages (PARKED_TURN_KINDS); the rest stays queued until
 * the thread leaves Backlog.
 */
export const pendingEvents = internalQuery({
  args: { threadId: v.id("threads"), agentKey: v.optional(v.string()) },
  returns: v.object({
    events: v.array(pendingEventValidator),
    /** What the turn's context must agree on (null = thread gone). */
    thread: v.union(
      v.object({ paused: v.boolean(), status: threadStatusValidator }),
      v.null()
    ),
  }),
  handler: async (ctx, { threadId, agentKey }) => {
    const thread = await ctx.db.get("threads", threadId);
    const parked =
      agentKey === undefined && thread !== null && isParkedThread(thread);
    // Read by kind while parked: queued reports can't crowd them out.
    const rows = parked
      ? await parkedTurnEventsQuery(ctx, threadId, MAX_PENDING_EVENTS)
      : await pendingEventsQuery(ctx, threadId, agentKey, MAX_PENDING_EVENTS);
    return {
      events: rows.map(({ _id, at, kind, text, payload }) => ({
        _id,
        at,
        kind,
        text,
        payload,
      })),
      thread: thread && {
        status: thread.status,
        paused: await turnPaused(ctx, thread, agentKey),
      },
    };
  },
});

const failureValidator = v.object({ kind: v.string() });

/**
 * Ends turn `turnSeq`: consumes `consumedIds`; starts the next turn when
 * events are still pending (arrived mid-turn), else the orchestrator goes
 * idle. `retry` / `blocked`: the turn failed (retried after a backoff, or
 * escalated); `interrupted`: it acted before failing (orchestratorWake.endTurn).
 */
export const finishTurn = internalMutation({
  args: {
    threadId: v.id("threads"),
    turnSeq: v.number(),
    consumedIds: v.array(v.id("orchestratorEvents")),
    agentKey: v.optional(v.string()),
    retry: v.optional(failureValidator),
    blocked: v.optional(failureValidator),
    interrupted: v.optional(v.array(v.string())),
  },
  returns: v.union(
    v.literal("idle"),
    v.literal("rescheduled"),
    v.literal("stale"),
    v.literal("retry"),
    v.literal("escalated")
  ),
  handler: async (
    ctx,
    { threadId, turnSeq, consumedIds, agentKey, retry, blocked, interrupted }
  ) =>
    await endTurn(ctx, threadId, turnSeq, consumedIds, agentKey, {
      ...(retry ? { retry } : {}),
      ...(blocked ? { blocked } : {}),
      ...(interrupted ? { interrupted } : {}),
    }),
});

/**
 * How a turn's result ends it: a done turn consumes every event; a failed
 * one that did nothing keeps them for the retry (or the person, when
 * blocked); a failed one that acted consumes them and is told what it did.
 */
export const turnEndFor = (
  result: TurnResult,
  eventIds: readonly Id<"orchestratorEvents">[]
): TurnEnd & { consumedIds: Id<"orchestratorEvents">[] } => {
  const kind = result.errorKind ?? "internal";
  if (result.outcome === "blocked") {
    return { consumedIds: [], blocked: { kind } };
  }
  if (result.outcome === "retry") {
    return result.acted
      ? {
          consumedIds: [...eventIds],
          retry: { kind },
          interrupted: result.actedTools,
        }
      : { consumedIds: [], retry: { kind } };
  }
  return { consumedIds: [...eventIds] };
};

interface PendingEvents {
  events: Infer<typeof pendingEventValidator>[];
  thread: { paused: boolean; status: ThreadStatus } | null;
}

/**
 * The turn's context, loaded again when the thread moved between its read
 * and the events' (parked, started, paused): the two run in parallel, and
 * the events, the parked toolset and the pause must come from one state.
 */
const currentSetup = async (
  loading: Promise<TurnSetup | null>,
  thread: PendingEvents["thread"],
  reload: () => Promise<TurnSetup | null>
): Promise<TurnSetup | null> => {
  const setup = await loading;
  const agrees =
    setup === null ||
    (setup.context.thread.status === thread?.status &&
      setup.orchestratorPaused === thread.paused);
  return agrees ? setup : await reload();
};

/**
 * One orchestrator turn: runs the lead's (or the specialist's) model on the
 * pending events (orchestratorAgent.ts) and always finishes the turn, also
 * on failure, so it doesn't stay "running" until the watchdog. A throw is a
 * failed turn that may have acted.
 */
export const turn = internalAction({
  args: {
    threadId: v.id("threads"),
    turnSeq: v.number(),
    agentKey: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, turnSeq, agentKey }) => {
    // Loaded while the events are read: people wait for the turn to start.
    const setup = loadSetup(ctx, threadId, agentKey);
    // A failed load is handled where the turn awaits it (or not at all, when
    // there is nothing to do).
    setup.catch(() => undefined);
    const { events, thread }: PendingEvents = await ctx.runQuery(
      internal.orchestratorRuntime.pendingEvents,
      { threadId, agentKey }
    );
    let result: TurnResult = {
      outcome: "done",
      acted: false,
      actedTools: [],
    };
    try {
      if (events.length > 0) {
        result = await runOrchestratorTurn(ctx, threadId, events, {
          agentKey,
          setup: currentSetup(setup, thread, () =>
            loadSetup(ctx, threadId, agentKey)
          ),
        });
      }
    } catch (error) {
      console.error(
        `orchestrator turn ${turnSeq}${agentKey ? ` (@${agentKey})` : ""} failed: ${error instanceof Error ? error.message : String(error)}`
      );
      result = {
        outcome: "retry",
        errorKind: causeOfThrown(error),
        acted: true,
        actedTools: [],
      };
    } finally {
      const end = turnEndFor(
        result,
        events.map((event) => event._id)
      );
      const { interrupted, ...rest } = end;
      await ctx.runMutation(internal.orchestratorRuntime.finishTurn, {
        threadId,
        turnSeq,
        agentKey,
        ...rest,
        ...(interrupted ? { interrupted: [...interrupted] } : {}),
      });
    }
    return null;
  },
});
