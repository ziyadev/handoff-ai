import { describe, expect, test } from "bun:test";
import type { StoredRecord } from "../convex/appData";
import { evaluateSources, joinRows } from "../convex/appData";
import type { SpecApp } from "../convex/appModel";
import { checkApp, localizeApp, pageTrail } from "../convex/appModel";
import {
  agencyCrmApp,
  agencyRecords,
  gymClubApp,
  gymRecords,
  shopErpApp,
  shopRecords,
} from "./fixtures/complex-apps";

// Multi-page apps on the kit: nested pages, detail pages that take the
// record they show from state (kept in the link), lookups and rollups
// across collections, boards, timetables and side sheets.

const TODAY = "2026-12-29";

const stored = (
  groups: Record<string, Record<string, unknown>[]>
): Record<string, StoredRecord[]> =>
  Object.fromEntries(
    Object.entries(groups).map(([name, rows]) => [
      name,
      rows.map((values, index) => ({
        _id: `${name}_${String(index)}`,
        _creationTime: index,
        values,
      })) as unknown as StoredRecord[],
    ])
  );

const sourcesOf = (
  app: unknown,
  records: Record<string, Record<string, unknown>[]>,
  state: Record<string, string> = {}
) => {
  const parsed = checkApp(app);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return evaluateSources(
    parsed.app,
    { collections: stored(records), computer: [] },
    { ...((parsed.app as SpecApp).state ?? {}), ...state },
    TODAY
  );
};

describe("complex apps", () => {
  test.each([
    ["shop ERP", shopErpApp],
    ["gym", gymClubApp],
    ["agency CRM", agencyCrmApp],
  ])("the %s is a valid spec app", (_, app) => {
    const result = checkApp(app);
    expect(result.ok ? "ok" : result.error).toBe("ok");
  });

  test("detail pages sit under their list: a trail for breadcrumbs", () => {
    const app = checkApp(shopErpApp);
    if (!(app.ok && app.app.kind === "spec")) {
      throw new Error("not a spec app");
    }
    expect(pageTrail(app.app, "supplier").map((page) => page.id)).toEqual([
      "supplier",
      "suppliers",
      "products",
    ]);
  });

  test("an order's page shows its lines with product names, its customer looked up", () => {
    const records = shopRecords(TODAY);
    const sources = sourcesOf(shopErpApp, records, { order_id: "orders_3" });
    const [order] = sources.order ?? [];
    expect(order?.number).toBe("SO-2404");
    expect(order?.customer_name).toBe(
      records.customers.find((each) => each.code === order?.customer)?.name
    );
    expect(sources.order_lines?.length).toBe(2);
    expect(sources.order_lines?.every((line) => line.order === "SO-2404")).toBe(
      true
    );
    expect(typeof sources.order_lines?.[0]?.product_name).toBe("string");
  });

  test("a customer's lifetime value is the rollup of their orders (not cancelled)", () => {
    const records = shopRecords(TODAY);
    const sources = sourcesOf(shopErpApp, records, {
      customer_id: "customers_0",
    });
    const code = records.customers[0]?.code;
    const expected = records.orders
      .filter((each) => each.customer === code && each.status !== "Cancelled")
      .reduce((sum, each) => sum + Number(each.total), 0);
    expect(sources.customer?.[0]?.lifetime).toBe(expected);
    expect(
      sources.customer_orders?.every((each) => each.customer === code)
    ).toBe(true);
  });

  test("a supplier's page lists only their products; stock below reorder is flagged", () => {
    const sources = sourcesOf(shopErpApp, shopRecords(TODAY), {
      supplier_id: "suppliers_0",
    });
    expect(sources.supplier_products?.map((each) => each.sku)).toEqual([
      "P-100",
      "P-101",
      "P-102",
    ]);
    const lamp = sources.products?.find((each) => each.sku === "P-101");
    expect(lamp?.stock_state).toBe("Reorder");
    expect(lamp?.supplier_name).toBe("Lumen Works");
  });

  test("a class's roster joins members; the timetable reads weekdays", () => {
    const sources = sourcesOf(gymClubApp, gymRecords(TODAY), {
      class_id: "classes_0",
    });
    expect(sources.class?.[0]?.code).toBe("CL-01");
    expect(sources.roster?.length).toBe(sources.class?.[0]?.booked);
    expect(sources.roster?.every((each) => typeof each.name === "string")).toBe(
      true
    );
  });

  test("the gym is fully translated to Arabic", () => {
    const app = checkApp(gymClubApp);
    if (!(app.ok && app.app.kind === "spec")) {
      throw new Error("not a spec app");
    }
    const arabic = localizeApp(app.app, "ar");
    expect(arabic.pages.find((page) => page.id === "billing")?.title).toBe(
      "الفوترة"
    );
  });

  test("a deal's page reads its activity, its company's people and its files", () => {
    const records = agencyRecords(TODAY);
    const sources = sourcesOf(agencyCrmApp, records, { deal_id: "deals_1" });
    const [, deal] = records.deals;
    expect(sources.deal?.[0]?.title).toBe(deal?.title);
    expect(sources.deal_activity?.length).toBeGreaterThan(1);
    expect(
      sources.deal_contacts?.every((each) => each.company === deal?.company)
    ).toBe(true);
    expect(sources.deal_files?.length).toBeGreaterThan(0);
  });

  test("checks: a parent that isn't a page, a loop, an unknown param, a sheet's state", () => {
    const broken = structuredClone(shopErpApp) as unknown as SpecApp;
    const page = (id: string) => {
      const found = broken.pages.find((each) => each.id === id);
      if (!found) {
        throw new Error(id);
      }
      return found;
    };
    page("order").parent = "nowhere";
    page("products").parent = "suppliers";
    page("customer").param = "who";
    const result = checkApp(broken);
    expect(result.ok).toBe(false);
    const error = result.ok ? "" : result.error;
    expect(error).toContain('pages.order.parent: no page "nowhere"');
    expect(error).toContain("in a loop");
    expect(error).toContain('pages.customer.param: no state key "who"');
  });

  test("navigate can set state on the way; the key must exist", () => {
    const broken = structuredClone(shopErpApp) as unknown as Record<
      string,
      Record<string, Record<string, unknown>>
    >;
    const table = broken.components.orders_table as Record<string, unknown>;
    table.on_row_click = {
      kind: "navigate",
      page: "order",
      set: { order_key: { expr: "row", field: "_id" } },
    };
    const result = checkApp(broken);
    expect(result.ok ? "" : result.error).toContain('no state key "order_key"');
  });
});

describe("lookups", () => {
  test("joinRows copies the match's fields, null when there's none", () => {
    const rows = joinRows(
      [{ customer: "C-1" }, { customer: "c-1 " }, { customer: "C-9" }],
      [
        {
          source: "people",
          on: "customer",
          key: "code",
          fields: { who: "name" },
        },
      ],
      { people: [{ code: "C-1", name: "Amina" }] }
    );
    expect(rows.map((each) => each.who)).toEqual(["Amina", "Amina", null]);
  });
});
