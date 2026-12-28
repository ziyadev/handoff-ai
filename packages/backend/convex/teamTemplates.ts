import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { mutation } from "./_generated/server";
import { archiveRole } from "./agentRoles";
import { createOrchestrator } from "./orchestrators";
import type { TeamActor } from "./teamAccess";
import { requireTeamWriter } from "./teamAccess";
import type { RolePermission } from "./teamModel";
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

/** The roles a template adds (software: the default seed's). */
export const templateRoles = (id: TeamTemplateId): readonly TemplateRole[] =>
  id === "software" ? seedRoles() : TEAM_TEMPLATES[id].roles;

/** The icon a starter team's lead gets (the specialist icons). */
export const TEMPLATE_LEAD_ICONS: Readonly<
  Record<TeamTemplateId, Doc<"orchestrators">["icon"]>
> = {
  support: "radar",
  marketing: "rocket",
  sales: "radar",
  operations: "wrench",
  finance: "database",
  research: "flask",
  video: "rocket",
  software: "wrench",
};

/** The AI app and model new agents use: whatever the workspace already runs. */
export const workspaceRunner = (
  roles: readonly Pick<Doc<"agentRoles">, "harnessId" | "modelId">[]
): Pick<Doc<"agentRoles">, "harnessId" | "modelId"> => ({
  harnessId: roles[0]?.harnessId ?? "claude-code",
  modelId: roles[0]?.modelId ?? DEFAULT_ROLE_MODEL,
});

export interface NewTeamAgent {
  askFirst: string[];
  /** Its agents may use the web browser (absent: no). */
  browser?: boolean;
  containerSize?: TemplateRole["containerSize"];
  instructions: string;
  name: string;
  permission: RolePermission;
  purpose: string;
  /** Preferred slug (the name's when absent). */
  slug?: string;
}

export interface NewTeam {
  agents: readonly NewTeamAgent[];
  charter: string;
  /** A business manager's ideas for departments (orgChart.ts). */
  departmentIdeas?: string[];
  icon: Doc<"orchestrators">["icon"];
  /** A business manager (orgChart.ts). */
  manager?: boolean;
  name: string;
  /** The team it reports to (a department under a manager). */
  parentOrchestratorId?: Doc<"orchestrators">["_id"];
  scope: string[];
}

/** A new team lead and its agents, in one transaction. */
export const createTeam = async (
  ctx: MutationCtx,
  actor: TeamActor,
  team: NewTeam
): Promise<{ id: Doc<"orchestrators">["_id"]; slug: string }> => {
  const created = await createOrchestrator(ctx, actor, {
    name: team.name,
    icon: team.icon,
    charter: team.charter,
    scope: team.scope,
    copyRoleIds: [],
    ...(team.parentOrchestratorId
      ? { parentOrchestratorId: team.parentOrchestratorId }
      : {}),
    ...(team.manager ? { manager: true } : {}),
    ...(team.departmentIdeas ? { departmentIdeas: team.departmentIdeas } : {}),
  });
  const runner = workspaceRunner(await activeRoles(ctx, actor.organizationId));
  const slugs = await freeSlugs(
    ctx,
    "agentRoles",
    actor.organizationId,
    team.agents.map((agent) => agent.slug ?? agent.name),
    "role"
  );
  const now = Date.now();
  await Promise.all(
    team.agents.map((agent, index) =>
      ctx.db.insert("agentRoles", {
        organizationId: actor.organizationId,
        createdBy: actor.userId,
        updatedBy: actor.userId,
        updatedAt: now,
        revision: 1,
        orchestratorId: created.id,
        name: agent.name,
        purpose: agent.purpose,
        instructions: agent.instructions,
        permission: agent.permission,
        askFirst: agent.askFirst,
        integrationIds: [],
        containerSize:
          agent.containerSize ??
          (agent.permission === "read-only" ? "basic" : "standard-1"),
        slug: slugs[index] ?? agent.name,
        ...(agent.browser ? { browser: true } : {}),
        ...runner,
      })
    )
  );
  return created;
};

/** A starter team as its own team, beside the workspace's others. */
export const createTemplateTeam = async (
  ctx: MutationCtx,
  actor: TeamActor,
  id: TeamTemplateId
): Promise<{ id: Doc<"orchestrators">["_id"]; slug: string }> => {
  const template = TEAM_TEMPLATES[id];
  return await createTeam(ctx, actor, {
    name: template.label,
    icon: TEMPLATE_LEAD_ICONS[id],
    charter: template.lead.charter,
    scope: template.lead.scope,
    agents: templateRoles(id),
  });
};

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
  const runner = workspaceRunner(roles);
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
        ...runner,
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

/** Adds a starter team as a new team of its own (`agent:manage`). */
export const createFromTemplate = mutation({
  args: { template: teamTemplateIdValidator },
  returns: v.object({ id: v.id("orchestrators"), slug: v.string() }),
  handler: async (ctx, { template }) =>
    await createTemplateTeam(ctx, await requireTeamWriter(ctx), template),
});
