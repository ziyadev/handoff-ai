import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { deleteToolSchemas } from "./mcpToolSchemas";

// Removes a deleted workspace's integration connections and their encrypted
// credentials and tool caches (separate module so workspaces.ts doesn't import integrations.ts).

const MAX_ROWS = 200;
const MAX_CREDENTIAL_ROWS = 10;

const deleteConnection = async (
  ctx: MutationCtx,
  connectionId: Id<"integrationConnections">
) => {
  const credentials = await ctx.db
    .query("integrationCredentials")
    .withIndex("by_connectionId", (q) => q.eq("connectionId", connectionId))
    .take(MAX_CREDENTIAL_ROWS);
  await Promise.all(
    credentials.map((row) => ctx.db.delete("integrationCredentials", row._id))
  );
  const cache = await ctx.db
    .query("integrationToolCache")
    .withIndex("by_connectionId", (q) => q.eq("connectionId", connectionId))
    .first();
  if (cache) {
    await ctx.db.delete("integrationToolCache", cache._id);
  }
  await deleteToolSchemas(ctx, connectionId);
  await ctx.db.delete("integrationConnections", connectionId);
};

export const deleteWorkspaceIntegrations = async (
  ctx: MutationCtx,
  organizationId: string
) => {
  const connections = await ctx.db
    .query("integrationConnections")
    .withIndex("by_organizationId_and_scope_and_integrationId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_ROWS);
  await Promise.all(
    connections.map((connection) => deleteConnection(ctx, connection._id))
  );
};
