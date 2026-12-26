import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { CHAT_MESSAGE_MAX } from "./orchestratorChat";
import { stopLeadTurn } from "./orchestratorWake";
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
  leadTurnState,
  ORCHESTRATOR_MESSAGE_MAX,
  threadError,
  withLeadTurn,
} from "./threadModel";
import { postAgentMessage } from "./threadOps";

// Stop (the composer's Stop button): a person ends the lead orchestrator's
// running turn. `stopLeadTurn` flags it (`stopSeq`); the turn polls
// `stopRequested`, aborts its model call and ends cleanly: the reply it was
// writing is kept, then a "stopped" line. Workers it started keep running.

/**
 * Whether the lead is on a turn or about to start one (a held message): what
 * the composer's Stop button stops. A turn already flagged stopped no longer
 * counts.
 */
export const isWorking = (thread: Doc<"threads">): boolean => {
  const state = thread.orchestrator;
  if (state.running) {
    return state.stopSeq === undefined || state.stopSeq !== state.turnSeq;
  }
  return state.heldSince !== undefined;
};

/** The text of the "stopped" timeline line, after the lead's name. */
export const STOPPED_TEXT = "was stopped (a person pressed Stop)";

export const stopResultValidator = v.union(
  v.literal("cancelled"),
  v.literal("idle"),
  v.literal("stopping")
);

/**
 * Stops the lead's turn (orchestratorWake.stopLeadTurn). A turn that hadn't
 * started is gone at once, so its "stopped" line is written here; a running
 * one writes its own when it ends (recordStopped).
 */
export const stopThreadTurn = async (
  ctx: MutationCtx,
  thread: Doc<"threads">
) => {
  const result = await stopLeadTurn(ctx, thread);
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
    return isWorking(await withLeadTurn(ctx, thread));
  },
});

/** Whether a person stopped turn `turnSeq` of the lead (polled by the turn). */
export const stopRequested = internalQuery({
  args: { threadId: v.id("threads"), turnSeq: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { threadId, turnSeq }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return true;
    }
    const state = await leadTurnState(ctx, thread);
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
