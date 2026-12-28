/**
 * Agents use the web browser (docs/browser.md, run.ts): Settings >
 * Connections shows the Handoff browser; the fixer's peek turns "Can use the
 * web browser" on; a thread asking to check a (local) web page delegates,
 * and the stub Claude Code drives the browser through its `browser` MCP
 * server — the real Playwright MCP from the bundle, on the computer's
 * Chrome. The thread shows "used the browser · opened 127.0.0.1:…", the
 * screenshot it took is a presented file, and the Chrome it drove shows the
 * page. Dark screenshots at 2x (E2E_BROWSER_SHOTS, else OUT/browser).
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { BROWSER_ASK, BROWSER_REPLY } from "./fake-llm.ts";
import { newWindow } from "./lib/windows.ts";

const STEP_TIMEOUT_MS = 180_000;
const WINDOW = { width: 1280, height: 820 };
const PEEK_PANEL = "[data-agent-peek]";
/** The Handoff browser's first remote-debugging port (runtime browser.ts). */
const CDP_URL = "http://127.0.0.1:19222";
const PAGE_TITLE = "Fern Coffee · Spring menu";
const PAGE = `<!doctype html><html><head><title>${PAGE_TITLE}</title>
<style>body{font-family:system-ui;margin:0;background:#f6f1e9;color:#2b2118}
header{background:#2b2118;color:#f6f1e9;padding:20px 40px;font-size:22px;font-weight:600}
main{padding:32px 40px}h1{margin:0 0 16px}li{margin:8px 0;font-size:18px}
.price{color:#8a5a2b;font-weight:600;margin-left:8px}</style></head>
<body><header>Fern Coffee</header><main><h1>Spring menu</h1><ul>
<li>Cherry blossom latte<span class="price">$5.40</span></li>
<li>Honey lavender cold brew<span class="price">$5.10</span></li>
<li>Rhubarb almond croissant<span class="price">$4.20</span></li>
</ul></main></body></html>`;

interface BrowserCheck {
  browser: Browser;
  dataDir: string;
  /** Starts a task thread with this text on the main page; its URL. */
  newThread: (text: string) => Promise<string>;
  openUrl: string;
  out: string;
  /** The role that browses (its slug). */
  role: string;
  step: (text: string) => void;
  web: string;
}

/** The "website" the agent checks: local, no internet. */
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

const darkWindow = async (check: BrowserCheck): Promise<Page> => {
  const page = await newWindow(check.browser, {
    viewport: WINDOW,
    deviceScaleFactor: 2,
    colorScheme: "dark",
  });
  await page.goto(check.openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  return page;
};

const checkConnections = async (
  check: BrowserCheck,
  page: Page,
  shots: string
) => {
  check.step("Settings > Connections: the Web browser row");
  await page.goto(`${check.web}/settings/connections#browser`);
  const section = page.locator("#browser");
  await section
    .getByRole("button", { name: "Open Handoff browser" })
    .waitFor({ timeout: 60_000 });
  await section.getByText("Google Chrome").first().waitFor({ timeout: 30_000 });
  await section.scrollIntoViewIfNeeded();
  await section.screenshot({ path: join(shots, "connections-browser.png") });
};

const turnOnBrowser = async (
  check: BrowserCheck,
  page: Page,
  shots: string
) => {
  check.step("the fixer's peek: Can use the web browser");
  await page.goto(`${check.web}/teams?peek=role:${check.role}`);
  const panel = page.locator(PEEK_PANEL);
  const toggle = panel.getByRole("switch", {
    name: "Can use the web browser",
  });
  await toggle.waitFor({ timeout: 30_000 });
  if ((await toggle.getAttribute("aria-checked")) !== "false") {
    throw new Error("a coding agent can use the browser by default");
  }
  await toggle.click();
  await panel.getByText("in the Handoff browser").waitFor({ timeout: 30_000 });
  await toggle.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, "agent-browser-toggle.png") });
};

