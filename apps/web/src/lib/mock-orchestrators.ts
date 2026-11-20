// MOCK: every workspace has one lead orchestrator ("Handoff") that is always
// on every thread, plus any number of specialist orchestrators the team
// creates (Security, Release, QA). A specialist has its own charter, routing
// rules, budget and team of agent roles. The lead hands sub-tasks to a
// specialist, which spawns its own workers and reports back. Nothing here
// talks to Convex.

import type {
  Autonomy,
  EscalationTrigger,
  TriageRule,
} from "#/lib/mock-orchestrator.ts";
import {
  initialOrchestratorConfig,
  monthlySpend,
} from "#/lib/mock-orchestrator.ts";

export const LEAD_ID = "orchestrator";

export type OrchestratorIcon =
  | "logo"
  | "shield"
  | "rocket"
  | "flask"
  | "radar"
  | "wrench"
  | "database";

/** When the lead pulls a hand-off back from a specialist on its own. */
export type RecallPolicy = "over-budget" | "stalled" | "manual";

export const recallPolicyLabel: Record<RecallPolicy, string> = {
  "over-budget": "It goes over its hand-off cap",
  stalled: "No report after 30 minutes",
  manual: "Only when someone asks",
};

export interface Orchestrator {
  autonomy: Autonomy;
  charter: string;
  /** Lead only: specialist ids the lead may hand work to. */
  delegatesTo?: string[];
  escalateTo: "lead" | "on-call";
  escalations: EscalationTrigger[];
  icon: OrchestratorIcon;
  id: string;
  isLead: boolean;
  modelId: string;
  monthlyCap: number;
  /** Spend so far this month, in USD. */
  monthSpend: number;
  name: string;
  onCallId: string;
  perThreadCap: number;
  /** Lead only: when it recalls a hand-off without being asked. */
  recallPolicy?: RecallPolicy;
  roleIds: string[];
  rules: TriageRule[];
  scope: string[];
  slug: string;
  status: "online" | "paused";
  warnAtPercent: number;
  weekStats: { label: string; value: string }[];
}

const specialistEscalations = (
  overrides: Partial<Record<string, boolean>> = {}
): EscalationTrigger[] =>
  initialOrchestratorConfig.escalations.map((trigger) => ({
    ...trigger,
    enabled: overrides[trigger.id] ?? trigger.enabled,
  }));

const lead: Orchestrator = {
  id: LEAD_ID,
  slug: "handoff",
  name: "Handoff",
  icon: "logo",
  isLead: true,
  charter:
    "Triages every signal, opens the thread, plans the work and delegates it. Hands specialist work to the right orchestrator, reviews what comes back and owns the final merge. Always the one who talks to people.",
  scope: ["Triage", "Planning", "Budget", "Final merge"],
  autonomy: initialOrchestratorConfig.autonomy,
  rules: initialOrchestratorConfig.rules,
  escalations: initialOrchestratorConfig.escalations,
  escalateTo: "on-call",
  modelId: initialOrchestratorConfig.modelId,
  perThreadCap: initialOrchestratorConfig.perThreadCap,
  monthlyCap: initialOrchestratorConfig.monthlyCap,
  monthSpend: monthlySpend,
  delegatesTo: ["security", "release", "qa"],
  recallPolicy: "over-budget",
  warnAtPercent: initialOrchestratorConfig.warnAtPercent,
  onCallId: initialOrchestratorConfig.onCallId,
  roleIds: ["investigator", "fixer", "reviewer", "analyst", "test-writer"],
  status: "online",
  weekStats: [
    { label: "Threads opened", value: "23" },
    { label: "Hand-offs", value: "9" },
    { label: "Signals ignored", value: "58" },
    { label: "Spend", value: "$214" },
  ],
};

