import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import { subscriptionModelOf } from "./orchestratorModels";
import { requireTeamWriter, teamReader } from "./teamAccess";
import { activeOrchestrators, activeRoles } from "./teamModel";
import type { LimitReport } from "./usageModel";
import {
  dayKey,
  lastDays,
  limitReportValidator,
  limitStatusValidator,
  limitWindowValidator,
  loginLabel,
  summarizeUsage,
  WEEK_DAYS,
} from "./usageModel";

// The usage meter (usageModel.ts): recording a finished orchestrator turn or
// worker run per agent and day, the plan limits a provider reported, the
// overview Settings > Usage and the agent cards read, and switching the
// agents off a login that hit its limit.

/** Agent rows read for one week (agents x 7 days). */
const MAX_WEEK_ROWS = 2000;
/** Logins with a stored report (a handful of providers). */
const MAX_LOGINS = 20;
/** Harness capacity rows per workspace (one per harness). */
const MAX_HARNESSES = 20;

export interface AgentRun {
  agentKey: string;
  cachedInputTokens?: number;
  costUsd?: number;
  inputTokens?: number;
  organizationId: string;
  outputTokens?: number;
}

const count = (value: number | undefined): number =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;

/** Adds one finished turn or run to its agent's row for today. */
export const recordAgentRun = async (
  ctx: MutationCtx,
  run: AgentRun
): Promise<void> => {
  const now = Date.now();
  const day = dayKey(now);
  const existing = await ctx.db
    .query("agentUsageDays")
    .withIndex("by_organizationId_and_agentKey_and_day", (q) =>
      q
        .eq("organizationId", run.organizationId)
        .eq("agentKey", run.agentKey)
        .eq("day", day)
    )
    .unique();
  const delta = {
    inputTokens: count(run.inputTokens),
    outputTokens: count(run.outputTokens),
    cachedInputTokens: count(run.cachedInputTokens),
    costUsd: count(run.costUsd),
  };
  if (existing) {
    await ctx.db.patch("agentUsageDays", existing._id, {
      inputTokens: existing.inputTokens + delta.inputTokens,
      outputTokens: existing.outputTokens + delta.outputTokens,
      cachedInputTokens: existing.cachedInputTokens + delta.cachedInputTokens,
      costUsd: existing.costUsd + delta.costUsd,
      runs: existing.runs + 1,
      updatedAt: now,
    });
    return;
  }
  await ctx.db.insert("agentUsageDays", {
    organizationId: run.organizationId,
    agentKey: run.agentKey,
    day,
    ...delta,
    runs: 1,
    updatedAt: now,
  });
};

/** Stores the latest limit report for a login (replacing the last one). */
export const storeLimitReport = async (
  ctx: MutationCtx,
  input: { login: string; organizationId: string; report: LimitReport }
): Promise<void> => {
  const now = Date.now();
  const existing = await ctx.db
    .query("planLimits")
    .withIndex("by_organizationId_and_login", (q) =>
      q.eq("organizationId", input.organizationId).eq("login", input.login)
    )
    .unique();
  const { report } = input;
  // A limited report without windows (a bare 429) keeps the last numbers.
  const windows =
    report.windows.length > 0 ? report.windows : (existing?.windows ?? []);
  const fields = {
    status: report.status,
    windows,
    resetsAt: report.resetsAt,
    limitedWindow: report.limitedWindow,
    limitedAt: report.status === "limited" ? now : existing?.limitedAt,
    updatedAt: now,
  };
  if (existing) {
    await ctx.db.patch("planLimits", existing._id, fields);
    return;
  }
  await ctx.db.insert("planLimits", {
    organizationId: input.organizationId,
    login: input.login,
    ...fields,
  });
};

/** An orchestrator turn finished (orchestratorAgent.ts). */
export const recordTurn = internalMutation({
  args: {
    organizationId: v.string(),
    agentKey: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    cachedInputTokens: v.number(),
    costUsd: v.number(),
    limits: v.optional(
      v.object({ login: v.string(), report: limitReportValidator })
    ),
  },
  returns: v.null(),
  handler: async (ctx, { limits, ...run }) => {
    await recordAgentRun(ctx, run);
    if (limits) {
      await storeLimitReport(ctx, {
        organizationId: run.organizationId,
        ...limits,
      });
    }
    return null;
  },
});

/** A model call failed with a limit report (no turn to count). */
export const reportLimits = internalMutation({
  args: {
    organizationId: v.string(),
    login: v.string(),
    report: limitReportValidator,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await storeLimitReport(ctx, args);
    return null;
  },
});

const totalsValidator = v.object({
  inputTokens: v.number(),
  outputTokens: v.number(),
  runs: v.number(),
  tokens: v.number(),
});

const agentUsageValidator = v.object({
  agentKey: v.string(),
  kind: v.union(v.literal("orchestrator"), v.literal("role")),
  name: v.string(),
  /** Role slug or orchestrator slug (links). */
  slug: v.optional(v.string()),
  /** The login it runs on: a gateway provider or a worker harness. */
  login: v.optional(v.string()),
  today: totalsValidator,
  week: totalsValidator,
  days: v.array(
    v.object({ day: v.string(), runs: v.number(), tokens: v.number() })
  ),
});

const loginLimitValidator = v.object({
  login: v.string(),
  label: v.string(),
  status: limitStatusValidator,
  windows: v.array(limitWindowValidator),
  resetsAt: v.optional(v.number()),
  limitedWindow: v.optional(v.string()),
  limitedAt: v.optional(v.number()),
  updatedAt: v.number(),
  /** `agents`: a worker harness's own login (its CLI). */
  kind: v.union(v.literal("orchestrator"), v.literal("agents")),
});

