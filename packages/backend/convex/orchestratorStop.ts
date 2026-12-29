import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { CHAT_MESSAGE_MAX } from "./orchestratorChat";
import {
  ownerTurnState,
  stopThreadTurns,
  threadBusy,
} from "./orchestratorWake";
import {
  ownsThread,
  requireThread,
  requireThreadWriter,
  threadReader,
} from "./threadAccess";
import { postEvent } from "./threadCore";
import {
  clampSummary,
  isChatThread,
  ORCHESTRATOR_MESSAGE_MAX,
  threadError,
} from "./threadModel";
import { postAgentMessage } from "./threadOps";

// Stop (the composer's Stop button): a person ends the lead orchestrator's
// running turn. `stopLeadTurn` flags it (`stopSeq`); the turn polls
// `stopRequested`, aborts its model call and ends cleanly: the reply it was
// writing is kept, then a "stopped" line. Workers it started keep running.

/**
 * Whether Handoff is on a turn in the thread or about to start one (a held
 * message, a scheduled retry), the lead's or a specialist's: what shows it
 * thinking and what the composer's Stop stops. A turn already flagged
 * stopped, or whose run died, no longer counts.
 */
export const isWorking = (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">
): Promise<boolean> => threadBusy(ctx, thread);

/** The text of the "stopped" timeline line, after the lead's name. */
export const STOPPED_TEXT = "was stopped (a person pressed Stop)";

export const stopResultValidator = v.union(
  v.literal("cancelled"),
  v.literal("idle"),
  v.literal("stopping")
);

/**
 * Stops the thread's turns (orchestratorWake.stopThreadTurns): the lead's
 * and any specialist's. A turn that hadn't started is gone at once, so its
 * "stopped" line is written here; a running one writes its own when it ends
 * (recordStopped).
 */
export const stopThreadTurn = async (
  ctx: MutationCtx,
  thread: Doc<"threads">
) => {
  const result = await stopThreadTurns(ctx, thread);
  if (result === "cancelled") {
    await postEvent(ctx, thread, { kind: "stopped", text: STOPPED_TEXT });
  }
  return result;
};

/** Stop on a task thread: the lead's running turn ends now. */
export const stopTurn = mutation({
  args: { threadId: v.id("threads") },
  returns: stopResultValidator,
  handler: async (ctx, { threadId }) => {
    const actor = await requireThreadWriter(ctx);
    const thread = await requireThread(ctx, threadId, actor.organizationId);
    if (isChatThread(thread)) {
      // Chats are private: chats.stop checks the owner.
      throw threadError("not_found", "Thread not found.");
    }
    return await stopThreadTurn(ctx, thread);
  },
});

/** Whether the lead works on a task thread now (the thread composer's Stop). */
export const working = query({
  args: { threadId: v.id("threads") },
  returns: v.boolean(),
  handler: async (ctx, { threadId }) => {
    const actor = await threadReader(ctx);
    if (!(await ownsThread(ctx, actor, threadId))) {
      return false;
    }
    const thread = await ctx.db.get("threads", threadId);
    if (!thread || isChatThread(thread)) {
      return false;
    }
    return await isWorking(ctx, thread);
  },
});

/**
 * Whether a person stopped turn `turnSeq` of the lead, or of the specialist
 * `agentKey` (polled by the turn).
 */
export const stopRequested = internalQuery({
  args: {
    threadId: v.id("threads"),
    turnSeq: v.number(),
    agentKey: v.optional(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, { threadId, turnSeq, agentKey }) => {
    const state = await ownerTurnState(ctx, threadId, agentKey);
    if (!state) {
      return true;
    }
    return state.stopSeq === turnSeq || state.turnSeq !== turnSeq;
  },
});

/**
 * A stopped turn's trace: what it had written so far (when it posted
 * nothing yet), then the "stopped" line.
 */
export const recordStopped = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentKey: v.string(),
    partial: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, agentKey, partial }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return null;
    }
    const text = partial?.trim() ?? "";
    if (text.length > 0) {
      const max = isChatThread(thread)
        ? CHAT_MESSAGE_MAX
        : ORCHESTRATOR_MESSAGE_MAX;
      try {
        await postAgentMessage(
          ctx,
          threadId,
          clampSummary(text, max),
          agentKey
        );
      } catch (error) {
        console.warn(
          `stopped turn: partial reply not kept: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    await postEvent(ctx, thread, {
      actorId: agentKey,
      kind: "stopped",
      text: STOPPED_TEXT,
    });
    return null;
  },
});
