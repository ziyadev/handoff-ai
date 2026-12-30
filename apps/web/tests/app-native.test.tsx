import { describe, expect, test } from "bun:test";
import type { StoredRecord } from "@handoff/backend/convex/appData";
import type { SpecApp } from "@handoff/backend/convex/appModel";
import { checkApp, formApp } from "@handoff/backend/convex/appModel";
import { artifactToolSchemas } from "@handoff/backend/convex/artifactToolKit";
import {
  contactForm,
  contactsDeskApp,
  sampleContacts,
} from "@handoff/backend/tests/fixtures/apps";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { donutSlices } from "../src/components/apps/app-chart.tsx";
import { fieldProblem } from "../src/components/apps/app-data-views.tsx";
import type { AppHandlers } from "../src/components/apps/app-runtime.tsx";
import { SpecAppView } from "../src/components/apps/app-view.tsx";
import { appWords } from "../src/lib/app-words.ts";
import { accentStyle } from "../src/lib/apps.ts";
import { customAppSrcDoc, KIT_CSS } from "../src/lib/custom-app.ts";
import { customAppPageDoc } from "../src/lib/custom-app-files.ts";

// Apps from Handoff's own components: the multilingual contact form
// (English, Arabic right to left, French), its fields checked as typed in
// the person's language, the contacts desk's table (search, filters,
// columns, pages, a ⋯ menu per row, select all), and custom code that
// picks up Handoff's look and the app's language.

const TODAY = "2026-12-29";

const specOf = (raw: unknown): SpecApp => {
  const checked = checkApp(raw);
  if (!checked.ok || checked.app.kind !== "spec") {
    throw new Error(checked.ok ? "not a spec app" : checked.error);
  }
  return checked.app;
};

const form = artifactToolSchemas.create_app.parse({
  form_app: contactForm,
}).form_app;
if (!form) {
  throw new Error("no form app");
}
const contactApp = specOf(formApp(form));
const desk = specOf(contactsDeskApp);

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

const draw = async (
  app: SpecApp,
  collections: Record<string, StoredRecord[]>,
  initialLanguage?: string
) =>
  await renderAll(
    <SpecAppView
      app={app}
      handlers={handlers}
      inputs={{ collections, computer: [] }}
      today={TODAY}
      {...(initialLanguage ? { initialLanguage } : {})}
    />
  );

const records = (rows: Record<string, unknown>[]): StoredRecord[] =>
  rows.map((values, index) => ({
    _id: `artifactRows:${index}`,
    createdAt: index,
    updatedAt: index,
    values: values as StoredRecord["values"],
  }));

