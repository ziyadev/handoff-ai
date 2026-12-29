/**
 * "Make a complex analytics page from the data in my other app on this
 * computer", end to end, on a real Postgres holding a shop's database (the
 * "other app": orders, products, customers):
 * - the person asks; the agent (the Anthropic stand-in, through the real
 *   gateway) finds no database connected, makes the app with the shop's
 *   database in "databases" and says to connect it;
 * - the person opens the app and fills the Connect card (type, host, port,
 *   database, user, password). Connect tries it on this computer, keeps it
 *   there encrypted, and wakes the agent; the password never reaches it;
 * - the agent reads the schema (read_database_schema), tries its queries
 *   (query_database; a DELETE it tries is refused), then turns the app into
 *   the analytics page (revenue by day, top products, KPIs, recent orders);
 * - the page shows the database's real numbers, "Updated just now", and
 *   Refresh reads again;
 * - the shop's data and schema are byte-for-byte what they were;
 * - when the other app changes its tables, the card says so and the rest
 *   of the page keeps working.
 *
 * Run: `bun apps/desktop/e2e/db-analytics.ts` (after build:resources), with
 * Postgres on PATH or in /usr/lib/postgresql/<n>/bin (or
 * HANDOFF_TEST_POSTGRES_URL). E2E_OUT for data, E2E_SHOTS for
 * db-connect.png and db-analytics.png (2x). E2E_CHROME: a Chrome to use
 * instead of Playwright's.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import {
  shopAnalyticsApp,
  shopQueries,
} from "../../../packages/backend/tests/fixtures/database-apps.ts";
import type { StandinReply } from "../../../packages/runtime/test/support/anthropic-standin.ts";
import {
  answeredTools,
  startAnthropicStandin,
} from "../../../packages/runtime/test/support/anthropic-standin.ts";
import {
  postgresFingerprint,
  shopData,
  shopTruth,
  startPostgres,
} from "../../../packages/runtime/test/support/shop-db.ts";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, tableRows } from "./lib/host.ts";

const OUT = process.env.E2E_OUT ?? join(process.cwd(), "e2e-out-db-analytics");
const SHOTS = process.env.E2E_SHOTS ?? OUT;
mkdirSync(SHOTS, { recursive: true });
const GATEWAY_PORT = 14_991;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 30_000;
const HOST_TIMEOUT_MS = 240_000;
const WINDOW = { width: 1360, height: 1000 };
const CLAUDE_CODE = /^Your Claude account/u;
const ARTIFACT_ID = /artifactId\\?":\\?"(?<id>[^"\\]+)/u;
const APP_NAME = "Shop Analytics";

const ASK =
  "Make me a complex analytics page from the data in my shop app on this computer: revenue by day, top products and the main KPIs.";
const CONNECT_REPLY =
  "I made Shop Analytics. Connect your shop's database in the app (it stays read-only) and I'll finish the page.";
const DONE_REPLY =
  "Your analytics page is ready: revenue by day, top products, KPIs and recent orders, read-only from the shop's database.";
const CONNECTED_MARK = 'connected the database \\"shop\\"';
const SNEAKY_DELETE = "delete from orders where id = 1";

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);

const expect = (ok: boolean, what: string) => {
  if (!ok) {
    throw new Error(what);
  }
  process.stdout.write(`  ✓ ${what}\n`);
};

const money = (value: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    value
  );

const pg = await startPostgres(join(OUT, "postgres"));
if (!pg) {
  throw new Error(
    "No Postgres: install it (initdb, pg_ctl) or set HANDOFF_TEST_POSTGRES_URL."
  );
}
const truth = shopTruth(shopData());

/** The app before the database is connected: it names the database to connect. */
const waitingApp = {
  kind: "spec",
  name: APP_NAME,
  description:
    "Revenue, top products and orders, read from the shop's database.",
  icon: "chart",
  accent: "blue",
  databases: {
    shop: {
      label: "Shop database",
      kind: "postgres",
      host: "127.0.0.1",
      port: pg.reader.port,
      database: pg.reader.database,
      note: "The shop app's own database on this computer.",
    },
  },
  pages: [{ id: "overview", title: "Overview", children: ["intro"] }],
  components: {
    intro: {
      type: "heading",
      text: "Shop analytics",
      subtitle: "Connect the shop's database above and I'll build the page.",
    },
  },
};

const appIdIn = (body: Record<string, unknown>): string =>
  ARTIFACT_ID.exec(JSON.stringify(body.messages))?.groups?.id ?? "";

const wait: StandinReply = {
  tools: [
    { name: "wait", input: { on: "person", reason: "their next message" } },
  ],
};

