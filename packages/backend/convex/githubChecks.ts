import { v } from "convex/values";
import { internalAction } from "./_generated/server";

// Failed CI check details for a session's head commit (check summaries,
// annotations, job log tails; cached in ciFailures). Stub: filled in by
// workstream D1b; today nothing is fetched.

export const failuresForSession = internalAction({
  args: { sessionId: v.id("sessions") },
  returns: v.array(
    v.object({
      checkName: v.string(),
      summary: v.string(),
      logTail: v.string(),
    })
  ),
  handler: async () => await Promise.resolve([]),
});
