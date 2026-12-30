/**
 * Live integration data in an app, in the real desktop app: the built host
 * on a fake computer with a scripted orchestrator model, and a fake Stripe
 * (OAuth 2.1 + a Streamable HTTP MCP server, lib/fake-integration.ts) that
 * Handoff reaches through HANDOFF_INTEGRATION_URLS. Chromium at 2x.
 *
 * 1. "Build a Stripe revenue dashboard": Handoff calls create_app with an
 *    app whose sources read Stripe's list_customers and
 *    list_payment_intents tools live. Stripe isn't connected, so the app
 *    shows "Connect Stripe" (a banner, and each stat, table and chart says so)
 *    and nothing calls Stripe.
 * 2. Connect Stripe from the app: the button opens the usual connect steps,
 *    the sign-in window approves, Handoff lists Stripe's tools.
 * 3. Back in the app: customers, revenue and payments come from Stripe
 *    (succeeded payments only, a where filter).
 * 4. A new customer appears in Stripe; Refresh reads it again and the new
 *    row shows.
 *
 * Screenshots (E2E_SHOTS, else E2E_OUT): apps-int-not-connected.png and
 * apps-int-data.png (dark), apps-int-data-light.png.
 *
 * Run: bun apps/desktop/e2e/apps-integrations.ts (after `bun run build:resources`).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import {
  customersAnswer,
  paymentsAnswer,
  stripeApp,
  stripeCustomers,
  stripeTools,
} from "../../../packages/backend/tests/fixtures/integration-apps.ts";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { serveFakeIntegration } from "./lib/fake-integration.ts";
import type { RunningHost } from "./lib/host.ts";
import { adminKeyOf, startHost, tableRows } from "./lib/host.ts";
import type { ChatMessage, ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  messageText,
  serveChatCompletions,
  stepResponse,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_989;
const FAKE_STRIPE_PORT = 14_990;
/** Views that show "Connect Stripe" when it isn't connected. */
const GATED_VIEWS = 5;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const SETTLE_MS = 800;
const POLL_MS = 250;

const STRIPE_ASK = "build a stripe revenue dashboard";
const STRIPE_REPLY = "Your Stripe dashboard is ready in Apps.";
const CHAT_URL = /\/chat\//u;
const NEW_CUSTOMER = {
  name: "Sara Nasser",
  email: "sara@florist.example",
};

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-apps-int-"));
const SHOTS = process.env.E2E_SHOTS ?? OUT;
mkdirSync(SHOTS, { recursive: true });

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const note = (text: string) => process.stdout.write(`  ${text}\n`);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

// ---- fake Stripe, computer and model --------------------------------------------------
const customers = [...stripeCustomers];
const stripe = serveFakeIntegration(FAKE_STRIPE_PORT, {
  name: "Stripe (fake)",
  tools: stripeTools,
  answer: (tool) => {
    if (tool === "list_customers") {
      return customersAnswer(customers);
    }
    if (tool === "list_payment_intents") {
      return paymentsAnswer(customers);
    }
    return { error: `no tool ${tool}` };
  },
});

const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const modelCalls: string[] = [];

const lastUser = (messages: ChatMessage[]): string => {
  const user = messages.findLast((message) => message.role === "user");
  return user ? messageText(user) : "";
};

const chatScript = (request: ChatRequest): Step => {
  const ask = lastUser(request.messages).toLowerCase();
  const turn = turnTools(request.messages);
  if (ask.includes(STRIPE_ASK)) {
    return turn.includes("create_app")
      ? { text: STRIPE_REPLY }
      : toolCall("create_app", { app: stripeApp });
  }
  return { text: "Okay." };
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  const tools = new Set(request.tools?.map((tool) => tool.function.name));
  const next: Step = tools.has("create_app")
    ? chatScript(request)
    : { text: "Stripe revenue" };
  modelCalls.push("text" in next ? `text: ${next.text}` : next.function.name);
  return stepResponse(request, next, signal);
});

// ---- host ----------------------------------------------------------------------------
const hostLog: string[] = [];
let host: RunningHost | undefined;

