import type { Infer } from "convex/values";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { runOrchestratorTurn } from "./orchestratorAgent";
import { endTurn, pendingEventsQuery } from "./orchestratorWake";
import { MAX_PENDING_EVENTS, wakePayloadValidator } from "./threadModel";

// One turn per orchestrator agent of a thread at a time (orchestratorWake.ts
// schedules it; `agentKey` names a specialist, absent = the lead). `turn`
// reads `pendingEvents`, runs the model (orchestratorAgent.ts), then calls
// `finishTurn` with the ids of the events it handled.

const pendingEventValidator = v.object({
  _id: v.id("orchestratorEvents"),
  at: v.number(),
  kind: v.string(),
  text: v.string(),
  payload: v.optional(wakePayloadValidator),
});

/** Unconsumed events for one orchestrator's queue, oldest first (max 50). */
export const pendingEvents = internalQuery({
  args: { threadId: v.id("threads"), agentKey: v.optional(v.string()) },
  returns: v.array(pendingEventValidator),
  handler: async (ctx, { threadId, agentKey }) => {
    const rows = await pendingEventsQuery(
      ctx,
      threadId,
      agentKey,
      MAX_PENDING_EVENTS
    );
    return rows.map(({ _id, at, kind, text, payload }) => ({
      _id,
      at,
      kind,
      text,
      payload,
    }));
  },
});

/**
 * Ends turn `turnSeq`: consumes `consumedIds`; starts the next turn when
 * events are still pending (arrived mid-turn), else the orchestrator goes idle.
 */
export const finishTurn = internalMutation({
  args: {
    threadId: v.id("threads"),
    turnSeq: v.number(),
    consumedIds: v.array(v.id("orchestratorEvents")),
    agentKey: v.optional(v.string()),
  },
  returns: v.union(
    v.literal("idle"),
    v.literal("rescheduled"),
    v.literal("stale")
  ),
  handler: async (ctx, { threadId, turnSeq, consumedIds, agentKey }) =>
    await endTurn(ctx, threadId, turnSeq, consumedIds, agentKey),
});

/**
 * One orchestrator turn: runs the lead's (or the specialist's) model on the
 * pending events (orchestratorAgent.ts) and always finishes the turn, also
 * on failure, so it doesn't stay "running" until the watchdog.
 */
export const turn = internalAction({
  args: {
    threadId: v.id("threads"),
    turnSeq: v.number(),
    agentKey: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, turnSeq, agentKey }) => {
    const events: Infer<typeof pendingEventValidator>[] = await ctx.runQuery(
      internal.orchestratorRuntime.pendingEvents,
      { threadId, agentKey }
    );
    try {
      if (events.length > 0) {
        await runOrchestratorTurn(ctx, threadId, events, agentKey);
      }
    } catch (error) {
      console.error(
        `orchestrator turn ${turnSeq}${agentKey ? ` (@${agentKey})` : ""} failed: ${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      await ctx.runMutation(internal.orchestratorRuntime.finishTurn, {
        threadId,
        turnSeq,
        consumedIds: events.map((event) => event._id),
        agentKey,
      });
    }
    return null;
  },
});
