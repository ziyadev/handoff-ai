/**
 * Routines and computer actions really happening on the machine, driven
 * through the real app (the built host, src-tauri resources) in Chromium the
 * way a person uses it. Only the model is scripted: everything after its
 * tool call (the watcher sandbox, the probes, the edge rule, the agent's
 * file moves, the command a button runs) really runs here, and each result
 * is checked on disk and in the UI.
 *
 * Linux only, as root in its own network and mount namespaces (it re-runs
 * itself under `unshare -nm` when it isn't in them yet), with `ip` from
 * iproute2. The CI scripts job runs it with sudo.
 *
 * 1. "When I join my Wi-Fi called Cafe-Mocha, say hi". A real network
 *    change: a veth pair whose far end lives in an "access point" network
 *    namespace. The kernel has no Wi-Fi radio here, so `nmcli` is a small
 *    stand-in that reads the real link (`ip -o link`): the Wi-Fi name is the
 *    interface's kernel alias, and "joined" is the link really coming up
 *    (carrier from the access point's end). The watcher sees it, one run
 *    starts, and the person sees "Hi" in the run's thread.
 * 2. "When a new file lands in my Downloads, sort it into folders". A real
 *    file lands; the agent's move_file really moves it into a folder.
 * 3. "Tell me when my battery is below 20%". The battery probe reads
 *    /sys/class/power_supply, here a tmpfs mounted over it (a fake sysfs):
 *    capacity 64 -> 18 starts one run; the person sees the warning.
 * 4. A watcher that loops forever and one that crashes: the builder's
 *    looping check is stopped after 10 s (twice) and the person reads a
 *    plain sentence, no routine is made; a check that later throws shows
 *    "The check failed: …" in plain words on its page, and the host keeps
 *    running the other routines.
 * 5. Home chat: "Free up space: delete the old installers in Downloads".
 *    The agent offers a "do this on my computer" button. Nothing is deleted
 *    until the person says yes: Cancel keeps the files, every click asks,
 *    Yes really deletes them and the output shows.
 * 6. "Every morning at 9, send me a summary". The browser's time zone is
 *    the one where 9:00 comes soonest; the host is restarted under
 *    libfaketime moved to a minute before it (the computer waking up), and
 *    the schedule really fires: the person sees the summary.
 *
 * Screenshots (dark, 2x) go to E2E_SHOTS (or E2E_OUT): rt-*.png.
 *
 * Run (as root): bun apps/desktop/e2e/real-triggers.ts, after
 * `bun run build:resources`. Needs iproute2 and libfaketime.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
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
  textJson,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";

// ---- namespaces: re-run inside our own network + mount namespaces -----------
const NAMESPACED = "HANDOFF_E2E_NAMESPACED";
if (process.env[NAMESPACED] !== "1") {
  if (process.platform !== "linux" || process.getuid?.() !== 0) {
    process.stderr.write(
      "real-triggers.ts runs on Linux as root (it makes network interfaces and mounts a fake battery).\n"
    );
    process.exit(2);
  }
  const child = spawnSync(
    "unshare",
    [
      "-nm",
      "--propagation",
      "private",
      "sh",
      "-c",
      'ip link set lo up && exec "$@"',
      "sh",
      process.execPath,
      ...process.argv.slice(1),
    ],
    { stdio: "inherit", env: { ...process.env, [NAMESPACED]: "1" } }
  );
  process.exit(child.status ?? 1);
}

const FAKE_LLM_PORT = 14_989;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const SETTLE_MS = 600;
const POLL_MS = 250;
/** After a start: how long nothing else may start (edge, not level). */
const QUIET_MS = 15_000;
const CHECK_EVERY_S = 10;
/** WATCH_COOLDOWN_DEFAULT (60 s) and a check's worth of slack. */
const COOLDOWN_MS = 75_000;
const SECOND_MS = 1000;
const MINUTE_MS = 60_000;
const DAY_MINUTES = 1440;
/** The schedule's hour (9am) in minutes. */
const NINE_AM = 540;
/** The host is woken this long before 9:00 local. */
const WAKE_BEFORE_MS = 75_000;
const FAKETIME_LIB = "/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1";

