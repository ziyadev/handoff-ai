import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { query } from "./_generated/server";
import { monthKey } from "./budgetModel";
import { harnessIdValidator } from "./harnessProtocol";
import { hasCapability } from "./permissions";
import { threadReader } from "./threadAccess";
import { threadError, WORKSPACE_RUN_AS } from "./threadModel";
import { resolveActive } from "./workspaces";

// Harness usage per member per month (docs/plans/team-launch.md 1.6),
// written where a worker turn's cost is recorded (threadOps.afterCost) and
// keyed by the session's `runAsUserId`, so the workspace key's usage is the
// `workspace` row. For subscription tokens the cost is the CLI's
// API-equivalent figure ("Usage (API-equivalent)"), not money charged.

/** Rows read per workspace month (members x harnesses, with headroom). */
const MAX_MONTH_ROWS = 1000;
/** A member has at most one row per harness per month. */
const MAX_USER_ROWS = 10;
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/u;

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

const spendRowValidator = v.object({
  /** A member's user id, or `workspace` for the workspace key. */
  userId: v.string(),
  isWorkspaceKey: v.boolean(),
  harnessId: harnessIdValidator,
  costUsd: v.number(),
  sessions: v.number(),
});
type SpendRow = typeof spendRowValidator.type;

const requireMonth = (month: string) => {
  if (!MONTH.test(month)) {
    throw threadError("invalid", "month must be YYYY-MM.");
  }
};

const toRow = (row: Doc<"memberSpend">): SpendRow => ({
  userId: row.userId,
  isWorkspaceKey: row.userId === WORKSPACE_RUN_AS,
  harnessId: row.harnessId,
  costUsd: row.costUsd,
  sessions: row.sessions,
});

/**
 * Every member's harness usage in the active workspace for `month`
 * (`YYYY-MM`, UTC; pass the current month from the client): Settings >
 * Members' "This month" column. One row per member and harness, plus the
 * workspace key's (`isWorkspaceKey`). Per-person usage is for members who
 * manage members (`member:manage`); everyone else gets [] (use `mine`).
 */
export const forWorkspace = query({
  args: { month: v.string() },
  returns: v.array(spendRowValidator),
  handler: async (ctx, { month }) => {
    requireMonth(month);
    const current = await resolveActive(ctx);
    if (
      !(current?.access && hasCapability(current.permissions, "member:manage"))
    ) {
      return [];
    }
    const actor = { organizationId: current.access.organization.id };
    const rows = await ctx.db
      .query("memberSpend")
      .withIndex("by_organizationId_and_month_and_userId", (q) =>
        q.eq("organizationId", actor.organizationId).eq("month", month)
      )
      .take(MAX_MONTH_ROWS);
    return rows.map(toRow);
  },
});

/** The viewer's own harness usage for `month` (their Harnesses page). */
export const mine = query({
  args: { month: v.string() },
  returns: v.array(spendRowValidator),
  handler: async (ctx, { month }) => {
    requireMonth(month);
    const actor = await threadReader(ctx);
    if (!actor) {
      return [];
    }
    const rows = await ctx.db
      .query("memberSpend")
      .withIndex("by_organizationId_and_month_and_userId", (q) =>
        q
          .eq("organizationId", actor.organizationId)
          .eq("month", month)
          .eq("userId", actor.userId)
      )
      .take(MAX_USER_ROWS);
    return rows.map(toRow);
  },
});