const checkThread = async (
  check: BrowserCheck,
  page: Page,
  shots: string,
  site: { site: string; url: string }
) => {
  check.step("a thread: the agent opens the page in the Handoff browser");
  const threadUrl = await check.newThread(`${BROWSER_ASK}: ${site.url}`);
  await page.goto(threadUrl);
  await page
    .getByText(BROWSER_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  const line = page.getByText(`used the browser · opened ${site.site}`);
  await line.first().waitFor({ timeout: 30_000 });
  if ((await line.count()) !== 1) {
    throw new Error("the browser line shows more than once");
  }
  await line.first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, "thread-browser-line.png") });
  // The screenshot it took: saved under presented/browser, linked.
  const saved = join(check.dataDir, "presented", "browser", "menu.png");
  if (!existsSync(saved)) {
    const listed = existsSync(join(check.dataDir, "presented"))
      ? readdirSync(join(check.dataDir, "presented"), { recursive: true })
      : [];
    throw new Error(`no browser screenshot at ${saved}: ${listed.join(", ")}`);
  }
};

/** The Chrome window the agent drove, as it is now. */
const shootDrivenBrowser = async (shots: string, site: string) => {
  const chrome = await chromium.connectOverCDP(CDP_URL);
  try {
    const pages = chrome.contexts().flatMap((context) => context.pages());
    const driven = pages.find((item) => item.url().includes(site));
    if (!driven) {
      throw new Error(
        `the Handoff browser has no tab on ${site}: ${pages.map((item) => item.url())}`
      );
    }
    if ((await driven.title()) !== PAGE_TITLE) {
      throw new Error(`the driven tab shows "${await driven.title()}"`);
    }
    await driven.screenshot({ path: join(shots, "driven-browser.png") });
  } finally {
    // Disconnects; the Handoff window stays open.
    await chrome.close();
  }
};

const commandOutput = (command: string, args: string[]): string => {
  try {
    return execFileSync(command, args, { encoding: "utf8", timeout: 30_000 });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

/**
 * Why the Handoff browser didn't come up, for the CI log: what Chrome wrote
 * (chrome.log), and on Windows its processes and the ports Windows keeps for
 * itself (an excluded range refuses a debugging port).
 */
const browserDiagnostics = (dataDir: string): string => {
  const chromeLog = join(dataDir, "logs", "chrome.log");
  const parts = [
    `chrome.log:\n${existsSync(chromeLog) ? readFileSync(chromeLog, "utf8").slice(-6000) : "(none)"}`,
  ];
  if (process.platform === "win32") {
    parts.push(
      commandOutput("powershell", [
        "-NoProfile",
        "-Command",
        "Get-CimInstance Win32_Process -Filter \"name='chrome.exe' or name='msedge.exe'\" | Format-List ProcessId,ParentProcessId,CommandLine",
      ]),
      commandOutput("netsh", [
        "interface",
        "ipv4",
        "show",
        "excludedportrange",
        "protocol=tcp",
      ]),
      commandOutput("netstat", ["-ano", "-p", "TCP"])
        .split("\n")
        .filter((line) => line.includes(":19222") || line.includes(":1922"))
        .join("\n")
    );
  }
  return parts.join("\n");
};

export const runBrowserChecks = async (check: BrowserCheck) => {
  const shots = process.env.E2E_BROWSER_SHOTS || join(check.out, "browser");
  mkdirSync(shots, { recursive: true });
  const site = await servePage();
  const page = await darkWindow(check);
  try {
    await checkConnections(check, page, shots);
    await turnOnBrowser(check, page, shots);
    await checkThread(check, page, shots, site);
    check.step("the Chrome window it drove shows the page");
    await shootDrivenBrowser(shots, site.site);
    await page.goto(`${check.web}/settings/connections#browser`);
    await page
      .locator("#browser")
      .getByText("Open", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });
    await page
      .locator("#browser")
      .screenshot({ path: join(shots, "connections-browser-open.png") });
    // Back off, so the rest of the run's agents work as before.
    await page.goto(`${check.web}/teams?peek=role:${check.role}`);
    const toggle = page
      .locator(PEEK_PANEL)
      .getByRole("switch", { name: "Can use the web browser" });
    await toggle.click();
    await page
      .locator(`${PEEK_PANEL} [aria-checked="false"][role="switch"]`)
      .first()
      .waitFor({ timeout: 30_000 });
  } catch (error) {
    process.stdout.write(`\n${browserDiagnostics(check.dataDir)}\n`);
    await page.screenshot({ path: join(check.out, "browser-failure.png") });
    writeFileSync(
      join(check.out, "browser-failure.html"),
      await page.content()
    );
    throw error;
  } finally {
    await page.close();
    site.server.close();
  }
};
