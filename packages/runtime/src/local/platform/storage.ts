/**
 * Durable Object storage on the user's computer: one SQLite file per object
 * (`bun:sqlite`). Covers what the runtime uses: `sql.exec`, the synchronous
 * `kv`, the async key-value API and alarms.
 */
import type { Statement } from "bun:sqlite";
import { Database } from "bun:sqlite";
import { deserialize, serialize } from "node:v8";
import type { Row } from "./sql-cursor.ts";
import { fromColumn, LocalCursor, toBinding } from "./sql-cursor.ts";

const KV_TABLE = "_cf_KV";
const ALARM_TABLE = "_cf_ALARM";
const MULTI_STATEMENT = /;\s*\S/u;

export interface AlarmHost {
  /** Called whenever the stored alarm changes (null = deleted). */
  onAlarmChanged: (time: number | null) => void;
}

export class LocalStorage {
  readonly #db: Database;
  readonly #statements = new Map<string, Statement>();
  #alarmHost: AlarmHost | undefined;
  readonly sql: {
    exec: <T extends Row>(
      query: string,
      ...bindings: unknown[]
    ) => LocalCursor<T>;
    readonly databaseSize: number;
  };
  readonly kv: {
    delete: (key: string) => boolean;
    get: <T = unknown>(key: string) => T | undefined;
    list: <T = unknown>(options?: SyncKvListOptions) => Iterable<[string, T]>;
    put: <T>(key: string, value: T) => void;
  };

