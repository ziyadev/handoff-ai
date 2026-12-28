import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import type { StoredMark } from "./marks/stored";
import { agentMarkValidator } from "./marks/stored";
import { checkMcpGrants } from "./mcpGrants";
import {
  checkOrchestratorModelId,
  defaultOrchestratorModel,
} from "./orchestratorModels";
import { MAX_DEPARTMENT_IDEAS, newChildProblem } from "./orgChartModel";
import { effectivePermissions, hasCapability } from "./permissions";
import { checkMatch } from "./signalMatch";
import { removeTargetSkills } from "./skillTables";
import type { TeamActor } from "./teamAccess";
import { requireTeamMember, requireTeamWriter, teamReader } from "./teamAccess";
import type { OrchestratorPatch, RuleInput } from "./teamModel";
import {
  activeOrchestrators,
  activeRoles,
  checkEscalations,
  checkLongText,
  checkMark,
  checkName,
  checkRevision,
  checkScope,
  checkShortText,
  findLead,
  freeSlug,
  freeSlugs,
  isWorkspaceMember,
  LEAD_ICON,
  MAX_COPY_ROLES,
  MAX_ORCHESTRATORS,
  MAX_ROLES,
  MAX_RULES_PER_ORCHESTRATOR,
  orchestratorDetailValidator,
  orchestratorIconValidator,
  orchestratorPatchValidator,
  orchestratorRules,
  orchestratorStatusValidator,
  orchestratorViewValidator,
  requireOwned,
  ruleInputValidator,
  teamError,
  teamRoles,
  touchOrchestrator,
} from "./teamModel";
import {
  defaultSpecialistEscalations,
  ensureTeam,
  SPECIALIST_DEFAULTS,
} from "./teamSeed";
import { releaseRemovedTeam } from "./threadOps";
import {
  orchestratorDefaultMode,
  permissionModeRank,
} from "./threadPermissions";

// Orchestrators of the active workspace: one lead ("Handoff", never archived)
// plus specialists the lead hands work to. Reads: any member. Writes:
// `agent:manage` (teamAccess.ts). See docs/team-data-model.md.

const MAX_INBOUND_RULES = MAX_ORCHESTRATORS * MAX_RULES_PER_ORCHESTRATOR;

const revisionResult = v.object({ revision: v.number() });

const withRoleCount = async (
  ctx: Parameters<typeof teamRoles>[0],
  doc: Doc<"orchestrators">
) => ({ ...doc, roleCount: (await teamRoles(ctx, doc._id)).length });

/** Active orchestrators in order (lead first), each with its role count. */
export const list = query({
  args: {},
  returns: v.array(orchestratorViewValidator),
  handler: async (ctx) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    const docs = await activeOrchestrators(ctx, actor.organizationId);
    return await Promise.all(docs.map((doc) => withRoleCount(ctx, doc)));
  },
});

/** One active orchestrator by URL slug, with its routing rules in order. */
export const getBySlug = query({
  args: { slug: v.string() },
  returns: v.union(orchestratorDetailValidator, v.null()),
  handler: async (ctx, { slug }) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return null;
    }
    const doc = await ctx.db
      .query("orchestrators")
      .withIndex("by_organizationId_and_slug", (q) =>
        q.eq("organizationId", actor.organizationId).eq("slug", slug)
      )
      .first();
    if (!doc || doc.archivedAt !== undefined) {
      return null;
    }
    const [view, rules] = await Promise.all([
      withRoleCount(ctx, doc),
      orchestratorRules(ctx, doc._id),
    ]);
    return { ...view, rules };
  },
});

