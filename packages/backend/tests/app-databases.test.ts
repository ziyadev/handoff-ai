import { describe, expect, test } from "bun:test";
import {
  databaseParams,
  databaseRefreshSeconds,
  databaseRows,
  evaluateSources,
} from "../convex/appData";
import type { AppDefinition, DatabaseSource } from "../convex/appModel";
import { checkApp } from "../convex/appModel";
import { readOnlyUserSql } from "../convex/databaseModel";
import { shopAnalyticsApp } from "./fixtures/database-apps";

const errorOf = (raw: unknown): string => {
  const result = checkApp(raw);
  return result.ok ? "" : result.error;
};

const appOf = (raw: unknown): AppDefinition => {
  const result = checkApp(raw);
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.app;
};

describe("database sources in the app model", () => {
  test("the shop analytics app is valid for each dialect", () => {
    expect(errorOf(shopAnalyticsApp("postgres"))).toBe("");
    expect(errorOf(shopAnalyticsApp("sqlite"))).toBe("");
    expect(errorOf(shopAnalyticsApp("mysql"))).toBe("");
  });

  test("a source names a declared database, real :params and state keys", () => {
    const app = shopAnalyticsApp("postgres");
    expect(errorOf({ ...app, databases: undefined })).toContain(
      'no database "shop"'
    );
    expect(
      errorOf({
        ...app,
        sources: {
          ...app.sources,
          recent: { ...app.sources.recent, params: { nope: 1 } },
        },
      })
    ).toContain("the query has no :nope");
    expect(errorOf({ ...app, state: {} })).toContain('"days"');
    expect(
      errorOf({
        ...app,
        components: {
          ...app.components,
          revenue_chart: { ...app.components.revenue_chart, y: ["profit"] },
        },
      })
    ).toContain('no field "profit"');
  });

  test("refresh is between 30 s and a day; 120 s by default, the person's own wins", () => {
    const app = shopAnalyticsApp("postgres");
    expect(
      errorOf({
        ...app,
        sources: {
          ...app.sources,
          kpis: { ...app.sources.kpis, refresh_seconds: 5 },
        },
      })
    ).toContain("refresh_seconds");
    const checked = appOf(app);
    expect(databaseRefreshSeconds(checked)).toEqual({
      kpis: 120,
      by_day: 120,
      top_products: 120,
      recent: 120,
    });
    expect(databaseRefreshSeconds(checked, 600).kpis).toBe(600);
  });
});

describe("database rows", () => {
  const source = appOf(shopAnalyticsApp("postgres")).sources
    ?.by_day as DatabaseSource;

  test("rows are typed by the declared fields, columns matched by name", () => {
    const read = databaseRows(source, {
      columns: ["DAY", "revenue", "orders"],
      rows: [{ DAY: "2026-12-01", revenue: "120.50", orders: "3" }],
    });
    expect(read).toEqual({
      ok: true,
      total: 1,
      rows: [{ day: "2026-12-01", revenue: 120.5, orders: 3 }],
    });
  });

  test("a column the query no longer gives is a schema error", () => {
    const read = databaseRows(source, {
      columns: ["day", "amount"],
      rows: [{ day: "2026-12-01", amount: 1 }],
    });
    expect(read.ok).toBe(false);
    expect(read.ok ? "" : read.error).toContain('"revenue"');
  });

  test("params come from state and today; live rows feed the components", () => {
    const app = appOf(shopAnalyticsApp("postgres"));
    const kpis = app.sources?.kpis as DatabaseSource;
    expect(
      databaseParams(kpis, { state: { days: "30" }, today: "2026-12-29" })
    ).toEqual({ days: "30" });
    const sources = evaluateSources(
      app,
      {
        collections: {},
        computer: null,
        integrations: { kpis: [{ orders: 4, revenue: 100, average: 25 }] },
      },
      { days: "90" },
      "2026-12-29"
    );
    expect(sources.kpis).toEqual([{ orders: 4, revenue: 100, average: 25 }]);
    expect(sources.by_day).toEqual([]);
  });
});

describe("the read-only user suggestion", () => {
  test("Postgres, MySQL and SQL Server get SELECT-only users; SQLite none", () => {
    const pg = readOnlyUserSql({
      kind: "postgres",
      user: "handoff_ro",
      password: "it's",
      database: "shop",
    });
    expect(pg).toContain("GRANT SELECT ON ALL TABLES");
    expect(pg).toContain("default_transaction_read_only = on");
    expect(pg).toContain("'it''s'");
    expect(pg).not.toContain("INSERT");
    expect(
      readOnlyUserSql({
        kind: "mysql",
        user: "handoff_ro",
        password: "x",
        database: "shop",
      })
    ).toContain("GRANT SELECT ON shop.*");
    expect(
      readOnlyUserSql({
        kind: "sqlserver",
        user: "handoff_ro",
        password: "x",
        database: "shop",
      })
    ).toContain("db_datareader");
    expect(
      readOnlyUserSql({ kind: "sqlite", user: "", password: "", database: "" })
    ).toBeNull();
  });
});
