import { v } from "convex/values";
import { internalMutation, query } from "./_generated/server";
import {
  MAX_SESSION_TODOS,
  sameSessionTodos,
  sessionTodoListValidator,
  sessionTodoValidator,
} from "./sessionTodoModel";
import { ownsThread, threadReader } from "./threadAccess";

// Agents' own to-do lists (sessionTodoModel.ts): one row per session,
// written straight from its run callbacks and read by the thread page.
// Written on its own, before the rest of the callback (harnessCallback.ts),
// and touching nothing but its row: no thread, agent or session doc, so a
// busy thread never makes a progress update wait or fail, and the update
// shows as soon as it lands. Only the session's runtime writes it, one
// callback at a time; `seq` drops a retried or older delivery.

/** Sessions with a list, per thread (one per agent run). */
const MAX_LISTS_PER_THREAD = 50;

/** POST /harness/callback `todos` of a run callback (harnessCallback.ts). */
export const apply = internalMutation({
  args: {
    organizationId: v.string(),
    sessionId: v.string(),
    seq: v.optional(v.number()),
    turn: v.optional(v.number()),
    todos: v.array(sessionTodoValidator),
  },
  returns: v.union(
    v.literal("ok"),
    v.literal("unchanged"),
    v.literal("stale"),
    v.literal("not_found")
  ),
  handler: async (ctx, args) => {
    const sessionId = ctx.db.normalizeId("sessions", args.sessionId);
    if (!sessionId) {
      return "not_found";
    }
    const items = args.todos.slice(0, MAX_SESSION_TODOS);
    const now = Date.now();
    const row = await ctx.db
      .query("sessionTodos")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .unique();
    if (row) {
      if (row.organizationId !== args.organizationId) {
        return "not_found";
      }
      const older =
        args.seq !== undefined && row.seq !== undefined && args.seq <= row.seq;
      if (older) {
        return "stale";
      }
      if (sameSessionTodos(row.items, items)) {
        return "unchanged";
      }
      await ctx.db.patch("sessionTodos", row._id, {
        items,
        seq: args.seq,
        turn: args.turn,
        updatedAt: now,
      });
      return "ok";
    }
    // The first list of a session: the session says whose it is.
    const session = await ctx.db.get("sessions", sessionId);
    if (session?.organizationId !== args.organizationId) {
      return "not_found";
    }
    await ctx.db.insert("sessionTodos", {
      sessionId,
      threadId: session.threadId,
      organizationId: session.organizationId,
      agentKey: session.agentKey,
      items,
      seq: args.seq,
      turn: args.turn,
      updatedAt: now,
    });
    return "ok";
  },
});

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
