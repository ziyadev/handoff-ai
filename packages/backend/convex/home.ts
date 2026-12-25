import { v } from "convex/values";
import { query } from "./_generated/server";
import type { Pulse } from "./homeModel";
import {
  EMPTY_PULSE,
  PULSE_CAP,
  PULSE_PRS_PER_THREAD,
  pulseValidator,
} from "./homeModel";
import { workspaceMonth } from "./orchestratorBudget";
import { onlyTasks } from "./taskThreads";
import { activeOrchestrators } from "./teamModel";
import { threadReader } from "./threadAccess";

/**
 * The "This week" card. `since` comes from the client (rounded to a day so
 * the subscription stays put); the window runs from it to now.
 *
 * Every thread activity bumps `threads.updatedAt` (insertActivity), so the
 * threads touched since `since` hold every PR card posted or merged in the
 * window. Approximations: a done thread edited later counts by its last
 * update, and spend is the lifetime cost of the threads active this week.
 * `month` (`YYYY-MM`, UTC, from the client) adds the monthly budget meter:
 * month-to-date spend against the sum of the orchestrators' monthly caps.
 */
export const pulse = query({
  args: { since: v.number(), month: v.optional(v.string()) },
  returns: pulseValidator,
  handler: async (ctx, args): Promise<Pulse> => {
    const actor = await threadReader(ctx);
    if (!actor) {
      return EMPTY_PULSE;
    }
    const { organizationId } = actor;
    const [activeRows, doneRows] = await Promise.all([
      ctx.db
        .query("threads")
        .withIndex("by_organizationId_and_updatedAt", (q) =>
          q.eq("organizationId", organizationId).gte("updatedAt", args.since)
        )
        .order("desc")
        .take(PULSE_CAP + 1),
      ctx.db
        .query("threads")
        .withIndex("by_organizationId_and_status_and_updatedAt", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("status", "done")
            .gte("updatedAt", args.since)
        )
        .order("desc")
        .take(PULSE_CAP + 1),
    ]);
    const active = onlyTasks(activeRows).slice(0, PULSE_CAP);
    const done = onlyTasks(doneRows).slice(0, PULSE_CAP);

    const prCards = await Promise.all(
      active.map((thread) =>
        ctx.db
          .query("threadActivities")
          .withIndex("by_threadId_and_type_and_at", (q) =>
            q.eq("threadId", thread._id).eq("type", "pr").gte("at", args.since)
          )
          .take(PULSE_PRS_PER_THREAD + 1)
      )
    );
    let prsOpened = 0;
    let prsMerged = 0;
    for (const cards of prCards) {
      for (const card of cards.slice(0, PULSE_PRS_PER_THREAD)) {
        if (card.type !== "pr") {
          continue;
        }
        prsOpened += 1;
        if (card.state === "merged") {
          prsMerged += 1;
        }
      }
    }

    let fixTotal = 0;
    for (const thread of done) {
      fixTotal += Math.max(0, thread.updatedAt - thread.createdAt);
    }
    let spendUsd = 0;
    for (const thread of active) {
      spendUsd += thread.costUsd;
    }
    const month = args.month
      ? await workspaceMonth(
          ctx,
          organizationId,
          await activeOrchestrators(ctx, organizationId),
          args.month
        )
      : null;

    return {
      resolved: done.length,
      active: active.length,
      prsOpened,
      prsMerged,
      avgTimeToFixMs: done.length > 0 ? fixTotal / done.length : null,
      spendUsd,
      budgetUsd: month?.capUsd ?? null,
      monthSpendUsd: month?.spentUsd ?? null,
      capped:
        activeRows.length > PULSE_CAP ||
        doneRows.length > PULSE_CAP ||
        prCards.some((cards) => cards.length > PULSE_PRS_PER_THREAD),
    };
  },
});
