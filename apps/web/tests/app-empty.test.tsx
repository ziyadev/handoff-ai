import { describe, expect, test } from "bun:test";
import type { StoredRecord } from "@handoff/backend/convex/appData";
import type { SpecApp } from "@handoff/backend/convex/appModel";
import { checkApp } from "@handoff/backend/convex/appModel";
import { appTemplate } from "@handoff/backend/convex/appTemplates";
import {
  gymApp,
  laptopApp,
  sampleMembers,
} from "@handoff/backend/tests/fixtures/apps";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import type { AppHandlers } from "../src/components/apps/app-runtime.tsx";
import { SpecAppView } from "../src/components/apps/app-view.tsx";
import type { AppEmptyInputs } from "../src/lib/app-empty.ts";
import {
  appEmptyState,
  askAgentPrompt,
  formFor,
  integrationName,
  singularOf,
} from "../src/lib/app-empty.ts";

// Empty apps (lib/app-empty.ts, components/apps/app-empty-state.tsx): why
// an app has nothing to show, worked out from its sources, and the card
// that says what it is, why it's empty and what to do next.

const TODAY = "2026-12-29";

const specOf = (raw: unknown): SpecApp => {
  const checked = checkApp(raw);
  if (!checked.ok || checked.app.kind !== "spec") {
    throw new Error(checked.ok ? "not a spec app" : checked.error);
  }
  return checked.app;
};

const gymTemplate = specOf(appTemplate("gym_members")?.app);
const gym = specOf(gymApp);
const laptop = specOf(laptopApp);

const record = (values: StoredRecord["values"]): StoredRecord => ({
  _id: "artifactRows:1",
  createdAt: 1,
  updatedAt: 1,
  values,
});

const inputs = (over: Partial<AppEmptyInputs> = {}): AppEmptyInputs => ({
  records: {},
  recordsPending: false,
  computer: { readings: 0, problem: null, message: null },
  ...over,
});

const noop = () => Promise.resolve();
const askAgent = () => undefined;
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

describe("why an app is empty", () => {
  test("no records yet: the collection with a form, and where the form is", () => {
    const empty = appEmptyState(gymTemplate, inputs());
    expect(empty).toEqual({
      kind: "records",
      collection: "members",
      label: "Members",
      form: { componentId: "signup_form", pageId: "signup" },
    });
  });

  test("one record anywhere and it isn't empty; still loading says nothing", () => {
    expect(
      appEmptyState(
        gymTemplate,
        inputs({ records: { checkins: [record({ member: "Omar" })] } })
      )
    ).toBeNull();
    expect(appEmptyState(gymTemplate, inputs({ recordsPending: true }))).toBe(
      null
    );
  });

  test("a computer app viewed elsewhere, or a reading that broke", () => {
    const elsewhere = appEmptyState(
      laptop,
      inputs({
        computer: { readings: 0, problem: "elsewhere", message: "Open it" },
      })
    );
    expect(elsewhere).toEqual({
      kind: "computer",
      problem: "elsewhere",
      message: "Open it",
    });
    expect(
      appEmptyState(
        laptop,
        inputs({
          computer: { readings: 0, problem: "failed", message: "Timed out" },
        })
      )?.kind
    ).toBe("computer");
    // Readings in: nothing to explain.
    expect(
      appEmptyState(
        laptop,
        inputs({ computer: { readings: 1, problem: null, message: null } })
      )
    ).toBeNull();
  });

  test("an integration source that hasn't synced", () => {
    const linear = specOf({
      ...gym,
      collections: {
        ...gym.collections,
        issues: {
          label: "Issues",
          fields: [{ key: "title", label: "Title", type: "text" }],
        },
      },
      sources: {
        ...gym.sources,
        issues: {
          kind: "integration",
          integration: "linear",
          collection: "issues",
          instructions: "Open issues",
        },
      },
    });
    const members = sampleMembers(TODAY).map((values) => record(values));
    expect(appEmptyState(linear, inputs({ records: { members } }))).toEqual({
      kind: "integration",
      integration: "linear",
      sourceId: "issues",
    });
  });

  test("words: singular labels, integration names, the agent's prompt", () => {
    expect(singularOf("Members")).toBe("member");
    expect(singularOf("Entries")).toBe("entry");
    expect(singularOf("Check-ins")).toBe("check-in");
    expect(singularOf("Stock")).toBe("stock");
    expect(integrationName("google_sheets")).toBe("Google Sheets");
    expect(askAgentPrompt({ name: "Gym members" }, "a1", "adapt")).toContain(
      'Adapt my "Gym members" app (id a1)'
    );
    expect(formFor(laptop, "members")).toBeNull();
  });
});

describe("the empty state card", () => {
  test("a new template app says what it is and offers its first record", async () => {
    const html = await renderAll(
      <SpecAppView
        app={gymTemplate}
        empty={appEmptyState(gymTemplate, inputs())}
        handlers={handlers}
        inputs={{ collections: {}, computer: [] }}
        onAskAgent={askAgent}
        today={TODAY}
      />
    );
    expect(html).toContain('data-app-empty="records"');
    expect(html).toContain("No members yet");
    expect(html).toContain("Members, their plans, check-ins");
    expect(html).toContain("Add the first member");
    expect(html).toContain("Ask an agent to fill it");
  });

  test("with records there's no card", async () => {
    const members = sampleMembers(TODAY).map((values) => record(values));
    const collections = { members, checkins: [] };
    const html = await renderAll(
      <SpecAppView
        app={gymTemplate}
        empty={appEmptyState(gymTemplate, inputs({ records: collections }))}
        handlers={handlers}
        inputs={{ collections, computer: [] }}
        today={TODAY}
      />
    );
    expect(html).not.toContain("data-app-empty");
  });

  test("a computer app viewed elsewhere says to open it on that computer", async () => {
    const html = await renderAll(
      <SpecAppView
        app={laptop}
        empty={appEmptyState(
          laptop,
          inputs({
            computer: { readings: 0, problem: "elsewhere", message: "x" },
          })
        )}
        handlers={handlers}
        inputs={{ collections: {}, computer: [] }}
        today={TODAY}
      />
    );
    expect(html).toContain('data-app-empty="elsewhere"');
    expect(html).toContain("This app shows one computer");
    expect(html).toContain("Open Handoff on that computer");
  });
});
