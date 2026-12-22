import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { LiveHarnessId } from "./harnessProtocol";
import { isLiveHarnessId } from "./harnessProtocol";
import { WORKSPACE_RUN_AS } from "./threadModel";

// Which of the workspace's harness connections can run a session, and which
// harness stands in when a role's own can't. Used by the per-thread role
// resolution (threadRoleOverrides.roleRunFor), the run-as check (runAs.ts)
// and setup.ts. Plain helpers, no Convex function registrations, so
// schema.ts can import them through threadRoleOverrides.ts.

/** Stand-in order when a role's own harness isn't usable. */
export const FALLBACK_ORDER: readonly LiveHarnessId[] = [
  "claude-code",
  "cursor",
  "github-copilot",
];

/** Connection rows read per workspace (one per harness). */
const MAX_CONNECTIONS = 20;

export type ConnectionLike = Pick<
  Doc<"harnessConnections">,
  "needsReconnect" | "scope" | "status"
>;

/** A connection a run may use: connected and not waiting for a reconnect. */
export const isUsableConnection = (
  row: ConnectionLike | null | undefined
): boolean => row?.status === "connected" && row.needsReconnect !== true;

/** The workspace's own connection rows (never a member's), one per harness. */
export const workspaceConnections = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string
): Promise<Doc<"harnessConnections">[]> => {
  const rows = await ctx.db
    .query("harnessConnections")
    .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", WORKSPACE_RUN_AS)
    )
    .take(MAX_CONNECTIONS);
  return rows.filter((row) => row.scope === "workspace");
};

/** The harnesses a run can start on in this workspace now. */
export const usableHarnesses = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string
): Promise<LiveHarnessId[]> =>
  (await workspaceConnections(ctx, organizationId))
    .filter(isUsableConnection)
    .map((row) => row.harnessId)
    .filter(isLiveHarnessId);

/**
 * The harness a run uses: the wanted one when it is usable, else the first
 * usable one in FALLBACK_ORDER, else null (nothing is connected).
 */
export const pickRunnableHarness = (
  wanted: string,
  usable: readonly LiveHarnessId[]
): LiveHarnessId | null =>
  usable.find((id) => id === wanted) ??
  FALLBACK_ORDER.find((id) => usable.includes(id)) ??
  null;
