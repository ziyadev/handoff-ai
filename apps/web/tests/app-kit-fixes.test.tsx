import { describe, expect, test } from "bun:test";
import type { StoredRecord } from "@handoff/backend/convex/appData";
import {
  bucketLabel,
  bucketOf,
  columnAggregate,
  totalOf,
} from "@handoff/backend/convex/appData";
import type { SpecApp } from "@handoff/backend/convex/appModel";
import { checkApp } from "@handoff/backend/convex/appModel";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import {
  BOARD_TABS_BELOW,
  boardLayout,
  nearestInDirection,
} from "../src/components/apps/app-board.tsx";
import { chartLabels, labelStep } from "../src/components/apps/app-chart.tsx";
import type { AppHandlers } from "../src/components/apps/app-runtime.tsx";
import { columnTotals } from "../src/components/apps/app-table.tsx";
import { SpecAppView } from "../src/components/apps/app-view.tsx";

// The app kit's general fixes: totals follow what a column means, boards
// fit a narrow screen and drag from touch and the keyboard, and charts
// label date buckets in the reader's language, right to left in Arabic.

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

const renderAll = async (node: ReactNode): Promise<string> => {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  return await new Response(stream).text();
};

const stored = (
  name: string,
  rows: Record<string, unknown>[]
): Record<string, StoredRecord[]> => ({
  [name]: rows.map(
    (values, index) =>
      ({
        _id: `${name}_${String(index)}`,
        createdAt: index,
        updatedAt: index,
        values,
      }) as unknown as StoredRecord
  ),
});

const draw = async (
  app: SpecApp,
  name: string,
  rows: Record<string, unknown>[],
  language?: string
) =>
  await renderAll(
    <SpecAppView
      app={app}
      handlers={handlers}
      inputs={{ collections: stored(name, rows), computer: [] }}
      today={TODAY}
      {...(language ? { initialLanguage: language } : {})}
    />
  );

// ---- Totals -----------------------------------------------------------------------------------

const orderLines = specOf({
  kind: "spec",
  schema: 1,
  name: "Order lines",
  description: "Lines of each order.",
  icon: "store",
  accent: "brand",
  collections: {
    lines: {
      label: "Lines",
      fields: [
        { key: "item", label: "Item", type: "text" },
        { key: "order_no", label: "Order", type: "number", measure: "id" },
        { key: "qty", label: "Qty", type: "number" },
        {
          key: "unit_price",
          label: "Unit price",
          type: "money",
          currency: "USD",
          measure: "rate",
        },
        { key: "amount", label: "Amount", type: "money", currency: "USD" },
        { key: "rating", label: "Rating", type: "number", measure: "score" },
        { key: "discount", label: "Discount", type: "number" },
        { key: "gift", label: "Gift", type: "yesno" },
      ],
    },
  },
  sources: {
    lines: { kind: "records", collection: "lines" },
    by_item: {
      kind: "records",
      collection: "lines",
      group: {
        by: "item",
        values: {
          lines: { agg: "count" },
          revenue: { agg: "sum", field: "amount" },
          avg_price: { agg: "avg", field: "unit_price" },
        },
      },
    },
  },
  pages: [{ id: "home", title: "Lines", children: ["table", "groups"] }],
  components: {
    table: {
      type: "table",
      source: "lines",
      totals: true,
      columns: [
        { field: "item" },
        { field: "order_no" },
        { field: "qty" },
        { field: "unit_price" },
        { field: "amount" },
        { field: "rating" },
        { field: "discount", format: "percent" },
        { field: "gift", aggregate: "count" },
      ],
    },
    groups: {
      type: "table",
      source: "by_item",
      totals: true,
      columns: [
        { field: "item" },
        { field: "lines" },
        { field: "revenue" },
        { field: "avg_price" },
      ],
    },
  },
});

const LINES = [
  {
    item: "Roses",
    order_no: 1001,
    qty: 3,
    unit_price: 12,
    amount: 36,
    rating: 4,
    discount: 10,
    gift: true,
  },
  {
    item: "Tulips",
    order_no: 1002,
    qty: 2,
    unit_price: 8.5,
    amount: 17,
    rating: 5,
    discount: 0,
    gift: false,
  },
  {
    item: "Roses",
    order_no: 1003,
    qty: 1,
    unit_price: 12,
    amount: 12,
    rating: 3,
    discount: 20,
    gift: true,
  },
];

