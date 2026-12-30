/**
 * Managing chats in the sidebar of the real desktop app: the built host
 * (src-tauri resources) on a fake computer with a scripted model, driven in
 * Chromium.
 *
 * 1. Three Home chats: "Bakery launch", "Newsletter", "Invoices".
 * 2. Rename "Newsletter" from its ⋯ menu; pin "Invoices": it moves to a
 *    Pinned section at the top.
 * 3. Archive "Bakery launch" from its ⋯ menu: it leaves the sidebar and the
 *    toast's Undo brings it back. Archive it again from the right-click
 *    menu; the Archived page lists it, its search finds it, and Restore
 *    puts it back in the sidebar.
 * 4. ⌘/Ctrl-click picks two chats; the selection bar's Delete asks first
 *    (saying what goes) and deletes both. Then "Bakery launch" is archived
 *    and deleted forever from the Archived page.
 * 5. The data is gone: no thread, message, agent, turn or live row of the
 *    three chats is left in the database once the delete batches ran.
 *
 * Screenshots (2x) go to E2E_SHOTS (else E2E_OUT): sessions-row-menu.png,
 * sessions-multi-select.png, sessions-delete-confirm.png,
 * sessions-archived.png.
 *
 * Run: bun apps/desktop/e2e/chat-sessions.ts (after `bun run build:resources`).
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
import type { ChatRequest } from "./lib/openai-fake.ts";
import {
  conversationText,
  serveChatCompletions,
  stepResponse,
  textJson,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_984;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const SETTLE_MS = 500;
const POLL_MS = 500;
const TITLE_PROMPT_START = "You name chat conversations.";
const REPLY = "Noted, I'll keep that in mind.";

/** The chats: what is typed, and the title the fast model gives it. */
const CHATS = [
  { ask: "Plan the bakery launch for March", title: "Bakery launch" },
  { ask: "Draft this week's newsletter", title: "Newsletter" },
  { ask: "Check the unpaid invoices", title: "Invoices" },
] as const;
const RENAMED = "Weekly newsletter";

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-sessions-"));
const SHOTS = process.env.E2E_SHOTS ?? OUT;
mkdirSync(SHOTS, { recursive: true });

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
const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const modelCalls: string[] = [];

const titleFor = (request: ChatRequest): string => {
  const text = conversationText(request.messages);
  return CHATS.find((chat) => text.includes(chat.ask))?.title ?? "Chat";
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  if (
    String(request.messages[0]?.content ?? "").startsWith(TITLE_PROMPT_START)
  ) {
    modelCalls.push("title");
    return textJson(request, JSON.stringify(titleFor(request)));
  }
  modelCalls.push("reply");
  return stepResponse(request, { text: REPLY }, signal);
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
  await page.screenshot({ path: join(SHOTS, `sessions-${name}.png`) });
  note(`screenshot sessions-${name}.png`);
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

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Chats" });

const row = (page: Page, title: string): Locator =>
  sidebar(page)
    .locator("[data-chat-row]")
    .filter({ has: page.getByText(title, { exact: true }) });

const rowTitles = async (page: Page): Promise<string[]> =>
  (await sidebar(page).locator("[data-chat-row] a").allInnerTexts()).map(
    (text) => text.trim()
  );

const expectRows = async (page: Page, expected: readonly string[]) => {
  const want = JSON.stringify(expected);
  await until(`the sidebar to list ${want}`, async () => {
    const titles = await rowTitles(page);
    return JSON.stringify(titles) === want;
  });
};

const openRowMenu = async (page: Page, title: string) => {
  const target = row(page, title);
  await target.hover();
  await target.getByRole("button", { name: `Options for ${title}` }).click();
  return page.getByRole("menu");
};

const pick = async (page: Page, item: string) => {
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};

/** The three chats; returns their ids (from `/chat/<id>`). */
const createChats = async (page: Page, origin: string): Promise<string[]> => {
  step("three Home chats, each answered and named");
  const ids: string[] = [];
  for (const chat of CHATS) {
    // biome-ignore lint/performance/noAwaitInLoops: one chat after the other.
    await page.goto(`${origin}/dashboard`);
    const message = page.getByLabel("Message Handoff");
    await message.fill(chat.ask);
    await message.press("Enter");
    await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
      timeout: STEP_TIMEOUT_MS,
    });
    const id = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    ids.push(id);
    await page.getByText(REPLY).first().waitFor({ timeout: STEP_TIMEOUT_MS });
    await row(page, chat.title).waitFor({ timeout: STEP_TIMEOUT_MS });
    note(`${chat.title}: ${id}`);
  }
  await expectRows(page, ["Invoices", "Newsletter", "Bakery launch"]);
  return ids;
};

