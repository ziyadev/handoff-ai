/**
 * "When…" routines in the real desktop app: the built host (src-tauri
 * resources) on a fake computer with a scripted model, driven in Chromium.
 *
 * 1. New routine: two plain boxes, "What should happen?" and "When?" (with
 *    example chips); name, folder and who handles it wait under a closed
 *    "More options", and no technical word shows. Type "when a PDF lands in
 *    this folder, rename and file it": Handoff says what it will do, asks
 *    which folder, and fills "What should happen?" with "Rename and file
 *    it". Pick Downloads and create it: "Watching", named from the words.
 * 2. A PDF lands in Downloads (`.crdownload` first, renamed when done):
 *    exactly one run; the agent files it; the Activity says so. No second
 *    run for the moved file or for a `.part` download.
 * 3. New routine: "When I join the office Wi-Fi". Nothing built in fits, so
 *    the trigger builder (the fake model, answering the "watcher" schema)
 *    writes a check. A file flag stands in for the Wi-Fi name. The check is
 *    test-run in the sandbox first: "Right now: On Home-WiFi". Create it:
 *    "Checking". Switch the flag to Office: one run starts, with "Connected
 *    to Office" in its brief. Staying on Office starts nothing more. The
 *    name, made from the two sentences, is renamed in place on its page.
 * 4. Home chat: "when I join the office Wi-Fi, tell my team I'm in". The
 *    lead calls create_routine (the fake model); the chat shows ONE plain
 *    approval card ("Turn on …?", When / Handoff will, "Yes, turn it on"),
 *    the Inbox has one row for it, and nothing runs. Yes turns it on (the
 *    card closes to "On", the Inbox row resolves); joining the Office Wi-Fi
 *    then starts exactly one run of it.
 *
 * Screenshots (dark, 2x) go to E2E_OUT: when-00-form.png, when-01-box.png,
 * when-02-folder.png, when-03-watching.png, when-04-wifi-preview.png,
 * when-05-checking.png, when-06-run.png, when-07-chat-routine.png,
 * when-08-chat-on.png.
 *
 * Run: bun apps/desktop/e2e/when-routines.ts (after `bun run build:resources`).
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
import type { Locator, Page } from "playwright";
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
  textJson,
  toolCall,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_988;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
/** After the run: how long nothing else may start (loop / .part checks). */
const QUIET_MS = 15_000;
/** How often the builder's Wi-Fi check runs (builderReply.everySeconds). */
const CHECK_EVERY_MS = 10_000;
const SETTLE_MS = 500;
const POLL_MS = 250;
const FILED_NAME = "2026-12 Acme invoice.pdf";
const FILED_NOTE = "Filed invoice.pdf as Invoices/2026-12 Acme invoice.pdf.";
const FILE_LINE = /^- File: (?<path>.+)$/mu;
const PDF_WHEN = "when a PDF lands in this folder, rename and file it";
const WIFI_WHEN = "When I join the office Wi-Fi";
const WIFI_NOTE = "Checked you in at the office.";
const PDF_NAME = "Rename and file it when a PDF lands in this folder";
const WIFI_WHAT = "Tell the team I'm in.";
const WIFI_NAME = "Tell the team I'm in when I join the office Wi-Fi";
const WIFI_RENAMED = "Office check-in";
const CHAT_ASK = "when I join the office Wi-Fi, tell my team I'm in";
const CHAT_WHAT = "Tell my team I'm in";
const CHAT_WHEN = "when I join the office Wi-Fi";
const CHAT_NAME = "Tell my team I'm in when I join the office Wi-Fi";
const CHAT_REPLY = "Done: turn it on below and I'll tell your team each time.";
const TITLE_PROMPT_START = "You name chat conversations.";
/** Words a non-technical owner should never read on the form or the card. */
const JARGON = [
  "Prompt",
  "Thread",
  "thread",
  "brief",
  "Orchestrator",
  "orchestrator",
  "trigger",
  "Let Handoff pick",
];

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-when-routines-"));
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
/** Stands in for the Wi-Fi name (a check can't change the real one in a test). */
const wifiFlag = join(home, ".wifi-name");
writeFileSync(wifiFlag, "Home-WiFi");

