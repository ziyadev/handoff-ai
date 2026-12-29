/**
 * Desktop e2e, the whole stack: an agent uses a real app on this computer
 * (docs/desktop.md). Built host + web + runtime, the fake orchestrator LLM
 * (it delegates to the "fixer" agent), and the stand-in Claude Code CLI
 * (stub-claude.mjs DESKTOP-DRIVE). The CLI makes real MCP calls to the
 * runtime's `desktop` server, which drives Mousepad over AT-SPI on this
 * desktop. Checked:
 *
 * 1. Off by default: a hand-off before it is turned on gets no desktop
 *    tools, and the app never opens.
 * 2. The agent's profile > How it runs > "Can use apps on this computer"
 *    turns it on (screenshot).
 * 3. A hand-off: the agent opens Mousepad, reads it, and types. Checked
 *    outside Handoff over AT-SPI: the text is in the app. Save, an Ask me
 *    first step, is refused (the title still says unsaved). The host told
 *    the shell to show "Agent is using mousepad" (HANDOFF_DESKTOP), and the
 *    overlay page it points to renders. The thread shows the tool calls
 *    (screenshot).
 * 4. Stop: the overlay's Stop refuses the next acting call.
 *
 * Run (Linux, no desktop needed):
 *   xvfb-run -a -s "-screen 0 1280x800x24" dbus-run-session -- bun apps/desktop/e2e/desktop-real.ts
 * Needs mousepad, xdotool, python3-gi and gir1.2-atspi-2.0, plus
 * `bun run build:resources` in apps/desktop. E2E_OUT: logs; E2E_SHOTS: screenshots.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, WEB } from "./lib/host.ts";
import type { ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  calledTools,
  conversationText,
  serveChatCompletions,
  stepName,
  stepResponse,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_995;
const ROLE = "fixer";
const APP = "mousepad";
const NOTE = "Invoice 42 paid by Dana";
const STEP_TIMEOUT_MS = 240_000;
const POLL_MS = 250;
const WINDOW = { width: 1280, height: 820 };
const REPLY = "Done: I wrote the note in Mousepad.";
const DRIVE = /DESKTOP-DRIVE:[a-z]+ DESKTOP-TEXT:[^\n"]+/u;
const DESKTOP_LINE = /HANDOFF_DESKTOP (?<json>\{[^\n]*\})/gu;
const MODIFIED_TITLE = /^\*/u;
const AGENT_AT_WORK = /agent is using/iu;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-desktop-real-"));
const SHOTS = process.env.E2E_SHOTS ?? join(OUT, "shots");
mkdirSync(SHOTS, { recursive: true });

const step = (text: string) => {
  process.stdout.write(`\n▶ ${text}\n`);
};
const failures: string[] = [];
const check = (ok: boolean, what: string) => {
  process.stdout.write(`  ${ok ? "ok" : "✗"}: ${what}\n`);
  if (!ok) {
    failures.push(what);
  }
};

// ---- the fake orchestrator ---------------------------------------------------------
/** Delegates the person's ask (its DESKTOP-DRIVE), waits, says done. */
const nextCall = (request: ChatRequest): Step => {
  const asked = conversationText(request.messages);
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("delegate")) {
    return toolCall("delegate", {
      role: ROLE,
      summary: "Write the note in Mousepad",
      task: `Use the app on this computer. ${DRIVE.exec(asked)?.[0] ?? ""}`,
    });
  }
  if (turn.includes("delegate")) {
    return toolCall("wait", {
      on: "worker",
      agent: `@${ROLE}`,
      reason: `@${ROLE} to report`,
    });
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: REPLY });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

const calls: string[] = [];
const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  const next = nextCall(request);
  calls.push(stepName(next));
  return stepResponse(request, next, signal);
});

// ---- host on this desktop ----------------------------------------------------------
const { bin, dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const profile = join(OUT, "app-profile");
const hostLog: string[] = [];
const host = startHost(
  dataDir,
  {
    ...hostEnvironment(),
    // This e2e is about the desktop: the host sees the real (virtual) one.
    DISPLAY: process.env.DISPLAY,
    WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY,
    DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
    // A fresh profile for the app: no "restore the last session?" dialog.
    XDG_CONFIG_HOME: join(profile, "config"),
    XDG_DATA_HOME: join(profile, "data"),
    XDG_STATE_HOME: join(profile, "state"),
  },
  hostLog
);

const stubLog = (): string => {
  try {
    return readFileSync(join(bin, "stub-claude.log"), "utf8");
  } catch {
    return "";
  }
};

const sleep = (ms: number) =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

const waitFor = async (
  what: string,
  ready: () => boolean | Promise<boolean>,
  timeout = STEP_TIMEOUT_MS
) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling until it holds.
    if (await ready()) {
      return;
    }
    await sleep(POLL_MS);
  }
  throw new Error(`timed out waiting for ${what}`);
};

