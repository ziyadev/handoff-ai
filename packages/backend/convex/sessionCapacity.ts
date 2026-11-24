import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";

// Run slots per workspace and harness (harnessCapacity): `admit` decides
// whether a starting session runs now or queues (concurrency cap, usage
// limit), `release` frees its slot, `onUsageLimit` backs the harness off
// until the limit resets, and `drain` (cron, every minute) starts queued
// sessions. Stub: filled in by workstream E; today every session runs.

/** Whether a session about to start may run now; today always `"run"`. */
export const admit = async (
  _ctx: MutationCtx,
  _session: Doc<"sessions">
): Promise<"run" | "queued"> => await Promise.resolve("run");

/** The session no longer occupies a run slot (idle, failed, stopped, suspended). */
export const release = async (
  _ctx: MutationCtx,
  _session: Doc<"sessions">
): Promise<void> => {
  await Promise.resolve();
};

/** The harness hit its plan's usage limit (resets at `resetsAt`, when known). */
export const onUsageLimit = async (
  _ctx: MutationCtx,
  _session: Doc<"sessions">,
  _resetsAt: number | undefined
): Promise<void> => {
  await Promise.resolve();
};

export const drain = internalMutation({
  args: {},
  returns: v.null(),
  handler: async () => await Promise.resolve(null),
});
