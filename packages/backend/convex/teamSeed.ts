import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { DEFAULT_ASK_FIRST } from "./askFirst";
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
import { LEAD_BASE } from "./teamTemplateModel";
import type { PermissionMode } from "./threadModel";

// The default team a new workspace starts with: one orchestrator, the lead
// "Handoff", and three roles on Claude Agent (Investigator, Fixer, Reviewer).
// Onboarding's "What kind of work?" swaps them for another job's starter
// team while nobody has edited them (teamTemplates.ts).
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
      "A worker asks something it can't answer from its task or look up itself.",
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
    title: "Hard to undo",
    description:
      "A worker wants to do something that can't easily be undone, like deleting or overwriting work.",
    enabled: true,
  },
  {
    key: "e5",
    title: "Money or outside contact",
    description:
      "A worker wants to spend money or send something to people outside.",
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
  name: string;
  recallPolicy?: RecallPolicy;
  scope: string[];
  slug: string;
}

interface SeedRole {
  askFirst: string[];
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
    // General: a template (teamTemplates.ts) adds its own focus.
    charter: LEAD_BASE,
    scope: ["Triage", "Planning", "Checking the work"],
    defaultPermissionMode: "acceptEdits",
    modelId: DEFAULT_ORCHESTRATOR_MODEL,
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
    containerSize: "basic",
    askFirst: [...DEFAULT_ASK_FIRST],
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
    containerSize: "standard-1",
    askFirst: [...DEFAULT_ASK_FIRST],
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
    containerSize: "standard-2",
    askFirst: [...DEFAULT_ASK_FIRST],
  },
];

/**
 * The desktop app works on folders on the person's computer: no GitHub and
 * no pull requests. Its roles say what really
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

/**
 * The approval gates earlier seeds and the "New role" form gave each role
 * (by slug; `pr-ready` is left out everywhere). A role whose gates differ
 * was edited by a person.
 */
const LEGACY_SEED_GATES: Readonly<Record<string, readonly ApprovalGate[]>> = {
  investigator: ["prod-queries"],
  fixer: ["migrations"],
  reviewer: [],
};

/** A person's own old gate, in the plain words of the ask-first list. */
const LEGACY_GATE_WORDS: Readonly<Partial<Record<ApprovalGate, string>>> = {
  migrations: "changing a database's structure",
  "prod-queries": "touching live production data",
};

const sameGates = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((gate) => b.includes(gate));

/**
 * The ask-first list for a role from before it existed (`askFirst` unset):
 * the defaults, plus the old gates in plain words only when a person
 * changed them from what the seed or the form gave. Undefined once set.
 */
export const askFirstPatch = (role: {
  approvals?: readonly ApprovalGate[];
  askFirst?: readonly string[];
  slug: string;
}): { approvals: undefined; askFirst: string[] } | undefined => {
  if (role.askFirst !== undefined) {
    return;
  }
  const gates = (role.approvals ?? []).filter((gate) => gate !== "pr-ready");
  const edited = !sameGates(gates, LEGACY_SEED_GATES[role.slug] ?? []);
  const own = edited
    ? gates.flatMap((gate) => LEGACY_GATE_WORDS[gate] ?? [])
    : [];
  return {
    approvals: undefined,
    askFirst: [...new Set([...DEFAULT_ASK_FIRST, ...own])],
  };
};

/** The old seeded wording of conditions DEFAULT_ESCALATIONS now words generally. */
const LEGACY_ESCALATION_TEXT: Readonly<
  Record<string, { description: string; title: string }>
> = {
  e1: {
    title: "Stuck on a question",
    description:
      "A worker asks something it can't answer from the repo, logs or docs.",
  },
  e4: {
    title: "Risky change",
    description:
      "A fix touches auth, billing, payments or a database migration.",
  },
  e5: {
    title: "Production data",
    description:
      "A worker wants to write to production or run a query over 1M rows.",
  },
};

/**
 * An orchestrator's escalations with the old dev-only seeded conditions
 * reworded (on/off kept). Only conditions whose title and description are
 * still exactly the old seed's; undefined when nothing changes.
 */
export const escalationsPatch = (
  escalations: readonly Escalation[]
): Escalation[] | undefined => {
  let changed = false;
  const next = escalations.map((item) => {
    const legacy = LEGACY_ESCALATION_TEXT[item.key];
    const current = DEFAULT_ESCALATIONS.find(
      (escalation) => escalation.key === item.key
    );
    if (
      !(legacy && current) ||
      item.title !== legacy.title ||
      item.description !== legacy.description
    ) {
      return item;
    }
    changed = true;
    return { ...item, title: current.title, description: current.description };
  });
  return changed ? next : undefined;
};

/** Rows read per table per call of refreshDesktopRoleText (one desktop workspace). */
const DESKTOP_REFRESH_BATCH = 500;

const rolePatch = (
  role: Doc<"agentRoles">,
  desktop: boolean
): Record<string, unknown> | undefined => {
  const patch = {
    ...(desktop ? desktopTextPatch(role) : undefined),
    ...askFirstPatch(role),
  };
  return Object.keys(patch).length > 0 ? patch : undefined;
};

/**
 * Desktop app, on every start (host main.ts): rewords default roles that
 * still carry the cloud seed's GitHub / pull request text, gives roles from
 * before the ask-first list theirs (askFirstPatch) and rewords the old
 * dev-only escalation conditions (escalationsPatch). Never touches what a
 * person wrote. Idempotent.
 */
export const refreshDesktopRoleText = internalMutation({
  args: {},
  returns: v.object({ updated: v.number() }),
  handler: async (ctx) => {
    const desktop = isDesktop();
    // One local workspace with a handful of roles: a bounded read is plenty.
    const [roles, orchestrators] = await Promise.all([
      ctx.db.query("agentRoles").take(DESKTOP_REFRESH_BATCH),
      ctx.db.query("orchestrators").take(DESKTOP_REFRESH_BATCH),
    ]);
    const now = Date.now();
    const roleChanges = roles.flatMap((role) => {
      const patch = rolePatch(role, desktop);
      return patch ? [{ role, patch }] : [];
    });
    const orchestratorChanges = orchestrators.flatMap((orchestrator) => {
      const escalations = escalationsPatch(orchestrator.escalations);
      return escalations ? [{ orchestrator, escalations }] : [];
    });
    await Promise.all([
      ...roleChanges.map(({ role, patch }) =>
        ctx.db.patch("agentRoles", role._id, {
          ...patch,
          revision: role.revision + 1,
          updatedAt: now,
        })
      ),
      ...orchestratorChanges.map(({ orchestrator, escalations }) =>
        ctx.db.patch("orchestrators", orchestrator._id, {
          escalations,
          revision: orchestrator.revision + 1,
          updatedAt: now,
        })
      ),
    ]);
    const updated = roleChanges.length + orchestratorChanges.length;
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
