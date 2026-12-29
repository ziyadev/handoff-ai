/**
 * The statement allowlist for app database sources: a query runs only if a
 * real SQL parser (node-sql-parser, in the database's own dialect) reads it
 * as exactly one SELECT (WITH ... SELECT, UNION and subqueries included)
 * that reads tables and nothing else:
 * - no second statement, no INSERT / UPDATE / DELETE / DDL anywhere in it
 *   (a data-modifying CTE doesn't even parse);
 * - no SELECT ... INTO (it makes a table, or writes a file on MySQL);
 * - no row locks (FOR UPDATE / FOR SHARE / LOCK IN SHARE MODE, SQL Server
 *   lock hints): they would make the other app's writes wait;
 * - no function that sleeps, locks, changes settings or reaches files,
 *   processes or other servers (pg_sleep, set_config, pg_advisory_lock,
 *   dblink, load_extension, xp_cmdshell...).
 * Anything the parser can't read is refused: fail closed. This is one layer;
 * the session itself is read-only too (drivers.ts), so a statement that got
 * past this would still be refused by the database.
 *
 * Queries name their values `:name` (e.g. `where created_at >= :from`);
 * `guardSql` turns them into the driver's own placeholders, so values are
 * always sent apart from the text, never pasted into it.
 */
import { Parser } from "node-sql-parser";
import type { DatabaseKind } from "./model.ts";
import { QUERY_TEXT_MAX } from "./model.ts";

const DIALECTS: Record<DatabaseKind, string> = {
  postgres: "postgresql",
  mysql: "mysql",
  sqlite: "sqlite",
  sqlserver: "transactsql",
};

/** Statement types that change something (or aren't a plain read). */
const WRITE_TYPES = new Set([
  "alter",
  "call",
  "create",
  "delete",
  "drop",
  "exec",
  "execute",
  "grant",
  "insert",
  "load_data",
  "lock",
  "rename",
  "replace",
  "revoke",
  "set",
  "transaction",
  "truncate",
  "unlock",
  "update",
  "use",
]);

/** Functions a read-only analytics query never needs (lowercase). */
const DENIED_FUNCTIONS = new Set([
  // Postgres
  "set_config",
  "nextval",
  "setval",
  "currval",
  "lastval",
  "txid_current",
  "query_to_xml",
  "query_to_xml_and_xmlschema",
  "table_to_xml",
  "database_to_xml",
  "cursor_to_xml",
  "current_setting",
  // MySQL / MariaDB
  "sleep",
  "benchmark",
  "get_lock",
  "release_lock",
  "release_all_locks",
  "is_free_lock",
  "is_used_lock",
  "load_file",
  "master_pos_wait",
  "source_pos_wait",
  "sys_exec",
  "sys_eval",
  // SQLite
  "load_extension",
  "readfile",
  "writefile",
  "edit",
  "fts3_tokenizer",
  // SQL Server
  "openrowset",
  "opendatasource",
  "openquery",
  "openxml",
]);

const DENIED_PREFIXES = [
  "pg_sleep",
  "pg_advisory",
  "pg_try_advisory",
  "pg_terminate",
  "pg_cancel",
  "pg_reload",
  "pg_rotate",
  "pg_read",
  "pg_ls_",
  "pg_stat_file",
  "pg_create",
  "pg_drop",
  "pg_replication",
  "pg_logical",
  "pg_switch",
  "pg_promote",
  "pg_notify",
  "pg_import",
  "pg_file",
  "lo_",
  "dblink",
  "xp_",
  "sp_",
];

/** SQL Server table hints that take or hold locks. */
const LOCK_HINTS = new Set([
  "updlock",
  "xlock",
  "holdlock",
  "tablock",
  "tablockx",
  "paglock",
  "rowlock",
  "serializable",
  "repeatableread",
  "readpast",
]);

export type GuardResult =
  | {
      ok: true;
      /** Each placeholder's value name, in the order the driver binds them. */
      params: string[];
      /** The query in the driver's own placeholder style. */
      text: string;
    }
  | { message: string; ok: false };

const parser = new Parser();

const refuse = (message: string): GuardResult => ({ ok: false, message });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** A function node's name, lowercase, without its schema. */
const functionName = (node: Record<string, unknown>): string => {
  const { name } = node;
  if (typeof name === "string") {
    return name.toLowerCase();
  }
  if (isRecord(name) && Array.isArray(name.name)) {
    const parts = name.name as unknown[];
    const last = parts.at(-1);
    if (isRecord(last) && typeof last.value === "string") {
      return last.value.toLowerCase();
    }
  }
  return "";
};