/** Copies roles onto a new team (fresh slugs; the originals stay put). */
const copyRoles = async (
  ctx: MutationCtx,
  actor: TeamActor,
  orchestratorId: Id<"orchestrators">,
  roleIds: readonly Id<"agentRoles">[]
) => {
  const unique = [...new Set(roleIds)];
  if (unique.length > MAX_COPY_ROLES) {
    throw teamError("limit", `Copy at most ${MAX_COPY_ROLES} roles.`);
  }
  if (unique.length === 0) {
    return;
  }
  const sources = await Promise.all(
    unique.map((id) =>
      requireOwned(ctx, "agentRoles", id, actor.organizationId)
    )
  );
  const existing = await activeRoles(ctx, actor.organizationId);
  if (existing.length + sources.length > MAX_ROLES) {
    throw teamError("limit", `A workspace can have up to ${MAX_ROLES} roles.`);
  }
  const slugs = await freeSlugs(
    ctx,
    "agentRoles",
    actor.organizationId,
    sources.map((role) => role.name),
    "role"
  );
  const now = Date.now();
  await Promise.all(
    sources.map(
      (
        {
          _id: _sourceId,
          _creationTime: _created,
          archivedAt: _archivedAt,
          ...role
        },
        i
      ) =>
        ctx.db.insert("agentRoles", {
          ...role,
          slug: slugs[i] as string,
          orchestratorId,
          createdBy: actor.userId,
          updatedBy: actor.userId,
          updatedAt: now,
          revision: 1,
        })
    )
  );
};

export interface NewSpecialist {
  charter: string;
  copyRoleIds: Id<"agentRoles">[];
  /** Manager only (orgChart.ts): departments it may add later. */
  departmentIdeas?: string[];
  icon: Doc<"orchestrators">["icon"];
  /** A business manager (orgChart.ts). */
  manager?: boolean;
  mark?: StoredMark;
  name: string;
  /** The team it reports to (a department under a manager). */
  parentOrchestratorId?: Id<"orchestrators">;
  scope: string[];
}

/** Creates a specialist (shared by `create` and the Handoff tools). */
export const createOrchestrator = async (
  ctx: MutationCtx,
  actor: TeamActor,
  args: NewSpecialist
): Promise<{ id: Id<"orchestrators">; slug: string }> => {
  if (args.icon === LEAD_ICON) {
    throw teamError("invalid", "That icon is reserved for the lead.");
  }
  const name = checkName(args.name);
  const existing = await activeOrchestrators(ctx, actor.organizationId);
  if (existing.length >= MAX_ORCHESTRATORS) {
    throw teamError(
      "limit",
      `A workspace can have up to ${MAX_ORCHESTRATORS} orchestrators.`
    );
  }
  if (args.parentOrchestratorId) {
    const problem = newChildProblem(
      new Map(existing.map((doc) => [doc._id, doc])),
      args.parentOrchestratorId
    );
    if (problem) {
      throw teamError("invalid", problem);
    }
  }
  const position =
    existing.reduce((max, doc) => Math.max(max, doc.position), -1) + 1;
  const slug = await freeSlug(
    ctx,
    "orchestrators",
    actor.organizationId,
    name,
    "orchestrator"
  );
  const now = Date.now();
  const id = await ctx.db.insert("orchestrators", {
    ...SPECIALIST_DEFAULTS,
    modelId: defaultOrchestratorModel(),
    organizationId: actor.organizationId,
    createdBy: actor.userId,
    updatedBy: actor.userId,
    updatedAt: now,
    revision: 1,
    slug,
    name,
    icon: args.icon,
    ...(args.mark && { mark: checkMark(args.mark) }),
    isLead: false,
    position,
    charter: checkLongText("Charter", args.charter),
    scope: checkScope(args.scope),
    escalations: defaultSpecialistEscalations(),
    ...(args.parentOrchestratorId
      ? { parentOrchestratorId: args.parentOrchestratorId }
      : {}),
    ...(args.manager ? { manager: true } : {}),
    ...(args.departmentIdeas && args.departmentIdeas.length > 0
      ? {
          departmentIdeas: args.departmentIdeas
            .map((idea) => idea.trim().slice(0, 64))
            .filter((idea) => idea.length > 0)
            .slice(0, MAX_DEPARTMENT_IDEAS),
        }
      : {}),
  });
  await copyRoles(ctx, actor, id, args.copyRoleIds);
  return { id, slug };
};

/** Creates a specialist (optionally copying roles onto its team). */
export const create = mutation({
  args: {
    name: v.string(),
    icon: orchestratorIconValidator,
    mark: v.optional(agentMarkValidator),
    charter: v.string(),
    scope: v.array(v.string()),
    copyRoleIds: v.array(v.id("agentRoles")),
  },
  returns: v.object({ id: v.id("orchestrators"), slug: v.string() }),
  handler: async (ctx, args) =>
    await createOrchestrator(ctx, await requireTeamWriter(ctx), args),
});

