import { components } from "./_generated/api";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";

/**
 * The signed-in account while its session exists and is unexpired, else
 * null: the check of Better Auth's `safeGetAuthUser`, read straight from its
 * tables. Importing `auth.ts` for it would bring Better Auth, its plugins
 * and the mailer (about 2 MB) into every function that checks a permission
 * or resolves the workspace, and they are loaded again on each run.
 */
export const currentAuthUser = async (
  ctx: ActionCtx | MutationCtx | QueryCtx
) => {
  const identity = await ctx.auth.getUserIdentity();
  return identity
    ? await ctx.runQuery(components.betterAuth.workspace.sessionUser, {
        sessionId: String(identity.sessionId),
        userId: identity.subject,
      })
    : null;
};