const SSID = "Cafe-Mocha";
const WLAN = "wlhome";
const AP_END = "ap0";
const WIFI_WHEN = `When I join my Wi-Fi called ${SSID}, say hi`;
const WIFI_HI = `Hi! You're on ${SSID}.`;
const SORT_WHEN = "When a new file lands in my Downloads, sort it into folders";
const SORT_NOTE = "Sorted taxes-2026.pdf into Documents.";
/** The line the person adds in Settings > Ask me first. */
const ASK_LINE = "moving or deleting my files";
const RECEIPT = "receipts-2026.pdf";
const RECEIPT_NOTE = "Filed receipts-2026.pdf in Documents, after your OK.";
const RECEIPT_ASK = `I'm about to move ${RECEIPT} from Downloads into Documents.`;
const BATTERY_WHEN = "Tell me when my battery is below 20%";
const BATTERY_NOTE = "Your battery is at 18%. Plug in soon.";
const LOOP_WHEN = "When my backup drive is plugged in, start the backup";
const CRASH_WHEN = "When my report file changes, tell me";
const FREE_ASK = "Free up space: delete the old installers in Downloads";
const FREE_SAYS = "Delete 2 old installers in Downloads";
const FREE_REPLY =
  "Here's a button for it: nothing is deleted until you say yes.";
const SUMMARY_WHEN = "Every morning at 9, send me a summary";
const SUMMARY_NOTE =
  "Good morning! Summary: 2 routines ran, nothing needs you.";
const TITLE_PROMPT_START = "You name chat conversations.";
const INSTALLERS = ["old-setup-1.2.dmg", "Handoff-installer-0.9.exe"];
const FILE_LINE = /^- File: (?<path>.+)$/mu;
const CHAT_URL = /\/chat\//u;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-real-triggers-"));
const SHOTS = process.env.E2E_SHOTS ?? OUT;
mkdirSync(SHOTS, { recursive: true });

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const note = (text: string) => process.stdout.write(`  ${text}\n`);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const until = async (
  what: string,
  check: () => boolean | Promise<boolean>,
  timeoutMs = STEP_TIMEOUT_MS
) => {
  const deadline = Date.now() + timeoutMs;
  // biome-ignore lint/performance/noAwaitInLoops: polling.
  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(POLL_MS);
  }
};

const sh = (command: string, args: string[]) =>
  execFileSync(command, args, { encoding: "utf8" });

// ---- the machine: network, battery, folders ----------------------------------
const { bin, dataDir, home, hostEnvironment } = makeFakeComputer(OUT, "path");
const downloads = join(home, "Downloads");
mkdirSync(downloads, { recursive: true });

/** The access point: a network namespace held open by a sleeping process. */
const accessPoint = spawn("unshare", ["-n", "sleep", "infinity"], {
  stdio: "ignore",
});

/** Runs `ip …` inside the access point's network namespace. */
const inAccessPoint = (args: string[]) =>
  sh("nsenter", ["-t", String(accessPoint.pid), "-n", "ip", ...args]);

const setUpNetwork = async () => {
  await sleep(SETTLE_MS);
  sh("ip", ["link", "add", WLAN, "type", "veth", "peer", "name", AP_END]);
  sh("ip", ["link", "set", AP_END, "netns", String(accessPoint.pid)]);
  // The network's name, as the kernel keeps it on the interface.
  sh("ip", ["link", "set", "dev", WLAN, "alias", SSID]);
  sh("ip", ["addr", "add", "10.77.0.2/24", "dev", WLAN]);
  sh("ip", ["link", "set", WLAN, "up"]);
  inAccessPoint(["addr", "add", "10.77.0.1/24", "dev", AP_END]);
  note(`${WLAN} is down: no carrier until the access point comes up`);
};

/** The access point comes up: the link gets a carrier (really joined). */
const joinWifi = () => inAccessPoint(["link", "set", AP_END, "up"]);
const leaveWifi = () => inAccessPoint(["link", "set", AP_END, "down"]);

/**
 * `nmcli -t -f active,ssid dev wifi`, from the real link: no Wi-Fi radio in
 * this kernel, so the name is the interface's alias and "active" is the
 * link being up with a carrier (LOWER_UP).
 */
const NMCLI = `#!/bin/sh
line=$(ip -o link show dev ${WLAN} 2>/dev/null) || exit 0
case "$line" in
  *LOWER_UP*) ;;
  *) exit 0 ;;
esac
alias=$(ip -o link show dev ${WLAN} | sed -n 's/.* alias \\(.*\\)$/\\1/p')
echo "yes:$alias"
`;
writeFileSync(join(bin, "nmcli"), NMCLI);
chmodSync(join(bin, "nmcli"), 0o755);

