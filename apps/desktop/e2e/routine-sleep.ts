/**
 * A gym owner's morning routine on a laptop that sleeps, in the real desktop
 * app (the built host, src-tauri resources) driven in Chromium; only the
 * model is scripted. The browser runs in Europe/Paris.
 *
 * 1. Home chat: "every morning at 7, text me who missed 3 classes in a
 *    row". The lead calls create_routine with no timezone (as a model
 *    does); the card asks to turn it on, Yes. The routine runs at 7:00 in
 *    the owner's zone (the zone the app runs in), not at 7:00 UTC.
 * 2. The laptop sleeps through 7:00 and wakes at 12:40 (the host restarted
 *    under libfaketime): the missed run starts once, late. Its brief tells
 *    the agent it was due at 7:00 and started late; Run history says
 *    "late, due 07:00 (Handoff wasn't running)".
 * 3. It sleeps a whole day and wakes at 6:58: the missed 7:00 is skipped
 *    ("Handoff wasn't running at this time and the next run was due soon")
 *    and the next 7:00 runs on time, two minutes later: one run, not two.
 *
 * 4. Edit: the gym's zone is picked under Details (America/New_York, the
 *    laptop stays in Paris), then the words become "every morning at 8".
 *    Saved at 8:00 in the gym's zone: new words don't move the routine to
 *    the browser's zone.
 *
 * Screenshots (dark, 2x) go to E2E_SHOTS (or E2E_OUT): sleep-*.png.
 *
 * Run: bun apps/desktop/e2e/routine-sleep.ts (after `bun run
 * build:resources`). Linux, with libfaketime (apt: faketime).
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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
  textJson,
  toolCall,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_991;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const SETTLE_MS = 500;
const POLL_MS = 500;
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
// Morocco's future offsets differ between tz databases (bun vs Chromium):
// a zone with settled rules keeps the clock checks exact.
const ZONE = "Europe/Paris";
const FAKETIME_LIB = "/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1";
/** Wakes this long after the 7:00 slot (12:40). */
const LATE_WAKE_MS = 5 * HOUR_MS + 40 * MINUTE_MS;
/** Wakes this long before the next 7:00 slot (6:58). */
const EARLY_WAKE_MS = 2 * MINUTE_MS;
const CHAT_ASK = "every morning at 7, text me who missed 3 classes in a row";
const WHAT = "Text me who missed 3 classes in a row";
const WHEN = "every morning at 7";
const CHAT_REPLY = "Set up: turn it on below and I'll text you each morning.";
const RUN_NOTE = "Missed 3 in a row: Karim, Salma.";
/** Run history's late line, in the browser's 12- or 24-hour clock. */
const LATE_DUE = /late, due 0?7:00/u;
/** The missed slot's row: "was due Dec 31, 7:00 AM". */
const MISSED_DUE = /was due .*0?7:00/u;
/** The gym's own zone, picked under Details (the laptop stays in ZONE). */
const GYM_ZONE = "America/New_York";
const REWORDED = "every morning at 8";
const TITLE_PROMPT_START = "You name chat conversations.";

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-routine-sleep-"));
const SHOTS = process.env.E2E_SHOTS ?? OUT;
mkdirSync(SHOTS, { recursive: true });

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const note = (text: string) => process.stdout.write(`  ${text}\n`);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const until = async (
  what: string,
  check: () => boolean | Promise<boolean>,
  timeout = STEP_TIMEOUT_MS
) => {
  const deadline = Date.now() + timeout;
  // biome-ignore lint/performance/noAwaitInLoops: polling.
  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(POLL_MS);
  }
};

if (!existsSync(FAKETIME_LIB)) {
  throw new Error(
    `libfaketime is missing (${FAKETIME_LIB}): apt install faketime`
  );
}

// ---- fake computer and model ------------------------------------------------------
const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const modelCalls: string[] = [];
/** Every brief a routine run's model call carried. */
const runBriefs: string[] = [];

/** Home chat: create_routine with no timezone, then one line. */
const chatScript = (request: ChatRequest): Step =>
  calledTools(request.messages).includes("create_routine")
    ? { text: CHAT_REPLY }
    : toolCall("create_routine", { instruction: WHAT, when: WHEN });

/** A run: text the list, finish. */
const runScript = (request: ChatRequest): Step => {
  const all = calledTools(request.messages);
  if (!all.includes("post_message")) {
    runBriefs.push(conversationText(request.messages));
    return toolCall("post_message", { text: RUN_NOTE });
  }
  if (!all.includes("set_status")) {
    return toolCall("set_status", { status: "done" });
  }
  return toolCall("wait", { on: "person", reason: "tomorrow's run" });
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  if (
    String(request.messages[0]?.content ?? "").startsWith(TITLE_PROMPT_START)
  ) {
    return textJson(request, '"Missed classes"');
  }
  const tools = new Set(request.tools?.map((tool) => tool.function.name));
  const text = conversationText(request.messages);
  let next: Step = { text: "OK" };
  if (tools.has("create_routine") && text.includes(CHAT_ASK)) {
    next = chatScript(request);
  } else if (tools.has("post_message") && text.includes(WHAT)) {
    next = runScript(request);
  }
  modelCalls.push("text" in next ? "text" : next.function.name);
  return stepResponse(request, next, signal);
});

