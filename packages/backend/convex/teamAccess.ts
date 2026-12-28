import type { MutationCtx, QueryCtx } from "./_generated/server";
import { isDesktop } from "./harnessFallback";
import type { PermissionMap } from "./permissions";
import { rateLimiter } from "./ratelimits";
import { teamError } from "./teamModel";
import { requireActive, requirePermission, resolveActive } from "./workspaces";

// Who may read and write the team (kept out of teamModel.ts so schema.ts,
// which imports the validators there, doesn't pull in Better Auth).
// Reads: any member of the active workspace. Writes: `agent:manage`, rate
// limited per member (`teamWrite`, not on the desktop app).

const AGENT_MANAGE: PermissionMap = { agent: ["manage"] };

export interface TeamActor {
  organizationId: string;
  userId: string;
}

/** Any member of the active workspace (reads), or null when there is none. */
export const teamReader = async (
  ctx: QueryCtx | MutationCtx
): Promise<TeamActor | null> => {
  const current = await resolveActive(ctx);
  if (!current?.access) {
    return null;
  }
  return {
    organizationId: current.access.organization.id,
    userId: current.userId,
  };
};

const enforceTeamLimit = async (
  ctx: MutationCtx,
  actor: TeamActor,
  limit: "markGenerate" | "teamWrite",
  what: string
) => {
  // The desktop app is one person on their own computer: setting up a
  // company's orchestrators and roles (or agents updating them) is never
  // throttled. Avatars keep their limit (each one is a model call).
  if (limit === "teamWrite" && isDesktop()) {
    return;
  }
  const status = await rateLimiter.limit(ctx, limit, {
    key: `${actor.organizationId}:${actor.userId}`,
  });
  if (!status.ok) {
    const seconds = Math.max(1, Math.ceil(status.retryAfter / 1000));
    throw teamError(
      "rate_limited",
      `Too many ${what}. Try again in ${seconds} seconds.`
    );
  }
};

const requireManager = async (ctx: MutationCtx): Promise<TeamActor> => {
  const current = await requirePermission(ctx, AGENT_MANAGE);
  return {
    organizationId: current.access.organization.id,
    userId: current.userId,
  };
};

/** Writes: `agent:manage` in the active workspace, rate limited per member. */
export const requireTeamWriter = async (
  ctx: MutationCtx
): Promise<TeamActor> => {
  const actor = await requireManager(ctx);
  await enforceTeamLimit(ctx, actor, "teamWrite", "changes");
  return actor;
};

/** Generating an avatar: the same permission, with its own (model-cost) limit. */
export const requireMarkMaker = async (
  ctx: MutationCtx
): Promise<TeamActor> => {
  const actor = await requireManager(ctx);
  await enforceTeamLimit(ctx, actor, "markGenerate", "avatars");
  return actor;
};

/** Any active member (used by `ensureDefaults`, which only seeds once). */
export const requireTeamMember = async (
  ctx: MutationCtx
): Promise<TeamActor> => {
  const current = await requireActive(ctx);
  const actor = {
    organizationId: current.access.organization.id,
    userId: current.userId,
  };
  await enforceTeamLimit(ctx, actor, "teamWrite", "changes");
  return actor;
};
