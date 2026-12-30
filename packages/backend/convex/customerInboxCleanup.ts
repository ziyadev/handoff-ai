import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { INBOX_PROVIDERS, MAX_INBOX_CONNECTIONS } from "./customerInboxModel";

// Removing customer inbox accounts (a disconnect, or the workspace going).
// Kept apart from customerInbox.ts so workspaces.ts can call it without an
// import cycle.

/** Credentials and the account go now; its conversations in batches after. */
export const removeCustomerConnection = async (
  ctx: MutationCtx,
  connectionId: Id<"customerConnections">
): Promise<void> => {
  const secrets = await ctx.db
    .query("customerSecrets")
    .withIndex("by_connectionId", (q) => q.eq("connectionId", connectionId))
    .take(5);
  for (const row of secrets) {
    // biome-ignore lint/performance/noAwaitInLoops: one row per connection.
    await ctx.db.delete("customerSecrets", row._id);
  }
  await ctx.db.delete("customerConnections", connectionId);
  await ctx.scheduler.runAfter(0, internal.customerInbox.purge, {
    connectionId,
  });
};

/** Workspace deletion (workspaces.deleteWorkspaceData): every account in it. */
export const deleteWorkspaceCustomerInbox = async (
  ctx: MutationCtx,
  organizationId: string
): Promise<void> => {
  const connections = await ctx.db
    .query("customerConnections")
    .withIndex("by_organizationId_and_provider", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_INBOX_CONNECTIONS * INBOX_PROVIDERS.length);
  for (const connection of connections) {
    // biome-ignore lint/performance/noAwaitInLoops: at most a few dozen accounts.
    await removeCustomerConnection(ctx, connection._id);
  }
};
