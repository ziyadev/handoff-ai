import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

// Thread stall detector (cron, every 15 minutes): open threads with no
// progress escalate step by step (threads.stall), and stalled routine runs
// time out (`timed_out`). Stub: filled in by workstream A3.

export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async () => await Promise.resolve(null),
});
