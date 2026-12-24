import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { NO_CAP_USD } from "./budgetModel";
import type { ContainerSize } from "./containerSizes";
import { HARNESS_DEFAULT_MODEL } from "./harnessModels";
import {
  DEFAULT_ORCHESTRATOR_MODEL,
  defaultOrchestratorModel,
} from "./orchestratorModels";
import type { RuleMatch } from "./signalModel";
import type {
  ApprovalGate,
  Escalation,
  OrchestratorIcon,
  RecallPolicy,
  RolePermission,
  RuleAction,
  SignalSource,
} from "./teamModel";
import { findLead, freeSlugs } from "./teamModel";
import type { PermissionMode } from "./threadModel";

// The default team every workspace starts with (from the web mocks in
// apps/web/src/lib/mock-orchestrators.ts and mock-agent-roles.ts, minus run
// stats): the lead "Handoff" plus Security, Release and QA, nine agent roles
// and their routing rules. Codex is parked, so the mock's Codex roles run on
// Cursor with GPT-6.2 Sol. Seeded once per workspace: on creation
// (afterCreateOrganization in auth.ts), from `orchestrators.ensureDefaults`
// and with `internal.teamSeed.seed` for existing workspaces.

/** Used as `createdBy` when nobody in particular seeded the team. */
export const SYSTEM_USER = "system";

export const DEFAULT_ESCALATIONS: readonly Escalation[] = [
  {
    key: "e1",
    title: "Stuck on a question",
    description:
      "A worker asks something it can't answer from the repo, logs or docs.",
    enabled: true,
  },
  {
    key: "e2",
    title: "Budget warning",
    description: "A thread has spent 80% of its budget and isn't resolved.",
    enabled: true,
  },
  {
    key: "e3",
    title: "Repeated failures",
    description: "Two worker sessions in the same thread fail in a row.",
    enabled: true,
  },
  {
    key: "e4",
    title: "Risky change",
    description:
      "A fix touches auth, billing, payments or a database migration.",
    enabled: true,
  },
  {
    key: "e5",
    title: "Production data",
    description:
      "A worker wants to write to production or run a query over 1M rows.",
    enabled: true,
  },
  {
    key: "e6",
    title: "No progress",
    description: "Nothing new in the thread for 30 minutes while it's open.",
    enabled: false,
  },
];

const escalationsWith = (
  overrides: Partial<Record<string, boolean>> = {}
): Escalation[] =>
  DEFAULT_ESCALATIONS.map((item) => ({
    ...item,
    enabled: overrides[item.key] ?? item.enabled,
  }));

/** Defaults for a specialist created from the UI (`orchestrators.create`). */
export const SPECIALIST_DEFAULTS = {
  modelId: DEFAULT_ORCHESTRATOR_MODEL,
  perThreadCapUsd: NO_CAP_USD,
  monthlyCapUsd: NO_CAP_USD,
  warnAtPercent: 80,
  escalateTo: "lead",
  status: "online",
  acceptsHandoffs: true,
} as const;

export const defaultSpecialistEscalations = (): Escalation[] =>
  escalationsWith();

interface SeedRule {
  action: RuleAction;
  /** Role slug. */
  assignRole?: string;
  condition: string;
  enabled: boolean;
  /** Machine-checkable form of `condition`, when one can express it. */
  match?: RuleMatch;
  /** Orchestrator slug. */
  routeTo?: string;
  source: SignalSource;
}

interface SeedOrchestrator {
  acceptsHandoffs: boolean;
  charter: string;
  /** Lead only: specialists have none (threads follow the lead). */
  defaultPermissionMode?: PermissionMode;
  escalateTo: "lead" | "on-call";
  escalations: Escalation[];
  icon: OrchestratorIcon;
  isLead: boolean;
  modelId: string;
  monthlyCapUsd: number;
  name: string;
  perThreadCapUsd: number;
  recallPolicy?: RecallPolicy;
  rules: SeedRule[];
  scope: string[];
  slug: string;
  warnAtPercent: number;
}

interface SeedRole {
  approvals: ApprovalGate[];
  budgetPerSessionUsd: number;
  /** Research/read-only: basic; coding: standard-1; builds/tests: larger. */
  containerSize: ContainerSize;
  harnessId: "claude-code" | "cursor" | "github-copilot";
  instructions: string;
  integrationIds: string[];
  modelId: string;
  name: string;
  /** Orchestrator slug. */
  orchestrator: string;
  permission: RolePermission;
  purpose: string;
  slug: string;
}

