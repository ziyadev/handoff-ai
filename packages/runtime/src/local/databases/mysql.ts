/**
 * MySQL and MariaDB for app database sources, with `mysql2`. Read-only at
 * the session level besides the statement allowlist (sql-guard.ts):
 * - `SET SESSION TRANSACTION READ ONLY` when the connection opens;
 * - every query in `START TRANSACTION READ ONLY ... ROLLBACK`;
 * - the server stops a long query: `max_execution_time` (MySQL, ms) or
 *   `max_statement_time` (MariaDB, s); `innodb_lock_wait_timeout` and
 *   `lock_wait_timeout` are short so a read never waits on the other app.
 * One connection, closed when idle. Rows past the limit are dropped as they
 * arrive.
 */
import type { FieldPacket } from "mysql2";
import type { Connection } from "mysql2/promise";
import type {
  DatabaseConfig,
  ParamValue,
  QueryResult,
  TableInfo,
} from "./model.ts";
import { DatabaseError } from "./model.ts";
import type { DbSession, RunOptions } from "./session.ts";
import { errorCode, errorText, limited, NETWORK_CODES } from "./session.ts";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

const CONNECT_TIMEOUT_MS = 8000;
const LOCK_WAIT_S = 2;
const TABLES_MAX = 200;
const WRITE_GRANT =
  /\b(?:ALL PRIVILEGES|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|TRUNCATE)\b/u;

/** A MySQL error as a DatabaseError the app can explain. */
export const mysqlError = (error: unknown): DatabaseError => {
  const code = errorCode(error);
  const message = errorText(error);
  if (
    code === "ER_ACCESS_DENIED_ERROR" ||
    code === "ER_DBACCESS_DENIED_ERROR"
  ) {
    return new DatabaseError(
      "auth",
      "The database refused the user name or password."
    );
  }
  if (code === "ER_BAD_DB_ERROR") {
    return new DatabaseError("auth", message);
  }
  if (NETWORK_CODES.has(code) || code === "PROTOCOL_CONNECTION_LOST") {
    return new DatabaseError(
      "unreachable",
      `Can't reach the database (${message}). Is it running?`
    );
  }
  if (
    code === "ER_QUERY_TIMEOUT" ||
    code === "ER_STATEMENT_TIMEOUT" ||
    code === "PROTOCOL_SEQUENCE_TIMEOUT" ||
    code === "ER_LOCK_WAIT_TIMEOUT"
  ) {
    return new DatabaseError(
      "timeout",
      "The query took too long and was stopped."
    );
  }
  if (code === "ER_NO_SUCH_TABLE" || code === "ER_BAD_FIELD_ERROR") {
    return new DatabaseError("schema", message);
  }
  if (
    code === "ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION" ||
    code === "ER_OPTION_PREVENTS_STATEMENT" ||
    code === "ER_TABLEACCESS_DENIED_ERROR"
  ) {
    return new DatabaseError("refused", message);
  }
  return new DatabaseError("failed", message);
};

const quote = (name: string): string => `\`${name.replaceAll("`", "``")}\``;

