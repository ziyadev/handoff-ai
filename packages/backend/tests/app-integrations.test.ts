import { describe, expect, mock, test } from "bun:test";
import {
  evaluateSources,
  integrationData,
  integrationRefreshSeconds,
  integrationRows,
  valueAt,
} from "../convex/appData";
import { checkApp } from "../convex/appModel";
import { parseServerOverrides } from "../convex/integrationEndpoints";
import { FakeDb } from "./fake-db";
import {
  customersAnswer,
  paymentsAnswer,
  stripeApp,
  stripeCustomers,
  stripeTools,
} from "./fixtures/integration-apps";

// Live integration sources (appModel `integration` + `operation`): the
// schema and its cross-checks, the resolver that turns a tool's JSON into
// rows, the read-only gate, which connection an app reads with, the
// "Connect" answers, and the check when an agent stores an app.

const ORG = "org_1";
const USER = "user_dana";
const active = () =>
  Promise.resolve({ userId: USER, access: { organization: { id: ORG } } });
mock.module("../convex/workspaces", () => ({
  resolveActive: active,
  requireActive: active,
  requirePermission: active,
}));
const calls: { name: string; args: unknown; connectionId: string }[] = [];
let answer: { isError: boolean; structured?: unknown; text: string } = {
  isError: false,
  text: "[]",
};
const realMcp = await import("../convex/orchestratorMcp");
mock.module("../convex/orchestratorMcp", () => ({
  ...realMcp,
  callWithToken: (
    _ctx: unknown,
    spec: { connectionId: string; name: string },
    args: unknown
  ) => {
    calls.push({ name: spec.name, args, connectionId: spec.connectionId });
    return Promise.resolve({ ...answer, token: "secret-token-123" });
  },
}));

const artifacts = await import("../convex/artifacts");
const appIntegrations = await import("../convex/appIntegrations");
const { toolRefusal } = await import("../convex/appIntegrationChecks");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const run = <T>(fn: unknown, ctx: unknown, args: unknown) =>
  (fn as { _handler: Handler })._handler(ctx, args) as Promise<T>;

const errorOf = (raw: unknown): string => {
  const result = checkApp(raw);
  return result.ok ? "" : result.error;
};

const withSource = (patch: Record<string, unknown>) => ({
  ...stripeApp,
  sources: {
    ...stripeApp.sources,
    customers: { ...stripeApp.sources.customers, ...patch },
  },
});

describe("the schema", () => {
  test("a Stripe dashboard on live sources is valid", () => {
    expect(errorOf(stripeApp)).toBe("");
  });

  test("live needs fields; live or synced, not both or neither", () => {
    expect(errorOf(withSource({ fields: undefined }))).toContain(
      "sources.customers.fields: say which columns"
    );
    expect(
      errorOf(withSource({ collection: "rows", instructions: "Sync it" }))
    ).toContain("not both");
    expect(
      errorOf({
        ...stripeApp,
        sources: {
          ...stripeApp.sources,
          customers: { kind: "integration", integration: "stripe" },
        },
      })
    ).toContain("not neither");
  });

  test("columns, filters and refresh are checked like any source", () => {
    expect(
      errorOf({
        ...stripeApp,
        components: {
          ...stripeApp.components,
          customers_table: {
            ...stripeApp.components.customers_table,
            columns: [{ field: "phone" }],
          },
        },
      })
    ).toContain('source "customers" has no field "phone"');
    expect(
      errorOf(withSource({ where: [{ field: "plan", op: "eq", value: "x" }] }))
    ).toContain('no field "plan"');
    expect(errorOf(withSource({ refresh_seconds: 2 }))).toContain(
      "refresh_seconds"
    );
    expect(
      errorOf(
        withSource({
          fields: [
            { key: "name", label: "A" },
            { key: "name", label: "B" },
          ],
        })
      )
    ).toContain("a key is there twice");
  });

  test("money currencies are ISO codes, on fields, stats and charts", () => {
    const withStat = (currency: string) => ({
      ...stripeApp,
      components: {
        ...stripeApp.components,
        stat_revenue: { ...stripeApp.components.stat_revenue, currency },
        payments_chart: { ...stripeApp.components.payments_chart, currency },
      },
    });
    expect(errorOf(withStat("EUR"))).toBe("");
    expect(errorOf(withStat("eur"))).toContain("currency");
    expect(errorOf(withStat("$"))).toContain("currency");
  });

  test("a synced source still works as before", () => {
    const synced = {
      ...stripeApp,
      collections: {
        issues: {
          label: "Issues",
          fields: [{ key: "title", label: "Title", type: "text" }],
        },
      },
      sources: {
        ...stripeApp.sources,
        customers: {
          kind: "integration",
          integration: "linear",
          collection: "issues",
          instructions: "My open issues",
        },
      },
      components: {
        ...stripeApp.components,
        customers_table: {
          type: "table",
          source: "customers",
          columns: [{ field: "title" }],
        },
      },
    };
    expect(errorOf(synced)).toBe("");
  });
});

