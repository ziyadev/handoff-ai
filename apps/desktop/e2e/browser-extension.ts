/**
 * Desktop e2e: a newcomer and the Browser (docs/browser.md). The built host,
 * the extension as the app bundles it (resources/browser-extension), and
 * the person's browser: a real Chromium, headed (Xvfb), with their profile,
 * where they are signed in to a site.
 *
 * 1. Settings > Connections > Browser: one section, "Not connected", the
 *    three steps; no other browser, nothing to pick.
 * 2. The Home chat is asked to open the site while the Browser isn't
 *    connected: nothing opens anywhere, the agent says so, and the chat
 *    shows the card "Connect the Browser…" with Open Settings › Browser.
 * 3. The card's button opens Settings > Browser; the person starts their
 *    browser, opens the extensions page, connects: "Connected · working".
 * 4. Back in the chat the card says "The Browser is connected" by itself;
 *    Try again: the agent opens the site and reads who is signed in, the
 *    person, in a tab group named after the chat.
 * 5. The chat's header shows "Tabs · 1": the tab's title and address, "Now
 *    on"; a click brings it to the front in the person's browser.
 * 6. A task's lead posts on the site as the person, from a tab group titled
 *    "HND-<n> <task>"; the thread's header lists its tab.
 * 7. With the browser closed, the check fails with what to fix; reopened,
 *    the extension connects again by itself and the check passes.
 *
 * Run: xvfb-run -a -s "-screen 0 2600x1800x24" bun apps/desktop/e2e/browser-extension.ts
 * (after `bun run build:resources`). E2E_SHOTS: where the screenshots go (2x).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Locator, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import {
  finishOnboarding,
  handOff,
  STEP_TIMEOUT_MS,
  WINDOW,
  waitFor,
} from "./lib/browser-e2e.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, WEB } from "./lib/host.ts";
import type { ChatMessage, ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  conversationText,
  messageText,
  serveChatCompletions,
  stepResponse,
  textJson,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";
import { personBrowser } from "./lib/person-browser.ts";

const FAKE_LLM_PORT = 14_996;
const TITLE_PROMPT_START = "You name chat conversations.";
const CHAT_ASK = "open the bakery composer and tell me who I'm signed in as";
const TASK_ASK = "Post Fresh croissants at 9 on the bakery composer";
const POST_TEXT = "Fresh croissants at 9";
const DONE_PREFIX = "Done: ";
const SIGNED_IN = "Signed in as Ana";
const NOT_CONNECTED_REPLY = "Done: the Browser isn't connected yet";
/** The runtime's not-connected answer (browser-spec.ts), as the agent reads it. */
const NOT_CONNECTED_WORDS = "The Browser isn't connected";
const CARD = "[data-browser-connect]";
/** Words of the second browser this build no longer has. */
const RETIRED_WORDS = /Handoff browser|Your browser|Open browser/u;

const OUT =
  process.env.E2E_OUT ??
  mkdtempSync(join(tmpdir(), "handoff-browser-extension-"));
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

// ---- the site: signed in by its own cookie -------------------------------------------
const posted: string[] = [];
const page = (title: string, body: string) =>
  `<!doctype html><html><head><title>${title}</title><link rel="icon" href="/favicon.svg"><style>body{font-family:system-ui;margin:0;background:#f6f1e9;color:#2b2118}header{background:#2b2118;color:#f6f1e9;padding:18px 36px;font-size:20px;font-weight:600}main{padding:28px 36px;display:grid;gap:14px;max-width:560px}input{font:inherit;padding:8px}button{font:inherit;padding:8px 14px;border-radius:6px;border:1px solid #2b2118;background:#fff}</style></head><body><header>Fern Bakery</header><main>${body}</main></body></html>`;
const FAVICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#c2410c"/><circle cx="8" cy="8" r="3" fill="#fde68a"/></svg>';