  constructor(file: string) {
    this.#db = new Database(file, { create: true });
    this.#db.run("PRAGMA journal_mode = WAL");
    this.#db.run("PRAGMA busy_timeout = 5000");
    this.#db.run(
      `CREATE TABLE IF NOT EXISTS ${KV_TABLE} (key TEXT PRIMARY KEY, value BLOB)`
    );
    this.#db.run(
      `CREATE TABLE IF NOT EXISTS ${ALARM_TABLE} (id INTEGER PRIMARY KEY, time INTEGER)`
    );
    const db = this.#db;
    this.sql = {
      exec: (query, ...bindings) => this.#exec(query, bindings),
      get databaseSize() {
        const [row] = db
          .prepare(
            "SELECT page_count * page_size AS size FROM pragma_page_count(), pragma_page_size()"
          )
          .all();
        return Number(row?.size ?? 0);
      },
    };
    this.kv = {
      get: <T>(key: string) => this.#kvGet<T>(key),
      put: (key, value) => this.#kvPut(key, value),
      delete: (key) => this.#kvDelete(key),
      list: <T>(options?: SyncKvListOptions) => this.#kvList<T>(options),
    };
  }

  attachAlarmHost(host: AlarmHost): void {
    this.#alarmHost = host;
  }

  close(): void {
    for (const statement of this.#statements.values()) {
      statement.finalize();
    }
    this.#statements.clear();
    this.#db.close();
  }

  #prepare(query: string): Statement {
    let statement = this.#statements.get(query);
    if (!statement) {
      statement = this.#db.prepare(query);
      this.#statements.set(query, statement);
    }
    return statement;
  }

  #exec<T extends Row>(query: string, bindings: unknown[]): LocalCursor<T> {
    const params = bindings.map(toBinding);
    if (params.length === 0 && MULTI_STATEMENT.test(query.trim())) {
      const { changes } = this.#db.run(query);
      return new LocalCursor<T>([], [], changes);
    }
    const statement = this.#prepare(query);
    if (statement.columnNames.length === 0) {
      const { changes } = statement.run(...params);
      return new LocalCursor<T>([], [], changes);
    }
    const rows = statement.all(...params).map((row) => {
      const out: Row = {};
      for (const [name, value] of Object.entries(row)) {
        out[name] = fromColumn(value);
      }
      return out as T;
    });
    return new LocalCursor<T>(statement.columnNames, rows, 0);
  }

  #kvGet<T>(key: string): T | undefined {
    const [row] = this.#prepare(
      `SELECT value FROM ${KV_TABLE} WHERE key = ?`
    ).all(key);
    return row ? (deserialize(row.value as Uint8Array) as T) : undefined;
  }

  #kvPut(key: string, value: unknown): void {
    if (value === undefined) {
      this.#kvDelete(key);
      return;
    }
    this.#prepare(
      `INSERT INTO ${KV_TABLE} (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(key, serialize(value));
  }

  #kvDelete(key: string): boolean {
    return (
      this.#prepare(`DELETE FROM ${KV_TABLE} WHERE key = ?`).run(key).changes >
      0
    );
  }

  #kvList<T>(options: SyncKvListOptions = {}): [string, T][] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (options.prefix !== undefined) {
      where.push("key >= ? AND key < ?");
      params.push(options.prefix, `${options.prefix}\uffff`);
    }
    if (options.start !== undefined) {
      where.push("key >= ?");
      params.push(options.start);
    }
    if (options.startAfter !== undefined) {
      where.push("key > ?");
      params.push(options.startAfter);
    }
    if (options.end !== undefined) {
      where.push("key < ?");
      params.push(options.end);
    }
    const order = options.reverse ? "DESC" : "ASC";
    const limit =
      options.limit === undefined ? "" : ` LIMIT ${Math.trunc(options.limit)}`;
    const clause = where.length > 0 ? ` WHERE ${where.join(" AND ")}` : "";
    return this.#db
      .prepare(
        `SELECT key, value FROM ${KV_TABLE}${clause} ORDER BY key ${order}${limit}`
      )
      .all(...params)
      .map((row) => [
        String(row.key),
        deserialize(row.value as Uint8Array) as T,
      ]);
  }

  // Async key-value API (same table as the synchronous one, as on Cloudflare).

  get<T = unknown>(key: string): Promise<T | undefined>;
  get<T = unknown>(keys: string[]): Promise<Map<string, T>>;
  get<T = unknown>(
    keyOrKeys: string | string[]
  ): Promise<T | undefined | Map<string, T>> {
    if (Array.isArray(keyOrKeys)) {
      const result = new Map<string, T>();
      for (const key of keyOrKeys) {
        const value = this.#kvGet<T>(key);
        if (value !== undefined) {
          result.set(key, value);
        }
      }
      return Promise.resolve(result);
    }
    return Promise.resolve(this.#kvGet<T>(keyOrKeys));
  }

  put(
    keyOrEntries: string | Record<string, unknown>,
    value?: unknown
  ): Promise<void> {
    if (typeof keyOrEntries === "string") {
      this.#kvPut(keyOrEntries, value);
    } else {
      for (const [key, entry] of Object.entries(keyOrEntries)) {
        this.#kvPut(key, entry);
      }
    }
    return Promise.resolve();
  }

  delete(key: string): Promise<boolean>;
  delete(keys: string[]): Promise<number>;
  delete(keyOrKeys: string | string[]): Promise<boolean | number> {
    if (Array.isArray(keyOrKeys)) {
      let count = 0;
      for (const key of keyOrKeys) {
        count += this.#kvDelete(key) ? 1 : 0;
      }
      return Promise.resolve(count);
    }
    return Promise.resolve(this.#kvDelete(keyOrKeys));
  }

  list<T = unknown>(options?: SyncKvListOptions): Promise<Map<string, T>> {
    return Promise.resolve(new Map(this.#kvList<T>(options)));
  }

  deleteAll(): Promise<void> {
    const tables = this.#db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
      )
      .all()
      .map((row) => String(row.name));
    for (const statement of this.#statements.values()) {
      statement.finalize();
    }
    this.#statements.clear();
    for (const table of tables) {
      if (table === KV_TABLE || table === ALARM_TABLE) {
        this.#db.run(`DELETE FROM ${table}`);
      } else {
        this.#db.run(`DROP TABLE IF EXISTS "${table.replaceAll('"', '""')}"`);
      }
    }
    this.#alarmHost?.onAlarmChanged(null);
    return Promise.resolve();
  }

  // Alarms.

  alarmTime(): number | null {
    const [row] = this.#prepare(
      `SELECT time FROM ${ALARM_TABLE} WHERE id = 1`
    ).all();
    return row ? Number(row.time) : null;
  }

  getAlarm(): Promise<number | null> {
    return Promise.resolve(this.alarmTime());
  }

  setAlarm(scheduled: number | Date): Promise<void> {
    const time =
      scheduled instanceof Date ? scheduled.getTime() : Number(scheduled);
    this.#prepare(
      `INSERT INTO ${ALARM_TABLE} (id, time) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET time = excluded.time`
    ).run(time);
    this.#alarmHost?.onAlarmChanged(time);
    return Promise.resolve();
  }

  deleteAlarm(): Promise<void> {
    this.#prepare(`DELETE FROM ${ALARM_TABLE} WHERE id = 1`).run();
    this.#alarmHost?.onAlarmChanged(null);
    return Promise.resolve();
  }

  /** Clears the alarm before it runs, without telling the host. */
  takeAlarm(): void {
    this.#prepare(`DELETE FROM ${ALARM_TABLE} WHERE id = 1`).run();
  }

  transactionSync<T>(fn: () => T): T {
    return this.#db.transaction(fn)();
  }

  async transaction<T>(fn: (txn: LocalStorage) => Promise<T>): Promise<T> {
    return await fn(this);
  }

  sync(): Promise<void> {
    return this.getAlarm().then(() => undefined);
  }
}
