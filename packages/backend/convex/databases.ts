import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, QueryCtx } from "./_generated/server";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { appOfContent } from "./appContent";
import type { Row } from "./appData";
import { databaseRows } from "./appData";
import type { AppDefinition, DatabaseSource } from "./appModel";
import {
  DATABASE_REFRESH_MAX,
  DATABASE_REFRESH_MIN,
  DATABASE_ROWS_MAX,
} from "./appModel";
import { latestContent, requireViewable, viewable } from "./artifacts";
import type { DatabaseErrorCode, DatabaseKind } from "./databaseModel";
import {
  DATABASE_KEY,
  DATABASE_KIND_LABELS,
  databaseErrorCodeValidator,
  databaseKindValidator,
} from "./databaseModel";
import { isDesktop } from "./harnessFallback";
import {
  attemptErrorOf,
  databaseRequest,
  workerConfigured,
} from "./harnessWorker";
import { wakeOrchestrator } from "./orchestratorWake";
import { threadReader } from "./threadAccess";

// Databases on the person's computer that apps read (appModel `database`
// sources; docs/apps.md "Local databases"). Everything runs on the desktop
// runtime (packages/runtime src/local/databases), which keeps the
// connection details encrypted and reads read-only at every layer: a real
// SQL parser allows one SELECT, the session is read-only, each query has a
// row limit and a timeout, and answers are cached for the refresh interval.
// Here: the Connect card's list (no secrets), connect and forget, reads for
// apps and the agent's tools (list_databases, read_database_schema,
// query_database). Passwords pass through `connect` to the runtime and are
// never stored or logged in Convex, and no agent tool ever sees them.

const LABEL_MAX = 80;
const FIELD_MAX = 500;
const MESSAGE_MAX = 400;
/** Rows the agent's query_database shows at most. */
export const AGENT_ROWS_MAX = 50;
const AGENT_TABLES_MAX = 60;

const connectionView = v.object({
  _id: v.id("databaseConnections"),
  key: v.string(),
  label: v.string(),
  kind: databaseKindValidator,
  host: v.optional(v.string()),
  port: v.optional(v.number()),
  database: v.optional(v.string()),
  user: v.optional(v.string()),
  file: v.optional(v.string()),
  version: v.optional(v.string()),
  canWrite: v.optional(v.boolean()),
  connectedAt: v.number(),
});
export type DatabaseConnectionView = typeof connectionView.type;

const viewOf = (row: Doc<"databaseConnections">): DatabaseConnectionView => ({
  _id: row._id,
  key: row.key,
  label: row.label,
  kind: row.kind,
  connectedAt: row.connectedAt,
  ...(row.host === undefined ? {} : { host: row.host }),
  ...(row.port === undefined ? {} : { port: row.port }),
  ...(row.database === undefined ? {} : { database: row.database }),
  ...(row.user === undefined ? {} : { user: row.user }),
  ...(row.file === undefined ? {} : { file: row.file }),
  ...(row.version === undefined ? {} : { version: row.version }),
  ...(row.canWrite === undefined ? {} : { canWrite: row.canWrite }),
});

const byKey = (ctx: QueryCtx, organizationId: string, key: string) =>
  ctx.db
    .query("databaseConnections")
    .withIndex("by_organizationId_and_key", (q) =>
      q.eq("organizationId", organizationId).eq("key", key)
    )
    .unique();

const onDesktop = (): boolean => isDesktop() && workerConfigured();

const clip = (text: string, max = MESSAGE_MAX): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

const ELSEWHERE =
  "Databases on a computer are read by the Handoff desktop app on that computer. Open Handoff there.";

// ---- The Connect card ----------------------------------------------------------------------

/** The workspace's connected databases (what the card shows; no secrets). */
export const list = query({
  args: {},
  returns: v.array(connectionView),
  handler: async (ctx) => {
    const viewer = await threadReader(ctx);
    if (!viewer) {
      return [];
    }
    const rows = await ctx.db
      .query("databaseConnections")
      .withIndex("by_organizationId_and_key", (q) =>
        q.eq("organizationId", viewer.organizationId)
      )
      .take(50);
    return rows.map(viewOf);
  },
});

export const viewerOf = internalQuery({
  args: {},
  returns: v.union(
    v.null(),
    v.object({ organizationId: v.string(), userId: v.string() })
  ),
  handler: async (ctx) => await threadReader(ctx),
});

