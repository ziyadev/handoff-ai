// MOCK: configuration for the orchestrator, the server-side manager agent
// that triages incoming signals, opens threads, plans and delegates to worker
// roles. Nothing here talks to Convex; the page keeps edits in local state.

import type { EntityColor } from "#/lib/mock-data.ts";
import { YOU_ID } from "#/lib/thread-types.ts";

export type Autonomy = "suggest" | "ask" | "autonomous";
export type SignalSource = "sentry" | "posthog" | "github" | "any";
export type TriageAction = "open-thread" | "ignore" | "notify" | "hand-off";

export interface TriageRule {
  action: TriageAction;
  /** Role the orchestrator starts with, when the action opens a thread. */
  assignRole?: string;
  condition: string;
  enabled: boolean;
  id: string;
  /** How many signals matched in the last 7 days. */
  matches: number;
  /** Orchestrator id the work is handed to, when the action is "hand-off". */
  routeTo?: string;
  source: SignalSource;
}

export interface Teammate {
  color: EntityColor;
  id: string;
  name: string;
}

export interface EscalationTrigger {
  /** What the orchestrator watches for, in plain words. */
  description: string;
  enabled: boolean;
  id: string;
  /** Short name shown in bold, e.g. "Risky change". */
  title: string;
}

export interface OrchestratorConfig {
  autonomy: Autonomy;
  escalations: EscalationTrigger[];
  modelId: string;
  monthlyCap: number;
  onCallId: string;
  perThreadCap: number;
  rules: TriageRule[];
  /** Stop and ask a human once a thread spends this share of its cap. */
  warnAtPercent: number;
}

export type DecisionKind =
  | "opened"
  | "delegated"
  | "ignored"
  | "escalated"
  | "handed-off"
  | "reported";

export interface Decision {
  detail: string;
  id: string;
  kind: DecisionKind;
  /** The orchestrator that made the decision. */
  orchestratorId: string;
  summary: string;
  thread?: { id: string; key: string };
  when: string;
}

export const autonomyInfo: Record<
  Autonomy,
  { description: string; example: string; label: string }
> = {
  suggest: {
    label: "Suggest only",
    description: "Triages signals and drafts a plan. People start every run.",
    example: "Posts “I'd open a thread and send Investigator” and waits.",
  },
  ask: {
    label: "Ask before acting",
    description:
      "Opens threads on its own, but asks before starting worker sessions.",
    example: "Opens HND-91 and asks the on-call to approve the plan.",
  },
  autonomous: {
    label: "Fully autonomous",
    description:
      "Opens threads and delegates within budget. Approval gates still apply.",
    example: "Opens HND-91, starts Investigator, then Fixer once it reports.",
  },
};

export const autonomyLevels = Object.keys(autonomyInfo) as Autonomy[];

export const sourceLabel: Record<SignalSource, string> = {
  sentry: "Sentry",
  posthog: "PostHog",
  github: "GitHub",
  any: "Any source",
};

export const actionLabel: Record<TriageAction, string> = {
  "open-thread": "Open thread",
  ignore: "Ignore",
  notify: "Notify on-call",
  "hand-off": "Hand off",
};

export const teammates: Teammate[] = [
  { id: YOU_ID, name: "", color: "indigo" },
  { id: "maya", name: "Maya Chen", color: "teal" },
  { id: "omar", name: "Omar Haddad", color: "amber" },
];

/** Models the orchestrator can run on (via API, inside Handoff). */
export const orchestratorModels = [
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", provider: "anthropic" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", provider: "anthropic" },
  { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", provider: "openai" },
  { id: "gemini-4-neon", name: "Gemini 4 Neon", provider: "google" },
] as const;

export const monthlySpend = 1284.6;

