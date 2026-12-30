import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { evaluateSources } from "../convex/appData";
import { checkApp, collectionOf } from "../convex/appModel";
import { startRecordCount, startRowValues } from "../convex/appStartRecords";
import {
  APP_TEMPLATE_IDS,
  APP_TEMPLATES,
  appTemplate,
  templateCreateInput,
  templatesText,
} from "../convex/appTemplates";
import { appOfCreateInput } from "../convex/artifactCalls";
import { checkRowValues } from "../convex/artifactModel";
import { artifactToolSchemas } from "../convex/artifactToolKit";
import { FakeDb } from "./fake-db";

// App templates (appTemplates.ts): every template is plain data in
// create_app's shape (a spec app and its sample records) that create_app's
// schema, checkApp and the records' own fields accept; picking one under
// Apps copies it through the same create path as create_app, its records
// marked as samples that Clear sample records removes. Agents list them
// and start create_app from one.

const TODAY = "2026-12-29";
const ORG = "org_1";
const DANA = "user_dana";

const active = () => ({
  userId: DANA,
  access: { organization: { id: ORG } },
  permissions: { thread: ["create", "handoff"] },
  isFallback: false,
});
mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

const appGallery = await import("../convex/appGallery");
const apps = await import("../convex/apps");
const artifacts = await import("../convex/artifacts");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let ctx: Record<string, unknown>;

/** The rate limiter says yes; the member lookup finds Dana. */
const callRef = (ref: unknown, args: unknown) => {
  const given = (args ?? {}) as { config?: { rate?: unknown } };
  if (given.config?.rate !== undefined) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  const keys = Object.keys(given).sort().join(",");
  if (keys === "organizationId") {
    return Promise.resolve([
      {
        memberId: "m1",
        userId: DANA,
        role: "owner",
        createdAt: 1,
        name: "Dana Lee",
        email: "dana@example.com",
        image: null,
      },
    ]);
  }
  if (keys === "organizationId,userId") {
    return Promise.resolve({ memberId: "m1", role: "owner", dynamicRoles: [] });
  }
  throw new Error(`unexpected call ${getFunctionName(ref as never)}`);
};

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;
const rows = (table: string) => db.rows(table) as Row[];

beforeEach(() => {
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  ctx = {
    db,
    runQuery: callRef,
    runMutation: callRef,
    scheduler: {
      runAfter: () => Promise.resolve("job"),
      cancel: () => Promise.resolve(),
    },
  };
});

const errorText = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    return error instanceof ConvexError
      ? String((error.data as { message?: string }).message ?? error.data)
      : (error as Error).message;
  }
  throw new Error("expected an error");
};

describe("app templates", () => {
  test("every template passes checkApp", () => {
    for (const template of APP_TEMPLATES) {
      const checked = checkApp(template.app);
      expect([template.id, checked.ok ? "" : checked.error]).toEqual([
        template.id,
        "",
      ]);
    }
  });

  test("the starters are there: gym, shop, leads, bookings, expenses, tasks", () => {
    expect(APP_TEMPLATE_IDS).toEqual([
      "gym_members",
      "shop_orders",
      "leads",
      "bookings",
      "expenses",
      "team_tasks",
    ]);
    expect(new Set(APP_TEMPLATE_IDS).size).toBe(APP_TEMPLATES.length);
  });

  test("each is a spec app with identity, collections and a form", () => {
    for (const { app } of APP_TEMPLATES) {
      expect(app.kind).toBe("spec");
      expect(app.name.length).toBeGreaterThan(0);
      expect(app.description.length).toBeGreaterThan(0);
      expect(Object.keys(app.collections ?? {}).length).toBeGreaterThan(0);
      const sources = Object.values(app.sources ?? {});
      expect(sources.every((source) => source.kind === "records")).toBe(true);
      const forms = Object.values(app.components).filter(
        (component) => component.type === "form"
      );
      expect(forms.length).toBeGreaterThan(0);
    }
  });

  test("every template is a create_app call the tool's own schema accepts", () => {
    for (const template of APP_TEMPLATES) {
      const parsed = artifactToolSchemas.create_app.safeParse(
        templateCreateInput(template)
      );
      expect([template.id, parsed.success ? "" : parsed.error.message]).toEqual(
        [template.id, ""]
      );
    }
  });

  test("every sample record fits its collection's fields, a few per collection", () => {
    for (const template of APP_TEMPLATES) {
      const checked = checkApp(template.app);
      if (!checked.ok) {
        throw new Error(checked.error);
      }
      const names = Object.keys(template.app.collections ?? {});
      // Every collection shows something, and only collections it has.
      expect([template.id, Object.keys(template.records).sort()]).toEqual([
        template.id,
        [...names].sort(),
      ]);
      for (const [name, records] of Object.entries(template.records)) {
        const fields = collectionOf(checked.app, name)?.fields ?? [];
        expect(records.length).toBeGreaterThanOrEqual(2);
        expect(records.length).toBeLessThanOrEqual(6);
        for (const values of records) {
          const known = new Set(fields.map((field) => field.key));
          expect(Object.keys(values).filter((key) => !known.has(key))).toEqual(
            []
          );
          expect(() =>
            checkRowValues(fields, startRowValues(values, TODAY))
          ).not.toThrow();
        }
      }
    }
  });

  test("sample dates count from the day it's picked", () => {
    expect(
      startRowValues({ day: { expr: "today", days: -3 }, n: 2 }, TODAY)
    ).toEqual({ day: "2026-12-26", n: 2 });
  });

  test("a template's sources work out over real records", () => {
    const gym = appTemplate("gym_members")?.app;
    if (!gym) {
      throw new Error("no gym template");
    }
    const sources = evaluateSources(
      gym,
      {
        collections: {
          members: [
            {
              _id: "r1",
              values: { name: "Omar", plan: "Monthly", renews: "2026-12-31" },
              createdAt: 1,
              updatedAt: 1,
            },
          ],
          checkins: [],
        },
        computer: [],
      },
      { search: "" },
      TODAY
    );
    expect(sources.due?.[0]?.status).toBe("Due soon");
    expect(sources.checkins_today).toEqual([]);
  });

  test("list_app_templates names each id, its pages and records", () => {
    const text = templatesText();
    for (const template of APP_TEMPLATES) {
      expect(text).toContain(`- ${template.id}: ${template.app.name}`);
    }
    expect(text).toContain("Members (Name, Phone, Plan, Renews on, Paid)");
  });
});