const serveSite = async () => {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://bakery");
    const signedIn = (request.headers.cookie ?? "").includes("session=ana");
    if (url.pathname === "/favicon.svg") {
      response.writeHead(200, { "content-type": "image/svg+xml" });
      response.end(FAVICON);
      return;
    }
    if (url.pathname === "/login") {
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": "session=ana; Path=/; HttpOnly; SameSite=Lax",
      });
      response.end(page("Fern Bakery", "<h1>Welcome back, Ana</h1>"));
      return;
    }
    if (request.method === "POST" && url.pathname === "/post") {
      let body = "";
      request.on("data", (chunk: Buffer) => {
        body += chunk.toString();
      });
      request.on("end", () => {
        posted.push(`${signedIn ? "ana" : "anonymous"}: ${body.trim()}`);
        response.writeHead(303, { location: "/composer?posted=1" });
        response.end();
      });
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(
      page(
        "Composer · Fern Bakery",
        `<h1>Composer</h1><p>${signedIn ? SIGNED_IN : "Please sign in"}</p>
        <p>${url.searchParams.get("posted") ? "Your post is live" : ""}</p>
        <form method="post" action="/post" enctype="text/plain">
          <label>Message <input name="message"></label> <button>Post</button>
        </form>`
      )
    );
  });
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", done);
  });
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
};

// ---- the model --------------------------------------------------------------------
let siteUrl = "";
const calls: string[] = [];

const lastToolAnswer = (messages: ChatMessage[]): string =>
  messageText(
    [...messages].reverse().find((message) => message.role === "tool") ?? {
      role: "tool",
    }
  );

const refOf = (text: string, role: string, name: string): string | undefined =>
  new RegExp(
    `${role} \\\\?"${name}\\\\?"[^\\n]*?\\[ref=(?<ref>\\w+)\\]`,
    "u"
  ).exec(text)?.groups?.ref;

const chatStep = (request: ChatRequest): Step => {
  const turn = turnTools(request.messages);
  if (!turn.includes("browser_navigate")) {
    return toolCall("browser_navigate", { url: `${siteUrl}/composer` });
  }
  const answer = lastToolAnswer(request.messages);
  if (answer.includes(NOT_CONNECTED_WORDS)) {
    return { text: NOT_CONNECTED_REPLY };
  }
  return {
    text: `${DONE_PREFIX}${answer.includes(SIGNED_IN) ? SIGNED_IN : "not signed in"}`,
  };
};

const taskStep = (request: ChatRequest): Step => {
  const turn = turnTools(request.messages);
  if (turn.includes("post_message")) {
    return toolCall("wait", { on: "person", reason: "your next ask" });
  }
  if (!turn.includes("browser_navigate")) {
    return toolCall("browser_navigate", { url: `${siteUrl}/composer` });
  }
  const answer = lastToolAnswer(request.messages);
  if (!turn.includes("browser_type")) {
    return toolCall("browser_type", {
      element: "Message",
      target: refOf(answer, "textbox", "Message") ?? "missing",
      text: POST_TEXT,
      effect: "change",
      summary: "Type the post",
      ask_first: "none",
    });
  }
  if (!turn.includes("browser_snapshot")) {
    return toolCall("browser_snapshot", {});
  }
  if (!turn.includes("browser_click")) {
    return toolCall("browser_click", {
      element: "Post",
      target: refOf(answer, "button", "Post") ?? "missing",
      effect: "change",
      summary: "Post the message",
      ask_first: "none",
    });
  }
  return toolCall("post_message", {
    text: `${DONE_PREFIX}${answer.includes("Your post is live") ? "Your post is live" : "not posted"}`,
  });
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  if (
    String(request.messages[0]?.content ?? "").startsWith(TITLE_PROMPT_START)
  ) {
    return textJson(request, JSON.stringify("Who am I on the bakery site"));
  }
  const asked = conversationText(request.messages);
  const next = asked.includes(TASK_ASK) ? taskStep(request) : chatStep(request);
  calls.push(
    `${JSON.stringify(next).slice(0, 200)} <- ${lastToolAnswer(request.messages).slice(0, 2000)}`
  );
  return stepResponse(request, next, signal);
});

// ---- the computer, the person's browser, the app --------------------------------------
const { bin, dataDir, home, hostEnvironment } = makeFakeComputer(OUT, "path");
const person = personBrowser({ bin, home });
const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);

const shoot = async (target: Page | Locator, name: string) => {
  await target.screenshot({ path: join(SHOTS, `${name}.png`) });
  process.stdout.write(`  screenshot ${name}.png\n`);
};

