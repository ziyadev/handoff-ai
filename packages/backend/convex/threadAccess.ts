import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { isDesktop } from "./harnessFallback";
import type { PermissionMap } from "./permissions";
import { rateLimiter } from "./ratelimits";
import type { PermissionMode } from "./threadModel";
import { threadError } from "./threadModel";
import { requirePermission, resolveActive } from "./workspaces";

// Who may read and change threads and sessions (kept out of threadModel.ts
// so schema.ts doesn't pull in Better Auth). Reads: any member of the active
// workspace. Thread writes (create, messages, approvals, status, links):
// `thread:create`. Driving sessions (messages to a session, hand back, stop):
// `thread:handoff`. Writes are rate limited per member.

const THREAD_CREATE: PermissionMap = { thread: ["create"] };
const THREAD_HANDOFF: PermissionMap = { thread: ["handoff"] };
const AGENT_MANAGE: PermissionMap = { agent: ["manage"] };

export interface ThreadActor {
  organizationId: string;
  userId: string;
}

type LimitName = "sessionDrive" | "threadCreate" | "threadWrite";

/** Any member of the active workspace, or null when there is none. */
export const threadReader = async (
  ctx: QueryCtx | MutationCtx
): Promise<ThreadActor | null> => {
  const current = await resolveActive(ctx);
  if (!current?.access) {
    return null;
  }
  return {
    organizationId: current.access.organization.id,
    userId: current.userId,
  };
};

/**
 * Whether the thread is in the actor's workspace, read from its first entry
 * rather than the thread itself. The thread row changes several times a turn
 * (status, cost, the orchestrator's state) and every query that has read it
 * runs again each time; the first entry never changes. For queries that need
 * nothing else from the thread.
 */
export const ownsThread = async (
  ctx: QueryCtx,
  actor: ThreadActor | null,
  threadId: Id<"threads">
): Promise<boolean> => {
  if (!actor) {
    return false;
  }
  const first = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_at", (q) => q.eq("threadId", threadId))
    .first();
  const row = first ?? (await ctx.db.get("threads", threadId));
  return row?.organizationId === actor.organizationId;
};

const enforce = async (
  ctx: MutationCtx,
  name: LimitName,
  actor: ThreadActor
) => {
  // The desktop app is one person on their own computer: their threads,
  // chats, messages, approvals and session controls are never throttled
  // (the web app's limits guard a shared deployment). Skipping the limiter
  // also skips its bucket: one row per person that every write updated, so
  // a company's agents and chats writing at once failed on it (OCC).
  if (isDesktop()) {
    return;
  }
  const status = await rateLimiter.limit(ctx, name, {
    key: `${actor.organizationId}:${actor.userId}`,
  });
  if (!status.ok) {
    const seconds = Math.max(1, Math.ceil(status.retryAfter / 1000));
    throw threadError(
      "rate_limited",
      `Too many changes. Try again in ${seconds} seconds.`
    );
  }
};

const actorOf = (current: {
  access: { organization: { id: string } };
  userId: string;
}): ThreadActor => ({
  organizationId: current.access.organization.id,
  userId: current.userId,
});

/** `thread:create`, rate limited (`threadWrite` unless another limit is named). */
export const requireThreadWriter = async (
  ctx: MutationCtx,
  limit: "threadCreate" | "threadWrite" = "threadWrite"
): Promise<ThreadActor> => {
  const actor = actorOf(await requirePermission(ctx, THREAD_CREATE));
  await enforce(ctx, limit, actor);
  return actor;
};

/**
 * Setting a thread's permission mode: Never ask mode lifts every
 * approval gate, so it takes the same `agent:manage` that setting an
 * orchestrator's default mode does. Other modes need nothing more.
 */
export const requirePermissionModeSetter = async (
  ctx: MutationCtx,
  mode: PermissionMode | undefined
): Promise<void> => {
  if (mode === "bypassPermissions") {
    await requirePermission(ctx, AGENT_MANAGE);
  }
};

/** `thread:handoff`, rate limited. */
export const requireSessionDriver = async (
  ctx: MutationCtx
): Promise<ThreadActor> => {
  const actor = actorOf(await requirePermission(ctx, THREAD_HANDOFF));
  await enforce(ctx, "sessionDrive", actor);
  return actor;
};

/** A thread of the actor's workspace, or `not_found`. */
export const requireThread = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">,
  organizationId: string
): Promise<Doc<"threads">> => {
  const thread = await ctx.db.get("threads", threadId);
  if (thread?.organizationId !== organizationId) {
    throw threadError("not_found", "Thread not found.");
  }
  return thread;
};

/** A session of the actor's workspace, or `not_found`. */
export const requireSession = async (
  ctx: QueryCtx | MutationCtx,
  sessionId: Id<"sessions">,
  organizationId: string
): Promise<Doc<"sessions">> => {
  const session = await ctx.db.get("sessions", sessionId);
  if (session?.organizationId !== organizationId) {
    throw threadError("not_found", "Session not found.");
  }
  return session;
};
