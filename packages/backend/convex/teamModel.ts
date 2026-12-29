import type { Infer } from "convex/values";
import { ConvexError, v } from "convex/values";
import { components } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { ASK_FIRST_ITEM_MAX, MAX_ASK_FIRST } from "./askFirst";
import { containerSizeValidator } from "./containerSizes";
import { liveHarnessIdValidator } from "./harnessProtocol";
import type { StoredMark } from "./marks/stored";
import { agentMarkValidator, markProblem } from "./marks/stored";
import { mcpGrantValidator } from "./mcpGrants";
import { slugify } from "./permissions";
import { roleColorValidator, roleIconValidator } from "./roleLook";
import {
  ruleMatchValidator,
  ruleSourceValidator,
  ruleActionValidator as sharedRuleActionValidator,
} from "./signalModel";
import { permissionModeValidator } from "./threadModel";

// Shared model for the team: orchestrators (one lead per workspace plus
// specialists), the agent roles on their teams and the lead's/specialists'
// routing rules. Validators, caps and guards used by orchestrators.ts,
// agentRoles.ts, teamSeed.ts and teamCleanup.ts. See docs/team-data-model.md.

// ---- Caps ---------------------------------------------------------------------

export const MAX_ORCHESTRATORS = 50;
export const MAX_ROLES = 200;
export const MAX_RULES_PER_ORCHESTRATOR = 50;
export const MAX_ESCALATIONS = 20;

export const MAX_SCOPE_ITEMS = 20;
export const MAX_ROLE_INTEGRATIONS = 20;
export const MAX_COPY_ROLES = 50;

const NAME_MAX = 64;
const SHORT_TEXT_MAX = 500;
const LONG_TEXT_MAX = 8000;
const SCOPE_ITEM_MAX = 64;
const MODEL_ID_MAX = 128;
const KEY_MAX = 64;
const SLUG_BASE_MAX = 40;

// ---- Validators ---------------------------------------------------------------

export const ORCHESTRATOR_ICONS = [
  "logo",
  "shield",
  "rocket",
  "flask",
  "radar",
  "wrench",
  "database",
] as const;
export type OrchestratorIcon = (typeof ORCHESTRATOR_ICONS)[number];
/** Reserved for the lead. */
export const LEAD_ICON: OrchestratorIcon = "logo";

export const orchestratorIconValidator = v.union(
  v.literal("logo"),
  v.literal("shield"),
  v.literal("rocket"),
  v.literal("flask"),
  v.literal("radar"),
  v.literal("wrench"),
  v.literal("database")
);
export const autonomyValidator = v.union(
  v.literal("suggest"),
  v.literal("ask"),
  v.literal("autonomous")
);
export const orchestratorStatusValidator = v.union(
  v.literal("online"),
  v.literal("paused")
);
export const escalateToValidator = v.union(
  v.literal("lead"),
  v.literal("on-call")
);
/** What a person can pick for the lead's recall policy. */
export const recallPolicyInputValidator = v.union(
  v.literal("stalled"),
  v.literal("manual")
);
/**
 * Stored recall policy. `over-budget` is deprecated (budgets are gone) and
 * reads as `manual`; kept so old rows validate.
 */
export const recallPolicyValidator = v.union(
  v.literal("over-budget"),
  v.literal("stalled"),
  v.literal("manual")
);
export const escalationValidator = v.object({
  key: v.string(),
  title: v.string(),
  description: v.string(),
  enabled: v.boolean(),
});
/** Rule source: a signal source kind or `any` (defined in signalModel.ts). */
export const signalSourceValidator = ruleSourceValidator;
export const ruleActionValidator = sharedRuleActionValidator;
export const rolePermissionValidator = v.union(
  v.literal("read-only"),
  v.literal("edit-code"),
  v.literal("open-prs")
);
/**
 * Deprecated: the old dev-only approval gates, replaced by `askFirst`. Kept
 * so old rows validate; never read except to carry a person's own choice
 * into `askFirst` (teamSeed.ts askFirstPatch).
 */