const deniedFunction = (name: string): boolean =>
  DENIED_FUNCTIONS.has(name) ||
  DENIED_PREFIXES.some((prefix) => name.startsWith(prefix));

const hintNames = (raw: unknown, found: string[] = []): string[] => {
  if (typeof raw === "string") {
    found.push(raw.toLowerCase());
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      hintNames(item, found);
    }
  } else if (isRecord(raw)) {
    for (const value of Object.values(raw)) {
      hintNames(value, found);
    }
  }
  return found;
};

/** Why one AST node isn't a plain read, or null. */
const nodeProblem = (node: Record<string, unknown>): string | null => {
  const type = typeof node.type === "string" ? node.type.toLowerCase() : "";
  if (WRITE_TYPES.has(type)) {
    return `Only reading is allowed: this query has ${type.toUpperCase()} in it.`;
  }
  if (type === "function" || type === "aggr_func") {
    const name = functionName(node);
    if (deniedFunction(name)) {
      return `${name}() isn't allowed in an app's query (it can wait, lock, change settings or reach outside the database).`;
    }
  }
  if (isRecord(node.into) && node.into.expr) {
    return "SELECT ... INTO writes a table or file; only reading is allowed.";
  }
  if (node.locking_read || node.for_update) {
    return "Row locks (FOR UPDATE, FOR SHARE, LOCK IN SHARE MODE) would make the other app wait; only plain reads are allowed.";
  }
  if (
    isRecord(node.for) &&
    hintNames(node.for).some((each) => each.includes("update"))
  ) {
    return "FOR UPDATE isn't allowed; only plain reads are.";
  }
  if (node.table_hint) {
    const locks = hintNames(node.table_hint).filter((each) =>
      LOCK_HINTS.has(each)
    );
    if (locks.length > 0) {
      return `The ${locks[0]?.toUpperCase()} hint takes locks; only plain reads are allowed.`;
    }
  }
  return null;
};

/** The first problem anywhere in the tree, or null. */
const treeProblem = (raw: unknown, depth = 0): string | null => {
  if (depth > 200) {
    return "This query is nested too deeply to check.";
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const found = treeProblem(item, depth + 1);
      if (found) {
        return found;
      }
    }
    return null;
  }
  if (!isRecord(raw)) {
    return null;
  }
  const own = nodeProblem(raw);
  if (own) {
    return own;
  }
  for (const value of Object.values(raw)) {
    const found = treeProblem(value, depth + 1);
    if (found) {
      return found;
    }
  }
  return null;
};

const IDENT_START = /[A-Za-z_]/u;
const IDENT_PART = /[A-Za-z0-9_]/u;
const DOLLAR_TAG = /^\$[A-Za-z_]?[A-Za-z0-9_]*\$/u;

interface Placeholder {
  end: number;
  name: string;
  start: number;
}

/** Index just past a quoted run starting at `at` (the quote char doubles to escape). */
const skipQuoted = (sql: string, at: number, close: string): number => {
  let index = at + 1;
  while (index < sql.length) {
    if (sql[index] === close) {
      if (sql[index + 1] === close) {
        index += 2;
        continue;
      }
      return index + 1;
    }
    if (sql[index] === "\\" && close === "'") {
      index += 2;
      continue;
    }
    index += 1;
  }
  return index;
};

/** Where a line or block comment starting at `at` ends, or -1. */
const skipComment = (sql: string, at: number): number => {
  const pair = sql.slice(at, at + 2);
  if (pair === "--") {
    const end = sql.indexOf("\n", at);
    return end === -1 ? sql.length : end;
  }
  if (pair === "/*") {
    const end = sql.indexOf("*/", at + 2);
    return end === -1 ? sql.length : end + 2;
  }
  return -1;
};