// ---- host -------------------------------------------------------------------------
const hostLog: string[] = [];
let host: RunningHost | undefined;

/** Boots the host; `shiftMs` moves its clock ahead (the computer slept). */
const bootHost = async (shiftMs = 0): Promise<string> => {
  const clock =
    shiftMs > 0
      ? {
          LD_PRELOAD: FAKETIME_LIB,
          FAKETIME: `+${Math.round(shiftMs / SECOND_MS)}`,
        }
      : {};
  host = startHost(
    dataDir,
    { ...hostEnvironment(), HANDOFF_EXIT_ON_STDIN_CLOSE: "1", ...clock },
    hostLog
  );
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: llm.url });
  return openUrl;
};

const stopHost = async () => {
  host?.process.kill("SIGTERM");
  await host?.exited;
  host = undefined;
};

const rows = async (table: string) =>
  await tableRows(adminKeyOf(dataDir), table, 200);

const runsOf = async (routineId: string) =>
  (await rows("routineRuns"))
    .filter((run) => run.routineId === routineId)
    .sort((a, b) => Number(a.firedAt) - Number(b.firedAt));

const routineOf = async (routineId: string) =>
  (await rows("routines")).find((row) => String(row._id) === routineId);

/** "07:00" for an instant, in the gym's zone. */
const clockIn = (at: number) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);

// ---- UI ---------------------------------------------------------------------------
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(SHOTS, `sleep-${name}.png`) });
  note(`screenshot sleep-${name}.png`);
};

const origin = (page: Page) => new URL(page.url()).origin;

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
  await name.fill("Yasmine");
  await page.getByLabel("Email").fill("yasmine@example.com");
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

/** Reopens the app after a restart (the window signs in again). */
const reopen = async (page: Page, openUrl: string, routineId: string) => {
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  await page.goto(`${origin(page)}/routines/${routineId}`);
};

const runHistory = (page: Page) =>
  page.getByRole("list", { name: "Runs", exact: true });

// ---- scenarios --------------------------------------------------------------------
const chatRoutine = async (page: Page): Promise<string> => {
  step(`1. Home chat: "${CHAT_ASK}"`);
  const message = page.getByLabel("Message Handoff");
  await message.fill(CHAT_ASK);
  await message.press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  const card = page.getByTestId("routine-proposal");
  await card.waitFor({ timeout: STEP_TIMEOUT_MS });
  await page.getByText(CHAT_REPLY).first().waitFor({ timeout: UI_TIMEOUT_MS });
  const routine = (await rows("routines")).find(
    (row) => row.pauseReason === "awaiting_approval"
  );
  if (!routine) {
    throw new Error("create_routine saved no routine");
  }
  const routineId = String(routine._id);
  await card.getByRole("button", { name: "Yes, turn it on" }).click();
  await until("the card to say On", async () =>
    ((await card.textContent()) ?? "").startsWith("On")
  );
  await page.goto(`${origin(page)}/routines/${routineId}`);
  await page.getByText(ZONE).first().waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "01-routine-zone");
  const saved = await routineOf(routineId);
  const nextRunAt = Number(saved?.nextRunAt);
  if (saved?.timezone !== ZONE || clockIn(nextRunAt) !== "07:00") {
    throw new Error(
      `saved in ${String(saved?.timezone)}: next run ${new Date(nextRunAt).toISOString()} is ${clockIn(nextRunAt)} in ${ZONE}, not 07:00`
    );
  }
  note(`next run ${new Date(nextRunAt).toISOString()} (07:00 in ${ZONE})`);
  return routineId;
};

/** The run thread's lead stopped for a person ("reply here to retry"). */
const stoppedForPerson = async (threadId: unknown) =>
  (await rows("threadActivities")).some(
    (row) => row.threadId === threadId && row.kind === "escalated"
  );

/**
 * Waits for the run's agent to text the list and finish. The host points
 * the backend at its own model gateway on every boot and this test points
 * it back at the scripted model right after; the overdue fire runs as the
 * backend starts, so its first turn can land in between, reach the real
 * gateway with the fake Claude login and stop for a person. Then the person
 * replies in the run's task, as the stop asks, and it goes on.
 */
const finishRun = async (page: Page, routineId: string) => {
  const [run] = await runsOf(routineId);
  let replied = false;
  await until("the run's agent to text the list", async () => {
    if (runBriefs.length > 0) {
      return true;
    }
    if (!replied && (await stoppedForPerson(run?.threadId))) {
      note("the first turn raced the gateway switch: replying to retry");
      const thread = (await rows("threads")).find(
        (row) => row._id === run?.threadId
      );
      await page.goto(`${origin(page)}/threads/HND-${String(thread?.number)}`);
      const box = page.getByLabel("Message the task");
      await box.fill("Please go ahead.");
      await box.press("Enter");
      replied = true;
    }
    return false;
  });
  await until("the run to finish", async () => {
    const [latest] = (await runsOf(routineId)).slice(-1);
    const thread = (await rows("threads")).find(
      (row) => row._id === latest?.threadId
    );
    return thread?.status === "done";
  });
  await page.goto(`${origin(page)}/routines/${routineId}`);
};

