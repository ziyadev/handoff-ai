import { internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { resolveAssignmentRows } from "./inboxNotify";
import { MAX_PROFILES, profileRow } from "./teamWorkload";

// Removes a deleted workspace's team: orchestrators, agent roles and rules,
// archived rows included, team notes and member profiles (separate module so
// workspaces.ts doesn't import orchestrators.ts). Also a departed member's
// team data (docs/plans/team-launch.md 2.2): their profile, others' backup
// pointing at them, and their assignments.

/** Threads unassigned per mutation when a member leaves (the rest continue). */
const UNASSIGN_BATCH = 100;

export const deleteWorkspaceTeam = async (
  ctx: MutationCtx,
  organizationId: string
) => {
  // Archived rows aren't capped, so iterate instead of `.take()`.
  for await (const rule of ctx.db
    .query("orchestratorRules")
    .withIndex("by_organizationId_and_source_and_enabled", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("orchestratorRules", rule._id);
  }
  for await (const role of ctx.db
    .query("agentRoles")
    .withIndex("by_organizationId_and_slug", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("agentRoles", role._id);
  }
  for await (const orchestrator of ctx.db
    .query("orchestrators")
    .withIndex("by_organizationId_and_slug", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("orchestrators", orchestrator._id);
  }
  for await (const profile of ctx.db
    .query("memberProfiles")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("memberProfiles", profile._id);
  }
  for await (const note of ctx.db
    .query("orchestratorNotes")
    .withIndex("by_organizationId_and_archivedAt", (q) =>
      q.eq("organizationId", organizationId)
    )) {
    await ctx.db.delete("orchestratorNotes", note._id);
  }
};

/**
 * A member left or was removed (workspaces.memberRemoved): their profile is
 * deleted, other profiles stop naming them as backup, and their assigned
 * threads (any status) become unassigned with their open `assignment` inbox
 * rows resolved. More than UNASSIGN_BATCH threads continue in a scheduled
 * mutation. The thread's timeline keeps who was assigned. What they always
 * allowed on threads asks again (threads.clearAutoApprove; the gates already
 * ignore it, this keeps it from coming back if they rejoin).
 */
export const deleteMemberTeamData = async (
  ctx: MutationCtx,
  organizationId: string,
  userId: string
): Promise<void> => {
  const own = await profileRow(ctx, organizationId, userId);
  if (own) {
    await ctx.db.delete("memberProfiles", own._id);
  }
  const profiles = await ctx.db
    .query("memberProfiles")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_PROFILES);
  for (const profile of profiles) {
    if (profile.backupUserId === userId) {
      // biome-ignore lint/performance/noAwaitInLoops: bounded by MAX_PROFILES.
      await ctx.db.patch("memberProfiles", profile._id, {
        backupUserId: undefined,
      });
    }
  }
  await unassignMember(ctx, organizationId, userId);
  await ctx.scheduler.runAfter(0, internal.threads.clearAutoApprove, {
    organizationId,
    before: Date.now(),
    target: { kind: "grantedBy", userId },
  });
};

/** Unassigns up to UNASSIGN_BATCH of the member's threads; schedules the rest. */
export const unassignMember = async (
  ctx: MutationCtx,
  organizationId: string,
  userId: string
): Promise<void> => {
  const threads = await ctx.db
    .query("threads")
    .withIndex("by_organizationId_and_assigneeUserId_and_status", (q) =>
      q.eq("organizationId", organizationId).eq("assigneeUserId", userId)
    )
    .take(UNASSIGN_BATCH);
  for (const thread of threads) {
    // biome-ignore lint/performance/noAwaitInLoops: bounded by UNASSIGN_BATCH.
    await ctx.db.patch("threads", thread._id, {
      assigneeUserId: undefined,
      assignedBy: undefined,
      assignedAt: undefined,
    });
    await resolveAssignmentRows(ctx, thread._id);
  }
  if (threads.length === UNASSIGN_BATCH) {
    await ctx.scheduler.runAfter(0, internal.workspaces.unassignRemovedMember, {
      organizationId,
      userId,
    });
  }
};
