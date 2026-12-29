/**
 * App database sources on this computer: connections (store.ts), one
 * read-only session per database (the drivers), queries checked by
 * sql-guard.ts, and the habits that keep the other app's database calm:
 * - one connection per database, opened on the first read and closed after
 *   a few idle minutes; reads on it wait their turn, one at a time;
 * - a row limit and a timeout on every query, enforced by the database;
 * - answers cached for the source's refresh interval and shared by every
 *   viewer, and the same read asked twice at once runs once;
 * - nothing runs on its own: a read happens only when an open app asks.
 */

import type {
  ConnectionInfo,
  DatabaseConfig,
  DatabaseKind,
  ParamValue,
  QueryResult,
  TableInfo,
} from "./model.ts";
import {
  DatabaseError,
  QUERY_ROWS_DEFAULT,
  QUERY_ROWS_MAX,
  QUERY_TIMEOUT_DEFAULT_MS,
  QUERY_TIMEOUT_MAX_MS,
} from "./model.ts";
import type { DbSession } from "./session.ts";
import { guardSql } from "./sql-guard.ts";
import type { ConnectionStore } from "./store.ts";

const IDLE_CLOSE_MS = 5 * 60_000;
const SWEEP_MS = 60_000;
const CACHE_ENTRIES_MAX = 200;
const CACHE_SECONDS_MAX = 86_400;
const SAMPLE_ROWS = 3;
const SAMPLE_TABLES_MAX = 40;

export type Opener = (
  config: DatabaseConfig,
  timeoutMs: number
) => Promise<DbSession>;

/** The real drivers, loaded on first use. */
export const openSession: Opener = async (config, timeoutMs) => {
  const openers: Record<DatabaseKind, () => Promise<Opener>> = {
    postgres: async () => (await import("./postgres.ts")).openPostgres,
    mysql: async () => (await import("./mysql.ts")).openMysql,
    sqlite: async () => (await import("./sqlite.ts")).openSqlite,
    sqlserver: async () => (await import("./sqlserver.ts")).openSqlserver,
  };
  const open = await openers[config.kind]();
  return await open(config, timeoutMs);
};

interface Pooled {
  /** Reads on this connection run one after another. */
  chain: Promise<unknown>;
  config: DatabaseConfig;
  lastUsed: number;
  session: Promise<DbSession>;
}

export interface QueryInput {
  cacheSeconds?: number;
  id: string;
  limit?: number;
  orgId: string;
  params?: Record<string, ParamValue>;
  sql: string;
  timeoutMs?: number;
}

export interface QueryAnswer extends QueryResult {
  /** Served from the cache (read at `fetchedAt`). */
  cached: boolean;
  fetchedAt: number;
}

export interface SchemaAnswer {
  info: ConnectionInfo;
  samples: Record<string, QueryResult>;
  tables: TableInfo[];
}

const clamp = (
  value: number | undefined,
  low: number,
  high: number,
  fallback: number
) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(high, Math.max(low, Math.round(value)))
    : fallback;

const tableKey = (table: TableInfo): string =>
  table.schema && table.schema !== "public" && table.schema !== "dbo"
    ? `${table.schema}.${table.name}`
    : table.name;

