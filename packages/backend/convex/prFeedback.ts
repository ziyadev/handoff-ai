import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";

// PR review feedback loop (prWatches, prFeedbackItems): `watchPr` starts
// watching a session's PR once it is recorded, `routeFeedback` takes review
// and comment webhooks, `sweep` (cron, every 5 minutes) polls watched PRs,
// and `refreshNow` polls one session's PR on demand. Stub: filled in by
// workstream D2.

export const watchPr = async (
  _ctx: MutationCtx,
  _session: Doc<"sessions">
): Promise<void> => {
  await Promise.resolve();
};

export const routeFeedback = async (
  _ctx: Pick<ActionCtx, "runMutation">,
  _eventName: string | null,
  _payload: unknown
): Promise<void> => {
  await Promise.resolve();
};

export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async () => await Promise.resolve(null),
});

export const refreshNow = internalMutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async () => await Promise.resolve(null),
});
