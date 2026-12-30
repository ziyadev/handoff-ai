/**
 * App templates in the real desktop app (packages/backend/convex/
 * appTemplates.ts, appGallery.ts; apps/web/src/components/apps/
 * app-template-gallery.tsx, app-sample-records.tsx): the built host on a
 * fake computer, driven in Chromium at 2x.
 *
 * 1. Apps › "Start from a template" lists every template, each with its
 *    icon, name and description.
 * 2. One click on Expenses copies it into the person's apps: its own app
 *    in its own chat, with the template's 5 sample records (stored and
 *    marked as samples) and the note that says so.
 * 3. Open it and add a row through its own form: stored, and shown.
 * 4. Clear sample records: the 5 samples go, the person's row stays, the
 *    note goes.
 * 5. Team tasks copies too and opens on its board with its sample tasks.
 *
 * Screenshots (E2E_OUT): templates-<name>.png.
 *
 * Run: bun apps/desktop/e2e/app-templates.ts (after `bun run build:resources`).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { APP_TEMPLATES } from "../../../packages/backend/convex/appTemplates.ts";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import type { RunningHost } from "./lib/host.ts";
import { adminKeyOf, startHost, tableRows } from "./lib/host.ts";
import { serveChatCompletions, stepResponse } from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_988;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const SETTLE_MS = 800;
const POLL_MS = 250;

const EXPENSES = "Expenses";
const TASKS = "Team tasks";
const SAMPLES = 5;
const MINE = "Coffee beans";
const APP_URL = /\/artifacts\//u;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-templates-"));
mkdirSync(OUT, { recursive: true });

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const note = (text: string) => process.stdout.write(`  ${text}\n`);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");

// Nothing here talks to a model; the host still wants one to point at.
const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) =>
  stepResponse(request, { text: "Okay." }, signal)
);

const hostLog: string[] = [];
let host: RunningHost | undefined;

const bootHost = async (): Promise<string> => {
  host = startHost(
    dataDir,
    { ...hostEnvironment(), HANDOFF_EXIT_ON_STDIN_CLOSE: "1" },
    hostLog
  );
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: llm.url });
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

const shot = async (page: Page, name: string, fullPage = false) => {
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(OUT, `templates-${name}.png`), fullPage });
  note(`screenshot ${join(OUT, `templates-${name}.png`)}`);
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

const appRow = async (title: string) =>
  (await rowsOf("artifacts")).find(
    (row) => row.title === title && row.deletingAt === undefined
  );

const recordsOf = async (artifactId: string) =>
  (await rowsOf("artifactRows")).filter((row) => row.artifactId === artifactId);

const gallery = async (page: Page) => {
  step("Apps › Start from a template lists every template");
  await page.goto(`${origin}/apps`);
  const region = page.getByRole("region", { name: "Start from a template" });
  await region.waitFor({ timeout: UI_TIMEOUT_MS });
  for (const { id, app } of APP_TEMPLATES) {
    const tile = region.locator(`[data-app-template="${id}"]`);
    // biome-ignore lint/performance/noAwaitInLoops: one tile at a time.
    await tile.getByText(app.name, { exact: true }).waitFor();
    await tile.getByText(app.description).waitFor();
  }
  note(`${APP_TEMPLATES.length} templates, each with its name and description`);
  // A new workspace: the gallery sits under "No apps yet", loaded.
  await page.getByText("No apps yet").waitFor({ timeout: UI_TIMEOUT_MS });
  await region.scrollIntoViewIfNeeded();
  await shot(page, "gallery");
};

/** Clicks a template's tile, waits for its app, says "Not now" to adapting. */
const copy = async (page: Page, name: string) => {
  await page.goto(`${origin}/apps`);
  await page
    .getByRole("button", { name: `Use the ${name} template` })
    .click({ timeout: UI_TIMEOUT_MS });
  await page.waitForURL(APP_URL, { timeout: UI_TIMEOUT_MS });
  const dialog = page.getByRole("dialog", { name: "Ask an agent to adapt it" });
  await dialog.waitFor({ timeout: UI_TIMEOUT_MS });
  await dialog.getByRole("button", { name: "Not now" }).click();
  await dialog.waitFor({ state: "hidden" });
};

