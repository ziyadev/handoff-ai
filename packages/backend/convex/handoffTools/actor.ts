import { ConvexError } from "convex/values";
import { components } from "../_generated/api";
import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";
import type { PermissionMap } from "../permissions";
import { effectivePermissions, hasCapability } from "../permissions";
import { rateLimiter } from "../ratelimits";
import type {
  Actor,
  ApprovalPolicy,
  ToolCapability,
  ToolScope,
  ToolSurface,
} from "./types";

// Who may call a Handoff tool (docs/handoff-mcp-design.md, "Actor and
// capability"). The same check on every surface: the member is loaded fresh
// from Better Auth (`memberAccess`) on every call, so a removed member or a
// downgraded role fails at once.

export type HandoffErrorCode =
  | "conflict"
  | "forbidden"
  | "invalid"
  | "not_found"
  | "rate_limited";

/** A user-facing tool error (ConvexError data survives prod redaction). */
export const handoffError = (code: HandoffErrorCode, message: string) =>
  new ConvexError({ code, message });

/** The error code of a thrown value (`error` for anything unexpected). */
export const errorCode = (error: unknown): string => {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    if (
      data &&
      typeof data === "object" &&
      "code" in data &&
      typeof data.code === "string"
    ) {
      return data.code;
    }
  }
  return "error";
};

const ERROR_PREFIXES =
  /^(?:\[Request ID: [^\]]+\]\s*)?(?:Server Error\s*)?(?:Uncaught (?:Convex)?Error:\s*)?/u;
const ERROR_TAIL = /\n\s+(?:at |Called by client)[\s\S]*$/u;
const ERROR_TEXT_MAX = 500;

/** One readable sentence from any thrown value (ConvexError data first). */
export const errorMessage = (error: unknown): string => {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    if (typeof data === "string") {
      return data;
    }
    if (
      data &&
      typeof data === "object" &&
      "message" in data &&
      typeof data.message === "string"
    ) {
      return data.message;
    }
  }
  const raw = error instanceof Error ? error.message : String(error);
  return raw
    .replace(ERROR_PREFIXES, "")
    .replace(ERROR_TAIL, "")
    .trim()
    .slice(0, ERROR_TEXT_MAX);
};

type AnyCtx = QueryCtx | MutationCtx | ActionCtx;

/** The member's effective permissions, or null when they aren't a member. */
export const memberPermissions = async (
  ctx: AnyCtx,
  organizationId: string,
  userId: string
): Promise<PermissionMap | null> => {
  const access = await ctx.runQuery(
    components.betterAuth.workspace.memberAccess,
    { organizationId, userId }
  );
  return access ? effectivePermissions(access.role, access.dynamicRoles) : null;
};

const holds = (permissions: PermissionMap, capability: ToolCapability) =>
  capability === "member" || hasCapability(permissions, capability);

const SURFACE_OF: Record<Actor["kind"], ToolSurface> = {
  user: "mcp",
  orchestrator: "orchestrator",
  worker: "worker",
};

export interface CapabilityCheck {
  approval: ApprovalPolicy;
  capability: ToolCapability;
  surfaces: readonly ToolSurface[];
  /** Whether the call changes anything (writes and actions). */
  write: boolean;
}

const denied = (message: string) => handoffError("forbidden", message);

const capabilityLabel = (capability: ToolCapability) =>
  capability === "member" ? "workspace membership" : `"${capability}"`;

