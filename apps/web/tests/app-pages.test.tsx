import { describe, expect, test } from "bun:test";
import type { StoredRecord } from "@handoff/backend/convex/appData";
import type { SpecApp } from "@handoff/backend/convex/appModel";
import { checkApp } from "@handoff/backend/convex/appModel";
import {
  agencyCrmApp,
  agencyRecords,
  gymClubApp,
  gymRecords,
  shopErpApp,
  shopRecords,
} from "@handoff/backend/tests/fixtures/complex-apps";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import {
  boardColumns,
  weekdayIndex,
} from "../src/components/apps/app-board.tsx";
import {
  hashOfPlace,
  navSections,
  placeOfHash,
} from "../src/components/apps/app-nav.tsx";
import type { AppHandlers } from "../src/components/apps/app-runtime.tsx";
import { sparkPoints } from "../src/components/apps/app-table.tsx";
import { SpecAppView } from "../src/components/apps/app-view.tsx";

// Multi-page apps: a sidebar with sections and sub-pages, detail pages
// kept in the link, breadcrumbs, boards, weekly timetables.

const TODAY = "2026-12-29";
const CRUMBS = />Products<\/button>.*aria-current="page"[^>]*>Categories</su;
const MONDAY_GROUP = />Mon<\/span><span[^>]*>2</u;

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
  groups: Record<string, Record<string, unknown>[]>
): Record<string, StoredRecord[]> =>
  Object.fromEntries(
    Object.entries(groups).map(([name, rows]) => [
      name,
      rows.map(
        (values, index) =>
          ({
            _id: `${name}_${String(index)}`,
            createdAt: index,
            updatedAt: index,
            values,
          }) as unknown as StoredRecord
      ),
    ])
  );

const draw = async (
  app: SpecApp,
  records: Record<string, Record<string, unknown>[]>,
  initialPage: string,
  initialLanguage?: string
) =>
  await renderAll(
    <SpecAppView
      app={app}
      handlers={handlers}
      initialPage={initialPage}
      inputs={{ collections: stored(records), computer: [] }}
      today={TODAY}
      {...(initialLanguage ? { initialLanguage } : {})}
    />
  );

const shop = specOf(shopErpApp);
const gym = specOf(gymClubApp);
const agency = specOf(agencyCrmApp);

describe("pages", () => {
  test("the sidebar lists sections, each sub-page after its parent; details stay out", () => {
    const sections = navSections(shop.pages);
    expect(sections.map((each) => each.label)).toEqual([
      undefined,
      "Sales",
      "Catalog",
      "CRM",
      undefined,
    ]);
    const catalog = sections.find((each) => each.label === "Catalog");
    expect(
      catalog?.items.map((item) => `${item.page.id}:${String(item.depth)}`)
    ).toEqual(["products:0", "categories:1", "suppliers:1"]);
    const all = sections.flatMap((each) => each.items.map((i) => i.page.id));
    expect(all).not.toContain("order");
    expect(all).not.toContain("supplier");
  });

  test("a sub-page shows where it sits: Products › Categories", async () => {
    const html = await draw(shop, shopRecords(TODAY), "categories");
    expect(html).toContain('aria-label="Where you are"');
    expect(html).toMatch(CRUMBS);
    expect(html).toContain(">Catalog<");
    expect(html).toContain("Units in stock");
  });

  test("a link names the page and the record; one for another page is ignored", () => {
    const hash = hashOfPlace(shop, "order", { order_id: "abc123" });
    expect(hash).toBe("#p=order&order_id=abc123");
    expect(placeOfHash(shop, hash)).toEqual({
      page: "order",
      params: { order_id: "abc123" },
    });
    expect(placeOfHash(shop, "#p=nowhere")).toBeNull();
    expect(hashOfPlace(shop, "orders", { order_id: "abc123" })).toBe(
      "#p=orders"
    );
  });

  test("the pipeline is a board: a column per stage with its count and total", async () => {
    const records = agencyRecords(TODAY);
    const html = await draw(agency, records, "pipeline");
    expect(html.match(/data-slot="board-column"/gu)?.length).toBe(6);
    expect(html.match(/data-slot="board-card"/gu)?.length).toBe(
      records.deals.length
    );
    expect(html).toContain('aria-label="Move to"');
    expect(
      boardColumns({ source: "deals", group_by: "stage" }, [], ["A", "B"])
    ).toEqual(["A", "B"]);
  });

  test("the timetable is a week of weekdays, in Arabic too, right to left", async () => {
    expect(weekdayIndex("Sat")).toBe(5);
    expect(weekdayIndex("monday")).toBe(0);
    const records = gymRecords(TODAY);
    const english = await draw(gym, records, "classes");
    expect(english).toContain(">Monday<");
    expect(english).toContain("Morning HIIT");
    const arabic = await draw(gym, records, "classes", "ar");
    expect(arabic).toContain('dir="rtl"');
    expect(arabic).toContain(">الاثنين<");
    expect(arabic).toContain(">الحصص<");
  });

  test("tables group rows under a header and draw progress, avatars and trends", async () => {
    const html = await draw(gym, gymRecords(TODAY), "class_list");
    expect(html).toMatch(MONDAY_GROUP);
    expect(sparkPoints("1, 3, 2")).toBe("0.0,18.0 36.0,2.0 72.0,10.0");
    expect(sparkPoints("4")).toBe("");
  });
});
