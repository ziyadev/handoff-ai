/**
 * @-mentioning apps in the real desktop app (packages/backend/convex/
 * mentionModel.ts, mentions.ts; apps/web/src/lib/entity-mentions.ts,
 * components/composer/entity-mentions.tsx): the built host on a fake
 * computer with a scripted model, driven in Chromium at 2x.
 *
 * 1. Copy two templates: Expenses and Team tasks.
 * 2. On Home, type `@` and pick both apps from the picker (keyboard and
 *    filter): each shows as a chip over the text.
 * 3. Send "make @team-tasks show the spending from @expenses". The message
 *    is stored with both apps by type and id; the model's request carries
 *    both apps' current details (ids, pages, fields, records).
 * 4. The model calls update_app on Team tasks with a collection linked to
 *    Expenses' records (the ids it was given). The sent message shows both
 *    apps as chips; the app has a Spending page with Expenses' rows.
 *
 * Screenshots (E2E_OUT): mention-<name>.png.
 *
 * Run: bun apps/desktop/e2e/mention-apps.ts (after `bun run build:resources`).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { appTemplate } from "../../../packages/backend/convex/appTemplates.ts";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import type { RunningHost } from "./lib/host.ts";
import { adminKeyOf, startHost, tableRows } from "./lib/host.ts";
import type { ChatRequest, Step, ToolCall } from "./lib/openai-fake.ts";
import {
  conversationText,
  serveChatCompletions,
  stepResponse,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_989;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const SETTLE_MS = 800;
const POLL_MS = 250;

const EXPENSES = "Expenses";
const TASKS = "Team tasks";
const ASK = "please make @team-tasks show the spending from @expenses";
const REPLY = "Team tasks now has a Spending page with your Expenses.";
const APP_URL = /\/artifacts\//u;
const CHAT_URL = /\/chat\//u;
const MENTIONED =
  /@(?<handle>[\w-]+): the app "[^"]+", id (?<id>[a-z0-9]+)\./gu;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-mentions-"));
mkdirSync(OUT, { recursive: true });

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const note = (text: string) => process.stdout.write(`  ${text}\n`);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");

// ---- the scripted model --------------------------------------------------------------------
const expenseFields =
  appTemplate("expenses")?.app.collections?.expenses?.fields;
if (!expenseFields) {
  throw new Error("the Expenses template has no expenses collection");
}

/** The request the model got with the mentions in it (what it was told). */
let mentionRequest = "";
let updateCall: ToolCall | undefined;

/** Team tasks gets a collection linked to Expenses, a source and a Spending page. */
const linkCall = (tasksId: string, expensesId: string): ToolCall =>
  toolCall("update_app", {
    app_id: tasksId,
    change: "Shows the spending from Expenses",
    patch: [
      {
        op: "add",
        path: "/collections/spending",
        value: {
          label: "Spending",
          fields: expenseFields,
          link: { app: expensesId, collection: "expenses" },
        },
      },
      {
        op: "add",
        path: "/sources/spending",
        value: { kind: "records", collection: "spending" },
      },
      {
        op: "add",
        path: "/components/spending_table",
        value: {
          type: "table",
          source: "spending",
          title: "Spending",
          columns: [
            { field: "day", format: "date" },
            { field: "item" },
            { field: "amount", format: "money" },
          ],
        },
      },
      {
        op: "add",
        path: "/pages/-",
        value: {
          id: "spending",
          title: "Spending",
          icon: "money",
          children: ["spending_table"],
        },
      },
    ],
  });

const script = (request: ChatRequest): Step => {
  const turn = turnTools(request.messages);
  if (turn.includes("update_app")) {
    return { text: REPLY };
  }
  const text = conversationText(request.messages);
  const ids = new Map(
    [...text.matchAll(MENTIONED)].map((match) => [
      match.groups?.handle ?? "",
      match.groups?.id ?? "",
    ])
  );
  const tasksId = ids.get("team-tasks");
  const expensesId = ids.get("expenses");
  if (!(tasksId && expensesId)) {
    return { text: "Okay." };
  }
  mentionRequest = text;
  updateCall = linkCall(tasksId, expensesId);
  return updateCall;
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  const tools = new Set(request.tools?.map((tool) => tool.function.name));
  const next: Step = tools.has("update_app")
    ? script(request)
    : { text: "Spending" };
  return stepResponse(request, next, signal);
});