type OrchestratorFields = Partial<
  Omit<
    Doc<"orchestrators">,
    "_creationTime" | "_id" | "isLead" | "organizationId" | "slug"
  >
>;

const checkIcon = (
  doc: Doc<"orchestrators">,
  icon: Doc<"orchestrators">["icon"]
) => {
  if (doc.isLead && icon !== LEAD_ICON) {
    throw teamError("invalid", "The lead keeps the Handoff icon.");
  }
  if (!doc.isLead && icon === LEAD_ICON) {
    throw teamError("invalid", "That icon is reserved for the lead.");
  }
  return icon;
};

const checkOnCall = async (
  ctx: MutationCtx,
  actor: TeamActor,
  userId: string | null
) => {
  if (userId === null) {
    return;
  }
  if (!(await isWorkspaceMember(ctx, actor.organizationId, userId))) {
    throw teamError("invalid", "On-call must be a member of this workspace.");
  }
  // The on-call gets approvals, so they must be able to answer them.
  const access = await ctx.runQuery(
    components.betterAuth.workspace.memberAccess,
    { organizationId: actor.organizationId, userId }
  );
  const permissions = access
    ? effectivePermissions(access.role, access.dynamicRoles)
    : {};
  if (!hasCapability(permissions, "thread:create")) {
    throw teamError(
      "invalid",
      "On-call must be able to answer approvals (thread:create)."
    );
  }
  return userId;
};

/** Patch fields that don't depend on lead vs specialist. */
const commonFields = (patch: OrchestratorPatch): OrchestratorFields => {
  const fields: OrchestratorFields = {};
  if (patch.name !== undefined) {
    fields.name = checkName(patch.name);
  }
  if (patch.charter !== undefined) {
    fields.charter = checkLongText("Charter", patch.charter);
  }
  if (patch.scope !== undefined) {
    fields.scope = checkScope(patch.scope);
  }
  if (patch.modelId !== undefined) {
    fields.modelId = checkOrchestratorModelId(patch.modelId);
  }
  if (patch.status !== undefined) {
    fields.status = patch.status;
  }
  if (patch.escalations !== undefined) {
    fields.escalations = checkEscalations(patch.escalations);
  }
  if (patch.learnFromThreads !== undefined) {
    fields.learnFromThreads = patch.learnFromThreads;
  }
  if (patch.mcpGrants !== undefined) {
    // `undefined` removes the field on patch (back to the default grants).
    fields.mcpGrants =
      patch.mcpGrants === null ? undefined : checkMcpGrants(patch.mcpGrants);
  }
  return fields;
};

/** Patch fields whose rules differ for the lead and specialists. */
const leadAwareFields = (
  doc: Doc<"orchestrators">,
  patch: OrchestratorPatch
): OrchestratorFields => {
  const fields: OrchestratorFields = {};
  if (patch.icon !== undefined) {
    fields.icon = checkIcon(doc, patch.icon);
  }
  if (patch.mark !== undefined) {
    if (doc.isLead) {
      throw teamError("invalid", "The lead keeps the Handoff mark.");
    }
    fields.mark = checkMark(patch.mark);
  }
  if (patch.escalateTo !== undefined) {
    if (doc.isLead && patch.escalateTo === "lead") {
      throw teamError("invalid", "The lead escalates to the on-call.");
    }
    fields.escalateTo = patch.escalateTo;
  }
  if (patch.acceptsHandoffs !== undefined) {
    if (doc.isLead && patch.acceptsHandoffs) {
      throw teamError("invalid", "The lead doesn't take hand-offs.");
    }
    fields.acceptsHandoffs = patch.acceptsHandoffs;
  }
  if (patch.defaultPermissionMode !== undefined) {
    // Threads always follow their lead's mode (or their own override), so a
    // specialist's would be a setting nothing reads.
    if (!doc.isLead) {
      throw teamError(
        "invalid",
        "Only the lead has a default permission mode: every thread follows it unless the thread overrides it."
      );
    }
    fields.defaultPermissionMode = patch.defaultPermissionMode;
    // The legacy field goes once the mode is set (threadPermissions.ts).
    fields.autonomy = undefined;
  }
  if (patch.recallPolicy !== undefined) {
    if (!doc.isLead && patch.recallPolicy !== null) {
      throw teamError("invalid", "Only the lead has a recall policy.");
    }
    // `undefined` removes the field on patch.
    fields.recallPolicy = patch.recallPolicy ?? undefined;
  }
  return fields;
};

