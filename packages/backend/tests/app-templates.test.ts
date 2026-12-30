import { describe, expect, test } from "bun:test";
import { evaluateSources } from "../convex/appData";
import { checkApp } from "../convex/appModel";
import {
  APP_TEMPLATE_IDS,
  APP_TEMPLATES,
  appTemplate,
  templatesText,
} from "../convex/appTemplates";
import { appOfCreateInput } from "../convex/artifactCalls";
import { artifactToolSchemas } from "../convex/artifactToolKit";

// App templates (appTemplates.ts): every template is a normal app
// definition that checkApp accepts, empty of records; agents list them and
// start create_app from one.

const TODAY = "2026-12-29";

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

  test("the starters are there: gym, shop, leads, bookings", () => {
    expect(APP_TEMPLATE_IDS).toEqual([
      "gym_members",
      "shop_orders",
      "leads",
      "bookings",
    ]);
    expect(new Set(APP_TEMPLATE_IDS).size).toBe(APP_TEMPLATES.length);
  });

  test("each is a spec app with identity, collections and a form, no sample rows", () => {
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