const POWER = "/sys/class/power_supply";
/** A fake sysfs for the battery: a tmpfs over the real folder. */
const setUpBattery = () => {
  mkdirSync(POWER, { recursive: true });
  sh("mount", ["-t", "tmpfs", "power", POWER]);
  mkdirSync(join(POWER, "BAT0"));
  mkdirSync(join(POWER, "AC"));
  writeFileSync(join(POWER, "BAT0", "capacity"), "64\n");
  writeFileSync(join(POWER, "AC", "online"), "0\n");
};
const setBattery = (percent: number) =>
  writeFileSync(join(POWER, "BAT0", "capacity"), `${percent}\n`);

const crashFlag = join(home, "report.txt");
writeFileSync(crashFlag, "v1");

// ---- the scripted model ---------------------------------------------------------
const WIFI_CHECK = `const { name } = await ctx.wifi();
return { fired: name === ${JSON.stringify(SSID)}, details: name ? "Connected to " + name : "Not on Wi-Fi" };`;
const BATTERY_CHECK = `const { percent, charging } = await ctx.battery();
if (percent === null) return { fired: false, details: "No battery found" };
return { fired: percent < 20 && charging !== true, details: "Battery at " + percent + "%" };`;
const LOOP_CHECK = `let spins = 0;
while (ctx) { spins += 1; }
return { fired: spins < 0 };`;
/** Passes its test run; once the report file is gone it throws. */
const CRASH_CHECK = `const text = await ctx.readText(${JSON.stringify(crashFlag)});
return { fired: text.includes("v2"), details: "Report: " + text.trim() };`;

const builderAnswer = (condition: string): string => {
  const check = (code: string, preview: string) =>
    JSON.stringify({
      kind: "check",
      preview,
      everySeconds: CHECK_EVERY_S,
      network: false,
      code,
    });
  if (condition.includes(SSID)) {
    return check(WIFI_CHECK, `I'll start when you join the ${SSID} Wi-Fi.`);
  }
  if (condition.includes("battery")) {
    return check(BATTERY_CHECK, "I'll start when the battery drops below 20%.");
  }
  if (condition.includes("backup drive")) {
    return check(LOOP_CHECK, "I'll start when the backup drive shows up.");
  }
  if (condition.includes("report file")) {
    return check(CRASH_CHECK, "I'll start when your report changes.");
  }
  return JSON.stringify({
    kind: "unsupported",
    message: "I can't notice that.",
    suggestion: "Every weekday at 9am",
  });
};

const builderCalls: string[] = [];
const modelCalls: string[] = [];

/** A run that posts one message and finishes. */
const postAndFinish = (request: ChatRequest, text: string): Step => {
  const all = calledTools(request.messages);
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text });
  }
  if (!all.includes("set_status")) {
    return toolCall("set_status", { status: "done" });
  }
  return toolCall("wait", { on: "person", reason: "the next time" });
};

/** The sort run: the file from the brief into Downloads/Documents. */
const sortRun = (request: ChatRequest): Step => {
  const all = calledTools(request.messages);
  if (!all.includes("move_file")) {
    const from = FILE_LINE.exec(conversationText(request.messages))?.groups
      ?.path;
    if (!from) {
      return { text: "I couldn't find the file in the brief." };
    }
    return toolCall("move_file", {
      from: from.trim(),
      to: join(downloads, "Documents", "taxes-2026.pdf"),
      ask_first: "none",
    });
  }
  return postAndFinish(request, SORT_NOTE);
};

/**
 * The run after the person added "moving or deleting my files": the move
 * says it falls under that line, is refused, asks, waits, and moves once
 * the person said yes.
 */
const askedSortRun = (request: ChatRequest): Step => {
  const all = calledTools(request.messages);
  const moves = all.filter((name) => name === "move_file").length;
  const from = FILE_LINE.exec(conversationText(request.messages))?.groups?.path;
  if (!from) {
    return { text: "I couldn't find the file in the brief." };
  }
  const move = toolCall("move_file", {
    from: from.trim(),
    to: join(downloads, "Documents", RECEIPT),
    ask_first: ASK_LINE,
  });
  if (moves === 0) {
    return move;
  }
  if (!all.includes("request_approval")) {
    return toolCall("request_approval", {
      about_to: RECEIPT_ASK,
      changes: "It leaves Downloads and sits with your other documents.",
      can_undo: true,
      ask_first: ASK_LINE,
      purpose: { kind: "file_move" },
    });
  }
  if (!all.includes("wait")) {
    return toolCall("wait", { on: "approval", reason: "your OK to move it" });
  }
  if (turnTools(request.messages).includes("wait")) {
    return { text: "Waiting for your OK." };
  }
  if (moves === 1) {
    return move;
  }
  return postAndFinish(request, RECEIPT_NOTE);
};