export const approvalGateValidator = v.union(
  v.literal("migrations"),
  v.literal("prod-queries"),
  v.literal("pr-ready")
);
/** Roles run on live harnesses only (Codex and Google: desktop app only). */
export const roleHarnessValidator = liveHarnessIdValidator;

export type Autonomy = Infer<typeof autonomyValidator>;
export type Escalation = Infer<typeof escalationValidator>;
export type SignalSource = Infer<typeof signalSourceValidator>;
export type RuleAction = Infer<typeof ruleActionValidator>;
export type RolePermission = Infer<typeof rolePermissionValidator>;
export type ApprovalGate = Infer<typeof approvalGateValidator>;
export type RecallPolicy = Infer<typeof recallPolicyValidator>;
export type RecallPolicyInput = Infer<typeof recallPolicyInputValidator>;

/** Audit + concurrency fields on every team table. */
const auditFields = {
  organizationId: v.string(),
  createdBy: v.string(),
  updatedBy: v.string(),
  updatedAt: v.number(),
  /** Bumped on every write; clients send it back as `expectedRevision`. */
  revision: v.number(),
  /** Soft archive (future threads and sessions keep referencing the row). */
  archivedAt: v.optional(v.number()),
};

/** Editable orchestrator fields (everything `update` can patch). */
export const orchestratorEditableFields = {
  name: v.string(),
  /** Before marks. Still read: it picks the mark when `mark` is unset. */
  icon: orchestratorIconValidator,
  /** Avatar (marks/stored.ts). Unset: the web picks one. Never on the lead. */
  mark: v.optional(agentMarkValidator),
  charter: v.string(),
  scope: v.array(v.string()),
  /**
   * Permission mode for the threads it leads, unless a thread overrides it
   * (threadPermissions.ts). Unset only on legacy rows (see `autonomy`).
   */
  defaultPermissionMode: v.optional(permissionModeValidator),
  /** Legacy (replaced by defaultPermissionMode; migrations.orchestratorAutonomyToMode). */
  autonomy: v.optional(autonomyValidator),
  modelId: v.string(),
  status: orchestratorStatusValidator,
  escalateTo: escalateToValidator,
  onCallUserId: v.optional(v.string()),
  escalations: v.array(escalationValidator),
  /** Specialists: whether the lead may hand work to it. Always false on the lead. */
  acceptsHandoffs: v.boolean(),
  /** Lead only: when it recalls a hand-off on its own. */
  recallPolicy: v.optional(recallPolicyValidator),
  /**
   * MCP tools it may call (mcpGrants.ts). Absent: the lead reads every
   * workspace connection, specialists get none.
   */
  mcpGrants: v.optional(v.array(mcpGrantValidator)),
  /**
   * Reflect on its finished threads (orchestratorReflection.ts) and keep
   * what it learned in its memory. Absent: on.
   */
  learnFromThreads: v.optional(v.boolean()),
};

export const orchestratorFields = {
  ...auditFields,
  slug: v.string(),
  isLead: v.boolean(),
  position: v.number(),
  ...orchestratorEditableFields,
  /**
   * The team this one reports to (orgChartModel.ts): a department under a
   * business manager, or a sub-team under a department. Unset = a top-level
   * team. Never on the lead; no cycles; at most MAX_TEAM_DEPTH levels.
   */
  parentOrchestratorId: v.optional(v.id("orchestrators")),
  /**
   * A business manager (orgChart.createManager): one agent that runs a
   * whole business through departments it adds when work needs them.
   */
  manager: v.optional(v.boolean()),
  /** Manager only: departments it may add later, in plain words ("Website"). */
  departmentIdeas: v.optional(v.array(v.string())),
  // Deprecated: budgets are gone. Kept so old rows validate; never read.
  perThreadCapUsd: v.optional(v.number()),
  monthlyCapUsd: v.optional(v.number()),
  warnAtPercent: v.optional(v.number()),
};