export const LEAD_SLUG = "handoff";

const DEFAULT_ORCHESTRATORS: readonly SeedOrchestrator[] = [
  {
    slug: LEAD_SLUG,
    name: "Handoff",
    icon: "logo",
    isLead: true,
    charter:
      "Triages every signal, opens the thread, plans the work and delegates it. Hands specialist work to the right orchestrator, reviews what comes back and owns the final merge. Always the one who talks to people.",
    scope: ["Triage", "Planning", "Budget", "Final merge"],
    defaultPermissionMode: "acceptEdits",
    modelId: DEFAULT_ORCHESTRATOR_MODEL,
    perThreadCapUsd: 10,
    monthlyCapUsd: NO_CAP_USD,
    warnAtPercent: 80,
    escalateTo: "on-call",
    escalations: escalationsWith(),
    acceptsHandoffs: false,
    recallPolicy: "manual",
    rules: [
      {
        source: "sentry",
        condition: "New issue with more than 100 events in production",
        match: {
          all: [
            { field: "environment", op: "eq", value: "production" },
            { field: "occurrences", op: "gte", value: 100 },
          ],
        },
        action: "open-thread",
        assignRole: "investigator",
        enabled: true,
      },
      {
        source: "posthog",
        condition: "Funnel conversion drops more than 20% day over day",
        action: "open-thread",
        assignRole: "analyst",
        enabled: true,
      },
      {
        source: "github",
        condition: "CI fails on main twice in a row",
        match: {
          all: [
            { field: "kind", op: "eq", value: "ci.failed" },
            { field: "attr", key: "branch", op: "eq", value: "main" },
            { field: "occurrences", op: "gte", value: 2 },
          ],
        },
        action: "open-thread",
        assignRole: "fixer",
        enabled: true,
      },
      {
        source: "github",
        condition: "Dependabot or CodeQL alert, severity high or above",
        action: "hand-off",
        routeTo: "security",
        enabled: true,
      },
      {
        source: "sentry",
        condition: "Regression of an issue resolved in the last 14 days",
        action: "notify",
        enabled: true,
      },
      {
        source: "any",
        condition: "Environment is staging or preview",
        match: {
          all: [
            { field: "environment", op: "in", value: ["staging", "preview"] },
          ],
        },
        action: "ignore",
        enabled: true,
      },
      {
        source: "sentry",
        condition: "Issue tagged flaky or third-party",
        action: "ignore",
        enabled: false,
      },
    ],
  },
  {
    slug: "security",
    name: "Security",
    icon: "shield",
    isLead: false,
    charter:
      "Audits risky changes before they merge: vulnerabilities, CVEs in dependencies, leaked secrets and anything touching auth or payments. Reports findings with severity and a file reference. Never merges, never rotates keys without a human.",
    scope: ["Vulnerabilities", "CVEs", "Secrets", "Auth and payments diffs"],
    modelId: DEFAULT_ORCHESTRATOR_MODEL,
    perThreadCapUsd: NO_CAP_USD,
    monthlyCapUsd: NO_CAP_USD,
    warnAtPercent: 80,
    escalateTo: "lead",
    escalations: escalationsWith({ e2: true, e4: true, e6: false }),
    acceptsHandoffs: true,
    rules: [
      {
        source: "github",
        condition: "Dependabot or CodeQL alert with severity high or above",
        action: "open-thread",
        assignRole: "vuln-scanner",
        enabled: true,
      },
      {
        source: "github",
        condition:
          "Pull request touches auth, payments or a database migration",
        action: "open-thread",
        assignRole: "vuln-scanner",
        enabled: true,
      },
      {
        source: "github",
        condition: "Secret scanning alert on any branch",
        action: "open-thread",
        assignRole: "secret-scanner",
        enabled: true,
      },
      {
        source: "sentry",
        condition: "Error mentions a token, credential or permission failure",
        action: "notify",
        enabled: false,
      },
    ],
  },
  {
    slug: "release",
    name: "Release",
    icon: "rocket",
    isLead: false,
    charter:
      "Owns the path to production: deploy checklists, changelogs and rollbacks. Watches error rates after every deploy and proposes a rollback with evidence when a release goes bad. Rollbacks always wait for a human yes.",
    scope: ["Deploys", "Rollbacks", "Changelogs", "Feature flags"],
    modelId: DEFAULT_ORCHESTRATOR_MODEL,
    perThreadCapUsd: NO_CAP_USD,
    monthlyCapUsd: NO_CAP_USD,
    warnAtPercent: 75,
    escalateTo: "on-call",
    escalations: escalationsWith({ e1: true, e5: true, e6: true }),
    acceptsHandoffs: true,
    rules: [
      {
        source: "github",
        condition: "Release tag is published on main",
        action: "open-thread",
        assignRole: "release-captain",
        enabled: true,
      },
      {
        source: "sentry",
        condition: "Error rate doubles within 30 minutes of a deploy",
        action: "open-thread",
        assignRole: "release-captain",
        enabled: true,
      },
      {
        source: "posthog",
        condition: "Core funnel drops more than 10% after a deploy",
        action: "notify",
        enabled: true,
      },
    ],
  },
  {
    slug: "qa",
    name: "QA",
    icon: "flask",
    isLead: false,
    charter:
      "Keeps the test suite honest: investigates flaky tests, catches regressions on preview builds and runs end-to-end smoke tests. Adds regression tests for fixed bugs. Never edits production code.",
    scope: ["Flaky tests", "Regressions", "End-to-end", "Coverage"],
    modelId: DEFAULT_ORCHESTRATOR_MODEL,
    perThreadCapUsd: NO_CAP_USD,
    monthlyCapUsd: NO_CAP_USD,
    warnAtPercent: 80,
    escalateTo: "lead",
    escalations: escalationsWith({ e3: true, e4: false, e6: false }),
    acceptsHandoffs: true,
    rules: [
      {
        source: "github",
        condition:
          "A test fails then passes on retry in CI, three times this week",
        action: "open-thread",
        assignRole: "test-writer",
        enabled: true,
      },
      {
        source: "github",
        condition: "Preview deploy is ready for a pull request",
        action: "open-thread",
        assignRole: "smoke-tester",
        enabled: true,
      },
      {
        source: "sentry",
        condition: "Regression of an issue resolved in the last 14 days",
        action: "open-thread",
        assignRole: "test-writer",
        enabled: true,
      },
    ],
  },
];

