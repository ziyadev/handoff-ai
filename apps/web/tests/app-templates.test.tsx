import { describe, expect, test } from "bun:test";
import type { StoredRecord } from "@handoff/backend/convex/appData";
import type { SpecApp } from "@handoff/backend/convex/appModel";
import { checkApp } from "@handoff/backend/convex/appModel";
import { startRowValues } from "@handoff/backend/convex/appStartRecords";
import type { AppTemplate } from "@handoff/backend/convex/appTemplates";
import { APP_TEMPLATES } from "@handoff/backend/convex/appTemplates";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import type { AppHandlers } from "../src/components/apps/app-runtime.tsx";
import { SampleRecordsNote } from "../src/components/apps/app-sample-records.tsx";
import { SpecAppView } from "../src/components/apps/app-view.tsx";
import { appEmptyState } from "../src/lib/app-empty.ts";

// App templates in the web app (backend appTemplates.ts): a copied
// template opens on its first page with its sample records drawn, not an
// empty state, and the note on top says how many samples are left with a
// button that clears them (components/apps/app-sample-records.tsx).

const TODAY = "2026-12-29";

const noop = () => Promise.resolve();
const ignore = () => undefined;
const handlers: AppHandlers = {
  addRecord: noop,
  updateRecord: noop,
  deleteRecords: noop,
  ask: () => Promise.resolve("Asked."),
  refresh: noop,
  openUrl: noop,
};

const renderAll = async (node: ReactNode): Promise<string> => {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  return await new Response(stream).text();
};

const specOf = (raw: unknown): SpecApp => {
  const checked = checkApp(raw);
  if (!checked.ok || checked.app.kind !== "spec") {
    throw new Error(checked.ok ? "not a spec app" : checked.error);
  }
  return checked.app;
};

/** A template's sample records as the app reads them once copied. */
const copiedRecords = (
  template: AppTemplate
): Record<string, StoredRecord[]> => {
  const out: Record<string, StoredRecord[]> = {};
  for (const [name, rows] of Object.entries(template.records)) {
    out[name] = rows.map((values, index) => ({
      _id: `artifactRows:${name}_${index}`,
      createdAt: index,
      updatedAt: index,
      values: startRowValues(values, TODAY),
    }));
  }
  return out;
};

/** The first record's first text value of the app's first collection. */
const firstSampleText = (template: AppTemplate, app: SpecApp): string => {
  const [name, collection] = Object.entries(app.collections ?? {})[0] ?? [];
  const field = collection?.fields.find((each) => each.type === "text");
  const value = name && field ? template.records[name]?.[0]?.[field.key] : "";
  if (typeof value !== "string" || value === "") {
    throw new Error(`${template.id}: no sample text to look for`);
  }
  return value;
};

describe("a copied template", () => {
  for (const template of APP_TEMPLATES) {
    test(`${template.id} opens with its sample records, not an empty state`, async () => {
      const app = specOf(template.app);
      const collections = copiedRecords(template);
      const html = await renderAll(
        <SpecAppView
          app={app}
          empty={appEmptyState(app, {
            records: collections,
            recordsPending: false,
            computer: { readings: 0, problem: null, message: null },
          })}
          handlers={handlers}
          inputs={{ collections, computer: [] }}
          today={TODAY}
        />
      );
      expect(html).not.toContain("data-app-empty");
      expect(html).toContain(firstSampleText(template, app));
      expect(html).toContain(app.pages[0]?.title ?? "");
    });
  }
});

describe("the sample records note", () => {
  test("says how many are left and offers to clear them", async () => {
    const html = await renderAll(
      <SampleRecordsNote clearing={false} count={5} onClear={ignore} />
    );
    expect(html).toContain('data-app-samples="5"');
    expect(html).toContain("This app has <!-- -->5 sample records");
    expect(html).toContain("anything you added stays");
    expect(html).toContain("Clear sample records");
    expect(html).not.toContain(`disabled=""`);
  });

  test("one left reads as one; clearing disables the button", async () => {
    const html = await renderAll(
      <SampleRecordsNote clearing count={1} onClear={ignore} />
    );
    expect(html).toContain("1 sample record<");
    expect(html).toContain(`disabled=""`);
  });
});