const security: Orchestrator = {
  id: "security",
  slug: "security",
  name: "Security",
  icon: "shield",
  isLead: false,
  charter:
    "Audits risky changes before they merge: vulnerabilities, CVEs in dependencies, leaked secrets and anything touching auth or payments. Reports findings with severity and a file reference. Never merges, never rotates keys without a human.",
  scope: ["Vulnerabilities", "CVEs", "Secrets", "Auth and payments diffs"],
  autonomy: "ask",
  rules: [
    {
      id: "s1",
      source: "github",
      condition: "Dependabot or CodeQL alert with severity high or above",
      action: "open-thread",
      assignRole: "vuln-scanner",
      enabled: true,
      matches: 4,
    },
    {
      id: "s2",
      source: "github",
      condition: "Pull request touches auth, payments or a database migration",
      action: "open-thread",
      assignRole: "vuln-scanner",
      enabled: true,
      matches: 6,
    },
    {
      id: "s3",
      source: "github",
      condition: "Secret scanning alert on any branch",
      action: "open-thread",
      assignRole: "secret-scanner",
      enabled: true,
      matches: 1,
    },
    {
      id: "s4",
      source: "sentry",
      condition: "Error mentions a token, credential or permission failure",
      action: "notify",
      enabled: false,
      matches: 0,
    },
  ],
  escalations: specialistEscalations({ e2: true, e4: true, e6: false }),
  escalateTo: "lead",
  modelId: "claude-opus-5-5",
  perThreadCap: 3,
  monthlyCap: 400,
  monthSpend: 142.3,
  warnAtPercent: 80,
  onCallId: "omar",
  roleIds: ["vuln-scanner", "secret-scanner"],
  status: "online",
  weekStats: [
    { label: "Hand-offs", value: "11" },
    { label: "Findings", value: "17" },
    { label: "Blocked merges", value: "2" },
    { label: "Spend", value: "$38" },
  ],
};

const release: Orchestrator = {
  id: "release",
  slug: "release",
  name: "Release",
  icon: "rocket",
  isLead: false,
  charter:
    "Owns the path to production: deploy checklists, changelogs and rollbacks. Watches error rates after every deploy and proposes a rollback with evidence when a release goes bad. Rollbacks always wait for a human yes.",
  scope: ["Deploys", "Rollbacks", "Changelogs", "Feature flags"],
  autonomy: "suggest",
  rules: [
    {
      id: "rl1",
      source: "github",
      condition: "Release tag is published on main",
      action: "open-thread",
      assignRole: "release-captain",
      enabled: true,
      matches: 3,
    },
    {
      id: "rl2",
      source: "sentry",
      condition: "Error rate doubles within 30 minutes of a deploy",
      action: "open-thread",
      assignRole: "release-captain",
      enabled: true,
      matches: 1,
    },
    {
      id: "rl3",
      source: "posthog",
      condition: "Core funnel drops more than 10% after a deploy",
      action: "notify",
      enabled: true,
      matches: 1,
    },
  ],
  escalations: specialistEscalations({ e1: true, e5: true, e6: true }),
  escalateTo: "on-call",
  modelId: "claude-sonnet-5-5",
  perThreadCap: 4,
  monthlyCap: 250,
  monthSpend: 63.8,
  warnAtPercent: 75,
  onCallId: "omar",
  roleIds: ["release-captain"],
  status: "online",
  weekStats: [
    { label: "Hand-offs", value: "4" },
    { label: "Deploys watched", value: "12" },
    { label: "Rollbacks proposed", value: "1" },
    { label: "Spend", value: "$21" },
  ],
};

const qa: Orchestrator = {
  id: "qa",
  slug: "qa",
  name: "QA",
  icon: "flask",
  isLead: false,
  charter:
    "Keeps the test suite honest: investigates flaky tests, catches regressions on preview builds and runs end-to-end smoke tests. Adds regression tests for fixed bugs. Never edits production code.",
  scope: ["Flaky tests", "Regressions", "End-to-end", "Coverage"],
  autonomy: "autonomous",
  rules: [
    {
      id: "q1",
      source: "github",
      condition:
        "A test fails then passes on retry in CI, three times this week",
      action: "open-thread",
      assignRole: "test-writer",
      enabled: true,
      matches: 5,
    },
    {
      id: "q2",
      source: "github",
      condition: "Preview deploy is ready for a pull request",
      action: "open-thread",
      assignRole: "smoke-tester",
      enabled: true,
      matches: 14,
    },
    {
      id: "q3",
      source: "sentry",
      condition: "Regression of an issue resolved in the last 14 days",
      action: "open-thread",
      assignRole: "test-writer",
      enabled: true,
      matches: 1,
    },
  ],
  escalations: specialistEscalations({ e3: true, e4: false, e6: false }),
  escalateTo: "lead",
  modelId: "claude-sonnet-5-5",
  perThreadCap: 2,
  monthlyCap: 150,
  monthSpend: 48.2,
  warnAtPercent: 80,
  onCallId: "maya",
  roleIds: ["smoke-tester", "test-writer"],
  status: "online",
  weekStats: [
    { label: "Hand-offs", value: "7" },
    { label: "Flakes fixed", value: "5" },
    { label: "Smoke runs", value: "24" },
    { label: "Spend", value: "$16" },
  ],
};

