// MOCK: agent roles are reusable worker templates. The orchestrator picks a
// role when it delegates part of a thread, and the role decides the harness,
// model, tools and guardrails of the worker session it starts. Nothing here
// talks to Convex; the page keeps edits in local state.

import type { HarnessName } from "#/lib/mock-data.ts";
import { LEAD_ID } from "#/lib/mock-orchestrators.ts";

export type PermissionLevel = "read-only" | "edit-code" | "open-prs";
export type RoleIntegration = "sentry" | "posthog" | "clickhouse" | "github";
export type ApprovalGate = "migrations" | "prod-queries" | "pr-ready";

export interface RoleStats {
  /** Average cost per session, in USD. */
  avgCost: number;
  sessionsThisWeek: number;
  /** 0–100. */
  successRate: number;
}

export interface AgentRole {
  approvals: ApprovalGate[];
  /** Max spend for one session, in USD. */
  budgetPerSession: number;
  harness: HarnessName;
  id: string;
  instructions: string;
  integrations: RoleIntegration[];
  modelId: string;
  name: string;
  /** The orchestrator whose team this role belongs to. */
  orchestratorId: string;
  permission: PermissionLevel;
  purpose: string;
  stats: RoleStats;
}

/** Harnesses a role can run on today (the ones Acme has connected). */
export const roleHarnesses: readonly HarnessName[] = ["Claude Code", "Codex"];

export const integrationInfo: Record<
  RoleIntegration,
  { description: string; label: string }
> = {
  sentry: {
    label: "Sentry",
    description: "Read issues, events, stack traces and releases.",
  },
  posthog: {
    label: "PostHog",
    description: "Query funnels, trends and session recordings.",
  },
  clickhouse: {
    label: "ClickHouse",
    description: "Run read-only SQL against the analytics warehouse.",
  },
  github: {
    label: "GitHub",
    description: "Read code, issues, checks and pull requests.",
  },
};

export const roleIntegrations = Object.keys(
  integrationInfo
) as RoleIntegration[];

export const permissionInfo: Record<
  PermissionLevel,
  { description: string; label: string }
> = {
  "read-only": {
    label: "Read-only",
    description: "Reads code and data. Never writes to the repo.",
  },
  "edit-code": {
    label: "Can edit code",
    description: "Edits files and runs tests in its sandbox. No pushes.",
  },
  "open-prs": {
    label: "Can open PRs",
    description: "Pushes a branch and opens a draft pull request.",
  },
};

export const permissionLevels = Object.keys(
  permissionInfo
) as PermissionLevel[];

export const approvalInfo: Record<
  ApprovalGate,
  { description: string; label: string }
> = {
  migrations: {
    label: "Database migrations",
    description: "Pause before writing or running a schema migration.",
  },
  "prod-queries": {
    label: "Production queries",
    description: "Pause before querying production data stores.",
  },
  "pr-ready": {
    label: "Marking a PR ready",
    description: "Keep PRs in draft until a human approves.",
  },
};

export const approvalGates = Object.keys(approvalInfo) as ApprovalGate[];

