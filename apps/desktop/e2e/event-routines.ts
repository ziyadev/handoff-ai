/**
 * Event routines in the real desktop app: the built host (src-tauri
 * resources) on a fake computer with a scripted orchestrator model, driven
 * in Chromium.
 *
 * 1. Routines → the "Rename and file PDFs" template: the "When…" picker
 *    shows "When a file appears in a folder", with Downloads filled in from
 *    this computer. Create it; the routine page says "Watching".
 * 2. A PDF lands in Downloads (as a browser does it: `.crdownload` first,
 *    renamed when done): exactly one run starts; the agent (the fake model)
 *    calls move_file and the PDF ends up in Downloads/Invoices with a better
 *    name; the routine's Activity shows "Sorted 'invoice.pdf' → …".
 * 3. No second run: not for the moved file (inside the watched folder), not
 *    for a `.part` download that never finishes.
 * 4. Undo in the Activity moves the file back, without starting a run.
 *
 * Screenshots (dark, 2x) go to E2E_OUT: event-01-when-picker.png,
 * event-02-folder-setup.png, event-03-watching.png, event-04-activity.png.
 *
 * Run: bun apps/desktop/e2e/event-routines.ts (after `bun run build:resources`).
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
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
import { adminKeyOf, startHost, tableRows } from "./lib/host.ts";
import type { ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  calledTools,
  conversationText,
  serveChatCompletions,
  stepResponse,
  toolCall,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_988;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
/** After the run: how long nothing else may start (loop / .part checks). */
const QUIET_MS = 15_000;
const SETTLE_MS = 500;
const POLL_MS = 250;
const FILED_NAME = "2026-12 Acme invoice.pdf";
const FILED_NOTE = "Filed invoice.pdf as Invoices/2026-12 Acme invoice.pdf.";
const FILE_LINE = /^- File: (?<path>.+)$/mu;
const FILE_PDFS_CARD = /Rename and file PDFs/u;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-event-routines-"));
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
const downloads = join(home, "Downloads");
mkdirSync(downloads, { recursive: true });
const filed = join(downloads, "Invoices", FILED_NAME);
const dropped = join(downloads, "invoice.pdf");

const modelCalls: string[] = [];

/** The routine's run: move the file, say so, set the task done. */
const routineScript = (request: ChatRequest): Step => {
  const all = calledTools(request.messages);
  if (!all.includes("move_file")) {
    const from = FILE_LINE.exec(conversationText(request.messages))?.groups
      ?.path;
    if (!from) {
      return { text: "I couldn't find the file in the brief." };
    }
    return toolCall("move_file", { from: from.trim(), to: filed });
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: FILED_NOTE });
  }
  if (!all.includes("set_status")) {
    return toolCall("set_status", { status: "done" });
  }
  return toolCall("wait", { on: "person", reason: "the next file" });
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  const tools = new Set(request.tools?.map((tool) => tool.function.name));
  const next: Step = tools.has("move_file")
    ? routineScript(request)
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

const routineRuns = async () =>
  await tableRows(adminKeyOf(dataDir), "routineRuns", 200);

// ---- UI ---------------------------------------------------------------------------
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(OUT, `event-${name}.png`) });
  note(`screenshot event-${name}.png`);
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
    .getByRole("button", { name: "Use Claude Code" })
    .click({ timeout: UI_TIMEOUT_MS });
  await page
    .getByRole("button", { name: "Open Handoff" })
    .click({ timeout: UI_TIMEOUT_MS });
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: UI_TIMEOUT_MS,
  });
};