export const agentRoleEditableFields = {
  orchestratorId: v.id("orchestrators"),
  name: v.string(),
  purpose: v.string(),
  instructions: v.string(),
  harnessId: roleHarnessValidator,
  modelId: v.string(),
  integrationIds: v.array(v.string()),
  permission: rolePermissionValidator,
  /**
   * What the role's workers stop and ask about first, in plain words
   * ("spending money"). Absent on rows from before it: read as none until
   * teamSeed.refreshDesktopRoleText fills it in.
   */
  askFirst: v.optional(v.array(v.string())),
  /** Avatar (marks/stored.ts). Unset: the web picks one from the name. */
  mark: v.optional(agentMarkValidator),
  /** The avatar before marks (roleLook.ts). Kept readable, no longer edited. */
  icon: v.optional(roleIconValidator),
  color: v.optional(roleColorValidator),
  /** Container size of its sessions (containerSizes.ts). Absent: `basic`. */
  containerSize: v.optional(containerSizeValidator),
  /**
   * The first job it offers the person as a one-click button, written when
   * the role was made ("Write this week's posts"). Absent: none.
   */
  firstJob: v.optional(v.string()),
};

export const agentRoleFields = {
  ...auditFields,
  slug: v.string(),
  ...agentRoleEditableFields,
  /**
   * A person let this agent use apps on their computer (desktopModel.ts,
   * docs/desktop.md). Absent: off. Set only by agentRoles.setDesktopApps,
   * never through a role patch, so no agent can turn it on.
   */
  desktopApps: v.optional(v.boolean()),
  /**
   * Deprecated: the per-agent "Can use the web browser" switch. Every agent
   * gets the browser on the desktop app now. Kept so old rows validate;
   * never read (migrations.dropRoleBrowserFlag clears it).
   */
  browser: v.optional(v.boolean()),
  /** Deprecated: per-session budgets are gone. Kept so old rows validate. */
  budgetPerSessionUsd: v.optional(v.number()),
  /** Deprecated: replaced by `askFirst`. Kept so old rows validate. */
  approvals: v.optional(v.array(approvalGateValidator)),
};

export const ruleInputFields = {
  source: signalSourceValidator,
  condition: v.string(),
  action: ruleActionValidator,
  enabled: v.boolean(),
  /** Role the orchestrator starts with (`open-thread` only). */
  assignRoleId: v.optional(v.id("agentRoles")),
  /** Specialist the work goes to (`hand-off` only). */
  routeToOrchestratorId: v.optional(v.id("orchestrators")),
  /**
   * Machine-checkable form of `condition` (signalMatch.ts). Rules without it
   * never auto-match; they're recorded as candidates for the orchestrator.
   */
  match: v.optional(ruleMatchValidator),
};

export const orchestratorRuleFields = {
  ...auditFields,
  orchestratorId: v.id("orchestrators"),
  position: v.number(),
  ...ruleInputFields,
};

// ---- Function argument validators -----------------------------------------------

const nullable = <T extends Parameters<typeof v.optional>[0]>(validator: T) =>
  v.optional(v.union(validator, v.null()));

/** `orchestrators.update` patch: omitted = unchanged, `null` = clear. */
export const orchestratorPatchValidator = v.object({
  name: v.optional(v.string()),
  icon: v.optional(orchestratorIconValidator),
  mark: v.optional(agentMarkValidator),
  charter: v.optional(v.string()),
  scope: v.optional(v.array(v.string())),
  defaultPermissionMode: v.optional(permissionModeValidator),
  modelId: v.optional(v.string()),
  status: v.optional(orchestratorStatusValidator),
  escalateTo: v.optional(escalateToValidator),
  onCallUserId: nullable(v.string()),
  escalations: v.optional(v.array(escalationValidator)),
  acceptsHandoffs: v.optional(v.boolean()),
  recallPolicy: nullable(recallPolicyInputValidator),
  /** `null` = back to the default (lead: read on every connection). */
  mcpGrants: nullable(v.array(mcpGrantValidator)),
  learnFromThreads: v.optional(v.boolean()),
});
export type OrchestratorPatch = Infer<typeof orchestratorPatchValidator>;

/** A rule in `orchestrators.update({ rules })`: with `id` = keep/update, without = new. */
export const ruleInputValidator = v.object({
  id: v.optional(v.id("orchestratorRules")),
  ...ruleInputFields,
});
export type RuleInput = Infer<typeof ruleInputValidator>;

