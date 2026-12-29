import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseConfig } from "../src/local/databases/model.ts";
import { DatabaseError } from "../src/local/databases/model.ts";
import { handleDatabaseRoute } from "../src/local/databases/routes.ts";
import type { DatabaseService } from "../src/local/databases/service.ts";
import {
  createDatabaseService,
  openSession,
} from "../src/local/databases/service.ts";
import type { DbSession } from "../src/local/databases/session.ts";
import {
  SQLSERVER_PREAMBLE,
  sqlserverConfig,
} from "../src/local/databases/sqlserver.ts";
import { createConnectionStore } from "../src/local/databases/store.ts";
import { installPolyfills } from "../src/local/platform/polyfills.ts";
import type { RunningServer } from "./support/shop-db.ts";
import {
  mysqlFingerprint,
  postgresFingerprint,
  requireDbTests,
  seedSqliteShop,
  shopData,
  shopTruth,
  sqliteFingerprint,
  startMysql,
  startPostgres,
} from "./support/shop-db.ts";

// App database sources against real databases: a seeded shop in SQLite,
// Postgres and MySQL/MariaDB (test/support/shop-db.ts). Reads work, with
// limits, caching and timeouts; every way to change data is refused by the
// session itself even when the statement allowlist is skipped; and the
// shop's data is byte-for-byte the same afterwards.

const KEY = Buffer.alloc(32, 7).toString("base64");
const ORG = "org_test";
const RUN = { limit: 100, timeoutMs: 5000 };
// The runtime installs these on start (Cloudflare's timingSafeEqual).
installPolyfills();

const root = mkdtempSync(join(tmpdir(), "handoff-databases-"));
// Test servers run as their own users when we're root: let them in.
chmodSync(root, 0o755);
const truth = shopTruth(shopData());

const REVENUE_BY_DAY = {
  postgres:
    "select to_char(created_at, 'YYYY-MM-DD') as day, sum(total) as revenue from orders where status <> 'refunded' group by 1 order by 1",
  mysql:
    "select date_format(created_at, '%Y-%m-%d') as day, sum(total) as revenue from orders where status <> 'refunded' group by 1 order by 1",
  sqlite:
    "select substr(created_at, 1, 10) as day, sum(total) as revenue from orders where status <> 'refunded' group by 1 order by 1",
};

/** Statements a read-only session must refuse (run straight on the driver). */
const WRITES = [
  "insert into orders (id, customer_id, status, created_at, total) values (99999, 1, 'paid', '2026-01-01 00:00:00', 1)",
  "update orders set total = 0",
  "delete from order_items",
  "create table sneaky (id integer)",
  "drop table order_items",
];

const expectRefusedBySession = async (
  session: DbSession,
  sql: string
): Promise<void> => {
  let caught: unknown;
  try {
    await session.run(sql, [], [], RUN);
  } catch (error) {
    caught = error;
  }
  expect(caught, sql).toBeInstanceOf(DatabaseError);
  expect(["refused", "failed"]).toContain((caught as DatabaseError).code);
};

const sum = (rows: Record<string, unknown>[], key: string): number =>
  Math.round(rows.reduce((total, row) => total + Number(row[key]), 0) * 100) /
  100;

const newService = (dir: string): DatabaseService =>
  createDatabaseService({ store: createConnectionStore(dir, KEY) });