/** After the database is connected: schema, queries (one refused), the page. */
const finishing = (
  body: Record<string, unknown>,
  answered: string[]
): StandinReply => {
  if (answered.includes("post_message")) {
    return wait;
  }
  if (answered.includes("update_app")) {
    return { tools: [{ name: "post_message", input: { text: DONE_REPLY } }] };
  }
  if (answered.includes("query_database")) {
    return {
      thinking: [
        "The queries work. Building the page with the built-in charts.",
      ],
      tools: [
        {
          name: "update_app",
          input: {
            app_id: appIdIn(body),
            app: shopAnalyticsApp("postgres"),
            change: "Revenue by day, top products, KPIs and recent orders",
          },
        },
      ],
    };
  }
  if (answered.includes("read_database_schema")) {
    return {
      thinking: ["Orders, order_items, products, customers. Trying queries."],
      tools: [
        {
          name: "query_database",
          input: {
            database: "shop",
            sql: shopQueries("postgres").by_day,
            params: { days: "90" },
          },
        },
        {
          name: "query_database",
          input: { database: "shop", sql: SNEAKY_DELETE },
        },
      ],
    };
  }
  return {
    thinking: ["The shop database is connected. Reading its tables first."],
    tools: [{ name: "read_database_schema", input: { database: "shop" } }],
  };
};

const answerFor = (body: Record<string, unknown>): StandinReply => {
  if (!(Array.isArray(body.tools) && body.tools.length > 0)) {
    return { text: "Shop analytics" };
  }
  const answered = answeredTools(body);
  const text = JSON.stringify(body.messages);
  if (text.includes(CONNECTED_MARK)) {
    return finishing(body, answered);
  }
  if (answered.includes("post_message")) {
    return wait;
  }
  if (answered.includes("create_app")) {
    return {
      tools: [{ name: "post_message", input: { text: CONNECT_REPLY } }],
    };
  }
  if (answered.includes("list_databases")) {
    return {
      thinking: [
        "Nothing connected yet. An app with the shop's database in databases: they connect it there.",
      ],
      tools: [{ name: "create_app", input: { app: waitingApp } }],
    };
  }
  return {
    thinking: ["Analytics from another app's database: what's connected?"],
    tools: [{ name: "list_databases", input: {} }],
  };
};

const onboard = async (page: Page, openUrl: string) => {
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/onboarding", {
    timeout: HOST_TIMEOUT_MS,
  });
  await page
    .getByRole("heading", { name: "Welcome to Handoff" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.keyboard.press("Enter");
  const nameField = page.getByLabel("Your name");
  await nameField.waitFor();
  await nameField.fill("Owner");
  await page.getByLabel("Email").fill("owner@example.com");
  await nameField.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByRole("button", { name: "Skip" }).click();
  const claude = page.getByRole("button", { name: CLAUDE_CODE });
  await claude
    .getByText("Signed in as e2e@example.com")
    .waitFor({ timeout: 60_000 });
  await claude.click();
  await page.getByRole("button", { name: "Use Claude" }).click();
  await page.getByRole("button", { name: "Open Handoff" }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: UI_TIMEOUT_MS,
  });
};

const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const secret = () =>
  (
    JSON.parse(readFileSync(join(dataDir, "secrets.json"), "utf8")) as {
      SERVICE_SECRET: string;
    }
  ).SERVICE_SECRET;
const standin = startAnthropicStandin({
  answer: answerFor,
  dataDir: join(OUT, "gateway"),
  port: GATEWAY_PORT,
  serviceSecret: secret,
});

/** The text of every tool result the agent got for `name`. */
const toolResults = (name: string): string[] =>
  standin.requests.flatMap((body) => {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const ids = new Map<string, string>();
    const out: string[] = [];
    for (const message of messages as { content?: unknown }[]) {
      for (const block of Array.isArray(message.content)
        ? (message.content as Record<string, unknown>[])
        : []) {
        if (block.type === "tool_use") {
          ids.set(String(block.id), String(block.name));
        } else if (
          block.type === "tool_result" &&
          ids.get(String(block.tool_use_id)) === name
        ) {
          out.push(JSON.stringify(block.content));
        }
      }
    }
    return out;
  });

