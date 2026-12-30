import { describe, expect, test } from "bun:test";
import { groupRows } from "../convex/appData";
import { checkApp } from "../convex/appModel";
import { totalsOf } from "../convex/artifactModel";

// Totals follow what a field measures (an agent reading a collection gets
// no sum of unit prices), and dates group by quarter too.

describe("totals and quarters", () => {
  test("an agent's totals add up amounts, not rates, scores or ids", () => {
    const totals = totalsOf(
      [
        { key: "qty", label: "Qty", type: "number" },
        { key: "amount", label: "Amount", type: "money", measure: "amount" },
        { key: "price", label: "Price", type: "money", measure: "rate" },
        { key: "stars", label: "Stars", type: "number", measure: "score" },
        { key: "code", label: "Code", type: "number", measure: "id" },
      ],
      [
        { qty: 2, amount: 20, price: 10, stars: 4, code: 7 },
        { qty: 1, amount: 15, price: 15, stars: 5, code: 8 },
      ]
    );
    expect(totals.sums).toEqual({ qty: 3, amount: 35 });
  });

  test("a field's measure is part of an app's definition", () => {
    const checked = checkApp({
      kind: "spec",
      schema: 1,
      name: "Stock",
      description: "Products and prices.",
      icon: "package",
      accent: "brand",
      collections: {
        products: {
          label: "Products",
          fields: [
            { key: "name", label: "Name", type: "text" },
            { key: "price", label: "Price", type: "money", measure: "rate" },
          ],
        },
      },
      sources: { products: { kind: "records", collection: "products" } },
      pages: [{ id: "home", title: "Stock", children: ["table"] }],
      components: {
        table: {
          type: "table",
          source: "products",
          totals: true,
          columns: [{ field: "name" }, { field: "price", aggregate: "avg" }],
        },
      },
    });
    expect(checked.ok).toBe(true);
    const bad = checkApp({
      kind: "spec",
      schema: 1,
      name: "Stock",
      description: "Products.",
      icon: "package",
      accent: "brand",
      collections: {
        products: {
          label: "Products",
          fields: [
            { key: "price", label: "Price", type: "money", measure: "x" },
          ],
        },
      },
      pages: [{ id: "home", title: "Stock", children: [] }],
      components: {},
    });
    expect(bad.ok).toBe(false);
  });

  test("dates group by quarter, in order", () => {
    const rows = groupRows(
      [
        { day: "2026-11-02", amount: 5 },
        { day: "2026-01-15", amount: 1 },
        { day: "2026-03-31", amount: 2 },
        { day: "2026-04-01", amount: 3 },
        { day: "2025-12-31", amount: 4 },
      ],
      {
        by: "day",
        bucket: "quarter",
        values: { amount: { agg: "sum", field: "amount" } },
      }
    );
    expect(rows).toEqual([
      { day: "2025-Q4", amount: 4 },
      { day: "2026-Q1", amount: 3 },
      { day: "2026-Q2", amount: 3 },
      { day: "2026-Q4", amount: 5 },
    ]);
  });
});
