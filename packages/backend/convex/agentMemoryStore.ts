import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { PromptMemory } from "./agentMemoryModel";
import {
  AGENT_MEMORY_CAP,
  agentMemoryError,
  TEAM_MEMORY_CAP,
} from "./agentMemoryModel";

// The memory tables' reads and the undo of one memory change, kept out of
// agentMemories.ts so agentFiles.ts (the shared undo and the prompt's
// files) can use them without an import cycle.

type Ctx = QueryCtx | MutationCtx;

/** Whose memory a run sees: an agent role (its own + its team's), or a team lead. */
export type MemoryOwner =
  | { kind: "role"; doc: Doc<"agentRoles"> }
  | { kind: "orchestrator"; doc: Doc<"orchestrators"> };

const newestFirst = (a: Doc<"agentMemories">, b: Doc<"agentMemories">) =>
  b.updatedAt - a.updatedAt;

/** An agent role's own live entries, newest first. */
export const roleMemories = async (
  ctx: Ctx,
  roleId: Id<"agentRoles">
): Promise<Doc<"agentMemories">[]> =>
  (
    await ctx.db
      .query("agentMemories")
      .withIndex("by_roleId_and_deletedAt", (q) =>
        q.eq("roleId", roleId).eq("deletedAt", undefined)
      )
      .take(AGENT_MEMORY_CAP)
  )
    .filter((row) => row.scope === "agent")
    .sort(newestFirst);

/** A team's shared live entries, newest first. */
export const teamMemories = async (
  ctx: Ctx,
  teamId: Id<"orchestrators">
): Promise<Doc<"agentMemories">[]> =>
  (
    await ctx.db
      .query("agentMemories")
      .withIndex("by_teamId_and_scope_and_deletedAt", (q) =>
        q.eq("teamId", teamId).eq("scope", "team").eq("deletedAt", undefined)
      )
      .take(TEAM_MEMORY_CAP)
  ).sort(newestFirst);

const teamIdOf = (owner: MemoryOwner): Id<"orchestrators"> =>
  owner.kind === "role" ? owner.doc.orchestratorId : owner.doc._id;

/** Everything an agent sees: its own entries (roles only), then its team's. */
export const visibleMemories = async (
  ctx: Ctx,
  owner: MemoryOwner
): Promise<Doc<"agentMemories">[]> => {
  const [own, team] = await Promise.all([
    owner.kind === "role" ? roleMemories(ctx, owner.doc._id) : [],
    teamMemories(ctx, teamIdOf(owner)),
  ]);
  return [...own, ...team];
};

/** What a run's prompt carries (agentMemoryModel.buildMemoryBlock bounds it). */
export const promptMemories = async (
  ctx: QueryCtx,
  owner: MemoryOwner
): Promise<PromptMemory[]> =>
  (await visibleMemories(ctx, owner)).map((row) => ({
    scope: row.scope,
    text: row.text,
  }));

/** Refuses a new entry past its scope's cap. */
export const checkMemoryCap = async (
  ctx: MutationCtx,
  entry: Pick<Doc<"agentMemories">, "roleId" | "scope" | "teamId">
): Promise<void> => {
  const rows =
    entry.scope === "agent" && entry.roleId
      ? await roleMemories(ctx, entry.roleId)
      : await teamMemories(ctx, entry.teamId);
  const cap = entry.scope === "agent" ? AGENT_MEMORY_CAP : TEAM_MEMORY_CAP;
  if (rows.length >= cap) {
    throw agentMemoryError(
      "limit",
      `Memory is full (${cap} things). Forget something old first.`
    );
  }
};

const CHANGED_SINCE =
  "It was changed again since; undo the newer change first.";

/**
 * Puts one memory change back (agentFiles.undoChange): an added entry is
 * forgotten again, a forgotten one comes back, an edit gets its old text.
 * Refused when the entry changed since.
 */
export const undoMemoryChange = async (
  ctx: MutationCtx,
  change: Pick<Doc<"agentFileChanges">, "after" | "before">,
  memoryId: Id<"agentMemories">,
  by: string
): Promise<void> => {
  const doc = await ctx.db.get("agentMemories", memoryId);
  if (!doc) {
    throw agentMemoryError("not_found", "That memory is gone.");
  }
  const now = Date.now();
  const touch = { updatedBy: by, updatedAt: now, revision: doc.revision + 1 };
  if (change.after === "") {
    if (doc.deletedAt === undefined) {
      throw agentMemoryError("conflict", CHANGED_SINCE);
    }
    await checkMemoryCap(ctx, doc);
    await ctx.db.patch("agentMemories", memoryId, {
      ...touch,
      deletedAt: undefined,
    });
    return;
  }
  if (doc.deletedAt !== undefined || doc.text !== change.after) {
    throw agentMemoryError("conflict", CHANGED_SINCE);
  }
  await ctx.db.patch(
    "agentMemories",
    memoryId,
    change.before === ""
      ? { ...touch, deletedAt: now }
      : { ...touch, text: change.before }
  );
};