/** Where a comment, string or quoted name starting at `at` ends, or -1. */
const skipLiteral = (sql: string, at: number, kind: DatabaseKind): number => {
  const comment = skipComment(sql, at);
  if (comment !== -1) {
    return comment;
  }
  const char = sql[at];
  if (char === "'" || char === '"' || char === "`") {
    return skipQuoted(sql, at, char);
  }
  if (char === "[" && kind === "sqlserver") {
    const end = sql.indexOf("]", at);
    return end === -1 ? sql.length : end + 1;
  }
  const tag =
    char === "$" && kind === "postgres"
      ? DOLLAR_TAG.exec(sql.slice(at))?.[0]
      : undefined;
  if (tag) {
    const end = sql.indexOf(tag, at + tag.length);
    return end === -1 ? sql.length : end + tag.length;
  }
  return -1;
};

/** The `:name` placeholders outside strings, quoted names and comments. */
const placeholdersOf = (sql: string, kind: DatabaseKind): Placeholder[] => {
  const found: Placeholder[] = [];
  let index = 0;
  while (index < sql.length) {
    const skipped = skipLiteral(sql, index, kind);
    if (skipped !== -1) {
      index = skipped;
      continue;
    }
    const isParam =
      sql[index] === ":" &&
      sql[index - 1] !== ":" &&
      sql[index + 1] !== ":" &&
      IDENT_START.test(sql[index + 1] ?? "");
    if (isParam) {
      let end = index + 2;
      while (end < sql.length && IDENT_PART.test(sql[end] ?? "")) {
        end += 1;
      }
      found.push({ start: index, end, name: sql.slice(index + 1, end) });
      index = end;
      continue;
    }
    index += 1;
  }
  return found;
};

/** Rewrites placeholders with `mark(name, nth)`. */
const rewrite = (
  sql: string,
  found: Placeholder[],
  mark: (name: string) => string
): string => {
  let out = "";
  let from = 0;
  for (const item of found) {
    out += sql.slice(from, item.start) + mark(item.name);
    from = item.end;
  }
  return out + sql.slice(from);
};

const TRAILING_SEMICOLONS = /[\s;]+$/u;

/**
 * Whether `sql` may run on a `kind` database: one plain read. Answers the
 * text to run (driver placeholders) and the value names it binds, in order.
 */
export const guardSql = (raw: string, kind: DatabaseKind): GuardResult => {
  const sql = raw.replace(TRAILING_SEMICOLONS, "");
  if (sql.trim().length === 0) {
    return refuse("The query is empty.");
  }
  if (sql.length > QUERY_TEXT_MAX) {
    return refuse(
      `The query is ${sql.length} characters; at most ${QUERY_TEXT_MAX}.`
    );
  }
  const found = placeholdersOf(sql, kind);
  // SQL Server's parser reads @name; the others read :name as written.
  const parsed =
    kind === "sqlserver" ? rewrite(sql, found, (name) => `@${name}`) : sql;
  let ast: unknown;
  let tables: string[];
  try {
    const result = parser.parse(parsed, { database: DIALECTS[kind] });
    ({ ast, tableList: tables } = result);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return refuse(
      `Only a single SELECT (or WITH ... SELECT) can run, and this one couldn't be read as one: ${detail.slice(0, 200)}`
    );
  }
  const statements = Array.isArray(ast) ? ast : [ast];
  if (statements.length !== 1) {
    return refuse(
      `One statement at a time: this has ${statements.length}. Only a single SELECT can run.`
    );
  }
  const [statement] = statements;
  if (!(isRecord(statement) && statement.type === "select")) {
    const type =
      isRecord(statement) && typeof statement.type === "string"
        ? statement.type.toUpperCase()
        : "this statement";
    return refuse(`Only reading is allowed: ${type} isn't a SELECT.`);
  }
  const written = tables.find((each) => !each.startsWith("select::"));
  if (written) {
    return refuse(
      `Only reading is allowed: this query would ${written.split("::")[0]?.toUpperCase()} ${written.split("::").at(-1)}.`
    );
  }
  const problem = treeProblem(statement);
  if (problem) {
    return refuse(problem);
  }
  const names = found.map((each) => each.name);
  if (kind === "postgres") {
    const order: string[] = [];
    const text = rewrite(sql, found, (name) => {
      let at = order.indexOf(name);
      if (at === -1) {
        order.push(name);
        at = order.length - 1;
      }
      return `$${at + 1}`;
    });
    return { ok: true, text, params: order };
  }
  if (kind === "sqlserver") {
    return { ok: true, text: parsed, params: [...new Set(names)] };
  }
  return { ok: true, text: rewrite(sql, found, () => "?"), params: names };
};