export const openMysql = async (
  config: DatabaseConfig,
  timeoutMs: number
): Promise<DbSession> => {
  const { createConnection } = await import("mysql2/promise");
  const connectOptions = {
    host: config.host || "localhost",
    port: config.port ?? 3306,
    user: config.user || undefined,
    password: config.password || undefined,
    database: config.database || undefined,
    connectTimeout: CONNECT_TIMEOUT_MS,
    dateStrings: false,
    supportBigNumbers: true,
    bigNumberStrings: false,
    multipleStatements: false,
    ...(config.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
    // MySQL 8's default sign-in (caching_sha2_password) without TLS needs
    // the server's public key. On this computer there's no network path
    // to tamper with it; elsewhere, use TLS (ssl).
    ...(LOCAL_HOSTS.has(config.host || "localhost")
      ? { allowPublicKeyRetrieval: true }
      : {}),
  };

  let connection: Connection;
  try {
    connection = await createConnection(connectOptions);
  } catch (error) {
    throw mysqlError(error);
  }
  connection.on("error", () => undefined);

  const raw = async (
    text: string,
    values: ParamValue[] = [],
    limit = Number.POSITIVE_INFINITY
  ): Promise<{ columns: string[]; rows: Record<string, unknown>[] }> => {
    try {
      const [result, fields] = await connection.query({
        sql: text,
        values,
        timeout: timeoutMs + 5000,
      });
      const rows = Array.isArray(result)
        ? (result as Record<string, unknown>[]).slice(0, limit + 1)
        : [];
      return {
        columns: (fields ?? []).map((each: FieldPacket) => each.name),
        rows,
      };
    } catch (error) {
      throw mysqlError(error);
    }
  };

  let version = "";
  try {
    const found = await raw("select version() as v");
    version = String(found.rows[0]?.v ?? "");
    await raw("set session transaction read only");
    await raw(
      version.toLowerCase().includes("mariadb")
        ? `set session max_statement_time = ${Math.ceil(timeoutMs / 1000)}`
        : `set session max_execution_time = ${Math.round(timeoutMs)}`
    );
    await raw(`set session innodb_lock_wait_timeout = ${LOCK_WAIT_S}`);
    await raw(`set session lock_wait_timeout = ${LOCK_WAIT_S}`);
  } catch (error) {
    connection.destroy();
    throw error instanceof DatabaseError ? error : mysqlError(error);
  }

  const isMariadb = (): boolean => version.toLowerCase().includes("mariadb");

  /** The server stops a query past `ms` (a number built here). */
  const limitTime = (ms: number): string =>
    isMariadb()
      ? `set session max_statement_time = ${Math.max(0.001, ms / 1000)}`
      : `set session max_execution_time = ${Math.max(1, Math.round(ms))}`;

  const readOnly = async <T>(
    work: () => Promise<T>,
    queryMs = timeoutMs
  ): Promise<T> => {
    await raw(limitTime(queryMs));
    await raw("start transaction read only");
    try {
      return await work();
    } finally {
      await raw("rollback").catch(() => undefined);
    }
  };

  const run = (
    text: string,
    values: ParamValue[],
    _names: string[],
    options: RunOptions
  ): Promise<QueryResult> =>
    readOnly(async () => {
      const found = await raw(text, values, options.limit);
      return limited(found.rows, found.columns, options.limit);
    }, options.timeoutMs);

  return {
    run,
    close: async () => {
      await connection.end().catch(() => undefined);
    },
    info: async () => {
      const grants = await raw("show grants");
      const text = grants.rows
        .flatMap((row) => Object.values(row).map(String))
        .join("\n");
      const name = version.toLowerCase().includes("mariadb")
        ? "MariaDB"
        : "MySQL";
      return {
        version: `${name} ${version.split("-")[0] ?? version}`,
        canWrite: WRITE_GRANT.test(text),
      };
    },
    tables: () =>
      readOnly(async () => {
        const found = await raw(
          `select c.table_name as table_name, c.column_name as column_name,
                  c.data_type as data_type, c.is_nullable = 'YES' as nullable,
                  t.table_rows as estimate
             from information_schema.columns c
             join information_schema.tables t
               on t.table_schema = c.table_schema and t.table_name = c.table_name
            where c.table_schema = database()
            order by c.table_name, c.ordinal_position`
        );
        const tables = new Map<string, TableInfo>();
        for (const row of found.rows) {
          const name = String(row.table_name ?? row.TABLE_NAME);
          let table = tables.get(name);
          if (!table) {
            if (tables.size >= TABLES_MAX) {
              continue;
            }
            const estimate = Number(row.estimate);
            table = {
              name,
              rows: Number.isFinite(estimate) ? estimate : null,
              columns: [],
            };
            tables.set(name, table);
          }
          table.columns.push({
            name: String(row.column_name ?? row.COLUMN_NAME),
            type: String(row.data_type ?? row.DATA_TYPE),
            nullable: Number(row.nullable) === 1,
          });
        }
        return [...tables.values()];
      }),
    sample: (table, options) =>
      run(
        `select * from ${quote(table.name)} limit ${options.limit + 1}`,
        [],
        [],
        options
      ),
  };
};
