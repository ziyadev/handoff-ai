import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { MAX_ROUTINES } from "./routineModel";
import { deleteRoutineRows, notifyRoutineStopped } from "./routineNotify";

// Routine cleanup when its owner leaves or the workspace is deleted
// (docs/plans/routines.md 5). Kept out of routines.ts so workspaces.ts can
// call it without an import cycle (routines.ts imports workspaces.ts).

/** Cancels a routine's pending fire, if any. */
export const cancelRoutineJob = async (
  ctx: MutationCtx,
  routine: Pick<Doc<"routines">, "nextRunJobId">
): Promise<void> => {
  if (routine.nextRunJobId) {
    await ctx.scheduler.cancel(routine.nextRunJobId);
  }
};

/**
 * Deletes a routine now and its run history in scheduled batches
 * (routines.deleteRunsBatch), cancelling its pending fire.
 */
export const deleteRoutine = async (
  ctx: MutationCtx,
  routine: Doc<"routines">
): Promise<void> => {
  await cancelRoutineJob(ctx, routine);
  await ctx.db.delete("routines", routine._id);
  await deleteRoutineRows(ctx, routine._id);
  await ctx.scheduler.runAfter(0, internal.routines.deleteRunsBatch, {
    routineId: routine._id,
  });
};

/**
 * A member left or was removed (workspaces.memberRemoved): the routines
 * they own stop (they run on that member's Claude subscription) until
 * someone with `agent:manage` takes them over; those members hear about
 * each one that was running (routineNotify.notifyRoutineStopped).
 */
export const pauseMemberRoutines = async (
  ctx: MutationCtx,
  organizationId: string,
  userId: string
): Promise<void> => {
  const routines = await ctx.db
    .query("routines")
    .withIndex("by_organizationId_and_ownerUserId", (q) =>
      q.eq("organizationId", organizationId).eq("ownerUserId", userId)
    )
    .take(MAX_ROUTINES);
  const now = Date.now();
  for (const routine of routines) {
    // biome-ignore lint/performance/noAwaitInLoops: at most MAX_ROUTINES, one cancel + patch each.
    await cancelRoutineJob(ctx, routine);
    await ctx.db.patch("routines", routine._id, {
      status: "paused",
      pauseReason: "owner_removed",
      nextRunAt: undefined,
      nextRunJobId: undefined,
      updatedAt: now,
    });
    // Ones paused by hand weren't going to run anyway: no need to chase anyone.
    if (routine.status !== "paused") {
      await notifyRoutineStopped(ctx, routine, "owner_removed");
    }
  }
};

/** A deleted workspace's routines (workspaces.deleteWorkspaceData). */
export const deleteWorkspaceRoutines = async (
  ctx: MutationCtx,
  organizationId: string
): Promise<void> => {
  const routines = await ctx.db
    .query("routines")
    .withIndex("by_organizationId_and_createdAt", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_ROUTINES);
  for (const routine of routines) {
    // biome-ignore lint/performance/noAwaitInLoops: at most MAX_ROUTINES.
    await deleteRoutine(ctx, routine);
  }
};