const bootHost = async (): Promise<string> => {
  host = startHost(
    dataDir,
    { ...hostEnvironment(), HANDOFF_EXIT_ON_STDIN_CLOSE: "1" },
    hostLog
  );
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), {
    LLM_GATEWAY_URL: llm.url,
    HANDOFF_INTEGRATION_URLS: JSON.stringify({ stripe: `${stripe.url}/mcp` }),
  });
  return openUrl;
};

const rowsOf = async (table: string) =>
  await tableRows(adminKeyOf(dataDir), table, 200);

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

// ---- UI --------------------------------------------------------------------------------
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(SHOTS, `apps-int-${name}.png`) });
  note(`screenshot apps-int-${name}.png`);
};

const finishOnboarding = async (page: Page) => {
  await page.waitForURL(
    (url) => url.pathname === "/onboarding" || url.pathname === "/dashboard",
    { timeout: STEP_TIMEOUT_MS }
  );
  if (new URL(page.url()).pathname !== "/onboarding") {
    return;
  }
  await page
    .getByRole("heading", { name: "Welcome to Handoff" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.keyboard.press("Enter");
  const name = page.getByLabel("Your name");
  await name.fill("Dana");
  await page.getByLabel("Email").fill("dana@example.com");
  await name.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByRole("button", { name: "Skip" }).click();
  await page
    .getByRole("button", { name: "Use Claude" })
    .click({ timeout: UI_TIMEOUT_MS });
  await page
    .getByRole("button", { name: "Open Handoff" })
    .click({ timeout: UI_TIMEOUT_MS });
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: UI_TIMEOUT_MS,
  });
};

let origin = "";

const openApp = async (page: Page) => {
  const rows = await rowsOf("artifacts");
  const app = rows.find((row) => row.title === stripeApp.name);
  if (!app) {
    throw new Error(`no app "${stripeApp.name}"`);
  }
  await page.goto(`${origin}/artifacts/${String(app._id)}`);
  await page
    .locator(`[data-app="${stripeApp.name}"]`)
    .waitFor({ timeout: UI_TIMEOUT_MS });
};

const built = async (page: Page) => {
  step("create_app: a Stripe dashboard with live sources");
  await page.goto(`${origin}/dashboard`);
  const box = page.getByLabel("Message Handoff");
  await box.fill(`Please ${STRIPE_ASK}.`);
  await box.press("Enter");
  await page.waitForURL(CHAT_URL, { timeout: STEP_TIMEOUT_MS });
  await page.getByText(STRIPE_REPLY).last().waitFor({
    timeout: STEP_TIMEOUT_MS,
  });
  note("stored (Stripe isn't connected, so its tools weren't checked)");
};

const notConnected = async (page: Page) => {
  step("not connected: Connect Stripe, and nothing calls Stripe");
  await openApp(page);
  const banner = page.locator('[data-integration-banner="stripe"]');
  await banner.waitFor({ timeout: UI_TIMEOUT_MS });
  await banner.getByText("Connect Stripe to see this").waitFor();
  const gates = page.locator('[data-integration-gate="not_connected"]');
  await gates.first().waitFor();
  // The three stats, the payments chart and the customers table: no zeros.
  // The stats mount first; the chart and table can follow a moment later.
  await gates
    .nth(GATED_VIEWS - 1)
    .waitFor({ timeout: UI_TIMEOUT_MS })
    .catch(() => undefined);
  if ((await gates.count()) !== GATED_VIEWS) {
    throw new Error(
      `expected ${GATED_VIEWS} gated views, saw ${await gates.count()}`
    );
  }
  if (await page.getByText("Maya Haddad").count()) {
    throw new Error("Stripe data showed without a connection");
  }
  if (stripe.calls.length > 0) {
    throw new Error(`Stripe was called: ${stripe.calls.join(", ")}`);
  }
  await shot(page, "not-connected");
};