const FOOTER = /<tfoot[^>]*>(?<cells>.*?)<\/tfoot>/gsu;

describe("totals follow what a column means", () => {
  test("money and amounts add up; a unit price, percent, score or id does not", () => {
    expect(columnAggregate({}, { type: "money" })).toBe("sum");
    expect(columnAggregate({}, { type: "number" })).toBe("sum");
    expect(columnAggregate({}, { type: "money", measure: "rate" })).toBe(
      "none"
    );
    expect(columnAggregate({}, { type: "number", measure: "score" })).toBe(
      "avg"
    );
    expect(columnAggregate({}, { type: "number", measure: "id" })).toBe("none");
    expect(columnAggregate({ format: "percent" }, { type: "number" })).toBe(
      "none"
    );
    expect(columnAggregate({}, { type: "text" })).toBe("none");
    expect(columnAggregate({}, { type: "date" })).toBe("none");
    expect(columnAggregate({ format: "money" }, null)).toBe("sum");
    expect(columnAggregate({}, null)).toBe("none");
    expect(columnAggregate({ aggregate: "max" }, { type: "money" })).toBe(
      "max"
    );
    expect(columnAggregate({ aggregate: "none" }, { type: "money" })).toBe(
      "none"
    );
  });

  test("a group's count and sum add up; its average, min and max do not", () => {
    expect(columnAggregate({}, { type: "number", groupAgg: "count" })).toBe(
      "sum"
    );
    expect(columnAggregate({}, { type: "money", groupAgg: "sum" })).toBe("sum");
    expect(columnAggregate({}, { type: "money", groupAgg: "avg" })).toBe(
      "none"
    );
    expect(columnAggregate({}, { type: "number", groupAgg: "max" })).toBe(
      "none"
    );
  });

  test("count counts filled values and yeses; an average skips blanks", () => {
    const rows = [{ v: 2, ok: true }, { v: null, ok: false }, { v: 4 }];
    expect(totalOf(rows, "v", "sum")).toBe(6);
    expect(totalOf(rows, "v", "avg")).toBe(3);
    expect(totalOf(rows, "v", "min")).toBe(2);
    expect(totalOf(rows, "v", "count")).toBe(2);
    expect(totalOf(rows, "ok", "count")).toBe(1);
    expect(totalOf(rows, "v", "none")).toBeNull();
    expect(totalOf([], "v", "avg")).toBeNull();
  });

  test("the order lines table totals quantity and amount, not the unit price", () => {
    const { table } = orderLines.components;
    if (table?.type !== "table") {
      throw new Error("no table");
    }
    const totals = columnTotals(orderLines, "lines", table.columns, LINES);
    expect(
      Object.fromEntries(
        totals.map((each) => [each.field, [each.aggregate, each.value]])
      )
    ).toEqual({
      item: ["none", null],
      order_no: ["none", null],
      qty: ["sum", 6],
      unit_price: ["none", null],
      amount: ["sum", 65],
      rating: ["avg", 4],
      discount: ["none", null],
      gift: ["count", 2],
    });
  });

  test("drawn: the footer shows the sums and the average, nothing under the unit price", async () => {
    const html = await draw(orderLines, "lines", LINES);
    const footers = [...html.matchAll(FOOTER)].map(
      (each) => each.groups?.cells ?? ""
    );
    expect(footers).toHaveLength(2);
    const [lines = "", groups = ""] = footers;
    expect(lines).toContain(">Total<");
    expect(lines).toContain("$65.00");
    expect(lines).toContain(">6<");
    expect(lines).toContain(">Avg<");
    expect(lines).not.toContain("$32.50");
    expect(lines).not.toContain("3,006");
    // Grouped: lines (count) and revenue (sum) add up; the average price doesn't.
    expect(groups).toContain(">3<");
    expect(groups).toContain("$65.00");
    expect(groups).not.toContain("$22.25");
  });
});

// ---- Boards -----------------------------------------------------------------------------------

const box = (left: number, top: number, width = 200, height = 300) => ({
  left,
  top,
  width,
  height,
});