const overviewValidator = v.object({
  days: v.array(v.string()),
  agents: v.array(agentUsageValidator),
  logins: v.array(loginLimitValidator),
});

type AgentUsage = typeof agentUsageValidator.type;
type LoginLimit = typeof loginLimitValidator.type;

const describeAgent = (
  agentKey: string,
  orchestrators: Map<string, Doc<"orchestrators">>,
  roles: Map<string, Doc<"agentRoles">>
): Pick<AgentUsage, "kind" | "login" | "name" | "slug"> | null => {
  const at = agentKey.indexOf(":");
  const kind = agentKey.slice(0, at);
  const id = at > 0 ? agentKey.slice(at + 1) : "";
  if (kind === "orchestrator" && id) {
    const doc = orchestrators.get(id);
    return doc
      ? {
          kind,
          name: doc.name,
          slug: doc.slug,
          login: doc.modelId.split("/")[0],
        }
      : null;
  }
  if (kind === "role" && id) {
    const doc = roles.get(id);
    return doc
      ? { kind, name: doc.name, slug: doc.slug, login: doc.harnessId }
      : null;
  }
  return null;
};

const loginLimits = async (
  ctx: QueryCtx,
  organizationId: string
): Promise<LoginLimit[]> => {
  const reported = await ctx.db
    .query("planLimits")
    .withIndex("by_organizationId_and_login", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_LOGINS);
  const logins: LoginLimit[] = reported.map((row) => ({
    login: row.login,
    label: loginLabel(row.login),
    status: row.status,
    windows: row.windows,
    ...(row.resetsAt === undefined ? {} : { resetsAt: row.resetsAt }),
    ...(row.limitedWindow ? { limitedWindow: row.limitedWindow } : {}),
    ...(row.limitedAt === undefined ? {} : { limitedAt: row.limitedAt }),
    updatedAt: row.updatedAt,
    kind: "orchestrator",
  }));
  // Worker harnesses that hit their plan's limit (sessionCapacity.ts): the
  // CLI said when it resets; the client hides it once that passed.
  const capacity = await ctx.db
    .query("harnessCapacity")
    .withIndex("by_organizationId_and_harnessId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_HARNESSES);
  for (const row of capacity) {
    if (row.limitedUntil === undefined) {
      continue;
    }
    logins.push({
      login: row.harnessId,
      label: loginLabel(row.harnessId),
      status: "limited",
      windows: [],
      resetsAt: row.limitedUntil,
      ...(row.limitHitAt === undefined ? {} : { limitedAt: row.limitHitAt }),
      updatedAt: row.limitHitAt ?? row.limitedUntil,
      kind: "agents",
    });
  }
  return logins;
};

/**
 * The workspace's usage for the week ending `today` (the client's UTC day:
 * queries never read the clock): per agent, today and this week, and each
 * login's plan limits as last reported. Null when not signed in.
 */
export const overview = query({
  args: { today: v.string() },
  returns: v.union(overviewValidator, v.null()),
  handler: async (ctx, { today }) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return null;
    }
    const days = lastDays(today, WEEK_DAYS);
    const [first] = days;
    const last = days.at(-1);
    if (!(first && last)) {
      throw new ConvexError({ code: "invalid", message: "Bad day." });
    }
    const rows = await ctx.db
      .query("agentUsageDays")
      .withIndex("by_organizationId_and_day", (q) =>
        q
          .eq("organizationId", actor.organizationId)
          .gte("day", first)
          .lte("day", last)
      )
      .take(MAX_WEEK_ROWS);
    const [orchestratorDocs, roleDocs] = await Promise.all([
      activeOrchestrators(ctx, actor.organizationId),
      activeRoles(ctx, actor.organizationId),
    ]);
    const orchestrators = new Map(orchestratorDocs.map((d) => [d._id, d]));
    const roles = new Map(roleDocs.map((d) => [d._id, d]));
    const agents: AgentUsage[] = [];
    for (const summary of summarizeUsage(rows, today)) {
      const agent = describeAgent(summary.agentKey, orchestrators, roles);
      if (agent) {
        agents.push({ ...summary, ...agent });
      }
    }
    return {
      days,
      agents,
      logins: await loginLimits(ctx, actor.organizationId),
    };
  },
});

/**
 * Moves every orchestrator on login `from` to the first model of login
 * `to` (a limit was hit and another login is connected). Returns how many
 * moved.
 */
export const switchLogin = mutation({
  args: { from: v.string(), to: v.string() },
  returns: v.object({ moved: v.number(), modelId: v.string() }),
  handler: async (ctx, { from, to }) => {
    const actor = await requireTeamWriter(ctx);
    const modelId = subscriptionModelOf(to);
    if (!modelId || from === to) {
      throw new ConvexError({
        code: "invalid",
        message: `Agents can't switch to ${loginLabel(to)}.`,
      });
    }
    const docs = await activeOrchestrators(ctx, actor.organizationId);
    const moving = docs.filter((doc) => doc.modelId.startsWith(`${from}/`));
    await Promise.all(
      moving.map((doc) =>
        ctx.db.patch("orchestrators", doc._id, {
          modelId,
          revision: doc.revision + 1,
        })
      )
    );
    return { moved: moving.length, modelId };
  },
});