export const createDatabaseService = (options: {
  now?: () => number;
  open?: Opener;
  store: ConnectionStore;
}) => {
  const open = options.open ?? openSession;
  const now = options.now ?? Date.now;
  const pool = new Map<string, Pooled>();
  const cache = new Map<string, QueryAnswer>();
  const inFlight = new Map<string, Promise<QueryAnswer>>();

  const drop = async (id: string): Promise<void> => {
    const pooled = pool.get(id);
    pool.delete(id);
    for (const key of cache.keys()) {
      if (key.startsWith(`${id}\u0000`)) {
        cache.delete(key);
      }
    }
    if (pooled) {
      await pooled.chain.catch(() => undefined);
      const session = await pooled.session.catch(() => null);
      await session?.close();
    }
  };

  const sweep = setInterval(() => {
    for (const [id, pooled] of pool) {
      if (now() - pooled.lastUsed > IDLE_CLOSE_MS) {
        drop(id).catch(() => undefined);
      }
    }
  }, SWEEP_MS);
  (sweep as { unref?: () => void }).unref?.();

  const configFor = async (
    id: string,
    orgId: string
  ): Promise<DatabaseConfig> => {
    const config = await options.store.get(id, orgId);
    if (!config) {
      throw new DatabaseError(
        "missing",
        "This computer doesn't have this database's connection details. Connect it again."
      );
    }
    return config;
  };

  const forgetPooled = (id: string, pooled: Pooled): void => {
    if (pool.get(id) === pooled) {
      pool.delete(id);
    }
  };

  const isStuck = (error: unknown): boolean =>
    error instanceof DatabaseError &&
    (error.code === "unreachable" || error.code === "timeout");

  /** `work` on a pooled connection; a broken or stuck one is let go. */
  const runOn = async <T>(
    id: string,
    pooled: Pooled,
    work: (session: DbSession, config: DatabaseConfig) => Promise<T>
  ): Promise<T> => {
    let session: DbSession;
    try {
      session = await pooled.session;
    } catch (error) {
      // A failed connect isn't kept: the next read tries again.
      forgetPooled(id, pooled);
      throw error;
    }
    try {
      return await work(session, pooled.config);
    } catch (error) {
      if (isStuck(error)) {
        // The connection may be gone or stuck: start a fresh one next time.
        forgetPooled(id, pooled);
        await session.close().catch(() => undefined);
      }
      throw error;
    } finally {
      pooled.lastUsed = now();
    }
  };

  /** Runs `work` on the database's one connection, after the reads before it. */
  const withSession = async <T>(
    id: string,
    orgId: string,
    work: (session: DbSession, config: DatabaseConfig) => Promise<T>
  ): Promise<T> => {
    let pooled = pool.get(id);
    if (!pooled) {
      const config = await configFor(id, orgId);
      pooled = {
        config,
        chain: Promise.resolve(),
        lastUsed: now(),
        session: open(config, QUERY_TIMEOUT_MAX_MS),
      };
      pool.set(id, pooled);
    }
    const current = pooled;
    current.lastUsed = now();
    const next = current.chain
      .catch(() => undefined)
      .then(() => runOn(id, current, work));
    current.chain = next;
    return await next;
  };

  const remember = (key: string, answer: QueryAnswer): void => {
    cache.delete(key);
    cache.set(key, answer);
    while (cache.size > CACHE_ENTRIES_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      cache.delete(oldest);
    }
  };

  const query = async (input: QueryInput): Promise<QueryAnswer> => {
    const config =
      pool.get(input.id)?.config ?? (await configFor(input.id, input.orgId));
    const guarded = guardSql(input.sql, config.kind);
    if (!guarded.ok) {
      throw new DatabaseError("refused", guarded.message);
    }
    const limit = clamp(input.limit, 1, QUERY_ROWS_MAX, QUERY_ROWS_DEFAULT);
    const timeoutMs = clamp(
      input.timeoutMs,
      500,
      QUERY_TIMEOUT_MAX_MS,
      QUERY_TIMEOUT_DEFAULT_MS
    );
    const values = guarded.params.map((name) => input.params?.[name] ?? null);
    const key = `${input.id}\u0000${guarded.text}\u0000${JSON.stringify(values)}\u0000${limit}`;
    const fresh = clamp(input.cacheSeconds, 0, CACHE_SECONDS_MAX, 0) * 1000;
    const hit = cache.get(key);
    if (hit && fresh > 0 && now() - hit.fetchedAt < fresh) {
      return { ...hit, cached: true };
    }
    const running = inFlight.get(key);
    if (running) {
      return await running;
    }
    const read = withSession(input.id, input.orgId, async (session) => {
      const result = await session.run(guarded.text, values, guarded.params, {
        limit,
        timeoutMs,
      });
      const answer: QueryAnswer = {
        ...result,
        cached: false,
        fetchedAt: now(),
      };
      remember(key, answer);
      return answer;
    });
    inFlight.set(key, read);
    try {
      return await read;
    } finally {
      inFlight.delete(key);
    }
  };

  return {
    /** Tries the details, then keeps them (encrypted) for `id`. */
    connect: async (
      id: string,
      orgId: string,
      config: DatabaseConfig
    ): Promise<ConnectionInfo> => {
      const session = await open(config, QUERY_TIMEOUT_DEFAULT_MS);
      let info: ConnectionInfo;
      try {
        info = await session.info();
      } finally {
        await session.close();
      }
      await drop(id);
      await options.store.put(id, orgId, config);
      return info;
    },
    forget: async (id: string): Promise<void> => {
      await drop(id);
      await options.store.remove(id);
    },
    query,
    schema: (input: {
      id: string;
      orgId: string;
      samples?: boolean;
      tables?: string[];
    }): Promise<SchemaAnswer> =>
      withSession(input.id, input.orgId, async (session) => {
        const run = { limit: SAMPLE_ROWS, timeoutMs: QUERY_TIMEOUT_DEFAULT_MS };
        const info = await session.info();
        const all = await session.tables(run);
        const wanted = input.tables?.length
          ? all.filter(
              (table) =>
                input.tables?.includes(tableKey(table)) ||
                input.tables?.includes(table.name)
            )
          : all;
        const samples: Record<string, QueryResult> = {};
        if (input.samples !== false) {
          for (const table of wanted.slice(0, SAMPLE_TABLES_MAX)) {
            try {
              // biome-ignore lint/performance/noAwaitInLoops: one read at a time on the one connection.
              samples[tableKey(table)] = await session.sample(table, run);
            } catch {
              // A table we can't read (permissions): listed without rows.
            }
          }
        }
        return { info, tables: wanted, samples };
      }),
    close: async (): Promise<void> => {
      clearInterval(sweep);
      await Promise.all([...pool.keys()].map((id) => drop(id)));
    },
    /** Open connections (tests). */
    openCount: (): number => pool.size,
  };
};

export type DatabaseService = ReturnType<typeof createDatabaseService>;
export { tableKey };
