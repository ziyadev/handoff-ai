import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { action, internalQuery } from "./_generated/server";
import { appOfContent } from "./appContent";
import type { Row } from "./appData";
import { integrationData, integrationRows } from "./appData";
import {
  cachedTools,
  connectionFor,
  toolRefusal,
} from "./appIntegrationChecks";
import type { AppDefinition, IntegrationSource } from "./appModel";
import { isLiveIntegration } from "./appModel";
import { latestContent, viewable } from "./artifacts";
import { getIntegrationProvider } from "./integrationProviders";
import {
  callWithToken,
  clipText,
  MCP_CALL_TIMEOUT_MS,
  McpTimeoutError,
  scrubSecrets,
} from "./orchestratorMcp";

// Live integration sources (appModel `integration` with an `operation`):
// an app reads a connected integration's read-only MCP tool with the
// viewer's own connection (their personal one, else the workspace's), the
// same connections and tokens agents use (integrations.ts,
// orchestratorMcp.ts). Nothing here can change the integration:
// - the tool must be one the server marks read-only (readOnlyHint) and not
//   turned off for the connection; anything else is refused, here and when
//   the agent stores the app (bindingErrors);
// - changes go through an ask_agent action, so they meet the agent's own
//   approval flow.
// No connection (or an expired one) is an answer, not an error: the app
// shows "Connect <name>".

const MESSAGE_MAX = 300;

const cellValidator = v.union(v.string(), v.number(), v.boolean(), v.null());

const resultValidator = v.union(
  v.object({
    status: v.literal("ok"),
    rows: v.array(v.record(v.string(), cellValidator)),
    total: v.number(),
    fetchedAt: v.number(),
  }),
  v.object({
    status: v.literal("not_connected"),
    integration: v.string(),
    name: v.string(),
  }),
  v.object({
    status: v.literal("expired"),
    integration: v.string(),
    name: v.string(),
  }),
  v.object({
    status: v.literal("refused"),
    integration: v.string(),
    name: v.string(),
    message: v.string(),
  }),
  v.object({
    status: v.literal("error"),
    integration: v.string(),
    name: v.string(),
    message: v.string(),
  })
);
export type IntegrationSourceResult = typeof resultValidator.type;

const bindingValidator = v.union(
  v.object({ status: v.literal("gone") }),
  v.object({ status: v.literal("invalid"), message: v.string() }),
  v.object({
    status: v.union(v.literal("not_connected"), v.literal("expired")),
    integration: v.string(),
    name: v.string(),
  }),
  v.object({
    status: v.literal("refused"),
    integration: v.string(),
    name: v.string(),
    message: v.string(),
  }),
  v.object({
    status: v.literal("ready"),
    integration: v.string(),
    name: v.string(),
    connectionId: v.id("integrationConnections"),
    /** The source (JSON): operation, params, rows path, fields. */
    source: v.string(),
  })
);
type Binding = typeof bindingValidator.type;

const definitionOf = async (
  ctx: QueryCtx,
  artifact: Doc<"artifacts">
): Promise<AppDefinition | null> => {
  const read = appOfContent(await latestContent(ctx, artifact), artifact.title);
  return read.ok ? read.app : null;
};

/** What a live source reads now, for the viewer: a connection to call, or why not. */
export const binding = internalQuery({
  args: { artifactId: v.id("artifacts"), sourceId: v.string() },
  returns: bindingValidator,
  handler: async (ctx, args): Promise<Binding> => {
    const found = await viewable(ctx, args.artifactId);
    if (!found) {
      return { status: "gone" };
    }
    const app = await definitionOf(ctx, found.artifact);
    const source = app?.sources?.[args.sourceId];
    if (!isLiveIntegration(source)) {
      return {
        status: "invalid",
        message: `This app has no live integration source "${args.sourceId}".`,
      };
    }
    const { integration } = source;
    const provider = getIntegrationProvider(integration);
    if (!provider) {
      return {
        status: "invalid",
        message: `Handoff has no integration "${integration}".`,
      };
    }
    const { name } = provider;
    const connection = await connectionFor(ctx, found.viewer, integration);
    if (!connection) {
      return { status: "not_connected", integration, name };
    }
    if (connection.health !== "healthy") {
      return { status: "expired", integration, name };
    }
    const tools = await cachedTools(ctx, connection._id);
    if (!tools) {
      return {
        status: "refused",
        integration,
        name,
        message: `Handoff is still reading ${name}'s tools. Try again in a moment.`,
      };
    }
    const refusal = toolRefusal(
      source.operation,
      name,
      tools,
      connection.disabledTools
    );
    if (refusal) {
      return { status: "refused", integration, name, message: refusal };
    }
    return {
      status: "ready",
      integration,
      name,
      connectionId: connection._id,
      source: JSON.stringify(source),
    };
  },
});

const failure = (
  target: { integration: string; name: string },
  message: string
): IntegrationSourceResult => ({
  status: "error",
  integration: target.integration,
  name: target.name,
  message: clipText(scrubSecrets(message, []), MESSAGE_MAX),
});

const errorText = (error: unknown, name: string): string => {
  if (error instanceof McpTimeoutError) {
    return `${name} didn't answer in ${MCP_CALL_TIMEOUT_MS / 1000}s.`;
  }
  if (error instanceof ConvexError && typeof error.data === "string") {
    return error.data;
  }
  return error instanceof Error && error.message
    ? error.message
    : `Couldn't read ${name}.`;
};

/**
 * One live integration source's rows, read now with the viewer's
 * connection. The web app calls it when the app opens, at the source's
 * refresh_seconds and on Refresh.
 */
export const integrationSource = action({
  args: { artifactId: v.id("artifacts"), sourceId: v.string() },
  returns: resultValidator,
  handler: async (ctx, args): Promise<IntegrationSourceResult> => {
    const target: Binding = await ctx.runQuery(
      internal.appIntegrations.binding,
      args
    );
    if (target.status === "gone") {
      throw new ConvexError("That app is gone.");
    }
    if (target.status === "invalid") {
      throw new ConvexError(target.message);
    }
    if (target.status !== "ready") {
      return target;
    }
    const source = JSON.parse(target.source) as IntegrationSource & {
      operation: string;
    };
    let answer: { isError: boolean; structured?: unknown; text: string };
    try {
      const outcome = await callWithToken(
        ctx,
        {
          connectionId: target.connectionId,
          integrationId: target.integration,
          name: source.operation,
          providerName: target.name,
        },
        source.params ?? {}
      );
      answer = {
        isError: outcome.isError,
        text: scrubSecrets(outcome.text, [outcome.token]),
        ...(outcome.structured === undefined
          ? {}
          : { structured: outcome.structured }),
      };
    } catch (error) {
      // A rejected grant is marked on the connection: say "Reconnect".
      const again: Binding = await ctx.runQuery(
        internal.appIntegrations.binding,
        args
      );
      if (again.status === "expired" || again.status === "not_connected") {
        return again;
      }
      return failure(target, errorText(error, target.name));
    }
    await ctx.runMutation(internal.orchestratorMcp.markUsed, {
      connectionId: target.connectionId,
    });
    if (answer.isError) {
      return failure(
        target,
        `${target.name}: ${answer.text || "the tool failed."}`
      );
    }
    const data = integrationData(answer);
    if (!data.ok) {
      return failure(target, `${target.name} ${data.error}`);
    }
    const read = integrationRows(source, data.data);
    if (!read.ok) {
      return failure(target, read.error);
    }
    return {
      status: "ok",
      rows: read.rows satisfies Row[],
      total: read.total,
      fetchedAt: Date.now(),
    };
  },
});