const copyExpenses = async (page: Page) => {
  step("One click copies Expenses, with its sample records");
  await copy(page, EXPENSES);
  const app = await appRow(EXPENSES);
  if (!app) {
    throw new Error("the copied app isn't stored");
  }
  const thread = (await rowsOf("threads")).find(
    (row) => row._id === app.threadId
  );
  const samples = (app.sampleRows ?? []) as string[];
  if (
    thread?.kind !== "chat" ||
    app.rowCount !== SAMPLES ||
    samples.length !== SAMPLES
  ) {
    throw new Error(
      `not a copy with ${SAMPLES} samples: ${String(app.rowCount)} rows, ${samples.length} samples, ${String(thread?.kind)}`
    );
  }
  await page
    .locator(`[data-app-samples="${SAMPLES}"]`)
    .getByText(`This app has ${SAMPLES} sample records`)
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page
    .locator("[data-app]")
    .getByText("Shop rent")
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  if ((await page.locator("[data-app-empty]").count()) !== 0) {
    throw new Error("a copied template shows an empty state");
  }
  note(`its own app in its own chat, ${SAMPLES} sample records, the note`);
  await shot(page, "copied-app", true);
  return String(app._id);
};

const addRow = async (page: Page, appId: string) => {
  step("Open it and add a row through its own form");
  await page.goto(`${origin}/artifacts/${appId}`);
  const scope = page.locator("[data-app]");
  await scope
    .getByRole("navigation")
    .first()
    .getByText("Add an expense", { exact: true })
    .click({ timeout: UI_TIMEOUT_MS });
  const form = page.getByRole("form", { name: "New expense" });
  await form.waitFor({ timeout: UI_TIMEOUT_MS });
  await form.getByLabel("What for").fill(MINE);
  await form.getByLabel("Category").click();
  await page.getByRole("option", { name: "Supplies" }).click();
  await form.getByLabel("Amount").fill("24");
  await shot(page, "add-row");
  await form.getByRole("button", { name: "Add expense" }).click();
  await until("the new row stored", async () =>
    (await recordsOf(appId)).some(
      (row) => (row.values as { item?: string }).item === MINE
    )
  );
  await scope.getByText(MINE).first().waitFor({ timeout: UI_TIMEOUT_MS });
  const count = (await recordsOf(appId)).length;
  if (count !== SAMPLES + 1) {
    throw new Error(`expected ${SAMPLES + 1} rows, found ${count}`);
  }
  note(`"${MINE}" stored and shown beside the samples`);
  await shot(page, "row-added", true);
};

const clearSamples = async (page: Page, appId: string) => {
  step("Clear sample records: the samples go, the person's row stays");
  const banner = page.locator("[data-app-samples]");
  await banner.getByRole("button", { name: "Clear sample records" }).click();
  await banner.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  await until("only the person's row left", async () => {
    const rows = await recordsOf(appId);
    return (
      rows.length === 1 &&
      ((rows[0]?.values ?? {}) as { item?: string }).item === MINE
    );
  });
  const app = await appRow(EXPENSES);
  if (app?.sampleRows !== undefined || app?.rowCount !== 1) {
    throw new Error(
      `samples still marked: ${JSON.stringify(app?.sampleRows)}, ${String(app?.rowCount)} rows`
    );
  }
  await page
    .locator("[data-app]")
    .getByText(MINE)
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  note("5 removed, 1 kept, the note is gone");
  await shot(page, "cleared", true);
};

const copyTasks = async (page: Page) => {
  step("Team tasks copies too and opens on its board");
  await copy(page, TASKS);
  await page
    .locator("[data-app]")
    .getByText("Order new stock")
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const app = await appRow(TASKS);
  if (app?.rowCount !== 5) {
    throw new Error(`Team tasks has ${String(app?.rowCount)} rows`);
  }
  note("a board with 5 sample tasks");
  await shot(page, "copied-board", true);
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
    colorScheme: "light" as const,
  };
  const first = await (await chrome.newContext(windowOptions)).newPage();
  await first.goto(openUrl);
  await finishOnboarding(first);
  await first.context().close();
  const context = await chrome.newContext(windowOptions);
  await context.addInitScript(() => {
    Object.assign(window, {
      __TAURI_INTERNALS__: { invoke: () => Promise.resolve(null) },
    });
  });
  const page = await context.newPage();
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });

  await gallery(page);
  const appId = await copyExpenses(page);
  await addRow(page, appId);
  await clearSamples(page, appId);
  await copyTasks(page);
  exitCode = 0;
  step(`PASS (screenshots in ${OUT})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open
    ?.screenshot({ path: join(OUT, "templates-failure.png") })
    .catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  await chrome.close();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
}
process.exit(exitCode);