/**
 * Codex roles of the mock, remapped while Codex is parked. Cursor runs its
 * own default model: it rejects catalog ids it doesn't know (harnessModels.ts).
 */
const CODEX_STAND_IN = {
  harnessId: "cursor",
  modelId: HARNESS_DEFAULT_MODEL,
} as const;

const DEFAULT_ROLES: readonly SeedRole[] = [
  {
    slug: "investigator",
    orchestrator: LEAD_SLUG,
    name: "Investigator",
    purpose:
      "Finds the root cause of an error or regression and writes up the evidence.",
    harnessId: "claude-code",
    modelId: "claude-sonnet-5-5",
    instructions:
      "Reproduce the problem before proposing a cause. Pull the Sentry event, the release diff and the relevant traces. Report: what broke, when it started, the commit that caused it and how confident you are. Do not change code.",
    integrationIds: ["sentry", "posthog", "clickhouse", "github"],
    permission: "read-only",
    budgetPerSessionUsd: NO_CAP_USD,
    containerSize: "basic",
    approvals: ["prod-queries"],
  },
  {
    slug: "fixer",
    orchestrator: LEAD_SLUG,
    name: "Fixer",
    purpose:
      "Turns a diagnosis into a minimal, tested fix and opens a pull request.",
    ...CODEX_STAND_IN,
    instructions:
      "Keep the diff small and inside the task. Add a failing test first, then make it pass. Run the full test suite before you commit, and say in your report which test you wrote first and the command you ran. Handoff pushes the branch and opens the draft PR.",
    integrationIds: ["sentry", "github"],
    permission: "open-prs",
    budgetPerSessionUsd: NO_CAP_USD,
    containerSize: "standard-1",
    approvals: ["migrations", "pr-ready"],
  },
  {
    slug: "reviewer",
    orchestrator: LEAD_SLUG,
    name: "Reviewer",
    purpose:
      "Reviews agent and human PRs for correctness, risk and missing tests.",
    harnessId: "claude-code",
    modelId: "claude-opus-5-5",
    instructions:
      "Review the diff against the original request (it is in your prompt). Flag behaviour changes, missing tests, risky migrations and changes outside the request, each finding with `path:line`. When a pull request exists, post the review with submit_review; you can't approve on GitHub. Do not change code.",
    integrationIds: ["github", "sentry"],
    permission: "read-only",
    budgetPerSessionUsd: NO_CAP_USD,
    containerSize: "standard-2",
    approvals: [],
  },
  {
    slug: "analyst",
    orchestrator: LEAD_SLUG,
    name: "Analyst",
    purpose:
      "Explains metric moves: funnel drops, retention dips and traffic spikes.",
    ...CODEX_STAND_IN,
    instructions:
      "Start from the PostHog insight that triggered the thread. Segment by release, platform and country. Back every claim with a query and include it in the write-up.",
    integrationIds: ["posthog", "clickhouse"],
    permission: "read-only",
    budgetPerSessionUsd: NO_CAP_USD,
    containerSize: "basic",
    approvals: ["prod-queries"],
  },
  {
    slug: "test-writer",
    orchestrator: LEAD_SLUG,
    name: "Test writer",
    purpose:
      "Adds regression tests for fixed bugs and raises coverage on hot paths.",
    harnessId: "claude-code",
    modelId: "claude-haiku-5-5",
    instructions:
      "Write tests that fail on the parent commit and pass on the fix, and say in your report which test you wrote first and the command you ran. Match the repo's test style. Never touch production code.",
    integrationIds: ["github"],
    permission: "edit-code",
    budgetPerSessionUsd: NO_CAP_USD,
    containerSize: "standard-2",
    approvals: [],
  },
  {
    slug: "vuln-scanner",
    orchestrator: "security",
    name: "Vuln scanner",
    purpose:
      "Audits diffs and dependencies for injection bugs, unsafe patterns and known CVEs.",
    harnessId: "claude-code",
    modelId: "claude-sonnet-5-5",
    instructions:
      "Review the diff for injection, authz gaps and unsafe deserialisation. Check changed dependencies against known CVEs. Report each finding with severity, file and line. Do not change code.",
    integrationIds: ["github", "sentry"],
    permission: "read-only",
    budgetPerSessionUsd: NO_CAP_USD,
    containerSize: "basic",
    approvals: [],
  },
  {
    slug: "secret-scanner",
    orchestrator: "security",
    name: "Secret scanner",
    purpose:
      "Finds leaked tokens, keys and credentials in code, logs and config.",
    ...CODEX_STAND_IN,
    instructions:
      "Scan the diff and touched files for credentials, tokens and private keys, including values written to logs. Never print a secret in full; report the file, line and a redacted preview.",
    integrationIds: ["github"],
    permission: "read-only",
    budgetPerSessionUsd: NO_CAP_USD,
    containerSize: "basic",
    approvals: [],
  },
  {
    slug: "release-captain",
    orchestrator: "release",
    name: "Release captain",
    purpose:
      "Runs deploy checklists, drafts changelogs and proposes rollbacks when a release goes bad.",
    harnessId: "claude-code",
    modelId: "claude-sonnet-5-5",
    instructions:
      "Walk the release checklist: green CI, migrations applied, flags set. Draft the changelog from merged PRs. If error rates rise after a deploy, recommend a rollback with evidence and wait for approval.",
    integrationIds: ["github", "sentry", "posthog"],
    permission: "open-prs",
    budgetPerSessionUsd: NO_CAP_USD,
    containerSize: "standard-1",
    approvals: ["migrations", "prod-queries"],
  },
  {
    slug: "smoke-tester",
    orchestrator: "qa",
    name: "Smoke tester",
    purpose:
      "Runs end-to-end smoke tests on a preview build and reports regressions.",
    ...CODEX_STAND_IN,
    instructions:
      "Run the critical-path e2e suite (signup, checkout, billing) against the preview build. Retry a failure once to rule out flakes, then report the failing step with a trace.",
    integrationIds: ["github", "posthog"],
    permission: "edit-code",
    budgetPerSessionUsd: NO_CAP_USD,
    containerSize: "standard-3",
    approvals: [],
  },
];