const detailsValidator = {
  key: v.string(),
  label: v.string(),
  kind: databaseKindValidator,
  host: v.optional(v.string()),
  port: v.optional(v.number()),
  database: v.optional(v.string()),
  user: v.optional(v.string()),
  file: v.optional(v.string()),
};

/** Makes or reuses the row a connect writes to (the runtime keeps its details by this id). */
export const reserve = internalMutation({
  args: { organizationId: v.string(), userId: v.string(), ...detailsValidator },
  returns: v.object({
    id: v.id("databaseConnections"),
    created: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const found = await byKey(ctx, args.organizationId, args.key);
    if (found) {
      return { id: found._id, created: false };
    }
    const id = await ctx.db.insert("databaseConnections", {
      organizationId: args.organizationId,
      key: args.key,
      label: args.label,
      kind: args.kind,
      connectedBy: args.userId,
      connectedAt: Date.now(),
    });
    return { id, created: true };
  },
});

export const saved = internalMutation({
  args: {
    id: v.id("databaseConnections"),
    userId: v.string(),
    version: v.string(),
    canWrite: v.union(v.boolean(), v.null()),
    ...detailsValidator,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.replace("databaseConnections", args.id, {
      organizationId:
        (await ctx.db.get("databaseConnections", args.id))?.organizationId ??
        "",
      key: args.key,
      label: args.label,
      kind: args.kind,
      connectedBy: args.userId,
      connectedAt: Date.now(),
      version: clip(args.version, LABEL_MAX),
      ...(args.canWrite === null ? {} : { canWrite: args.canWrite }),
      ...(args.host ? { host: args.host } : {}),
      ...(args.port ? { port: args.port } : {}),
      ...(args.database ? { database: args.database } : {}),
      ...(args.user ? { user: args.user } : {}),
      ...(args.file ? { file: args.file } : {}),
    });
    return null;
  },
});

export const dropRow = internalMutation({
  args: { id: v.id("databaseConnections"), organizationId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("databaseConnections", args.id);
    if (row?.organizationId === args.organizationId) {
      await ctx.db.delete("databaseConnections", args.id);
    }
    return null;
  },
});

/** After a connect from an app: wake the agent that made it to finish the app. */
export const wakeAppAgent = internalMutation({
  args: { artifactId: v.id("artifacts"), key: v.string(), label: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const found = await viewable(ctx, args.artifactId);
    if (!found) {
      return null;
    }
    await wakeOrchestrator(ctx, found.artifact.threadId, {
      kind: "app-action",
      text: [
        `The person connected the database "${args.key}" (${args.label}) to the app "${found.artifact.title}" (app_id ${found.artifact._id}).`,
        "Look at it with read_database_schema, try your queries with query_database, then finish the app with update_app: database sources with those queries, and charts, stats and tables that read them.",
      ].join("\n"),
    });
    return null;
  },
});

const connectResult = v.union(
  v.object({
    ok: v.literal(true),
    version: v.string(),
    canWrite: v.union(v.boolean(), v.null()),
  }),
  v.object({
    ok: v.literal(false),
    code: databaseErrorCodeValidator,
    message: v.string(),
  })
);

const textOf = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, FIELD_MAX) : undefined;
};

const codeOf = (raw: unknown): DatabaseErrorCode => {
  const codes: readonly string[] = [
    "auth",
    "failed",
    "missing",
    "refused",
    "schema",
    "timeout",
    "unreachable",
  ];
  return typeof raw === "string" && codes.includes(raw)
    ? (raw as DatabaseErrorCode)
    : "failed";
};

type Details = ReturnType<typeof detailsOf>;

const detailsOf = (args: {
  database?: string;
  file?: string;
  host?: string;
  key: string;
  kind: DatabaseKind;
  label: string;
  port?: number;
  user?: string;
}) => ({
  key: args.key,
  label: textOf(args.label)?.slice(0, LABEL_MAX) ?? args.key,
  kind: args.kind,
  host: textOf(args.host),
  port: args.port,
  database: textOf(args.database),
  user: textOf(args.user),
  file: textOf(args.file),
});

