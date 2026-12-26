import { v } from "convex/values";
import { harnessIdValidator } from "./harnessProtocol";
import type { Escalation, RecallPolicy, RecallPolicyInput } from "./teamModel";

// Spend and escalation rules shared by the runtime (orchestratorBudget.ts,
// threadOps.ts, sessions.ts, inboxNotify.ts) and the tests. Pure: no ctx.
//
// There are no budgets or spend limits: cost is informational only. Spend is
// kept per orchestrator per UTC calendar month in `orchestratorSpend` (one
// row each): worker session costs count toward the orchestrator that
// delegated the work, model calls toward the orchestrator that made them.

export const orchestratorSpendFields = {
  organizationId: v.string(),
  orchestratorId: v.id("orchestrators"),
  /** UTC calendar month, `YYYY-MM` (monthKey). */
  month: v.string(),
  spentUsd: v.number(),
  /** Deprecated: budget notices are gone. Kept so old rows validate. */
  warnedAt: v.optional(v.number()),
  /** Deprecated: budget notices are gone. Kept so old rows validate. */
  cappedAt: v.optional(v.number()),
  updatedAt: v.number(),
};

/**
 * Harness usage per member per UTC month (docs/plans/team-launch.md 1.6):
 * one row per (organization, run-as user, harness, month), keyed by the
 * session's `runAsUserId` (`workspace` for the workspace key). For
 * subscription tokens `costUsd` is the CLI's API-equivalent cost, not money
 * charged. No caps; shown on Settings > Members and the Harnesses page.
 */
export const memberSpendFields = {
  organizationId: v.string(),
  /** A member's user id, or `workspace` (threadModel.WORKSPACE_RUN_AS). */
  userId: v.string(),
  harnessId: harnessIdValidator,
  /** UTC calendar month, `YYYY-MM` (monthKey). */
  month: v.string(),
  costUsd: v.number(),
  /** Sessions that recorded cost on this row this month. */
  sessions: v.number(),
  updatedAt: v.number(),
};

/** `YYYY-MM` (UTC) of a timestamp. */
export const monthKey = (at: number): string =>
  new Date(at).toISOString().slice(0, 7);

export const usd = (value: number) => `$${value.toFixed(2)}`;

// ---- Escalation rules ----------------------------------------------------------------

/**
 * The built-in escalation conditions the runtime checks itself (teamSeed
 * DEFAULT_ESCALATIONS keys). Every other enabled condition, built-in or
 * custom, is judged by the orchestrator from its system prompt.
 */
export const ESCALATION_KEYS = {
  /** "Repeated failures": two failed sessions in a row reach the on-call. */
  repeatedFailures: "e3",
} as const;

/**
 * Seeded conditions that no longer exist: "Budget warning" (`e2`; budgets
 * are gone). Never judged or shown; migrations.dropOrchestratorBudgets
 * removes them from stored rows.
 */
export const RETIRED_ESCALATION_KEYS: ReadonlySet<string> = new Set(["e2"]);

/** Whether the condition `key` is present and on (deleted = off). */
export const escalationOn = (
  escalations: readonly Escalation[],
  key: string
): boolean => escalations.some((item) => item.key === key && item.enabled);

const MACHINE_KEYS: ReadonlySet<string> = new Set([
  ...Object.values(ESCALATION_KEYS),
  ...RETIRED_ESCALATION_KEYS,
]);

/** How an escalation reaches a person on this thread. */
export interface EscalationRoute {
  /** Never ask mode: approvals are off, so escalating is an FYI. */
  bypass?: boolean;
  /** The person to @mention (the on-call's handle, no `@`), when known. */
  targetHandle?: string;
}

/**
 * The enabled conditions the orchestrator judges (for its system prompt),
 * or undefined when there are none. Outside Never ask mode it asks a
 * person first (request_approval); in Bypass, where request_approval is
 * refused, it @mentions the escalation target in a message and keeps going.
 */
export const escalationPrompt = (
  escalations: readonly Escalation[],
  route: EscalationRoute = {}
): string | undefined => {
  const judged = escalations.filter(
    (item) => item.enabled && !MACHINE_KEYS.has(item.key)
  );
  if (judged.length === 0) {
    return;
  }
  const target = route.targetHandle
    ? `@${route.targetHandle}`
    : "the people on the thread";
  const intro = route.bypass
    ? `Flag it to a person when any of these hold: approvals are off (Never ask mode), so don't call request_approval; @mention ${target} in your message as an FYI and keep working (call request_human only if you can't go on without them):`
    : "Pull in a person (request_approval, before acting; request_human when it isn't a yes/no on an action) when any of these hold:";
  return [
    intro,
    ...judged.map((item) => `- ${item.title}: ${item.description}`),
  ].join("\n");
};

// ---- Recall ----------------------------------------------------------------------------

/** "No report after 30 minutes" (teamSeed recall policy `stalled`). */
export const STALLED_HANDOFF_MS = 30 * 60_000;

/**
 * The lead's recall policy (unset = `manual`: no recall nobody asked for).
 * The deprecated `over-budget` reads as `manual`.
 */
export const recallPolicyOf = (lead: {
  recallPolicy?: RecallPolicy;
}): RecallPolicyInput =>
  lead.recallPolicy === "stalled" ? "stalled" : "manual";

// ---- On call ------------------------------------------------------------------------------

/** Others in the thread hear about a pending approval after this long. */
export const ON_CALL_GRACE_MS = 15 * 60_000;

interface EscalationSettings {
  escalateTo: "lead" | "on-call";
  isLead: boolean;
  onCallUserId?: string;
}

/**
 * Who hears first when `orchestrator` needs a person: its on-call, or for a
 * specialist that escalates to the lead, the lead's on-call (its own on-call
 * is the fallback when the lead has none). Null = nobody on call: the
 * thread's people, as before.
 */
export const onCallFor = (
  orchestrator: EscalationSettings,
  lead: EscalationSettings | null
): string | null => {
  if (!orchestrator.isLead && orchestrator.escalateTo === "lead") {
    return lead?.onCallUserId ?? orchestrator.onCallUserId ?? null;
  }
  return orchestrator.onCallUserId ?? null;
};