const before = await postgresFingerprint(pg);
step(`starting the host (data: ${dataDir})`);
const host = startHost(dataDir, hostEnvironment());
const browser = await chromium.launch(
  process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}
);
let code = 1;
try {
  const openUrl = await host.ready;
  const { origin } = new URL(openUrl);
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: standin.url });
  step("onboarding");
  const first = await browser.newPage({
    viewport: { width: 352, height: 480 },
  });
  await onboard(first, openUrl);
  await first.close();
  const page = await browser.newPage({
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  page.setDefaultNavigationTimeout(STEP_TIMEOUT_MS);
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });

  step("the ask: the agent makes the app and asks to connect the database");
  const box = page.getByLabel("Message Handoff");
  await box.waitFor({ timeout: UI_TIMEOUT_MS });
  await box.fill(ASK);
  await box.press("Enter");
  await page.getByText(CONNECT_REPLY).first().waitFor({
    timeout: STEP_TIMEOUT_MS,
  });
  expect(
    toolResults("list_databases").some((each) =>
      each.includes("No databases are connected")
    ),
    "list_databases: nothing connected yet"
  );
  const apps = await tableRows(adminKeyOf(dataDir), "artifacts");
  const app = apps.find((row) => row.title === APP_NAME);
  expect(Boolean(app), "the app was made");

  step("the person connects the shop's database from the app");
  await page.goto(`${origin}/artifacts/${String(app?._id)}`);
  const card = page.locator('[data-database-connect="shop"]');
  await card.waitFor({ timeout: UI_TIMEOUT_MS });
  await card.locator('[data-database-field="user"]').fill(pg.reader.user);
  await card
    .locator('[data-database-field="password"]')
    .fill(pg.reader.password);
  await card.locator("[data-database-advice] summary").click();
  await page.screenshot({ path: join(SHOTS, "db-connect.png") });
  await card.getByRole("button", { name: "Connect read-only" }).click();

  step("the agent reads the schema, tries queries, builds the page");
  await page.locator('[data-database-status="ok"]').waitFor({
    timeout: STEP_TIMEOUT_MS,
  });
  await page.getByText(money(truth.revenue)).first().waitFor({
    timeout: STEP_TIMEOUT_MS,
  });
  expect(true, `revenue ${money(truth.revenue)} as the database has it`);
  await page.getByText(money(truth.averageOrder)).first().waitFor();
  expect(true, `average order ${money(truth.averageOrder)}`);
  await page.getByText(truth.topProduct).first().waitFor();
  expect(true, `top product ${truth.topProduct}`);
  await page.getByText("Updated just now").waitFor({ timeout: UI_TIMEOUT_MS });
  expect(true, '"Updated just now" on the card');
  const schema = toolResults("read_database_schema").join("\n");
  expect(
    schema.includes("orders") && schema.includes("order_items"),
    "read_database_schema showed the shop's tables"
  );
  const queries = toolResults("query_database");
  expect(
    queries.some((each) => each.includes("columns: day, revenue")),
    "query_database showed revenue by day"
  );
  expect(
    queries.some((each) => each.includes("refused")),
    "query_database refused the DELETE"
  );
  const everything = JSON.stringify(standin.requests);
  expect(
    !everything.includes(pg.reader.password),
    "the password never reached the model"
  );

  step("Refresh reads again");
  await page.getByRole("button", { name: "Refresh" }).click();
  await page.getByText("Updated just now").waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByText(DONE_REPLY).count();
  await page.screenshot({
    path: join(SHOTS, "db-analytics.png"),
    fullPage: true,
  });

  step("the shop's database is unchanged");
  const after = await postgresFingerprint(pg);
  expect(after === before, "every row and the schema are as they were");

  step("the other app changes its tables: the card says so, the rest works");
  await pg.admin("alter table products rename column name to title");
  await page.getByRole("button", { name: "Refresh" }).click();
  await page.locator('[data-database-status="schema"]').waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  await page.getByText(money(truth.revenue)).first().waitFor();
  expect(true, "a schema error on the card; the KPIs still show");
  await page.screenshot({
    path: join(SHOTS, "db-analytics-schema-changed.png"),
  });
  code = 0;
  step(`PASS (screenshots in ${SHOTS})`);
} catch (error) {
  process.stdout.write(`\n✗ ${error instanceof Error ? error.stack : error}\n`);
  try {
    const pages = browser.contexts().flatMap((context) => context.pages());
    await pages
      .at(-1)
      ?.screenshot({ path: join(SHOTS, "db-analytics-failed.png") });
  } catch {
    // No page to show.
  }
} finally {
  writeFileSync(
    join(OUT, "db-analytics-requests.json"),
    JSON.stringify(standin.requests, null, 2)
  );
  await browser.close();
  standin.stop();
  host.process.kill("SIGTERM");
  await host.exited;
  await pg.stop();
}
process.exit(code);
