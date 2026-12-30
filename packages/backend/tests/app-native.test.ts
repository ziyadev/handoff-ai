import { describe, expect, mock, test } from "bun:test";
import { evaluateSources, formatValue, groupRows } from "../convex/appData";
import type { SpecApp } from "../convex/appModel";
import {
  appTexts,
  checkApp,
  formApp,
  localizeApp,
  selectionKey,
  textDirection,
  translateText,
} from "../convex/appModel";
import { checkFieldValue, isEmail, isPhone } from "../convex/artifactModel";
import { artifactToolSchemas } from "../convex/artifactToolKit";
import { FakeDb } from "./fake-db";
import {
  contactForm,
  contactsDeskApp,
  gymApp,
  kioskApp,
  kioskSpecApp,
  studioEdits,
  studioSpecApp,
} from "./fixtures/apps";

// Apps built from Handoff's own components first: a form app in one call,
// fields checked as typed, several languages (right to left too) that must
// be translated in full, tables with search, filters, pages, row menus and
// bulk actions, and custom code only as a component inside a spec app.

const ORG = "org_1";
const active = () =>
  Promise.resolve({
    userId: "user_dana",
    access: { organization: { id: ORG } },
  });
mock.module("../convex/workspaces", () => ({
  resolveActive: active,
  requireActive: active,
  requirePermission: active,
}));
mock.module("../convex/orchestratorWake", () => ({
  wakeOrchestrator: () => Promise.resolve("event_1"),
}));

const artifacts = await import("../convex/artifacts");
const apps = await import("../convex/apps");
const { appOfCreateInput } = await import("../convex/artifactCalls");

const run = async <T = unknown>(
  fn: unknown,
  ctx: unknown,
  args: Record<string, unknown>
): Promise<T> =>
  (await (
    fn as { _handler: (ctx: unknown, args: unknown) => Promise<unknown> }
  )._handler(ctx, args)) as T;

const setup = async () => {
  const db = new FakeDb();
  const ctx = { db };
  const threadId = await db.insert("threads", {
    organizationId: ORG,
    number: 9,
    title: "Apps",
    leadOrchestratorId: "orch_1",
  });
  await db.insert("threadAgents", {
    organizationId: ORG,
    threadId,
    key: "handoff",
    name: "Handoff",
    kind: "orchestrator",
    orchestratorId: "orch_1",
  });
  return { db, ctx, threadId };
};

const createApp = async (ctx: unknown, threadId: string, app: unknown) =>
  (
    await run<{ artifactId: string }>(artifacts.createForAgent, ctx, {
      actor: { threadId },
      title: (app as { name: string }).name,
      content: { kind: "app", definition: JSON.stringify(app) },
    })
  ).artifactId;

const parsedForm = artifactToolSchemas.create_app.parse({
  form_app: contactForm,
}).form_app;
if (!parsedForm) {
  throw new Error("the contact form didn't parse");
}
const contactApp = formApp(parsedForm);

const okApp = (raw: unknown): SpecApp => {
  const checked = checkApp(raw);
  if (!checked.ok) {
    throw new Error(checked.error);
  }
  if (checked.app.kind !== "spec") {
    throw new Error("not a spec app");
  }
  return checked.app;
};

const errorOf = (raw: unknown): string => {
  const checked = checkApp(raw);
  return checked.ok ? "" : checked.error;
};

describe("fields checked as typed", () => {
  test("email and phone", () => {
    expect(isEmail("layla@sahra.sa")).toBe(true);
    expect(isEmail("amelie.durand@lumiere.co.fr")).toBe(true);
    for (const bad of ["layla", "layla@", "@sahra.sa", "a b@c.de", "a@b"]) {
      expect(isEmail(bad)).toBe(false);
    }
    expect(isPhone("+966 55 123 4567")).toBe(true);
    expect(isPhone("(06) 12-34-56")).toBe(true);
    for (const bad of ["12", "call me", "+1 (55)"]) {
      expect(isPhone(bad)).toBe(false);
    }
    const email = { key: "email", label: "Email", type: "email" as const };
    expect(checkFieldValue(email, " sara@qamar.sa ")).toBe("sara@qamar.sa");
    expect(() => checkFieldValue(email, "sara@qamar")).toThrow(
      "Email must be an email address"
    );
  });

  test("a person's bad email is refused by the server too", async () => {
    const { ctx, threadId } = await setup();
    const appId = await createApp(ctx, threadId, contactApp);
    await expect(
      run(artifacts.addRow, ctx, {
        artifactId: appId,
        collection: "entries",
        values: { name: "Layla", email: "layla-at-sahra" },
      })
    ).rejects.toThrow("Email must be an email address");
    await run(artifacts.addRow, ctx, {
      artifactId: appId,
      collection: "entries",
      values: { name: "Layla", email: "layla@sahra.sa", phone: "+966 55 1" },
    }).catch((error: Error) => {
      expect(error.message).toContain("Phone must be a phone number");
    });
  });
});

