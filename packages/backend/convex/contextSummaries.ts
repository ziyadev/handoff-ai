import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { contextSummaryFields } from "./contextSummaryModel";

// Reads and writes an agent thread's compaction summary (contextSummaryModel.ts).

const summaryValidator = v.object(contextSummaryFields);

export const get = internalQuery({
  args: { agentThreadId: v.string() },
  returns: v.union(summaryValidator, v.null()),
  handler: async (ctx, { agentThreadId }) => {
    const row = await ctx.db
      .query("contextSummaries")
      .withIndex("by_agentThreadId", (q) =>
        q.eq("agentThreadId", agentThreadId)
      )
      .unique();
    if (!row) {
      return null;
    }
    const { _id, _creationTime, ...fields } = row;
    return fields;
  },
});

/**
 * Stores a new summary and cut point. A cut point before the stored one
 * (a slower compaction of the same thread finishing late) is ignored, so
 * the marker only ever moves forward.
 */
export const save = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentThreadId: v.string(),
    summary: v.string(),
    firstKeptOrder: v.number(),
    firstKeptStepOrder: v.number(),
    tokensBefore: v.number(),
    tokensAfter: v.number(),
    modelId: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("contextSummaries")
      .withIndex("by_agentThreadId", (q) =>
        q.eq("agentThreadId", args.agentThreadId)
      )
      .unique();
    const at = Date.now();
    if (!existing) {
      await ctx.db.insert("contextSummaries", { ...args, compactions: 1, at });
      return true;
    }
    const behind =
      args.firstKeptOrder < existing.firstKeptOrder ||
      (args.firstKeptOrder === existing.firstKeptOrder &&
        args.firstKeptStepOrder <= existing.firstKeptStepOrder);
    if (behind) {
      return false;
    }
    await ctx.db.patch("contextSummaries", existing._id, {
      ...args,
      compactions: existing.compactions + 1,
      at,
    });
    return true;
  },
});
