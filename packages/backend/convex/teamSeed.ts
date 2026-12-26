import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { NO_CAP_USD } from "./budgetModel";
import type { ContainerSize } from "./containerSizes";
import { isDesktop } from "./harnessFallback";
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
} from "./teamModel";
import { findLead, freeSlugs } from "./teamModel";
import type { PermissionMode } from "./threadModel";

// The default team a new workspace starts with: one orchestrator, the lead
// "Handoff", and three roles on Claude Agent (Investigator, Fixer, Reviewer).
// No specialists and no routing rules: people add those when they need them.
// A role whose harness isn't connected runs on one that is
// (harnessFallback.ts). Seeded once per workspace: on creation
// (afterCreateOrganization in auth.ts), from `orchestrators.ensureDefaults`
// and with `internal.teamSeed.seed`. A workspace that already has a lead is
// never touched, so older, larger seeded teams stay as they are.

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
  DEFAULT_ESCALATIONS.map((item) => ({ ...item }));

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
      "Triages every request, opens the thread, plans the work and delegates it. Reviews what comes back and owns the final merge. Always the one who talks to people.",
    scope: ["Triage", "Planning", "Budget", "Final merge"],
    defaultPermissionMode: "acceptEdits",
    modelId: DEFAULT_ORCHESTRATOR_MODEL,
    perThreadCapUsd: 10,
    monthlyCapUsd: NO_CAP_USD,
    warnAtPercent: 80,
    escalateTo: "on-call",
    escalations: defaultSpecialistEscalations(),
    acceptsHandoffs: false,
    recallPolicy: "manual",
  },
];

const DEFAULT_ROLES: readonly SeedRole[] = [
  {
    slug: "investigator",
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
    name: "Fixer",
    purpose:
      "Turns a diagnosis into a minimal, tested fix and opens a pull request.",
    harnessId: "claude-code",
    modelId: "claude-sonnet-5-5",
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
];

/**
 * The desktop app works on folders on the person's computer: no GitHub, no
 * pull requests and no "Marking a PR ready" gate. Its roles say what really
 * happens there (Handoff saves the worker's branch in the folder and the
 * lead merges it once a person approves; a plain folder changes in place).
 */
const DESKTOP_ROLE_TEXT: Readonly<
  Record<string, Pick<SeedRole, "instructions" | "purpose">>
> = {
  investigator: {
    purpose:
      "Finds the root cause of an error or regression and writes up the evidence.",
    instructions:
      "Reproduce the problem before proposing a cause. Read the code, the recent commits and any logs or error reports you can reach. Report: what broke, when it started, the change that caused it and how confident you are. Do not change code.",
  },
  fixer: {
    purpose: "Turns a diagnosis into a minimal, tested fix in your folder.",
    instructions:
      "Keep the diff small and inside the task. Add a failing test first, then make it pass. Run the full test suite before you commit, and say in your report which test you wrote first and the command you ran. Handoff saves your branch in the folder; the orchestrator merges it once a person approves.",
  },
  reviewer: {
    purpose:
      "Reviews a worker's change for correctness, risk and missing tests.",
    instructions:
      "Review the diff against the original request (it is in your prompt). Flag behaviour changes, missing tests, risky migrations and changes outside the request, each finding with `path:line`, in report_result. Do not change code.",
  },
};

/** The default roles for this deployment (desktop: local-folder wording). */
export const seedRoles = (desktop = isDesktop()): readonly SeedRole[] =>
  desktop
    ? DEFAULT_ROLES.map((role) => ({
        ...role,
        ...DESKTOP_ROLE_TEXT[role.slug],
        integrationIds: role.integrationIds.filter((id) => id !== "github"),
        permission:
          role.permission === "open-prs" ? "edit-code" : role.permission,
        approvals: role.approvals.filter((gate) => gate !== "pr-ready"),
      }))
    : DEFAULT_ROLES;

const ruleKey = (source: string, condition: string) =>
  `${source}\n${condition}`;

/**
 * `match` of the routing rules earlier seeds created, by source + condition
 * (migrations.ts `seededRuleMatches` backfills workspaces that have them).
 */
const SEED_MATCHES = new Map<string, RuleMatch>([
  [
    ruleKey("sentry", "New issue with more than 100 events in production"),
    {
      all: [
        { field: "environment", op: "eq", value: "production" },
        { field: "occurrences", op: "gte", value: 100 },
      ],
    },
  ],
  [
    ruleKey("github", "CI fails on main twice in a row"),
    {
      all: [
        { field: "kind", op: "eq", value: "ci.failed" },
        { field: "attr", key: "branch", op: "eq", value: "main" },
        { field: "occurrences", op: "gte", value: 2 },
      ],
    },
  ],
  [
    ruleKey("any", "Environment is staging or preview"),
    {
      all: [{ field: "environment", op: "in", value: ["staging", "preview"] }],
    },
  ],
]);

/** The former seed's `match` for a rule still worded as seeded, if it has one. */
export const seedMatchFor = (rule: {
  condition: string;
  source: string;
}): RuleMatch | undefined =>
  SEED_MATCHES.get(ruleKey(rule.source, rule.condition));

export const DEFAULT_TEAM = {
  orchestrators: DEFAULT_ORCHESTRATORS,
  roles: DEFAULT_ROLES,
} as const;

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
  const roles = seedRoles();
  const audit = {
    organizationId,
    createdBy: userId,
    updatedBy: userId,
    updatedAt: Date.now(),
    revision: 1,
  };
  // Free slugs in case a workspace without a lead already has some.
  const [orchestratorSlugs, roleSlugs] = await Promise.all([
    freeSlugs(
      ctx,
      "orchestrators",
      organizationId,
      DEFAULT_ORCHESTRATORS.map((item) => item.slug),
      "orchestrator"
    ),
    freeSlugs(
      ctx,
      "agentRoles",
      organizationId,
      roles.map((role) => role.slug),
      "role"
    ),
  ]);
  const orchestratorIds = await Promise.all(
    DEFAULT_ORCHESTRATORS.map((fields, i) =>
      ctx.db.insert("orchestrators", {
        ...audit,
        ...fields,
        // Picked at insert: the desktop (gateway) default differs.
        modelId: defaultOrchestratorModel(),
        slug: orchestratorSlugs[i] as string,
        position: i,
        status: "online",
        onCallUserId: userId === SYSTEM_USER ? undefined : userId,
      })
    )
  );
  const leadId = orchestratorIds[0] as Id<"orchestrators">;
  await Promise.all(
    roles.map((fields, i) =>
      ctx.db.insert("agentRoles", {
        ...audit,
        ...fields,
        slug: roleSlugs[i] as string,
        orchestratorId: leadId,
      })
    )
  );
  return true;
};