describe("a form app in one create_app call", () => {
  test("the multilingual contact form is a checked spec app", () => {
    const app = okApp(contactApp);
    expect(app.kind).toBe("spec");
    expect(app.languages?.map((each) => each.code)).toEqual(["en", "ar", "fr"]);
    expect(Object.values(app.components).map((each) => each.type)).toEqual([
      "form",
      "table",
    ]);
    expect(app.collections?.entries?.fields.map((each) => each.type)).toEqual([
      "text",
      "email",
      "phone",
    ]);
    expect(appOfCreateInput({ form_app: parsedForm }).kind).toBe("spec");
  });

  test("custom code can't be a new app: the tool's shape refuses it", () => {
    const custom = artifactToolSchemas.create_app.safeParse({
      app: { ...kioskApp("artifacts:1") },
    });
    expect(custom.success).toBe(false);
    expect(
      artifactToolSchemas.create_app.safeParse({ app: kioskSpecApp("a:1") })
        .success
    ).toBe(true);
  });
});

describe("languages", () => {
  test("every text is translated, or the missing ones are named", () => {
    const { Phone: _phone, ...arabic } = contactForm.translations.ar;
    const { Send: _send, ...french } = contactForm.translations.fr;
    const missing = {
      ...contactForm,
      translations: { ar: arabic, fr: french },
    };
    const error = errorOf(formApp(missing as never));
    expect(error).toContain('translations.ar: missing "Phone"');
    expect(error).toContain('translations.fr: missing "Send"');
    const stray = {
      ...contactApp,
      translations: { ...contactApp.translations, de: { Name: "Name" } },
    };
    expect(errorOf(stray)).toContain("translations.de: not one of the app's");
    const { languages: _languages, ...noLanguages } = contactApp;
    expect(errorOf(noLanguages)).toContain("list the app's languages");
  });

  test("drawn in Arabic: texts swapped, right to left, values kept", () => {
    const withChoice = okApp({
      ...contactApp,
      collections: {
        entries: {
          label: "Contacts",
          fields: [
            ...(contactApp.collections?.entries?.fields ?? []),
            {
              key: "topic",
              label: "Topic",
              type: "choice",
              options: ["Sales", "Support"],
            },
          ],
        },
      },
      translations: {
        ar: {
          ...contactApp.translations?.ar,
          Topic: "الموضوع",
          Sales: "المبيعات",
          Support: "الدعم",
        },
        fr: {
          ...contactApp.translations?.fr,
          Topic: "Sujet",
          Sales: "Ventes",
          Support: "Assistance",
        },
      },
    });
    expect(appTexts(withChoice)).toContain("Sales");
    const arabic = localizeApp(withChoice, "ar");
    expect(arabic.name).toBe("نموذج التواصل");
    expect(arabic.pages[0]?.title).toBe("نموذج التواصل");
    const fields = arabic.collections?.entries?.fields ?? [];
    expect(fields.map((each) => each.label)).toEqual([
      "الاسم",
      "البريد الإلكتروني",
      "الهاتف",
      "الموضوع",
    ]);
    // A choice keeps its value (what's stored); only its label changes.
    expect(fields[3]?.options).toEqual(["Sales", "Support"]);
    expect(translateText(withChoice, "ar", "Sales")).toBe("المبيعات");
    expect(localizeApp(withChoice, "en")).toBe(withChoice);
    expect(textDirection("ar")).toBe("rtl");
    expect(textDirection("ar-SA")).toBe("rtl");
    expect(textDirection("fr")).toBe("ltr");
    expect(
      formatValue("2026-12-31", "date", { today: "2026-12-29", locale: "fr" })
    ).toBe("31 déc. 2026");
    expect(
      formatValue("2026-12-30", "relative_date", {
        today: "2026-12-29",
        locale: "fr",
      })
    ).toBe("Demain");
  });
});

