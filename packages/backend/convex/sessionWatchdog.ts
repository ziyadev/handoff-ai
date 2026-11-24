import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

// Session watchdog (cron, every 2 minutes): finds sessions whose run went
// quiet or unreachable and retries delivery or fails them with a reason
// (sessions.watchdog, startAttempts). Stub: filled in by workstream A2,
// then made status-based by workstream A2b.

export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async () => await Promise.resolve(null),
});
