import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { internalAction } from "./_generated/server";

// CI health of a repository's default branch (repositories.baseHealth):
// `baseHealthFor` reads it, `refresh` re-reads the base head's checks from
// GitHub. Stub: filled in by workstream D1b; today always `unknown`.

export interface BaseHealth {
  failingChecks: string[];
  state: "green" | "red" | "unknown";
}

export const baseHealthFor = async (
  _ctx: QueryCtx,
  _repositoryId: Id<"repositories">
): Promise<BaseHealth> =>
  await Promise.resolve({ state: "unknown", failingChecks: [] });

export const refresh = internalAction({
  args: { repositoryId: v.id("repositories") },
  returns: v.null(),
  handler: async () => await Promise.resolve(null),
});
