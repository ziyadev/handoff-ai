/**
 * Multi-page apps on the kit, end to end through the real host (the
 * runtime's LLM gateway against the stand-in Anthropic API): Claude builds
 * three business apps with create_app and fills them with
 * write_app_records, then a person uses them.
 *
 * 1. A shop ERP: a sidebar with sections and sub-pages (Sales › To fulfil,
 *    Catalog › Categories, Suppliers), a click on an order opens its page
 *    (line items with product names looked up, its customer), the link
 *    keeps the order (a reload opens it again), breadcrumbs and back; a
 *    customer's page with lifetime value and order history; a supplier's
 *    page with their products.
 * 2. A gym, in Arabic too (right to left): the week's timetable, a class's
 *    roster, a member's page with tabs and a side sheet to record a
 *    payment.
 * 3. An agency CRM: the pipeline as a board (a card moved from its menu
 *    changes the deal), a deal's page (activity, contacts, files), a
 *    contacts split view.
 *
 * Run: `bun apps/desktop/e2e/app-pages.ts` (after build:resources), with
 * E2E_OUT for the data and E2E_SHOTS for the screenshots (2x).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Locator, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import {
  agencyCrmApp,
  agencyRecords,
  gymClubApp,
  gymRecords,
  shopErpApp,
  shopRecords,
} from "../../../packages/backend/tests/fixtures/complex-apps.ts";
import type { StandinReply } from "../../../packages/runtime/test/support/anthropic-standin.ts";
import { startAnthropicStandin } from "../../../packages/runtime/test/support/anthropic-standin.ts";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, tableRows } from "./lib/host.ts";

const OUT = process.env.E2E_OUT ?? join(process.cwd(), "e2e-out-app-pages");
const SHOTS = process.env.E2E_SHOTS ?? OUT;
mkdirSync(SHOTS, { recursive: true });
const GATEWAY_PORT = Number(process.env.E2E_GATEWAY_PORT ?? 15_039);
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 30_000;
const HOST_TIMEOUT_MS = 240_000;
const POLL_MS = 250;
const SETTLE_MS = 800;
const WINDOW = { width: 1440, height: 960 };
const CHUNK = 40;
const CLAUDE_CODE = /^Your Claude account/u;
const TODAY = new Date().toISOString().slice(0, 10);
const ARTIFACT_ID = /artifactId\\?":\\?"(?<id>[^"\\]+)/gu;
const ORDER_LINK = /#p=order&order_id=/u;

interface Build {
  app: { name: string };
  ask: string;
  records: Record<string, Record<string, unknown>[]>;
  reply: string;
}

const BUILDS: Build[] = [
  {
    ask: "Build Atlas Home an ERP: a dashboard, sales (orders with each order's line items), a catalog (products, categories, suppliers with their products), customers with their order history and lifetime value, and settings.",
    app: shopErpApp,
    records: shopRecords(TODAY),
    reply: "Atlas Home ERP is ready: orders, catalog, suppliers and customers.",
  },
  {
    ask: "Now Pulse Gym, in English and Arabic: members with their plan, check-ins and payments, the weekly class timetable with each class's roster, coaches and billing.",
    app: gymClubApp,
    records: gymRecords(TODAY),
    reply: "Pulse Gym is ready, in English and Arabic.",
  },
  {
    ask: "And a CRM for our agency: the pipeline as a kanban, each deal with its activity timeline, contacts and files, companies with their deals, contacts, and reports.",
    app: agencyCrmApp,
    records: agencyRecords(TODAY),
    reply: "Northwind Agency CRM is ready with the pipeline board.",
  },
];

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const expect = (ok: boolean, what: string) => {
  if (!ok) {
    throw new Error(what);
  }
  process.stdout.write(`  ✓ ${what}\n`);
};
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const newestBuild = (text: string): Build | undefined => {
  let best: Build | undefined;
  let at = -1;
  for (const build of BUILDS) {
    const index = text.lastIndexOf(build.ask);
    if (index > at) {
      at = index;
      best = build;
    }
  }
  return best;
};

const newestAppId = (body: Record<string, unknown>): string => {
  const text = JSON.stringify(body.messages);
  const ids = [...text.matchAll(ARTIFACT_ID)].map((each) => each.groups?.id);
  return ids.at(-1) ?? "";
};

const writesOf = (item: Build) =>
  Object.entries(item.records).flatMap(([collection, rows]) => {
    const out: { add: Record<string, unknown>[]; collection: string }[] = [];
    for (let at = 0; at < rows.length; at += CHUNK) {
      out.push({ collection, add: rows.slice(at, at + CHUNK) });
    }
    return out;
  });

/** How often a tool was called since the person's ask (this build's turn). */
const callsSince = (
  body: Record<string, unknown>,
  ask: string,
  tool: string
): number => {
  const text = JSON.stringify(body.messages);
  const since = text.slice(text.lastIndexOf(ask));
  return since.split(`"name":"${tool}"`).length - 1;
};