const lateWake = async (page: Page, routineId: string) => {
  const due = Number((await routineOf(routineId))?.nextRunAt);
  step("2. the laptop sleeps through 7:00 and wakes at 12:40");
  await stopHost();
  await reopen(
    page,
    await bootHost(due + LATE_WAKE_MS - Date.now()),
    routineId
  );
  await until("the late run", async () => (await runsOf(routineId)).length > 0);
  await finishRun(page, routineId);
  const runs = await runsOf(routineId);
  if (runs.length !== 1 || runs[0]?.status === "skipped") {
    throw new Error(`after waking at 12:40: ${JSON.stringify(runs)}`);
  }
  const [brief = ""] = runBriefs;
  if (!(brief.includes("was due") && brief.includes("started late"))) {
    throw new Error(`the late run's agent wasn't told it is late: ${brief}`);
  }
  const late = runHistory(page).getByText(LATE_DUE);
  await late.waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "02-late-run");
  note("ok: one run, late, and its agent knows");
};

const earlyWake = async (page: Page, routineId: string) => {
  const due = Number((await routineOf(routineId))?.nextRunAt);
  step("3. it sleeps a whole day and wakes at 6:58");
  await stopHost();
  const wake = due + DAY_MS - EARLY_WAKE_MS;
  await reopen(page, await bootHost(wake - Date.now()), routineId);
  await until(
    "the missed slot",
    async () => (await runsOf(routineId)).length === 2
  );
  const [, missed] = await runsOf(routineId);
  if (missed?.status !== "skipped" || missed.reason !== "missed") {
    throw new Error(`the missed slot: ${JSON.stringify(missed)}`);
  }
  await until(
    "the 7:00 run, on time",
    async () => (await runsOf(routineId)).length === 3,
    EARLY_WAKE_MS + STEP_TIMEOUT_MS
  );
  const runs = await runsOf(routineId);
  const [, , onTime] = runs;
  if (onTime?.status === "skipped" || runs.length !== 3) {
    throw new Error(`after waking at 6:58: ${JSON.stringify(runs)}`);
  }
  await runHistory(page)
    .getByText("Handoff wasn't running at this time")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  // The skipped row names the slot it stood for, not when it was noticed.
  await runHistory(page)
    .getByText(MISSED_DUE)
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "03-missed-then-on-time");
  note("ok: the missed slot skipped, one run at 7:00");
};

const rewordInGymZone = async (page: Page, routineId: string) => {
  step(`4. Edit: the gym is in ${GYM_ZONE}; then "${REWORDED}"`);
  await page.goto(`${origin(page)}/routines/${routineId}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByTestId("when-details").locator("summary").click();
  await sheet.getByRole("combobox", { name: "Time zone" }).click();
  // The search box has the focus: type, Enter picks the first match.
  await page.keyboard.type("New_York");
  await page.keyboard.press("Enter");
  await until("the zone to be picked", async () =>
    (
      (await sheet
        .getByRole("combobox", { name: "Time zone" })
        .textContent()) ?? ""
    ).includes(GYM_ZONE)
  );
  await sheet.getByTestId("when-input").fill(REWORDED);
  await until("the new words' preview", async () =>
    ((await sheet.getByTestId("when-preview").textContent()) ?? "").includes(
      "8:00"
    )
  );
  await shot(page, "04-reworded");
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await until("the routine to save", async () => {
    const saved = await routineOf(routineId);
    return (saved?.schedule as { hour?: number } | undefined)?.hour === 8;
  });
  const saved = await routineOf(routineId);
  if (saved?.timezone !== GYM_ZONE) {
    throw new Error(
      `rewording moved the routine from ${GYM_ZONE} to ${String(saved?.timezone)}`
    );
  }
  note(`ok: still ${GYM_ZONE}, now at 8:00`);
};

// ---- run --------------------------------------------------------------------------
let exitCode = 1;
const chrome = await chromium.launch();
try {
  step("boot the host");
  const openUrl = await bootHost();
  const context = await chrome.newContext({
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
    timezoneId: ZONE,
  });
  const page = await context.newPage();
  await page.goto(openUrl);
  await finishOnboarding(page);
  const routineId = await chatRoutine(page);
  await lateWake(page, routineId);
  await earlyWake(page, routineId);
  await rewordInGymZone(page, routineId);
  exitCode = 0;
  step(`PASS (screenshots in ${SHOTS})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open
    ?.screenshot({ path: join(SHOTS, "sleep-failure.png") })
    .catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "model-calls.log"), modelCalls.join("\n"));
  await chrome.close();
  await stopHost();
  llm.stop();
}
process.exit(exitCode);
