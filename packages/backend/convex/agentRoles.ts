import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import type { TeamActor } from "./teamAccess";
import { requireTeamWriter, teamReader } from "./teamAccess";
import type { AgentRolePatch } from "./teamModel";
import {
  activeRoles,
  agentRoleCreateFields,
  agentRolePatchValidator,
  agentRoleViewValidator,
  checkIntegrationIds,
  checkLongText,
  checkModelId,
  checkName,
  checkRevision,
  checkShortText,
  checkUsd,
  freeSlug,
  MAX_ORCHESTRATORS,
  MAX_ROLES,
  MAX_RULES_PER_ORCHESTRATOR,
  requireOwned,
  teamError,
  touchOrchestrator,
  uniqueApprovals,
} from "./teamModel";

// Agent roles: reusable worker templates on an orchestrator's team (harness,
// model, tools, guardrails of the sessions it starts). Reads: any member.
// Writes: `agent:manage` (teamAccess.ts). See docs/team-data-model.md.

const MAX_ASSIGNED_RULES = MAX_ORCHESTRATORS * MAX_RULES_PER_ORCHESTRATOR;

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
  if (patch.approvals !== undefined) {
    fields.approvals = uniqueApprovals(patch.approvals);
  }
  if (patch.budgetPerSessionUsd !== undefined) {
    fields.budgetPerSessionUsd = checkUsd(
      "Budget per session",
      patch.budgetPerSessionUsd
    );
  }
  return fields;
};

/** Creates a role on an orchestrator's team. */
export const create = mutation({
  args: agentRoleCreateFields,
  returns: v.object({ id: v.id("agentRoles"), slug: v.string() }),
  handler: async (ctx, args) => {
    const actor = await requireTeamWriter(ctx);
    const existing = await activeRoles(ctx, actor.organizationId);
    if (existing.length >= MAX_ROLES) {
      throw teamError(
        "limit",
        `A workspace can have up to ${MAX_ROLES} roles.`
      );
    }
    const fields = await roleFields(ctx, actor, args);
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
  },
});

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
    checkRevision(doc, expectedRevision);
    const fields = await roleFields(ctx, actor, patch);
    const revision = doc.revision + 1;
    await ctx.db.patch("agentRoles", doc._id, {
      ...fields,
      revision,
      updatedBy: actor.userId,
      updatedAt: Date.now(),
    });
    return { revision };
  },
});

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
    const now = Date.now();
    const rules = await ctx.db
      .query("orchestratorRules")
      .withIndex("by_assignRoleId", (q) => q.eq("assignRoleId", doc._id))
      .take(MAX_ASSIGNED_RULES);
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
    return null;
  },
});
