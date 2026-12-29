/**
 * Postgres for app database sources, with the `postgres` driver. Read-only
 * at three levels besides the statement allowlist (sql-guard.ts):
 * - the session starts with `default_transaction_read_only=on`, so any
 *   statement outside a transaction is read-only too;
 * - every query runs in `BEGIN READ ONLY ... ROLLBACK`: nothing is ever
 *   committed;
 * - `statement_timeout`, a short `lock_timeout` (a read never queues behind
 *   the other app's migrations for long) and
 *   `idle_in_transaction_session_timeout`, set by the server, plus the
 *   driver's own `query_timeout` for a server that goes silent.
 * One connection (`max: 1`), closed when idle; rows are read with a cursor
 * and it stops one past the limit.
 */
import type { Sql } from "postgres";
import type {
  DatabaseConfig,
  ParamValue,
  QueryResult,
  TableInfo,
} from "./model.ts";
import { DatabaseError } from "./model.ts";
import type { DbSession, RunOptions } from "./session.ts";
import { errorCode, errorText, limited, NETWORK_CODES } from "./session.ts";

const LOCK_TIMEOUT_MS = 2000;
const CONNECT_TIMEOUT_S = 8;
const IDLE_CLOSE_S = 120;
const CURSOR_BATCH = 200;
const TABLES_MAX = 200;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/** A Postgres error as a DatabaseError the app can explain. */
export const postgresError = (error: unknown): DatabaseError => {
  const code = errorCode(error);
  const message = errorText(error);
  if (code === "28P01" || code === "28000") {
    return new DatabaseError(
      "auth",
      "The database refused the user name or password."
    );
  }
  if (code === "3D000") {
    return new DatabaseError("auth", message);
  }
  if (NETWORK_CODES.has(code)) {
    return new DatabaseError(
      "unreachable",
      `Can't reach the database (${message}). Is it running?`
    );
  }
  if (code === "57014" || code === "QUERY_TIMEOUT") {
    return new DatabaseError(
      "timeout",
      "The query took too long and was stopped."
    );
  }
  if (code === "55P03") {
    return new DatabaseError(
      "timeout",
      "The table was busy (the other app was changing it); try again in a moment."
    );
  }
  if (code === "42P01" || code === "42703" || code === "3F000") {
    return new DatabaseError("schema", message);
  }
  if (code === "25006" || code === "42501") {
    return new DatabaseError("refused", message);
  }
  return new DatabaseError("failed", message);
};

const startupParams = (timeoutMs: number): Record<string, string> => ({
  application_name: "Handoff (read-only)",
  default_transaction_read_only: "on",
  statement_timeout: String(timeoutMs),
  lock_timeout: String(LOCK_TIMEOUT_MS),
  idle_in_transaction_session_timeout: String(timeoutMs + 5000),
});

/** TLS when asked; otherwise none on this computer, else if the server offers it. */
const sslMode = (
  config: DatabaseConfig,
  host: string
): "prefer" | "require" | false => {
  if (config.ssl) {
    return "require";
  }
  return LOCAL_HOSTS.has(host) ? false : "prefer";
};