const ruleKey = (source: string, condition: string) =>
  `${source}\n${condition}`;

/** Seeded rules' `match` by source + condition (backfill of already-seeded workspaces). */
const SEED_MATCHES = new Map(
  DEFAULT_ORCHESTRATORS.flatMap((orchestrator) =>
    orchestrator.rules.flatMap((rule) =>
      rule.match ? [[ruleKey(rule.source, rule.condition), rule.match]] : []
    )
  ) as [string, RuleMatch][]
);

/** The seed's `match` for a rule still worded as seeded, if it has one. */
export const seedMatchFor = (rule: {
  condition: string;
  source: string;
}): RuleMatch | undefined =>
  SEED_MATCHES.get(ruleKey(rule.source, rule.condition));

export const DEFAULT_TEAM = {
  orchestrators: DEFAULT_ORCHESTRATORS,
  roles: DEFAULT_ROLES,
} as const;

const lookup = <T>(map: Map<string, T>, key: string): T => {
  const value = map.get(key);
  if (value === undefined) {
    throw new Error(`Default team references unknown "${key}".`);
  }
  return value;
};

const insertOrchestrators = async (
  ctx: MutationCtx,
  organizationId: string,
  userId: string
) => {
  const now = Date.now();
  const audit = {
    organizationId,
    createdBy: userId,
    updatedBy: userId,
    updatedAt: now,
    revision: 1,
  };
  // Free slugs in case a workspace without a lead already has some.
  const slugs = await freeSlugs(
    ctx,
    "orchestrators",
    organizationId,
    DEFAULT_ORCHESTRATORS.map((item) => item.slug),
    "orchestrator"
  );
  const onCallUserId = userId === SYSTEM_USER ? undefined : userId;
  const ids = await Promise.all(
    DEFAULT_ORCHESTRATORS.map(({ rules: _rules, slug: _slug, ...fields }, i) =>
      ctx.db.insert("orchestrators", {
        ...audit,
        ...fields,
        // Picked at insert: the desktop (gateway) default differs.
        modelId: defaultOrchestratorModel(),
        slug: slugs[i] as string,
        position: i,
        status: "online",
        onCallUserId,
      })
    )
  );
  return {
    audit,
    bySlug: new Map(
      DEFAULT_ORCHESTRATORS.map((item, i) => [
        item.slug,
        ids[i] as Id<"orchestrators">,
      ])
    ),
  };
};

