/**
 * Artifacts and UI blocks in the real desktop app: the built host
 * (src-tauri resources) on a fake computer with a scripted orchestrator
 * model, driven in Chromium (dark, 2x).
 *
 * 1. Home chat, "plan my shop launch…": Handoff makes a "Launch plan"
 *    document (with its summary) and a "Daily sales" app. Its reply carries
 *    both as cards; the plan opens in the side panel, friendly (Summary on
 *    top, no raw Markdown).
 * 2. The Daily sales card opens the form; two entries are added (today's
 *    date filled in); the entries table and totals show them; Apps lists it,
 *    and a click on its card opens it full page (Back returns to Apps).
 * 3. "How did sales go today?": Handoff reads the entries
 *    (query_artifact_rows) and answers with the real total.
 * 4. "Give me buttons…": the reply has an Open file button and three "do
 *    this on my computer" buttons (a command the agent wrote for bash). Open
 *    file calls the desktop shell's open_path with the file. "Save a note"
 *    asks once in plain words (the command behind Details), really runs on
 *    the computer, writes the file and shows what came out; the second click
 *    just runs. "Delete the note" asks on every click (Cancel keeps the
 *    file, Yes deletes it); "Shut down" asks and is cancelled.
 * 5. "Put my shop online": Handoff does what it can and leaves a short "Your
 *    steps" checklist in the chat; ticking every step saves the progress.
 *
 * The desktop shell's bridge (`window.__TAURI_INTERNALS__`) is stood in for
 * and records each call, so nothing really opens. Commands run for real
 * through the local runtime, in Handoff's own folder.
 *
 * Screenshots go to E2E_OUT: art-01-plan-panel.png, art-02-form-filling.png,
 * art-03-entries.png, art-03b-app-full-page.png, art-04-buttons.png, art-05-confirm.png,
 * art-06-computer-result.png, art-07-destructive-confirm.png,
 * art-08-checklist.png.
 *
 * Run: bun apps/desktop/e2e/artifacts.ts (after `bun run build:resources`).
 */
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  unlinkSync,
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
import type { ChatMessage, ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  messageText,
  serveChatCompletions,
  stepResponse,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_987;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const SETTLE_MS = 600;
const POLL_MS = 250;

const PLAN_ASK = "plan my shop launch and give me a daily sales log";
const SALES_ASK = "how did sales go today";
const BUTTONS_ASK = "give me buttons for the report";
const ONLINE_ASK = "put my shop online";
const PLAN_TITLE = "Launch plan";
const PLAN_SUMMARY =
  "Your launch plan for Saturday. Read it, then tell me to go ahead.";
const SALES_TITLE = "Daily sales";
const STEPS_TITLE = "Put your shop online";
const PLAN_REPLY =
  "Done: your launch plan, and a Daily sales app to fill in each evening.";
const BUTTONS_REPLY = "Here you go.";
const ONLINE_REPLY =
  "Your shop's page is built. Three steps need you: they're below.";
const PUBLISH_REPLY = "Thanks! Publishing your shop's page now.";
const NOTE_COMMAND =
  'echo "Remember the milk" > note.txt && echo "Saved note.txt"';
const TOTAL_LINE = /Price total: \$[\d.,]+/u;
const ID_IN_RESULT = /"artifactId":"(?<id>[^"]+)"/u;
const CHAT_URL = /\/chat\//u;
const APP_PAGE_URL = /\/artifacts\//u;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-artifacts-"));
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
const reportPath = join(home, "Desktop", "launch-report.pdf");
mkdirSync(join(home, "Desktop"), { recursive: true });
writeFileSync(reportPath, "%PDF-1.4\n% launch report\n");

const modelCalls: string[] = [];

const EVENTS_HEADING = "New events:";

/** What the person said since the last turn (the turn input's new events). */
const lastUser = (messages: ChatMessage[]): string => {
  const user = messages.findLast((message) => message.role === "user");
  const text = user ? messageText(user) : "";
  const at = text.lastIndexOf(EVENTS_HEADING);
  return (at === -1 ? text : text.slice(at)).toLowerCase();
};

/** The id of the artifact a create_artifact result named `title`. */
const artifactIdOf = (messages: ChatMessage[], title: string): string => {
  for (const message of messages) {
    const text = messageText(message);
    if (message.role === "tool" && text.includes(`"title":"${title}"`)) {
      const id = ID_IN_RESULT.exec(text)?.groups?.id;
      if (id) {
        return id;
      }
    }
  }
  return "";
};

