/**
 * Managing apps in the real desktop app (packages/backend/convex/
 * appLifecycle.ts, apps/web/src/components/apps/app-lifecycle-menu.tsx):
 * the built host on a fake computer, driven in Chromium at 2x.
 *
 * 1. Two apps from templates (Gym members, Shop orders); a member signed up.
 * 2. Duplicate the gym from its card's ⋯ menu: "Gym members (copy)" with
 *    the same records, copied in the backend.
 * 3. Archive the copy: it leaves Apps; Undo in the toast brings it back.
 *    Archive it again: Apps › Archived lists it; Restore puts it back.
 * 4. Delete the gym: the confirmation names it and how many records it
 *    holds; afterwards its records, versions and the app itself are gone
 *    from the database, a tombstone remains, the copy keeps its own
 *    records, and the gym's old link says "Gym members was deleted".
 * 5. Archive Shop orders and "Delete forever" from Apps › Archived.
 *
 * Screenshots (E2E_OUT): lifecycle-<name>.png.
 *
 * Run: bun apps/desktop/e2e/app-lifecycle.ts (after `bun run build:resources`).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Locator, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import type { RunningHost } from "./lib/host.ts";
import { adminKeyOf, startHost, tableRows } from "./lib/host.ts";
import { serveChatCompletions, stepResponse } from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_987;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const SETTLE_MS = 800;
const POLL_MS = 250;

const GYM = "Gym members";
const SHOP = "Shop orders";
const COPY = `${GYM} (copy)`;
const MEMBER = "Rana Aziz";
const APP_URL = /\/artifacts\//u;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-lifecycle-"));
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

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(OUT, `lifecycle-${name}.png`) });
  note(`screenshot lifecycle-${name}.png`);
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

const rowsFor = async (table: string, artifactId: string) =>
  (await rowsOf(table)).filter((row) => row.artifactId === artifactId);

/** An Apps card by its app's name. */
const cardOf = (page: Page, title: string): Locator =>
  page.locator("li").filter({
    has: page.locator("[data-app-card] h2", {
      hasText: new RegExp(`^${title.replace(/[()]/gu, "\\$&")}$`, "u"),
    }),
  });

const openMenu = async (page: Page, scope: Locator) => {
  await scope.locator("[data-app-menu]").click();
  await page.getByRole("menu").waitFor({ timeout: UI_TIMEOUT_MS });
};

const pick = async (page: Page, action: string) => {
  await page.getByRole("menu").locator(`[data-app-action="${action}"]`).click();
};

const fromTemplate = async (page: Page, name: string) => {
  await page.goto(`${origin}/apps`);
  await page
    .getByRole("button", { name: `Use the ${name} template` })
    .click({ timeout: UI_TIMEOUT_MS });
  await page.waitForURL(APP_URL, { timeout: UI_TIMEOUT_MS });
  const dialog = page.getByRole("dialog", { name: "Ask an agent to adapt it" });
  await dialog.waitFor({ timeout: UI_TIMEOUT_MS });
  await dialog.getByRole("button", { name: "Not now" }).click();
  await dialog.waitFor({ state: "hidden" });
  // Start empty: the template's sample records go (app-templates.ts covers them).
  const samples = page.locator("[data-app-samples]");
  await samples.getByRole("button", { name: "Clear sample records" }).click();
  await samples.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
};

const twoApps = async (page: Page) => {
  step("Two apps from templates, a member signed up in the gym");
  await fromTemplate(page, GYM);
  const empty = page.locator('[data-app-empty="records"]');
  await empty.getByRole("button", { name: "Add the first member" }).click({
    timeout: UI_TIMEOUT_MS,
  });
  const form = page.getByRole("form", { name: "New member" });
  await form.getByLabel("Name").fill(MEMBER);
  await form.getByRole("button", { name: "Sign up" }).click();
  await until("the member stored", async () => {
    const gym = await appRow(GYM);
    return gym
      ? (await rowsFor("artifactRows", String(gym._id))).length > 0
      : false;
  });
  await fromTemplate(page, SHOP);
  await page.goto(`${origin}/apps`);
  await cardOf(page, GYM).waitFor({ timeout: UI_TIMEOUT_MS });
  await cardOf(page, SHOP).waitFor({ timeout: UI_TIMEOUT_MS });
  note("Gym members and Shop orders are on Apps");
};

const duplicate = async (page: Page) => {
  step("Duplicate the gym from its card's menu");
  await openMenu(page, cardOf(page, GYM));
  await shot(page, "menu");
  await pick(page, "duplicate");
  await cardOf(page, COPY).waitFor({ timeout: UI_TIMEOUT_MS });
  const gym = await appRow(GYM);
  const copy = await appRow(COPY);
  if (!(gym && copy)) {
    throw new Error("the copy isn't stored");
  }
  const want = (await rowsFor("artifactRows", String(gym._id))).length;
  await until(
    "the copy's records",
    async () =>
      (await rowsFor("artifactRows", String(copy._id))).length === want
  );
  note(`${COPY} has the gym's ${want} record(s), its own rows`);
};