const createFromTemplate = async (page: Page) => {
  step("Routines: the 'Rename and file PDFs' template");
  await page.goto(`${new URL(page.url()).origin}/routines`);
  await page
    .getByRole("button", { name: FILE_PDFS_CARD })
    .first()
    .click({ timeout: UI_TIMEOUT_MS });
  const picker = page.getByRole("group", { name: "When should it run?" });
  await picker.waitFor({ timeout: UI_TIMEOUT_MS });
  const folderCard = page.getByTestId("when-folder");
  if (!(await folderCard.locator("input").isChecked())) {
    throw new Error(
      "the template didn't pick 'When a file appears in a folder'"
    );
  }
  // Downloads comes from this computer (routineFiles.places).
  const path = page.getByLabel("Folder to watch");
  await until(
    "Downloads to be filled in",
    async () => (await path.inputValue()) === downloads
  );
  await picker.scrollIntoViewIfNeeded();
  await shot(page, "01-when-picker");
  await page.getByLabel("Which files").scrollIntoViewIfNeeded();
  await shot(page, "02-folder-setup");
  await page.getByRole("button", { name: "Create routine" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/routines/"), {
    timeout: UI_TIMEOUT_MS,
  });
  const line = page.getByTestId("routine-watch-line");
  await line.waitFor({ timeout: UI_TIMEOUT_MS });
  await until("the host to start watching", async () =>
    ((await line.textContent()) ?? "").startsWith("Watching")
  );
  note(`status: ${(await line.textContent()) ?? ""}`);
};

const dropPdf = async (page: Page) => {
  step("a PDF lands in Downloads: exactly one run, the file renamed and filed");
  const partial = `${dropped}.crdownload`;
  writeFileSync(partial, "%PDF-1.4\n% Acme invoice, December 2026\n");
  await sleep(1000);
  renameSync(partial, dropped);
  await until(
    "the agent to file the PDF",
    () => existsSync(filed) && !existsSync(dropped)
  );
  note(`filed: ${filed}`);
  const item = page.getByTestId("routine-activity-item").first();
  await item.waitFor({ timeout: UI_TIMEOUT_MS });
  const summary = (await item.textContent()) ?? "";
  if (
    !summary.includes(
      "Sorted 'invoice.pdf' → Invoices/2026-12 Acme invoice.pdf"
    )
  ) {
    throw new Error(`the Activity says: ${summary}`);
  }
  const line = page.getByTestId("routine-watch-line");
  await until("the status line to count the file", async () =>
    ((await line.textContent()) ?? "").includes("1 file handled")
  );
  note(`status: ${(await line.textContent()) ?? ""}`);
};

const expectQuiet = async (label: string) => {
  const before = (await routineRuns()).length;
  await sleep(QUIET_MS);
  const runs = await routineRuns();
  if (runs.length !== before) {
    throw new Error(`${label}: ${runs.length - before} more run(s) started`);
  }
  note(`ok: no new run (${label})`);
  return runs;
};

const undoMove = async (page: Page) => {
  step("Undo moves the file back, without a run");
  await page.getByRole("button", { name: "Undo" }).first().click();
  await until(
    "the file to be back",
    () => existsSync(dropped) && !existsSync(filed)
  );
  await page.getByText("Undone", { exact: false }).first().waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  await expectQuiet("after Undo");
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
    colorScheme: "dark",
  });
  const page = await context.newPage();
  await page.goto(openUrl);
  await finishOnboarding(page);

  await createFromTemplate(page);
  await shot(page, "03-watching");
  await dropPdf(page);

  step("no second run: not for the moved file, not for a .part download");
  writeFileSync(join(downloads, "statement.pdf.part"), "%PDF-1.4 partial");
  const runs = await expectQuiet("moved file and .part");
  const eventRuns = runs.filter((run) => run.trigger === "event");
  if (eventRuns.length !== 1) {
    throw new Error(
      `expected exactly one event run, found ${eventRuns.length}`
    );
  }
  await page.getByTestId("routine-watch-line").scrollIntoViewIfNeeded();
  await shot(page, "03-watching");
  await page
    .getByTestId("routine-activity-item")
    .first()
    .scrollIntoViewIfNeeded();
  await shot(page, "04-activity");

  await undoMove(page);
  exitCode = 0;
  step(`PASS (screenshots in ${OUT})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open
    ?.screenshot({ path: join(OUT, "event-failure.png") })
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
