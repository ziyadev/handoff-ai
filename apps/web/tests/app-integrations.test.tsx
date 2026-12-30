import { describe, expect, test } from "bun:test";
import type { Row } from "@handoff/backend/convex/appData";
import { integrationRows } from "@handoff/backend/convex/appData";
import type { CustomApp, SpecApp } from "@handoff/backend/convex/appModel";
import { checkApp } from "@handoff/backend/convex/appModel";
import {
  customersAnswer,
  paymentsAnswer,
  stripeApp,
  stripeCustomers,
} from "@handoff/backend/tests/fixtures/integration-apps";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import type { AppHandlers } from "../src/components/apps/app-runtime.tsx";
import { SpecAppView } from "../src/components/apps/app-view.tsx";
import { answerBridge } from "../src/components/apps/custom-app-frame.tsx";
import { appEmptyState } from "../src/lib/app-empty.ts";
import type { IntegrationSourceState } from "../src/lib/apps.ts";

// Live integration sources in the web app: the Stripe dashboard with its
// data, the "Connect Stripe" state when it isn't connected, a failed read,
// and a custom app's bridge on the same states.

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

/** Renders inside a router (the Connect button is a link). */
const renderAll = async (node: ReactNode): Promise<string> => {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => node }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  const stream = await renderToReadableStream(
    <RouterProvider router={router} />
  );
  await stream.allReady;
  return await new Response(stream).text();
};

const rowsOf = (sourceId: "customers" | "payments", answer: unknown) => {
  const read = integrationRows(stripeApp.sources[sourceId] as never, answer);
  if (!read.ok) {
    throw new Error(read.error);
  }
  return read.rows;
};

const connected: Record<string, IntegrationSourceState> = {
  customers: {
    status: "ok",
    rows: rowsOf("customers", customersAnswer(stripeCustomers)),
    total: 3,
    fetchedAt: 1,
  },
  payments: {
    status: "ok",
    rows: rowsOf("payments", paymentsAnswer(stripeCustomers)),
    total: 6,
    fetchedAt: 1,
  },
};

const draw = async (integrations: Record<string, IntegrationSourceState>) => {
  const rows: Record<string, readonly Row[]> = {};
  for (const [sourceId, state] of Object.entries(integrations)) {
    if (state.status === "ok") {
      rows[sourceId] = state.rows;
    }
  }
  return await renderAll(
    <SpecAppView
      app={specOf(stripeApp)}
      handlers={handlers}
      inputs={{ collections: {}, computer: [], integrations: rows }}
      integrations={integrations}
      today={TODAY}
    />
  );
};

describe("live integration sources", () => {
  test("connected: customers, revenue and payments from Stripe", async () => {
    const html = await draw(connected);
    expect(html).toContain("Maya Haddad");
    expect(html).toContain("lina@clinic.example");
    // 120 + 30 + 165 + 210 + 30 succeeded; the failed $30 is filtered out.
    // Money takes the amount field's currency (USD), in the stat and the chart.
    expect(html).toContain("$555.00");
    // The chart axis, short (compact) but in the field's currency.
    expect(html).toContain(">$400<");
    expect(html).not.toContain("data-integration-gate");
    expect(html).not.toContain("Connect Stripe");
  });

  test("not connected: a Connect Stripe banner and each view says so", async () => {
    const missing: IntegrationSourceState = {
      status: "not_connected",
      integration: "stripe",
      name: "Stripe",
    };
    const html = await draw({ customers: missing, payments: missing });
    expect(html).toContain('data-integration-banner="stripe"');
    // One banner for the integration, not one per source.
    expect(html.split("data-integration-banner=").length - 1).toBe(1);
    expect(html).toContain("Connect Stripe</a>");
    expect(html).toContain(
      "/settings/connections?connect=true&amp;mcp=stripe#tools"
    );
    expect(html).toContain('data-integration-gate="not_connected"');
    expect(html).toContain("Connect Stripe to see this");
    expect(html).not.toContain("No customers in Stripe yet.");
    // Every view of a blocked source says so: the 3 stats, the chart and
    // the table. No made-up zeros.
    expect(html.split('data-integration-gate="not_connected"').length - 1).toBe(
      5
    );
    expect(html).not.toContain("$0.00");
    expect(html).not.toContain('tabular-nums">0<');
  });

  test("money uses the binding's currency code, never a hardcoded $", async () => {
    const app = specOf({
      ...stripeApp,
      components: {
        ...stripeApp.components,
        stat_revenue: {
          ...stripeApp.components.stat_revenue,
          currency: "EUR",
        },
      },
    });
    const html = await renderAll(
      <SpecAppView
        app={app}
        handlers={handlers}
        inputs={{
          collections: {},
          computer: [],
          integrations: {
            customers: rowsOf("customers", customersAnswer(stripeCustomers)),
            payments: rowsOf("payments", paymentsAnswer(stripeCustomers)),
          },
        }}
        integrations={connected}
        today={TODAY}
      />
    );
    expect(html).toContain("€555.00");
    // The chart still reads the field's own currency.
    // The chart axis, short (compact) but in the field's currency.
    expect(html).toContain(">$400<");
  });

  test('a live app is never "not synced yet": Connect says what\'s missing', () => {
    expect(
      appEmptyState(specOf(stripeApp), {
        computer: { message: null, problem: null, readings: 0 },
        records: {},
        recordsPending: false,
      })
    ).toBeNull();
  });

  test("expired and failed reads: reconnect, or the reason with Try again", async () => {
    const html = await draw({
      customers: { status: "expired", integration: "stripe", name: "Stripe" },
      payments: {
        status: "error",
        integration: "stripe",
        name: "Stripe",
        message: "Stripe didn't answer in 30s.",
      },
    });
    expect(html).toContain("Reconnect Stripe");
    expect(html).toContain("Stripe didn&#x27;t answer in 30s.");
    expect(html).toContain("Try again");
  });

  test("a custom app's bridge: rows when read, the reason when not", async () => {
    const app = {
      ...stripeApp,
      kind: "custom",
      html: "<div id=app></div>",
    } as unknown as CustomApp;
    const base = {
      app,
      handlers,
      inputs: {
        collections: {},
        computer: [],
        integrations: {
          customers: rowsOf("customers", customersAnswer(stripeCustomers)),
        },
      },
      today: TODAY,
    };
    const listed = (await answerBridge(
      { ...base, integrations: connected },
      "source",
      { id: "customers" }
    )) as { name: string }[];
    expect(listed.map((row) => row.name)).toEqual([
      "Lina Karim",
      "Omar Saleh",
      "Maya Haddad",
    ]);
    await expect(
      answerBridge(
        {
          ...base,
          integrations: {
            customers: {
              status: "not_connected",
              integration: "stripe",
              name: "Stripe",
            },
          },
        },
        "source",
        { id: "customers" }
      )
    ).rejects.toThrow("Connect Stripe to see this (not connected).");
  });
});