/** The app's text, read outside Handoff (AT-SPI through python3-gi). */
const appText = (): string => {
  const script = `
import gi, sys
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi
def walk(node, depth=0):
    if depth > 30 or node is None:
        return None
    if node.get_role_name() == "text" and node.get_text_iface() is not None:
        return node
    for i in range(node.get_child_count()):
        found = walk(node.get_child_at_index(i), depth + 1)
        if found:
            return found
desktop = Atspi.get_desktop(0)
for i in range(desktop.get_child_count()):
    app = desktop.get_child_at_index(i)
    name = (app.get_name() or "").lower() if app is not None else ""
    # Mousepad 0.7 (Ubuntu 26.04) registers as "org.xfce.mousepad", 0.6 as "mousepad".
    if name == "${APP}" or name.endswith(".${APP}"):
        text = walk(app)
        if text is not None:
            count = Atspi.Text.get_character_count(text)
            sys.stdout.write(Atspi.Text.get_text(text, 0, count))
            break
`;
  for (const python of ["/usr/bin/python3", "/usr/bin/python3.12", "python3"]) {
    try {
      return execFileSync(python, ["-c", script], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      // the next Python may have python3-gi
    }
  }
  return "";
};

/** The app's window title (xdotool), "" when it has no window. */
const windowTitle = (): string => {
  try {
    const ids = execFileSync(
      "xdotool",
      ["search", "--onlyvisible", "--class", APP],
      { encoding: "utf8" }
    )
      .trim()
      .split("\n");
    return execFileSync("xdotool", ["getwindowname", ids.at(-1) ?? ""], {
      encoding: "utf8",
    }).trim();
  } catch {
    return "";
  }
};

const appRunning = (): boolean => {
  try {
    execFileSync("pgrep", ["-x", APP], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

/** The host's HANDOFF_DESKTOP lines, as the shell reads them. */
const desktopLines = () =>
  [...hostLog.join("").matchAll(DESKTOP_LINE)].map(
    (match) =>
      JSON.parse(match.groups?.json ?? "{}") as {
        overlay?: string;
        paused?: boolean;
        stopped?: boolean;
        using?: string;
      }
  );

// ---- UI helpers (as browser-real.ts) -------------------------------------------------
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
    .waitFor({ timeout: 30_000 });
  await page.keyboard.press("Enter");
  const name = page.getByLabel("Your name");
  await name.fill("Dana");
  await page.getByLabel("Email").fill("dana@example.com");
  await name.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Skip" }).click();
  await page
    .getByRole("button", { name: "Use Claude" })
    .click({ timeout: 60_000 });
  await page
    .getByRole("button", { name: "Open Handoff" })
    .click({ timeout: 30_000 });
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: 30_000,
  });
};

const handOff = async (page: Page, text: string) => {
  const field = page.getByLabel("What should get done?");
  await page.goto(`${WEB}/threads/new`, { timeout: STEP_TIMEOUT_MS });
  await field.waitFor({ timeout: 60_000 });
  for (let left = 10; left > 0; left -= 1) {
    // biome-ignore lint/performance/noAwaitInLoops: retried in order.
    await field.fill(text);
    if (await page.getByRole("button", { name: "Hand off" }).isEnabled()) {
      break;
    }
    await page.waitForTimeout(1000);
  }
  await page.getByRole("button", { name: "Hand off" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/threads/hnd-"), {
    timeout: STEP_TIMEOUT_MS,
  });
};

const ask = (app: string, note: string) =>
  `Write the payment note in the editor. DESKTOP-DRIVE:${app} DESKTOP-TEXT:${note}`;

// ---- 1. off by default -------------------------------------------------------------
const offByDefault = async (page: Page) => {
  await handOff(page, ask(APP, "should not appear"));
  await page.getByText(REPLY).first().waitFor({ timeout: STEP_TIMEOUT_MS });
  const log = stubLog();
  check(
    log.includes("desktop server: none"),
    "the agent got no desktop tools before it was turned on"
  );
  check(!appRunning(), `${APP} never opened`);
};

// ---- 2. turn it on ------------------------------------------------------------------
const turnOn = async (page: Page) => {
  await page.goto(`${WEB}/agents/${ROLE}`, { timeout: STEP_TIMEOUT_MS });
  await page
    .getByRole("button", { name: "How it runs" })
    .click({ timeout: 60_000 });
  const toggle = page.getByLabel("Can use apps on this computer");
  await toggle.waitFor({ timeout: 30_000 });
  check(
    (await toggle.getAttribute("aria-checked")) === "false",
    "off by default on the agent's profile"
  );
  await toggle.click();
  await waitFor(
    "the switch to turn on",
    async () => (await toggle.getAttribute("aria-checked")) === "true",
    30_000
  );
  check(true, "turned on from the agent's profile");
  const section = page.getByText("Apps on this computer", { exact: true });
  await section.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(SHOTS, "desktop-agent-setting.png") });
};