const connect = async (page: Page) => {
  step("Connect Stripe from the app: the usual connect steps and sign-in");
  await page
    .locator('[data-integration-banner="stripe"]')
    .getByRole("link", { name: "Connect Stripe" })
    .click();
  await page.waitForURL((url) => url.pathname === "/settings/connections", {
    timeout: UI_TIMEOUT_MS,
  });
  const dialog = page.getByRole("dialog");
  const go = dialog.getByRole("button", { name: "Continue to Stripe" });
  await go.waitFor({ timeout: UI_TIMEOUT_MS });
  const popup = page.context().waitForEvent("page");
  await go.click();
  const signIn = await popup;
  note(`sign-in window opened at ${new URL(signIn.url()).host}`);
  await dialog
    .getByText("Stripe is connected")
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await signIn.close().catch(() => 0);
  await until("Stripe's tools listed", async () => {
    const cached = await rowsOf("integrationToolCache");
    return cached.some(
      (row) =>
        Array.isArray(row.tools) && row.tools.length === stripeTools.length
    );
  });
  note("connected; Handoff listed Stripe's 5 tools (3 read-only)");
};

const connected = async (page: Page) => {
  step("connected: customers, revenue and payments from Stripe");
  await openApp(page);
  const table = page.getByRole("region", { name: "Customers", exact: true });
  await table
    .getByRole("cell", { name: "Maya Haddad" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await table.getByRole("cell", { name: "lina@clinic.example" }).waitFor();
  if (await page.locator("[data-integration-banner]").count()) {
    throw new Error("the Connect banner stayed after connecting");
  }
  // 120 + 30 + 165 + 210 + 30: the failed payment is filtered out.
  await page
    .locator('[data-stat="Revenue"]')
    .getByText("$555.00")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const read = stripe.calls.filter((name) => name.startsWith("list_"));
  if (
    !(read.includes("list_customers") && read.includes("list_payment_intents"))
  ) {
    throw new Error(`Stripe wasn't read: ${stripe.calls.join(", ")}`);
  }
  note(`Stripe read with the connection: ${[...new Set(read)].join(", ")}`);
  await shot(page, "data");
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForTimeout(SETTLE_MS);
  await shot(page, "data-light");
  await page.emulateMedia({ colorScheme: "dark" });
};

const refreshed = async (page: Page) => {
  step("a new customer in Stripe; Refresh reads it");
  customers.push(NEW_CUSTOMER);
  const before = stripe.calls.length;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  const table = page.getByRole("region", { name: "Customers", exact: true });
  await table
    .getByRole("cell", { name: NEW_CUSTOMER.name })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page
    .locator('[data-stat="Customers"]')
    .getByText("4", { exact: true })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  note(
    `Refresh called ${stripe.calls.slice(before).join(", ")}; ${NEW_CUSTOMER.name} shows`
  );
  if (stripe.calls.some((name) => !name.startsWith("list_"))) {
    throw new Error(`an app called a write tool: ${stripe.calls.join(", ")}`);
  }
};

// ---- run --------------------------------------------------------------------------------
let exitCode = 1;
const chrome = await chromium.launch();
try {
  step("boot the host");
  const openUrl = await bootHost();
  ({ origin } = new URL(openUrl));
  const windowOptions = {
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "dark" as const,
  };
  const first = await (await chrome.newContext(windowOptions)).newPage();
  // A busy machine can take a while for the first page.
  first.setDefaultNavigationTimeout(STEP_TIMEOUT_MS);
  await first.goto(openUrl);
  await finishOnboarding(first);
  await first.context().close();
  const context = await chrome.newContext(windowOptions);
  await context.addInitScript(() => {
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: () => Promise.resolve(null),
      },
    });
  });
  context.setDefaultNavigationTimeout(STEP_TIMEOUT_MS);
  const page = await context.newPage();
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });

  await built(page);
  await notConnected(page);
  await connect(page);
  await connected(page);
  await refreshed(page);
  exitCode = 0;
  step(`PASS (screenshots in ${SHOTS})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open
    ?.screenshot({ path: join(OUT, "apps-int-failure.png") })
    .catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "model-calls.log"), modelCalls.join("\n"));
  writeFileSync(join(OUT, "stripe-calls.log"), stripe.calls.join("\n"));
  await chrome.close();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
  stripe.stop();
}
process.exit(exitCode);
