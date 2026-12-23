import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./_generated/server";
import {
  crossed,
  crossedCap,
  ESCALATION_KEYS,
  escalationOn,
  hasCap,
  isOverCap,
  monthKey,
  nextMonthLabel,
  usd,
  warnLimitUsd,
} from "./budgetModel";
import { notifyEscalation } from "./inboxNotify";
import { teamReader } from "./teamAccess";
import { findAgent, leadKey, postEvent, threadAgents } from "./threadCore";
import type { EventKind } from "./threadModel";

// Orchestrator budgets at runtime (rules in budgetModel.ts):
//   - month-to-date spend per orchestrator (`orchestratorSpend`), fed by
//     threadOps.afterCost after every addCost: orchestrator turns
//     (threadOps.recordCost), worker turns (sessions.finishTurn) and worker
//     update summaries (threadSummaries.postUpdate);
//   - the warn-at notice (once a month, "Budget warning" on) and the cap
//     notice (once a month) as a thread event plus an inbox row for the
//     escalation target (inboxNotify.notifyEscalation);
//   - `monthlyCapRefusal`, checked before delegations and worker messages;
//   - the thread cap's warn-at and over-budget notices;
//   - `monthSpend`, the settings page's "$X of $Y this month".

const MONTH = /^\d{4}-\d{2}$/u;

/**
 * The orchestrator a cost counts toward: an orchestrator agent's own, a
 * worker's delegating orchestrator, else the thread's lead.
 */
export const spendOwnerOf = async (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">,
  agent: Doc<"threadAgents"> | null
): Promise<Id<"orchestrators">> => {
  if (agent?.kind === "orchestrator") {
    return agent.orchestratorId;
  }
  if (agent?.kind === "worker" && agent.delegatedByKey) {
    const by = await findAgent(ctx, thread._id, agent.delegatedByKey);
    if (by?.kind === "orchestrator") {
      return by.orchestratorId;
    }
  }
  return thread.leadOrchestratorId;
};

const spendRow = async (
  ctx: QueryCtx | MutationCtx,
  orchestratorId: Id<"orchestrators">,
  month: string
) =>
  await ctx.db
    .query("orchestratorSpend")
    .withIndex("by_orchestratorId_and_month", (q) =>
      q.eq("orchestratorId", orchestratorId).eq("month", month)
    )
    .unique();

export const monthSpendUsd = async (
  ctx: QueryCtx | MutationCtx,
  orchestratorId: Id<"orchestrators">,
  month: string
): Promise<number> =>
  (await spendRow(ctx, orchestratorId, month))?.spentUsd ?? 0;

/**
 * Adds a cost that belongs to no thread (a generated avatar) to an
 * orchestrator's month. The next thread cost sends any cap notice.
 */
export const addMonthSpend = async (
  ctx: MutationCtx,
  orchestratorId: Id<"orchestrators">,
  deltaUsd: number
): Promise<void> => {
  const orchestrator = await ctx.db.get("orchestrators", orchestratorId);
  if (!(orchestrator && Number.isFinite(deltaUsd) && deltaUsd > 0)) {
    return;
  }
  const updatedAt = Date.now();
  const month = monthKey(updatedAt);
  const row = await spendRow(ctx, orchestratorId, month);
  if (row) {
    await ctx.db.patch("orchestratorSpend", row._id, {
      spentUsd: row.spentUsd + deltaUsd,
      updatedAt,
    });
    return;
  }
  await ctx.db.insert("orchestratorSpend", {
    organizationId: orchestrator.organizationId,
    orchestratorId,
    month,
    spentUsd: deltaUsd,
    updatedAt,
  });
};

/**
 * Why `orchestratorId` may not start worker turns (at or over its monthly
 * cap), or null. Lifted by the next month or a higher cap.
 */
export const monthlyCapRefusal = async (
  ctx: MutationCtx,
  orchestratorId: Id<"orchestrators">
): Promise<string | null> => {
  const orchestrator = await ctx.db.get("orchestrators", orchestratorId);
  if (!orchestrator) {
    return null;
  }
  const now = Date.now();
  const spent = await monthSpendUsd(ctx, orchestratorId, monthKey(now));
  if (!isOverCap(spent, orchestrator.monthlyCapUsd)) {
    return null;
  }
  return `refused, nothing was started: ${orchestrator.name} reached its ${usd(orchestrator.monthlyCapUsd)} monthly cap (${usd(spent)} spent this month). No new delegations or worker turns until ${nextMonthLabel(now)} (UTC) or until someone raises the cap. Tell the people in the thread and wait.`;
};

