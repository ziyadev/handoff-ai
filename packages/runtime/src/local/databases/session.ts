/**
 * What every database driver here gives the service (service.ts): one
 * connection, read-only at the session level, that runs one guarded query at
 * a time with a row limit and a timeout. The drivers are thin wrappers over
 * maintained libraries (postgres, mysql2, mssql, bun:sqlite); this file has
 * what they share: turning cells into plain JSON values.
 */
import type {
  Cell,
  ConnectionInfo,
  ParamValue,
  QueryResult,
  ResultRow,
  TableInfo,
} from "./model.ts";
import { CELL_TEXT_MAX } from "./model.ts";

export interface RunOptions {
  /** Rows to keep; one more is read to know there were more. */
  limit: number;
  timeoutMs: number;
}

export interface DbSession {
  close: () => Promise<void>;
  info: () => Promise<ConnectionInfo>;
  /** Runs a query `guardSql` allowed, with its values in binding order. */
  run: (
    text: string,
    values: ParamValue[],
    names: string[],
    options: RunOptions
  ) => Promise<QueryResult>;
  /** A few rows of one table (a quoted name built here, never the caller's text). */
  sample: (table: TableInfo, options: RunOptions) => Promise<QueryResult>;
  /** Tables and columns, with the database's row estimates. */
  tables: (options: RunOptions) => Promise<TableInfo[]>;
}

const clip = (text: string): string =>
  text.length > CELL_TEXT_MAX ? `${text.slice(0, CELL_TEXT_MAX)}…` : text;

/** One cell as JSON: dates as ISO text, big numbers as numbers when exact. */
export const cellOf = (raw: unknown): Cell => {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw === "string") {
    return clip(raw);
  }
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "boolean") {
    return raw;
  }
  if (typeof raw === "bigint") {
    return raw <= BigInt(Number.MAX_SAFE_INTEGER) &&
      raw >= BigInt(Number.MIN_SAFE_INTEGER)
      ? Number(raw)
      : raw.toString();
  }
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.toISOString();
  }
  if (raw instanceof Uint8Array || raw instanceof ArrayBuffer) {
    return `[${raw.byteLength} bytes]`;
  }
  try {
    return clip(JSON.stringify(raw));
  } catch {
    return clip(String(raw));
  }
};

export const rowOf = (raw: Record<string, unknown>): ResultRow => {
  const out: ResultRow = {};
  for (const [key, value] of Object.entries(raw)) {
    out[key] = cellOf(value);
  }
  return out;
};

/** Rows kept to `limit`, and whether more came. */
export const limited = (
  rows: Record<string, unknown>[],
  columns: string[],
  limit: number
): QueryResult => ({
  columns: columns.length > 0 ? columns : Object.keys(rows[0] ?? {}),
  rows: rows.slice(0, limit).map(rowOf),
  truncated: rows.length > limit,
});

/** A Node-style error's `code` (string or number), if any. */
export const errorCode = (error: unknown): string => {
  if (typeof error !== "object" || error === null) {
    return "";
  }
  const { code, errno } = error as { code?: unknown; errno?: unknown };
  if (typeof code === "string" || typeof code === "number") {
    return String(code);
  }
  return typeof errno === "number" ? String(errno) : "";
};

export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Codes for "nothing is listening there" from Node's sockets. */
export const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "CONNECT_TIMEOUT",
  "CONNECTION_CLOSED",
  "CONNECTION_ENDED",
  "CONNECTION_DESTROYED",
  "ESOCKET",
]);
