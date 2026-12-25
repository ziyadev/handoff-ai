import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { env } from "./_generated/server";
import type { LiveHarnessId } from "./harnessProtocol";
import { isDesktopOnlyHarnessId, isLiveHarnessId } from "./harnessProtocol";
import { WORKSPACE_RUN_AS } from "./threadModel";

// Which of the workspace's harness connections can run a session, and which
// harness stands in when a role's own can't. Used by the per-thread role
// resolution (threadRoleOverrides.roleRunFor), the run-as check (runAs.ts)
// and setup.ts. Plain helpers, no Convex function registrations, so
// schema.ts can import them through threadRoleOverrides.ts.

/**
 * The desktop app's bundled deployment (docs/desktop-local-design.md): runs
 * use the harness logins on the user's computer, not connections made in
 * Handoff, and Codex can run.
 */
export const isDesktop = (): boolean => env.HANDOFF_DESKTOP === "1";

/** A harness a run can use on this deployment (Codex, Google: desktop only). */
export const isRunnableHarnessId = (id: string): id is LiveHarnessId =>
  isLiveHarnessId(id) && (!isDesktopOnlyHarnessId(id) || isDesktop());

/** Stand-in order when a role's own harness isn't usable. */
export const FALLBACK_ORDER: readonly LiveHarnessId[] = [
  "claude-code",
  "codex",
  "cursor",
  "github-copilot",
  "antigravity",
  "gemini-cli",
];

/** Connection rows read per workspace (one per harness). */
const MAX_CONNECTIONS = 20;

export type ConnectionLike = Pick<
  Doc<"harnessConnections">,
  "needsReconnect" | "scope" | "status"
> &
  Partial<Pick<Doc<"harnessConnections">, "harnessId">>;

/**
 * A connection a run may use: connected, not waiting for a reconnect, and
 * of a harness that can run here (an old Codex row can't in the cloud).
 */
export const isUsableConnection = (
  row: ConnectionLike | null | undefined
): boolean =>
  row?.status === "connected" &&
  row.needsReconnect !== true &&
  (row.harnessId === undefined || isRunnableHarnessId(row.harnessId));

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
    .filter(isRunnableHarnessId);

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
