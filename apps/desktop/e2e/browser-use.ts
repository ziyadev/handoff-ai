/**
 * Agents use the Browser (docs/browser.md, run.ts), on a computer where it
 * isn't connected (no display, no extension): Settings > Connections shows
 * one "Browser" section, "Not connected", with the steps and nothing to
 * pick; the fixer's peek has no browser switch, since every agent has it.
 * A thread asking to check a (local) web page delegates, and the stub
 * Claude Code calls the browser through its `browser` MCP server: the call
 * is refused (nothing opened anywhere else), the agent says so, and the
 * thread shows one "Connect the Browser" card whose button opens Settings
 * > Browser. Dark screenshots at 2x (E2E_BROWSER_SHOTS, else OUT/browser).
 * The connected Browser is browser-extension.ts and the other browser-*.ts.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
import { BROWSER_ASK } from "./fake-llm.ts";
import { newWindow } from "./lib/windows.ts";

const STEP_TIMEOUT_MS = 180_000;
const WINDOW = { width: 1280, height: 820 };
const PEEK_PANEL = "[data-agent-peek]";
const CARD = "[data-browser-connect]";
/** Words of the second browser this build no longer has. */
const RETIRED_WORDS = /Handoff browser|Your browser|Open browser/u;
const PAGE = `<!doctype html><html><head><title>Fern Coffee · Spring menu</title></head>
<body><h1>Spring menu</h1><ul><li>Cherry blossom latte $5.40</li></ul></body></html>`;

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
  check.step("Settings > Connections: one Browser, not connected");
  await page.goto(`${check.web}/settings/connections#browser`);
  const section = page.locator("#browser");
  await section
    .getByRole("button", { name: "Connect", exact: true })
    .waitFor({ timeout: 60_000 });
  await section.getByText("Not connected").first().waitFor({ timeout: 30_000 });
  if ((await section.getByRole("radio").count()) > 0) {
    throw new Error("Settings still asks which browser agents use");
  }
  if ((await page.getByText(RETIRED_WORDS).count()) > 0) {
    throw new Error("Settings still shows a second browser");
  }
  await section.scrollIntoViewIfNeeded();
  await section.screenshot({ path: join(shots, "connections-browser.png") });
};

const noBrowserSwitch = async (
  check: BrowserCheck,
  page: Page,
  shots: string
) => {
  check.step("the fixer's peek: no browser switch, no access picker");
  await page.goto(`${check.web}/teams?peek=role:${check.role}`);
  const panel = page.locator(PEEK_PANEL);
  await panel.getByText("How it runs").first().waitFor({ timeout: 30_000 });
  const leftovers = [
    panel.getByRole("switch", { name: "Can use the web browser" }),
    panel.getByText("Looks only"),
    panel.getByText("Can change files"),
  ];
  for (const leftover of leftovers) {
    // biome-ignore lint/performance/noAwaitInLoops: a few checks.
    if ((await leftover.count()) > 0) {
      throw new Error("the agent's profile still shows a technical choice");
    }
  }
  await page.screenshot({ path: join(shots, "agent-profile.png") });
};

const checkThread = async (
  check: BrowserCheck,
  page: Page,
  shots: string,
  site: { site: string; url: string }
) => {
  check.step("a thread: the Browser isn't connected, the card says so");
  const threadUrl = await check.newThread(`${BROWSER_ASK}: ${site.url}`);
  await page.goto(threadUrl);
  const card = page.locator(CARD);
  await card.first().waitFor({ timeout: STEP_TIMEOUT_MS });
  if (
    (await card.first().getAttribute("data-browser-connect")) !==
    "not-connected"
  ) {
    throw new Error("the card doesn't say the Browser isn't connected");
  }
  await card.first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, "thread-connect-card.png") });
  if ((await page.getByText("used the browser · opened").count()) > 0) {
    throw new Error("a page was opened while the Browser wasn't connected");
  }
  if ((await card.count()) !== 1) {
    throw new Error("the card shows more than once");
  }
  await card
    .first()
    .getByRole("link", { name: "Open Settings › Browser" })
    .click();
  await page.waitForURL(
    (url) =>
      url.pathname === "/settings/connections" && url.hash === "#browser",
    { timeout: 30_000 }
  );
};

export const runBrowserChecks = async (check: BrowserCheck) => {
  const shots = process.env.E2E_BROWSER_SHOTS || join(check.out, "browser");
  mkdirSync(shots, { recursive: true });
  const site = await servePage();
  const page = await darkWindow(check);
  try {
    await checkConnections(check, page, shots);
    await noBrowserSwitch(check, page, shots);
    await checkThread(check, page, shots, site);
  } catch (error) {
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