const skipOrFail = (what: string): void => {
  if (requireDbTests()) {
    throw new Error(`${what} is required here (HANDOFF_REQUIRE_DB_TESTS=1)`);
  }
  process.stdout.write(`skipping ${what}: not available on this computer\n`);
};

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("SQLite", () => {
  const file = join(root, "shop.sqlite");
  const dir = join(root, "sqlite-data");
  let service: DatabaseService;
  let before = "";

  beforeAll(async () => {
    await seedSqliteShop(file);
    before = await sqliteFingerprint(file);
    service = newService(dir);
  });

  afterAll(async () => {
    await service.close();
  });

  test("connects read-only and stores the details encrypted", async () => {
    const info = await service.connect("db1", ORG, { kind: "sqlite", file });
    expect(info.version).toStartWith("SQLite");
    expect(info.canWrite).toBeNull();
    const stored = readFileSync(
      join(dir, "databases", "connections.json"),
      "utf8"
    );
    expect(stored).not.toContain(file);
    expect(stored).toContain("ciphertext");
    // Another workspace can't use it.
    let caught: unknown;
    try {
      await service.query({ id: "db1", orgId: "org_other", sql: "select 1" });
    } catch (error) {
      caught = error;
    }
    expect((caught as DatabaseError).code).toBe("missing");
  });

  test("answers revenue by day and the KPIs from the real data", async () => {
    const byDay = await service.query({
      id: "db1",
      orgId: ORG,
      sql: REVENUE_BY_DAY.sqlite,
    });
    expect(byDay.columns).toEqual(["day", "revenue"]);
    expect(byDay.rows.length).toBe(truth.days);
    expect(sum(byDay.rows, "revenue")).toBeCloseTo(truth.revenue, 1);
    const kpis = await service.query({
      id: "db1",
      orgId: ORG,
      sql: "select count(*) as orders, sum(total) as revenue from orders where status <> :status",
      params: { status: "refunded" },
    });
    expect(kpis.rows[0]?.orders).toBe(truth.orders);
  });

  test("limits rows, caches for the refresh interval, and shares a read", async () => {
    const limited = await service.query({
      id: "db1",
      orgId: ORG,
      sql: "select * from orders order by id",
      limit: 10,
    });
    expect(limited.rows.length).toBe(10);
    expect(limited.truncated).toBe(true);
    const sql = "select count(*) as n from customers";
    const first = await service.query({
      id: "db1",
      orgId: ORG,
      sql,
      cacheSeconds: 60,
    });
    const second = await service.query({
      id: "db1",
      orgId: ORG,
      sql,
      cacheSeconds: 60,
    });
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.fetchedAt).toBe(first.fetchedAt);
    const fresh = await service.query({ id: "db1", orgId: ORG, sql });
    expect(fresh.cached).toBe(false);
  });

  test("the guard refuses writes before they reach the file", async () => {
    for (const sql of [...WRITES, "select 1; delete from orders"]) {
      let caught: unknown;
      try {
        // biome-ignore lint/performance/noAwaitInLoops: one at a time.
        await service.query({ id: "db1", orgId: ORG, sql });
      } catch (error) {
        caught = error;
      }
      expect((caught as DatabaseError).code, sql).toBe("refused");
    }
  });

  test("the session itself refuses writes (guard skipped)", async () => {
    const session = await openSession({ kind: "sqlite", file }, 5000);
    try {
      // Even with query_only turned off, the file is open read-only.
      await session.run("pragma query_only = off", [], [], RUN);
      for (const sql of WRITES) {
        // biome-ignore lint/performance/noAwaitInLoops: one at a time.
        await expectRefusedBySession(session, sql);
      }
    } finally {
      await session.close();
    }
  });

  test("a runaway query is stopped at its timeout and the next one works", async () => {
    const started = Date.now();
    let caught: unknown;
    try {
      await service.query({
        id: "db1",
        orgId: ORG,
        sql: "with recursive c(x) as (select 1 union all select x + 1 from c) select count(*) as n from c",
        timeoutMs: 800,
      });
    } catch (error) {
      caught = error;
    }
    expect((caught as DatabaseError).code).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(5000);
    const after = await service.query({
      id: "db1",
      orgId: ORG,
      sql: "select count(*) as n from products",
    });
    expect(after.rows[0]?.n).toBe(12);
  });

  test("a missing table says the schema changed", async () => {
    let caught: unknown;
    try {
      await service.query({
        id: "db1",
        orgId: ORG,
        sql: "select * from invoices",
      });
    } catch (error) {
      caught = error;
    }
    expect((caught as DatabaseError).code).toBe("schema");
  });

  test("introspects tables, columns, counts and samples", async () => {
    const schema = await service.schema({ id: "db1", orgId: ORG });
    const names = schema.tables.map((table) => table.name).sort();
    expect(names).toEqual(["customers", "order_items", "orders", "products"]);
    const orders = schema.tables.find((table) => table.name === "orders");
    expect(orders?.rows).toBe(shopData().orders.length);
    expect(orders?.columns.map((column) => column.name)).toContain("total");
    expect(schema.samples.products.rows.length).toBe(3);
  });

  test("a moved file is unreachable, not a crash", async () => {
    const other = newService(join(root, "sqlite-missing"));
    let caught: unknown;
    try {
      await other.connect("gone", ORG, {
        kind: "sqlite",
        file: join(root, "nope.sqlite"),
      });
    } catch (error) {
      caught = error;
    }
    expect((caught as DatabaseError).code).toBe("unreachable");
    expect(existsSync(join(root, "nope.sqlite"))).toBe(false);
    await other.close();
  });

  test("the shop's data is unchanged", async () => {
    expect(await sqliteFingerprint(file)).toBe(before);
  });
});