export const initialOrchestratorConfig: OrchestratorConfig = {
  autonomy: "ask",
  modelId: "claude-opus-5-5",
  perThreadCap: 10,
  monthlyCap: 2000,
  warnAtPercent: 80,
  onCallId: "maya",
  rules: [
    {
      id: "r1",
      source: "sentry",
      condition: "New issue with more than 100 events in production",
      action: "open-thread",
      assignRole: "investigator",
      enabled: true,
      matches: 7,
    },
    {
      id: "r2",
      source: "posthog",
      condition: "Funnel conversion drops more than 20% day over day",
      action: "open-thread",
      assignRole: "analyst",
      enabled: true,
      matches: 2,
    },
    {
      id: "r3",
      source: "github",
      condition: "CI fails on main twice in a row",
      action: "open-thread",
      assignRole: "fixer",
      enabled: true,
      matches: 3,
    },
    {
      id: "r7",
      source: "github",
      condition: "Dependabot or CodeQL alert, severity high or above",
      action: "hand-off",
      routeTo: "security",
      enabled: true,
      matches: 4,
    },
    {
      id: "r4",
      source: "sentry",
      condition: "Regression of an issue resolved in the last 14 days",
      action: "notify",
      enabled: true,
      matches: 1,
    },
    {
      id: "r5",
      source: "any",
      condition: "Environment is staging or preview",
      action: "ignore",
      enabled: true,
      matches: 58,
    },
    {
      id: "r6",
      source: "sentry",
      condition: "Issue tagged flaky or third-party",
      action: "ignore",
      enabled: false,
      matches: 0,
    },
  ],
  escalations: [
    {
      id: "e1",
      title: "Stuck on a question",
      description:
        "A worker asks something it can't answer from the repo, logs or docs.",
      enabled: true,
    },
    {
      id: "e2",
      title: "Budget warning",
      description: "A thread has spent 80% of its budget and isn't resolved.",
      enabled: true,
    },
    {
      id: "e3",
      title: "Repeated failures",
      description: "Two worker sessions in the same thread fail in a row.",
      enabled: true,
    },
    {
      id: "e4",
      title: "Risky change",
      description:
        "A fix touches auth, billing, payments or a database migration.",
      enabled: true,
    },
    {
      id: "e5",
      title: "Production data",
      description:
        "A worker wants to write to production or run a query over 1M rows.",
      enabled: true,
    },
    {
      id: "e6",
      title: "No progress",
      description: "Nothing new in the thread for 30 minutes while it's open.",
      enabled: false,
    },
  ],
};

