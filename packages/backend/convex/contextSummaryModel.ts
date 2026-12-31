import { v } from "convex/values";

// An orchestrator's memory of the part of its own conversation it no longer
// replays (contextCompaction.ts, historyMemory.ts): Pi's compaction summary
// and the cut-point marker, the first @convex-dev/agent message after it.
// One row per agent thread (a thread's lead and each specialist have their
// own); a later compaction replaces it, folding the old summary in.

export const contextSummaryFields = {
  threadId: v.id("threads"),
  /** The @convex-dev/agent thread whose older messages it stands for. */
  agentThreadId: v.string(),
  summary: v.string(),
  /** The cut point: messages from (order, stepOrder) on are replayed. */
  firstKeptOrder: v.number(),
  firstKeptStepOrder: v.number(),
  /** Estimated history tokens when it was made, and after. */
  tokensBefore: v.number(),
  tokensAfter: v.number(),
  /** Compactions so far on this agent thread. */
  compactions: v.number(),
  /** The model that wrote it. */
  modelId: v.string(),
  at: v.number(),
};