/** The thread agent key an orchestrator speaks as (its agent, else the lead). */
export const orchestratorKeyIn = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  orchestratorId: Id<"orchestrators">
): Promise<string> => {
  if (orchestratorId !== thread.leadOrchestratorId) {
    const agent = (await threadAgents(ctx, thread._id)).find(
      (row) =>
        row.kind === "orchestrator" && row.orchestratorId === orchestratorId
    );
    if (agent) {
      return agent.key;
    }
  }
  return await leadKey(ctx, thread);
};

export interface BudgetNotice {
  actorKey?: string;
  /** `escalated` for a cap that stops work, `status` for a warning. */
  kind: EventKind;
  preview: string;
  sessionId?: Id<"sessions">;
  /** Thread event text (after the actor). */
  text: string;
  /** Inbox headline. */
  title: string;
}

/** A thread event plus an inbox row for the orchestrator's escalation target. */
export const budgetNotice = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  orchestrator: Doc<"orchestrators"> | null,
  notice: BudgetNotice
): Promise<void> => {
  const thread = await ctx.db.get("threads", threadId);
  if (!thread) {
    return;
  }
  const activityId = await postEvent(ctx, thread, {
    actorId: notice.actorKey,
    kind: notice.kind,
    text: notice.text,
  });
  await notifyEscalation(ctx, thread, orchestrator, {
    activityId,
    actorKey: notice.actorKey,
    title: notice.title,
    preview: notice.preview,
    sessionId: notice.sessionId,
  });
};

/**
 * Adds a cost to its orchestrator's month and sends the warn-at / cap
 * notices the first time the month crosses them.
 */
export const recordSpend = async (
  ctx: MutationCtx,
  input: {
    agent: Doc<"threadAgents"> | null;
    deltaUsd: number;
    thread: Doc<"threads">;
  }
): Promise<void> => {
  const { thread, agent, deltaUsd } = input;
  if (!(Number.isFinite(deltaUsd) && deltaUsd > 0)) {
    return;
  }
  const now = Date.now();
  const month = monthKey(now);
  const orchestratorId = await spendOwnerOf(ctx, thread, agent);
  const orchestrator = await ctx.db.get("orchestrators", orchestratorId);
  if (!orchestrator) {
    return;
  }
  const row = await spendRow(ctx, orchestratorId, month);
  const spentUsd = (row?.spentUsd ?? 0) + deltaUsd;
  const capUsd = orchestrator.monthlyCapUsd;
  const hitCap = row?.cappedAt === undefined && isOverCap(spentUsd, capUsd);
  const warn =
    !hitCap &&
    row?.warnedAt === undefined &&
    hasCap(capUsd) &&
    spentUsd >= warnLimitUsd(capUsd, orchestrator.warnAtPercent) &&
    escalationOn(orchestrator.escalations, ESCALATION_KEYS.budgetWarning);
  const fields = {
    spentUsd,
    updatedAt: now,
    ...(hitCap ? { cappedAt: now, warnedAt: row?.warnedAt ?? now } : {}),
    ...(warn ? { warnedAt: now } : {}),
  };
  if (row) {
    await ctx.db.patch("orchestratorSpend", row._id, fields);
  } else {
    await ctx.db.insert("orchestratorSpend", {
      organizationId: thread.organizationId,
      orchestratorId,
      month,
      ...fields,
    });
  }
  if (!(hitCap || warn)) {
    return;
  }
  const actorKey = await orchestratorKeyIn(ctx, thread, orchestratorId);
  const spent = `${usd(spentUsd)} of ${usd(capUsd)} spent this month`;
  await budgetNotice(
    ctx,
    thread._id,
    orchestrator,
    hitCap
      ? {
          actorKey,
          kind: "escalated",
          text: `reached its ${usd(capUsd)} monthly cap: no new delegations or worker turns until ${nextMonthLabel(now)} or until the cap is raised`,
          title: `${orchestrator.name} reached its ${usd(capUsd)} monthly cap`,
          preview: `${spent}. New delegations and worker turns are paused until ${nextMonthLabel(now)} or until someone raises the cap.`,
        }
      : {
          actorKey,
          kind: "status",
          text: `has spent ${orchestrator.warnAtPercent}% of its ${usd(capUsd)} monthly cap`,
          title: `${orchestrator.name} is at ${orchestrator.warnAtPercent}% of its monthly cap`,
          preview: `${spent}. Work pauses at the cap.`,
        }
  );
};