describe("the resolver", () => {
  const { customers, payments } = stripeApp.sources;

  test("Stripe's list: rows at `data`, unix seconds as dates", () => {
    const read = integrationRows(
      customers as never,
      customersAnswer(stripeCustomers)
    );
    expect(read.ok).toBe(true);
    if (!read.ok) {
      return;
    }
    expect(read.total).toBe(3);
    expect(read.rows[0]).toEqual({
      name: "Maya Haddad",
      email: "maya@bakery.example",
      created: 1_796_083_200_000,
    });
  });

  test("the first list by default, nested paths, cents scaled to money", () => {
    const read = integrationRows(
      payments as never,
      paymentsAnswer(stripeCustomers)
    );
    expect(read.ok && read.rows[0]).toEqual({
      amount: 120,
      status: "succeeded",
      customer: "Maya Haddad",
      created: 1_796_083_200_000,
    });
  });

  test("objects become one row; a wrong path says so", () => {
    const balance = integrationRows(
      {
        rows: ".",
        fields: [
          { key: "currency" },
          { key: "amount", path: "available.0.amount", type: "number" },
        ],
      } as never,
      { currency: "usd", available: [{ amount: "4200" }] }
    );
    expect(balance.ok && balance.rows).toEqual([
      { currency: "usd", amount: 4200 },
    ]);
    const missing = integrationRows(
      { rows: "items", fields: [{ key: "id" }] } as never,
      { data: [] }
    );
    expect(missing).toEqual({
      ok: false,
      error: 'The result has no list at "items".',
    });
    expect(valueAt({ a: [{ b: 1 }] }, "a.0.b")).toBe(1);
    expect(valueAt({ a: 1 }, "a.b.c")).toBeUndefined();
  });

  test("cells: lists joined, objects by name, ISO times, yes/no, long text clipped", () => {
    const read = integrationRows(
      {
        fields: [
          { key: "labels" },
          { key: "owner" },
          { key: "due", type: "date" },
          { key: "done", type: "yesno" },
          { key: "body" },
        ],
      } as never,
      [
        {
          labels: ["bug", { name: "p1" }],
          owner: { name: "Dana" },
          due: "2026-12-30T10:00:00Z",
          done: "true",
          body: "x".repeat(900),
        },
      ]
    );
    const [row] = read.ok ? read.rows : [];
    expect(row?.labels).toBe("bug, p1");
    expect(row?.owner).toBe("Dana");
    expect(row?.due).toBe(Date.parse("2026-12-30T10:00:00Z"));
    expect(row?.done).toBe(true);
    expect(String(row?.body).length).toBe(500);
  });

  test("a limit caps the rows", () => {
    const read = integrationRows(
      { ...customers, limit: 2 } as never,
      customersAnswer(stripeCustomers)
    );
    expect(read.ok && read.rows.length).toBe(2);
  });

  test("a tool's answer: structured content first, else JSON text", () => {
    expect(integrationData({ structured: { a: 1 }, text: "nope" })).toEqual({
      ok: true,
      data: { a: 1 },
    });
    expect(integrationData({ text: ' [{"a":1}] ' })).toEqual({
      ok: true,
      data: [{ a: 1 }],
    });
    const prose = integrationData({ text: "Here are your customers: Maya" });
    expect(prose.ok).toBe(false);
  });

  test("rows flow into sources like collections: filters, sort, totals", () => {
    const customerRows = integrationRows(
      customers as never,
      customersAnswer(stripeCustomers)
    );
    const paymentRows = integrationRows(
      payments as never,
      paymentsAnswer(stripeCustomers)
    );
    const sources = evaluateSources(
      stripeApp as never,
      {
        collections: {},
        computer: [],
        integrations: {
          customers: customerRows.ok ? customerRows.rows : [],
          payments: paymentRows.ok ? paymentRows.rows : [],
        },
      },
      {},
      "2026-12-29"
    );
    expect(sources.customers?.map((row) => row.name)).toEqual([
      "Lina Karim",
      "Omar Saleh",
      "Maya Haddad",
    ]);
    // The failed payment is filtered out by `where`.
    expect(sources.payments).toHaveLength(5);
    expect(integrationRefreshSeconds(stripeApp as never)).toEqual({
      customers: 60,
      payments: 300,
    });
  });

  test("server overrides: JSON of http(s) URLs only", () => {
    expect(
      parseServerOverrides('{"stripe":"http://127.0.0.1:9/mcp","x":"ftp://a"}')
    ).toEqual({ stripe: "http://127.0.0.1:9/mcp" });
    expect(parseServerOverrides("not json")).toEqual({});
    expect(parseServerOverrides(undefined)).toEqual({});
  });
});

describe("read-only", () => {
  test("only tools the server marks read-only, and not turned off", () => {
    expect(toolRefusal("list_customers", "Stripe", stripeTools, [])).toBe(null);
    expect(toolRefusal("create_refund", "Stripe", stripeTools, [])).toContain(
      "can change Stripe, and apps only read"
    );
    expect(toolRefusal("list_charges", "Stripe", stripeTools, [])).toContain(
      'Stripe has no tool "list_charges" (read-only ones: list_customers'
    );
    expect(
      toolRefusal("list_customers", "Stripe", stripeTools, ["list_customers"])
    ).toContain("turned off");
  });
});