/** A user (web session or API token): capability ∩ token scopes. */
const userScope = async (
  ctx: AnyCtx,
  actor: Extract<Actor, { kind: "user" }>,
  check: CapabilityCheck
): Promise<ToolScope> => {
  const permissions = await memberPermissions(
    ctx,
    actor.organizationId,
    actor.userId
  );
  if (!permissions) {
    throw denied("You're not a member of this workspace.");
  }
  if (!holds(permissions, check.capability)) {
    throw denied(
      `You need ${capabilityLabel(check.capability)} to do that in this workspace.`
    );
  }
  const { scopes } = actor;
  if (scopes) {
    const workspaceScopes = scopes.filter((scope) => scope !== "worker");
    if (workspaceScopes.length === 0) {
      throw denied("This token can only be used by a worker session.");
    }
    if (
      check.write &&
      check.capability !== "member" &&
      !scopes.includes(check.capability)
    ) {
      throw denied(
        `This token doesn't have the ${capabilityLabel(check.capability)} scope.`
      );
    }
    if (check.write && check.capability === "member") {
      throw denied("This token is read-only.");
    }
  }
  return {
    actor,
    organizationId: actor.organizationId,
    userId: actor.userId,
    memberId: actor.userId,
    authorKey: `user:${actor.userId}`,
    authorName: "A member",
  };
};

/**
 * An orchestrator: reads need nothing more here (the `handoff` grant is
 * checked by the adapter, WP3). Writes need `approvedBy`, a member who holds
 * the capability now, unless the adapter marked it `autonomousWrite` and the
 * tool's policy is `approval` (never `always-ask`).
 */
const orchestratorScope = async (
  ctx: AnyCtx,
  actor: Extract<Actor, { kind: "orchestrator" }>,
  check: CapabilityCheck
): Promise<ToolScope> => {
  const agentKey = actor.agentKey ?? "handoff";
  const base = {
    actor,
    organizationId: actor.organizationId,
    authorKey: agentKey,
    authorName: `@${agentKey}`,
  };
  if (!check.write) {
    return { ...base, userId: `agent:${agentKey}` };
  }
  if (actor.approvedBy) {
    const permissions = await memberPermissions(
      ctx,
      actor.organizationId,
      actor.approvedBy
    );
    if (!(permissions && holds(permissions, check.capability))) {
      throw denied(
        `The person who approved this doesn't have ${capabilityLabel(check.capability)}. Ask someone who does.`
      );
    }
    return { ...base, userId: actor.approvedBy, memberId: actor.approvedBy };
  }
  const autonomousOk =
    actor.autonomousWrite === true && check.approval === "approval";
  if (check.approval === "none" || autonomousOk) {
    return { ...base, userId: `agent:${agentKey}` };
  }
  throw denied(
    "This change needs a person's approval first (request it, then call again with the same input)."
  );
};

/**
 * Checks that `actor` may run a tool needing `check.capability` on
 * `check.surfaces`, and returns who is accountable. Throws `forbidden`.
 */
export const requireCapability = async (
  ctx: AnyCtx,
  actor: Actor,
  check: CapabilityCheck
): Promise<ToolScope> => {
  if (!check.surfaces.includes(SURFACE_OF[actor.kind])) {
    throw denied("This tool isn't available here.");
  }
  if (actor.kind === "user") {
    return await userScope(ctx, actor, check);
  }
  if (actor.kind === "orchestrator") {
    return await orchestratorScope(ctx, actor, check);
  }
  // Worker tools (worker.ts, WP4) run for the worker's own session only.
  return {
    actor,
    organizationId: actor.organizationId,
    userId: `agent:${actor.agentKey}`,
    authorKey: actor.agentKey,
    authorName: `@${actor.agentKey}`,
  };
};

/**
 * The per-member `teamWrite` limit for whoever is accountable (the token
 * owner or the approver); autonomous orchestrator writes count per thread.
 */
export const enforceWriteLimit = async (
  ctx: MutationCtx,
  scope: ToolScope
): Promise<void> => {
  const threadKey =
    scope.actor.kind === "user" ? undefined : `thread:${scope.actor.threadId}`;
  const who = scope.memberId ?? threadKey ?? scope.userId;
  const status = await rateLimiter.limit(ctx, "teamWrite", {
    key: `${scope.organizationId}:${who}`,
  });
  if (!status.ok) {
    const seconds = Math.max(1, Math.ceil(status.retryAfter / 1000));
    throw handoffError(
      "rate_limited",
      `Too many changes, retry in ${seconds} s.`
    );
  }
};
