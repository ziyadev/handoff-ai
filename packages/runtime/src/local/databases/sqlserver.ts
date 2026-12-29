/**
 * SQL Server for app database sources, with `mssql` (tedious). SQL Server
 * has no read-only session switch, so besides the statement allowlist
 * (sql-guard.ts):
 * - `ApplicationIntent=ReadOnly` (`readOnlyIntent`): on an availability
 *   group the read goes to a read-only replica;
 * - every query runs in `BEGIN TRANSACTION ... ROLLBACK`: nothing it did
 *   could be kept;
 * - `READ UNCOMMITTED` and a short `LOCK_TIMEOUT`: a report never takes
 *   shared locks that would make the other app's writes wait (dirty reads
 *   are fine for a dashboard);
 * - `requestTimeout` stops a long query.
 * One pooled connection, closed when idle. A stream stops past the limit.
 */
import type { ConnectionPool, config as MssqlConfig, Request } from "mssql";
import type {
  DatabaseConfig,
  ParamValue,
  QueryResult,
  TableInfo,
} from "./model.ts";
import { DatabaseError } from "./model.ts";
import type { DbSession, RunOptions } from "./session.ts";
import { errorCode, errorText, limited, NETWORK_CODES } from "./session.ts";

const CONNECT_TIMEOUT_MS = 8000;
const LOCK_TIMEOUT_MS = 2000;
const IDLE_CLOSE_MS = 120_000;
const TABLES_MAX = 200;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/** Session settings sent before each query, in the same batch. */
export const SQLSERVER_PREAMBLE = `SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; SET LOCK_TIMEOUT ${LOCK_TIMEOUT_MS}; SET XACT_ABORT ON; BEGIN TRANSACTION;`;

/** The driver config for a connection (tests check it). */
export const sqlserverConfig = (
  config: DatabaseConfig,
  timeoutMs: number
): MssqlConfig => {
  const host = config.host || "localhost";
  return {
    server: host,
    port: config.port ?? 1433,
    user: config.user || undefined,
    password: config.password || undefined,
    database: config.database || undefined,
    connectionTimeout: CONNECT_TIMEOUT_MS,
    requestTimeout: timeoutMs,
    pool: { max: 1, min: 0, idleTimeoutMillis: IDLE_CLOSE_MS },
    options: {
      appName: "Handoff (read-only)",
      readOnlyIntent: true,
      encrypt: config.ssl === true,
      trustServerCertificate: LOCAL_HOSTS.has(host) || config.ssl !== true,
      abortTransactionOnError: true,
    },
  };
};

/** A SQL Server error as a DatabaseError the app can explain. */
export const sqlserverError = (error: unknown): DatabaseError => {
  const code = errorCode(error);
  const message = errorText(error);
  const number = (error as { number?: unknown } | null)?.number;
  if (code === "ELOGIN" || number === 18_456) {
    return new DatabaseError(
      "auth",
      "The database refused the user name or password."
    );
  }
  if (code === "ETIMEOUT" && message.toLowerCase().includes("request")) {
    return new DatabaseError(
      "timeout",
      "The query took too long and was stopped."
    );
  }
  if (
    NETWORK_CODES.has(code) ||
    code === "ETIMEOUT" ||
    code === "ECONNCLOSED"
  ) {
    return new DatabaseError(
      "unreachable",
      `Can't reach the database (${message}). Is it running?`
    );
  }
  if (number === 1222) {
    return new DatabaseError(
      "timeout",
      "The table was busy (the other app was changing it); try again in a moment."
    );
  }
  if (number === 208 || number === 207) {
    return new DatabaseError("schema", message);
  }
  if (number === 229 || number === 262) {
    return new DatabaseError("refused", message);
  }
  return new DatabaseError("failed", message);
};

const quote = (name: string): string => `[${name.replaceAll("]", "]]")}]`;