/** Tries the details on this computer; the runtime keeps them encrypted by `id`. */
const runtimeConnect = async (
  id: Id<"databaseConnections">,
  organizationId: string,
  details: Details & { password?: string; ssl?: boolean }
): Promise<Record<string, unknown>> => {
  const config: Record<string, unknown> = { kind: details.kind };
  for (const name of [
    "host",
    "port",
    "database",
    "user",
    "file",
    "password",
  ] as const) {
    if (details[name]) {
      config[name] = details[name];
    }
  }
  if (details.ssl) {
    config.ssl = true;
  }
  try {
    return await databaseRequest("connect", {
      id,
      orgId: organizationId,
      config,
    });
  } catch (error) {
    return {
      ok: false,
      code: "failed",
      message: attemptErrorOf(error).message,
    };
  }
};

/**
 * Tries the details on this computer and keeps them there (encrypted); the
 * workspace sees the label, kind and host. From an app's Connect card
 * (`artifactId`), the agent that made the app is woken to finish it.
 */
export const connect = action({
  args: {
    ...detailsValidator,
    password: v.optional(v.string()),
    ssl: v.optional(v.boolean()),
    artifactId: v.optional(v.id("artifacts")),
  },
  returns: connectResult,
  handler: async (ctx, args) => {
    const viewer = await ctx.runQuery(internal.databases.viewerOf, {});
    if (!viewer) {
      throw new ConvexError("Sign in to connect a database.");
    }
    if (!DATABASE_KEY.test(args.key)) {
      throw new ConvexError(
        "The database's key is lowercase letters, digits and _."
      );
    }
    if (!onDesktop()) {
      return {
        ok: false as const,
        code: "elsewhere" as const,
        message: ELSEWHERE,
      };
    }
    const details = detailsOf(args);
    if (details.kind === "sqlite" && !details.file) {
      return {
        ok: false as const,
        code: "failed" as const,
        message: "Give the SQLite file's full path.",
      };
    }
    const reserved = await ctx.runMutation(internal.databases.reserve, {
      ...viewer,
      ...details,
    });
    const answer = await runtimeConnect(reserved.id, viewer.organizationId, {
      ...details,
      password: args.password,
      ssl: args.ssl,
    });
    if (answer.ok !== true) {
      if (reserved.created) {
        await ctx.runMutation(internal.databases.dropRow, {
          id: reserved.id,
          organizationId: viewer.organizationId,
        });
      }
      return {
        ok: false as const,
        code: codeOf(answer.code),
        message: clip(String(answer.message ?? "That didn't work.")),
      };
    }
    const info = (answer.info ?? {}) as {
      canWrite?: unknown;
      version?: unknown;
    };
    const canWrite = typeof info.canWrite === "boolean" ? info.canWrite : null;
    const version = String(info.version ?? DATABASE_KIND_LABELS[details.kind]);
    await ctx.runMutation(internal.databases.saved, {
      id: reserved.id,
      userId: viewer.userId,
      version,
      canWrite,
      ...details,
    });
    if (args.artifactId) {
      await ctx.runMutation(internal.databases.wakeAppAgent, {
        artifactId: args.artifactId,
        key: details.key,
        label: details.label,
      });
    }
    return { ok: true as const, version, canWrite };
  },
});

export const rowOf = internalQuery({
  args: { id: v.id("databaseConnections"), organizationId: v.string() },
  returns: v.union(v.null(), connectionView),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("databaseConnections", args.id);
    return row?.organizationId === args.organizationId ? viewOf(row) : null;
  },
});

/** Forgets a database: this computer drops its details; apps show Connect again. */
export const forget = action({
  args: { id: v.id("databaseConnections") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const viewer = await ctx.runQuery(internal.databases.viewerOf, {});
    if (!viewer) {
      throw new ConvexError("Sign in first.");
    }
    const row = await ctx.runQuery(internal.databases.rowOf, {
      id: args.id,
      organizationId: viewer.organizationId,
    });
    if (!row) {
      return null;
    }
    if (onDesktop()) {
      await databaseRequest("forget", { id: args.id }).catch(() => undefined);
    }
    await ctx.runMutation(internal.databases.dropRow, {
      id: args.id,
      organizationId: viewer.organizationId,
    });
    return null;
  },
});

/** Databases listening on this computer's usual ports (nothing is read from them). */
export const discover = action({
  args: {},
  returns: v.array(
    v.object({
      kind: databaseKindValidator,
      host: v.string(),
      port: v.number(),
    })
  ),
  handler: async (ctx) => {
    const viewer = await ctx.runQuery(internal.databases.viewerOf, {});
    if (!(viewer && onDesktop())) {
      return [];
    }
    try {
      const answer = await databaseRequest("discover");
      const found = Array.isArray(answer.found) ? answer.found : [];
      return found.flatMap((raw: unknown) => {
        const item = raw as { host?: unknown; kind?: unknown; port?: unknown };
        return typeof item.port === "number" &&
          typeof item.kind === "string" &&
          item.kind in DATABASE_KIND_LABELS
          ? [
              {
                kind: item.kind as DatabaseKind,
                host: String(item.host ?? "localhost"),
                port: item.port,
              },
            ]
          : [];
      });
    } catch {
      return [];
    }
  },
});