const answerFor = (body: Record<string, unknown>): StandinReply => {
  if (!(Array.isArray(body.tools) && body.tools.length > 0)) {
    return { text: "Business apps" };
  }
  const build = newestBuild(JSON.stringify(body.messages));
  if (!build) {
    return { text: "Okay." };
  }
  if (callsSince(body, build.ask, "post_message") > 0) {
    return {
      thinking: ["Told them; now I wait for their next message. "],
      tools: [
        { name: "wait", input: { on: "person", reason: "their next message" } },
      ],
    };
  }
  if (callsSince(body, build.ask, "create_app") === 0) {
    return {
      thinking: ["Pages nest under their lists; details open from a row. "],
      tools: [{ name: "create_app", input: { app: build.app } }],
    };
  }
  const writes = writesOf(build);
  const done = callsSince(body, build.ask, "write_app_records");
  const next = writes[done];
  if (next) {
    return {
      thinking: [
        `Filling ${next.collection} (${done + 1} of ${writes.length}). `,
      ],
      tools: [
        {
          name: "write_app_records",
          input: { app_id: newestAppId(body), ...next },
        },
      ],
    };
  }
  return {
    thinking: ["Everything is in; I'll tell them. "],
    tools: [{ name: "post_message", input: { text: build.reply } }],
  };
};

// ---- the app ----------------------------------------------------------------------------------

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
  await nameField.fill("Ziyad");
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

const rowsOf = async (table: string) =>
  await tableRows(adminKeyOf(dataDir), table, 2000);

const until = async (what: string, check: () => Promise<boolean>) => {
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  // biome-ignore lint/performance/noAwaitInLoops: polling.
  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(POLL_MS);
  }
};

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  process.stdout.write(`  screenshot ${name}.png\n`);
};

let chatUrl = "";
let origin = "";

const sendAsk = async (page: Page, item: Build) => {
  await page.goto(chatUrl || `${origin}/dashboard`);
  const box = page.getByLabel("Message Handoff");
  await box.waitFor({ timeout: UI_TIMEOUT_MS });
  await box.fill(item.ask);
  await box.press("Enter");
  if (!chatUrl) {
    await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
      timeout: STEP_TIMEOUT_MS,
    });
    chatUrl = page.url();
  }
  await page.getByText(item.reply).last().waitFor({ timeout: STEP_TIMEOUT_MS });
};

const appRow = async (title: string) => {
  const found = (await rowsOf("artifacts")).find((row) => row.title === title);
  if (!found) {
    throw new Error(`no app "${title}"`);
  }
  return found;
};

const recordsOf = async (appId: string) =>
  (await rowsOf("artifactRows")).filter((row) => row.artifactId === appId);

const openApp = async (page: Page, title: string): Promise<Locator> => {
  const app = await appRow(title);
  await page.goto(`${origin}/artifacts/${String(app._id)}`);
  const scope = page.locator(`[data-app="${title}"]`).first();
  await scope.waitFor({ timeout: UI_TIMEOUT_MS });
  return scope;
};

const nav = (scope: Locator) => scope.getByRole("navigation").first();
const trail = (scope: Locator, label = "Where you are") =>
  scope.getByRole("navigation", { name: label });

