import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { PermissionMap } from "./permissions";
import { rateLimiter } from "./ratelimits";
import { teamError } from "./teamModel";
import { requireActive, requirePermission, resolveActive } from "./workspaces";

// Who may read and write the team (kept out of teamModel.ts so schema.ts,
// which imports the validators there, doesn't pull in Better Auth).
// Reads: any member of the active workspace. Writes: `agent:manage`, rate
// limited per member (`teamWrite`).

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

const enforceTeamWriteLimit = async (ctx: MutationCtx, actor: TeamActor) => {
  const status = await rateLimiter.limit(ctx, "teamWrite", {
    key: `${actor.organizationId}:${actor.userId}`,
  });
  if (!status.ok) {
    const seconds = Math.max(1, Math.ceil(status.retryAfter / 1000));
    throw teamError(
      "rate_limited",
      `Too many changes. Try again in ${seconds} seconds.`
    );
  }
};

/** Writes: `agent:manage` in the active workspace, rate limited per member. */
export const requireTeamWriter = async (
  ctx: MutationCtx
): Promise<TeamActor> => {
  const current = await requirePermission(ctx, AGENT_MANAGE);
  const actor = {
    organizationId: current.access.organization.id,
    userId: current.userId,
  };
  await enforceTeamWriteLimit(ctx, actor);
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
  await enforceTeamWriteLimit(ctx, actor);
  return actor;
};
