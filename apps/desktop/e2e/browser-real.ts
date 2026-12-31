/**
 * Desktop e2e: an agent really drives the Browser (docs/browser.md). The
 * built host on a fake computer, a scripted orchestrator, and the stand-in
 * `claude` (stub-claude.mjs `BROWSER-DRIVE`) making real MCP calls to the
 * runtime's `browser` server: the bundled Playwright MCP, attached through
 * Handoff's extension to the person's own Chromium (headed, Xvfb). Nothing
 * about the browser is faked. Checked, in order:
 *
 * 1. Settings > Connections > Browser: "Not connected"; the person starts
 *    their browser and connects: "Connected · working".
 * 2. A thread: the agent opens the e2e's page in a tab of its own in the
 *    person's browser, types, clicks; mid-drive the agent's tab shows the
 *    banner. The shop's "Continue" button really posts an order: the
 *    agent's click is stopped at the network when it said it only looks,
 *    and asked first when it said it changes something; no order reaches
 *    the shop, while a tab the person drives keeps posting. Its search and
 *    a plain link go through. The thread shows "used the browser · opened
 *    127.0.0.1:…".
 * 3. A sign-in wall: the agent can't type the password and asks; its tab
 *    comes to the front; the person signs in there and presses "I'm signed
 *    in"; the agent goes on. A later run is still signed in (the person's
 *    own browser keeps it).
 * 4. With E2E_REAL_SITES=1 (needs the internet): the agent opens Instagram's
 *    sign-in page and types in it, searches Google and opens a news site,
 *    each shown in the thread, with its screenshots.
 *
 * Run: xvfb-run -a -s "-screen 0 2600x1800x24" bun apps/desktop/e2e/browser-real.ts
 * (after `bun run build:resources`). E2E_CLI=pinned|path as run.ts;
 * E2E_SHOTS: where the screenshots go (2x).
 */
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import type { ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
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
import { personBrowser, shootPersonTab } from "./lib/person-browser.ts";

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

const STYLE = `<style>body{font-family:system-ui;margin:0;background:#f6f1e9;color:#2b2118}
header{background:#2b2118;color:#f6f1e9;padding:18px 36px;font-size:20px;font-weight:600}
main{padding:28px 36px;display:grid;gap:14px;max-width:520px}
input{font:inherit;padding:8px 10px;border:1px solid #c9b8a3;border-radius:6px}
button{font:inherit;padding:8px 14px;border-radius:6px;border:1px solid #2b2118;background:#fff;cursor:pointer}
#out{font-weight:600;color:#1b7548;min-height:1.4em}</style>`;

/**
 * The shop the agent works on: local, no internet. "Continue" really
 * places an order (a POST the shop counts); the search is a GET form.
 */
const PAGE = `<!doctype html><html><head><title>${PAGE_TITLE}</title>${STYLE}</head>
<body><header>Fern Coffee</header><main><h1>Today's orders</h1>
<a href="/menu">Our menu</a>
<form action="/search"><input name="q" aria-label="Search the menu" placeholder="Search the menu"></form>
<input id="name" aria-label="Your name" placeholder="Your name">
<button id="hi">Say hi</button><p id="out"></p>
<p>2 × oat latte · $9.00</p><button id="next">Continue</button></main>
<script>
document.getElementById("hi").onclick = () => {
  const name = document.getElementById("name").value;
  document.getElementById("out").textContent = "Hi " + name + "!";
  document.title = "Hi " + name;
};
document.getElementById("next").onclick = async () => {
  try {
    const sent = await fetch("/orders", { method: "POST", body: JSON.stringify({ oatLatte: 2 }) });
    document.title = sent.ok ? "Order placed" : "Order failed";
  } catch {
    document.title = "Order failed";
  }
};
</script></body></html>`;

const pageOf = (title: string, body: string) =>
  `<!doctype html><html><head><title>${title}</title>${STYLE}</head><body><header>Fern Coffee</header><main>${body}</main></body></html>`;

/** Orders the shop received (none may arrive without a person's yes). */
const orders: string[] = [];
/** When the person's own tab's posts arrived (it posts all the time). */
const personPosts: number[] = [];

/** A tab the person drives: it posts to the shop every 150 ms. */
const PERSON_PAGE = pageOf(
  "Dana's notes",
  `<h1>Dana's notes</h1><p id="out"></p><script>
window.sent = 0; window.failed = 0;
setInterval(async () => {
  try {
    const answer = await fetch("/person", { method: "POST", body: "note" });
    if (answer.ok) { window.sent += 1; } else { window.failed += 1; }
  } catch { window.failed += 1; }
  document.getElementById("out").textContent = window.sent + " saved, " + window.failed + " failed";
}, 150);
</script>`
);

// The shop's back office, behind a sign-in: /fern/orders sends a visitor
// without the session cookie to /fern/login, whose form sets it (HttpOnly,
// kept for a day) and goes back to the orders.
const SESSION_COOKIE = "fern_session";
const SIGNED_IN_PAGE = "Fern orders: 7 waiting";
const LOGIN_PAGE = pageOf(
  "Sign in · Fern back office",
  `<h1>Sign in</h1><form method="post" action="/fern/login">
<input name="email" aria-label="Email" placeholder="Email">
<input name="password" type="password" aria-label="Password" placeholder="Password">
<button>Sign in</button></form>`
);

/** Answers the back office's routes; false for any other path. */
const signinRoute = (
  method: string,
  url: URL,
  cookie: string | undefined,
  response: ServerResponse
): boolean => {
  if (!url.pathname.startsWith("/fern/")) {
    return false;
  }
  if (method === "POST" && url.pathname === "/fern/login") {
    response.writeHead(303, {
      "set-cookie": `${SESSION_COOKIE}=dana; HttpOnly; Path=/; Max-Age=86400`,
      location: "/fern/orders",
    });
    response.end();
    return true;
  }
  const signedIn = (cookie ?? "").includes(`${SESSION_COOKIE}=`);
  if (url.pathname === "/fern/orders" && !signedIn) {
    response.writeHead(302, { location: "/fern/login" });
    response.end();
    return true;
  }
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(
    url.pathname === "/fern/orders"
      ? pageOf("Fern back office", `<h1>Orders</h1><p>${SIGNED_IN_PAGE}</p>`)
      : LOGIN_PAGE
  );
  return true;
};

const servePage = async () => {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://shop");
    if (request.method === "POST" && url.pathname === "/person") {
      personPosts.push(Date.now());
      response.writeHead(201);
      response.end("ok");
      return;
    }
    if (request.method === "POST" && url.pathname === "/orders") {
      orders.push(new Date().toISOString());
      response.writeHead(201);
      response.end("ok");
      return;
    }
    if (
      signinRoute(
        request.method ?? "GET",
        url,
        request.headers.cookie,
        response
      )
    ) {
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (url.pathname === "/search") {
      const query = (url.searchParams.get("q") ?? "").replace(/[<>&"]/gu, "");
      response.end(pageOf(`Results for ${query}`, "<p>Oat latte · $4.50</p>"));
    } else if (url.pathname === "/person") {
      response.end(PERSON_PAGE);
    } else if (url.pathname === "/menu") {
      response.end(
        pageOf("Our menu", "<h1>Our menu</h1><p>Latte · Flat white</p>")
      );
    } else {
      response.end(PAGE);
    }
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
const { bin, dataDir, home, hostEnvironment } = makeFakeComputer(
  OUT,
  CLI_SOURCE
);
const person = personBrowser({ bin, home });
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

// ---- 1. Settings: connect the Browser ----------------------------------------------
const connectBrowser = async (page: Page) => {
  await page.goto(`${WEB}/settings/connections#browser`);
  const row = browserRow(page);
  await row.getByText("Not connected").first().waitFor({ timeout: 60_000 });
  check(true, 'Settings › Browser: "Not connected"');
  await row.scrollIntoViewIfNeeded();
  await row.screenshot({ path: join(SHOTS, "settings-not-connected.png") });
  await person.open();
  check(await person.connect(page), 'Settings: "Connected · working"');
  await row.screenshot({ path: join(SHOTS, "settings-connected.png") });
};

// ---- 2. an agent drives it -------------------------------------------------------
const midDrive = async (page: Page, site: { site: string; url: string }) => {
  await waitFor("the agent mid-drive", () => stubLog().includes(HOLDING_LINE));
  const look = await person.look();
  try {
    const driven = look.pages.find((tab) => tab.url().startsWith(site.url));
    check(
      Boolean(driven),
      `the agent's tab is in the person's browser (${look.pages.map((tab) => tab.url()).join(", ")})`
    );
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
      await shootPersonTab(driven, join(SHOTS, "agent-mid-drive.png"));
    }
    // The person works in a tab of their own while the agent goes on.
    const own = await look.pages[0]?.context().newPage();
    await own?.goto(`${site.url}person`);
  } finally {
    await look.done();
  }
  await page.screenshot({ path: join(SHOTS, "thread-mid-drive.png") });
  await waitFor(
    "the person's tab to post",
    () => personPosts.length > 3,
    30_000
  );
  writeFileSync(join(bin, DRIVE_CUE), "go");
};

/** Logged right after the agent's held "Continue" click answered. */
const STAMP = /^(?<at>\S+) browser continue stopped: true/mu;

/** The person's posts went through while the agent's look click was held. */
const personUnaffected = async (site: { url: string }) => {
  const at = Date.parse(STAMP.exec(stubLog())?.groups?.at ?? "");
  const during = personPosts.filter(
    (time) => time > at - 3000 && time <= at
  ).length;
  check(
    Number.isFinite(at) && during > 0,
    `the person's tab posted ${during} times while the agent's "Continue" click was held`
  );
  const look = await person.look();
  try {
    const tab = look.pages.find((item) =>
      item.url().startsWith(`${site.url}person`)
    );
    const counts = await tab?.evaluate(() => ({
      sent: (window as unknown as { sent: number }).sent,
      failed: (window as unknown as { failed: number }).failed,
    }));
    check(
      Boolean(counts && counts.sent > 0 && counts.failed === 0),
      `none of the person's posts was held (${JSON.stringify(counts)})`
    );
    await tab?.close();
  } finally {
    await look.done();
  }
};

const agentDrives = async (page: Page) => {
  const site = await servePage();
  try {
    await handOff(
      page,
      `Check our order page. ${DRIVE_MARK}:local:${site.url}`
    );
    await midDrive(page, site);
    await page.getByText(REPLY).first().waitFor({ timeout: STEP_TIMEOUT_MS });
    const line = page.getByText(`used the browser · opened ${site.site}`);
    await line.first().waitFor({ timeout: 30_000 });
    check(true, `the thread shows "used the browser · opened ${site.site}"`);
    const log = stubLog();
    check(
      log.includes("browser continue stopped: true"),
      '"Continue" said to only look: stopped at the network (it posts an order)'
    );
    check(
      log.includes("browser continue asked: true"),
      '"Continue" said to change something: asked first'
    );
    check(orders.length === 0, `no order reached the shop (${orders.length})`);
    await personUnaffected(site);
    check(
      log.includes("browser search went: true"),
      "the search went through (a GET)"
    );
    check(log.includes("browser link went: true"), "a plain link went through");
    await line.first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(SHOTS, "thread-browser-line.png") });
    return site;
  } catch (error) {
    site.server.close();
    throw error;
  }
};

// ---- 3. the sign-in hand-off ----------------------------------------------------------
const SIGNIN_CARD = /^Sign in to 127\.0\.0\.1:\d+ so .+ can continue$/u;

/** The thread's sign-in cards (stored), newest last. */
const signinCards = async () =>
  (await tableRows(adminKeyOf(dataDir), "threadActivities", 500)).filter(
    (row) => row.kind === "browser-signin"
  );

const signinHandOff = async (page: Page, siteUrl: string) => {
  const ordersUrl = new URL("/fern/orders", siteUrl).href;
  await handOff(
    page,
    `Read today's orders in the back office. ${DRIVE_MARK}:signin:${ordersUrl}`
  );
  const card = page.getByRole("region", { name: SIGNIN_CARD });
  await card.waitFor({ timeout: STEP_TIMEOUT_MS });
  check(true, "the thread shows the sign-in card");
  const log = stubLog();
  check(
    log.includes("browser signin typing refused: true"),
    "the agent could not type the password (refused, nothing typed)"
  );
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(SHOTS, "signin-card.png") });
  const look = await person.look();
  try {
    // The agent's tab is in front, on the sign-in page: the person signs in.
    const tab = look.pages.find((item) => item.url().endsWith("/fern/login"));
    if (!tab) {
      throw new Error("no sign-in tab in the person's browser");
    }
    const front = await tab.evaluate(() => document.visibilityState);
    check(front === "visible", `the agent's tab is in front (${front})`);
    await tab.getByLabel("Email").fill("dana@fern.coffee");
    await tab.getByLabel("Password").fill("hunter2");
    await tab.getByRole("button", { name: "Sign in" }).click();
    await tab.waitForURL((url) => url.pathname === "/fern/orders");
  } finally {
    await look.done();
  }
  // Handoff reads no cookies to find out: the person says so.
  await card.getByRole("button", { name: "I'm signed in" }).click();
  const done = page.getByText("Signed in to 127.0.0.1", { exact: false });
  await done.first().waitFor({ timeout: 30_000 });
  check(true, 'the card closed to "Signed in to …"');
  await page.getByText(REPLY).first().waitFor({ timeout: STEP_TIMEOUT_MS });
  const after = stubLog();
  check(
    after.includes("browser signin read: true"),
    "the agent went on in the same tab and read the orders page"
  );
  const stored = (await signinCards()).at(-1)?.signin as
    | { state?: string }
    | undefined;
  check(
    stored?.state === "signed-in",
    `the card ended signed in (${stored?.state})`
  );
  await done.first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(SHOTS, "signin-resumed.png") });

  // A later run: the person's browser kept the sign-in, no card.
  const before = (await signinCards()).length;
  await handOff(
    page,
    `Read today's orders again. ${DRIVE_MARK}:signin:${ordersUrl}`
  );
  await page.getByText(REPLY).first().waitFor({ timeout: STEP_TIMEOUT_MS });
  const again = stubLog().slice(after.length);
  check(
    again.includes("browser signin needed: false") &&
      again.includes("browser signin read: true"),
    "a second run is already signed in and reads the page"
  );
  check(
    (await signinCards()).length === before,
    "the second run asked for no sign-in"
  );
};