/** The newest `event` entry of a thread (the one addCost just posted). */
const latestEventId = async (ctx: MutationCtx, threadId: Id<"threads">) =>
  (
    await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", threadId).eq("type", "event")
      )
      .order("desc")
      .first()
  )?._id;

/**
 * The thread cap (`budgetLimitUsd`, the lead's per-thread cap): the warn-at
 * notice ("Budget warning" on) and, past the cap (addCost already posted the
 * `escalated` event), an inbox row for the escalation target. `before` is
 * the thread's cost before this one.
 */
export const threadBudgetNotices = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  before: number,
  deltaUsd: number
): Promise<void> => {
  const after = before + deltaUsd;
  const limit = thread.budgetLimitUsd;
  const lead = await ctx.db.get("orchestrators", thread.leadOrchestratorId);
  if (!lead) {
    return;
  }
  const actorKey = await leadKey(ctx, thread);
  if (crossedCap(before, after, limit)) {
    await notifyEscalation(ctx, thread, lead, {
      activityId: await latestEventId(ctx, thread._id),
      actorKey,
      title: `This thread went over its ${usd(limit)} budget`,
      preview: `${usd(after)} spent. The orchestrator stops until someone raises the budget or takes over.`,
    });
    return;
  }
  const warnAt = warnLimitUsd(limit, lead.warnAtPercent);
  if (
    hasCap(limit) &&
    crossed(before, after, warnAt) &&
    escalationOn(lead.escalations, ESCALATION_KEYS.budgetWarning)
  ) {
    await budgetNotice(ctx, thread._id, lead, {
      actorKey,
      kind: "status",
      text: `has spent ${lead.warnAtPercent}% of this thread's ${usd(limit)} budget`,
      title: `${lead.warnAtPercent}% of this thread's budget is spent`,
      preview: `${usd(after)} of ${usd(limit)} spent.`,
    });
  }
};

// ---- Settings page --------------------------------------------------------------------

const monthSpendValidator = v.object({
  month: v.string(),
  spentUsd: v.number(),
  capUsd: v.number(),
  warnAtPercent: v.number(),
  overCap: v.boolean(),
});

/**
 * "$X of $Y this month" for one orchestrator, by its URL slug (the settings
 * page). `month` (`YYYY-MM`, UTC) comes from the client so the subscription
 * stays put.
 */
export const monthSpend = query({
  args: { slug: v.string(), month: v.string() },
  returns: v.union(monthSpendValidator, v.null()),
  handler: async (ctx, { slug, month }) => {
    const actor = await teamReader(ctx);
    if (!(actor && MONTH.test(month))) {
      return null;
    }
    const orchestrator = await ctx.db
      .query("orchestrators")
      .withIndex("by_organizationId_and_slug", (q) =>
        q.eq("organizationId", actor.organizationId).eq("slug", slug)
      )
      .first();
    if (!orchestrator) {
      return null;
    }
    const spentUsd = await monthSpendUsd(ctx, orchestrator._id, month);
    return {
      month,
      spentUsd,
      capUsd: orchestrator.monthlyCapUsd,
      warnAtPercent: orchestrator.warnAtPercent,
      overCap: isOverCap(spentUsd, orchestrator.monthlyCapUsd),
    };
  },
});

/** Sum of the workspace's active orchestrators' month spend and caps. */
export const workspaceMonth = async (
  ctx: QueryCtx,
  organizationId: string,
  orchestrators: readonly Doc<"orchestrators">[],
  month: string
): Promise<{ capUsd: number; spentUsd: number } | null> => {
  if (!MONTH.test(month) || orchestrators.length === 0) {
    return null;
  }
  const rows = await ctx.db
    .query("orchestratorSpend")
    .withIndex("by_organizationId_and_month", (q) =>
      q.eq("organizationId", organizationId).eq("month", month)
    )
    .take(orchestrators.length * 2 + 10);
  return {
    capUsd: orchestrators.reduce((total, row) => total + row.monthlyCapUsd, 0),
    // Archived orchestrators' spend still counts: the money was spent.
    spentUsd: rows.reduce((total, row) => total + row.spentUsd, 0),
  };
};
