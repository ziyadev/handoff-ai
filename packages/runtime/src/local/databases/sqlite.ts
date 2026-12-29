/**
 * SQLite for app database sources, with Bun's built-in bun:sqlite. The file
 * is opened read-only (SQLITE_OPEN_READONLY, i.e. `mode=ro`) with
 * `PRAGMA query_only = ON`, so SQLite itself refuses any write. It is not
 * opened `immutable`: the other app keeps writing to it, and immutable
 * would show stale or broken pages; read-only still sees its commits.
 *
 * Queries run in a small helper process (the same bun, over IPC), not in the
 * runtime: SQLite can't be interrupted from JS, so a query past its timeout
 * is stopped by ending that process, and the runtime never blocks on a long
 * read. `busy_timeout` is short, so a read never waits long on the other
 * app's write lock (in WAL mode readers don't wait at all).
 */
import type {
  DatabaseConfig,
  ParamValue,
  QueryResult,
  TableInfo,
} from "./model.ts";
import { DatabaseError } from "./model.ts";
import type { DbSession, RunOptions } from "./session.ts";
import { limited } from "./session.ts";

/** The slice of Bun's subprocess API used here (the runtime has no bun types). */
interface Subprocess {
  exited: Promise<number>;
  kill: () => void;
  send: (message: unknown) => void;
}

interface BunSpawn {
  spawn: (options: {
    cmd: string[];
    env: Record<string, string>;
    ipc: (message: HelperAnswer) => void;
    serialization: "json";
    stdio: ["ignore", "ignore", "ignore"];
  }) => Subprocess;
}

const bunRuntime = (): BunSpawn => {
  const found = (globalThis as { Bun?: BunSpawn }).Bun;
  if (!found) {
    throw new DatabaseError("failed", "SQLite files need the Bun runtime.");
  }
  return found;
};

const BUSY_TIMEOUT_MS = 1000;
const OPEN_TIMEOUT_MS = 10_000;
const TABLES_MAX = 200;

/** The helper process: opens the file read-only and runs what it's sent. */
const HELPER = `
const { Database } = require("bun:sqlite");
let db = null;
const send = (message) => process.send(message);
process.on("message", (m) => {
  try {
    if (m.op === "open") {
      db = new Database(m.file, { readonly: true, create: false });
      db.exec("PRAGMA query_only = ON");
      db.exec("PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}");
      db.exec("PRAGMA trusted_schema = OFF");
      send({ id: m.id, ok: true, version: db.query("select sqlite_version() as v").get().v });
      return;
    }
    const statement = db.prepare(m.sql);
    const rows = [];
    for (const row of statement.iterate(...m.params)) {
      rows.push(row);
      if (rows.length > m.limit) break;
    }
    const columns = statement.columnNames;
    statement.finalize();
    send({ id: m.id, ok: true, columns, rows });
  } catch (error) {
    send({ id: m.id, ok: false, code: String((error && error.code) || ""), message: String((error && error.message) || error) });
  }
});
`;

interface HelperAnswer {
  code?: string;
  columns?: string[];
  id: number;
  message?: string;
  ok: boolean;
  rows?: Record<string, unknown>[];
  version?: string;
}

/** A SQLite error as a DatabaseError the app can explain. */
export const sqliteError = (code: string, message: string): DatabaseError => {
  const lower = message.toLowerCase();
  if (lower.includes("no such table") || lower.includes("no such column")) {
    return new DatabaseError("schema", message);
  }
  if (code.startsWith("SQLITE_CANTOPEN") || lower.includes("unable to open")) {
    return new DatabaseError(
      "unreachable",
      "Can't open the database file. Was it moved or deleted?"
    );
  }
  if (code.startsWith("SQLITE_READONLY") || lower.includes("readonly")) {
    return new DatabaseError("refused", message);
  }
  if (code.startsWith("SQLITE_BUSY") || code.startsWith("SQLITE_LOCKED")) {
    return new DatabaseError(
      "timeout",
      "The file was busy (the other app was writing); try again in a moment."
    );
  }
  if (code.startsWith("SQLITE_NOTADB")) {
    return new DatabaseError("failed", "That file isn't a SQLite database.");
  }
  return new DatabaseError("failed", message);
};

