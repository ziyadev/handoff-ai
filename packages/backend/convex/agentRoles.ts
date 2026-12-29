import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { harnessLabel, isHarnessModel } from "./harnessModels";
import { removeTargetSkills } from "./skillTables";
import type { TeamActor } from "./teamAccess";
import { requireTeamWriter, teamReader } from "./teamAccess";
import type { AgentRolePatch } from "./teamModel";
import {
  activeRoles,
  agentRoleCreateFields,
  agentRolePatchValidator,
  agentRoleViewValidator,
  checkAskFirst,
  checkIntegrationIds,
  checkLongText,
  checkMark,
  checkModelId,
  checkName,
  checkRevision,
  checkShortText,
  freeSlug,
  MAX_ORCHESTRATORS,
  MAX_ROLES,
  MAX_RULES_PER_ORCHESTRATOR,
  requireOwned,
  teamError,
  touchOrchestrator,
} from "./teamModel";

// Agent roles: reusable worker templates on an orchestrator's team (harness,
// model, tools and ask-first list of the sessions it starts). Reads: any member.
// Writes: `agent:manage` (teamAccess.ts). See docs/team-data-model.md.

const MAX_ASSIGNED_RULES = MAX_ORCHESTRATORS * MAX_RULES_PER_ORCHESTRATOR;

const agentRoleCreateValidator = v.object(agentRoleCreateFields);
export type AgentRoleCreate = Infer<typeof agentRoleCreateValidator>;

type RoleFields = Partial<
  Omit<Doc<"agentRoles">, "_creationTime" | "_id" | "organizationId" | "slug">
>;

/** Active roles of the workspace (every team). */
export const list = query({
  args: {},
  returns: v.array(agentRoleViewValidator),
  handler: async (ctx) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    return await activeRoles(ctx, actor.organizationId);
  },
});

/** Validated role fields; the orchestrator must be ours and active. */
const roleFields = async (
  ctx: MutationCtx,
  actor: TeamActor,
  patch: AgentRolePatch
): Promise<RoleFields> => {
  const fields: RoleFields = {};
  if (patch.orchestratorId !== undefined) {
    const team = await requireOwned(
      ctx,
      "orchestrators",
      patch.orchestratorId,
      actor.organizationId
    );
    fields.orchestratorId = team._id;
  }
  if (patch.name !== undefined) {
    fields.name = checkName(patch.name);
  }
  if (patch.purpose !== undefined) {
    fields.purpose = checkShortText("Purpose", patch.purpose);
  }
  if (patch.instructions !== undefined) {
    fields.instructions = checkLongText("Instructions", patch.instructions);
  }
  if (patch.harnessId !== undefined) {
    fields.harnessId = patch.harnessId;
  }
  if (patch.modelId !== undefined) {
    fields.modelId = checkModelId(patch.modelId);
  }
  if (patch.integrationIds !== undefined) {
    fields.integrationIds = checkIntegrationIds(patch.integrationIds);
  }
  if (patch.permission !== undefined) {
    fields.permission = patch.permission;
  }
  if (patch.askFirst !== undefined) {
    fields.askFirst = checkAskFirst(patch.askFirst);
    // The old gates it replaces are gone once a person sets the list.
    fields.approvals = undefined;
  }
  if (patch.mark !== undefined) {
    fields.mark = checkMark(patch.mark);
  }
  if (patch.icon !== undefined) {
    fields.icon = patch.icon;
  }
  if (patch.color !== undefined) {
    fields.color = patch.color;
  }
  if (patch.containerSize !== undefined) {
    fields.containerSize = patch.containerSize;
  }
  if (patch.firstJob !== undefined) {
    fields.firstJob = checkShortText("First job", patch.firstJob);
  }
  return fields;
};

/** The harness must be able to run the model (harnessModels.ts). */
const checkHarnessModel = (harnessId: string, modelId: string) => {
  if (!isHarnessModel(harnessId, modelId)) {
    throw teamError(
      "invalid",
      `${harnessLabel(harnessId)} can't run the model "${modelId}". Pick one of its models.`
    );
  }
};

/** Creates a role on an orchestrator's team (shared by `create` and the Handoff tools). */
export const createRole = async (
  ctx: MutationCtx,
  actor: TeamActor,
  args: AgentRoleCreate
): Promise<{ id: Id<"agentRoles">; slug: string }> => {
  const existing = await activeRoles(ctx, actor.organizationId);
  if (existing.length >= MAX_ROLES) {
    throw teamError("limit", `A workspace can have up to ${MAX_ROLES} roles.`);
  }
  const fields = await roleFields(ctx, actor, args);
  checkHarnessModel(
    fields.harnessId ?? args.harnessId,
    fields.modelId ?? args.modelId
  );
  const name = fields.name ?? checkName(args.name);
  const slug = await freeSlug(
    ctx,
    "agentRoles",
    actor.organizationId,
    name,
    "role"
  );
  const id = await ctx.db.insert("agentRoles", {
    ...args,
    ...fields,
    name,
    slug,
    organizationId: actor.organizationId,
    createdBy: actor.userId,
    updatedBy: actor.userId,
    updatedAt: Date.now(),
    revision: 1,
  });
  return { id, slug };
};