/** What the trigger builder writes for the Wi-Fi sentence. */
const WIFI_CHECK = `const name = (await ctx.readText(${JSON.stringify(wifiFlag)})).trim();
return { fired: name === "Office", details: name === "Office" ? "Connected to Office" : "On " + name };`;
const builderReply = JSON.stringify({
  kind: "check",
  preview: "I'll start when this computer joins the Office Wi-Fi.",
  everySeconds: 10,
  network: false,
  code: WIFI_CHECK,
});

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
    return toolCall("move_file", {
      from: from.trim(),
      to: filed,
      ask_first: "none",
    });
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: FILED_NOTE });
  }
  if (!all.includes("set_status")) {
    return toolCall("set_status", { status: "done" });
  }
  return toolCall("wait", { on: "person", reason: "the next file" });
};

/** The Wi-Fi routine's run: say so and finish. */
const wifiScript = (request: ChatRequest): Step => {
  const all = calledTools(request.messages);
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: WIFI_NOTE });
  }
  if (!all.includes("set_status")) {
    return toolCall("set_status", { status: "done" });
  }
  return toolCall("wait", { on: "person", reason: "the next check-in" });
};

const builderCalls: string[] = [];

/** Home chat: the lead sets the routine up with create_routine, then says so. */
const chatScript = (request: ChatRequest): Step => {
  if (!calledTools(request.messages).includes("create_routine")) {
    return toolCall("create_routine", {
      instruction: CHAT_WHAT,
      when: CHAT_WHEN,
    });
  }
  return { text: CHAT_REPLY };
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  if (request.response_format?.json_schema?.name === "watcher") {
    builderCalls.push(conversationText(request.messages));
    return stepResponse(request, { text: builderReply }, signal);
  }
  if (
    String(request.messages[0]?.content ?? "").startsWith(TITLE_PROMPT_START)
  ) {
    return textJson(request, '"Office check-in"');
  }
  const tools = new Set(request.tools?.map((tool) => tool.function.name));
  const text = conversationText(request.messages);
  let next: Step = { text: "OK" };
  if (tools.has("create_routine") && text.includes(CHAT_ASK)) {
    next = chatScript(request);
  } else if (
    tools.has("post_message") &&
    text.includes("Connected to Office")
  ) {
    next = wifiScript(request);
  } else if (tools.has("move_file")) {
    next = routineScript(request);
  }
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
  await page.screenshot({ path: join(OUT, `when-${name}.png`) });
  note(`screenshot when-${name}.png`);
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

const expectPlain = (where: string, text: string) => {
  const found = JARGON.filter((word) => text.includes(word));
  if (found.length > 0) {
    throw new Error(`${where} shows ${found.join(", ")}: ${text}`);
  }
};

/** New routine: two plain boxes; everything else closed under More options. */
const openNewRoutine = async (page: Page) => {
  await page.goto(`${new URL(page.url()).origin}/routines`);
  const fromScratch = page.getByRole("button", { name: "Start from scratch" });
  const newRoutine = page.getByRole("button", { name: "New routine" });
  await fromScratch.or(newRoutine).first().click({ timeout: UI_TIMEOUT_MS });
  const sheet = page.getByRole("dialog");
  await sheet
    .getByLabel("What should happen?")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const more = sheet.getByRole("button", { name: "More options" });
  if ((await more.getAttribute("aria-expanded")) !== "false") {
    throw new Error("More options starts open");
  }
  for (const hidden of ["Name", "Handled by", "Priority"]) {
    // biome-ignore lint/performance/noAwaitInLoops: three checks.
    if (await sheet.getByLabel(hidden, { exact: true }).isVisible()) {
      throw new Error(`"${hidden}" shows before More options is opened`);
    }
  }
  expectPlain("the new routine form", (await sheet.textContent()) ?? "");
};

const routineName = async (page: Page) =>
  (await page.getByTestId("routine-name").textContent())?.trim() ?? "";

const waitForPreview = async (page: Page) => {
  const preview = page.getByTestId("when-preview");
  await preview.waitFor({ timeout: STEP_TIMEOUT_MS });
  return preview;
};

const createPdfRoutine = async (page: Page) => {
  step("New routine: 'What should happen?' and 'When?', nothing technical");
  await openNewRoutine(page);
  await shot(page, "00-form");
  const box = page.getByTestId("when-input");
  await box.waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByTestId("when-chips").getByRole("button").first().waitFor();
  await box.scrollIntoViewIfNeeded();
  await shot(page, "01-box");

  step(`type "${PDF_WHEN}"`);
  await box.fill(PDF_WHEN);
  const preview = await waitForPreview(page);
  const words = (await preview.textContent()) ?? "";
  if (!words.includes("PDF")) {
    throw new Error(`the preview says: ${words}`);
  }
  const prompt = page.getByLabel("What should happen?");
  await until(
    "'What should happen?' to be filled from the sentence",
    async () => (await prompt.inputValue()) === "Rename and file it"
  );
  await page.getByLabel("Which folder?").fill(downloads);
  await preview.scrollIntoViewIfNeeded();
  await shot(page, "02-folder");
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
  const when = (await page.getByTestId("routine-when").textContent()) ?? "";
  if (when !== PDF_WHEN) {
    throw new Error(`the routine page says "${when}"`);
  }
  const name = await routineName(page);
  if (name !== PDF_NAME) {
    throw new Error(`the routine was named "${name}"`);
  }
};

const createWifiRoutine = async (page: Page) => {
  step(`New routine: "${WIFI_WHEN}" (a check the builder writes)`);
  await openNewRoutine(page);
  await page.getByLabel("What should happen?").fill(WIFI_WHAT);
  await page.getByTestId("when-input").fill(WIFI_WHEN);
  const preview = await waitForPreview(page);
  const now = page.getByTestId("when-now");
  await now.waitFor({ timeout: UI_TIMEOUT_MS });
  const nowText = (await now.textContent()) ?? "";
  if (nowText !== "Right now: On Home-WiFi.") {
    throw new Error(`the test run says: ${nowText}`);
  }
  if (builderCalls.length !== 1) {
    throw new Error(`the builder was asked ${builderCalls.length} times`);
  }
  await preview.scrollIntoViewIfNeeded();
  await shot(page, "04-wifi-preview");
  await page.getByRole("button", { name: "Create routine" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/routines/"), {
    timeout: UI_TIMEOUT_MS,
  });
  const line = page.getByTestId("routine-watch-line");
  await until("the host to start checking", async () =>
    ((await line.textContent()) ?? "").startsWith("Checking")
  );
  note(`status: ${(await line.textContent()) ?? ""}`);
  const name = await routineName(page);
  if (name !== WIFI_NAME) {
    throw new Error(`the routine was named "${name}"`);
  }
  step("rename it in place on its page");
  await page.getByTestId("routine-name").click();
  const field = page.getByRole("textbox", { name: "Name" });
  await field.fill(WIFI_RENAMED);
  await field.press("Enter");
  await until(
    "the new name",
    async () => (await routineName(page)) === WIFI_RENAMED
  );
  await shot(page, "05-checking");
};

const scriptRuns = async (routineId?: string) =>
  (await routineRuns()).filter(
    (run) =>
      run.trigger === "event" &&
      (run.event as { kind?: string } | undefined)?.kind === "script" &&
      (routineId === undefined || run.routineId === routineId)
  );

const joinOffice = async (page: Page) => {
  step("the flag switches to Office: one run, with the details in its brief");
  if ((await scriptRuns()).length !== 0) {
    throw new Error("a run started before the condition came true");
  }
  writeFileSync(wifiFlag, "Office");
  await until(
    "the check-in run",
    async () => (await scriptRuns()).length === 1
  );
  await until("the agent to post its note", async () =>
    modelCalls.includes("set_status")
  );
  await sleep(QUIET_MS);
  const runs = await scriptRuns();
  if (runs.length !== 1) {
    throw new Error(`staying on Office started ${runs.length} runs`);
  }
  note("ok: one run, none while it stays true");
  const history = page.getByText("Run history");
  await history.scrollIntoViewIfNeeded();
  await page.getByText("Connected to Office").first().waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  await page.getByText("Right now: Connected to Office").waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  await shot(page, "06-run");
};

const routineRows = async () =>
  await tableRows(adminKeyOf(dataDir), "routines", 100);

const openInboxRows = async (routineId: string) =>
  (await tableRows(adminKeyOf(dataDir), "inboxItems", 200)).filter(
    (row) =>
      row.routineId === routineId &&
      row.resolvedAt === undefined &&
      row.archivedAt === undefined
  );

/** The chat's routine card says what and when in plain words. */
const expectPlainCard = async (card: Locator) => {
  const words = (await card.textContent()) ?? "";
  for (const expected of [
    `Turn on “${CHAT_NAME}”?`,
    CHAT_WHEN,
    CHAT_WHAT,
    "Yes, turn it on",
  ]) {
    if (!words.includes(expected)) {
      throw new Error(`the card misses "${expected}": ${words}`);
    }
  }
  expectPlain("the chat's routine card", words);
};

/** Saved by create_routine, off until the person's OK, with one Inbox row. */
const proposedRoutineId = async (): Promise<string> => {
  const routine = (await routineRows()).find((row) => row.name === CHAT_NAME);
  if (!routine) {
    throw new Error("create_routine saved no routine");
  }
  const routineId = String(routine._id);
  const saved = `${String(routine.status)}/${String(routine.pauseReason)}/${String(routine.triggerKind)}`;
  if (saved !== "paused/awaiting_approval/script") {
    throw new Error(`saved as ${saved}`);
  }
  const asks = await openInboxRows(routineId);
  if (asks.length !== 1) {
    throw new Error(`the Inbox has ${asks.length} rows for it, not one`);
  }
  return routineId;
};

/** Home chat: one sentence -> create_routine -> one plain approval -> on. */
const chatRoutine = async (page: Page) => {
  step("back on Home-WiFi before the chat sets up its own routine");
  writeFileSync(wifiFlag, "Home-WiFi");
  await sleep(QUIET_MS);

  step(`Home chat: "${CHAT_ASK}"`);
  await page.goto(`${new URL(page.url()).origin}/dashboard`);
  const message = page.getByLabel("Message Handoff");
  await message.fill(CHAT_ASK);
  await message.press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  const card = page.getByTestId("routine-proposal");
  await card.waitFor({ timeout: STEP_TIMEOUT_MS });
  await page.getByText(CHAT_REPLY).first().waitFor({ timeout: UI_TIMEOUT_MS });
  if (!modelCalls.includes("create_routine")) {
    throw new Error("the lead didn't call create_routine");
  }
  if ((await card.count()) !== 1) {
    throw new Error(`the chat shows ${await card.count()} routine cards`);
  }
  await expectPlainCard(card);
  const routineId = await proposedRoutineId();
  await card.scrollIntoViewIfNeeded();
  await shot(page, "07-chat-routine");

  step("Yes, turn it on: the card closes to On, the Inbox row resolves");
  await card.getByRole("button", { name: "Yes, turn it on" }).click();
  await until("the card to say On", async () =>
    ((await card.textContent()) ?? "").startsWith("On")
  );
  await until(
    "the Inbox row to resolve",
    async () => (await openInboxRows(routineId)).length === 0
  );
  await shot(page, "08-chat-on");

  step("join the Office Wi-Fi: exactly one run of the chat's routine");
  // The host first sees it on Home-WiFi (one check), then the change.
  await until("the host to start checking it", () =>
    hostLog.join("").includes(`checking every 10 s for ${CHAT_NAME}`)
  );
  await sleep(CHECK_EVERY_MS + SETTLE_MS * 4);
  writeFileSync(wifiFlag, "Office");
  await until(
    "the chat routine's run",
    async () => (await scriptRuns(routineId)).length === 1
  );
  await sleep(QUIET_MS);
  const runs = await scriptRuns(routineId);
  if (runs.length !== 1) {
    throw new Error(`the chat's routine ran ${runs.length} times`);
  }
  note("ok: one approval, one run");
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

  await createPdfRoutine(page);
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
  await undoMove(page);

  await createWifiRoutine(page);
  await joinOffice(page);
  await chatRoutine(page);
  exitCode = 0;
  step(`PASS (screenshots in ${OUT})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open
    ?.screenshot({ path: join(OUT, "when-failure.png") })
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
