/**
 * Activity and Undo in the real desktop app: the built host (src-tauri
 * resources) on a fake computer with a scripted model, driven in Chromium.
 *
 * 1. Home chat: "Tidy my shop folder …". Handoff (the fake model) adds the
 *    folder, moves invoice.pdf into Invoices, edits prices.txt and edits
 *    menu.txt, each through the desktop host (file-actions.ts), and says so.
 *    The files really changed.
 * 2. Activity › Changes lists the three changes, newest first, under Today,
 *    each with Undo; the agent filter narrows it to Handoff.
 * 3. Conflict: the owner edits menu.txt again by hand. Undo on "Edited
 *    menu.txt" says it changed since and asks; "Leave it as it is" keeps
 *    the owner's text.
 * 4. Undo the move and the prices edit: invoice.pdf is back where it was
 *    and prices.txt has its old prices; both rows say Undone.
 * 5. "Undo anyway" on menu.txt puts the agent's change back (the owner's
 *    version is kept as a copy in the snapshot store).
 *
 * Screenshots (2x) go to E2E_OUT: activity-timeline.png,
 * activity-conflict.png, activity-undone.png.
 *
 * Run: bun apps/desktop/e2e/activity-undo.ts (after `bun run build:resources`).
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import type { RunningHost } from "./lib/host.ts";
import { adminKeyOf, startHost } from "./lib/host.ts";
import type { ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  calledTools,
  serveChatCompletions,
  stepResponse,
  textJson,
  toolCall,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_989;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const SETTLE_MS = 500;
const POLL_MS = 250;
const TIDY_ASK = "Tidy my shop folder";
const TIDY_REPLY =
  "Tidied your shop folder: the invoice is in Invoices, and the prices and menu are updated.";
const TITLE_PROMPT_START = "You name chat conversations.";
const PRICES_BEFORE = "Coffee 3.00\nTea 2.50\nScone 2.20\n";
const PRICES_AFTER = "Coffee 3.00\nTea 2.80\nScone 2.20\n";
const MENU_BEFORE = "Soup of the day\nSandwiches\n";
const MENU_AFTER = "Soup: tomato\nSandwiches\n";
const MENU_BY_HAND = "Soup: tomato\nSandwiches\nCake (added by Dana)\n";
const PDF = "%PDF-1.4\n% Acme invoice, December 2026\n";

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-activity-"));
mkdirSync(OUT, { recursive: true });

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const note = (text: string) => process.stdout.write(`  ${text}\n`);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const until = async (what: string, check: () => boolean | Promise<boolean>) => {
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  // biome-ignore lint/performance/noAwaitInLoops: polling.
  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(POLL_MS);
  }
};

// ---- fake computer and model --------------------------------------------------
const { dataDir, home, hostEnvironment } = makeFakeComputer(OUT, "path");
const shop = join(home, "Shop");
mkdirSync(shop, { recursive: true });
const prices = join(shop, "prices.txt");
const menu = join(shop, "menu.txt");
const invoice = join(shop, "invoice.pdf");
const filed = join(shop, "Invoices", "invoice.pdf");
writeFileSync(prices, PRICES_BEFORE);
writeFileSync(menu, MENU_BEFORE);
writeFileSync(invoice, PDF);

const modelCalls: string[] = [];
const toolResults: string[] = [];

/** The chat's lead: add the folder, move, edit twice, then say so. */
const tidyScript = (request: ChatRequest): Step => {
  const all = calledTools(request.messages);
  const count = (name: string) => all.filter((each) => each === name).length;
  if (count("add_folder") === 0) {
    return toolCall("add_folder", { path: shop });
  }
  if (count("move_file") === 0) {
    return toolCall("move_file", {
      from: invoice,
      to: filed,
      ask_first: "none",
    });
  }
  if (count("edit_file") === 0) {
    return toolCall("edit_file", {
      path: prices,
      find: "Tea 2.50",
      replace: "Tea 2.80",
      ask_first: "none",
    });
  }
  if (count("edit_file") === 1) {
    return toolCall("edit_file", {
      path: menu,
      find: "Soup of the day",
      replace: "Soup: tomato",
      ask_first: "none",
    });
  }
  return { text: TIDY_REPLY };
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  if (
    String(request.messages[0]?.content ?? "").startsWith(TITLE_PROMPT_START)
  ) {
    return textJson(request, '"Tidy the shop folder"');
  }
  for (const message of request.messages) {
    if (message.role === "tool") {
      toolResults.push(String(message.content).slice(0, 400));
    }
  }
  const text = request.messages
    .filter((message) => message.role === "user")
    .map((message) => String(message.content))
    .join("\n");
  const next: Step = text.includes(TIDY_ASK)
    ? tidyScript(request)
    : { text: "OK" };
  modelCalls.push("text" in next ? "text" : next.function.name);
  return stepResponse(request, next, signal);
});

// ---- host -----------------------------------------------------------------------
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

// ---- UI ---------------------------------------------------------------------------
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(OUT, `activity-${name}.png`) });
  note(`screenshot activity-${name}.png`);
};

/** First run: welcome, name, the Claude Code login found, done. */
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

const read = (path: string): string =>
  existsSync(path) ? readFileSync(path, "utf8") : "(missing)";

const expectFile = (path: string, content: string, what: string) => {
  const now = read(path);
  if (now !== content) {
    throw new Error(`${what}: ${path} has ${JSON.stringify(now)}`);
  }
};

const item = (page: Page, summary: string) =>
  page.getByTestId("activity-item").filter({ hasText: summary });

