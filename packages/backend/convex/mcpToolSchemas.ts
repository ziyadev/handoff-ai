import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";

// Input schemas (and annotations) of each connection's MCP tools, cached on
// every tools/list (integrationTools.ts) so the orchestrator's MCP bridge
// (orchestratorMcp.ts) can hand them to the model. One row per tool; the
// schema is stored as a JSON string (JSON Schema keys like `$ref` aren't
// valid Convex field names). Sizes are bounded: a schema over
// SCHEMA_MAX_BYTES, or past the per-connection budget, is stored as a
// permissive object schema.

export const SCHEMA_MAX_BYTES = 16_000;
/** Serialized schemas stored per connection before the rest go permissive. */
const CONNECTION_SCHEMA_BUDGET = 2_000_000;
/** Rows per write mutation (and bytes, so arguments stay small). */
const CHUNK_ROWS = 100;
const CHUNK_BYTES = 1_000_000;
const PRUNE_BATCH = 200;
const MAX_CONNECTIONS = 200;

export const PERMISSIVE_SCHEMA = JSON.stringify({
  type: "object",
  additionalProperties: true,
});

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The JSON string stored for a tool's inputSchema: an object schema (`type:
 * "object"` added when missing), or the permissive one when it's absent,
 * unserializable or bigger than `max`.
 */
export const clipSchema = (
  schema: unknown,
  max: number = SCHEMA_MAX_BYTES
): string => {
  if (!isPlainObject(schema)) {
    return PERMISSIVE_SCHEMA;
  }
  let json: string;
  try {
    json = JSON.stringify(
      schema.type === undefined ? { type: "object", ...schema } : schema
    );
  } catch {
    return PERMISSIVE_SCHEMA;
  }
  if (!json || json.length > max) {
    return PERMISSIVE_SCHEMA;
  }
  return json;
};

/** Parses a stored schema; anything unreadable becomes the permissive one. */
export const parseStoredSchema = (json: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(json);
    if (isPlainObject(parsed)) {
      return parsed;
    }
  } catch {
    // Fall through.
  }
  return JSON.parse(PERMISSIVE_SCHEMA) as Record<string, unknown>;
};

/** Longest property description kept in a schema sent to the model. */
export const SCHEMA_DESCRIPTION_MAX = 160;
/** Keys that only document a schema (the server validates the call anyway). */
const DOC_ONLY_KEYS = new Set([
  "$schema",
  "$id",
  "$comment",
  "examples",
  "title",
]);
/** Keys whose object keys are names (properties, definitions), not keywords. */
const NAMED_KEYS = new Set([
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
]);
const WHITESPACE = /\s+/gu;

const clipDescription = (text: string) =>
  text.length > SCHEMA_DESCRIPTION_MAX
    ? `${text.slice(0, SCHEMA_DESCRIPTION_MAX - 1)}…`
    : text;

/** An enum longer than this (serialized) becomes a few examples. */
export const SCHEMA_ENUM_MAX = 400;
const ENUM_EXAMPLES = 6;

/** A long string enum as "e.g. a, b, c" (the server still validates it). */
const enumHint = (values: readonly unknown[]): string =>
  `One of ${values.length} values, e.g. ${values
    .slice(0, ENUM_EXAMPLES)
    .map((value) => JSON.stringify(value))
    .join(", ")}.`;

/** Node-level reductions: long enums, format-implied patterns, no-op bounds. */
const trimKeywords = (
  node: Record<string, unknown>
): Record<string, unknown> => {
  let next = node;
  if (typeof next.description === "string") {
    next = {
      ...next,
      description: clipDescription(
        next.description.replace(WHITESPACE, " ").trim()
      ),
    };
  }
  if (typeof next.format === "string" && typeof next.pattern === "string") {
    const { pattern: _implied, ...rest } = next;
    next = rest;
  }
  if (next.maximum === Number.MAX_SAFE_INTEGER) {
    const { maximum: _unbounded, ...rest } = next;
    next = rest;
  }
  if (
    Array.isArray(next.enum) &&
    JSON.stringify(next.enum).length > SCHEMA_ENUM_MAX
  ) {
    const { enum: values, ...rest } = next;
    const hint = enumHint(values as unknown[]);
    next = {
      ...rest,
      description:
        typeof rest.description === "string"
          ? `${rest.description} ${hint}`
          : hint,
    };
  }
  return next;
};

const isNullSchema = (value: unknown) =>
  isPlainObject(value) &&
  value.type === "null" &&
  Object.keys(value).length === 1;

/**
 * A smaller equivalent of an MCP input schema for the model (sent on every
 * step): drops documentation-only keys and `default: null`, turns optional
 * "X or null" into X (omitting the field means the same), drops a `pattern`
 * its `format` already implies, turns very long enums into examples and
 * clips long descriptions. Types, required fields and limits stay.
 */
export const compactSchema = (schema: unknown): unknown => {
  if (Array.isArray(schema)) {
    return schema.map(compactSchema);
  }
  if (!isPlainObject(schema)) {
    return schema;
  }
  let node: Record<string, unknown> = schema;
  const { anyOf } = node;
  if (Array.isArray(anyOf) && anyOf.length === 2 && anyOf.some(isNullSchema)) {
    const other = anyOf.find((item) => !isNullSchema(item));
    if (isPlainObject(other)) {
      const { anyOf: _nullable, ...rest } = node;
      node = { ...other, ...rest };
    }
  }
  if (
    Array.isArray(node.type) &&
    node.type.length === 2 &&
    node.type.includes("null")
  ) {
    node = { ...node, type: node.type.find((item) => item !== "null") };
  }
  node = trimKeywords(node);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (DOC_ONLY_KEYS.has(key) || (key === "default" && value === null)) {
      continue;
    }
    if (NAMED_KEYS.has(key) && isPlainObject(value)) {
      // Property / definition names are data here, not schema keywords.
      out[key] = Object.fromEntries(
        Object.entries(value).map(([name, item]) => [name, compactSchema(item)])
      );
    } else {
      out[key] = compactSchema(value);
    }
  }
  return out;
};

/** A stored schema (JSON string) compacted for a turn (compactSchema). */
export const compactStoredSchema = (json: string): string =>
  JSON.stringify(compactSchema(parseStoredSchema(json)));

export interface ToolSchemaInput {
  annotations?: { destructiveHint?: boolean; readOnlyHint?: boolean };
  inputSchema?: unknown;
  name: string;
}

const schemaRowValidator = v.object({
  name: v.string(),
  inputSchema: v.string(),
  readOnly: v.optional(v.boolean()),
  destructive: v.optional(v.boolean()),
});
type SchemaRow = typeof schemaRowValidator.type;

/** Rows for a tools/list result, within the per-connection budget. */
export const schemaRows = (tools: readonly ToolSchemaInput[]): SchemaRow[] => {
  let used = 0;
  return tools.map((tool) => {
    let inputSchema = clipSchema(tool.inputSchema);
    if (used + inputSchema.length > CONNECTION_SCHEMA_BUDGET) {
      inputSchema = PERMISSIVE_SCHEMA;
    }
    used += inputSchema.length;
    return {
      name: tool.name,
      inputSchema,
      readOnly: tool.annotations?.readOnlyHint,
      destructive: tool.annotations?.destructiveHint,
    };
  });
};

const chunk = (rows: readonly SchemaRow[]): SchemaRow[][] => {
  const chunks: SchemaRow[][] = [];
  let current: SchemaRow[] = [];
  let bytes = 0;
  for (const row of rows) {
    if (
      current.length >= CHUNK_ROWS ||
      (current.length > 0 && bytes + row.inputSchema.length > CHUNK_BYTES)
    ) {
      chunks.push(current);
      current = [];
      bytes = 0;
    }
    current.push(row);
    bytes += row.inputSchema.length;
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
};

/**
 * Stores the schemas of one tools/list result (upsert by name in chunks,
 * then deletes rows the server no longer lists).
 */
export const saveToolSchemas = async (
  ctx: ActionCtx,
  connectionId: Id<"integrationConnections">,
  tools: readonly ToolSchemaInput[]
) => {
  const fetchedAt = Date.now();
  for (const rows of chunk(schemaRows(tools))) {
    // biome-ignore lint/performance/noAwaitInLoops: bounded chunks, in order.
    await ctx.runMutation(internal.mcpToolSchemas.saveSchemas, {
      connectionId,
      fetchedAt,
      rows,
    });
  }
  await ctx.runMutation(internal.mcpToolSchemas.pruneSchemas, {
    connectionId,
    before: fetchedAt,
  });
};

export const saveSchemas = internalMutation({
  args: {
    connectionId: v.id("integrationConnections"),
    fetchedAt: v.number(),
    rows: v.array(schemaRowValidator),
  },
  returns: v.null(),
  handler: async (ctx, { connectionId, fetchedAt, rows }) => {
    if (!(await ctx.db.get("integrationConnections", connectionId))) {
      return null;
    }
    await Promise.all(
      rows.map(async (row) => {
        const existing = await ctx.db
          .query("integrationToolSchemas")
          .withIndex("by_connectionId_and_name", (q) =>
            q.eq("connectionId", connectionId).eq("name", row.name)
          )
          .first();
        const fields = { connectionId, fetchedAt, ...row };
        if (existing) {
          await ctx.db.replace("integrationToolSchemas", existing._id, fields);
        } else {
          await ctx.db.insert("integrationToolSchemas", fields);
        }
      })
    );
    return null;
  },
});

/** Deletes the connection's rows fetched before `before` (batched, rescheduled). */
export const pruneSchemas = internalMutation({
  args: {
    connectionId: v.id("integrationConnections"),
    before: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await pruneBatch(ctx, args.connectionId, args.before);
    return null;
  },
});

const pruneBatch = async (
  ctx: MutationCtx,
  connectionId: Id<"integrationConnections">,
  before: number
) => {
  let deleted = 0;
  let scanned = 0;
  for await (const row of ctx.db
    .query("integrationToolSchemas")
    .withIndex("by_connectionId_and_name", (q) =>
      q.eq("connectionId", connectionId)
    )) {
    scanned += 1;
    if (row.fetchedAt < before) {
      await ctx.db.delete("integrationToolSchemas", row._id);
      deleted += 1;
    }
    if (deleted >= PRUNE_BATCH || scanned >= PRUNE_BATCH * 5) {
      await ctx.scheduler.runAfter(0, internal.mcpToolSchemas.pruneSchemas, {
        connectionId,
        before,
      });
      return;
    }
  }
};

/** Disconnect / workspace cleanup: removes every schema row of the connection. */
export const deleteToolSchemas = async (
  ctx: MutationCtx,
  connectionId: Id<"integrationConnections">
) => {
  await pruneBatch(ctx, connectionId, Number.MAX_SAFE_INTEGER);
};

export const workspaceConnectionIds = internalQuery({
  args: { organizationId: v.optional(v.string()) },
  returns: v.array(v.id("integrationConnections")),
  handler: async (ctx, { organizationId }) => {
    const rows = organizationId
      ? await ctx.db
          .query("integrationConnections")
          .withIndex("by_organizationId_and_scope_and_integrationId", (q) =>
            q.eq("organizationId", organizationId)
          )
          .take(MAX_CONNECTIONS)
      : await ctx.db.query("integrationConnections").take(MAX_CONNECTIONS);
    return rows.filter((row) => row.health === "healthy").map((row) => row._id);
  },
});

/**
 * Re-reads every healthy connection's tools (and schemas). Ops / backfill:
 * `bunx convex run mcpToolSchemas:refreshAll`.
 */
export const refreshAll = internalAction({
  args: { organizationId: v.optional(v.string()) },
  returns: v.object({ refreshed: v.number(), failed: v.array(v.string()) }),
  handler: async (ctx, { organizationId }) => {
    const ids: Id<"integrationConnections">[] = await ctx.runQuery(
      internal.mcpToolSchemas.workspaceConnectionIds,
      { organizationId }
    );
    const failed: string[] = [];
    let refreshed = 0;
    for (const connectionId of ids) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: one server at a time.
        await ctx.runAction(internal.integrationTools.verifyConnection, {
          connectionId,
        });
        refreshed += 1;
      } catch (error) {
        failed.push(
          `${connectionId}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    return { refreshed, failed };
  },
});
