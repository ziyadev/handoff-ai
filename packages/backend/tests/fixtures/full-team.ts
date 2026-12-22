import type { Id } from "../../convex/_generated/dataModel";
import type { MutationCtx } from "../../convex/_generated/server";
import { NO_CAP_USD } from "../../convex/budgetModel";
import { HARNESS_DEFAULT_MODEL } from "../../convex/harnessModels";
import { DEFAULT_ORCHESTRATOR_MODEL } from "../../convex/orchestratorModels";
import {
  defaultSpecialistEscalations,
  ensureTeam,
  LEAD_SLUG,
  SYSTEM_USER,
} from "../../convex/teamSeed";

// The team workspaces were seeded with before the seed was cut down to the
// lead and three roles: Security, Release and QA, six more roles and the
// routing rules. Existing workspaces still have it, and the specialist and
// routing tests run against it. `ensureTeam` seeds the small part first.

const CODEX_STAND_IN = {
  harnessId: "cursor",
  modelId: HARNESS_DEFAULT_MODEL,
} as const;

const LEAD_RULES = [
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
      all: [{ field: "environment", op: "in", value: ["staging", "preview"] }],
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
] as const;

const SPECIALISTS = [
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
    escalations: defaultSpecialistEscalations(),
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
    escalations: defaultSpecialistEscalations(),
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
    escalations: defaultSpecialistEscalations(),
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
] as const;

const EXTRA_ROLES = [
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
] as const;

interface FixtureRule {
  assignRole?: string;
  routeTo?: string;
}

const need = <T>(map: Map<string, T>, key: string): T => {
  const value = map.get(key);
  if (value === undefined) {
    throw new Error(`The full team has no "${key}".`);
  }
  return value;
};

/** `ensureTeam` plus the former specialists, roles and rules. */
export const seedFullTeam = async (
  ctx: MutationCtx,
  organizationId: string,
  userId: string = SYSTEM_USER
): Promise<void> => {
  if (!(await ensureTeam(ctx, organizationId, userId))) {
    return;
  }
  const audit = {
    organizationId,
    createdBy: userId,
    updatedBy: userId,
    updatedAt: Date.now(),
    revision: 1,
  };
  const inOrg = (table: "agentRoles" | "orchestrators") =>
    ctx.db
      .query(table)
      .withIndex("by_organizationId_and_slug", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(100);
  const orchestrators = new Map(
    (await inOrg("orchestrators")).map((row) => [
      row.slug,
      row._id as Id<"orchestrators">,
    ])
  );
  const roles = new Map(
    (await inOrg("agentRoles")).map((row) => [
      row.slug,
      row._id as Id<"agentRoles">,
    ])
  );
  for (const [index, { rules: _rules, ...fields }] of SPECIALISTS.entries()) {
    orchestrators.set(
      fields.slug,
      // biome-ignore lint/performance/noAwaitInLoops: insert order is the creation order.
      await ctx.db.insert("orchestrators", {
        ...audit,
        ...fields,
        scope: [...fields.scope],
        position: index + 1,
        status: "online",
        onCallUserId: userId === SYSTEM_USER ? undefined : userId,
      })
    );
  }
  for (const { orchestrator, ...fields } of EXTRA_ROLES) {
    roles.set(
      fields.slug,
      // biome-ignore lint/performance/noAwaitInLoops: insert order is the creation order.
      await ctx.db.insert("agentRoles", {
        ...audit,
        ...fields,
        approvals: [...fields.approvals],
        integrationIds: [...fields.integrationIds],
        orchestratorId: need(orchestrators, orchestrator),
      })
    );
  }
  const teams = [{ slug: LEAD_SLUG, rules: LEAD_RULES }, ...SPECIALISTS];
  await Promise.all(
    teams.flatMap((team) =>
      team.rules.map((item, position) => {
        const { assignRole, routeTo, ...rule } = item as typeof item &
          FixtureRule;
        return ctx.db.insert("orchestratorRules", {
          ...audit,
          ...structuredClone(rule),
          orchestratorId: need(orchestrators, team.slug),
          position,
          assignRoleId: assignRole ? need(roles, assignRole) : undefined,
          routeToOrchestratorId: routeTo
            ? need(orchestrators, routeTo)
            : undefined,
        } as never);
      })
    )
  );
};