export const agentRoleCreateFields = agentRoleEditableFields;
export const agentRolePatchValidator = v.object({
  orchestratorId: v.optional(v.id("orchestrators")),
  name: v.optional(v.string()),
  purpose: v.optional(v.string()),
  instructions: v.optional(v.string()),
  harnessId: v.optional(roleHarnessValidator),
  modelId: v.optional(v.string()),
  integrationIds: v.optional(v.array(v.string())),
  permission: v.optional(rolePermissionValidator),
  askFirst: v.optional(v.array(v.string())),
  mark: v.optional(agentMarkValidator),
  icon: v.optional(roleIconValidator),
  color: v.optional(roleColorValidator),
  containerSize: v.optional(containerSizeValidator),
  firstJob: v.optional(v.string()),
});
export type AgentRolePatch = Infer<typeof agentRolePatchValidator>;

// ---- Views (what queries return) -------------------------------------------------

export const ruleViewValidator = v.object({
  _id: v.id("orchestratorRules"),
  _creationTime: v.number(),
  ...orchestratorRuleFields,
});
export const orchestratorViewValidator = v.object({
  _id: v.id("orchestrators"),
  _creationTime: v.number(),
  ...orchestratorFields,
  /** Active roles on its team. */
  roleCount: v.number(),
});
export const orchestratorDetailValidator = v.object({
  ...orchestratorViewValidator.fields,
  /** Routing rules in order. */
  rules: v.array(ruleViewValidator),
});
export const agentRoleViewValidator = v.object({
  _id: v.id("agentRoles"),
  _creationTime: v.number(),
  ...agentRoleFields,
});

export type RuleView = Infer<typeof ruleViewValidator>;
export type OrchestratorView = Infer<typeof orchestratorViewValidator>;
export type OrchestratorDetail = Infer<typeof orchestratorDetailValidator>;
export type AgentRoleView = Infer<typeof agentRoleViewValidator>;

// ---- Errors -----------------------------------------------------------------------

export type TeamErrorCode =
  | "conflict"
  | "invalid"
  | "limit"
  | "not_found"
  | "rate_limited";

/** User-facing error (ConvexError data survives prod redaction). */
export const teamError = (code: TeamErrorCode, message: string) =>
  new ConvexError({ code, message });

// ---- Access -----------------------------------------------------------------------

type TeamTable = "agentRoles" | "orchestratorRules" | "orchestrators";

const NOT_FOUND: Record<TeamTable, string> = {
  orchestrators: "Orchestrator not found.",
  agentRoles: "Agent role not found.",
  orchestratorRules: "Rule not found.",
};

/**
 * A row of the actor's workspace, or a `not_found` error (also for archived
 * rows unless `allowArchived`). Every client-supplied team id goes through here.
 */
export const requireOwned = async <T extends TeamTable>(
  ctx: QueryCtx | MutationCtx,
  table: T,
  id: Id<T>,
  organizationId: string,
  options: { allowArchived?: boolean } = {}
): Promise<Doc<T>> => {
  const doc = (await ctx.db.get(table, id as never)) as Doc<T> | null;
  const isVisible =
    doc !== null &&
    doc.organizationId === organizationId &&
    (options.allowArchived === true || doc.archivedAt === undefined);
  if (!(isVisible && doc)) {
    throw teamError("not_found", NOT_FOUND[table]);
  }
  return doc;
};

/** Optimistic concurrency: the client edited the revision it read. */
export const checkRevision = (
  doc: { revision: number },
  expectedRevision: number
) => {
  if (doc.revision !== expectedRevision) {
    throw teamError(
      "conflict",
      "Someone else changed this in the meantime. Reload and try again."
    );
  }
};

/** Whether `userId` is a member of the workspace (on-call picks). */
export const isWorkspaceMember = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  userId: string
): Promise<boolean> =>
  (await ctx.runQuery(components.betterAuth.workspace.memberAccess, {
    organizationId,
    userId,
  })) !== null;

// ---- Slugs -------------------------------------------------------------------------

const MAX_SLUG_TRIES = MAX_ROLES + 2;
/** Rows read per base when looking for a free slug (`base`, `base-2`, `base-x`...). */
const MAX_SLUG_ROWS = 500;