const shopErp = async (page: Page) => {
  step("a shop ERP: sections, sub-pages, order → lines, customer, supplier");
  const item = BUILDS[0] as Build;
  await sendAsk(page, item);
  const app = await appRow(shopErpApp.name);
  const stored = await recordsOf(String(app._id));
  const expected = Object.values(item.records).reduce(
    (sum, rows) => sum + rows.length,
    0
  );
  expect(
    stored.length === expected,
    `every record was written (${stored.length}/${expected})`
  );
  const scope = await openApp(page, shopErpApp.name);
  await scope
    .getByRole("figure", { name: "Revenue by month" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const sections = await Promise.all(
    ["Sales", "Catalog", "CRM"].map((section) =>
      nav(scope).getByText(section, { exact: true }).isVisible()
    )
  );
  expect(
    sections.every(Boolean),
    "the sidebar has Sales, Catalog and CRM sections"
  );
  await shot(page, "shop-dashboard");

  await nav(scope)
    .getByRole("button", { name: "Categories", exact: true })
    .click();
  await trail(scope)
    .getByText("Categories")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(
    await trail(scope).getByRole("button", { name: "Products" }).isVisible(),
    "a sub-page shows where it sits: Products › Categories"
  );
  await shot(page, "shop-catalog-nested");

  await nav(scope).getByRole("button", { name: "Orders", exact: true }).click();
  const orders = item.records.orders as { number: string; customer: string }[];
  const target = orders[3] as { number: string; customer: string };
  await scope.getByRole("button", { name: target.number }).first().click();
  await trail(scope)
    .getByText(target.number)
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(
    ORDER_LINK.test(new URL(page.url()).hash),
    `the link keeps the order (${new URL(page.url()).hash})`
  );
  const lines = (item.records.lines as { order: string }[]).filter(
    (each) => each.order === target.number
  );
  const lineRows = scope
    .getByRole("tabpanel")
    .getByRole("row")
    .filter({ hasNot: page.getByRole("columnheader") });
  // Its lines, plus the totals row.
  await until(
    "the order's lines",
    async () => (await lineRows.count()) === lines.length + 1
  );
  expect(true, `its page lists its ${lines.length} line items`);
  const customer =
    (item.records.customers as { code: string; name: string }[]).find(
      (each) => each.code === target.customer
    )?.name ?? "";
  expect(
    await scope.getByText(customer).first().isVisible(),
    `with its customer looked up (${customer})`
  );
  await shot(page, "shop-order-detail");

  await page.reload();
  await scope.waitFor({ timeout: UI_TIMEOUT_MS });
  await trail(scope)
    .getByText(target.number)
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(true, "a reload opens the same order");

  await scope.getByRole("tab", { name: "Fulfilment" }).click();
  await scope.getByRole("radio", { name: "Delivered" }).click();
  await scope.getByRole("button", { name: "Save status" }).click();
  await until("the status to change", async () =>
    (await recordsOf(String(app._id))).some((row) => {
      const values = row.values as { number?: string; status?: string };
      return values.number === target.number && values.status === "Delivered";
    })
  );
  expect(true, "a tab inside the page changes the order's status");

  await trail(scope).getByRole("button", { name: "Back" }).click();
  await scope
    .getByPlaceholder("Search orders or customers…")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(true, "back returns to the orders list");

  await nav(scope)
    .getByRole("button", { name: "Customers", exact: true })
    .click();
  const first = (item.records.customers as { name: string }[])[0]?.name ?? "";
  await scope.getByRole("button", { name: first }).first().click();
  await scope
    .getByText("Order history")
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(
    await scope.getByText("Lifetime value").first().isVisible(),
    `${first}'s page: lifetime value and order history`
  );
  await shot(page, "shop-customer-detail");

  await nav(scope)
    .getByRole("button", { name: "Suppliers", exact: true })
    .click();
  await scope.getByRole("button", { name: "Lumen Works" }).first().click();
  await scope
    .getByText("Their products")
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(
    await scope.getByText("Brass pendant lamp").first().isVisible(),
    "a supplier's page lists their products"
  );
  expect(
    (await trail(scope).getByRole("button").allTextContents())
      .filter(Boolean)
      .join(" › ") === "Products › Suppliers",
    "two levels of breadcrumbs: Products › Suppliers › Lumen Works"
  );
  await shot(page, "shop-supplier-detail");
};

const gymClub = async (page: Page) => {
  step("a gym in English and Arabic: timetable, roster, member, payment sheet");
  const item = BUILDS[1] as Build;
  await sendAsk(page, item);
  const scope = await openApp(page, gymClubApp.name);
  const app = await appRow(gymClubApp.name);
  await nav(scope)
    .getByRole("button", { name: "Members", exact: true })
    .click();
  const member = (item.records.members as { name: string }[])[0]?.name ?? "";
  await scope.getByRole("button", { name: member }).first().click();
  await scope.getByRole("tab", { name: "Payments" }).click();
  await scope.getByRole("button", { name: "Record a payment" }).click();
  const sheet = page.getByRole("dialog", { name: "Record a payment" });
  await sheet.waitFor({ timeout: UI_TIMEOUT_MS });
  await sheet.getByLabel("Amount").fill("350");
  await shot(page, "gym-member-sheet");
  const before = (await recordsOf(String(app._id))).length;
  await sheet.getByRole("button", { name: "Save payment" }).click();
  await until(
    "the payment",
    async () => (await recordsOf(String(app._id))).length === before + 1
  );
  await sheet.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  expect(true, "the side sheet recorded a payment for this member and closed");
  await shot(page, "gym-member-detail");

  await nav(scope)
    .getByRole("button", { name: "Classes", exact: true })
    .click();
  await scope
    .getByText("Morning HIIT")
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page
    .locator('[data-slot="app-languages"]')
    .getByRole("radio", { name: "العربية" })
    .click();
  await scope.getByText("الاثنين").first().waitFor({ timeout: UI_TIMEOUT_MS });
  expect(
    (await scope.locator("[dir]").first().getAttribute("dir")) === "rtl",
    "Arabic: right to left"
  );
  await shot(page, "gym-timetable-ar");
  await scope.getByRole("button", { name: "Morning HIIT" }).click();
  await scope
    .getByText("قائمة الحضور")
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(true, "a class's page with its roster, in Arabic");
  await shot(page, "gym-class-roster-ar");
  await page
    .locator('[data-slot="app-languages"]')
    .getByRole("radio", { name: "English" })
    .click();
};

const agencyCrm = async (page: Page) => {
  step("an agency CRM: a board, a deal's page, a split view");
  const item = BUILDS[2] as Build;
  await sendAsk(page, item);
  const scope = await openApp(page, agencyCrmApp.name);
  const app = await appRow(agencyCrmApp.name);
  const columns = scope.locator('[data-slot="board-column"]');
  await until("the board", async () => (await columns.count()) === 6);
  expect(true, "the pipeline is a board with a column per stage");
  await shot(page, "agency-pipeline");

  const deals = item.records.deals as { stage: string; title: string }[];
  const lead = deals.find((each) => each.stage === "Lead") as {
    title: string;
  };
  const card = scope.getByRole("article", { name: lead.title });
  await card.getByRole("button", { name: "Move to" }).click();
  await page.getByRole("menuitem", { name: "Qualified" }).click();
  await until("the deal to move", async () =>
    (await recordsOf(String(app._id))).some((row) => {
      const values = row.values as { stage?: string; title?: string };
      return values.title === lead.title && values.stage === "Qualified";
    })
  );
  expect(true, "a card moved from its menu changed the deal's stage");

  await scope
    .getByRole("article", { name: lead.title })
    .getByRole("button", { name: lead.title, exact: true })
    .click();
  await trail(scope).getByText(lead.title).waitFor({ timeout: UI_TIMEOUT_MS });
  await scope
    .getByText("Kick-off call: goals and timeline agreed")
    .first()
    .waitFor({
      timeout: UI_TIMEOUT_MS,
    });
  expect(true, "the deal's page shows its activity timeline");
  await shot(page, "agency-deal-detail");
  await scope.getByRole("tab", { name: "Files" }).click();
  await scope
    .getByText("Proposal.pdf")
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(true, "and its files");

  await nav(scope)
    .getByRole("button", { name: "Contacts", exact: true })
    .click();
  await scope.getByRole("button", { name: "Camille Leroy" }).click();
  await scope
    .getByRole("heading", { name: "Camille Leroy" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(true, "the contacts split view shows the picked contact beside");
  await shot(page, "agency-contacts-split");

  await nav(scope)
    .getByRole("button", { name: "Companies", exact: true })
    .click();
  await scope.getByRole("button", { name: "Helios Energy" }).first().click();
  await scope.getByRole("tab", { name: "People" }).waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  expect(true, "a company's page with its deals and people");
  await shot(page, "agency-company-detail");
};

step(`starting the host (data: ${dataDir})`);
const hostRun = startHost(dataDir, hostEnvironment());
const browser = await chromium.launch();
let code = 1;
try {
  const openUrl = await hostRun.ready;
  ({ origin } = new URL(openUrl));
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
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  await shopErp(page);
  await gymClub(page);
  await agencyCrm(page);
  expect(
    standin.rejected.length === 0,
    `no request was refused by the API (${standin.rejected.join(" | ")})`
  );
  code = 0;
} catch (error) {
  process.stdout.write(`\n✗ ${error instanceof Error ? error.stack : error}\n`);
  try {
    const pages = browser.contexts().flatMap((context) => context.pages());
    await pages
      .at(-1)
      ?.screenshot({ path: join(SHOTS, "app-pages-failed.png") });
  } catch {
    // No page to show.
  }
} finally {
  writeFileSync(
    join(OUT, "app-pages-requests.json"),
    JSON.stringify(standin.requests.slice(-12), null, 2)
  );
  await browser.close();
  standin.stop();
  hostRun.process.kill("SIGTERM");
  await hostRun.exited;
}
process.exit(code);
