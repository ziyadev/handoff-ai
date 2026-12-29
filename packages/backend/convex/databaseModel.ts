import { v } from "convex/values";

// Databases on the person's computer that apps read (appModel `database`
// sources, docs/apps.md "Local databases"). Shared by the backend
// (databases.ts) and the web app's Connect card; no server imports. The
// queries run on the desktop runtime (packages/runtime src/local/databases),
// read-only at every layer; the connection details, password included, are
// kept there, encrypted. Convex keeps only what the card shows.

export const DATABASE_KINDS = [
  "postgres",
  "mysql",
  "sqlite",
  "sqlserver",
] as const;
export type DatabaseKind = (typeof DATABASE_KINDS)[number];

export const databaseKindValidator = v.union(
  v.literal("postgres"),
  v.literal("mysql"),
  v.literal("sqlite"),
  v.literal("sqlserver")
);

export const DATABASE_KIND_LABELS: Record<DatabaseKind, string> = {
  postgres: "PostgreSQL",
  mysql: "MySQL / MariaDB",
  sqlite: "SQLite file",
  sqlserver: "SQL Server",
};

export const DEFAULT_PORTS: Record<DatabaseKind, number | null> = {
  postgres: 5432,
  mysql: 3306,
  sqlite: null,
  sqlserver: 1433,
};

/**
 * Why a database read gave no rows (the runtime's codes, plus `elsewhere`:
 * this Handoff isn't the desktop app on that computer).
 */
export const DATABASE_ERROR_CODES = [
  "auth",
  "elsewhere",
  "failed",
  "missing",
  "refused",
  "schema",
  "timeout",
  "unreachable",
] as const;
export type DatabaseErrorCode = (typeof DATABASE_ERROR_CODES)[number];

export const databaseErrorCodeValidator = v.union(
  ...DATABASE_ERROR_CODES.map((code) => v.literal(code))
);

/** A short headline for each failure, for the card. */
export const DATABASE_ERROR_TITLES: Record<DatabaseErrorCode, string> = {
  auth: "The database refused the sign-in",
  elsewhere: "Open this app in Handoff on that computer",
  failed: "Couldn't read the database",
  missing: "Connect the database again",
  refused: "Handoff refused this query",
  schema: "The database's tables changed",
  timeout: "The database took too long",
  unreachable: "Can't reach the database",
};

/** What a key may look like (matches appModel identifiers). */
export const DATABASE_KEY = /^[a-z][a-z0-9_]{0,39}$/u;

const quoteText = (value: string): string => `'${value.replaceAll("'", "''")}'`;

/**
 * SQL that makes a user who can only read, for a person (or their admin) to
 * run once as the database's owner. Handoff never runs it: it connects
 * read-only, so it can't. SQLite has no users: the file is opened
 * read-only instead.
 */
export const readOnlyUserSql = (input: {
  database: string;
  kind: DatabaseKind;
  password: string;
  user: string;
}): string | null => {
  const { database, kind, password, user } = input;
  if (kind === "postgres") {
    return [
      `CREATE ROLE ${user} LOGIN PASSWORD ${quoteText(password)};`,
      `GRANT CONNECT ON DATABASE ${database || "your_database"} TO ${user};`,
      `GRANT USAGE ON SCHEMA public TO ${user};`,
      `GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${user};`,
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ${user};`,
      `ALTER ROLE ${user} SET default_transaction_read_only = on;`,
    ].join("\n");
  }
  if (kind === "mysql") {
    return [
      `CREATE USER '${user}'@'localhost' IDENTIFIED BY ${quoteText(password)};`,
      `GRANT SELECT ON ${database || "your_database"}.* TO '${user}'@'localhost';`,
    ].join("\n");
  }
  if (kind === "sqlserver") {
    return [
      `CREATE LOGIN ${user} WITH PASSWORD = ${quoteText(password)};`,
      `USE ${database || "your_database"};`,
      `CREATE USER ${user} FOR LOGIN ${user};`,
      `ALTER ROLE db_datareader ADD MEMBER ${user};`,
    ].join("\n");
  }
  return null;
};

/** A random password for the suggested read-only user. */
export const suggestedPassword = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes]
    .map((byte) => "abcdefghijkmnpqrstuvwxyz23456789"[byte % 32])
    .join("");
};