describe("create_app from a template", () => {
  test("the tool accepts a template instead of a definition", () => {
    const parsed = artifactToolSchemas.create_app.safeParse({
      template: "gym_members",
      name: "Iron House Members",
    });
    expect(parsed.success).toBe(true);
    expect(
      artifactToolSchemas.create_app.safeParse({ template: "spaceships" })
        .success
    ).toBe(false);
  });

  test("a template becomes the definition, renamed (and re-described) when asked", () => {
    const app = appOfCreateInput({
      template: "gym_members",
      name: "Iron House Members",
      description: "Iron House's members and their renewals.",
    });
    expect(app.name).toBe("Iron House Members");
    expect(app.description).toBe("Iron House's members and their renewals.");
    expect(() =>
      appOfCreateInput({ template: "bookings", name: "Saffron Tables" })
    ).toThrow('A template renamed "Saffron Tables" needs its description too');
    expect(app.kind).toBe("spec");
    expect(checkApp(app).ok).toBe(true);
    expect(appOfCreateInput({ template: "leads" }).name).toBe("Leads");
  });

  test("one of form_app, app and template; none or two are refused plainly", () => {
    const own = appTemplate("bookings")?.app;
    if (own?.kind !== "spec") {
      throw new Error("no bookings template");
    }
    expect(appOfCreateInput({ app: { ...own, name: "Salon" } }).name).toBe(
      "Salon"
    );
    expect(() =>
      appOfCreateInput({ app: { ...own, name: "Salon" }, template: "leads" })
    ).toThrow("Pass only one of form_app, app and template.");
    expect(() => appOfCreateInput({})).toThrow("list_app_templates");
  });
});

