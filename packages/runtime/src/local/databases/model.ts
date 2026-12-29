/**
 * Local database sources for apps (packages/backend appModel.ts `database`,
 * docs/apps.md "Local databases"): the shapes the runtime's `/databases/*`
 * routes take and answer. Read-only everywhere: see sql-guard.ts (the
 * statement allowlist) and drivers.ts (read-only sessions).
 */

export const DATABASE_KINDS = [
  "postgres",
  "mysql",
  "sqlite",
  "sqlserver",
] as const;
export type DatabaseKind = (typeof DATABASE_KINDS)[number];

export const isDatabaseKind = (value: unknown): value is DatabaseKind =>
  typeof value === "string" &&
  (DATABASE_KINDS as readonly string[]).includes(value);

/** How to reach a database. Held only on this computer, encrypted (store.ts). */
export interface DatabaseConfig {
  database?: string;
  /** SQLite: the database file's full path. */
  file?: string;
  host?: string;
  kind: DatabaseKind;
  password?: string;
  port?: number;
  /** Use TLS (Postgres, MySQL, SQL Server). Default: off on localhost. */
  ssl?: boolean;
  user?: string;
}

/**
 * Why a read didn't give rows. `missing`: this computer has no such
 * connection (connect it again); `unreachable`: the database is down or not
 * listening; `auth`: wrong user or password; `refused`: not a single
 * read-only SELECT; `timeout`: it took too long and was stopped; `schema`: a
 * table or column the query names isn't there (the other app changed);
 * `failed`: anything else.
 */
export type DatabaseErrorCode =
  | "auth"
  | "failed"
  | "missing"
  | "refused"
  | "schema"
  | "timeout"
  | "unreachable";

export class DatabaseError extends Error {
  readonly code: DatabaseErrorCode;
  constructor(
    code: DatabaseErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.code = code;
  }
}

export type Cell = boolean | number | string | null;
export type ResultRow = Record<string, Cell>;

export interface QueryResult {
  columns: string[];
  rows: ResultRow[];
  /** More rows than the limit came back; the rest were not read. */
  truncated: boolean;
}

/** One value a named query is run with (`:name` in its text). */
export type ParamValue = boolean | number | string | null;

export interface TableInfo {
  columns: { name: string; type: string; nullable: boolean }[];
  name: string;
  /** The database's own estimate (or a count on SQLite). */
  rows: number | null;
  /** Postgres / SQL Server schema; absent elsewhere. */
  schema?: string;
}

export interface ConnectionInfo {
  /**
   * Whether this user could change data if Handoff let it (it never does):
   * true suggests a dedicated read-only user. null: unknown (SQLite opens the
   * file read-only, so it can't).
   */
  canWrite: boolean | null;
  version: string;
}

/** Most rows one read hands back. */
export const QUERY_ROWS_MAX = 5000;
/** Default rows for an app query. */
export const QUERY_ROWS_DEFAULT = 1000;
/** Longest one query may run before the database stops it. */
export const QUERY_TIMEOUT_MAX_MS = 30_000;
export const QUERY_TIMEOUT_DEFAULT_MS = 10_000;
/** Characters a text cell keeps. */
export const CELL_TEXT_MAX = 2000;
/** Characters a query may have. */
export const QUERY_TEXT_MAX = 20_000;