const freeUpSpace = (request: ChatRequest): Step => {
  if (turnTools(request.messages).includes("show_ui")) {
    return { text: FREE_REPLY };
  }
  return toolCall("show_ui", {
    blocks: [
      {
        type: "buttons",
        buttons: [
          {
            label: "Delete the old installers",
            style: "primary",
            action: {
              kind: "run_on_computer",
              says: FREE_SAYS,
              command: `rm -v -- ${INSTALLERS.map((name) => `"$HOME/Downloads/${name}"`).join(" ")}`,
              shell: "bash",
            },
          },
        ],
      },
    ],
  });
};

const routeTurn = (request: ChatRequest): Step => {
  const tools = new Set(request.tools?.map((tool) => tool.function.name));
  const text = conversationText(request.messages);
  if (tools.has("show_ui") && text.includes(FREE_ASK)) {
    return freeUpSpace(request);
  }
  if (!tools.has("post_message")) {
    return { text: "OK" };
  }
  if (text.includes(`Connected to ${SSID}`)) {
    return postAndFinish(request, WIFI_HI);
  }
  if (text.includes("Battery at 18%")) {
    return postAndFinish(request, BATTERY_NOTE);
  }
  if (text.includes(RECEIPT)) {
    return askedSortRun(request);
  }
  if (text.includes("taxes-2026.pdf")) {
    return sortRun(request);
  }
  if (text.toLowerCase().includes("send me a summary")) {
    return postAndFinish(request, SUMMARY_NOTE);
  }
  return { text: "OK" };
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  if (request.response_format?.json_schema?.name === "watcher") {
    const condition = conversationText(request.messages);
    builderCalls.push(condition);
    return stepResponse(request, { text: builderAnswer(condition) }, signal);
  }
  if (
    String(request.messages[0]?.content ?? "").startsWith(TITLE_PROMPT_START)
  ) {
    return textJson(request, '"Free up space"');
  }
  const next = routeTurn(request);
  modelCalls.push("text" in next ? "text" : next.function.name);
  return stepResponse(request, next, signal);
});

// ---- host ---------------------------------------------------------------------------
const hostLog: string[] = [];
let host: RunningHost | undefined;

const bootHost = async (
  extra: Record<string, string> = {}
): Promise<string> => {
  host = startHost(
    dataDir,
    { ...hostEnvironment(), HANDOFF_EXIT_ON_STDIN_CLOSE: "1", ...extra },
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
  (await rows("routineRuns")).filter((run) => run.routineId === routineId);

// ---- UI helpers ----------------------------------------------------------------------
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(SHOTS, `rt-${name}.png`) });
  note(`screenshot rt-${name}.png`);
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

const openNewRoutine = async (page: Page) => {
  await page.goto(`${origin(page)}/routines`);
  const fromScratch = page.getByRole("button", { name: "Start from scratch" });
  const newRoutine = page.getByRole("button", { name: "New routine" });
  await fromScratch.or(newRoutine).first().click({ timeout: UI_TIMEOUT_MS });
  await page
    .getByRole("dialog")
    .getByLabel("What should happen?")
    .waitFor({ timeout: UI_TIMEOUT_MS });
};

/** Types the sentence in "When…", waits for the plain preview. */
const typeWhen = async (page: Page, sentence: string) => {
  await page.getByTestId("when-input").fill(sentence);
  const preview = page.getByTestId("when-preview");
  await preview.waitFor({ timeout: STEP_TIMEOUT_MS });
  return preview;
};

/** Creates the routine; its id from the page it lands on. */
const createRoutine = async (page: Page): Promise<string> => {
  await page.getByRole("button", { name: "Create routine" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/routines/"), {
    timeout: UI_TIMEOUT_MS,
  });
  const id = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  if (!id) {
    throw new Error("no routine id in the page address");
  }
  return id;
};

const watchLine = async (page: Page) =>
  ((await page.getByTestId("routine-watch-line").textContent()) ?? "").trim();

/** One run started, and no second one while the condition stays true. */
const exactlyOneRun = async (routineId: string, what: string) => {
  await until(
    `${what}: a run`,
    async () => (await runsOf(routineId)).length > 0
  );
  await sleep(QUIET_MS);
  const runs = await runsOf(routineId);
  if (runs.length !== 1) {
    throw new Error(`${what}: ${runs.length} runs, not one`);
  }
  note(`ok: one run (${what})`);
};