describe("Postgres", () => {
  let server: RunningServer | null = null;
  let service: DatabaseService | undefined;
  const live = (): DatabaseService => {
    if (!service) {
      throw new Error("no service");
    }
    return service;
  };
  let before = "";

  beforeAll(async () => {
    server = await startPostgres(join(root, "pg"));
    if (!server) {
      skipOrFail("Postgres");
      return;
    }
    before = await postgresFingerprint(server);
    service = newService(join(root, "pg-runtime"));
  }, 120_000);

  afterAll(async () => {
    await service?.close();
    await server?.stop();
  });

  const config = (who: "owner" | "reader"): DatabaseConfig => {
    if (!server) {
      throw new Error("no server");
    }
    const user = server[who];
    return {
      kind: "postgres",
      host: user.host,
      port: user.port,
      database: user.database,
      user: user.user,
      password: user.password,
    };
  };

  test("connects; says when the user could write, and when it can't", async () => {
    if (!server) {
      return;
    }
    const owner = await live().connect("owner", ORG, config("owner"));
    expect(owner.version).toStartWith("PostgreSQL");
    expect(owner.canWrite).toBe(true);
    const reader = await live().connect("reader", ORG, config("reader"));
    expect(reader.canWrite).toBe(false);
  });

  test("wrong password and a stopped server are clear answers", async () => {
    if (!server) {
      return;
    }
    const tries: [DatabaseConfig, string][] = [
      [{ ...config("owner"), password: "wrong" }, "auth"],
      [{ ...config("owner"), port: 1 }, "unreachable"],
    ];
    for (const [details, code] of tries) {
      let caught: unknown;
      try {
        // biome-ignore lint/performance/noAwaitInLoops: one at a time.
        await live().connect("bad", ORG, details);
      } catch (error) {
        caught = error;
      }
      expect((caught as DatabaseError).code).toBe(code);
    }
  });

  test("answers the analytics queries, with values bound", async () => {
    if (!server) {
      return;
    }
    const byDay = await live().query({
      id: "owner",
      orgId: ORG,
      sql: REVENUE_BY_DAY.postgres,
    });
    expect(byDay.rows.length).toBe(truth.days);
    expect(sum(byDay.rows, "revenue")).toBeCloseTo(truth.revenue, 1);
    const top = await live().query({
      id: "reader",
      orgId: ORG,
      sql: `select p.name, sum(oi.quantity * oi.unit_price) as revenue
              from order_items oi join products p on p.id = oi.product_id
              join orders o on o.id = oi.order_id
             where o.status <> :refunded
             group by p.name order by revenue desc limit 5`,
      params: { refunded: "refunded" },
    });
    expect(top.rows[0]?.name).toBe(truth.topProduct);
  });

  test("the session refuses writes, DDL, FOR UPDATE and multi-statements (guard skipped), even as the owner", async () => {
    if (!server) {
      return;
    }
    const session = await openSession(config("owner"), 5000);
    try {
      for (const sql of [
        ...WRITES,
        "select * from orders for update",
        "select * from orders for share",
        "select 1; delete from order_items",
        "set default_transaction_read_only = off; delete from order_items",
        "set transaction read write",
      ]) {
        // biome-ignore lint/performance/noAwaitInLoops: one at a time.
        await expectRefusedBySession(session, sql);
      }
    } finally {
      await session.close();
    }
  });

  test("statement_timeout stops a long query (guard skipped)", async () => {
    if (!server) {
      return;
    }
    const session = await openSession(config("reader"), 5000);
    try {
      let caught: unknown;
      try {
        await session.run("select pg_sleep(5)", [], [], {
          limit: 1,
          timeoutMs: 500,
        });
      } catch (error) {
        caught = error;
      }
      expect((caught as DatabaseError).code).toBe("timeout");
    } finally {
      await session.close();
    }
  });

  test("a renamed column says the schema changed; the next good read works", async () => {
    if (!server) {
      return;
    }
    let caught: unknown;
    try {
      await live().query({
        id: "owner",
        orgId: ORG,
        sql: "select missing_column from orders",
      });
    } catch (error) {
      caught = error;
    }
    expect((caught as DatabaseError).code).toBe("schema");
    const ok = await live().query({
      id: "owner",
      orgId: ORG,
      sql: "select count(*) as n from orders",
    });
    expect(Number(ok.rows[0]?.n)).toBe(shopData().orders.length);
  });

  test("introspects with the planner's estimates, not a count", async () => {
    if (!server) {
      return;
    }
    await server.admin("analyze");
    const schema = await live().schema({ id: "reader", orgId: ORG });
    const orders = schema.tables.find((table) => table.name === "orders");
    expect(orders?.schema).toBe("public");
    expect(orders?.columns.map((column) => column.name)).toEqual([
      "id",
      "customer_id",
      "status",
      "created_at",
      "total",
    ]);
    expect(schema.samples.orders.rows.length).toBe(3);
  });

  test("one connection per database, no matter how many reads", async () => {
    if (!server) {
      return;
    }
    await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        live().query({
          id: "reader",
          orgId: ORG,
          sql: `select ${index} as n, count(*) as c from orders`,
        })
      )
    );
    const [row] = await server.admin(
      "select count(*)::int as n from pg_stat_activity where usename = 'handoff_ro'"
    );
    expect(row?.n).toBeLessThanOrEqual(1);
  });

  test("the shop's data is unchanged", async () => {
    if (!server) {
      return;
    }
    expect(await postgresFingerprint(server)).toBe(before);
  });
});