const slugsStartingWith = async (
  ctx: QueryCtx | MutationCtx,
  table: "agentRoles" | "orchestrators",
  organizationId: string,
  base: string
): Promise<string[]> => {
  // `base` and every `base-...` sort in [base, base + "-\uffff"].
  const upper = `${base}-\uffff`;
  const rows =
    table === "orchestrators"
      ? await ctx.db
          .query("orchestrators")
          .withIndex("by_organizationId_and_slug", (q) =>
            q
              .eq("organizationId", organizationId)
              .gte("slug", base)
              .lte("slug", upper)
          )
          .take(MAX_SLUG_ROWS)
      : await ctx.db
          .query("agentRoles")
          .withIndex("by_organizationId_and_slug", (q) =>
            q
              .eq("organizationId", organizationId)
              .gte("slug", base)
              .lte("slug", upper)
          )
          .take(MAX_SLUG_ROWS);
  return rows.map((row) => row.slug);
};

const TRAILING_DASHES = /-+$/u;
const slugBase = (name: string, fallback: string) =>
  slugify(name).slice(0, SLUG_BASE_MAX).replace(TRAILING_DASHES, "") ||
  fallback;

/**
 * Slugs for `names` (in order) that no row of `table` in the workspace uses
 * yet, archived rows included, and that differ from each other: "security",
 * "security-2", ... Slugs are unique per workspace and table.
 */
export const freeSlugs = async (
  ctx: QueryCtx | MutationCtx,
  table: "agentRoles" | "orchestrators",
  organizationId: string,
  names: readonly string[],
  fallback: string
): Promise<string[]> => {
  const bases = names.map((name) => slugBase(name, fallback));
  const existing = await Promise.all(
    [...new Set(bases)].map((base) =>
      slugsStartingWith(ctx, table, organizationId, base)
    )
  );
  const taken = new Set(existing.flat());
  return bases.map((base) => {
    for (let suffix = 1; suffix <= MAX_SLUG_TRIES; suffix += 1) {
      const slug = suffix === 1 ? base : `${base}-${suffix}`;
      if (!taken.has(slug)) {
        taken.add(slug);
        return slug;
      }
    }
    throw teamError("limit", "Pick a different name.");
  });
};

export const freeSlug = async (
  ctx: QueryCtx | MutationCtx,
  table: "agentRoles" | "orchestrators",
  organizationId: string,
  name: string,
  fallback: string
): Promise<string> => {
  const [slug] = await freeSlugs(ctx, table, organizationId, [name], fallback);
  return slug as string;
};

// ---- Field checks ---------------------------------------------------------------------

const checkText = (
  label: string,
  value: string,
  { max, required = false }: { max: number; required?: boolean }
): string => {
  const trimmed = value.trim();
  if (required && trimmed.length === 0) {
    throw teamError("invalid", `${label} is required.`);
  }
  if (trimmed.length > max) {
    throw teamError("invalid", `${label} is too long (max ${max}).`);
  }
  return trimmed;
};

export const checkName = (value: string) =>
  checkText("Name", value, { max: NAME_MAX, required: true });
export const checkShortText = (label: string, value: string) =>
  checkText(label, value, { max: SHORT_TEXT_MAX });
export const checkLongText = (label: string, value: string) =>
  checkText(label, value, { max: LONG_TEXT_MAX });
export const checkModelId = (value: string) =>
  checkText("Model", value, { max: MODEL_ID_MAX, required: true });

/** An avatar as stored: a custom one passes every drawing rule again here. */
export const checkMark = (mark: StoredMark): StoredMark => {
  const problem = markProblem(mark);
  if (problem) {
    throw teamError("invalid", problem);
  }
  return mark;
};

export const checkScope = (scope: readonly string[]): string[] => {
  if (scope.length > MAX_SCOPE_ITEMS) {
    throw teamError("limit", `At most ${MAX_SCOPE_ITEMS} scope items.`);
  }
  return scope
    .map((item) => checkText("Scope item", item, { max: SCOPE_ITEM_MAX }))
    .filter((item) => item.length > 0);
};