const shootScreen = (name: string) => {
  if (person.shootScreen(join(SHOTS, `${name}.png`))) {
    process.stdout.write(`  screenshot ${name}.png (screen)\n`);
  }
};

/** The last reply that starts with `prefix`, once it stops changing. */
const finished = async (reply: Locator): Promise<string> => {
  const last = reply.last();
  await last.waitFor({ timeout: STEP_TIMEOUT_MS });
  let said = "";
  await waitFor("the reply to finish", async () => {
    const now = ((await last.textContent()) ?? "").trim();
    const done = now === said && now.length > DONE_PREFIX.length;
    said = now;
    return done;
  });
  return said;
};

const browserSection = (tab: Page) => tab.locator("#browser");

const settingsNotConnected = async (tab: Page) => {
  step("Settings: one Browser, not connected");
  await tab.goto(`${WEB}/settings/connections#browser`);
  const section = browserSection(tab);
  await section.waitFor({ timeout: 60_000 });
  await section.scrollIntoViewIfNeeded();
  check(
    await section.getByText("Not connected").first().isVisible(),
    'Settings › Browser says "Not connected"'
  );
  const leftovers = await tab.getByText(RETIRED_WORDS).count();
  check(leftovers === 0, "no second browser and nothing to pick");
  check((await section.getByRole("radio").count()) === 0, "no browser picker");
  await shoot(section, "settings-browser-not-connected");
};

const askWhileNotConnected = async (tab: Page): Promise<string> => {
  step("Home chat, Browser not connected: the card, nothing opened");
  await tab.goto(`${WEB}/dashboard`);
  const message = tab.getByLabel("Message Handoff");
  await message.waitFor({ timeout: STEP_TIMEOUT_MS });
  await message.fill(CHAT_ASK);
  await message.press("Enter");
  await tab.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  const chatUrl = tab.url();
  const said = await finished(tab.getByText(NOT_CONNECTED_REPLY));
  check(
    said.includes(NOT_CONNECTED_REPLY),
    "the agent says it isn't connected"
  );
  const card = tab.locator(CARD);
  await card.first().waitFor({ timeout: 30_000 });
  check(
    (await card.count()) === 1,
    "one card, however many calls were refused"
  );
  check(
    (await card.first().getAttribute("data-browser-connect")) ===
      "not-connected",
    "the card says the Browser isn't connected"
  );
  await card.first().scrollIntoViewIfNeeded();
  await shoot(tab, "chat-not-connected-card");
  await shoot(card.first(), "not-connected-card");
  return chatUrl;
};

const connectFromCard = async (tab: Page) => {
  step("The card opens Settings › Browser; install and connect");
  await tab
    .locator(CARD)
    .getByRole("link", { name: "Open Settings › Browser" })
    .click();
  await tab.waitForURL(
    (url) =>
      url.pathname === "/settings/connections" && url.hash === "#browser",
    { timeout: 30_000 }
  );
  check(true, "the card's button opened Settings › Browser");
  await person.open(`${siteUrl}/login`);
  const section = browserSection(tab);
  await section.scrollIntoViewIfNeeded();
  await section.getByRole("button", { name: "Open extensions page" }).click();
  await sleep(2500);
  shootScreen("browser-extensions-page");
  check(await person.connect(tab), 'the check says "Connected · working"');
  await shoot(section, "settings-browser-connected");
  shootScreen("browser-paired");
};

