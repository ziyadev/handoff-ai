import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { monthKey } from "./budgetModel";

// Harness usage per run-as identity per month, written where a worker
// turn's cost is recorded (threadOps.afterCost) and keyed by the session's
// `runAsUserId`. Every run now uses the workspace connection, so new usage
// lands on the `workspace` row; older months keep per-member rows. Nothing
// reads it yet (per-member usage was removed from the UI; cost-per-thread
// is separate work). For subscription tokens the cost is the CLI's
// API-equivalent figure, not money charged.

/** A member has at most one row per harness per month. */
const MAX_USER_ROWS = 10;

/**
 * Adds a worker turn's cost to the run-as user's row for this month.
 * `firstCost`: the session's first recorded cost (counts it once in
 * `sessions`; a session that runs into a new month is counted in the month
 * it first cost something).
 */
export const recordMemberSpend = async (
  ctx: MutationCtx,
  session: Pick<
    Doc<"sessions">,
    "harnessId" | "organizationId" | "runAsUserId"
  >,
  deltaUsd: number,
  firstCost: boolean
): Promise<void> => {
  const userId = session.runAsUserId;
  if (!(userId && Number.isFinite(deltaUsd) && deltaUsd > 0)) {
    return;
  }
  const now = Date.now();
  const month = monthKey(now);
  const rows = await ctx.db
    .query("memberSpend")
    .withIndex("by_organizationId_and_month_and_userId", (q) =>
      q
        .eq("organizationId", session.organizationId)
        .eq("month", month)
        .eq("userId", userId)
    )
    .take(MAX_USER_ROWS);
  const row = rows.find((existing) => existing.harnessId === session.harnessId);
  const sessions = firstCost ? 1 : 0;
  if (row) {
    await ctx.db.patch("memberSpend", row._id, {
      costUsd: row.costUsd + deltaUsd,
      sessions: row.sessions + sessions,
      updatedAt: now,
    });
    return;
  }
  await ctx.db.insert("memberSpend", {
    organizationId: session.organizationId,
    userId,
    harnessId: session.harnessId,
    month,
    costUsd: deltaUsd,
    sessions,
    updatedAt: now,
  });
};