/** Latest decisions, newest first; threads match lib/mock-thread-details/. */
export const recentDecisions: Decision[] = [
  {
    id: "d0",
    orchestratorId: "orchestrator",
    kind: "handed-off",
    summary: "Handed the PR #482 audit to Security",
    detail:
      "PR #482 touches payments and a migration. Matched “Risky change”, capped at $3.00.",
    thread: { id: "hnd-88", key: "HND-88" },
    when: "8m ago",
  },
  {
    id: "d1",
    orchestratorId: "orchestrator",
    kind: "delegated",
    summary: "Sent Fixer to default the null currency",
    detail:
      "Investigator traced the 500s to a91c2e7: Paystream returns no currency for saved cards.",
    thread: { id: "hnd-88", key: "HND-88" },
    when: "26m ago",
  },
  {
    id: "d2",
    orchestratorId: "orchestrator",
    kind: "opened",
    summary: "Opened a thread for checkout 500s",
    detail: "Sentry STOREFRONT-4F2 hit 1,284 events in production in 20 min.",
    thread: { id: "hnd-88", key: "HND-88" },
    when: "37m ago",
  },
  {
    id: "d3",
    orchestratorId: "orchestrator",
    kind: "escalated",
    summary: "Asked you to choose how split orders get receipts",
    detail:
      "Two valid fixes change what customers receive, so it's a product call.",
    thread: { id: "hnd-86", key: "HND-86" },
    when: "44m ago",
  },
  {
    id: "d4",
    orchestratorId: "orchestrator",
    kind: "delegated",
    summary: "Sent Reviewer to PR #317 without a Security hand-off",
    detail:
      "The diff only adds rate-limit middleware: no auth, payments, secrets or new dependencies.",
    thread: { id: "hnd-87", key: "HND-87" },
    when: "54m ago",
  },
  {
    id: "d5",
    orchestratorId: "orchestrator",
    kind: "escalated",
    summary: "Stopped the backfill after two failed attempts",
    detail:
      "Analyst ran out of memory twice on 2026-10. Matched “Repeated failures”; posted a plan for Omar.",
    thread: { id: "hnd-85", key: "HND-85" },
    when: "1h ago",
  },
  {
    id: "d6",
    orchestratorId: "orchestrator",
    kind: "handed-off",
    summary: "Handed the jsonwebtoken patch release to Release",
    detail:
      "Security cleared the patch. It changes auth on every request, so it ships as a canary.",
    thread: { id: "hnd-92", key: "HND-92" },
    when: "1h ago",
  },
  {
    id: "d7",
    orchestratorId: "orchestrator",
    kind: "opened",
    summary: "Opened a thread for a signup funnel drop",
    detail:
      "PostHog: step 2 on Mobile Safari fell from 61% to 43% after storefront@2026.11.19-2.",
    thread: { id: "hnd-91", key: "HND-91" },
    when: "2h ago",
  },
  {
    id: "d8",
    orchestratorId: "orchestrator",
    kind: "delegated",
    summary: "Sent Analyst to segment the funnel drop",
    detail: "Chose Analyst over Investigator: no matching errors in Sentry.",
    thread: { id: "hnd-91", key: "HND-91" },
    when: "2h ago",
  },
  {
    id: "d9",
    orchestratorId: "orchestrator",
    kind: "handed-off",
    summary: "Handed a critical jsonwebtoken advisory to Security",
    detail:
      "Matched rule r7: Dependabot alert, severity critical. Capped at $3.00.",
    thread: { id: "hnd-92", key: "HND-92" },
    when: "2h ago",
  },
  {
    id: "d10",
    orchestratorId: "orchestrator",
    kind: "handed-off",
    summary: "Handed a flaky e2e test to QA",
    detail:
      "cart.spec.ts › badge count failed 9 times on main and passed on every retry.",
    thread: { id: "hnd-83", key: "HND-83" },
    when: "3h ago",
  },
  {
    id: "d11",
    orchestratorId: "orchestrator",
    kind: "ignored",
    summary: "Ignored 12 staging errors",
    detail: "Matched “Environment is staging or preview”.",
    when: "3h ago",
  },
  {
    id: "d12",
    orchestratorId: "orchestrator",
    kind: "handed-off",
    summary: "Handed the /v2/search spike to Release",
    detail:
      "p95 jumped 6 minutes after api@2026.11.19-3. Release decided on a rollback before any fix.",
    thread: { id: "hnd-84", key: "HND-84" },
    when: "7h ago",
  },
  {
    id: "d13",
    orchestratorId: "orchestrator",
    kind: "delegated",
    summary: "Sent Fixer to unblock CI on Renovate #470",
    detail:
      "Dev dependencies only, so no runtime surface and no Security hand-off.",
    thread: { id: "hnd-80", key: "HND-80" },
    when: "Yesterday",
  },
  {
    id: "s-d1",
    orchestratorId: "security",
    kind: "reported",
    summary: "Reported 2 findings on PR #482 to Handoff",
    detail:
      "Medium: a Paystream token is logged at debug level. Low: pg is pinned to a version with a known CVE.",
    thread: { id: "hnd-88", key: "HND-88" },
    when: "4m ago",
  },
  {
    id: "s-d2",
    orchestratorId: "security",
    kind: "delegated",
    summary: "Sent Vuln scanner and Secret scanner to audit PR #482",
    detail: "Split the audit: dependency CVEs and SQL injection, then secrets.",
    thread: { id: "hnd-88", key: "HND-88" },
    when: "8m ago",
  },
  {
    id: "s-d3",
    orchestratorId: "security",
    kind: "reported",
    summary: "Reported the jsonwebtoken patch as clear",
    detail:
      "We were exposed on 9.0.2; 9.0.3 with pinned RS256 rejects forged tokens. No sign of exploitation.",
    thread: { id: "hnd-92", key: "HND-92" },
    when: "2h ago",
  },
  {
    id: "s-d4",
    orchestratorId: "security",
    kind: "delegated",
    summary: "Sent Vuln scanner to check the jsonwebtoken exposure",
    detail:
      "Exposure check, a forged-token test and the auth suite, capped at $2.",
    thread: { id: "hnd-92", key: "HND-92" },
    when: "2h ago",
  },
  {
    id: "rl-d1",
    orchestratorId: "release",
    kind: "escalated",
    summary: "Asked Omar to promote api@2026.11.20-2 to 100%",
    detail:
      "Canary at 10% for 30 minutes with errors and 401s at baseline. Promotion needs a human.",
    thread: { id: "hnd-92", key: "HND-92" },
    when: "6m ago",
  },
  {
    id: "rl-d2",
    orchestratorId: "release",
    kind: "delegated",
    summary: "Sent Release captain to cut and canary api@2026.11.20-2",
    detail: "Patch release with #322 only, 10% canary for 30 minutes.",
    thread: { id: "hnd-92", key: "HND-92" },
    when: "1h ago",
  },
  {
    id: "rl-d3",
    orchestratorId: "release",
    kind: "reported",
    summary: "Reported the api rollback as clear to Handoff",
    detail:
      "Back on api@2026.11.19-2; p95 182ms and 5xx at baseline. #305 stays out until fixed.",
    thread: { id: "hnd-84", key: "HND-84" },
    when: "6h ago",
  },
  {
    id: "rl-d4",
    orchestratorId: "release",
    kind: "escalated",
    summary: "Asked Omar to approve rolling back api@2026.11.19-3",
    detail: "Only #305 touched search; no migrations to undo.",
    thread: { id: "hnd-84", key: "HND-84" },
    when: "7h ago",
  },
  {
    id: "q-d1",
    orchestratorId: "qa",
    kind: "delegated",
    summary: "Sent Test writer to replace fixed waits with expect.poll",
    detail:
      "Smoke tester found a 250ms wait racing a 300ms badge animation (3 of 50 runs).",
    thread: { id: "hnd-83", key: "HND-83" },
    when: "2h ago",
  },
  {
    id: "q-d2",
    orchestratorId: "qa",
    kind: "delegated",
    summary: "Sent Smoke tester to rerun cart.spec.ts 50 times",
    detail: "Tracing on, to find exactly where the badge count flakes.",
    thread: { id: "hnd-83", key: "HND-83" },
    when: "3h ago",
  },
  {
    id: "q-d3",
    orchestratorId: "qa",
    kind: "ignored",
    summary: "Skipped a flaky retry on a docs-only PR",
    detail:
      "No code paths changed, and the failing test is already quarantined.",
    when: "Yesterday",
  },
];