// ---- How often an app reads again ------------------------------------------------------------

export const refreshSetting = query({
  args: { artifactId: v.id("artifacts") },
  returns: v.union(v.null(), v.number()),
  handler: async (ctx, args) => {
    if (!(await viewable(ctx, args.artifactId))) {
      return null;
    }
    const row = await ctx.db
      .query("appDataSettings")
      .withIndex("by_artifactId", (q) => q.eq("artifactId", args.artifactId))
      .unique();
    return row?.refreshSeconds ?? null;
  },
});

/** The person's own refresh interval for an app's database sources (null: the app's). */
export const setRefresh = mutation({
  args: {
    artifactId: v.id("artifacts"),
    seconds: v.union(v.null(), v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireViewable(ctx, args.artifactId);
    const row = await ctx.db
      .query("appDataSettings")
      .withIndex("by_artifactId", (q) => q.eq("artifactId", args.artifactId))
      .unique();
    if (args.seconds === null) {
      if (row) {
        await ctx.db.delete("appDataSettings", row._id);
      }
      return null;
    }
    const seconds = Math.round(
      Math.min(
        DATABASE_REFRESH_MAX,
        Math.max(DATABASE_REFRESH_MIN, args.seconds)
      )
    );
    if (row) {
      await ctx.db.patch("appDataSettings", row._id, {
        refreshSeconds: seconds,
      });
    } else {
      await ctx.db.insert("appDataSettings", {
        artifactId: args.artifactId,
        refreshSeconds: seconds,
      });
    }
    return null;
  },
});

// ---- Reads for apps --------------------------------------------------------------------------

const cellValidator = v.union(v.string(), v.number(), v.boolean(), v.null());

const sourceResultValidator = v.union(
  v.object({
    status: v.literal("ok"),
    rows: v.array(v.record(v.string(), cellValidator)),
    total: v.number(),
    fetchedAt: v.number(),
    cached: v.boolean(),
  }),
  v.object({
    status: v.literal("not_connected"),
    integration: v.literal(""),
    name: v.string(),
    database: v.string(),
  }),
  v.object({
    status: v.literal("error"),
    integration: v.literal(""),
    name: v.string(),
    database: v.string(),
    code: databaseErrorCodeValidator,
    message: v.string(),
  })
);
export type DatabaseSourceResult = typeof sourceResultValidator.type;

const definitionOf = async (
  ctx: QueryCtx,
  artifact: Doc<"artifacts">
): Promise<AppDefinition | null> => {
  const read = appOfContent(await latestContent(ctx, artifact), artifact.title);
  return read.ok ? read.app : null;
};

const bindingValidator = v.union(
  v.object({ status: v.literal("gone") }),
  v.object({ status: v.literal("invalid"), message: v.string() }),
  v.object({
    status: v.literal("not_connected"),
    database: v.string(),
    name: v.string(),
  }),
  v.object({
    status: v.literal("ready"),
    database: v.string(),
    name: v.string(),
    organizationId: v.string(),
    connectionId: v.id("databaseConnections"),
    /** The source (JSON). */
    source: v.string(),
    refreshSeconds: v.union(v.null(), v.number()),
  })
);
type Binding = typeof bindingValidator.type;

/** What a database source reads for the viewer: a connection, or why not. */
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
    if (source?.kind !== "database") {
      return {
        status: "invalid",
        message: `This app has no database source "${args.sourceId}".`,
      };
    }
    const name = app?.databases?.[source.database]?.label ?? source.database;
    const row = await byKey(ctx, found.viewer.organizationId, source.database);
    if (!row) {
      return { status: "not_connected", database: source.database, name };
    }
    const setting = await ctx.db
      .query("appDataSettings")
      .withIndex("by_artifactId", (q) => q.eq("artifactId", args.artifactId))
      .unique();
    return {
      status: "ready",
      database: source.database,
      name: row.label || name,
      organizationId: found.viewer.organizationId,
      connectionId: row._id,
      source: JSON.stringify(source),
      refreshSeconds: setting?.refreshSeconds ?? null,
    };
  },
});

