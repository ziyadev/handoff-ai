import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { pickRunnableHarness, usableHarnesses } from "./harnessFallback";
import {
  HARNESS_DEFAULT_MODEL,
  harnessLabel,
  harnessModels,
  isHarnessModel,
} from "./harnessModels";
import { isLiveHarnessId, liveHarnessIdValidator } from "./harnessProtocol";
import { teamError } from "./teamModel";

// Per-thread worker overrides (docs/handoff-mcp-design.md, "Thread worker
// overrides"): "run fixer on Opus in this thread" changes how the role runs
// in one thread only. The workspace role (agentRoles) stays as it is; editing
// it is `roles_update`. `delegate` reads `roleRunFor` to pick the harness and
// model of a new run. Pure helpers over the table (no Convex function
// registrations), so schema.ts can import the fields.

export const threadRoleOverrideFields = {
  organizationId: v.string(),
  threadId: v.id("threads"),
  roleId: v.id("agentRoles"),
  harnessId: liveHarnessIdValidator,
  modelId: v.string(),
  /** Who set it: an agent key ("handoff") or `user:<userId>`. */
  setByKey: v.string(),
  updatedAt: v.number(),
};

/** Overrides per thread (one per role; a thread has few roles). */
const MAX_OVERRIDES_PER_THREAD = 50;

export const threadRoleOverride = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">,
  roleId: Id<"agentRoles">
): Promise<Doc<"threadRoleOverrides"> | null> =>
  await ctx.db
    .query("threadRoleOverrides")
    .withIndex("by_threadId_and_roleId", (q) =>
      q.eq("threadId", threadId).eq("roleId", roleId)
    )
    .first();

export const threadRoleOverrides = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">
): Promise<Doc<"threadRoleOverrides">[]> =>
  await ctx.db
    .query("threadRoleOverrides")
    .withIndex("by_threadId_and_roleId", (q) => q.eq("threadId", threadId))
    .take(MAX_OVERRIDES_PER_THREAD);

export interface RoleRun {
  /**
   * The role's own harness, when it isn't connected and the run moved to
   * one that is (`harnessId`).
   */
  fallbackFrom?: string;
  harnessId: string;
  modelId: string;
  /** True when this thread overrides the role's harness/model. */
  overridden: boolean;
}

/**
 * The harness and model a new run of `role` uses in this thread. The
 * thread's override wins as it is: someone picked that harness. Otherwise the role's
 * own harness, or, when the workspace has no usable connection for it,
 * another connected one on its default model (`fallbackFrom`). With nothing
 * connected it stays the role's own, and the run blocks.
 */
export const roleRunFor = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">,
  role: Doc<"agentRoles">
): Promise<RoleRun> => {
  const override = await threadRoleOverride(ctx, threadId, role._id);
  if (override) {
    return {
      harnessId: override.harnessId,
      modelId: override.modelId,
      overridden: true,
    };
  }
  const harnessId = pickRunnableHarness(
    role.harnessId,
    await usableHarnesses(ctx, role.organizationId)
  );
  if (harnessId === null || harnessId === role.harnessId) {
    return {
      harnessId: role.harnessId,
      modelId: role.modelId,
      overridden: false,
    };
  }
  return {
    harnessId,
    modelId: HARNESS_DEFAULT_MODEL,
    overridden: false,
    fallbackFrom: role.harnessId,
  };
};

/**
 * Resolves a requested harness/model against what the role runs in this
 * thread now. A new harness keeps the current model when it can run it,
 * else the harness default (same rule as the orchestrator's update_role).
 */
export const resolveRoleRun = (
  current: { harnessId: string; modelId: string },
  wanted: { harnessId?: string; modelId?: string }
): { harnessId: string; modelId: string } => {
  const harnessId = wanted.harnessId?.trim() || current.harnessId;
  if (!isLiveHarnessId(harnessId)) {
    throw teamError(
      "invalid",
      `"${harnessId}" isn't a harness. Use claude-code, github-copilot, cursor, codex, antigravity or gemini-cli.`
    );
  }
  const requested = wanted.modelId?.trim();
  if (requested) {
    if (!isHarnessModel(harnessId, requested)) {
      throw teamError(
        "invalid",
        `${harnessLabel(harnessId)} can't run "${requested}". Pick one of: ${harnessModels(
          harnessId
        )
          .map((entry) => entry.id)
          .join(", ")}.`
      );
    }
    return { harnessId, modelId: requested };
  }
  const modelId = isHarnessModel(harnessId, current.modelId)
    ? current.modelId
    : HARNESS_DEFAULT_MODEL;
  return { harnessId, modelId };
};

/**
 * What a role runs in the thread after a change: `current` is what it runs
 * there now (roleRunFor). Going back to the role's own harness from another
 * one brings the role's own model with it.
 */
export const nextRoleRun = (
  role: Pick<Doc<"agentRoles">, "harnessId" | "modelId">,
  current: { harnessId: string; modelId: string },
  wanted: { harnessId?: string; modelId?: string }
): { harnessId: string; modelId: string } => {
  const backToOwn =
    wanted.harnessId?.trim() === role.harnessId &&
    current.harnessId !== role.harnessId;
  return resolveRoleRun(backToOwn ? role : current, wanted);
};

/**
 * Sets the thread's override for a role. Returns what the role now runs in
 * the thread. A harness asked for by name is always stored, also the role's
 * own: it pins the role to that vendor, so no fallback moves it. Only
 * `clearThreadRoleOverride` takes an override away. Callers post any
 * timeline event and check access.
 */
export const setThreadRoleOverride = async (
  ctx: MutationCtx,
  input: {
    harnessId?: string;
    modelId?: string;
    role: Doc<"agentRoles">;
    setByKey: string;
    thread: Doc<"threads">;
  }
): Promise<RoleRun & { changed: boolean }> => {
  const { role, thread } = input;
  const existing = await threadRoleOverride(ctx, thread._id, role._id);
  // Resolved against what runs now, so a model alone fits a stand-in harness.
  const current = await roleRunFor(ctx, thread._id, role);
  const next = nextRoleRun(role, current, input);
  const pins = Boolean(input.harnessId?.trim());
  const changed =
    next.harnessId !== current.harnessId ||
    next.modelId !== current.modelId ||
    (pins && !existing);
  const matchesRole =
    next.harnessId === role.harnessId && next.modelId === role.modelId;
  if (matchesRole && !(pins || existing)) {
    return { ...next, overridden: false, changed };
  }
  if (!isLiveHarnessId(next.harnessId)) {
    throw teamError("invalid", "Pick a harness that can run.");
  }
  const fields = {
    harnessId: next.harnessId,
    modelId: next.modelId,
    setByKey: input.setByKey,
    updatedAt: Date.now(),
  };
  if (existing) {
    await ctx.db.patch("threadRoleOverrides", existing._id, fields);
  } else {
    await ctx.db.insert("threadRoleOverrides", {
      ...fields,
      organizationId: thread.organizationId,
      threadId: thread._id,
      roleId: role._id,
    });
  }
  return { ...next, overridden: true, changed };
};

/** Removes the thread's override for a role (false when there was none). */
export const clearThreadRoleOverride = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  roleId: Id<"agentRoles">
): Promise<boolean> => {
  const existing = await threadRoleOverride(ctx, threadId, roleId);
  if (!existing) {
    return false;
  }
  await ctx.db.delete("threadRoleOverrides", existing._id);
  return true;
};