describe("tables built from the kit", () => {
  test("search, filters, sort, pages, row menu and bulk actions check out", () => {
    const app = okApp(contactsDeskApp);
    const { table } = app.components;
    if (table?.type !== "table") {
      throw new Error("no table");
    }
    expect(table.bulk_actions).toHaveLength(3);
    expect(selectionKey("table", table)).toBe("_picked_table");
    expect(selectionKey("t", { selectable: "picked" })).toBe("picked");
    expect(selectionKey("t", {})).toBeNull();
    const wrong = structuredClone(contactsDeskApp) as typeof contactsDeskApp;
    (wrong.components.table as { filters: string[] }).filters = ["stage"];
    (wrong.components.table as { sort: { field: string } }).sort.field = "age";
    const error = errorOf(wrong);
    expect(error).toContain(
      'components.table.filters.0: source "contacts" has no field "stage"'
    );
    expect(error).toContain(
      'components.table.sort: source "contacts" has no field "age"'
    );
    const badBulk = structuredClone(contactsDeskApp) as typeof contactsDeskApp;
    (
      badBulk.components.table as { bulk_actions: { action: unknown }[] }
    ).bulk_actions[1] = { label: "Go", action: "nope" } as never;
    expect(errorOf(badBulk)).toContain(
      'components.table.bulk_actions.1.action: no action "nope"'
    );
  });
});

describe("custom code only inside a spec app", () => {
  test("a custom component is checked like a custom app's files", () => {
    okApp(kioskSpecApp("artifacts:1"));
    okApp(studioSpecApp);
    const both = structuredClone(studioSpecApp);
    (both.components.site as Record<string, unknown>).html = "<p>x</p>";
    expect(errorOf(both)).toContain("components.site.html: give html");
    const { files: _files, ...siteWithout } = studioSpecApp.components.site;
    const none = {
      ...studioSpecApp,
      components: { site: siteWithout },
    };
    expect(errorOf(none)).toContain("components.site.html: give the page");
  });

  test("update_app edits a component's files; a spec app never turns custom", async () => {
    const { db, ctx, threadId } = await setup();
    const appId = await createApp(ctx, threadId, studioSpecApp);
    await run(apps.updateAppForAgent, ctx, {
      actor: { threadId },
      artifactId: appId,
      files: JSON.stringify(studioEdits),
    });
    const versions = db.rows("artifactVersions");
    const latest = versions.at(-1)?.content;
    const definition = JSON.parse(
      latest?.kind === "app" ? latest.definition : "{}"
    ) as SpecApp;
    const { site } = definition.components;
    expect(site?.type === "custom" && site.files?.["js/nav.js"]).toContain(
      "Pulse Studio Nine"
    );
    await expect(
      run(apps.updateAppForAgent, ctx, {
        actor: { threadId },
        artifactId: appId,
        definition: JSON.stringify(kioskApp("artifacts:1")),
      })
    ).rejects.toThrow("An app stays a spec app");
    const gymId = await createApp(ctx, threadId, gymApp);
    const twoCustoms = structuredClone(kioskSpecApp(gymId)) as SpecApp;
    twoCustoms.components.second = { type: "custom", html: "<p>2</p>" };
    twoCustoms.pages[0]?.children.push("second");
    const twoId = await createApp(ctx, threadId, twoCustoms);
    await expect(
      run(apps.updateAppForAgent, ctx, {
        actor: { threadId },
        artifactId: twoId,
        files: JSON.stringify([{ op: "delete", path: "index.html" }]),
      })
    ).rejects.toThrow("Say which custom component");

    await expect(
      run(apps.updateAppForAgent, ctx, {
        actor: { threadId },
        artifactId: gymId,
        files: JSON.stringify([{ op: "delete", path: "index.html" }]),
      })
    ).rejects.toThrow("this app has none");
  });
});