export const openSqlserver = async (
  config: DatabaseConfig,
  timeoutMs: number
): Promise<DbSession> => {
  const mssql = await import("mssql");
  const pool: ConnectionPool = new mssql.ConnectionPool(
    sqlserverConfig(config, timeoutMs)
  );
  pool.on("error", () => undefined);
  try {
    await pool.connect();
  } catch (error) {
    await pool.close().catch(() => undefined);
    throw sqlserverError(error);
  }

  const stream = (
    text: string,
    bind: (request: Request) => void,
    limit: number,
    queryMs = timeoutMs
  ): Promise<{ columns: string[]; rows: Record<string, unknown>[] }> =>
    new Promise((resolve, reject) => {
      const request = pool.request();
      request.stream = true;
      bind(request);
      const rows: Record<string, unknown>[] = [];
      let columns: string[] = [];
      let stopped = false;
      request.on("recordset", (meta: Record<string, { name: string }>) => {
        columns = Object.values(meta).map((each) => each.name);
      });
      request.on("row", (row: Record<string, unknown>) => {
        rows.push(row);
        if (rows.length > limit && !stopped) {
          stopped = true;
          request.cancel();
        }
      });
      request.on("error", (error: unknown) => {
        if (!(stopped && errorCode(error) === "ECANCEL")) {
          reject(sqlserverError(error));
        }
      });
      request.on("done", () => resolve({ columns, rows }));
      const timer = setTimeout(() => {
        stopped = true;
        request.cancel();
        reject(
          new DatabaseError(
            "timeout",
            "The query took too long and was stopped."
          )
        );
      }, queryMs);
      request.on("done", () => clearTimeout(timer));
      request.query(`${SQLSERVER_PREAMBLE} ${text}; ROLLBACK TRANSACTION;`);
    });

  const run = async (
    text: string,
    values: ParamValue[],
    names: string[],
    options: RunOptions
  ): Promise<QueryResult> => {
    const found = await stream(
      text,
      (request) => {
        for (const [index, name] of names.entries()) {
          request.input(name, values[index] ?? null);
        }
      },
      options.limit,
      options.timeoutMs
    );
    return limited(found.rows, found.columns, options.limit);
  };

  return {
    run,
    close: async () => {
      await pool.close().catch(() => undefined);
    },
    info: async () => {
      const found = await stream(
        `SELECT @@VERSION AS version,
                CAST(IS_SRVROLEMEMBER('sysadmin') AS int) + CAST(ISNULL(IS_ROLEMEMBER('db_owner'), 0) AS int)
                  + CAST(ISNULL(IS_ROLEMEMBER('db_datawriter'), 0) AS int)
                  + CAST(ISNULL(IS_ROLEMEMBER('db_ddladmin'), 0) AS int) AS writer`,
        () => undefined,
        1
      );
      const row = found.rows[0] ?? {};
      return {
        version: String(row.version ?? "SQL Server").split("\n")[0] ?? "",
        canWrite: Number(row.writer) > 0,
      };
    },
    tables: async () => {
      const found = await stream(
        `SELECT c.TABLE_SCHEMA AS table_schema, c.TABLE_NAME AS table_name, c.COLUMN_NAME AS column_name,
                c.DATA_TYPE AS data_type, c.IS_NULLABLE AS is_nullable,
                (SELECT SUM(p.rows) FROM sys.partitions p
                  WHERE p.object_id = OBJECT_ID(QUOTENAME(c.TABLE_SCHEMA) + '.' + QUOTENAME(c.TABLE_NAME))
                    AND p.index_id IN (0, 1)) AS estimate
           FROM INFORMATION_SCHEMA.COLUMNS c
          ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION`,
        () => undefined,
        5000
      );
      const tables = new Map<string, TableInfo>();
      for (const row of found.rows) {
        const schema = String(row.table_schema);
        const name = String(row.table_name);
        const key = `${schema}.${name}`;
        let table = tables.get(key);
        if (!table) {
          if (tables.size >= TABLES_MAX) {
            continue;
          }
          const estimate = Number(row.estimate);
          table = {
            name,
            schema,
            rows: Number.isFinite(estimate) ? estimate : null,
            columns: [],
          };
          tables.set(key, table);
        }
        table.columns.push({
          name: String(row.column_name),
          type: String(row.data_type),
          nullable: row.is_nullable === "YES",
        });
      }
      return [...tables.values()];
    },
    sample: (table, options) =>
      run(
        `SELECT TOP ${options.limit + 1} * FROM ${table.schema ? `${quote(table.schema)}.` : ""}${quote(table.name)}`,
        [],
        [],
        options
      ),
  };
};