/** Validates a patch against the row it applies to. */
export const patchFields = async (
  ctx: MutationCtx,
  actor: TeamActor,
  doc: Doc<"orchestrators">,
  patch: OrchestratorPatch
): Promise<OrchestratorFields> => {
  const fields = { ...commonFields(patch), ...leadAwareFields(doc, patch) };
  if (patch.onCallUserId !== undefined) {
    fields.onCallUserId = await checkOnCall(ctx, actor, patch.onCallUserId);
  }
  return fields;
};

/** Keeps only the target that matches the action, checking it's ours. */
const ruleTargets = async (
  ctx: MutationCtx,
  actor: TeamActor,
  orchestrator: Doc<"orchestrators">,
  rule: RuleInput
): Promise<
  Pick<Doc<"orchestratorRules">, "assignRoleId" | "routeToOrchestratorId">
> => {
  if (rule.action === "hand-off") {
    if (!rule.routeToOrchestratorId) {
      throw teamError("invalid", "Pick the orchestrator to hand off to.");
    }
    const target = await requireOwned(
      ctx,
      "orchestrators",
      rule.routeToOrchestratorId,
      actor.organizationId
    );
    if (target.isLead || target._id === orchestrator._id) {
      throw teamError("invalid", "Hand off to another specialist.");
    }
    return { assignRoleId: undefined, routeToOrchestratorId: target._id };
  }
  if (rule.action === "open-thread" && rule.assignRoleId) {
    const role = await requireOwned(
      ctx,
      "agentRoles",
      rule.assignRoleId,
      actor.organizationId
    );
    return { assignRoleId: role._id, routeToOrchestratorId: undefined };
  }
  return { assignRoleId: undefined, routeToOrchestratorId: undefined };
};

/**
 * Makes the orchestrator's rules exactly `inputs`, in order: rules with an
 * `id` are updated, new ones inserted, missing ones deleted.
 */
export const reconcileRules = async (
  ctx: MutationCtx,
  actor: TeamActor,
  orchestrator: Doc<"orchestrators">,
  inputs: readonly RuleInput[]
) => {
  if (inputs.length > MAX_RULES_PER_ORCHESTRATOR) {
    throw teamError(
      "limit",
      `An orchestrator can have up to ${MAX_RULES_PER_ORCHESTRATOR} rules.`
    );
  }
  const existing = await orchestratorRules(ctx, orchestrator._id);
  const byId = new Map(existing.map((rule) => [rule._id, rule]));
  const kept = new Set<Id<"orchestratorRules">>();
  for (const input of inputs) {
    if (input.id === undefined) {
      continue;
    }
    if (!byId.has(input.id)) {
      throw teamError("not_found", "Rule not found.");
    }
    if (kept.has(input.id)) {
      throw teamError("invalid", "A rule appears twice.");
    }
    kept.add(input.id);
  }
  const rows = await Promise.all(
    inputs.map(async (input, position) => ({
      id: input.id,
      fields: {
        position,
        source: input.source,
        condition: checkShortText("Condition", input.condition),
        action: input.action,
        enabled: input.enabled,
        match: checkMatch(input.match),
        ...(await ruleTargets(ctx, actor, orchestrator, input)),
      },
    }))
  );
  const now = Date.now();
  await Promise.all([
    ...existing
      .filter((rule) => !kept.has(rule._id))
      .map((rule) => ctx.db.delete("orchestratorRules", rule._id)),
    ...rows.map(({ id, fields }) => {
      const current = id ? byId.get(id) : undefined;
      if (current) {
        return ctx.db.patch("orchestratorRules", current._id, {
          ...fields,
          updatedBy: actor.userId,
          updatedAt: now,
          revision: current.revision + 1,
        });
      }
      return ctx.db.insert("orchestratorRules", {
        ...fields,
        organizationId: actor.organizationId,
        orchestratorId: orchestrator._id,
        createdBy: actor.userId,
        updatedBy: actor.userId,
        updatedAt: now,
        revision: 1,
      });
    }),
  ]);
};