describe("copying a template (Apps › Start from a template)", () => {
  test("every template copies into an app with its sample records", async () => {
    for (const template of APP_TEMPLATES) {
      // biome-ignore lint/performance/noAwaitInLoops: one copy at a time, checked.
      const made = await run<{ artifactId: string; chatId: string }>(
        appGallery.createFromTemplate,
        { template: template.id, today: TODAY }
      );
      const app = rows("artifacts").find((row) => row._id === made.artifactId);
      expect(app).toMatchObject({
        kind: "app",
        title: template.app.name,
        threadId: made.chatId,
        rowCount: startRecordCount(template.records),
      });
      const records = rows("artifactRows").filter(
        (row) => row.artifactId === made.artifactId
      );
      expect(records.length).toBe(startRecordCount(template.records));
      expect([...((app?.sampleRows ?? []) as string[])].sort()).toEqual(
        records.map((row) => row._id).sort()
      );
      const version = rows("artifactVersions").find(
        (row) => row.artifactId === made.artifactId
      );
      const content = version?.content as { definition: string };
      expect(checkApp(JSON.parse(content.definition)).ok).toBe(true);
      const thread = rows("threads").find((row) => row._id === made.chatId);
      expect(thread?.kind).toBe("chat");
    }
  });

  test("the gym's sample dates are relative: one member due soon, one lapsed", async () => {
    const made = await run<{ artifactId: string }>(
      appGallery.createFromTemplate,
      { template: "gym_members", today: TODAY }
    );
    const renews = rows("artifactRows")
      .filter(
        (row) =>
          row.artifactId === made.artifactId && row.collection === "members"
      )
      .map((row) => (row.values as { renews: string }).renews)
      .sort();
    expect(renews).toEqual([
      "2026-12-27",
      "2027-01-01",
      "2027-01-22",
      "2027-07-29",
    ]);
  });

  test("the copy is a normal app: the person adds a row, then clears only the samples", async () => {
    const made = await run<{ artifactId: string }>(
      appGallery.createFromTemplate,
      { template: "expenses", today: TODAY }
    );
    const view = async () =>
      await run<{ artifact: { rowCount?: number; sampleRows?: number } }>(
        artifacts.get,
        { artifactId: made.artifactId }
      );
    expect((await view()).artifact.sampleRows).toBe(5);
    await run(artifacts.addRow, {
      artifactId: made.artifactId,
      collection: "expenses",
      values: {
        day: TODAY,
        item: "Coffee beans",
        category: "Supplies",
        amount: 24,
      },
    });
    // Removing one sample by hand leaves the rest to clear.
    const first = rows("artifactRows").find(
      (row) =>
        row.artifactId === made.artifactId &&
        (row.values as { item: string }).item === "Shop rent"
    ) as Row;
    await run(artifacts.deleteRow, { rowId: first._id });
    expect((await view()).artifact.sampleRows).toBe(4);
    const removed = await run<number>(apps.clearSampleRecords, {
      artifactId: made.artifactId,
    });
    expect(removed).toBe(4);
    const left = rows("artifactRows").filter(
      (row) => row.artifactId === made.artifactId
    );
    expect(left.map((row) => (row.values as { item: string }).item)).toEqual([
      "Coffee beans",
    ]);
    const after = await view();
    expect(after.artifact.sampleRows).toBeUndefined();
    expect(after.artifact.rowCount).toBe(1);
  });

  test("an unknown template is refused plainly", async () => {
    expect(
      await errorText(
        run(appGallery.createFromTemplate, { template: "spaceships" })
      )
    ).toContain("That template isn't there.");
  });
});

describe("create_app with starting records", () => {
  test("an agent's app starts with its records, checked; they aren't samples", async () => {
    const { chatId } = await run<{ chatId: string }>(
      appGallery.createFromTemplate,
      { template: "leads", today: TODAY }
    );
    const leads = appTemplate("leads")?.app;
    const made = await run<{ artifactId: string; note: string }>(
      artifacts.createForAgent,
      {
        actor: { threadId: chatId },
        title: "Leads",
        content: { kind: "app", definition: JSON.stringify(leads) },
        records: JSON.stringify({
          leads: [
            { name: "Ana Silva", stage: "New", follow_up: { expr: "today" } },
          ],
        }),
      }
    );
    expect(made.note).toContain("It starts with 1 record(s).");
    const rowsMade = rows("artifactRows").filter(
      (row) => row.artifactId === made.artifactId
    );
    expect(rowsMade.map((row) => row.values)).toEqual([
      {
        name: "Ana Silva",
        company: null,
        phone: null,
        email: null,
        stage: "New",
        value: null,
        follow_up: new Date().toISOString().slice(0, 10),
        notes: null,
      },
    ]);
    const app = rows("artifacts").find((row) => row._id === made.artifactId);
    expect(app?.sampleRows).toBeUndefined();
    expect(
      await errorText(
        run(artifacts.createForAgent, {
          actor: { threadId: chatId },
          title: "Leads",
          content: { kind: "app", definition: JSON.stringify(leads) },
          records: JSON.stringify({ leads: [{ stage: "Maybe" }] }),
        })
      )
    ).not.toBe("");
  });

  test("the tool takes records by collection; bad ones are refused", () => {
    const own = appTemplate("leads");
    if (!own) {
      throw new Error("no leads template");
    }
    expect(
      artifactToolSchemas.create_app.safeParse({
        app: own.app,
        records: { leads: [{ name: "Ana", stage: "New" }] },
      }).success
    ).toBe(true);
    expect(
      artifactToolSchemas.create_app.safeParse({
        app: own.app,
        records: { Leads: [{ name: "Ana" }] },
      }).success
    ).toBe(false);
  });
});