/** Creates a role on an orchestrator's team. */
export const create = mutation({
  args: agentRoleCreateFields,
  returns: v.object({ id: v.id("agentRoles"), slug: v.string() }),
  handler: async (ctx, args) =>
    await createRole(ctx, await requireTeamWriter(ctx), args),
});

/**
 * Patches a role edited on `expectedRevision` (else `conflict`; `null`
 * skips the check). Shared by `update` and the Handoff tools.
 */
export const updateRole = async (
  ctx: MutationCtx,
  actor: TeamActor,
  doc: Doc<"agentRoles">,
  expectedRevision: number | null,
  patch: AgentRolePatch
): Promise<{ revision: number }> => {
  if (expectedRevision !== null) {
    checkRevision(doc, expectedRevision);
  }
  const fields = await roleFields(ctx, actor, patch);
  if (fields.harnessId !== undefined || fields.modelId !== undefined) {
    checkHarnessModel(
      fields.harnessId ?? doc.harnessId,
      fields.modelId ?? doc.modelId
    );
  }
  const revision = doc.revision + 1;
  await ctx.db.patch("agentRoles", doc._id, {
    ...fields,
    revision,
    updatedBy: actor.userId,
    updatedAt: Date.now(),
  });
  return { revision };
};

/** Saves an edit made on `expectedRevision` (else `conflict`). */
export const update = mutation({
  args: {
    id: v.id("agentRoles"),
    expectedRevision: v.number(),
    patch: agentRolePatchValidator,
  },
  returns: v.object({ revision: v.number() }),
  handler: async (ctx, { id, expectedRevision, patch }) => {
    const actor = await requireTeamWriter(ctx);
    const doc = await requireOwned(ctx, "agentRoles", id, actor.organizationId);
    return await updateRole(ctx, actor, doc, expectedRevision, patch);
  },
});

/**
 * Lets an agent use apps on the person's computer, or stops it
 * (docs/desktop.md). A signed-in manager only: agents' own tools patch roles
 * through `updateRole`, which never touches this.
 */
export const setDesktopApps = mutation({
  args: { id: v.id("agentRoles"), on: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { id, on }) => {
    const actor = await requireTeamWriter(ctx);
    const doc = await requireOwned(ctx, "agentRoles", id, actor.organizationId);
    await ctx.db.patch("agentRoles", doc._id, {
      desktopApps: on ? true : undefined,
      updatedBy: actor.userId,
      updatedAt: Date.now(),
    });
    return null;
  },
});

/** Rules that start the role (`assignRoleId`), cleared when it's archived. */
export const rulesAssigningRole = async (
  ctx: QueryCtx | MutationCtx,
  roleId: Id<"agentRoles">
): Promise<Doc<"orchestratorRules">[]> =>
  await ctx.db
    .query("orchestratorRules")
    .withIndex("by_assignRoleId", (q) => q.eq("assignRoleId", roleId))
    .take(MAX_ASSIGNED_RULES);

/**
 * Archives a role. Rules that started it lose their `assignRoleId` (and
 * their orchestrators' revisions bump). Shared by `archive` and the tools.
 */
export const archiveRole = async (
  ctx: MutationCtx,
  actor: TeamActor,
  doc: Doc<"agentRoles">
): Promise<void> => {
  const now = Date.now();
  await removeTargetSkills(ctx, { kind: "role", id: doc._id });
  const rules = await rulesAssigningRole(ctx, doc._id);
  const orchestrators = await Promise.all(
    [...new Set(rules.map((rule) => rule.orchestratorId))].map(
      (orchestratorId) => ctx.db.get("orchestrators", orchestratorId)
    )
  );
  await Promise.all([
    ...rules.map((rule) =>
      ctx.db.patch("orchestratorRules", rule._id, {
        assignRoleId: undefined,
        revision: rule.revision + 1,
        updatedBy: actor.userId,
        updatedAt: now,
      })
    ),
    ...orchestrators
      .filter((orchestrator) => orchestrator !== null)
      .map((orchestrator) =>
        touchOrchestrator(ctx, orchestrator, actor.userId)
      ),
    ctx.db.patch("agentRoles", doc._id, {
      archivedAt: now,
      revision: doc.revision + 1,
      updatedBy: actor.userId,
      updatedAt: now,
    }),
  ]);
};

/**
 * Archives a role. Rules that started it lose their `assignRoleId` (and
 * their orchestrators' revisions bump).
 */
export const archive = mutation({
  args: { id: v.id("agentRoles") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const actor = await requireTeamWriter(ctx);
    const doc = await requireOwned(ctx, "agentRoles", id, actor.organizationId);
    await archiveRole(ctx, actor, doc);
    return null;
  },
});