/**
 * Seeds the default team unless the workspace already has a lead. Returns
 * whether it seeded. Idempotent: safe from every entry point.
 */
export const ensureTeam = async (
  ctx: MutationCtx,
  organizationId: string,
  userId: string = SYSTEM_USER
): Promise<boolean> => {
  if (await findLead(ctx, organizationId)) {
    return false;
  }
  const { audit, bySlug } = await insertOrchestrators(
    ctx,
    organizationId,
    userId
  );
  const roleSlugs = await freeSlugs(
    ctx,
    "agentRoles",
    organizationId,
    DEFAULT_ROLES.map((role) => role.slug),
    "role"
  );
  const roleIds = await Promise.all(
    DEFAULT_ROLES.map(({ orchestrator, slug: _slug, ...fields }, i) =>
      ctx.db.insert("agentRoles", {
        ...audit,
        ...fields,
        slug: roleSlugs[i] as string,
        orchestratorId: lookup(bySlug, orchestrator),
      })
    )
  );
  const roleBySlug = new Map(
    DEFAULT_ROLES.map((role, i) => [role.slug, roleIds[i] as Id<"agentRoles">])
  );
  await Promise.all(
    DEFAULT_ORCHESTRATORS.flatMap((orchestrator) =>
      orchestrator.rules.map(({ assignRole, routeTo, ...rule }, position) =>
        ctx.db.insert("orchestratorRules", {
          ...audit,
          ...rule,
          orchestratorId: lookup(bySlug, orchestrator.slug),
          position,
          assignRoleId: assignRole ? lookup(roleBySlug, assignRole) : undefined,
          routeToOrchestratorId: routeTo ? lookup(bySlug, routeTo) : undefined,
        })
      )
    )
  );
  return true;
};

/** Seeds an existing workspace (CLI: `convex run teamSeed:seed`). */
export const seed = internalMutation({
  args: { organizationId: v.string(), userId: v.optional(v.string()) },
  returns: v.object({ seeded: v.boolean() }),
  handler: async (ctx, { organizationId, userId }) => ({
    seeded: await ensureTeam(ctx, organizationId, userId),
  }),
});