const paramsValidator = v.record(v.string(), cellValidator);

/** The values a read is sent with: fixed ones as stored, state/today ones from the viewer. */
const paramsFor = (
  source: DatabaseSource,
  given: Record<string, string | number | boolean | null>
): Record<string, string | number | boolean | null> => {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [name, raw] of Object.entries(source.params ?? {})) {
    const fixed = typeof raw !== "object" || raw === null;
    const value = fixed ? raw : (given[name] ?? null);
    out[name] = typeof value === "string" ? value.slice(0, FIELD_MAX) : value;
  }
  return out;
};

/**
 * One database source's rows, read now on this computer (or from the
 * runtime's cache, at most the refresh interval old; `force`: the person
 * pressed Refresh). The web app calls it while the app is open and visible.
 */
export const databaseSource = action({
  args: {
    artifactId: v.id("artifacts"),
    sourceId: v.string(),
    params: v.optional(paramsValidator),
    force: v.optional(v.boolean()),
  },
  returns: sourceResultValidator,
  handler: async (ctx, args): Promise<DatabaseSourceResult> => {
    const target: Binding = await ctx.runQuery(internal.databases.binding, {
      artifactId: args.artifactId,
      sourceId: args.sourceId,
    });
    if (target.status === "gone") {
      throw new ConvexError("That app is gone.");
    }
    if (target.status === "invalid") {
      throw new ConvexError(target.message);
    }
    if (target.status === "not_connected") {
      return { ...target, integration: "" };
    }
    const failure = (code: DatabaseErrorCode, message: string) => ({
      status: "error" as const,
      integration: "" as const,
      name: target.name,
      database: target.database,
      code,
      message: clip(message),
    });
    if (!onDesktop()) {
      return failure("elsewhere", ELSEWHERE);
    }
    const source = JSON.parse(target.source) as DatabaseSource;
    const every =
      target.refreshSeconds ?? source.refresh_seconds ?? DATABASE_REFRESH_MIN;
    let answer: Record<string, unknown>;
    try {
      answer = await databaseRequest("query", {
        id: target.connectionId,
        orgId: target.organizationId,
        sql: source.query,
        params: paramsFor(source, args.params ?? {}),
        limit: Math.min(source.limit ?? 1000, DATABASE_ROWS_MAX),
        // Shared by every viewer for a little under the interval.
        cacheSeconds: args.force ? 0 : Math.max(1, every - 5),
      });
    } catch (error) {
      return failure("failed", attemptErrorOf(error).message);
    }
    if (answer.ok !== true) {
      return failure(codeOf(answer.code), String(answer.message ?? ""));
    }
    const read = databaseRows(source, {
      columns: Array.isArray(answer.columns) ? answer.columns.map(String) : [],
      rows: Array.isArray(answer.rows)
        ? (answer.rows as Record<string, unknown>[])
        : [],
    });
    if (!read.ok) {
      return failure("schema", read.error);
    }
    return {
      status: "ok",
      rows: read.rows satisfies Row[],
      total: read.total,
      fetchedAt:
        typeof answer.fetchedAt === "number" ? answer.fetchedAt : Date.now(),
      cached: answer.cached === true,
    };
  },
});

// ---- The agent's tools -----------------------------------------------------------------------

export const forThread = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.object({
    organizationId: v.string(),
    connections: v.array(connectionView),
  }),
  handler: async (ctx, args) => {
    const thread = await ctx.db.get("threads", args.threadId);
    if (!thread) {
      throw new ConvexError("That thread is gone.");
    }
    const rows = await ctx.db
      .query("databaseConnections")
      .withIndex("by_organizationId_and_key", (q) =>
        q.eq("organizationId", thread.organizationId)
      )
      .take(50);
    return {
      organizationId: thread.organizationId,
      connections: rows.map(viewOf),
    };
  },
});

const describe = (row: DatabaseConnectionView): string => {
  const where =
    row.kind === "sqlite"
      ? row.file
      : `${row.host ?? "localhost"}:${row.port ?? ""}/${row.database ?? ""}`;
  const user = row.canWrite
    ? " (its user could change data; Handoff only reads, and you may suggest a read-only user)"
    : "";
  return `- ${row.key}: ${row.label}, ${DATABASE_KIND_LABELS[row.kind]} ${row.version ?? ""} at ${where}${user}`;
};