const renameAndPin = async (page: Page) => {
  step("rename from the ⋯ menu; pin moves a chat to the top");
  await openRowMenu(page, "Newsletter");
  await pick(page, "Rename");
  const field = sidebar(page).getByLabel("Chat name");
  await field.fill(RENAMED);
  await field.press("Enter");
  await row(page, RENAMED).waitFor({ timeout: UI_TIMEOUT_MS });

  await openRowMenu(page, "Bakery launch");
  await page.getByRole("menuitem", { name: "Archive" }).waitFor();
  await shot(page, "row-menu");
  await page.keyboard.press("Escape");

  await openRowMenu(page, "Invoices");
  await pick(page, "Pin");
  await sidebar(page)
    .getByRole("heading", { name: "Pinned" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await openRowMenu(page, RENAMED);
  await pick(page, "Pin");
  await expectRows(page, ["Invoices", RENAMED, "Bakery launch"]);
  await openRowMenu(page, RENAMED);
  await pick(page, "Unpin");
  await expectRows(page, ["Invoices", RENAMED, "Bakery launch"]);
  note("ok: renamed, pinned and unpinned");
};

const archiveWithUndo = async (page: Page) => {
  step("archive from the ⋯ menu; the toast's Undo brings it back");
  await openRowMenu(page, "Bakery launch");
  await pick(page, "Archive");
  await expectRows(page, ["Invoices", RENAMED]);
  const toast = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Archived “Bakery launch”" });
  await toast.waitFor({ timeout: UI_TIMEOUT_MS });
  await toast.getByRole("button", { name: "Undo" }).click();
  await expectRows(page, ["Invoices", RENAMED, "Bakery launch"]);

  step("archive again from the right-click menu");
  await row(page, "Bakery launch").click({ button: "right" });
  await pick(page, "Archive");
  await expectRows(page, ["Invoices", RENAMED]);
  note("ok: archived, undone, archived");
};

const archivedPage = async (page: Page) => {
  step("the Archived page lists it, searches it and restores it");
  await sidebar(page).getByRole("link", { name: "Archived" }).click();
  await page.waitForURL((url) => url.pathname === "/chats/archived");
  const list = page.getByRole("list", { name: "Archived chats" });
  await list.getByText("Bakery launch").waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByLabel("Search archived chats").fill("no such chat");
  await page
    .getByRole("heading", { name: "Nothing found" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByLabel("Search archived chats").fill("bakery");
  await list.getByText("Bakery launch").waitFor({ timeout: UI_TIMEOUT_MS });
  await page.mouse.move(0, 0);
  await shot(page, "archived");
  await page.getByRole("button", { name: "Restore Bakery launch" }).click();
  await expectRows(page, ["Invoices", RENAMED, "Bakery launch"]);
  await page
    .getByRole("heading", { name: "Nothing found" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  note("ok: restored from the Archived page");
};

const bulkDelete = async (page: Page) => {
  step("⌘/Ctrl-click picks two chats; Delete asks, then deletes both");
  await row(page, RENAMED)
    .locator("a")
    .click({ modifiers: ["ControlOrMeta"] });
  await row(page, "Invoices")
    .locator("a")
    .click({ modifiers: ["ControlOrMeta"] });
  const bar = page.getByRole("toolbar", { name: "Selected chats" });
  await bar.getByText("2 selected").waitFor({ timeout: UI_TIMEOUT_MS });
  await page.mouse.move(0, 0);
  await shot(page, "multi-select");
  await bar.getByRole("button", { name: "Delete 2 chats" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog
    .getByRole("heading", { name: "Delete 2 chats?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await dialog
    .getByText("will be deleted for good", { exact: false })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  // The counts come in from the preview query.
  await dialog
    .getByText("messages", { exact: false })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "delete-confirm");
  await dialog.getByRole("button", { name: "Delete 2 chats" }).click();
  await expectRows(page, ["Bakery launch"]);
  await bar.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  note("ok: two chats deleted");
};

const deleteForever = async (page: Page) => {
  step("archive the last chat and delete it forever from the Archived page");
  await row(page, "Bakery launch").click({ button: "right" });
  await pick(page, "Archive");
  await expectRows(page, []);
  await sidebar(page).getByRole("link", { name: "Archived" }).click();
  await page.waitForURL((url) => url.pathname === "/chats/archived");
  await page.getByLabel("Search archived chats").fill("");
  await page
    .getByRole("button", { name: "Delete Bakery launch forever" })
    .click();
  const dialog = page.getByRole("alertdialog");
  await dialog
    .getByRole("heading", { name: "Delete this chat?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await dialog.getByRole("button", { name: "Delete chat" }).click();
  await page
    .getByRole("heading", { name: "No archived chats" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  note("ok: deleted forever");
};

/** Tables with a row per message, agent, turn or live state of a chat. */
const CHAT_TABLES = [
  "threadActivities",
  "threadAgents",
  "threadTurns",
  "orchestratorEvents",
  "orchestratorTurnStats",
  "agentLive",
  "turnWork",
  "threadMarks",
] as const;
const ROWS_READ = 1000;

const leftRows = async (adminKey: string, ids: readonly string[]) => {
  const left: string[] = [];
  const threads = await tableRows(adminKey, "threads", ROWS_READ);
  for (const thread of threads) {
    if (ids.includes(String(thread._id))) {
      left.push(`threads:${thread._id}`);
    }
  }
  for (const table of CHAT_TABLES) {
    // biome-ignore lint/performance/noAwaitInLoops: one table after the other.
    const rows = await tableRows(adminKey, table, ROWS_READ);
    for (const item of rows) {
      if (ids.includes(String(item.threadId))) {
        left.push(`${table}:${item._id}`);
      }
    }
  }
  return left;
};

const expectDataGone = async (ids: readonly string[]) => {
  step("the database has nothing left of the three chats");
  const adminKey = adminKeyOf(dataDir);
  await until(
    "the delete batches to finish",
    async () => (await leftRows(adminKey, ids)).length === 0
  );
  note(`ok: no rows left in threads, ${CHAT_TABLES.join(", ")}`);
};

const expectStored = async (ids: readonly string[]) => {
  const left = await leftRows(adminKeyOf(dataDir), ids);
  for (const id of ids) {
    if (!left.some((entry) => entry === `threads:${id}`)) {
      throw new Error(`chat ${id} isn't in the database before deleting`);
    }
  }
  if (!left.some((entry) => entry.startsWith("threadActivities:"))) {
    throw new Error("the chats' messages weren't stored");
  }
  note(`${left.length} rows of the three chats stored before deleting`);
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
  const { origin } = new URL(page.url());
  const ids = await createChats(page, origin);
  await expectStored(ids);
  await renameAndPin(page);
  await archiveWithUndo(page);
  await archivedPage(page);
  await bulkDelete(page);
  await deleteForever(page);
  await expectDataGone(ids);
  exitCode = 0;
  step(`PASS (screenshots in ${SHOTS})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open
    ?.screenshot({ path: join(OUT, "sessions-failure.png") })
    .catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "model-calls.log"), modelCalls.join("\n"));
  await chrome.close();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
}
process.exit(exitCode);