const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`;

export const openPostgres = async (
  config: DatabaseConfig,
  timeoutMs: number
): Promise<DbSession> => {
  const { default: postgres } = await import("postgres");
  const host = config.host || "localhost";
  const sql: Sql = postgres({
    host,
    port: config.port ?? 5432,
    database: config.database || undefined,
    username: config.user || undefined,
    password: config.password || undefined,
    ssl: sslMode(config, host),
    max: 1,
    idle_timeout: IDLE_CLOSE_S,
    connect_timeout: CONNECT_TIMEOUT_S,
    query_timeout: Math.ceil(timeoutMs / 1000) + 5,
    prepare: false,
    connection: startupParams(timeoutMs),
    onnotice: () => undefined,
  });

  const readOnly = async <T>(
    work: (tx: Sql) => Promise<T>,
    queryMs = timeoutMs
  ): Promise<T> => {
    const reserved = await sql.reserve();
    try {
      await reserved.unsafe("begin transaction read only");
      // This query's own limit (a number built here, never the caller's text).
      await reserved.unsafe(
        `set local statement_timeout = ${Math.max(1, Math.round(queryMs))}`
      );
      // Take the snapshot now: after a query, nothing can turn the
      // transaction read-write (SET TRANSACTION READ WRITE is refused).
      await reserved.unsafe("select 1");
      try {
        return await work(reserved as unknown as Sql);
      } finally {
        await reserved.unsafe("rollback").catch(() => undefined);
      }
    } catch (error) {
      throw postgresError(error);
    } finally {
      reserved.release();
    }
  };

  const run = (
    text: string,
    values: ParamValue[],
    _names: string[],
    options: RunOptions
  ): Promise<QueryResult> =>
    readOnly(async (tx) => {
      const rows: Record<string, unknown>[] = [];
      let columns: string[] = [];
      await tx
        .unsafe(text, values as never[], { simple: false })
        .cursor(
          CURSOR_BATCH,
          (
            batch: Record<string, unknown>[] & { columns?: { name: string }[] }
          ) => {
            if (columns.length === 0 && batch.columns) {
              columns = batch.columns.map((each) => each.name);
            }
            rows.push(...batch);
            return rows.length > options.limit ? sql.CLOSE : undefined;
          }
        );
      return limited(rows, columns, options.limit);
    }, options.timeoutMs);

  // Connect now, so a wrong password or a stopped server is said at once.
  try {
    await sql.unsafe("select 1");
  } catch (error) {
    await sql.end({ timeout: 1 }).catch(() => undefined);
    throw postgresError(error);
  }

  return {
    run,
    close: async () => {
      await sql.end({ timeout: 2 }).catch(() => undefined);
    },
    info: () =>
      readOnly(async (tx) => {
        const [row] = (await tx.unsafe(
          `select version() as version,
             coalesce((select rolsuper from pg_roles where rolname = current_user), false)
             or exists (
               select 1 from information_schema.table_privileges
               where grantee = current_user
                 and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
             ) as can_write`
        )) as unknown as { can_write: boolean; version: string }[];
        return {
          version: String(row?.version ?? "PostgreSQL").split(" on ")[0] ?? "",
          canWrite: row?.can_write === true,
        };
      }),
    tables: () =>
      readOnly(async (tx) => {
        const rows = (await tx.unsafe(
          `select c.table_schema, c.table_name, c.column_name, c.data_type,
                  c.is_nullable = 'YES' as nullable,
                  greatest(coalesce(pc.reltuples, -1), -1)::float8 as estimate
             from information_schema.columns c
             join information_schema.tables t
               on t.table_schema = c.table_schema and t.table_name = c.table_name
             left join pg_namespace n on n.nspname = c.table_schema
             left join pg_class pc on pc.relnamespace = n.oid and pc.relname = c.table_name
            where c.table_schema not in ('pg_catalog', 'information_schema')
              and c.table_schema not like 'pg_toast%'
              and t.table_type in ('BASE TABLE', 'VIEW')
            order by c.table_schema, c.table_name, c.ordinal_position`
        )) as unknown as {
          data_type: string;
          column_name: string;
          estimate: number;
          nullable: boolean;
          table_name: string;
          table_schema: string;
        }[];
        const tables = new Map<string, TableInfo>();
        for (const row of rows) {
          const key = `${row.table_schema}.${row.table_name}`;
          let table = tables.get(key);
          if (!table) {
            if (tables.size >= TABLES_MAX) {
              continue;
            }
            table = {
              name: row.table_name,
              schema: row.table_schema,
              rows: row.estimate >= 0 ? Math.round(row.estimate) : null,
              columns: [],
            };
            tables.set(key, table);
          }
          table.columns.push({
            name: row.column_name,
            type: row.data_type,
            nullable: row.nullable,
          });
        }
        return [...tables.values()];
      }),
    sample: (table, options) =>
      run(
        `select * from ${table.schema ? `${quote(table.schema)}.` : ""}${quote(table.name)} limit ${options.limit + 1}`,
        [],
        [],
        options
      ),
  };
};