describe("boards fit a narrow screen and move from the keyboard", () => {
  test("columns side by side when there's room, tabs below the breakpoint", () => {
    expect(boardLayout(1200)).toBe("columns");
    expect(boardLayout(BOARD_TABS_BELOW)).toBe("columns");
    expect(boardLayout(BOARD_TABS_BELOW - 1)).toBe("tabs");
    expect(boardLayout(360)).toBe("tabs");
    // Not measured yet (server render): columns.
    expect(boardLayout(0)).toBe("columns");
  });

  test("an arrow moves to the next column the way it points", () => {
    const columns = [
      { id: "new", box: box(0, 0) },
      { id: "won", box: box(220, 0) },
      { id: "lost", box: box(440, 0) },
    ];
    const inNew = box(10, 10, 180, 60);
    expect(nearestInDirection(inNew, columns, "ArrowRight")).toBe("won");
    expect(nearestInDirection(inNew, columns, "ArrowLeft")).toBeUndefined();
    const inWon = box(230, 10, 180, 60);
    expect(nearestInDirection(inWon, columns, "ArrowRight")).toBe("lost");
    expect(nearestInDirection(inWon, columns, "ArrowLeft")).toBe("new");
    expect(nearestInDirection(inWon, columns, "Enter")).toBeUndefined();
  });

  test("right to left, the next column is to the left; wrapped, down goes to the next row", () => {
    const rtl = [
      { id: "new", box: box(440, 0) },
      { id: "won", box: box(220, 0) },
    ];
    expect(nearestInDirection(box(450, 10, 180, 60), rtl, "ArrowLeft")).toBe(
      "won"
    );
    const wrapped = [
      { id: "a", box: box(0, 0) },
      { id: "b", box: box(220, 0) },
      { id: "c", box: box(0, 320) },
    ];
    expect(nearestInDirection(box(10, 10, 180, 60), wrapped, "ArrowDown")).toBe(
      "c"
    );
    // Tabs: small targets in a row above the open column.
    const tabs = [
      { id: "tab:new", box: box(0, 0, 80, 32) },
      { id: "tab:won", box: box(90, 0, 80, 32) },
      { id: "panel", box: box(0, 40, 360, 400) },
    ];
    expect(nearestInDirection(box(4, 4, 70, 24), tabs, "ArrowRight")).toBe(
      "tab:won"
    );
  });

  test("drawn: cards have a drag handle named for the card; columns share the width", async () => {
    const pipeline = specOf({
      kind: "spec",
      schema: 1,
      name: "Pipeline",
      description: "Deals by stage.",
      icon: "target",
      accent: "brand",
      collections: {
        deals: {
          label: "Deals",
          fields: [
            { key: "name", label: "Deal", type: "text" },
            {
              key: "stage",
              label: "Stage",
              type: "choice",
              options: ["Lead", "Proposal", "Won"],
            },
          ],
        },
      },
      sources: { deals: { kind: "records", collection: "deals" } },
      pages: [{ id: "home", title: "Pipeline", children: ["board"] }],
      components: {
        board: {
          type: "board",
          source: "deals",
          group_by: "stage",
          title: "name",
          movable: true,
        },
      },
    });
    const html = await draw(pipeline, "deals", [
      { name: "Acme", stage: "Lead" },
      { name: "Globex", stage: "Won" },
    ]);
    expect(html).toContain('data-layout="columns"');
    expect(html).toContain("repeat(auto-fit, minmax(min(15rem, 100%), 1fr))");
    expect(html).not.toContain("overflow-x-auto");
    expect(html).toContain('aria-label="Drag Acme"');
    expect(html).toContain('aria-roledescription="draggable"');
    expect(html.match(/data-slot="board-column"/gu)?.length).toBe(3);
  });
});

// ---- Charts -----------------------------------------------------------------------------------

