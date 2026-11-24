import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { userIdOfKey } from "./threadModel";

// Which repository secrets a role's run receives (repositorySecrets
// .minPermission), and when a thread's runs get none at all.

type RolePermission = Doc<"agentRoles">["permission"];

const PERMISSION_RANK: Record<RolePermission, number> = {
  "read-only": 0,
  "edit-code": 1,
  "open-prs": 2,
};

/** Read by the integration step to tell the thread why a run has no secrets. */
export const SECRETS_WITHHELD_NOTE =
  "Repository secrets are withheld from this run: the thread was opened from an external signal and no workspace member has replied yet. Reply in the thread to release them.";

/** Activity rows read when looking for a member's action (newest first). */
const ACTIVITY_SCAN = 100;

/**
 * The secrets a role's run receives: those whose `minPermission` is at or
 * below the role's permission. No `minPermission` (older rows) = every role.
 * `withheld` (see `secretsWithheld`) returns none.
 */
export const secretsForRole = <T extends { minPermission?: string }>(
  secrets: readonly T[],
  permission: RolePermission,
  options: { withheld?: boolean } = {}
): T[] => {
  if (options.withheld) {
    return [];
  }
  const rank = PERMISSION_RANK[permission];
  return secrets.filter((secret) => {
    const min = secret.minPermission;
    if (min === undefined) {
      return true;
    }
    const minRank = PERMISSION_RANK[min as RolePermission];
    // An unknown stored value is treated as the strictest level.
    return (minRank ?? PERMISSION_RANK["open-prs"]) <= rank;
  });
};

const isOutsiderOpened = (thread: Doc<"threads">): boolean =>
  thread.source.kind !== "manual" &&
  thread.source.kind !== "routine" &&
  !thread.createdBy;

/**
 * True while a thread opened from an external signal (an issue, an alert or
 * webhook payload anyone can write) has had no member step in: no member
 * message, no approval a member resolved, no acting user.
 */
export const secretsWithheld = async (
  ctx: QueryCtx,
  thread: Doc<"threads">
): Promise<boolean> => {
  if (!isOutsiderOpened(thread) || thread.actingUserId) {
    return false;
  }
  const messages = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "message")
    )
    .order("desc")
    .take(ACTIVITY_SCAN);
  for (const row of messages) {
    if (row.type === "message" && userIdOfKey(row.authorId) !== null) {
      return false;
    }
  }
  const approvals = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "approval")
    )
    .order("desc")
    .take(ACTIVITY_SCAN);
  for (const row of approvals) {
    if (row.type === "approval" && row.resolvedBy) {
      return false;
    }
  }
  return true;
};