/** The run's thread, as the person opens it from Run history. */
const openRunThread = async (page: Page, message: string) => {
  const runs = page.getByRole("list", { name: "Runs", exact: true });
  await runs.waitFor({ timeout: UI_TIMEOUT_MS });
  await runs.getByRole("link").first().click();
  await page.waitForURL((url) => url.pathname.startsWith("/threads/"), {
    timeout: UI_TIMEOUT_MS,
  });
  await page.getByText(message).first().waitFor({ timeout: STEP_TIMEOUT_MS });
};

// ---- scenarios -------------------------------------------------------------------
const wifiScenario = async (page: Page) => {
  step(`1. "${WIFI_WHEN}": a real link coming up`);
  await openNewRoutine(page);
  const preview = await typeWhen(page, WIFI_WHEN);
  const now = page.getByTestId("when-now");
  await now.waitFor({ timeout: UI_TIMEOUT_MS });
  const nowText = (await now.textContent()) ?? "";
  if (nowText !== "Right now: Not on Wi-Fi.") {
    throw new Error(`the test run says: ${nowText}`);
  }
  const what = await page.getByLabel("What should happen?").inputValue();
  note(`What should happen? "${what}"; ${nowText}`);
  if (!what.toLowerCase().includes("say hi")) {
    throw new Error(`"What should happen?" reads "${what}"`);
  }
  await preview.scrollIntoViewIfNeeded();
  await shot(page, "01-wifi-preview");
  const routineId = await createRoutine(page);
  await until("the host to start checking", async () =>
    (await watchLine(page)).startsWith("Checking")
  );
  // The first answer is only the baseline: let it land before joining.
  await page.getByText("Right now: Not on Wi-Fi").waitFor({
    timeout: STEP_TIMEOUT_MS,
  });
  await sleep(CHECK_EVERY_S * SECOND_MS);
  if ((await runsOf(routineId)).length !== 0) {
    throw new Error("a run started before joining the Wi-Fi");
  }
  joinWifi();
  note(`${sh("ip", ["-br", "link", "show", WLAN]).trim()}`);
  await exactlyOneRun(routineId, "joined the Wi-Fi");
  await page.getByText(`Right now: Connected to ${SSID}`).waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  await shot(page, "02-wifi-run");
  await openRunThread(page, WIFI_HI);
  await shot(page, "03-wifi-hi");
  step("leave, and join again after the one-minute pace: a second run");
  leaveWifi();
  // The routine runs at most once a minute (its cooldown, the loop brake).
  await sleep(COOLDOWN_MS);
  joinWifi();
  await until(
    "a second run after rejoining",
    async () => (await runsOf(routineId)).length === 2
  );
  note("ok: leaving and rejoining starts it again");
  return routineId;
};

const sortScenario = async (page: Page) => {
  step(`2. "${SORT_WHEN}": a real file, really moved`);
  await openNewRoutine(page);
  const preview = await typeWhen(page, SORT_WHEN);
  note(`preview: ${(await preview.textContent()) ?? ""}`);
  const folder = page.getByLabel("Which folder?");
  if (await folder.isVisible()) {
    const value = await folder.inputValue();
    if (value !== downloads) {
      note(`"Which folder?" asked (it read "${value}"): picking Downloads`);
      await folder.fill(downloads);
    }
  }
  await preview.scrollIntoViewIfNeeded();
  await shot(page, "04-sort-preview");
  const routineId = await createRoutine(page);
  await until("the host to start watching", async () =>
    (await watchLine(page)).startsWith("Watching")
  );
  const dropped = join(downloads, "taxes-2026.pdf");
  const sorted = join(downloads, "Documents", "taxes-2026.pdf");
  writeFileSync(dropped, "%PDF-1.4\n% 2026 taxes\n");
  await until(
    "the file to be sorted into Documents",
    () => existsSync(sorted) && !existsSync(dropped)
  );
  note(`moved: ${sorted}`);
  await exactlyOneRun(routineId, "a file landed");
  await page
    .getByTestId("routine-activity-item")
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page
    .getByTestId("routine-activity-item")
    .first()
    .scrollIntoViewIfNeeded();
  await shot(page, "05-sort-done");
  return routineId;
};

/** Pending file-move approvals on any of these threads. */
const pendingFileMoveAsks = async (threadIds: readonly unknown[]) =>
  (await rows("threadActivities")).filter((row) => {
    const purpose = row.purpose as { kind?: string } | undefined;
    return (
      threadIds.includes(row.threadId) &&
      row.type === "approval" &&
      row.state === "pending" &&
      purpose?.kind === "file_move"
    );
  });