export const agentRoles: AgentRole[] = [
  {
    id: "investigator",
    orchestratorId: LEAD_ID,
    name: "Investigator",
    purpose:
      "Finds the root cause of an error or regression and writes up the evidence.",
    harness: "Claude Code",
    modelId: "claude-sonnet-5-5",
    instructions:
      "Reproduce the problem before proposing a cause. Pull the Sentry event, the release diff and the relevant traces. Report: what broke, when it started, the commit that caused it and how confident you are. Do not change code.",
    integrations: ["sentry", "posthog", "clickhouse", "github"],
    permission: "read-only",
    budgetPerSession: 3,
    approvals: ["prod-queries"],
    stats: { sessionsThisWeek: 41, successRate: 88, avgCost: 1.14 },
  },
  {
    id: "fixer",
    orchestratorId: LEAD_ID,
    name: "Fixer",
    purpose:
      "Turns a diagnosis into a minimal, tested fix and opens a pull request.",
    harness: "Codex",
    modelId: "gpt-5.3-codex",
    instructions:
      "Keep the diff small. Add a failing test first, then make it pass. Run the full test suite before pushing. Open the PR as a draft and link the thread.",
    integrations: ["sentry", "github"],
    permission: "open-prs",
    budgetPerSession: 6,
    approvals: ["migrations", "pr-ready"],
    stats: { sessionsThisWeek: 27, successRate: 79, avgCost: 1.86 },
  },
  {
    id: "reviewer",
    orchestratorId: LEAD_ID,
    name: "Reviewer",
    purpose:
      "Reviews agent and human PRs for correctness, risk and missing tests.",
    harness: "Claude Code",
    modelId: "claude-opus-5-5",
    instructions:
      "Review the diff against the thread's goal. Flag behaviour changes, missing tests and risky migrations. Leave inline comments; approve only when CI is green.",
    integrations: ["github", "sentry"],
    permission: "read-only",
    budgetPerSession: 2,
    approvals: [],
    stats: { sessionsThisWeek: 34, successRate: 94, avgCost: 0.72 },
  },
  {
    id: "analyst",
    orchestratorId: LEAD_ID,
    name: "Analyst",
    purpose:
      "Explains metric moves: funnel drops, retention dips and traffic spikes.",
    harness: "Codex",
    modelId: "gpt-6.2-astra",
    instructions:
      "Start from the PostHog insight that triggered the thread. Segment by release, platform and country. Back every claim with a query and include it in the write-up.",
    integrations: ["posthog", "clickhouse"],
    permission: "read-only",
    budgetPerSession: 4,
    approvals: ["prod-queries"],
    stats: { sessionsThisWeek: 12, successRate: 83, avgCost: 1.41 },
  },
  {
    id: "test-writer",
    orchestratorId: LEAD_ID,
    name: "Test writer",
    purpose:
      "Adds regression tests for fixed bugs and raises coverage on hot paths.",
    harness: "Claude Code",
    modelId: "claude-haiku-5-5",
    instructions:
      "Write tests that fail on the parent commit and pass on the fix. Match the repo's test style. Never touch production code.",
    integrations: ["github"],
    permission: "edit-code",
    budgetPerSession: 1.5,
    approvals: [],
    stats: { sessionsThisWeek: 9, successRate: 91, avgCost: 0.38 },
  },
  {
    id: "vuln-scanner",
    name: "Vuln scanner",
    orchestratorId: "security",
    purpose:
      "Audits diffs and dependencies for injection bugs, unsafe patterns and known CVEs.",
    harness: "Claude Code",
    modelId: "claude-sonnet-5-5",
    instructions:
      "Review the diff for injection, authz gaps and unsafe deserialisation. Check changed dependencies against known CVEs. Report each finding with severity, file and line. Do not change code.",
    integrations: ["github", "sentry"],
    permission: "read-only",
    budgetPerSession: 2,
    approvals: [],
    stats: { sessionsThisWeek: 18, successRate: 92, avgCost: 0.64 },
  },
  {
    id: "secret-scanner",
    name: "Secret scanner",
    orchestratorId: "security",
    purpose:
      "Finds leaked tokens, keys and credentials in code, logs and config.",
    harness: "Codex",
    modelId: "gpt-5.3-codex",
    instructions:
      "Scan the diff and touched files for credentials, tokens and private keys, including values written to logs. Never print a secret in full; report the file, line and a redacted preview.",
    integrations: ["github"],
    permission: "read-only",
    budgetPerSession: 1,
    approvals: [],
    stats: { sessionsThisWeek: 22, successRate: 95, avgCost: 0.31 },
  },
  {
    id: "release-captain",
    name: "Release captain",
    orchestratorId: "release",
    purpose:
      "Runs deploy checklists, drafts changelogs and proposes rollbacks when a release goes bad.",
    harness: "Claude Code",
    modelId: "claude-sonnet-5-5",
    instructions:
      "Walk the release checklist: green CI, migrations applied, flags set. Draft the changelog from merged PRs. If error rates rise after a deploy, recommend a rollback with evidence and wait for approval.",
    integrations: ["github", "sentry", "posthog"],
    permission: "open-prs",
    budgetPerSession: 3,
    approvals: ["migrations", "prod-queries"],
    stats: { sessionsThisWeek: 11, successRate: 90, avgCost: 0.97 },
  },
  {
    id: "smoke-tester",
    name: "Smoke tester",
    orchestratorId: "qa",
    purpose:
      "Runs end-to-end smoke tests on a preview build and reports regressions.",
    harness: "Codex",
    modelId: "gpt-5.3-codex",
    instructions:
      "Run the critical-path e2e suite (signup, checkout, billing) against the preview build. Retry a failure once to rule out flakes, then report the failing step with a trace.",
    integrations: ["github", "posthog"],
    permission: "edit-code",
    budgetPerSession: 2,
    approvals: [],
    stats: { sessionsThisWeek: 24, successRate: 86, avgCost: 0.78 },
  },
];

export const emptyRole = (): AgentRole => ({
  id: "",
  name: "",
  orchestratorId: LEAD_ID,
  purpose: "",
  harness: "Claude Code",
  modelId: "claude-sonnet-5-5",
  instructions: "",
  integrations: ["github"],
  permission: "read-only",
  budgetPerSession: 2,
  approvals: ["pr-ready"],
  stats: { sessionsThisWeek: 0, successRate: 0, avgCost: 0 },
});

/** `"new"` in `?role=` opens the sheet for a blank role. */
export const NEW_ROLE_ID = "new";