const archiveAndRestore = async (page: Page) => {
  step("Archive the copy, Undo; archive again, restore from Archived");
  await openMenu(page, cardOf(page, COPY));
  await pick(page, "archive");
  await cardOf(page, COPY).waitFor({
    state: "detached",
    timeout: UI_TIMEOUT_MS,
  });
  await shot(page, "archived-toast");
  await page.getByRole("button", { name: "Undo" }).click();
  await cardOf(page, COPY).waitFor({ timeout: UI_TIMEOUT_MS });
  note("archived, then Undo brought it back");

  await openMenu(page, cardOf(page, COPY));
  await pick(page, "archive");
  await cardOf(page, COPY).waitFor({
    state: "detached",
    timeout: UI_TIMEOUT_MS,
  });
  await page.locator("[data-apps-view-switch]").click();
  const archived = page
    .locator("[data-archived-app]")
    .filter({ hasText: COPY });
  await archived.waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "archived-view");
  await openMenu(page, archived);
  await pick(page, "restore");
  await archived.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  await page.goto(`${origin}/apps`);
  await cardOf(page, COPY).waitFor({ timeout: UI_TIMEOUT_MS });
  if ((await appRow(COPY))?.archivedAt !== undefined) {
    throw new Error("the restored copy is still archived");
  }
  note("listed under Archived, restored to Apps");
};

const deleteGym = async (page: Page) => {
  step("Delete the gym: named, counted, and gone from the database");
  const gym = await appRow(GYM);
  const copy = await appRow(COPY);
  if (!(gym && copy)) {
    throw new Error("the apps aren't there");
  }
  const gymId = String(gym._id);
  const records = (await rowsFor("artifactRows", gymId)).length;
  if ((await rowsFor("artifactVersions", gymId)).length === 0) {
    throw new Error("the gym has no versions to delete");
  }
  await openMenu(page, cardOf(page, GYM));
  await pick(page, "delete");
  const dialog = page.locator("[data-app-delete-dialog]");
  await dialog
    .getByRole("heading", { name: `Delete ${GYM}?` })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const line = page.locator("[data-app-delete-line]");
  await line
    .filter({ hasText: `${records} record` })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "delete-dialog");
  await dialog.locator("[data-app-delete-submit]").click();
  await cardOf(page, GYM).waitFor({
    state: "detached",
    timeout: UI_TIMEOUT_MS,
  });
  await until("the gym's records, versions and app gone", async () => {
    const [rows, versions, apps, tombstones] = await Promise.all([
      rowsFor("artifactRows", gymId),
      rowsFor("artifactVersions", gymId),
      rowsOf("artifacts"),
      rowsOf("deletedApps"),
    ]);
    return (
      rows.length === 0 &&
      versions.length === 0 &&
      !apps.some((row) => row._id === gymId) &&
      tombstones.some((row) => row.artifactId === gymId && row.done === true)
    );
  });
  const kept = (await rowsFor("artifactRows", String(copy._id))).length;
  if (kept !== records) {
    throw new Error(`the copy lost records: ${kept} of ${records}`);
  }
  note(
    `gone: ${records} record(s), every version, the app; the copy kept its own`
  );
  await page.goto(`${origin}/artifacts/${gymId}`);
  await page
    .locator("[data-app-deleted-state]")
    .getByText(`${GYM} was deleted`)
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "deleted-link");
  note("its old link says it was deleted");
};

const deleteForever = async (page: Page) => {
  step("Archive Shop orders, then Delete forever from Archived");
  const shop = await appRow(SHOP);
  if (!shop) {
    throw new Error("no Shop orders app");
  }
  await page.goto(`${origin}/apps`);
  await openMenu(page, cardOf(page, SHOP));
  await pick(page, "archive");
  await cardOf(page, SHOP).waitFor({
    state: "detached",
    timeout: UI_TIMEOUT_MS,
  });
  await page.goto(`${origin}/apps?view=archived`);
  const archived = page
    .locator("[data-archived-app]")
    .filter({ hasText: SHOP });
  await openMenu(page, archived);
  await pick(page, "delete");
  await page.locator("[data-app-delete-submit]").click();
  await archived.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  await until(
    "Shop orders gone",
    async () => !(await rowsOf("artifacts")).some((row) => row._id === shop._id)
  );
  await page.getByText("Nothing archived").waitFor({ timeout: UI_TIMEOUT_MS });
  await page.goto(`${origin}/apps`);
  await shot(page, "apps-after");
  note("deleted forever; Archived is empty");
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

  await twoApps(page);
  await duplicate(page);
  await archiveAndRestore(page);
  await deleteGym(page);
  await deleteForever(page);
  exitCode = 0;
  step(`PASS (screenshots in ${OUT})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open
    ?.screenshot({ path: join(OUT, "lifecycle-failure.png") })
    .catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  await chrome.close();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
}
process.exit(exitCode);