const toolTarget = async (
  ctx: ActionCtx,
  threadId: Id<"threads">,
  key: string
) => {
  const found = await ctx.runQuery(internal.databases.forThread, { threadId });
  const row = found.connections.find((each) => each.key === key);
  if (!row) {
    const keys = found.connections.map((each) => each.key).join(", ") || "none";
    throw new Error(
      `No database "${key}" is connected (connected: ${keys}). Put it in an app's "databases" so the person can connect it from the app.`
    );
  }
  if (!onDesktop()) {
    throw new Error(ELSEWHERE);
  }
  return { row, organizationId: found.organizationId };
};

const refusalOf = (answer: Record<string, unknown>): string =>
  `${String(answer.code ?? "failed")}: ${clip(String(answer.message ?? ""))}`;

/** list_databases, read_database_schema and query_database, for one agent. */
export const databaseCalls = (ctx: ActionCtx, threadId: Id<"threads">) => ({
  list_databases: async () => {
    const found = await ctx.runQuery(internal.databases.forThread, {
      threadId,
    });
    if (found.connections.length === 0) {
      return 'No databases are connected yet. To read one (another app\'s Postgres, MySQL, SQLite or SQL Server on this computer), make an app with it in "databases" (a label, and the kind, host, port, database or file if you know them); the person connects it from the app with their password, and you are told when it is connected.';
    }
    return `Connected databases (read-only):\n${found.connections.map(describe).join("\n")}`;
  },
  read_database_schema: async (input: {
    database: string;
    tables?: string[];
  }) => {
    const { row, organizationId } = await toolTarget(
      ctx,
      threadId,
      input.database
    );
    const answer = await databaseRequest("schema", {
      id: row._id,
      orgId: organizationId,
      ...(input.tables?.length ? { tables: input.tables.slice(0, 20) } : {}),
      samples: true,
    });
    if (answer.ok !== true) {
      throw new Error(refusalOf(answer));
    }
    const tables = (Array.isArray(answer.tables) ? answer.tables : []) as {
      columns: { name: string; nullable: boolean; type: string }[];
      name: string;
      rows: number | null;
      schema?: string;
    }[];
    const samples = (answer.samples ?? {}) as Record<
      string,
      { rows: Record<string, unknown>[] }
    >;
    const lines = tables.slice(0, AGENT_TABLES_MAX).map((table) => {
      const name =
        table.schema && table.schema !== "public" && table.schema !== "dbo"
          ? `${table.schema}.${table.name}`
          : table.name;
      const columns = table.columns
        .map(
          (column) =>
            `${column.name} ${column.type}${column.nullable ? "" : " not null"}`
        )
        .join(", ");
      const sample = samples[name]?.rows.slice(0, 3) ?? [];
      return [
        `${name} (~${table.rows ?? "?"} rows): ${columns}`,
        ...sample.map((each) => `  e.g. ${clip(JSON.stringify(each), 300)}`),
      ].join("\n");
    });
    return [
      `${row.label} (${DATABASE_KIND_LABELS[row.kind]}${row.version ? `, ${row.version}` : ""}), ${tables.length} tables:`,
      ...lines,
      tables.length > AGENT_TABLES_MAX
        ? `…and ${tables.length - AGENT_TABLES_MAX} more (pass tables to see them).`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
  },
  query_database: async (input: {
    database: string;
    sql: string;
    params?: Record<string, string | number | boolean | null>;
    limit?: number;
  }) => {
    const { row, organizationId } = await toolTarget(
      ctx,
      threadId,
      input.database
    );
    const answer = await databaseRequest("query", {
      id: row._id,
      orgId: organizationId,
      sql: input.sql,
      params: input.params ?? {},
      limit: Math.min(Math.max(1, input.limit ?? 20), AGENT_ROWS_MAX),
      cacheSeconds: 0,
    });
    if (answer.ok !== true) {
      throw new Error(refusalOf(answer));
    }
    const rows = (Array.isArray(answer.rows) ? answer.rows : []) as Record<
      string,
      unknown
    >[];
    const columns = Array.isArray(answer.columns)
      ? answer.columns.map(String)
      : [];
    return [
      `${rows.length} row${rows.length === 1 ? "" : "s"}${answer.truncated ? " (more not shown)" : ""}; columns: ${columns.join(", ")}`,
      ...rows.map((each) => clip(JSON.stringify(each), 400)),
    ].join("\n");
  },
});