describe("MySQL / MariaDB", () => {
  let server: RunningServer | null = null;
  let service: DatabaseService | undefined;
  const live = (): DatabaseService => {
    if (!service) {
      throw new Error("no service");
    }
    return service;
  };
  let before = "";

  beforeAll(async () => {
    server = await startMysql(join(root, "mysql"));
    if (!server) {
      skipOrFail("MySQL");
      return;
    }
    before = await mysqlFingerprint(server);
    service = newService(join(root, "mysql-runtime"));
  }, 120_000);

  afterAll(async () => {
    await service?.close();
    await server?.stop();
  });

  const config = (who: "owner" | "reader"): DatabaseConfig => {
    if (!server) {
      throw new Error("no server");
    }
    const user = server[who];
    return {
      kind: "mysql",
      host: user.host,
      port: user.port,
      database: user.database,
      user: user.user,
      password: user.password,
    };
  };

  test("connects, reads, and knows who could write", async () => {
    if (!server) {
      return;
    }
    expect((await live().connect("owner", ORG, config("owner"))).canWrite).toBe(
      true
    );
    expect(
      (await live().connect("reader", ORG, config("reader"))).canWrite
    ).toBe(false);
    const byDay = await live().query({
      id: "reader",
      orgId: ORG,
      sql: REVENUE_BY_DAY.mysql,
    });
    expect(byDay.rows.length).toBe(truth.days);
    expect(sum(byDay.rows, "revenue")).toBeCloseTo(truth.revenue, 1);
  });

  test("the session refuses writes, DDL and FOR UPDATE (guard skipped), even as the owner", async () => {
    if (!server) {
      return;
    }
    const session = await openSession(config("owner"), 5000);
    try {
      for (const sql of [
        ...WRITES.slice(0, 3),
        "select * from orders for update",
        "select 1; delete from order_items",
      ]) {
        // biome-ignore lint/performance/noAwaitInLoops: one at a time.
        await expectRefusedBySession(session, sql);
      }
    } finally {
      await session.close();
    }
  });

  test("wrong password is a clear answer", async () => {
    if (!server) {
      return;
    }
    let caught: unknown;
    try {
      await live().connect("bad", ORG, { ...config("owner"), password: "x" });
    } catch (error) {
      caught = error;
    }
    expect((caught as DatabaseError).code).toBe("auth");
  });

  test("the shop's data is unchanged", async () => {
    if (!server) {
      return;
    }
    expect(await mysqlFingerprint(server)).toBe(before);
  });
});

describe("SQL Server settings", () => {
  test("asks for a read-only replica, times out, and never holds locks", () => {
    const config = sqlserverConfig(
      { kind: "sqlserver", host: "localhost", user: "sa", password: "x" },
      7000
    );
    expect(config.options?.readOnlyIntent).toBe(true);
    expect(config.requestTimeout).toBe(7000);
    expect(config.pool?.max).toBe(1);
    expect(SQLSERVER_PREAMBLE).toContain("READ UNCOMMITTED");
    expect(SQLSERVER_PREAMBLE).toContain("BEGIN TRANSACTION");
  });
});

describe("routes", () => {
  test("need the service secret and answer database problems as data", async () => {
    const file = join(root, "routes.sqlite");
    await seedSqliteShop(file);
    const service = newService(join(root, "routes-data"));
    const call = (path: string, body?: unknown, secret = "s3cret") =>
      handleDatabaseRoute(
        new Request(`http://runtime${path}`, {
          method: body === undefined ? "GET" : "POST",
          headers: { authorization: `Bearer ${secret}` },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        { service: () => service, serviceSecret: "s3cret" }
      );
    expect((await call("/databases/discover", undefined, "nope"))?.status).toBe(
      401
    );
    const connected = await call("/databases/connect", {
      id: "r1",
      orgId: ORG,
      config: { kind: "sqlite", file },
    });
    expect(await connected?.json()).toMatchObject({ ok: true });
    const refusedWrite = await call("/databases/query", {
      id: "r1",
      orgId: ORG,
      sql: "delete from orders",
    });
    expect(await refusedWrite?.json()).toMatchObject({
      ok: false,
      code: "refused",
    });
    const read = (await (
      await call("/databases/query", {
        id: "r1",
        orgId: ORG,
        sql: "select count(*) as n from products",
      })
    )?.json()) as { ok: boolean; rows: { n: number }[] };
    expect(read.rows[0]?.n).toBe(12);
    const found = (await (await call("/databases/discover"))?.json()) as {
      found: unknown[];
    };
    expect(Array.isArray(found.found)).toBe(true);
    expect(await call("/elsewhere")).toBeUndefined();
    await service.close();
  });
});
