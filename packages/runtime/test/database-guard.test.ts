import { describe, expect, test } from "bun:test";
import type { DatabaseKind } from "../src/local/databases/model.ts";
import { guardSql } from "../src/local/databases/sql-guard.ts";

// The statement allowlist (sql-guard.ts): a real parser per dialect, one
// plain SELECT only. The session-level layer is proven against real
// databases in databases.test.ts.

const KINDS: DatabaseKind[] = ["postgres", "mysql", "sqlite", "sqlserver"];

const refused = (sql: string, kind: DatabaseKind): string => {
  const result = guardSql(sql, kind);
  if (result.ok) {
    throw new Error(`${kind} allowed: ${sql}`);
  }
  return result.message;
};

const allowed = (sql: string, kind: DatabaseKind) => {
  const result = guardSql(sql, kind);
  if (!result.ok) {
    throw new Error(`${kind} refused "${sql}": ${result.message}`);
  }
  return result;
};

describe("reads are allowed", () => {
  test("plain selects, joins, CTEs, unions and aggregates in every dialect", () => {
    for (const kind of KINDS) {
      allowed("select * from orders", kind);
      allowed(
        "select p.name, sum(oi.quantity * oi.unit_price) as revenue from order_items oi join products p on p.id = oi.product_id group by p.name order by revenue desc",
        kind
      );
      allowed(
        "with paid as (select * from orders where status <> 'refunded') select count(*) as n from paid",
        kind
      );
      allowed("select id from orders union all select id from customers", kind);
      allowed("select * from orders;", kind);
    }
  });

  test("dialect-specific analytics", () => {
    allowed(
      "select date_trunc('day', created_at)::date as day, sum(total) as revenue from orders where status <> 'refunded' and created_at >= :from group by 1 order by 1",
      "postgres"
    );
    allowed(
      "select count(*) filter (where status = 'paid') as paid from orders",
      "postgres"
    );
    allowed(
      "select strftime('%Y-%m-%d', created_at) as day, sum(total) as revenue from orders group by day",
      "sqlite"
    );
    allowed(
      "select date(created_at) as day, sum(total) as revenue from orders group by date(created_at)",
      "mysql"
    );
    allowed("select top 5 * from orders with (nolock)", "sqlserver");
  });
});

describe("anything else is refused", () => {
  const writes = [
    "insert into orders (id) values (999)",
    "update orders set total = 0",
    "delete from orders",
    "drop table orders",
    "create table x (id int)",
    "alter table orders add column x int",
    "truncate table orders",
  ];

  test("writes and DDL, in every dialect", () => {
    for (const kind of KINDS) {
      for (const sql of writes) {
        refused(sql, kind);
      }
    }
  });

  test("more than one statement, even when the first is a read", () => {
    for (const kind of KINDS) {
      expect(refused("select 1; delete from orders", kind)).toBeTruthy();
      expect(refused("select 1; select 2", kind)).toContain("One statement");
    }
  });

  test("row locks: FOR UPDATE / FOR SHARE / LOCK IN SHARE MODE / lock hints", () => {
    refused("select * from orders for update", "postgres");
    refused("select * from orders for share", "postgres");
    refused("select * from orders for no key update", "postgres");
    expect(refused("select * from orders for update", "mysql")).toContain(
      "Row locks"
    );
    refused("select * from orders lock in share mode", "mysql");
    expect(
      refused("select * from orders with (updlock)", "sqlserver")
    ).toContain("UPDLOCK");
    refused("select * from orders with (holdlock, rowlock)", "sqlserver");
  });

  test("SELECT ... INTO makes a table or writes a file", () => {
    refused("select * into copy_of_orders from orders", "postgres");
    refused("select * from orders into outfile '/tmp/orders.csv'", "mysql");
    refused("select * into copy_of_orders from orders", "sqlserver");
  });

  test("a data-modifying CTE", () => {
    refused(
      "with gone as (delete from orders returning *) select * from gone",
      "postgres"
    );
  });

  test("functions that sleep, lock, change settings or reach outside", () => {
    expect(refused("select pg_sleep(10)", "postgres")).toContain("pg_sleep");
    refused(
      "select set_config('default_transaction_read_only', 'off', false)",
      "postgres"
    );
    refused("select pg_advisory_lock(1)", "postgres");
    refused("select pg_terminate_backend(123)", "postgres");
    refused("select pg_read_file('/etc/passwd')", "postgres");
    refused("select nextval('orders_id_seq')", "postgres");
    refused(
      "select * from dblink('host=x', 'select 1') as t(a int)",
      "postgres"
    );
    refused("select sleep(5)", "mysql");
    refused("select benchmark(100000000, md5('x'))", "mysql");
    refused("select get_lock('x', 10)", "mysql");
    refused("select load_file('/etc/passwd')", "mysql");
    refused("select load_extension('evil')", "sqlite");
    refused("select writefile('/tmp/x', 'y')", "sqlite");
    refused(
      "select * from openrowset('SQLNCLI', 'x', 'select 1')",
      "sqlserver"
    );
  });

  test("statements that aren't SELECT at all", () => {
    for (const kind of KINDS) {
      refused("begin", kind);
      refused("grant select on orders to someone", kind);
    }
    refused("copy orders to '/tmp/orders.csv'", "postgres");
    refused("explain analyze delete from orders", "postgres");
    refused("set default_transaction_read_only = off", "postgres");
    refused("call cleanup()", "mysql");
    refused("pragma query_only = off", "sqlite");
    refused("attach database '/tmp/x.db' as x", "sqlite");
    refused("exec xp_cmdshell 'dir'", "sqlserver");
    refused("waitfor delay '00:00:10'", "sqlserver");
  });

  test("anything the parser can't read, and empty or huge queries", () => {
    refused("select * from where", "postgres");
    refused("   ", "sqlite");
    refused(`select '${"x".repeat(25_000)}'`, "mysql");
  });
});

describe("placeholders", () => {
  test(":name becomes the driver's own placeholder; strings, casts and comments stay", () => {
    const pg = allowed(
      "select created_at::date as day, ':not' as label from orders where created_at >= :from and created_at < :to and total > :from_total -- :ignored",
      "postgres"
    );
    expect(pg.text).toContain("created_at::date");
    expect(pg.text).toContain("':not'");
    expect(pg.text).toContain("created_at >= $1 and created_at < $2");
    expect(pg.text).toContain("total > $3");
    expect(pg.params).toEqual(["from", "to", "from_total"]);

    const repeated = allowed(
      "select * from orders where created_at >= :from or updated >= :from",
      "postgres"
    );
    expect(repeated.params).toEqual(["from"]);
    expect(repeated.text).toContain("$1 or updated >= $1");

    const mysql = allowed(
      "select * from orders where created_at >= :from and status = :status",
      "mysql"
    );
    expect(mysql.text).toContain("created_at >= ? and status = ?");
    expect(mysql.params).toEqual(["from", "status"]);

    const sqlite = allowed(
      "select * from orders where created_at >= :from or created_at <= :from",
      "sqlite"
    );
    expect(sqlite.params).toEqual(["from", "from"]);

    const mssql = allowed("select * from orders where id = :id", "sqlserver");
    expect(mssql.text).toContain("id = @id");
    expect(mssql.params).toEqual(["id"]);
  });
});