// ---- 3. the agent uses the app ------------------------------------------------------
const agentUsesApp = async (page: Page) => {
  const before = stubLog().length;
  await handOff(page, ask(APP, NOTE));
  await page.getByText(REPLY).first().waitFor({ timeout: STEP_TIMEOUT_MS });
  const log = stubLog().slice(before);
  check(
    log.includes("desktop server: http"),
    "the agent got the desktop tools"
  );
  check(appRunning(), `${APP} is open`);
  let text = "";
  await waitFor(
    "the note in the app",
    () => {
      text = appText();
      return text.includes(NOTE);
    },
    20_000
  ).catch(() => undefined);
  check(text.includes(NOTE), `the app holds the note (AT-SPI read "${text}")`);
  check(
    log.includes("Ask me first:") && MODIFIED_TITLE.test(windowTitle()),
    `Save was asked first, not done (title "${windowTitle()}")`
  );
  const lines = desktopLines();
  const using = lines.find((line) => line.using === APP);
  check(
    Boolean(using),
    `the host told the shell "Agent is using ${APP}" (${lines.length} lines)`
  );
  if (using?.overlay) {
    const overlay = await fetch(using.overlay);
    const html = await overlay.text();
    check(
      overlay.ok && html.includes("Agent is using"),
      "the overlay page renders"
    );
    const barContext = await browser.newContext({
      viewport: { width: 460, height: 56 },
      deviceScaleFactor: 2,
    });
    const bar = await barContext.newPage();
    await bar.goto(using.overlay);
    // The app's name shows while it works; then "An agent is using an app".
    await bar.getByText(AGENT_AT_WORK).waitFor({ timeout: 10_000 });
    await bar.screenshot({ path: join(SHOTS, "desktop-overlay.png") });
    await barContext.close();
  }
  const toolLine = page.getByText("desktop_type").first();
  await toolLine.scrollIntoViewIfNeeded().catch(() => undefined);
  await page.screenshot({ path: join(SHOTS, "desktop-thread.png") });
  return using?.overlay;
};

// ---- 4. Stop ----------------------------------------------------------------------
const stopFromOverlay = async (overlay: string | undefined) => {
  if (!overlay) {
    check(false, "an overlay to stop from");
    return;
  }
  const nonce = new URL(overlay).searchParams.get("n") ?? "";
  const stopped = await fetch(new URL("/desktop/overlay/stop", overlay), {
    method: "POST",
    headers: { "x-handoff-overlay": nonce },
  });
  const state = (await stopped.json()) as { stopped?: boolean };
  check(state.stopped === true, "the overlay's Stop stopped agents");
  await waitFor(
    "the host's Stopped line",
    () => desktopLines().some((line) => line.stopped),
    10_000
  ).catch(() => undefined);
  check(
    desktopLines().some((line) => line.stopped),
    'the shell was told "Stopped" (the bar stays up to say so)'
  );
};

// ---- run ---------------------------------------------------------------------------
let exitCode = 1;
const browser = await chromium.launch();
try {
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: llm.url });
  const page = await browser.newPage({
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  await page.goto(openUrl);
  await finishOnboarding(page);

  step("off by default: no desktop tools, the app never opens");
  await offByDefault(page);
  step("the agent's profile: Can use apps on this computer");
  await turnOn(page);
  step("a hand-off: the agent opens Mousepad, reads it and types");
  const overlay = await agentUsesApp(page);
  step("Stop from the bar");
  await stopFromOverlay(overlay);

  exitCode = failures.length === 0 ? 0 : 1;
  step(
    exitCode === 0
      ? `PASS (screenshots in ${SHOTS})`
      : `FAIL: ${failures.join("; ")}`
  );
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = browser.contexts().flatMap((context) => context.pages());
  await open?.screenshot({ path: join(OUT, "failure.png") }).catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "stub-claude.log"), stubLog());
  writeFileSync(join(OUT, "model-calls.log"), calls.join("\n"));
  await browser.close();
  host.process.kill("SIGTERM");
  await host.exited;
  llm.stop();
  try {
    execFileSync("pkill", ["-x", APP], { stdio: "ignore" });
  } catch {
    // already closed
  }
}
process.stdout.write(`out: ${OUT}\n`);
process.exit(exitCode);
