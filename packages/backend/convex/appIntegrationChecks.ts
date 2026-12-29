import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import type { AppDefinition } from "./appModel";
import { isLiveIntegration } from "./appModel";
import {
  getIntegrationProvider,
  INTEGRATION_IDS,
} from "./integrationProviders";

// The checks behind live integration sources (appIntegrations.ts), kept
// apart so artifacts.ts can run them when an agent stores an app: which
// connection an app reads with, and whether an app may call a tool.

type Connection = Doc<"integrationConnections">;

/** The connection the viewer's app uses: their own, else the workspace's. */
export const connectionFor = async (
  ctx: QueryCtx,
  viewer: { organizationId: string; userId: string },
  integrationId: string
): Promise<Connection | null> => {
  const personal = await ctx.db
    .query("integrationConnections")
    .withIndex("by_organizationId_and_ownerUserId_and_integrationId", (q) =>
      q
        .eq("organizationId", viewer.organizationId)
        .eq("ownerUserId", viewer.userId)
        .eq("integrationId", integrationId)
    )
    .first();
  if (personal) {
    return personal;
  }
  return await workspaceConnection(ctx, viewer.organizationId, integrationId);
};

const workspaceConnection = async (
  ctx: QueryCtx,
  organizationId: string,
  integrationId: string
): Promise<Connection | null> =>
  await ctx.db
    .query("integrationConnections")
    .withIndex("by_organizationId_and_scope_and_integrationId", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("scope", "workspace")
        .eq("integrationId", integrationId)
    )
    .first();

export const cachedTools = async (
  ctx: QueryCtx,
  connectionId: Id<"integrationConnections">
) =>
  (
    await ctx.db
      .query("integrationToolCache")
      .withIndex("by_connectionId", (q) => q.eq("connectionId", connectionId))
      .first()
  )?.tools ?? null;

/** Why an app may not call this tool (null: it may). */
export const toolRefusal = (
  operation: string,
  providerName: string,
  tools: readonly { name: string; readOnly?: boolean }[],
  disabled: readonly string[]
): string | null => {
  const found = tools.find((tool) => tool.name === operation);
  if (!found) {
    const reads = tools
      .filter((tool) => tool.readOnly === true)
      .slice(0, 12)
      .map((tool) => tool.name);
    return `${providerName} has no tool "${operation}"${reads.length > 0 ? ` (read-only ones: ${reads.join(", ")})` : ""}.`;
  }
  if (found.readOnly !== true) {
    return `"${operation}" can change ${providerName}, and apps only read. Use a read-only tool here, and an ask_agent action for changes (they go through approval).`;
  }
  if (disabled.includes(operation)) {
    return `"${operation}" is turned off for ${providerName} on the Connections page.`;
  }
  return null;
};

// ---- When the agent stores an app ---------------------------------------------------------

/**
 * What's wrong with an app's live integration sources, checked when it is
 * stored: the integration must be one Handoff has, and where the workspace
 * has connected it, the tool must exist and be read-only. Not connected
 * yet is fine: people see "Connect <name>".
 */
export const bindingErrors = async (
  ctx: QueryCtx,
  organizationId: string,
  app: AppDefinition
): Promise<string[]> => {
  const errors: string[] = [];
  for (const [sourceId, source] of Object.entries(app.sources ?? {})) {
    if (!isLiveIntegration(source)) {
      continue;
    }
    const at = `sources.${sourceId}`;
    const provider = getIntegrationProvider(source.integration);
    if (!provider) {
      errors.push(
        `${at}.integration: no integration "${source.integration}" (there are: ${INTEGRATION_IDS.join(", ")})`
      );
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: a few sources, one index read each.
    const connection = await workspaceConnection(
      ctx,
      organizationId,
      source.integration
    );
    const tools = connection ? await cachedTools(ctx, connection._id) : null;
    if (!(connection && tools)) {
      continue;
    }
    const refusal = toolRefusal(source.operation, provider.name, tools, []);
    if (refusal) {
      errors.push(`${at}.operation: ${refusal}`);
    }
  }
  return errors;
};