/**
 * Patches an orchestrator edited on `expectedRevision` (`null` skips the
 * check). `rules`, when given, replaces its routing rules (reconciled by
 * `id`). Shared by `update` and the Handoff tools.
 */
export const updateOrchestrator = async (
  ctx: MutationCtx,
  actor: TeamActor,
  doc: Doc<"orchestrators">,
  expectedRevision: number | null,
  patch: OrchestratorPatch,
  rules?: readonly RuleInput[]
): Promise<{ revision: number }> => {
  if (expectedRevision !== null) {
    checkRevision(doc, expectedRevision);
  }
  const fields = await patchFields(ctx, actor, doc, patch);
  if (rules !== undefined) {
    await reconcileRules(ctx, actor, doc, rules);
  }
  const revision = doc.revision + 1;
  const oldMode = orchestratorDefaultMode(doc);
  const tightened =
    doc.isLead &&
    fields.defaultPermissionMode !== undefined &&
    permissionModeRank(fields.defaultPermissionMode) <
      permissionModeRank(oldMode);
  const turnsBypassOn =
    fields.defaultPermissionMode === "bypassPermissions" &&
    oldMode !== "bypassPermissions";
  await ctx.db.patch("orchestrators", doc._id, {
    ...fields,
    revision,
    updatedBy: actor.userId,
    updatedAt: Date.now(),
  });
  if (tightened) {
    // "Always allow" was given under the looser default: ask again.
    await ctx.scheduler.runAfter(0, internal.threads.clearAutoApprove, {
      organizationId: actor.organizationId,
      before: Date.now(),
      target: {
        kind: "leadDefault",
        orchestratorId: doc._id,
        changedBy: actor.userId,
      },
    });
  }
  if (turnsBypassOn) {
    // Approvals are off on every thread following this default: withdraw
    // their pending asks in batches (threads.withdrawApprovalsForLeadDefault).
    await ctx.scheduler.runAfter(
      0,
      internal.threads.withdrawApprovalsForLeadDefault,
      {
        organizationId: actor.organizationId,
        orchestratorId: doc._id,
        userId: actor.userId,
      }
    );
  }
  return { revision };
};

/**
 * Saves an edit made on `expectedRevision` (else `conflict`). `rules`, when
 * given, replaces the routing rules (reconciled by `id`).
 */
export const update = mutation({
  args: {
    id: v.id("orchestrators"),
    expectedRevision: v.number(),
    patch: orchestratorPatchValidator,
    rules: v.optional(v.array(ruleInputValidator)),
  },
  returns: revisionResult,
  handler: async (ctx, { id, expectedRevision, patch, rules }) => {
    const actor = await requireTeamWriter(ctx);
    const doc = await requireOwned(
      ctx,
      "orchestrators",
      id,
      actor.organizationId
    );
    return await updateOrchestrator(
      ctx,
      actor,
      doc,
      expectedRevision,
      patch,
      rules
    );
  },
});

/** Pauses or resumes an orchestrator (a toggle: no revision check). */
export const setOrchestratorStatus = async (
  ctx: MutationCtx,
  actor: TeamActor,
  doc: Doc<"orchestrators">,
  status: Doc<"orchestrators">["status"]
): Promise<{ revision: number }> => {
  const revision = doc.revision + 1;
  await ctx.db.patch("orchestrators", doc._id, {
    status,
    revision,
    updatedBy: actor.userId,
    updatedAt: Date.now(),
  });
  return { revision };
};

/** Pauses or resumes an orchestrator (no revision check: a toggle). */
export const setStatus = mutation({
  args: { id: v.id("orchestrators"), status: orchestratorStatusValidator },
  returns: revisionResult,
  handler: async (ctx, { id, status }) => {
    const actor = await requireTeamWriter(ctx);
    const doc = await requireOwned(
      ctx,
      "orchestrators",
      id,
      actor.organizationId
    );
    return await setOrchestratorStatus(ctx, actor, doc, status);
  },
});