export const orchestrators: Orchestrator[] = [lead, security, release, qa];

export const orchestratorById = (id: string): Orchestrator | undefined =>
  orchestrators.find((orchestrator) => orchestrator.id === id);

export const orchestratorBySlug = (slug: string): Orchestrator | undefined =>
  orchestrators.find((orchestrator) => orchestrator.slug === slug);

export const specialists = (): Orchestrator[] =>
  orchestrators.filter((orchestrator) => !orchestrator.isLead);

/** Value of a week stat by label, or `"0"` when the orchestrator has none. */
export const weekStat = (orchestrator: Orchestrator, label: string): string =>
  orchestrator.weekStats.find((stat) => stat.label === label)?.value ?? "0";

/** Icons a specialist can pick (the logo is reserved for the lead). */
export const specialistIcons: Exclude<OrchestratorIcon, "logo">[] = [
  "shield",
  "rocket",
  "flask",
  "radar",
  "wrench",
  "database",
];

export type OrchestratorTemplate = "security" | "release" | "qa" | "blank";

export interface TemplateDefaults {
  autonomy: Autonomy;
  charter: string;
  icon: Exclude<OrchestratorIcon, "logo">;
  label: string;
  name: string;
  /** Roles copied into the new team by default. */
  roleIds: string[];
  scope: string[];
}

export const orchestratorTemplates: Record<
  OrchestratorTemplate,
  TemplateDefaults
> = {
  security: {
    label: "Security",
    name: "AppSec",
    icon: "shield",
    autonomy: "ask",
    charter: security.charter,
    scope: security.scope,
    roleIds: security.roleIds,
  },
  release: {
    label: "Release",
    name: "Release train",
    icon: "rocket",
    autonomy: "suggest",
    charter: release.charter,
    scope: release.scope,
    roleIds: release.roleIds,
  },
  qa: {
    label: "QA",
    name: "Test health",
    icon: "flask",
    autonomy: "autonomous",
    charter: qa.charter,
    scope: qa.scope,
    roleIds: qa.roleIds,
  },
  blank: {
    label: "Blank",
    name: "",
    icon: "radar",
    autonomy: "ask",
    charter: "",
    scope: [],
    roleIds: [],
  },
};

export const orchestratorTemplateIds = Object.keys(
  orchestratorTemplates
) as OrchestratorTemplate[];

const SPECIALIST_DEFAULTS = {
  modelId: "claude-sonnet-5-5",
  perThreadCap: 3,
  monthlyCap: 200,
  warnAtPercent: 80,
  onCallId: "maya",
} as const;

/** A fresh specialist with sensible defaults; the caller sets id and slug. */
export const newSpecialist = (
  fields: Pick<
    Orchestrator,
    | "autonomy"
    | "charter"
    | "icon"
    | "id"
    | "name"
    | "roleIds"
    | "scope"
    | "slug"
  >
): Orchestrator => ({
  ...SPECIALIST_DEFAULTS,
  ...fields,
  isLead: false,
  rules: [],
  escalations: specialistEscalations(),
  escalateTo: "lead",
  monthSpend: 0,
  status: "online",
  weekStats: [
    { label: "Hand-offs", value: "0" },
    { label: "Findings", value: "0" },
    { label: "Spend", value: "$0" },
  ],
});
