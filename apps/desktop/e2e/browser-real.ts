/**
 * Desktop e2e: an agent really drives the Handoff browser (docs/browser.md).
 * The built host on a fake computer, a scripted orchestrator, and the
 * stand-in `claude` (stub-claude.mjs `BROWSER-DRIVE`) making real MCP calls
 * to the runtime's `browser` server: the bundled Playwright MCP, attached
 * over CDP to the Chrome window Handoff opened. Nothing about the browser is
 * faked. Checked, in order:
 *
 * 1. Settings > Connections: "Not open: opens by itself when an agent needs
 *    it"; Open browser opens the Handoff start page (not about:blank) in the
 *    Handoff window, which says what the window is for and that it is
 *    connected; Settings then says "Ready: agents can use this browser".
 * 2. A thread: the agent opens the e2e's page in its own tab of that same
 *    window (the start page stays), types, clicks; mid-drive the start page
 *    says an agent is working and the agent's tab shows the banner. Its
 *    click on Post is stopped by Ask me first (the page never changes); the
 *    thread shows "used the browser · opened 127.0.0.1:…".
 * 3. Try it on the start page drives the window by itself.
 * 4. Sign-ins stay: a cookie the page set survives closing and reopening
 *    the window, and Try it drives the reopened window (the MCP server
 *    reconnects).
 * 5. With E2E_REAL_SITES=1 (needs the internet): the agent opens Instagram's
 *    sign-in page and types in it, searches Google and opens a news site,
 *    each shown in the thread, with its screenshots.
 *
 * Run: bun apps/desktop/e2e/browser-real.ts (after `bun run build:resources`).
 * E2E_CLI=pinned|path as run.ts; E2E_SHOTS: where the screenshots go (2x).
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, tableRows, WEB } from "./lib/host.ts";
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

const FAKE_LLM_PORT = 14_996;
const RUNTIME = "http://127.0.0.1:14337";
const ROLE = "fixer";
const STEP_TIMEOUT_MS = 240_000;
const WINDOW = { width: 1280, height: 820 };
const POLL_MS = 250;
/** Same as stub-claude.mjs BROWSER_DRIVE and DRIVE_CUE. */
const DRIVE_MARK = "BROWSER-DRIVE";
const DRIVE_CUE = "browser-drive";
const HOLDING_LINE = "browser drive: holding mid-drive";
const REPLY = "Done: I checked the page in the browser.";
const PAGE_TITLE = "Fern Coffee · Orders";
const LOGIN_COOKIE = "handoff_login";
const REAL_SITES = process.env.E2E_REAL_SITES === "1";
const UPDATES_FOLD = /^\d+ updates/u;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-browser-real-"));
const SHOTS = process.env.E2E_SHOTS ?? join(OUT, "shots");
mkdirSync(SHOTS, { recursive: true });
const CLI_SOURCE = process.env.E2E_CLI ?? "path";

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

/** The page the agent works on: local, no internet. */
const PAGE = `<!doctype html><html><head><title>${PAGE_TITLE}</title>
<style>body{font-family:system-ui;margin:0;background:#f6f1e9;color:#2b2118}
header{background:#2b2118;color:#f6f1e9;padding:18px 36px;font-size:20px;font-weight:600}
main{padding:28px 36px;display:grid;gap:14px;max-width:520px}
input{font:inherit;padding:8px 10px;border:1px solid #c9b8a3;border-radius:6px}
button{font:inherit;padding:8px 14px;border-radius:6px;border:1px solid #2b2118;background:#fff;cursor:pointer}
#out{font-weight:600;color:#1b7548;min-height:1.4em}</style></head>
<body><header>Fern Coffee</header><main><h1>Today's orders</h1>
<input aria-label="Your name" placeholder="Your name">
<button id="hi">Say hi</button><p id="out"></p>
<button id="post">Post</button></main>
<script>
document.getElementById("hi").onclick = () => {
  const name = document.querySelector("input").value;
  document.getElementById("out").textContent = "Hi " + name + "!";
  document.title = "Hi " + name;
  document.cookie = "${LOGIN_COOKIE}=" + name + "; max-age=86400; path=/";
};
document.getElementById("post").onclick = () => { document.title = "POSTED"; };
</script></body></html>`;

const servePage = async () => {
  const server = createServer((_, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(PAGE);
  });
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", done);
  });
  const { port } = server.address() as AddressInfo;
  return {
    server,
    url: `http://127.0.0.1:${port}/`,
    site: `127.0.0.1:${port}`,
  };
};