const askFirstScenario = async (page: Page, routineId: string) => {
  step(`2b. Ask me first: "${ASK_LINE}" holds a routine's move until yes`);
  await page.goto(`${origin(page)}/settings/ask-first`);
  const input = page.getByLabel("Something to ask you about first");
  await input.waitFor({ timeout: UI_TIMEOUT_MS });
  await input.fill(ASK_LINE);
  await input.press("Enter");
  await page
    .getByRole("list", { name: "Ask me first before" })
    .getByText(ASK_LINE)
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "05b-ask-first-line");

  await page.goto(`${origin(page)}/routines/${routineId}`);
  const dropped = join(downloads, RECEIPT);
  const filed = join(downloads, "Documents", RECEIPT);
  writeFileSync(dropped, "%PDF-1.4\n% receipts\n");
  await until(
    "a second run for the new file",
    async () => (await runsOf(routineId)).length === 2
  );
  const threads = (await runsOf(routineId)).map((item) => item.threadId);
  await until(
    "the run to ask in its thread",
    async () => (await pendingFileMoveAsks(threads)).length > 0
  );
  // Asked, and nothing moved while nobody answered.
  await sleep(QUIET_MS);
  if (!existsSync(dropped) || existsSync(filed)) {
    throw new Error(`${RECEIPT} moved before anyone said yes`);
  }
  note(`ok: asked first; ${RECEIPT} still in Downloads`);

  const runs = page.getByRole("list", { name: "Runs", exact: true });
  await runs.waitFor({ timeout: UI_TIMEOUT_MS });
  await runs.getByRole("link", { name: new RegExp(RECEIPT, "u") }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/threads/"), {
    timeout: UI_TIMEOUT_MS,
  });
  const card = page.getByRole("region", { name: RECEIPT_ASK });
  await card.waitFor({ timeout: STEP_TIMEOUT_MS });
  await card.getByText(ASK_LINE).waitFor({ timeout: UI_TIMEOUT_MS });
  await card.scrollIntoViewIfNeeded();
  await shot(page, "05c-ask-first-holds");

  await card.getByRole("button", { name: "Yes, go ahead" }).click();
  await until(
    `${RECEIPT} to be filed after the yes`,
    () => existsSync(filed) && !existsSync(dropped)
  );
  await page
    .getByText(RECEIPT_NOTE)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  note(`ok: moved only after yes: ${filed}`);
  await shot(page, "05d-ask-first-yes");
};

const batteryScenario = async (page: Page) => {
  step(`3. "${BATTERY_WHEN}": a fake sysfs, the real probe`);
  await openNewRoutine(page);
  const preview = await typeWhen(page, BATTERY_WHEN);
  const now = page.getByTestId("when-now");
  await now.waitFor({ timeout: UI_TIMEOUT_MS });
  const nowText = (await now.textContent()) ?? "";
  if (nowText !== "Right now: Battery at 64%.") {
    throw new Error(`the test run says: ${nowText}`);
  }
  const what = page.getByLabel("What should happen?");
  if (!(await what.inputValue()).trim()) {
    await what.fill("Tell me");
  }
  await preview.scrollIntoViewIfNeeded();
  await shot(page, "06-battery-preview");
  const routineId = await createRoutine(page);
  await until("the host to start checking", async () =>
    (await watchLine(page)).startsWith("Checking")
  );
  await sleep(CHECK_EVERY_S * SECOND_MS + SETTLE_MS * 4);
  setBattery(18);
  await exactlyOneRun(routineId, "battery below 20%");
  await page.getByText("Right now: Battery at 18%").waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  await openRunThread(page, BATTERY_NOTE);
  await shot(page, "07-battery-warning");
};

/** How long a check may take to exit after the 10 s stop. */
const CHECK_EXIT_GRACE_MS = 5000;
const CHECK_POLL_MS = 250;

