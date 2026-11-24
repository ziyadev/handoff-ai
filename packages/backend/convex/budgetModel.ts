import { v } from "convex/values";
import { harnessIdValidator } from "./harnessProtocol";
import type { Escalation, RecallPolicy } from "./teamModel";

// Budget and escalation rules shared by the runtime (orchestratorBudget.ts,
// threadOps.ts, sessions.ts, inboxNotify.ts) and the tests. Pure: no ctx.
//
// Spend is kept per orchestrator per UTC calendar month in
// `orchestratorSpend` (one row each): worker session costs count toward the
// orchestrator that delegated the work, model calls toward the orchestrator
// that made them. At the monthly cap new delegations and worker turns for
// that orchestrator are refused until the next month or a higher cap.

export const orchestratorSpendFields = {
  organizationId: v.string(),
  orchestratorId: v.id("orchestrators"),
  /** UTC calendar month, `YYYY-MM` (monthKey). */
  month: v.string(),
  spentUsd: v.number(),
  /** The warn-at notice went out this month. */
  warnedAt: v.optional(v.number()),
  /** The cap notice went out this month. */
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

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** "December 1" (UTC): when a capped month ends. */
export const nextMonthLabel = (at: number): string => {
  const date = new Date(at);
  const next = (date.getUTCMonth() + 1) % MONTH_NAMES.length;
  return `${MONTH_NAMES[next]} 1`;
};

/** Spend at which the warn-at notice goes out. */
export const warnLimitUsd = (capUsd: number, warnAtPercent: number) =>
  (capUsd * warnAtPercent) / 100;

/** `before -> after` reached `limit` with this cost. */
export const crossed = (before: number, after: number, limit: number) =>
  before < limit && after >= limit;

/**
 * $0 = no cap: the seeds and defaults (teamSeed.ts), so only a cap a person
 * set is ever enforced. The lead's per-thread cap (the thread budget) is the
 * exception: it was enforced before and keeps its seeded value.
 */
export const NO_CAP_USD = 0;

export const hasCap = (capUsd: number) => capUsd > NO_CAP_USD;

/** At or over a cap that is set. */
export const isOverCap = (spentUsd: number, capUsd: number) =>
  hasCap(capUsd) && spentUsd >= capUsd;

/** A set cap reached by this cost. */
export const crossedCap = (before: number, after: number, capUsd: number) =>
  hasCap(capUsd) && crossed(before, after, capUsd);

export const usd = (value: number) => `$${value.toFixed(2)}`;

// ---- Escalation rules ----------------------------------------------------------------

/**
 * The built-in escalation conditions the runtime checks itself (teamSeed
 * DEFAULT_ESCALATIONS keys). Every other enabled condition, built-in or
 * custom, is judged by the orchestrator from its system prompt.
 */
export const ESCALATION_KEYS = {
  /** "Budget warning": warn-at notices (thread, hand-off and monthly caps). */
  budgetWarning: "e2",
  /** "Repeated failures": two failed sessions in a row reach the on-call. */
  repeatedFailures: "e3",
} as const;

/** Whether the condition `key` is present and on (deleted = off). */
export const escalationOn = (
  escalations: readonly Escalation[],
  key: string
): boolean => escalations.some((item) => item.key === key && item.enabled);

const MACHINE_KEYS: ReadonlySet<string> = new Set(
  Object.values(ESCALATION_KEYS)
);

/** How an escalation reaches a person on this thread. */
export interface EscalationRoute {
  /** Bypass permissions: approvals are off, so escalating is an FYI. */
  bypass?: boolean;
  /** The person to @mention (the on-call's handle, no `@`), when known. */
  targetHandle?: string;
}

/**
 * The enabled conditions the orchestrator judges (for its system prompt),
 * or undefined when there are none. Outside Bypass permissions it asks a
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
    ? `Flag it to a person when any of these hold: approvals are off (Bypass permissions), so don't call request_approval; @mention ${target} in your message as an FYI and keep working within the budget caps (call request_human only if you can't go on without them):`
    : "Pull in a person (request_approval, before acting; request_human when it isn't a yes/no on an action) when any of these hold:";
  return [
    intro,
    ...judged.map((item) => `- ${item.title}: ${item.description}`),
  ].join("\n");
};

// ---- Recall ----------------------------------------------------------------------------

/** "No report after 30 minutes" (teamSeed recall policy `stalled`). */
export const STALLED_HANDOFF_MS = 30 * 60_000;

/** The lead's recall policy (unset = `manual`: no recall nobody asked for). */
export const recallPolicyOf = (lead: {
  recallPolicy?: RecallPolicy;
}): RecallPolicy => lead.recallPolicy ?? "manual";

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

// ---- Seeded caps (migrations.clearSeededBudgets) ---------------------------------------
//
// Caps were display-only until budgets were enforced, and the seed filled
// them in. These are the values the seed and the UI defaults used to write;
// rows still holding them exactly are cleared to NO_CAP_USD so only caps a
// person set are enforced. No edit marker survives on seeded rows
// (migrations bump `revision` too, and `updatedBy` is the workspace creator),
// so this is exact-value matching: someone who set the very same value has
// to set it again.

/** Old seeded `budgetPerSessionUsd` by role slug. */
export const OLD_SEEDED_ROLE_BUDGETS: Readonly<Record<string, number>> = {
  investigator: 3,
  fixer: 6,
  reviewer: 2,
  analyst: 4,
  "test-writer": 1.5,
  "vuln-scanner": 2,
  "secret-scanner": 1,
  "release-captain": 3,
  "smoke-tester": 2,
};

interface OldCaps {
  monthly: number;
  /** Specialists only (the lead's per-thread cap stays: it was enforced). */
  perThread?: number;
}

const OLD_LEAD_CAPS: OldCaps = { monthly: 2000 };
/** Old seeded specialist caps by slug; other specialists had the UI default. */
const OLD_SPECIALIST_CAPS: Readonly<Record<string, OldCaps>> = {
  security: { perThread: 3, monthly: 400 },
  release: { perThread: 4, monthly: 250 },
  qa: { perThread: 2, monthly: 150 },
};
const OLD_SPECIALIST_DEFAULT_CAPS: OldCaps = { perThread: 3, monthly: 200 };

/** The role fields that clear its seeded budget, or undefined. */
export const seededRoleBudgetPatch = (role: {
  budgetPerSessionUsd: number;
  slug: string;
}): { budgetPerSessionUsd: number } | undefined =>
  OLD_SEEDED_ROLE_BUDGETS[role.slug] === role.budgetPerSessionUsd
    ? { budgetPerSessionUsd: NO_CAP_USD }
    : undefined;

/**
 * The orchestrator fields that clear its seeded caps (and the lead's seeded
 * `over-budget` recall policy), or undefined when nothing still matches.
 */
export const seededOrchestratorCapsPatch = (doc: {
  isLead: boolean;
  monthlyCapUsd: number;
  perThreadCapUsd: number;
  recallPolicy?: RecallPolicy;
  slug: string;
}):
  | {
      monthlyCapUsd?: number;
      perThreadCapUsd?: number;
      recallPolicy?: RecallPolicy;
    }
  | undefined => {
  const old = doc.isLead
    ? OLD_LEAD_CAPS
    : (OLD_SPECIALIST_CAPS[doc.slug] ?? OLD_SPECIALIST_DEFAULT_CAPS);
  const patch: {
    monthlyCapUsd?: number;
    perThreadCapUsd?: number;
    recallPolicy?: RecallPolicy;
  } = {};
  if (old.monthly === doc.monthlyCapUsd) {
    patch.monthlyCapUsd = NO_CAP_USD;
  }
  if (!doc.isLead && old.perThread === doc.perThreadCapUsd) {
    patch.perThreadCapUsd = NO_CAP_USD;
  }
  if (doc.isLead && doc.recallPolicy === "over-budget") {
    patch.recallPolicy = "manual";
  }
  return Object.keys(patch).length > 0 ? patch : undefined;
};
