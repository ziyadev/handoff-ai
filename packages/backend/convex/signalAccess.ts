import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { PermissionMap } from "./permissions";
import { rateLimiter } from "./ratelimits";
import { signalError } from "./signalModel";
import { requirePermission, resolveActive } from "./workspaces";

// Who may read and change signals (kept out of signalModel.ts so schema.ts,
// which imports the validators there, doesn't pull in Better Auth).
// Reads: any member of the active workspace. Sources: `signal:manage`.
// Triage (signal status): `thread:create`. Writes are rate limited per member.

const SIGNAL_MANAGE: PermissionMap = { signal: ["manage"] };
const THREAD_CREATE: PermissionMap = { thread: ["create"] };

export interface SignalActor {
  organizationId: string;
  userId: string;
}

/** Any member of the active workspace (reads), or null when there is none. */
export const signalReader = async (
  ctx: QueryCtx | MutationCtx
): Promise<SignalActor | null> => {
  const current = await resolveActive(ctx);
  if (!current?.access) {
    return null;
  }
  return {
    organizationId: current.access.organization.id,
    userId: current.userId,
  };
};

/** Rate limits a signal write for `actor` (shared with the Handoff tools). */
export const enforceSignalLimit = async (
  ctx: MutationCtx,
  name: "signalSourceWrite" | "signalTest" | "signalTriage",
  actor: SignalActor
) => {
  const status = await rateLimiter.limit(ctx, name, {
    key: `${actor.organizationId}:${actor.userId}`,
  });
  if (!status.ok) {
    const seconds = Math.max(1, Math.ceil(status.retryAfter / 1000));
    throw signalError(
      "rate_limited",
      `Too many changes. Try again in ${seconds} seconds.`
    );
  }
};

const actorOf = (current: {
  access: { organization: { id: string } };
  userId: string;
}): SignalActor => ({
  organizationId: current.access.organization.id,
  userId: current.userId,
});

/** Source writes: `signal:manage`, rate limited (`signalTest` for test events). */
export const requireSignalManager = async (
  ctx: MutationCtx,
  limit: "signalSourceWrite" | "signalTest" = "signalSourceWrite"
): Promise<SignalActor> => {
  const actor = actorOf(await requirePermission(ctx, SIGNAL_MANAGE));
  await enforceSignalLimit(ctx, limit, actor);
  return actor;
};

/** Triage: `thread:create`, rate limited. */
export const requireSignalTriager = async (
  ctx: MutationCtx
): Promise<SignalActor> => {
  const actor = actorOf(await requirePermission(ctx, THREAD_CREATE));
  await enforceSignalLimit(ctx, "signalTriage", actor);
  return actor;
};