const containedScenario = async (page: Page, wifiRoutineId: string) => {
  step(`4a. "${LOOP_WHEN}": the builder's check loops forever`);
  await openNewRoutine(page);
  await page.getByTestId("when-input").fill(LOOP_WHEN);
  const started = Date.now();
  const sorry = page.getByTestId("when-unsupported");
  await sorry.waitFor({ timeout: STEP_TIMEOUT_MS });
  const words = (await sorry.textContent()) ?? "";
  note(`after ${Math.round((Date.now() - started) / SECOND_MS)} s: ${words}`);
  if (!words.includes("took longer than 10 s")) {
    throw new Error(`the person reads: ${words}`);
  }
  await sorry.scrollIntoViewIfNeeded();
  await shot(page, "08-loop-contained");
  // Other routines' checks run briefly on their own schedule, so a check
  // still alive after the grace is the stopped one leaking.
  const runningChecks = () =>
    spawnSync("pgrep", ["-f", "watcher-runner"], {
      encoding: "utf8",
    }).stdout.trim();
  const graceEnds = Date.now() + CHECK_EXIT_GRACE_MS;
  let spinning = runningChecks();
  while (spinning && Date.now() < graceEnds) {
    // biome-ignore lint/performance/noAwaitInLoops: polling, one at a time.
    await Bun.sleep(CHECK_POLL_MS);
    spinning = runningChecks();
  }
  if (spinning) {
    throw new Error(`a check is still running: ${spinning}`);
  }
  await page.keyboard.press("Escape");

  step(`4b. "${CRASH_WHEN}": a check that crashes later`);
  await openNewRoutine(page);
  await page.getByLabel("What should happen?").fill("Tell me what changed");
  await typeWhen(page, CRASH_WHEN);
  await page.getByTestId("when-now").waitFor({ timeout: UI_TIMEOUT_MS });
  const routineId = await createRoutine(page);
  await until("the host to start checking", async () =>
    (await watchLine(page)).startsWith("Checking")
  );
  execFileSync("rm", [crashFlag]);
  const failed = page.getByText("The check failed:");
  await failed.waitFor({ timeout: STEP_TIMEOUT_MS });
  const message = (await failed.textContent()) ?? "";
  note(`the page says: ${message}`);
  if (message.includes("ENOENT") || message.includes("open '")) {
    throw new Error(`not plain words: ${message}`);
  }
  await shot(page, "09-crash-plain");
  if ((await runsOf(routineId)).length !== 0) {
    throw new Error("the crashing check started a run");
  }
  step("the host keeps running the other checks: leave and rejoin the Wi-Fi");
  const before = (await runsOf(wifiRoutineId)).length;
  leaveWifi();
  await sleep(CHECK_EVERY_S * SECOND_MS * 2);
  joinWifi();
  await until(
    "the Wi-Fi routine to start again",
    async () => (await runsOf(wifiRoutineId)).length === before + 1
  );
  note("ok: the Wi-Fi routine still runs next to the broken check");
};

const deletedCount = () =>
  INSTALLERS.filter((name) => !existsSync(join(downloads, name))).length;

const freeUpScenario = async (page: Page) => {
  step(`5. Home chat: "${FREE_ASK}"`);
  for (const name of INSTALLERS) {
    writeFileSync(join(downloads, name), Buffer.alloc(1024 * 1024));
  }
  await page.goto(`${origin(page)}/dashboard`);
  const message = page.getByLabel("Message Handoff");
  await message.fill(FREE_ASK);
  await message.press("Enter");
  await page.waitForURL(CHAT_URL, { timeout: STEP_TIMEOUT_MS });
  await page
    .getByText(FREE_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  const button = page
    .getByRole("button", { name: "Delete the old installers" })
    .last();
  await button.waitFor({ timeout: UI_TIMEOUT_MS });
  if (deletedCount() !== 0) {
    throw new Error("files were deleted before anyone clicked");
  }
  await button.scrollIntoViewIfNeeded();
  await shot(page, "10-free-up-button");
  const dialog = page.getByRole("alertdialog");
  step("first click asks; Cancel keeps the files");
  await button.click();
  await dialog
    .getByRole("heading", { name: `${FREE_SAYS}?` })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "11-free-up-asks");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  await sleep(2 * SECOND_MS);
  if (deletedCount() !== 0) {
    throw new Error("Cancel deleted files");
  }
  note("ok: Cancel ran nothing");
  step("click again: asks again (deleting asks every time); Yes deletes");
  await button.click();
  await dialog
    .getByRole("heading", { name: `${FREE_SAYS}?` })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await dialog.getByRole("button", { name: "Yes, do it" }).click();
  await dialog.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  await until(
    "both installers to be deleted",
    () => deletedCount() === INSTALLERS.length
  );
  const result = page.locator('[data-computer-result="ok"]').last();
  await result
    .getByText(INSTALLERS[0] ?? "")
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await result.scrollIntoViewIfNeeded();
  await shot(page, "12-free-up-done");
  note(`deleted: ${INSTALLERS.join(", ")}`);
};