const lastToolText = (messages: ChatMessage[]): string => {
  const result = messages.findLast((message) => message.role === "tool");
  return result ? messageText(result) : "";
};

const planTurn = (turn: string[]): Step => {
  const made = turn.filter((name) => name === "create_artifact").length;
  if (made === 0) {
    return toolCall("create_artifact", {
      title: PLAN_TITLE,
      kind: "document",
      summary: PLAN_SUMMARY,
      markdown: [
        "## This week",
        "",
        "- **Thursday**: price the stock and print the labels.",
        "- **Friday**: set up the table by the window.",
        "- **Saturday**: open at 9. Post one photo at 10.",
        "",
        "## What it costs",
        "",
        "| Item | Cost |",
        "| --- | --- |",
        "| Labels | $12 |",
        "| Flowers for the window | $25 |",
      ].join("\n"),
    });
  }
  if (made === 1) {
    return toolCall("create_artifact", {
      title: SALES_TITLE,
      kind: "form",
      note: "Add each sale before you close.",
      submit_label: "Add sale",
      fields: [
        { label: "Date", type: "date", required: true },
        { label: "Item", type: "text", required: true },
        { label: "Price", type: "money", currency: "USD", required: true },
        { label: "Paid", type: "choice", options: ["Cash", "Card"] },
      ],
    });
  }
  return { text: PLAN_REPLY };
};

const salesTurn = (request: ChatRequest, turn: string[]): Step => {
  if (!turn.includes("query_artifact_rows")) {
    return toolCall("query_artifact_rows", {
      artifact_id: artifactIdOf(request.messages, SALES_TITLE),
    });
  }
  const total = TOTAL_LINE.exec(lastToolText(request.messages))?.[0];
  return {
    text: total
      ? `Good day. ${total.replace("Price total", "Sales")}.`
      : "I couldn't read the entries.",
  };
};

const buttonsTurn = (turn: string[]): Step => {
  if (!turn.includes("show_ui")) {
    return toolCall("show_ui", {
      blocks: [
        {
          type: "buttons",
          buttons: [
            {
              label: "Open the report",
              action: { kind: "open_file", path: reportPath },
              style: "primary",
            },
            {
              label: "Save a note",
              action: {
                kind: "run_on_computer",
                says: "Save a note that says Remember the milk",
                command: NOTE_COMMAND,
                shell: "bash",
              },
            },
            {
              label: "Delete the note",
              action: {
                kind: "run_on_computer",
                says: "Delete the note",
                command: "rm note.txt && echo Deleted",
                shell: "bash",
              },
            },
            {
              label: "Shut down the computer",
              action: {
                kind: "run_on_computer",
                says: "Shut down your computer",
                command: "shutdown -h now",
                shell: "bash",
              },
            },
          ],
        },
      ],
    });
  }
  return { text: BUTTONS_REPLY };
};

const onlineTurn = (turn: string[]): Step => {
  if (!turn.includes("create_artifact")) {
    return toolCall("create_artifact", {
      title: STEPS_TITLE,
      kind: "checklist",
      note: "I'll publish the page as soon as these are done.",
      steps: [
        {
          title: "Create your Netlify account",
          hint: "Choose Sign up with email",
          link: "https://app.netlify.com/signup",
        },
        {
          title: "Log in once in the Handoff browser",
          hint: "I'll carry on from there",
          link: "https://app.netlify.com",
          in_handoff_browser: true,
        },
        { title: "Confirm your email address" },
      ],
    });
  }
  return { text: ONLINE_REPLY };
};