describe("the multilingual contact form", () => {
  test("English: the form from Handoff's components and a language switcher", async () => {
    const html = await draw(contactApp, { entries: [] });
    expect(html).toContain("Contact Form");
    expect(html).toContain('aria-label="Language"');
    for (const name of ["English", "العربية", "Français"]) {
      expect(html).toContain(name);
    }
    expect(html).toContain('type="email"');
    expect(html).toContain('type="tel"');
    expect(html).toContain("Get in touch");
    expect(html).toContain("Send");
    expect(html).toContain("(optional)");
    expect(html).toContain('dir="ltr"');
  });

  test("Arabic: right to left, the agent's texts and Handoff's words translated", async () => {
    const html = await draw(contactApp, { entries: [] }, "ar");
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('lang="ar"');
    for (const text of [
      "نموذج التواصل",
      "الاسم",
      "البريد الإلكتروني",
      "الهاتف",
      "تواصل معنا",
      "إرسال",
      "(اختياري)",
      "لا يوجد شيء بعد.",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("Get in touch");
    expect(html).toContain('dir="rtl" role="radiogroup"');
  });

  test("French: Handoff's words too", async () => {
    const html = await draw(contactApp, { entries: [] }, "fr");
    expect(html).toContain("Formulaire de contact");
    expect(html).toContain("Envoyer");
    expect(html).toContain("(facultatif)");
  });

  test("fields are checked as typed, the error in the person's language", () => {
    const [name, email, phone] = contactApp.collections?.entries?.fields ?? [];
    if (!(name && email && phone)) {
      throw new Error("missing fields");
    }
    const english = appWords(contactApp, "en");
    const arabic = appWords(contactApp, "ar");
    expect(fieldProblem(name, "", english)).toBe("This is required.");
    expect(fieldProblem(email, "layla@", english)).toBe(
      "Enter an email address like name@example.com."
    );
    expect(fieldProblem(email, "layla@sahra.sa", english)).toBeUndefined();
    expect(fieldProblem(phone, "", english)).toBeUndefined();
    expect(fieldProblem(phone, "12", arabic)).toContain("أدخل رقم هاتف");
    expect(appWords(contactApp, "de")("add")).toBe("Add");
  });
});

describe("the contacts desk table", () => {
  const many = records([
    ...sampleContacts(TODAY),
    ...sampleContacts(TODAY).map((row) => ({
      ...row,
      name: `${row.name} II`,
    })),
  ]);

  test("search, filters, columns, select all, a ⋯ menu per row, pages", async () => {
    const html = await draw(desk, { contacts: many, drafts: [] });
    expect(html).toContain('placeholder="Search name, email, company…"');
    expect(html).toContain(">Status<");
    expect(html).toContain(">Source<");
    expect(html).toContain("Columns");
    expect(html).toContain('aria-label="Select all"');
    expect(html.match(/aria-label="Actions"/gu)?.length).toBe(10);
    expect(html).toContain("Page 1 of 2");
    // Hidden at first: phone and source columns aren't drawn.
    expect(html).not.toContain("+966 55 123 4567");
    // Sorted by name, ascending: Amélie first.
    expect(html.indexOf("Amélie Durand")).toBeLessThan(
      html.indexOf("Hugo Martin")
    );
    // Loose links per row are gone: the actions live in the menu.
    expect(html).not.toContain(">Mark qualified<");
  });

  test("an empty desk says so without a toolbar", async () => {
    const html = await draw(desk, { contacts: [], drafts: [] });
    expect(html).toContain("Nothing here yet.");
    expect(html).not.toContain("Columns");
  });
});

describe("custom code looks like Handoff", () => {
  test("plain elements are styled from the tokens, in the app's language", () => {
    expect(KIT_CSS).toContain(":where(button,input[type=button]");
    expect(KIT_CSS).toContain(":where(button[type=submit]");
    expect(KIT_CSS).toContain("background:var(--primary)");
    expect(KIT_CSS).toContain(":where(table)");
    const doc = customAppSrcDoc(
      "<button>Go</button>",
      { "--primary": "#111" },
      "light",
      { lang: "ar", dir: "rtl" }
    );
    expect(doc).toContain('document.documentElement.lang="ar"');
    expect(doc).toContain('document.documentElement.dir="rtl"');
    expect(doc).toContain('lang:"ar"');
    expect(doc.indexOf('id="hx-kit"')).toBeLessThan(doc.indexOf("<button>"));
    const page = customAppPageDoc(
      { "index.html": "<p>Hi</p>" },
      { path: "index.html", search: "", hash: "" },
      {},
      "dark",
      { lang: "fr", dir: "ltr" }
    );
    expect(page).toContain('lang:"fr"');
    expect(page).toContain(":where(input:not(");
  });
});

describe("charts, grids and frames that fit", () => {
  test("a donut adds the smallest slices up as Other instead of dropping them", () => {
    const slices = donutSlices([
      { name: "Riyadh", value: 50 },
      { name: "Jeddah", value: 30 },
      { name: "Dammam", value: 10 },
      { name: "Abha", value: 6 },
      { name: "Tabuk", value: 4 },
      { name: "None", value: 0 },
    ]);
    expect(slices.map((each) => [each.name, each.value])).toEqual([
      ["Riyadh", 50],
      ["Jeddah", 30],
      ["Dammam", 10],
      ["Other", 10],
    ]);
    expect(new Set(slices.map((each) => each.color)).size).toBe(4);
  });

  test("the chart series after the accent never repeat it", () => {
    const green = accentStyle("green") as Record<string, string>;
    expect(green["--chart-1"]).toBe("var(--green)");
    expect(
      ["--chart-2", "--chart-3", "--chart-4"].map((key) => green[key])
    ).not.toContain("var(--green)");
    const violet = accentStyle("violet") as Record<string, string>;
    expect(violet["--chart-2"]).toBe("var(--green)");
  });

  test("a grid child spans columns; a list shows a second meta line", async () => {
    const app = specOf({
      kind: "spec",
      name: "Tables",
      description: "Tonight's reservations.",
      icon: "restaurant",
      accent: "rose",
      collections: {
        bookings: {
          label: "Bookings",
          fields: [
            { key: "guest", label: "Guest", type: "text" },
            { key: "day", label: "Day", type: "date" },
            { key: "time", label: "Time", type: "text" },
          ],
        },
      },
      sources: { bookings: { kind: "records", collection: "bookings" } },
      pages: [{ id: "home", title: "Tonight", children: ["grid"] }],
      components: {
        grid: {
          type: "grid",
          columns: 3,
          spans: { list: 2 },
          children: ["list", "note"],
        },
        list: {
          type: "list",
          source: "bookings",
          title: "guest",
          meta: "day",
          meta_format: "date",
          detail: "time",
        },
        note: { type: "text", text: "Walk-ins welcome." },
      },
    });
    const html = await draw(app, {
      bookings: records([{ guest: "Layla", day: "2026-12-30", time: "19:30" }]),
    });
    expect(html).toContain('class="min-w-0 @xl:col-span-2"');
    expect(html).toContain("30 Dec 2026");
    expect(html).toContain("19:30");
  });

  test("a custom frame reports its height so it grows instead of scrolling", () => {
    const doc = customAppSrcDoc("<p>Hi</p>", {}, "light");
    expect(doc).toContain('event:"size"');
    expect(doc).toContain("ResizeObserver");
  });
});