const tidyInChat = async (page: Page) => {
  step(`Home chat: "${TIDY_ASK}": Handoff moves and edits the files`);
  const { origin } = new URL(page.url());
  await page.goto(`${origin}/dashboard`);
  const message = page.getByLabel("Message Handoff");
  await message.fill(`${TIDY_ASK} at ${shop}`);
  await message.press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  await page
    .getByText(TIDY_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  expectFile(filed, PDF, "the invoice wasn't filed");
  if (existsSync(invoice)) {
    throw new Error("the invoice is still in the shop folder");
  }
  expectFile(prices, PRICES_AFTER, "prices.txt wasn't edited");
  expectFile(menu, MENU_AFTER, "menu.txt wasn't edited");
  note("ok: moved and edited on disk");
};

const openChanges = async (page: Page) => {
  step("Activity › Changes: three changes, newest first, each with Undo");
  const { origin } = new URL(page.url());
  await page.goto(`${origin}/sessions?tab=changes`);
  await page.getByTestId("activity-item").nth(2).waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  const rows = await page.getByTestId("activity-item").allTextContents();
  const expected = [
    "Edited menu.txt",
    "Edited prices.txt",
    "Moved invoice.pdf to Invoices",
  ];
  for (const [index, summary] of expected.entries()) {
    if (!rows[index]?.includes(summary)) {
      throw new Error(`row ${index} reads ${rows[index]}; expected ${summary}`);
    }
  }
  await page.getByRole("heading", { name: "Today" }).waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  const undos = page.getByRole("button", { name: "Undo:", exact: false });
  if ((await undos.count()) !== 3) {
    throw new Error(`expected 3 Undo buttons, found ${await undos.count()}`);
  }

  step("the agent filter narrows it to Handoff");
  // The trigger is the combobox labelled "Agent". A bare getByLabel("Agent")
  // also matches the "All agents" option (substring) while the list is open.
  const agentFilter = page.getByRole("combobox", {
    name: "Agent",
    exact: true,
  });
  const pick = async (option: string) => {
    await agentFilter.click();
    await page.getByRole("option", { name: option, exact: true }).click();
    await page
      .getByRole("listbox")
      .waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  };
  await pick("Handoff");
  await page.getByTestId("activity-item").nth(2).waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  await pick("All agents");
  await shot(page, "timeline");
};

const conflictCase = async (page: Page) => {
  step("the owner edits menu.txt by hand; Undo says it changed and asks");
  writeFileSync(menu, MENU_BY_HAND);
  await item(page, "Edited menu.txt")
    .getByRole("button", { name: "Undo:", exact: false })
    .click();
  const dialog = page.getByRole("alertdialog");
  await dialog
    .getByText("changed again since", { exact: false })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "conflict");
  await dialog.getByRole("button", { name: "Leave it as it is" }).click();
  await dialog.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  await sleep(SETTLE_MS);
  expectFile(menu, MENU_BY_HAND, "Leave it as it is changed menu.txt");
  note("ok: the owner's edit stays");
};

const undoBoth = async (page: Page) => {
  step("Undo the move and the prices edit: both files are back");
  await item(page, "Moved invoice.pdf")
    .getByRole("button", { name: "Undo:", exact: false })
    .click();
  await until("the invoice to be back", () => existsSync(invoice));
  expectFile(invoice, PDF, "the invoice came back different");
  if (existsSync(filed)) {
    throw new Error("the filed invoice is still in Invoices");
  }
  await item(page, "Edited prices.txt")
    .getByRole("button", { name: "Undo:", exact: false })
    .click();
  await until("the old prices", () => read(prices) === PRICES_BEFORE);
  for (const summary of ["Moved invoice.pdf", "Edited prices.txt"]) {
    // biome-ignore lint/performance/noAwaitInLoops: two rows.
    await item(page, summary)
      .getByText("Undone", { exact: true })
      .waitFor({ timeout: UI_TIMEOUT_MS });
  }
  note("ok: moved back and restored");
};

const undoAnyway = async (page: Page) => {
  step("Undo anyway on menu.txt: the old menu is back, Dana's kept as a copy");
  await item(page, "Edited menu.txt")
    .getByRole("button", { name: "Undo:", exact: false })
    .click();
  const dialog = page.getByRole("alertdialog");
  await dialog.waitFor({ timeout: UI_TIMEOUT_MS });
  await dialog.getByRole("button", { name: "Undo anyway" }).click();
  await until("the old menu", () => read(menu) === MENU_BEFORE);
  await item(page, "Edited menu.txt")
    .getByText("Undone", { exact: true })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const snapshots = join(dataDir, "activity-snapshots");
  const kept = readdirSync(snapshots)
    .filter((name) => name !== "index.json")
    .map((name) => readFileSync(join(snapshots, name), "utf8"));
  if (!kept.includes(MENU_BY_HAND)) {
    throw new Error("Dana's own menu wasn't kept before Undo anyway");
  }
  await shot(page, "undone");
};

// ---- run ---------------------------------------------------------------------------
let exitCode = 1;
const chrome = await chromium.launch();
try {
  step("boot the host");
  const openUrl = await bootHost();
  const context = await chrome.newContext({
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  await page.goto(openUrl);
  await finishOnboarding(page);
  await tidyInChat(page);
  await openChanges(page);
  await conflictCase(page);
  await undoBoth(page);
  await undoAnyway(page);
  exitCode = 0;
  step(`PASS (screenshots in ${OUT})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open
    ?.screenshot({ path: join(OUT, "activity-failure.png") })
    .catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "model-calls.log"), modelCalls.join("\n"));
  writeFileSync(join(OUT, "tool-results.log"), toolResults.join("\n---\n"));
  await chrome.close();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
}
process.exit(exitCode);