/**
 * The desktop wording for a role still worded as the cloud seed: only the
 * fields whose text equals the old default exactly, so a person's edits are
 * never touched. Undefined when nothing needs changing.
 */
export const desktopTextPatch = (role: {
  instructions: string;
  purpose: string;
  slug: string;
}): Partial<Pick<SeedRole, "instructions" | "purpose">> | undefined => {
  const cloud = DEFAULT_ROLES.find((item) => item.slug === role.slug);
  const desktop = DESKTOP_ROLE_TEXT[role.slug];
  if (!(cloud && desktop)) {
    return;
  }
  const patch: Partial<Pick<SeedRole, "instructions" | "purpose">> = {};
  if (role.purpose === cloud.purpose && cloud.purpose !== desktop.purpose) {
    patch.purpose = desktop.purpose;
  }
  if (
    role.instructions === cloud.instructions &&
    cloud.instructions !== desktop.instructions
  ) {
    patch.instructions = desktop.instructions;
  }
  return Object.keys(patch).length > 0 ? patch : undefined;
};

/** Roles read per call of refreshDesktopRoleText (one desktop workspace). */
const DESKTOP_REFRESH_BATCH = 500;

/**
 * Desktop app, on every start (host main.ts): rewords default roles that
 * still carry the cloud seed's GitHub / pull request text. Idempotent;
 * a no-op off the desktop app.
 */
export const refreshDesktopRoleText = internalMutation({
  args: {},
  returns: v.object({ updated: v.number() }),
  handler: async (ctx) => {
    if (!isDesktop()) {
      return { updated: 0 };
    }
    // One local workspace with a handful of roles: a bounded read is plenty.
    const roles = await ctx.db.query("agentRoles").take(DESKTOP_REFRESH_BATCH);
    const now = Date.now();
    const changes = roles.flatMap((role) => {
      const patch = desktopTextPatch(role);
      return patch ? [{ role, patch }] : [];
    });
    await Promise.all(
      changes.map(({ role, patch }) =>
        ctx.db.patch("agentRoles", role._id, {
          ...patch,
          revision: role.revision + 1,
          updatedAt: now,
        })
      )
    );
    const updated = changes.length;
    return { updated };
  },
});

/** Seeds an existing workspace (CLI: `convex run teamSeed:seed`). */
export const seed = internalMutation({
  args: { organizationId: v.string(), userId: v.optional(v.string()) },
  returns: v.object({ seeded: v.boolean() }),
  handler: async (ctx, { organizationId, userId }) => ({
    seeded: await ensureTeam(ctx, organizationId, userId),
  }),
});