// ---- the orchestrator ------------------------------------------------------
const DRIVE = /BROWSER-DRIVE:[a-z]+:[^\s"'\\]+/u;

/** Delegates the person's ask (its BROWSER-DRIVE), waits, says done. */
const nextCall = (request: ChatRequest): Step => {
  const asked = conversationText(request.messages);
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("delegate")) {
    return toolCall("delegate", {
      role: ROLE,
      summary: "Check the page in the browser",
      task: `Open the page in the browser and do what it asks. ${DRIVE.exec(asked)?.[0] ?? ""}`,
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

// ---- host --------------------------------------------------------------------
const { bin, dataDir, hostEnvironment } = makeFakeComputer(OUT, CLI_SOURCE);
const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);

const stubLog = (): string => {
  try {
    return readFileSync(join(bin, "stub-claude.log"), "utf8");
  } catch {
    return "";
  }
};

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
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
  throw new Error(`timed out waiting for ${what}`);
};

/** The Handoff window's DevTools port (the runtime's state.json). */
const windowPort = (): number => {
  const state = JSON.parse(
    readFileSync(join(dataDir, "browser", "state.json"), "utf8")
  ) as { cdpPort?: number };
  if (!state.cdpPort) {
    throw new Error("the Handoff browser has no port yet");
  }
  return state.cdpPort;
};

/** Attaches to the Handoff window (the one the person sees) for a look. */
const handoffWindow = async (): Promise<Browser> =>
  await chromium.connectOverCDP(`http://127.0.0.1:${windowPort()}`);

const windowPages = (window: Browser): Page[] =>
  window.contexts().flatMap((context) => context.pages());

/** A 2x screenshot of a tab in the Handoff window. */
const shootTab = async (page: Page, path: string) => {
  const session = await page.context().newCDPSession(page);
  const size = page.viewportSize() ?? WINDOW;
  await session.send("Emulation.setDeviceMetricsOverride", {
    width: size.width,
    height: size.height,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await page.screenshot({ path });
  await session.send("Emulation.clearDeviceMetricsOverride");
  await session.detach();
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

/** Hands off `text` from New task (no folder); resolves on the thread page. */
const handOff = async (page: Page, text: string) => {
  const field = page.getByLabel("What should get done?");
  await page.goto(`${WEB}/threads/new`, { timeout: STEP_TIMEOUT_MS });
  await field.waitFor({ timeout: 60_000 });
  // A fill before the page hydrates is lost: fill until Hand off turns on.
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

const browserRow = (page: Page) => page.locator("#browser");

// ---- 1. Settings and the start page --------------------------------------------
const openFromSettings = async (page: Page) => {
  await page.goto(`${WEB}/settings/connections#browser`);
  const row = browserRow(page);
  await row
    .getByText("Not open: opens by itself when an agent needs it", {
      exact: false,
    })
    .waitFor({ timeout: 60_000 });
  check(true, 'Settings: "Not open: opens by itself when an agent needs it"');
  await row.scrollIntoViewIfNeeded();
  await row.screenshot({ path: join(SHOTS, "settings-not-open.png") });
  await row.getByRole("button", { name: "Open browser" }).click();
  await row
    .getByText("Ready: agents can use this browser", { exact: false })
    .waitFor({ timeout: 90_000 });
  check(true, 'Settings: "Ready: agents can use this browser"');
  await row.screenshot({ path: join(SHOTS, "settings-ready.png") });

  const window = await handoffWindow();
  try {
    const start = windowPages(window).find((tab) =>
      tab.url().endsWith("/browser/start")
    );
    check(Boolean(start), "Open browser shows the Handoff start page");
    check(
      !windowPages(window).some((tab) => tab.url() === "about:blank"),
      "no empty about:blank tab"
    );
    if (start) {
      await start
        .getByText("Connected: agents can use this window")
        .waitFor({ timeout: 30_000 });
      const text = (await start.locator("main").textContent()) ?? "";
      check(
        text.includes("Agents use this window.") &&
          text.includes(
            "Sign in to the sites you want them to use (Instagram, Gmail…); they stay signed in."
          ) &&
          text.includes("You can watch them work here."),
        "the start page says what the window is for, in plain words"
      );
      await shootTab(start, join(SHOTS, "start-page.png"));
    }
  } finally {
    await window.close();
  }
};

// ---- 2. an agent drives it -------------------------------------------------------
const midDrive = async (page: Page, site: { site: string; url: string }) => {
  await waitFor("the agent mid-drive", () => stubLog().includes(HOLDING_LINE));
  const window = await handoffWindow();
  try {
    const tabs = windowPages(window);
    const driven = tabs.find((tab) => tab.url().startsWith(site.url));
    const start = tabs.find((tab) => tab.url().endsWith("/browser/start"));
    check(
      Boolean(driven),
      `the agent's tab is in the window the person opened (${tabs.map((tab) => tab.url()).join(", ")})`
    );
    check(Boolean(start), "the start page stays: the agent got its own tab");
    if (driven) {
      check(
        (await driven.title()) === "Hi Dana",
        `the agent typed and clicked: the page says "${await driven.title()}"`
      );
      const banner = await driven.evaluate(
        () =>
          document
            .querySelector("#__handoff_agent_banner")
            ?.shadowRoot?.textContent?.trim() ?? ""
      );
      check(
        banner.startsWith("Handoff agent at work"),
        `the agent's tab shows the banner ("${banner}")`
      );
      await driven.bringToFront();
      await shootTab(driven, join(SHOTS, "agent-mid-drive.png"));
    }
    if (start) {
      await start
        .getByText("An agent is working in this window")
        .waitFor({ timeout: 10_000 });
      check(
        (await start.title()).startsWith("● Agent working"),
        "the start page's tab title says an agent is working"
      );
      await shootTab(start, join(SHOTS, "start-page-agent-working.png"));
      await driven?.bringToFront();
    }
  } finally {
    await window.close();
  }
  await page.screenshot({ path: join(SHOTS, "thread-mid-drive.png") });
  writeFileSync(join(bin, DRIVE_CUE), "go");
};

const agentDrives = async (page: Page) => {
  const site = await servePage();
  try {
    await handOff(
      page,
      `Say hi on our order page. ${DRIVE_MARK}:local:${site.url}`
    );
    await midDrive(page, site);
    await page.getByText(REPLY).first().waitFor({ timeout: STEP_TIMEOUT_MS });
    const line = page.getByText(`used the browser · opened ${site.site}`);
    await line.first().waitFor({ timeout: 30_000 });
    check(true, `the thread shows "used the browser · opened ${site.site}"`);
    check(
      stubLog().includes("browser post stopped: true"),
      "Ask me first stopped the agent's Post click"
    );
    const window = await handoffWindow();
    try {
      const driven = windowPages(window).find((tab) =>
        tab.url().startsWith(site.url)
      );
      check((await driven?.title()) === "Hi Dana", "the page was never posted");
      // Sign-ins stay: the cookie the page set, before the window closes.
      const cookies = await window.contexts()[0]?.cookies(site.url);
      check(
        Boolean(cookies?.some((cookie) => cookie.name === LOGIN_COOKIE)),
        "the page's sign-in cookie is set"
      );
    } finally {
      await window.close();
    }
    await line.first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(SHOTS, "thread-browser-line.png") });
    return site;
  } catch (error) {
    site.server.close();
    throw error;
  }
};

// ---- 3. Try it ---------------------------------------------------------------------
const tryIt = async () => {
  const window = await handoffWindow();
  try {
    const start = windowPages(window).find((tab) =>
      tab.url().endsWith("/browser/start")
    );
    if (!start) {
      throw new Error("no start page to try it from");
    }
    await start.bringToFront();
    await start.getByRole("button", { name: "Try it" }).click();
    await start
      .getByRole("button", { name: "It worked · Try again" })
      .waitFor({ timeout: 90_000 });
    const tried = windowPages(window).find((tab) =>
      tab.url().endsWith("/browser/start/try")
    );
    const said = (await tried?.locator("#out").textContent()) ?? "";
    check(
      said.includes("Hello from your agent"),
      `Try it typed and clicked in the window ("${said}")`
    );
    if (tried) {
      await shootTab(tried, join(SHOTS, "try-it.png"));
    }
  } finally {
    await window.close();
  }
};

// ---- 4. sign-ins stay across restarts ------------------------------------------------
const signInsStay = async (page: Page, siteUrl: string) => {
  const before = windowPort();
  const window = await handoffWindow();
  const session = await window.newBrowserCDPSession();
  await session.send("Browser.close").catch(() => undefined);
  await window.close().catch(() => undefined);
  await page.goto(`${WEB}/settings/connections#browser`);
  const row = browserRow(page);
  await row
    .getByText("Not open: opens by itself when an agent needs it", {
      exact: false,
    })
    .waitFor({ timeout: 60_000 });
  await row.getByRole("button", { name: "Open browser" }).click();
  await row
    .getByText("Ready: agents can use this browser", { exact: false })
    .waitFor({ timeout: 90_000 });
  const reopened = await handoffWindow();
  try {
    const cookies = await reopened.contexts()[0]?.cookies(siteUrl);
    check(
      Boolean(cookies?.some((cookie) => cookie.name === LOGIN_COOKIE)),
      `the sign-in is still there after closing and reopening the window (port ${before} -> ${windowPort()})`
    );
  } finally {
    await reopened.close();
  }
};

// ---- 5. real sites -----------------------------------------------------------------------
const realSites = async (page: Page) => {
  await handOff(
    page,
    `Check our Instagram, Google and the news. ${DRIVE_MARK}:real:-`
  );
  await page.getByText(REPLY).first().waitFor({ timeout: STEP_TIMEOUT_MS });
  const lines = (await tableRows(adminKeyOf(dataDir), "threadActivities", 500))
    .map((row) => String(row.text ?? ""))
    .filter((text) => text.startsWith("used the browser"));
  process.stdout.write(`  thread lines: ${lines.join(" | ")}\n`);
  // Three or more quiet lines in a row fold into "N updates": open them.
  const folds = page.getByRole("button", {
    name: UPDATES_FOLD,
    expanded: false,
  });
  for (let left = await folds.count(); left > 0; left -= 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each opens in turn.
    await folds.first().click();
  }
  for (const site of ["instagram.com", "google.com", "bbc.com"]) {
    const stored = lines.some((text) => text.endsWith(`opened ${site}`));
    // biome-ignore lint/performance/noAwaitInLoops: one line after the other.
    const shown = await page
      .getByText(`used the browser · opened ${site}`)
      .first()
      .waitFor({ timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    check(
      stored && shown,
      `the thread shows the agent opened ${site} (stored ${stored}, on the page ${shown})`
    );
  }
  await page
    .getByText("used the browser · opened instagram.com")
    .first()
    .scrollIntoViewIfNeeded()
    .catch(() => undefined);
  await page.screenshot({
    path: join(SHOTS, "thread-real-sites.png"),
    fullPage: true,
  });
  await page.getByText(REPLY).first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(SHOTS, "thread-real-sites-result.png") });
  const saved = join(dataDir, "presented", "browser");
  for (const name of readdirSync(saved).filter((file) =>
    file.endsWith(".png")
  )) {
    copyFileSync(join(saved, name), join(SHOTS, `agent-${name}`));
  }
  const log = stubLog();
  check(
    log.includes("browser browser_type: ") && log.includes("instagram.com"),
    "the agent typed into Instagram's sign-in page"
  );
};

// ---- run ---------------------------------------------------------------------------
let exitCode = 1;
const browser = await chromium.launch();
let served: Awaited<ReturnType<typeof servePage>> | undefined;
try {
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: llm.url });
  const page = await browser.newPage({
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  await page.goto(openUrl);
  await finishOnboarding(page);

  step("Settings: Open browser opens the Handoff start page");
  await openFromSettings(page);
  step("a thread: the agent types and clicks in the same window");
  served = await agentDrives(page);
  step("Try it on the start page");
  await tryIt();
  step("sign-ins stay when the window closes and opens again");
  await signInsStay(page, served.url);
  step("after reopening, the browser tools reach the new window");
  await tryIt();
  if (REAL_SITES) {
    step("real sites: Instagram, Google, the news");
    await realSites(page);
  }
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
  const chromeLog = join(dataDir, "logs", "chrome.log");
  if (existsSync(chromeLog)) {
    process.stdout.write(
      `\nchrome.log:\n${readFileSync(chromeLog, "utf8").slice(-4000)}\n`
    );
  }
  const [open] = browser.contexts().flatMap((context) => context.pages());
  await open?.screenshot({ path: join(OUT, "failure.png") }).catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "stub-claude.log"), stubLog());
  writeFileSync(join(OUT, "model-calls.log"), calls.join("\n"));
  served?.server.close();
  await fetch(`${RUNTIME}/health`).catch(() => undefined);
  await browser.close();
  host.process.kill("SIGTERM");
  await host.exited;
  llm.stop();
}
process.stdout.write(`out: ${OUT}\n`);
process.exit(exitCode);
