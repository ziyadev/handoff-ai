import { v } from "convex/values";
import { query } from "./_generated/server";
import { sessionTodoListValidator } from "./sessionTodoModel";
import { ownsThread, threadReader } from "./threadAccess";

// Agents' own to-do lists (sessionTodoModel.ts): one row per session,
// written straight from its run callbacks (sessionTodoWrites.ts) and read by
// the thread page.

/** Sessions with a list, per thread (one per agent run). */
const MAX_LISTS_PER_THREAD = 50;

/** The agents' to-do lists of a thread in the viewer's workspace ([] otherwise). */
export const listForThread = query({
  args: { threadId: v.id("threads") },
  returns: v.array(sessionTodoListValidator),
  handler: async (ctx, { threadId }) => {
    const actor = await threadReader(ctx);
    if (!(await ownsThread(ctx, actor, threadId))) {
      return [];
    }
    const rows = await ctx.db
      .query("sessionTodos")
      .withIndex("by_threadId", (q) => q.eq("threadId", threadId))
      .take(MAX_LISTS_PER_THREAD);
    return rows.map((row) => ({
      sessionId: row.sessionId,
      agentKey: row.agentKey,
      items: row.items,
      turn: row.turn,
      updatedAt: row.updatedAt,
    }));
  },
});