// ---- host ------------------------------------------------------------------------------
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
  await tableRows(adminKeyOf(dataDir), table, 300);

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
  const path = join(OUT, `mention-${name}.png`);
  await page.screenshot({ path, fullPage });
  note(`screenshot ${path}`);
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

const appId = async (title: string): Promise<string> => {
  const row = (await rowsOf("artifacts")).find(
    (each) => each.title === title && each.deletingAt === undefined
  );
  if (!row) {
    throw new Error(`no app called ${title}`);
  }
  return String(row._id);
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

/** Types `@query` and picks the highlighted app (arrows to it, Enter). */
const mention = async (page: Page, query: string, label: string) => {
  const box = page.getByLabel("Message Handoff");
  await box.pressSequentially(`@${query}`, { delay: 30 });
  const option = page.getByRole("option", { name: new RegExp(label, "u") });
  await option.waitFor({ timeout: UI_TIMEOUT_MS });
  // Arrow down until the app is the highlighted option, then Enter.
  for (let tries = 0; tries < 12; tries += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one key at a time.
    if ((await option.getAttribute("aria-selected")) === "true") {
      break;
    }
    await box.press("ArrowDown");
  }
  if ((await option.getAttribute("aria-selected")) !== "true") {
    throw new Error(`couldn't highlight ${label} in the picker`);
  }
  return { box, option };
};

const compose = async (page: Page) => {
  step("Home: @ opens the picker with the apps; pick both");
  await page.goto(`${origin}/dashboard`);
  const box = page.getByLabel("Message Handoff");
  await box.waitFor({ timeout: UI_TIMEOUT_MS });
  await box.click();
  await box.pressSequentially("please make ", { delay: 10 });
  await page.keyboard.type("@");
  const list = page.locator('[data-slot="composer-menu"]');
  await list.waitFor({ timeout: UI_TIMEOUT_MS });
  await list.getByText("Apps", { exact: true }).waitFor();
  await list.getByText(EXPENSES, { exact: true }).waitFor();
  await list.getByText(TASKS, { exact: true }).waitFor();
  await box.press("Backspace");
  const first = await mention(page, "tea", TASKS);
  await shot(page, "picker");
  await first.box.press("Enter");
  // The caret lands after the inserted handle on the next frame.
  await page.waitForTimeout(POLL_MS);
  await box.pressSequentially("show the spending from ", { delay: 10 });
  const second = await mention(page, "exp", EXPENSES);
  await second.box.press("Enter");
  const value = (await box.inputValue()).trim();
  if (value !== ASK) {
    throw new Error(`the text is "${value}", not "${ASK}"`);
  }
  for (const handle of ["team-tasks", "expenses"]) {
    // biome-ignore lint/performance/noAwaitInLoops: one chip at a time.
    await page
      .locator(`[data-mention-chip="${handle}"]`)
      .waitFor({ timeout: UI_TIMEOUT_MS });
  }
  note(`"${value}" with a chip for each app`);
  await shot(page, "composer-chips");
  return box;
};

const send = async (page: Page, tasksId: string, expensesId: string) => {
  step("Send: stored by type and id, the model sees both apps");
  const box = page.getByLabel("Message Handoff");
  await box.press("Enter");
  await page.waitForURL(CHAT_URL, { timeout: STEP_TIMEOUT_MS });
  await until("the message stored with its mentions", async () =>
    (await rowsOf("threadActivities")).some(
      (row) =>
        row.type === "message" &&
        Array.isArray(row.mentions) &&
        row.mentions.length === 2
    )
  );
  const message = (await rowsOf("threadActivities")).find(
    (row) => row.type === "message" && Array.isArray(row.mentions)
  );
  const asText = (list: unknown): string =>
    JSON.stringify(
      ((list ?? []) as Record<string, unknown>[]).map(
        ({ type, id, handle, label }) => [type, id, handle, label]
      )
    );
  const stored = asText(message?.mentions);
  const expected = asText([
    { type: "app", id: tasksId, handle: "team-tasks", label: TASKS },
    { type: "app", id: expensesId, handle: "expenses", label: EXPENSES },
  ]);
  if (stored !== expected) {
    throw new Error(`stored mentions ${stored}, expected ${expected}`);
  }
  note(`stored: ${stored}`);
  await until(
    "the model's update_app call",
    async () => updateCall !== undefined
  );
  const needles = [
    `@team-tasks: the app "${TASKS}", id ${tasksId}.`,
    `@expenses: the app "${EXPENSES}", id ${expensesId}.`,
    "Pages: Overview [overview], Add an expense [add]",
    "amount (money: USD",
    // Its newest records, with their ids.
    "Local newspaper ad,Marketing,$240.00",
    "Pages: Board [board], Add a task [add]",
    "update_app (app_id)",
  ];
  const missing = needles.filter((needle) => !mentionRequest.includes(needle));
  if (missing.length > 0) {
    throw new Error(
      `the model's request misses ${JSON.stringify(missing)}:\n${mentionRequest.slice(-4000)}`
    );
  }
  note("the request has both apps: ids, pages, fields and records");
  const args = JSON.parse(updateCall?.function.arguments ?? "{}") as {
    app_id?: string;
    patch?: { value?: { link?: { app?: string } } }[];
  };
  if (
    args.app_id !== tasksId ||
    args.patch?.[0]?.value?.link?.app !== expensesId
  ) {
    throw new Error(
      `update_app went to the wrong ids: ${JSON.stringify(args)}`
    );
  }
  note(`update_app(app_id ${tasksId}) links ${expensesId}`);
  await page.getByText(REPLY).last().waitFor({ timeout: STEP_TIMEOUT_MS });
};

const sentChips = async (page: Page, tasksId: string) => {
  step("The sent message shows both apps as chips that open them");
  for (const handle of ["team-tasks", "expenses"]) {
    // biome-ignore lint/performance/noAwaitInLoops: one chip at a time.
    await page
      .locator(`[data-app-mention="${handle}"]`)
      .first()
      .waitFor({ timeout: UI_TIMEOUT_MS });
  }
  await shot(page, "sent-message");
  await page.locator('[data-app-mention="team-tasks"]').first().click();
  await page.waitForURL(new RegExp(`/artifacts/${tasksId}`, "u"), {
    timeout: UI_TIMEOUT_MS,
  });
  note("clicking @team-tasks opens it");
};

const updatedApp = async (page: Page, tasksId: string) => {
  step("Team tasks really changed: a Spending page with Expenses' rows");
  const [latest] = (await rowsOf("artifactVersions"))
    .filter((row) => row.artifactId === tasksId)
    .sort((a, b) => Number(b.version) - Number(a.version));
  const definition = JSON.parse(
    String((latest?.content as { definition?: string } | undefined)?.definition)
  ) as { collections?: Record<string, { link?: unknown }> };
  if (!definition.collections?.spending?.link) {
    throw new Error("Team tasks has no linked spending collection");
  }
  await page.goto(`${origin}/artifacts/${tasksId}`);
  const scope = page.locator("[data-app]");
  await scope
    .getByRole("navigation")
    .first()
    .getByText("Spending", { exact: true })
    .click({ timeout: UI_TIMEOUT_MS });
  await scope
    .getByText("Shop rent")
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  note(`version ${String(latest?.version)}, showing Expenses' "Shop rent"`);
  await shot(page, "updated-app", true);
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

  step("copy the Expenses and Team tasks templates");
  await copy(page, EXPENSES);
  await copy(page, TASKS);
  const expensesId = await appId(EXPENSES);
  const tasksId = await appId(TASKS);
  note(`Expenses ${expensesId}, Team tasks ${tasksId}`);

  await compose(page);
  await send(page, tasksId, expensesId);
  await sentChips(page, tasksId);
  await updatedApp(page, tasksId);
  exitCode = 0;
  step(`PASS (screenshots in ${OUT})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open
    ?.screenshot({ path: join(OUT, "mention-failure.png") })
    .catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  await chrome.close();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
}
process.exit(exitCode);
