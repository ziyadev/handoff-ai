import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { notifyApprovalFallback } from "./inboxNotify";

// Scheduled half of the on-call routing in inboxNotify.ts: an approval that
// went to the on-call only reaches the thread's other people once
// ON_CALL_GRACE_MS passed without an answer.

export const approvalFallback = internalMutation({
  args: { activityId: v.id("threadActivities") },
  returns: v.null(),
  handler: async (ctx, { activityId }) => {
    await notifyApprovalFallback(ctx, activityId);
    return null;
  },
});