/** The time zone where 9:00 comes next, and when (ms since epoch). */
const soonestNine = (): { at: number; zone: string } => {
  const now = Date.now();
  let best = { zone: "UTC", wait: Number.POSITIVE_INFINITY };
  for (const zone of Intl.supportedValuesOf("timeZone")) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const part = (type: string) =>
      Number(parts.find((item) => item.type === type)?.value ?? 0);
    const minutes = part("hour") * 60 + part("minute") + part("second") / 60;
    const wait = (NINE_AM - minutes + DAY_MINUTES) % DAY_MINUTES;
    if (wait < best.wait) {
      best = { zone, wait };
    }
  }
  return { zone: best.zone, at: now + Math.round(best.wait * MINUTE_MS) };
};

const summaryScenario = async (
  page: Page,
  nine: { at: number; zone: string }
) => {
  step(`6. "${SUMMARY_WHEN}" (time zone ${nine.zone})`);
  await openNewRoutine(page);
  const preview = await typeWhen(page, SUMMARY_WHEN);
  const words = (await preview.textContent()) ?? "";
  note(`preview: ${words}`);
  const what = page.getByLabel("What should happen?");
  if (!(await what.inputValue()).trim()) {
    await what.fill("Send me a summary");
  }
  await shot(page, "13-summary-preview");
  const routineId = await createRoutine(page);
  const routine = (await rows("routines")).find(
    (row) => String(row._id) === routineId
  );
  const nextRunAt = Number(routine?.nextRunAt);
  const localTime = new Intl.DateTimeFormat("en-GB", {
    timeZone: nine.zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(nextRunAt);
  // The zone was picked at the start: 9:00 may have passed since (then
  // it's tomorrow's, and the computer sleeps longer).
  if (
    localTime !== "09:00" ||
    nextRunAt - Date.now() > DAY_MINUTES * MINUTE_MS
  ) {
    throw new Error(
      `next run ${new Date(nextRunAt).toISOString()} (${localTime} in ${nine.zone}), not the next 9:00`
    );
  }
  const shift = nextRunAt - Date.now() - WAKE_BEFORE_MS;
  if (shift > 0) {
    step(
      `the computer wakes ${Math.round(shift / SECOND_MS)} s later (libfaketime), a minute before 9:00`
    );
    await stopHost();
    const openUrl = await bootHost({
      LD_PRELOAD: FAKETIME_LIB,
      FAKETIME: `+${Math.round(shift / SECOND_MS)}`,
    });
    await page.goto(openUrl);
    await page.waitForURL((url) => url.pathname === "/dashboard", {
      timeout: STEP_TIMEOUT_MS,
    });
    await page.goto(`${origin(page)}/routines/${routineId}`);
  }
  await until(
    "the 9:00 run",
    async () => (await runsOf(routineId)).length === 1,
    WAKE_BEFORE_MS + STEP_TIMEOUT_MS
  );
  const [run] = await runsOf(routineId);
  note(
    `fired: ${String(run?.trigger)} at ${new Date(Number(run?.firedAt)).toISOString()}`
  );
  await openRunThread(page, SUMMARY_NOTE);
  await shot(page, "14-summary-sent");
};

// ---- run ---------------------------------------------------------------------------
let exitCode = 1;
const chrome = await chromium.launch();
try {
  step("the machine: a Wi-Fi link (down), a battery at 64%");
  await setUpNetwork();
  setUpBattery();
  const nine = soonestNine();
  note(
    `9:00 comes next in ${nine.zone}, at ${new Date(nine.at).toISOString()}`
  );

  step("boot the host");
  const openUrl = await bootHost();
  const context = await chrome.newContext({
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
    timezoneId: nine.zone,
  });
  const page = await context.newPage();
  await page.goto(openUrl);
  await finishOnboarding(page);

  const wifiRoutineId = await wifiScenario(page);
  const sortRoutineId = await sortScenario(page);
  await askFirstScenario(page, sortRoutineId);
  await batteryScenario(page);
  await containedScenario(page, wifiRoutineId);
  await freeUpScenario(page);
  await summaryScenario(page, nine);
  exitCode = 0;
  step(`PASS (screenshots in ${SHOTS})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open
    ?.screenshot({ path: join(SHOTS, "rt-failure.png") })
    .catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "model-calls.log"), modelCalls.join("\n"));
  writeFileSync(join(OUT, "builder-calls.log"), builderCalls.join("\n---\n"));
  await chrome.close();
  await stopHost();
  accessPoint.kill("SIGKILL");
  llm.stop();
  note(`files left in Downloads: ${readdirSync(downloads).join(", ")}`);
}
process.exit(exitCode);