// ---- In the workspace ----------------------------------------------------------------

const setup = async () => {
  const db = new FakeDb();
  const threadId = await db.insert("threads", {
    organizationId: ORG,
    number: 7,
    title: "Revenue",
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
  const queries: Record<string, unknown> = {};
  const ctx = {
    db,
    runQuery: (_ref: unknown, args: unknown) =>
      run(appIntegrations.binding, { db }, args),
    runMutation: () => Promise.resolve(null),
  };
  return { db, ctx, threadId, queries };
};

const connect = async (
  db: FakeDb,
  scope: "workspace" | "personal",
  options: { health?: "healthy" | "auth-expired"; disabled?: string[] } = {}
) => {
  const connectionId = await db.insert("integrationConnections", {
    organizationId: ORG,
    integrationId: "stripe",
    scope,
    ...(scope === "personal" ? { ownerUserId: USER } : {}),
    connectedBy: USER,
    account: { name: scope },
    authKind: "oauth",
    disabledTools: options.disabled ?? [],
    health: options.health ?? "healthy",
    connectedAt: 1,
  });
  await db.insert("integrationToolCache", {
    connectionId,
    tools: stripeTools,
    fetchedAt: 1,
  });
  return connectionId;
};

const createApp = async (ctx: unknown, threadId: string, app: unknown) =>
  (
    await run<{ artifactId: string }>(artifacts.createForAgent, ctx, {
      actor: { threadId },
      title: "Stripe Revenue",
      content: { kind: "app", definition: JSON.stringify(app) },
    })
  ).artifactId;

const read = (ctx: unknown, artifactId: string, sourceId: string) =>
  run<Record<string, unknown>>(appIntegrations.integrationSource, ctx, {
    artifactId,
    sourceId,
  });

describe("live sources in the workspace", () => {
  test("not connected: the app asks to connect, nothing is called", async () => {
    const { ctx, threadId } = await setup();
    const appId = await createApp(ctx, threadId, stripeApp);
    calls.length = 0;
    expect(await read(ctx, appId, "customers")).toEqual({
      status: "not_connected",
      integration: "stripe",
      name: "Stripe",
    });
    expect(calls).toHaveLength(0);
  });

  test("connected: reads with the person's own connection, rows come back", async () => {
    const { db, ctx, threadId } = await setup();
    const appId = await createApp(ctx, threadId, stripeApp);
    await connect(db, "workspace");
    const mine = await connect(db, "personal");
    answer = {
      isError: false,
      text: JSON.stringify(customersAnswer(stripeCustomers)),
    };
    calls.length = 0;
    const result = await read(ctx, appId, "customers");
    expect(result.status).toBe("ok");
    expect((result.rows as unknown[]).length).toBe(3);
    expect(calls).toEqual([
      { name: "list_customers", args: { limit: 20 }, connectionId: mine },
    ]);
  });

  test("expired grants say reconnect; tool errors and prose are errors", async () => {
    const { db, ctx, threadId } = await setup();
    const appId = await createApp(ctx, threadId, stripeApp);
    await connect(db, "workspace", { health: "auth-expired" });
    expect((await read(ctx, appId, "customers")).status).toBe("expired");

    const fresh = await setup();
    const otherId = await createApp(fresh.ctx, fresh.threadId, stripeApp);
    await connect(fresh.db, "workspace");
    answer = { isError: true, text: "rate limited, token secret-token-123" };
    const failed = await read(fresh.ctx, otherId, "customers");
    expect(failed.status).toBe("error");
    expect(failed.message).toBe("Stripe: rate limited, token [redacted]");
    answer = { isError: false, text: "You have 3 customers." };
    expect((await read(fresh.ctx, otherId, "customers")).message).toContain(
      "answered with text, not data"
    );
  });

  test("a tool turned off on the Connections page is refused, not called", async () => {
    const { db, ctx, threadId } = await setup();
    const appId = await createApp(ctx, threadId, stripeApp);
    await connect(db, "workspace", { disabled: ["list_customers"] });
    calls.length = 0;
    const result = await read(ctx, appId, "customers");
    expect(result.status).toBe("refused");
    expect(calls).toHaveLength(0);
  });

  test("storing an app: a write tool or an unknown integration is refused", async () => {
    const { db, ctx, threadId } = await setup();
    await connect(db, "workspace");
    const writes = withSource({ operation: "create_customer" });
    await expect(createApp(ctx, threadId, writes)).rejects.toThrow(
      "can change Stripe, and apps only read"
    );
    await expect(
      createApp(ctx, threadId, withSource({ integration: "gmail" }))
    ).rejects.toThrow("no integration");
    // Unconnected integrations can't be checked yet: people see Connect.
    const other = await setup();
    expect(await createApp(other.ctx, other.threadId, writes)).toBeTruthy();
  });
});
