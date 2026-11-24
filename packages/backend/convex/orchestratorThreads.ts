import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { query } from "./_generated/server";
import { teamReader } from "./teamAccess";

// The threads an orchestrator takes part in, for its page's Board and List.
// A specialist joins a thread through a `threadAgents` row of kind
// "orchestrator"; the lead is on every thread, so the web app never asks for
// it (it shows the whole workspace instead).

/** Newest memberships first; older threads fall off a very busy specialist. */
const MAX_MEMBERSHIPS = 500;

export const threadIds = query({
  args: { orchestratorId: v.id("orchestrators") },
  returns: v.array(v.id("threads")),
  handler: async (ctx, args) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    const orchestrator = await ctx.db.get("orchestrators", args.orchestratorId);
    if (orchestrator?.organizationId !== actor.organizationId) {
      return [];
    }
    const memberships = await ctx.db
      .query("threadAgents")
      .withIndex("by_orchestratorId_and_kind", (q) =>
        q.eq("orchestratorId", orchestrator._id).eq("kind", "orchestrator")
      )
      .order("desc")
      .take(MAX_MEMBERSHIPS);
    const ids = new Set<Id<"threads">>();
    for (const membership of memberships) {
      ids.add(membership.threadId);
    }
    return [...ids];
  },
});
