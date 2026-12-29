import { describe, expect, test } from "bun:test";
import type { Row } from "@handoff/backend/convex/appData";
import type { SpecApp } from "@handoff/backend/convex/appModel";
import { checkApp } from "@handoff/backend/convex/appModel";
import { shopAnalyticsApp } from "@handoff/backend/tests/fixtures/database-apps";
import { renderToReadableStream } from "react-dom/server";
import type { AppHandlers } from "../src/components/apps/app-runtime.tsx";
import { SpecAppView } from "../src/components/apps/app-view.tsx";
import { refreshLabel } from "../src/lib/app-databases.ts";
import type { IntegrationSourceState } from "../src/lib/apps.ts";

// Database sources in the web app: the shop analytics app drawn with the
// built-in components from rows read off the shop's database, and a failed
// read shown where its views would be while the rest keeps working.

const TODAY = "2026-12-29";

const specOf = (raw: unknown): SpecApp => {
  const checked = checkApp(raw);
  if (!checked.ok || checked.app.kind !== "spec") {
    throw new Error(checked.ok ? "not a spec app" : checked.error);
  }
  return checked.app;
};

const handlers: AppHandlers = {
  addRecord: () => Promise.resolve(),
  updateRecord: () => Promise.resolve(),
  deleteRecords: () => Promise.resolve(),
  ask: () => Promise.resolve("Asked."),
  refresh: () => Promise.resolve(),
  openUrl: () => Promise.resolve(),
};

const ok = (rows: Row[]): IntegrationSourceState => ({
  status: "ok",
  rows,
  total: rows.length,
  fetchedAt: 1,
  cached: false,
});

const read: Record<string, IntegrationSourceState> = {
  kpis: ok([{ orders: 42, revenue: 5321.5, average: 126.7 }]),
  by_day: ok([
    { day: "2026-12-27", revenue: 900, orders: 7 },
    { day: "2026-12-28", revenue: 1200, orders: 9 },
  ]),
  top_products: ok([
    { product: "Ceramic Mug", revenue: 830, units: 41 },
    { product: "Linen Apron", revenue: 610, units: 12 },
  ]),
  recent: ok([
    {
      order_id: 1201,
      customer: "Maya Haddad",
      status: "paid",
      total: 64,
      placed: "2026-12-28",
    },
  ]),
};

const draw = async (states: Record<string, IntegrationSourceState>) => {
  const rows: Record<string, readonly Row[]> = {};
  for (const [sourceId, state] of Object.entries(states)) {
    if (state.status === "ok") {
      rows[sourceId] = state.rows;
    }
  }
  const stream = await renderToReadableStream(
    <SpecAppView
      app={specOf(shopAnalyticsApp("postgres"))}
      handlers={handlers}
      inputs={{ collections: {}, computer: [], integrations: rows }}
      integrations={states}
      today={TODAY}
    />
  );
  await stream.allReady;
  return await new Response(stream).text();
};

describe("database sources", () => {
  test("KPIs, charts and the orders table from the shop's database", async () => {
    const html = await draw(read);
    expect(html).toContain("$5,321.50");
    expect(html).toContain("$126.70");
    expect(html).toContain("Ceramic Mug");
    expect(html).toContain("Maya Haddad");
    expect(html).toContain("Revenue by day");
    expect(html).not.toContain("data-integration-gate");
  });

  test("a failed read says so where its views are; the rest still shows", async () => {
    const html = await draw({
      ...read,
      top_products: {
        status: "error",
        integration: "",
        name: "Shop database",
        database: "shop",
        code: "schema",
        message: 'The query no longer gives "product".',
      },
    });
    expect(html).toContain("data-integration-gate");
    expect(html).toContain("Couldn&#x27;t read Shop database");
    expect(html).toContain("$5,321.50");
    expect(html).toContain("Maya Haddad");
    // The database's own card says it (not the integrations banner).
    expect(html).not.toContain("data-integration-banner");
  });

  test("refresh choices read as minutes", () => {
    expect(refreshLabel(120)).toBe("Every 2 min");
    expect(refreshLabel(3600)).toBe("Every hour");
  });
});