// ---- 4. real sites -----------------------------------------------------------------------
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
  // The real drive's own lines (the stub logs each tool's answer).
  const log = stubLog();
  const drive = log.slice(
    log.indexOf("page.goto('https://www.instagram.com/accounts/login/')")
  );
  const answers = drive
    .split("\n")
    .filter((line) => line.includes(" browser browser_"));
  const errors = answers.filter((line) => line.includes(": ### Error"));
  process.stdout.write(
    `  real-site answers: ${answers.length}, stopped: ${errors.map((line) => line.slice(0, 160)).join(" | ") || "none"}\n`
  );
  check(
    log.includes("browser instagram signin needed: true"),
    "Instagram's sign-in page told the agent to ask for a sign-in"
  );
  check(
    log.includes("browser instagram typing refused: true"),
    "the agent could not type into Instagram's sign-in page"
  );
  check(
    !answers.some(
      (line) =>
        line.includes("browser_navigate: ### Error") ||
        line.includes("browser_snapshot: ### Error")
    ),
    "looking and searching on real sites were never stopped"
  );
  check(
    log.includes("browser instagram link went: true"),
    "a link on Instagram went (said to look; what its page sent was held back, noted)"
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

  step("Settings: connect the Browser");
  await connectBrowser(page);
  step("a thread: the agent types and clicks in the person's browser");
  served = await agentDrives(page);
  step("a sign-in wall: the agent asks, the person signs in, it goes on");
  await signinHandOff(page, served.url);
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
  const [open] = browser.contexts().flatMap((context) => context.pages());
  await open?.screenshot({ path: join(OUT, "failure.png") }).catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "stub-claude.log"), stubLog());
  writeFileSync(join(OUT, "model-calls.log"), calls.join("\n"));
  served?.server.close();
  await fetch(`${RUNTIME}/health`).catch(() => undefined);
  await browser.close();
  await person.close();
  host.process.kill("SIGTERM");
  await host.exited;
  llm.stop();
}
process.stdout.write(`out: ${OUT}\n`);
process.exit(exitCode);