/** The Home chat, told apart by what the person last wrote. */
const chatScript = (request: ChatRequest): Step => {
  const ask = lastUser(request.messages);
  const turn = turnTools(request.messages);
  if (ask.includes(PLAN_ASK)) {
    return planTurn(turn);
  }
  if (ask.includes(SALES_ASK)) {
    return salesTurn(request, turn);
  }
  if (ask.includes(BUTTONS_ASK)) {
    return buttonsTurn(turn);
  }
  if (ask.includes(ONLINE_ASK)) {
    return onlineTurn(turn);
  }
  // Woken without a new ask: the person finished their steps.
  return { text: PUBLISH_REPLY };
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  const tools = new Set(request.tools?.map((tool) => tool.function.name));
  // Chat titles and other side requests get plain text.
  const next: Step = tools.has("create_artifact")
    ? chatScript(request)
    : { text: "Shop launch" };
  modelCalls.push("text" in next ? `text: ${next.text}` : next.function.name);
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
  await page.screenshot({ path: join(OUT, `art-${name}.png`) });
  note(`screenshot art-${name}.png`);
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

/** Says something in the open chat and waits for Handoff's reply text. */
const say = async (page: Page, text: string, reply: string | RegExp) => {
  const box = page.getByLabel("Message Handoff");
  await box.fill(text);
  await box.press("Enter");
  await page.getByText(reply).last().waitFor({ timeout: STEP_TIMEOUT_MS });
};

const shellCalls = async (page: Page): Promise<[string, unknown][]> =>
  await page.evaluate(
    () =>
      (window as unknown as { __shellCalls: [string, unknown][] }).__shellCalls
  );

const panelOf = (page: Page): Locator => page.locator("[data-artifact-panel]");

const planAndPanel = async (page: Page) => {
  step(
    "Home chat: a plan document and a Daily sales app, opened beside the chat"
  );
  await page.goto(`${new URL(page.url()).origin}/dashboard`);
  const box = page.getByLabel("Message Handoff");
  await box.fill(`Please ${PLAN_ASK}.`);
  await box.press("Enter");
  await page.waitForURL(CHAT_URL, { timeout: STEP_TIMEOUT_MS });
  await page.getByText(PLAN_REPLY).waitFor({ timeout: STEP_TIMEOUT_MS });
  const planChip = page
    .locator("[data-artifact-chip]")
    .filter({ hasText: PLAN_TITLE });
  await planChip.waitFor({ timeout: UI_TIMEOUT_MS });
  if (!((await planChip.textContent()) ?? "").includes(PLAN_SUMMARY)) {
    throw new Error("the plan's card doesn't show its summary");
  }
  await planChip.click();
  const panel = panelOf(page);
  await panel
    .getByText("This week", { exact: true })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await panel.getByText(PLAN_SUMMARY).waitFor();
  const text = (await panel.textContent()) ?? "";
  if (text.includes("**") || text.includes("## ")) {
    throw new Error("the plan shows raw Markdown");
  }
  note("plan: summary on top, headings and table rendered, no raw Markdown");
  await shot(page, "01-plan-panel");

  // The panel's "Open full screen" takes over: the page, the panel closed.
  await panel.getByRole("link", { name: "Open full screen" }).click();
  await page.waitForURL(APP_PAGE_URL, { timeout: UI_TIMEOUT_MS });
  await page
    .locator("[data-artifact-page]")
    .getByText("This week", { exact: true })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await panel.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  // The desktop app's top bar Back (the page has none of its own there).
  await page.getByRole("button", { name: "Back" }).click();
  await page.waitForURL(CHAT_URL, { timeout: UI_TIMEOUT_MS });
  note("Open full screen: the plan full page, the panel closed; Back to chat");
};

const fillSales = async (page: Page) => {
  step("Daily sales: two entries added from the panel");
  await page
    .locator("[data-artifact-chip]")
    .filter({ hasText: SALES_TITLE })
    .click();
  const panel = panelOf(page);
  const form = panel.getByRole("form", { name: "New entry" });
  await form.waitFor({ timeout: UI_TIMEOUT_MS });
  const date = await form.getByLabel("Date").inputValue();
  if (!date) {
    throw new Error("today's date isn't filled in");
  }
  const add = async (item: string, price: string, paid: string) => {
    await form.getByLabel("Item").fill(item);
    await form.getByLabel("Price").fill(price);
    await form.getByLabel("Paid").click();
    await page.getByRole("option", { name: paid }).click();
  };
  await add("Wool scarf", "24.50", "Card");
  await shot(page, "02-form-filling");
  await form.getByRole("button", { name: "Add sale" }).click();
  await panel
    .getByRole("cell", { name: "Wool scarf" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await add("Postcard", "8", "Cash");
  await form.getByRole("button", { name: "Add sale" }).click();
  await panel
    .getByRole("cell", { name: "Postcard" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await panel.getByText("$32.50").first().waitFor({ timeout: UI_TIMEOUT_MS });
  const rows = await tableRows(adminKeyOf(dataDir), "artifactRows", 50);
  if (rows.length !== 2) {
    throw new Error(`expected 2 stored entries, found ${rows.length}`);
  }
  note(`stored entries: ${rows.length}, total $32.50`);
  await panel.getByRole("region", { name: "Entries" }).scrollIntoViewIfNeeded();
  await shot(page, "03-entries");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });

  const chat = page.url();
  await page.goto(`${new URL(chat).origin}/apps`);
  await page
    .getByRole("heading", { name: SALES_TITLE })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByText("2 entries").first().waitFor({ timeout: UI_TIMEOUT_MS });
  note("Apps lists Daily sales with 2 entries");

  // One click anywhere on the card opens the app full page, Back returns.
  await page
    .locator("[data-app-card]")
    .filter({ hasText: SALES_TITLE })
    .click();
  await page.waitForURL(APP_PAGE_URL, { timeout: UI_TIMEOUT_MS });
  const full = page.locator("[data-artifact-page]");
  await full
    .getByRole("form", { name: "New entry" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await full
    .getByRole("cell", { name: "Wool scarf" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  if (await panelOf(page).isVisible()) {
    throw new Error("the app opened in the side panel, not full page");
  }
  await shot(page, "03b-app-full-page");
  if ((await full.locator("[data-artifact-back]").count()) > 0) {
    throw new Error("the desktop app shows a second Back on the page");
  }
  await page.getByRole("button", { name: "Back" }).click();
  await page.waitForURL((url) => url.pathname === "/apps", {
    timeout: UI_TIMEOUT_MS,
  });
  note("the Daily sales card opens it full page; Back returns to Apps");
  await page.goto(chat);
};

const agentReads = async (page: Page) => {
  step("Handoff reads the entries and answers with the total");
  await say(page, `So, ${SALES_ASK}?`, "Good day. Sales: $32.50.");
  note("reply: Good day. Sales: $32.50.");
};

/** The note a "Save a note" click wrote, wherever Handoff's own folder is. */
const notePath = (): string | undefined =>
  findFile(dataDir, "note.txt", (path) => path.includes("computer"));

const findFile = (
  dir: string,
  name: string,
  wanted: (path: string) => boolean
): string | undefined => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isFile() && entry.name === name && wanted(path)) {
      return path;
    }
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      const found = findFile(path, name, wanted);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
};

const clickButton = async (page: Page, name: string) => {
  const button = page.getByRole("button", { name }).last();
  await button.scrollIntoViewIfNeeded();
  await button.click();
};

const openFileButton = async (page: Page) => {
  const open = page.getByRole("button", { name: "Open the report" }).last();
  await open.waitFor({ timeout: UI_TIMEOUT_MS });
  await open.scrollIntoViewIfNeeded();
  await shot(page, "04-buttons");
  await open.click();
  await until("open_path to be called", async () =>
    (await shellCalls(page)).some(
      ([command, args]) =>
        command === "open_path" &&
        (args as { path?: string }).path === reportPath
    )
  );
  note(`open_path ${reportPath}`);
};

/** First click: the plain sentence, the command behind Details; then it runs. */
const saveNote = async (page: Page) => {
  await clickButton(page, "Save a note");
  const dialog = page.getByRole("alertdialog");
  await dialog
    .getByRole("heading", {
      name: "Save a note that says Remember the milk?",
    })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const command = dialog.getByText(NOTE_COMMAND);
  if (await command.isVisible()) {
    throw new Error("the command shows before Details is opened");
  }
  await dialog.getByText("Details").click();
  await command.waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "05-confirm");
  await dialog.getByRole("button", { name: "Allow" }).click();
  await dialog.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  const result = page.locator('[data-computer-result="ok"]').last();
  await result
    .getByText("Saved note.txt")
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await result.getByText("Done.").waitFor();
  await result.scrollIntoViewIfNeeded();
  await shot(page, "06-computer-result");
  const path = notePath();
  if (!(path && readFileSync(path, "utf8") === "Remember the milk\n")) {
    throw new Error(`the note wasn't written (${path ?? "no file"})`);
  }
  note(`confirmed once, ran: ${path}`);

  // Second click: no dialog, it just runs (the note comes back).
  unlinkSync(path);
  await clickButton(page, "Save a note");
  await sleep(SETTLE_MS);
  if (await dialog.isVisible()) {
    throw new Error("a harmless button asked again after the first yes");
  }
  await until(
    "the second run to write the note",
    () => notePath() !== undefined
  );
  note("second click ran without asking");
};

/** A destructive command asks on every click; Cancel runs nothing. */
const destructiveAsks = async (page: Page) => {
  const dialog = page.getByRole("alertdialog");
  for (const round of [1, 2]) {
    // biome-ignore lint/performance/noAwaitInLoops: one click after another.
    await clickButton(page, "Delete the note");
    await dialog
      .getByRole("heading", { name: "Delete the note?" })
      .waitFor({ timeout: UI_TIMEOUT_MS });
    const words = (await dialog.textContent()) ?? "";
    if (!words.includes("asked every time")) {
      throw new Error(`the destructive confirm is unclear: ${words}`);
    }
    if (round === 1) {
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await dialog.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
      await sleep(1000);
      if (!notePath()) {
        throw new Error("the note was deleted after Cancel");
      }
      note("Delete asked; Cancel left the note alone");
    } else {
      await shot(page, "07-destructive-confirm");
      await dialog.getByRole("button", { name: "Yes, do it" }).click();
      await dialog.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
      await page
        .locator('[data-computer-result="ok"]')
        .last()
        .getByText("Deleted")
        .waitFor({ timeout: STEP_TIMEOUT_MS });
      if (notePath()) {
        throw new Error("the note is still there after Yes");
      }
      note("Delete asked again; Yes deleted the note");
    }
  }

  await clickButton(page, "Shut down the computer");
  await dialog
    .getByRole("heading", { name: "Shut down your computer?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const words = (await dialog.textContent()) ?? "";
  if (!words.includes("shuts down")) {
    throw new Error(`the confirm doesn't name what happens: ${words}`);
  }
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  note("Shut down asked; Cancel ran nothing");
};

const buttons = async (page: Page) => {
  step(
    "Buttons: Open file opens it; a custom command confirms once and runs; destructive ones always ask"
  );
  await say(page, `Please ${BUTTONS_ASK}.`, BUTTONS_REPLY);
  await openFileButton(page);
  await saveNote(page);
  await destructiveAsks(page);
};

const checklist = async (page: Page) => {
  step("Your steps: a short checklist in the chat, ticked off");
  await say(page, `Please ${ONLINE_ASK}.`, ONLINE_REPLY);
  const list = page
    .locator("[data-inline-checklist]")
    .filter({ hasText: STEPS_TITLE })
    .last();
  await list.waitFor({ timeout: UI_TIMEOUT_MS });
  await list
    .getByRole("button", { name: "Open in Handoff browser" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await list.getByRole("button", { name: "I did it" }).first().click();
  await list.getByText("1 of 3 done").waitFor({ timeout: UI_TIMEOUT_MS });
  await list.scrollIntoViewIfNeeded();
  await shot(page, "08-checklist");
  await list.getByRole("button", { name: "I did it" }).first().click();
  await list.getByText("2 of 3 done").waitFor({ timeout: UI_TIMEOUT_MS });
  await list.getByRole("button", { name: "I did it" }).first().click();
  await list.getByText("All done").waitFor({ timeout: UI_TIMEOUT_MS });
  const [stored] = (
    await tableRows(adminKeyOf(dataDir), "artifacts", 50)
  ).filter((row) => row.kind === "checklist");
  const checked = (stored?.checked as string[] | undefined) ?? [];
  if (checked.length !== 3) {
    throw new Error(`progress not saved: ${JSON.stringify(checked)}`);
  }
  note("3 of 3 steps done, saved");
  // All done wakes Handoff, which carries on by itself.
  await page.getByText(PUBLISH_REPLY).waitFor({ timeout: STEP_TIMEOUT_MS });
  note(`woken: "${PUBLISH_REPLY}"`);
};

// ---- run ---------------------------------------------------------------------------
let exitCode = 1;
const chrome = await chromium.launch();
try {
  step("boot the host");
  const openUrl = await bootHost();
  const windowOptions = {
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "dark" as const,
  };
  // Onboarding first, without the stand-in bridge: its last step hands over
  // to the shell's real window.
  const first = await (await chrome.newContext(windowOptions)).newPage();
  await first.goto(openUrl);
  await finishOnboarding(first);
  await first.context().close();
  const context = await chrome.newContext(windowOptions);
  // The desktop shell's bridge, recording each call instead of acting.
  await context.addInitScript(() => {
    const calls: unknown[] = [];
    Object.assign(window, {
      __shellCalls: calls,
      __TAURI_INTERNALS__: {
        invoke: (command: string, args?: unknown) => {
          calls.push([command, args]);
          return Promise.resolve(null);
        },
      },
    });
  });
  const page = await context.newPage();
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });

  await planAndPanel(page);
  await fillSales(page);
  await agentReads(page);
  await buttons(page);
  await checklist(page);
  exitCode = 0;
  step(`PASS (screenshots in ${OUT})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open?.screenshot({ path: join(OUT, "art-failure.png") }).catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "model-calls.log"), modelCalls.join("\n"));
  await chrome.close();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
}
process.exit(exitCode);