describe("data the kit works out itself", () => {
  const orders = [
    { day: "2026-11-03", status: "Paid", amount: 1200, region: "Riyadh" },
    { day: "2026-11-17", status: "Paid", amount: 800, region: "Jeddah" },
    { day: "2026-12-02", status: "Refunded", amount: 300, region: "Riyadh" },
    { day: "2026-12-20", status: "Paid", amount: 2500, region: "Dammam" },
    { day: "2026-12-28", status: "Open", amount: 50, region: "Abha" },
    { day: "2026-12-29", status: "Paid", amount: 20, region: "Tabuk" },
  ];

  test("group by month: sum, count and average in date order", () => {
    expect(
      groupRows(orders, {
        by: "day",
        bucket: "month",
        values: {
          revenue: { agg: "sum", field: "amount" },
          orders: { agg: "count" },
          average: { agg: "avg", field: "amount" },
        },
      })
    ).toEqual([
      { day: "2026-11", revenue: 2000, orders: 2, average: 1000 },
      { day: "2026-12", revenue: 2870, orders: 4, average: 717.5 },
    ]);
    expect(
      groupRows(orders, {
        by: "day",
        bucket: "week",
        values: { orders: { agg: "count" } },
      }).map((row) => row.day)
    ).toEqual([
      "2026-11-02",
      "2026-11-16",
      "2026-11-30",
      "2026-12-14",
      "2026-12-28",
    ]);
  });

  test("group by a choice: biggest first, the rest as Other past top", () => {
    const rows = groupRows(orders, {
      by: "region",
      values: { revenue: { agg: "sum", field: "amount" } },
      top: 3,
    });
    expect(rows).toEqual([
      { region: "Dammam", revenue: 2500 },
      { region: "Riyadh", revenue: 1500 },
      { region: "Jeddah", revenue: 800 },
      { region: "Other", revenue: 70 },
    ]);
  });

  test("a grouped source is checked and charted from its totals", () => {
    const app = okApp({
      kind: "spec",
      name: "Sales",
      description: "Revenue by month.",
      icon: "chart",
      accent: "green",
      sources: {
        by_month: {
          kind: "static",
          rows: orders,
          where: undefined,
          group: {
            by: "day",
            bucket: "month",
            values: { revenue: { agg: "sum", field: "amount" } },
          },
        },
      },
      pages: [{ id: "home", title: "Sales", children: ["grid"] }],
      components: {
        grid: {
          type: "grid",
          columns: 3,
          spans: { chart: 2 },
          children: ["chart", "total"],
        },
        chart: {
          type: "chart",
          source: "by_month",
          chart: "bar",
          x: "day",
          y: ["revenue"],
        },
        total: {
          type: "stat",
          label: "Revenue",
          value: { expr: "sum", source: "by_month", field: "revenue" },
          format: "money",
        },
      },
    });
    expect(app.sources?.by_month?.kind).toBe("static");
    const wrong = structuredClone(app) as SpecApp & {
      sources: { by_month: { group: { values: Record<string, unknown> } } };
      components: { grid: { spans: Record<string, number> } };
    };
    wrong.sources.by_month.group.values = { revenue: { agg: "sum" } };
    wrong.components.grid.spans = { nope: 2 };
    const error = errorOf(wrong);
    expect(error).toContain("sources.by_month.group.values.revenue: sum needs");
    expect(error).toContain(
      "components.grid.spans.nope: not one of the grid's children"
    );
    const chartWrong = structuredClone(app) as SpecApp;
    (chartWrong.components.chart as { y: string[] }).y = ["amount"];
    expect(errorOf(chartWrong)).toContain(
      'source "by_month" has no field "amount"'
    );
  });

  test("a derived field compares two fields of the row", () => {
    const stock = okApp({
      kind: "spec",
      name: "Stock",
      description: "What to reorder.",
      icon: "package",
      accent: "amber",
      collections: {
        items: {
          label: "Items",
          fields: [
            { key: "name", label: "Name", type: "text" },
            { key: "stock", label: "Stock", type: "number" },
            { key: "reorder_at", label: "Reorder at", type: "number" },
          ],
        },
      },
      sources: {
        items: {
          kind: "records",
          collection: "items",
          derive: {
            state: {
              cases: [
                {
                  when: [
                    {
                      field: "stock",
                      op: "lte",
                      value: { expr: "row", field: "reorder_at" },
                    },
                  ],
                  value: "Reorder",
                },
              ],
              else: "OK",
            },
          },
        },
      },
      pages: [{ id: "home", title: "Stock", children: ["t"] }],
      components: {
        t: {
          type: "table",
          source: "items",
          columns: [{ field: "name" }, { field: "state" }],
        },
      },
    });
    const rows = evaluateSources(
      stock,
      {
        collections: {
          items: [
            {
              _id: "a",
              createdAt: 1,
              updatedAt: 1,
              values: { name: "Beans", stock: 3, reorder_at: 5 },
            },
            {
              _id: "b",
              createdAt: 2,
              updatedAt: 2,
              values: { name: "Cups", stock: 40, reorder_at: 10 },
            },
          ],
        },
        computer: [],
      },
      {},
      "2026-12-29"
    ).items?.map((row) => [row.name, row.state]);
    expect(rows).toEqual([
      ["Beans", "Reorder"],
      ["Cups", "OK"],
    ]);
  });

  test("money: whole amounts without cents, compact for axes", () => {
    expect(
      formatValue(8_016_000, "money", { today: "2026-12-29", currency: "USD" })
    ).toBe("$8,016,000");
    expect(
      formatValue(32.5, "money", { today: "2026-12-29", currency: "USD" })
    ).toBe("$32.50");
    expect(
      formatValue(1250.5, "money", { today: "2026-12-29", currency: "USD" })
    ).toBe("$1,250.50");
    expect(
      formatValue(8_016_000, "money", {
        today: "2026-12-29",
        currency: "USD",
        compact: true,
      })
    ).toBe("$8M");
    expect(
      formatValue(1500, "number", { today: "2026-12-29", compact: true })
    ).toBe("1.5K");
  });
});