export const checkEscalations = (
  escalations: readonly Escalation[]
): Escalation[] => {
  if (escalations.length > MAX_ESCALATIONS) {
    throw teamError("limit", `At most ${MAX_ESCALATIONS} escalations.`);
  }
  const keys = new Set<string>();
  return escalations.map((item) => {
    const key = checkText("Escalation key", item.key, {
      max: KEY_MAX,
      required: true,
    });
    if (keys.has(key)) {
      throw teamError("invalid", "Escalation keys must be unique.");
    }
    keys.add(key);
    return {
      key,
      title: checkText("Escalation title", item.title, {
        max: NAME_MAX,
        required: true,
      }),
      description: checkShortText("Escalation description", item.description),
      enabled: item.enabled,
    };
  });
};

export const checkIntegrationIds = (ids: readonly string[]): string[] => {
  if (ids.length > MAX_ROLE_INTEGRATIONS) {
    throw teamError("limit", `At most ${MAX_ROLE_INTEGRATIONS} integrations.`);
  }
  return [
    ...new Set(
      ids.map((id) =>
        checkText("Integration", id, { max: KEY_MAX, required: true })
      )
    ),
  ];
};

/** A role's ask-first list: trimmed, no blanks or repeats, capped. */
export const checkAskFirst = (items: readonly string[]): string[] => {
  const kept = [
    ...new Set(
      items
        .map((item) =>
          checkText("Ask-first item", item, { max: ASK_FIRST_ITEM_MAX })
        )
        .filter((item) => item.length > 0)
    ),
  ];
  if (kept.length > MAX_ASK_FIRST) {
    throw teamError("limit", `At most ${MAX_ASK_FIRST} ask-first items.`);
  }
  return kept;
};

// ---- Shared reads -----------------------------------------------------------------------

/** The workspace's lead orchestrator (never archived), or null before seeding. */
export const findLead = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string
): Promise<Doc<"orchestrators"> | null> =>
  await ctx.db
    .query("orchestrators")
    .withIndex("by_organizationId_and_isLead", (q) =>
      q.eq("organizationId", organizationId).eq("isLead", true)
    )
    .first();

/** Active orchestrators in display order (lead first by position). */
export const activeOrchestrators = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string
): Promise<Doc<"orchestrators">[]> =>
  await ctx.db
    .query("orchestrators")
    .withIndex("by_organizationId_and_archivedAt_and_position", (q) =>
      q.eq("organizationId", organizationId).eq("archivedAt", undefined)
    )
    .take(MAX_ORCHESTRATORS);

export const activeRoles = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string
): Promise<Doc<"agentRoles">[]> =>
  await ctx.db
    .query("agentRoles")
    .withIndex("by_organizationId_and_archivedAt", (q) =>
      q.eq("organizationId", organizationId).eq("archivedAt", undefined)
    )
    .take(MAX_ROLES);

export const teamRoles = async (
  ctx: QueryCtx | MutationCtx,
  orchestratorId: Id<"orchestrators">
): Promise<Doc<"agentRoles">[]> =>
  await ctx.db
    .query("agentRoles")
    .withIndex("by_orchestratorId_and_archivedAt", (q) =>
      q.eq("orchestratorId", orchestratorId).eq("archivedAt", undefined)
    )
    .take(MAX_ROLES);

export const orchestratorRules = async (
  ctx: QueryCtx | MutationCtx,
  orchestratorId: Id<"orchestrators">
): Promise<Doc<"orchestratorRules">[]> =>
  await ctx.db
    .query("orchestratorRules")
    .withIndex("by_orchestratorId_and_position", (q) =>
      q.eq("orchestratorId", orchestratorId)
    )
    .take(MAX_RULES_PER_ORCHESTRATOR);

/** Bumps an orchestrator's revision (its rule set or team changed). */
export const touchOrchestrator = async (
  ctx: MutationCtx,
  doc: Doc<"orchestrators">,
  userId: string
) => {
  await ctx.db.patch("orchestrators", doc._id, {
    revision: doc.revision + 1,
    updatedBy: userId,
    updatedAt: Date.now(),
  });
};