describe("charts label date buckets in the reader's language", () => {
  test("a bucket from its key's shape; a bare year only when declared", () => {
    expect(bucketOf("2026-12-07")).toBe("day");
    expect(bucketOf("2026-12")).toBe("month");
    expect(bucketOf("2026-Q4")).toBe("quarter");
    expect(bucketOf("2026")).toBeUndefined();
    expect(bucketOf("2026", "year")).toBe("year");
    expect(bucketOf("Roses")).toBeUndefined();
  });

  test("months, quarters, years, days and weeks in English, French and Arabic", () => {
    expect(bucketLabel("2026-12", "month", "en")).toBe("Dec 2026");
    expect(bucketLabel("2026-12", "month", "en", { long: true })).toBe(
      "December 2026"
    );
    expect(bucketLabel("2026-12", "month", "fr")).toBe("déc. 2026");
    expect(bucketLabel("2026-12", "month", "ar")).toContain("ديسمبر");
    expect(bucketLabel("2026-Q4", "quarter", "en")).toBe("Q4 2026");
    expect(bucketLabel("2026-Q4", "quarter", "fr")).toBe("T4 2026");
    expect(bucketLabel("2026-Q4", "quarter", "ar")).toContain("الربع");
    expect(bucketLabel("2026", "year", "en")).toBe("2026");
    expect(bucketLabel("2026-12-07", "day", "en")).toBe("Dec 7");
    expect(bucketLabel("2026-12-07", "day", "en", { withYear: true })).toBe(
      "Dec 7, 2026"
    );
    expect(bucketLabel("2026-12-07", "day", "fr")).toBe("7 déc.");
    expect(bucketLabel("2026-12-07", "week", "en", { long: true })).toBe(
      "December 7 – 13, 2026"
    );
    // Not a date: as it is.
    expect(bucketLabel("Roses", "month", "en")).toBe("Roses");
    expect(bucketLabel("2026-12", undefined, "en")).toBe("2026-12");
  });

  test("a chart's labels: short on the axis, long in the tooltip, the year when it spans two", () => {
    const rows = [{ m: "2026-11" }, { m: "2026-12" }];
    expect(chartLabels(rows, "m", { locale: "en", today: TODAY })).toEqual({
      short: ["Nov 2026", "Dec 2026"],
      long: ["November 2026", "December 2026"],
    });
    const days = [{ d: "2026-12-31" }, { d: "2027-01-01" }];
    expect(
      chartLabels(days, "d", { locale: "en", today: TODAY, bucket: "week" })
        .short
    ).toEqual(["Dec 31, 2026", "Jan 1, 2027"]);
    expect(
      chartLabels([{ s: "Open" }], "s", { locale: "en", today: TODAY }).short
    ).toEqual(["Open"]);
  });

  test("long labels are thinned so they never run into each other", () => {
    const quarters = ["Q1 2026", "Q2 2026", "Q3 2026", "Q4 2026"];
    expect(labelStep(quarters, [0, 200, 400, 600])).toBe(1);
    const arabic = quarters.map((each) => `الربع ${each}`);
    expect(labelStep(arabic, [0, 80, 160, 240])).toBe(2);
    const many = Array.from({ length: 24 }, (_, index) => String(index));
    expect(
      labelStep(
        many,
        many.map((_, index) => index * 100)
      )
    ).toBe(4);
  });

  test("drawn in Arabic: Arabic month names, the y axis on the right", async () => {
    const sales = specOf({
      kind: "spec",
      schema: 1,
      name: "Sales",
      description: "Monthly sales.",
      icon: "chart",
      accent: "brand",
      languages: [
        { code: "en", label: "English" },
        { code: "ar", label: "العربية" },
      ],
      translations: {
        ar: {
          Sales: "المبيعات",
          "Monthly sales.": "المبيعات الشهرية.",
          Day: "اليوم",
          Amount: "المبلغ",
        },
      },
      collections: {
        sales: {
          label: "Sales",
          fields: [
            { key: "day", label: "Day", type: "date" },
            { key: "amount", label: "Amount", type: "money", currency: "SAR" },
          ],
        },
      },
      sources: {
        monthly: {
          kind: "records",
          collection: "sales",
          group: {
            by: "day",
            bucket: "month",
            values: { amount: { agg: "sum", field: "amount" } },
          },
        },
      },
      pages: [{ id: "home", title: "Sales", children: ["chart"] }],
      components: {
        chart: {
          type: "chart",
          source: "monthly",
          chart: "bar",
          x: "day",
          y: ["amount"],
        },
      },
    });
    const rows = [
      { day: "2026-11-03", amount: 100 },
      { day: "2026-12-04", amount: 250 },
    ];
    const english = await draw(sales, "sales", rows, "en");
    expect(english).toContain(">Dec 2026<");
    expect(english).not.toContain(">2026-12<");
    const arabic = await draw(sales, "sales", rows, "ar");
    expect(arabic).toContain("ديسمبر");
    expect(arabic).not.toContain(">2026-12<");
    // The tick labels hang off the right edge, anchored at their start.
    expect(arabic).toContain('text-anchor="start"');
    expect(arabic).toContain('direction="ltr"');
  });
});