const tryAgain = async (tab: Page, chatUrl: string) => {
  step("Back in the chat: the card updated; Try again works");
  await tab.goto(chatUrl);
  const card = tab.locator(CARD).first();
  const live = await tab
    .locator(`${CARD}[data-browser-connect="connected"]`)
    .first()
    .waitFor({ timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  check(live, 'the card says "The Browser is connected" by itself');
  await card.scrollIntoViewIfNeeded();
  await shoot(card, "card-connected");
  await card.getByRole("button", { name: "Try again" }).click();
  const said = await finished(tab.getByText(SIGNED_IN, { exact: false }));
  process.stdout.write(`  chat: ${said}\n`);
  check(said.includes(SIGNED_IN), "the agent used the person's sign-in");
  await shoot(tab, "chat-working");
  await sleep(1500);
  shootScreen("browser-chat-group");
};

const chatTabs = async (tab: Page) => {
  step("The chat's Tabs: title, address, now on; a click shows it");
  const strip = tab.getByTestId("browser-tabs");
  await strip.waitFor({ timeout: 30_000 });
  const label = (await strip.textContent()) ?? "";
  check(label.includes("Tabs · 1"), `the header says "Tabs · 1" (${label})`);
  await strip.click();
  const row = tab.locator("[data-tab-state]").first();
  await row.waitFor({ timeout: 10_000 });
  const text = (await row.textContent()) ?? "";
  check(
    text.includes("Composer · Fern Bakery") && text.includes("/composer"),
    `the tab shows its title and address (${text})`
  );
  check(
    (await row.getAttribute("data-tab-state")) === "now-on",
    'the tab the agent is on says "Now on"'
  );
  const icon = await row.locator("img").count();
  check(icon === 1, "the tab shows the site's icon");
  await shoot(tab, "chat-tabs-strip");
  // Something else in front, then the click brings the agent's tab back.
  const look = await person.look();
  const other = look.pages.find((item) => item.url().includes("/login"));
  await other?.bringToFront();
  await look.done();
  await row.click();
  await sleep(1500);
  const after = await person.look();
  const composer = after.pages.find((item) => item.url().includes("/composer"));
  const visible = composer
    ? await composer.evaluate(() => document.visibilityState)
    : "missing";
  await after.done();
  check(
    visible === "visible",
    `the click brought the tab to the front (${visible})`
  );
  shootScreen("browser-tab-focused");
  await tab.keyboard.press("Escape");
};

const task = async (tab: Page) => {
  step("A task's lead posts, as the person, from a named tab group");
  await handOff(tab, TASK_ASK);
  const said = await finished(tab.getByText(DONE_PREFIX, { exact: false }));
  process.stdout.write(`  thread: ${said}\n`);
  check(
    posted.includes(`ana: message=${POST_TEXT}`),
    `the site received the post as the person (${posted.join(", ") || "nothing"})`
  );
  const strip = tab.getByTestId("browser-tabs");
  const listed = await strip
    .waitFor({ timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  check(listed, "the thread's header lists its tabs");
  if (listed) {
    await strip.click();
    await tab.locator("[data-tab-state]").first().waitFor({ timeout: 10_000 });
    await shoot(tab, "task-tabs-strip");
    await tab.keyboard.press("Escape");
  }
  await shoot(tab, "task-working");
  await sleep(1500);
  shootScreen("browser-task-group");
};

const offAndOn = async (tab: Page) => {
  step("The check fails with the browser closed, passes once it's back");
  await person.close();
  await tab.goto(`${WEB}/settings/connections#browser`);
  const section = browserSection(tab);
  await section.waitFor({ timeout: 60_000 });
  await section.getByRole("button", { name: "Check", exact: true }).click();
  const fix = await section
    .getByText("Turn on the Handoff extension", { exact: false })
    .first()
    .waitFor({ timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  check(fix, "the failed check says what to fix");
  await shoot(section, "settings-check-fails");
  await person.open();
  let back = false;
  for (let tries = 0; tries < 12 && !back; tries += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: the extension reconnects on its own clock
    await sleep(5000);
    await section.getByRole("button", { name: "Check", exact: true }).click();
    back = await section
      .getByText("Connected · working")
      .first()
      .waitFor({ timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
  }
  check(back, "reopened, the extension connected again by itself");
};

// ---- run ----------------------------------------------------------------------------
let exitCode = 1;
const browser = await chromium.launch();
let served: Awaited<ReturnType<typeof serveSite>> | undefined;
try {
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: llm.url });
  served = await serveSite();
  siteUrl = served.url;
  const context = await browser.newContext({
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  const tab = await context.newPage();
  await tab.goto(openUrl);
  await finishOnboarding(tab);

  await settingsNotConnected(tab);
  const chatUrl = await askWhileNotConnected(tab);
  await connectFromCard(tab);
  await tryAgain(tab, chatUrl);
  await chatTabs(tab);
  await task(tab);
  await offAndOn(tab);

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
  shootScreen("failure-screen");
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "model-calls.log"), calls.join("\n"));
  served?.server.close();
  await browser.close();
  await person.close();
  host.process.kill("SIGTERM");
  await host.exited;
  llm.stop();
}
process.exit(exitCode);