const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`;

export const openSqlite = async (
  config: DatabaseConfig,
  _timeoutMs: number
): Promise<DbSession> => {
  const file = config.file?.trim();
  if (!file) {
    throw new DatabaseError("failed", "Give the SQLite file's full path.");
  }
  let child: Subprocess | null = null;
  let nextId = 0;
  const waiting = new Map<number, (answer: HelperAnswer) => void>();

  const start = (): Subprocess => {
    const spawned = bunRuntime().spawn({
      cmd: [process.execPath, "-e", HELPER],
      stdio: ["ignore", "ignore", "ignore"],
      serialization: "json",
      env: { PATH: process.env.PATH ?? "" },
      ipc: (message: HelperAnswer) => {
        waiting.get(message.id)?.({ ...message });
        waiting.delete(message.id);
      },
    });
    spawned.exited.then(() => {
      if (child === spawned) {
        child = null;
      }
      for (const [id, resolve] of waiting) {
        resolve({ id, ok: false, code: "EXITED", message: "stopped" });
      }
      waiting.clear();
    });
    return spawned;
  };

  const ask = (
    message: Record<string, unknown>,
    timeoutMs: number
  ): Promise<HelperAnswer> => {
    const process = child ?? start();
    child = process;
    nextId += 1;
    const id = nextId;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        // The only way to stop a running SQLite query: end its process.
        process.kill();
        resolve({ id, ok: false, code: "TIMEOUT", message: "timeout" });
      }, timeoutMs);
      waiting.set(id, (answer) => {
        clearTimeout(timer);
        resolve(answer);
      });
      process.send({ ...message, id });
    });
  };

  let version = "";
  const open = async (): Promise<void> => {
    const answer = await ask({ op: "open", file }, OPEN_TIMEOUT_MS);
    if (!answer.ok) {
      throw sqliteError(answer.code ?? "", answer.message ?? "");
    }
    version = answer.version ?? "";
  };
  await open();

  const run = async (
    text: string,
    values: ParamValue[],
    _names: string[],
    options: RunOptions
  ): Promise<QueryResult> => {
    if (!child) {
      await open();
    }
    const answer = await ask(
      { op: "run", sql: text, params: values, limit: options.limit },
      options.timeoutMs
    );
    if (answer.code === "TIMEOUT") {
      throw new DatabaseError(
        "timeout",
        "The query took too long and was stopped."
      );
    }
    if (!answer.ok) {
      throw sqliteError(answer.code ?? "", answer.message ?? "");
    }
    return limited(answer.rows ?? [], answer.columns ?? [], options.limit);
  };

  return {
    run,
    close: async () => {
      child?.kill();
      await child?.exited;
      child = null;
    },
    info: async () => ({ version: `SQLite ${version}`, canWrite: null }),
    tables: async (options) => {
      const listed = await run(
        `select m.name as table_name, p.name as column_name, p.type as data_type, p."notnull" as not_null
           from sqlite_master m join pragma_table_info(m.name) p
          where m.type in ('table', 'view') and m.name not like 'sqlite_%'
          order by m.name, p.cid`,
        [],
        [],
        { ...options, limit: 5000 }
      );
      const tables = new Map<string, TableInfo>();
      for (const row of listed.rows) {
        const name = String(row.table_name);
        let table = tables.get(name);
        if (!table) {
          if (tables.size >= TABLES_MAX) {
            continue;
          }
          table = { name, rows: null, columns: [] };
          tables.set(name, table);
        }
        table.columns.push({
          name: String(row.column_name),
          type: String(row.data_type || "any").toLowerCase(),
          nullable: row.not_null !== 1,
        });
      }
      for (const table of tables.values()) {
        try {
          // biome-ignore lint/performance/noAwaitInLoops: one query at a time on the one connection.
          const counted = await run(
            `select count(*) as n from ${quote(table.name)}`,
            [],
            [],
            { ...options, limit: 1 }
          );
          const count = counted.rows[0]?.n;
          table.rows = typeof count === "number" ? count : null;
        } catch {
          table.rows = null;
        }
      }
      return [...tables.values()];
    },
    sample: (table, options) =>
      run(
        `select * from ${quote(table.name)} limit ${options.limit + 1}`,
        [],
        [],
        options
      ),
  };
};
