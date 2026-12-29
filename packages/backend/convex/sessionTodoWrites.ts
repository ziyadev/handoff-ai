import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import {
  MAX_SESSION_TODOS,
  sameSessionTodos,
  sessionTodoValidator,
} from "./sessionTodoModel";

// Writes of the agents' to-do lists (sessionTodos.ts reads them). Written on
// their own, before the rest of a run callback (harnessCallback.ts), and
// touching nothing but the list's row: no thread, agent or session doc, so a
// busy thread never makes a progress update wait or fail, and the update
// shows as soon as it lands. A list can also come ahead of the callback that
// carries it (`kind: "run-todos"`, runProtocol.ts) when that callback waits
// behind slower ones; `seq` keeps the newest list either way, and drops a
// retried, repeated or older delivery. The runtime sends one session's list
// writes one at a time (`todoLane`, packages/runtime/src/session.ts), so two
// of them never run at once on this row.
//
// Kept apart from the read side on purpose: this module imports nothing
// beyond the schema's validators, so the mutation the runtime calls for
// every list change loads in no time (threadAccess.ts brings in auth).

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