/** Rules of other orchestrators that hand off to `orchestratorId`. */
export const inboundRules = async (
  ctx: QueryCtx | MutationCtx,
  orchestratorId: Id<"orchestrators">
): Promise<Doc<"orchestratorRules">[]> =>
  await ctx.db
    .query("orchestratorRules")
    .withIndex("by_routeToOrchestratorId", (q) =>
      q.eq("routeToOrchestratorId", orchestratorId)
    )
    .take(MAX_INBOUND_RULES);

/**
 * Archives a specialist: its roles move to the lead's team, rules handing
 * off to it are deleted (their orchestrators' revisions bump) and so are its
 * own rules. The lead can't be archived. Shared by `archive` and the tools.
 */
export const archiveOrchestrator = async (
  ctx: MutationCtx,
  actor: TeamActor,
  doc: Doc<"orchestrators">
): Promise<void> => {
  if (doc.isLead) {
    throw teamError("invalid", "The lead orchestrator can't be archived.");
  }
  const lead = await findLead(ctx, actor.organizationId);
  if (!lead) {
    throw teamError("not_found", "This workspace has no lead orchestrator.");
  }
  // A department's roles and sub-teams go to its manager, else to the lead.
  const parent = doc.parentOrchestratorId
    ? await ctx.db.get("orchestrators", doc.parentOrchestratorId)
    : null;
  const heir = parent && parent.archivedAt === undefined ? parent : lead;
  const now = Date.now();
  const children = await ctx.db
    .query("orchestrators")
    .withIndex("by_parentOrchestratorId", (q) =>
      q.eq("parentOrchestratorId", doc._id)
    )
    .take(MAX_ORCHESTRATORS);
  for (const child of children) {
    // biome-ignore lint/performance/noAwaitInLoops: a few teams under it.
    await ctx.db.patch("orchestrators", child._id, {
      parentOrchestratorId: heir.isLead ? undefined : heir._id,
      revision: child.revision + 1,
      updatedBy: actor.userId,
      updatedAt: now,
    });
  }
  // Work it still has going stops; whoever handed it the work takes over.
  await releaseRemovedTeam(ctx, doc, actor.userId);
  const [roles, inbound, own] = await Promise.all([
    teamRoles(ctx, doc._id),
    inboundRules(ctx, doc._id),
    orchestratorRules(ctx, doc._id),
  ]);
  const affected = [
    ...new Set(
      inbound
        .map((rule) => rule.orchestratorId)
        .filter((orchestratorId) => orchestratorId !== doc._id)
    ),
  ];
  const affectedDocs = await Promise.all(
    affected.map((orchestratorId) =>
      ctx.db.get("orchestrators", orchestratorId)
    )
  );
  await Promise.all([
    ...roles.map((role) =>
      ctx.db.patch("agentRoles", role._id, {
        orchestratorId: heir._id,
        revision: role.revision + 1,
        updatedBy: actor.userId,
        updatedAt: now,
      })
    ),
    ...[...inbound, ...own].map((rule) =>
      ctx.db.delete("orchestratorRules", rule._id)
    ),
    ...affectedDocs
      .filter((other) => other !== null)
      .map((other) => touchOrchestrator(ctx, other, actor.userId)),
  ]);
  await removeTargetSkills(ctx, { kind: "orchestrator", id: doc._id });
  await ctx.db.patch("orchestrators", doc._id, {
    archivedAt: now,
    revision: doc.revision + 1,
    updatedBy: actor.userId,
    updatedAt: now,
  });
};

/**
 * Archives a specialist: its roles move to the lead's team, rules handing
 * off to it are deleted (their orchestrators' revisions bump) and so are its
 * own rules. The lead can't be archived.
 */
export const archive = mutation({
  args: { id: v.id("orchestrators") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const actor = await requireTeamWriter(ctx);
    const doc = await requireOwned(
      ctx,
      "orchestrators",
      id,
      actor.organizationId
    );
    await archiveOrchestrator(ctx, actor, doc);
    return null;
  },
});

/**
 * Seeds the default team when the workspace has none (the web calls it when
 * `list` comes back empty). Any member may trigger it; a no-op once seeded.
 */
export const ensureDefaults = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const actor = await requireTeamMember(ctx);
    await ensureTeam(ctx, actor.organizationId, actor.userId);
    return null;
  },
});
