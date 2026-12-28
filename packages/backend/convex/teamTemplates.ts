import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { mutation } from "./_generated/server";
import { archiveRole } from "./agentRoles";
import type { TeamActor } from "./teamAccess";
import { requireTeamWriter } from "./teamAccess";
import { activeRoles, findLead, freeSlugs } from "./teamModel";
import { DEFAULT_TEAM, seedRoles } from "./teamSeed";
import type { TeamTemplateId, TemplateRole } from "./teamTemplateModel";
import {
  SEEDED_LEAD_CHARTERS,
  TEAM_TEMPLATES,
  teamTemplateIdValidator,
} from "./teamTemplateModel";

// Applies a starter team (teamTemplateModel.ts): the lead's charter and
// scope while nobody edited them, the template's agents added, and the
// default seed's untouched coding agents retired when the work isn't
// software. Idempotent: a role whose slug is already active is kept.

const DEFAULT_ROLE_MODEL = "claude-sonnet-5-5";

/** A role still exactly as the default seed made it (cloud or desktop text). */
export const isUntouchedSeedRole = (
  role: Pick<Doc<"agentRoles">, "instructions" | "purpose" | "slug">
): boolean => {
  const seeded = [...DEFAULT_TEAM.roles, ...seedRoles(true)].filter(
    (item) => item.slug === role.slug
  );
  return seeded.some(
    (item) =>
      item.purpose === role.purpose && item.instructions === role.instructions
  );
};

/** The roles a template adds (software: the default seed's). */
export const templateRoles = (id: TeamTemplateId): readonly TemplateRole[] =>
  id === "software" ? seedRoles() : TEAM_TEMPLATES[id].roles;

export interface AppliedTemplate {
  added: string[];
  retired: string[];
}

export const applyTeamTemplate = async (
  ctx: MutationCtx,
  actor: TeamActor,
  id: TeamTemplateId
): Promise<AppliedTemplate> => {
  const template = TEAM_TEMPLATES[id];
  const lead = await findLead(ctx, actor.organizationId);
  if (!lead) {
    return { added: [], retired: [] };
  }
  const now = Date.now();
  if (SEEDED_LEAD_CHARTERS.includes(lead.charter)) {
    await ctx.db.patch("orchestrators", lead._id, {
      charter: template.lead.charter,
      scope: template.lead.scope,
      revision: lead.revision + 1,
      updatedBy: actor.userId,
      updatedAt: now,
    });
  }
  const roles = await activeRoles(ctx, actor.organizationId);
  const wanted = templateRoles(id);
  const wantedSlugs = new Set(wanted.map((role) => role.slug));
  const retire =
    id === "software"
      ? []
      : roles.filter(
          (role) => !wantedSlugs.has(role.slug) && isUntouchedSeedRole(role)
        );
  await Promise.all(retire.map((role) => archiveRole(ctx, actor, role)));
  const kept = new Set(
    roles.filter((role) => !retire.includes(role)).map((role) => role.slug)
  );
  const missing = wanted.filter((role) => !kept.has(role.slug));
  // Keep the harness the workspace already uses (onboarding's pick).
  const harness = roles[0]?.harnessId ?? "claude-code";
  const model = roles[0]?.modelId ?? DEFAULT_ROLE_MODEL;
  const slugs = await freeSlugs(
    ctx,
    "agentRoles",
    actor.organizationId,
    missing.map((role) => role.slug),
    "role"
  );
  await Promise.all(
    missing.map((role, index) =>
      ctx.db.insert("agentRoles", {
        organizationId: actor.organizationId,
        createdBy: actor.userId,
        updatedBy: actor.userId,
        updatedAt: now,
        revision: 1,
        ...role,
        slug: slugs[index] ?? role.slug,
        orchestratorId: lead._id,
        harnessId: harness,
        modelId: model,
      })
    )
  );
  return {
    added: missing.map((role) => role.name),
    retired: retire.map((role) => role.name),
  };
};

/** Adds a starter team to the active workspace (`agent:manage`). */
export const apply = mutation({
  args: { template: teamTemplateIdValidator },
  returns: v.object({
    added: v.array(v.string()),
    retired: v.array(v.string()),
  }),
  handler: async (ctx, { template }) => {
    const actor = await requireTeamWriter(ctx);
    return await applyTeamTemplate(ctx, actor, template);
  },
});
