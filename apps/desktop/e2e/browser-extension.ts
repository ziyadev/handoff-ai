/**
 * Desktop e2e: agents use the person's own browser through Handoff's
 * extension (docs/browser.md "Your own browser"). The built host, the
 * extension as the app bundles it (resources/browser-extension), and the
 * person's browser: a real Chromium, headed (Xvfb), with their profile,
 * where they are signed in to a site.
 *
 * 1. Settings > Connections > Web browser shows "Your browser · Not
 *    connected" and the three steps. "Open extensions page" opens the
 *    browser's extensions page (the extension is loaded unpacked there).
 * 2. "Connect your browser": the pairing page opens in their browser, the
 *    extension connects, the check says "Connected · working".
 * 3. The Home chat opens the site and reads who is signed in: the person
 *    (their sign-in, their profile), in a tab group named after the chat.
 * 4. A task's lead posts on the site: the site receives the post as the
 *    person, from a tab in a group titled "HND-<n> <task>".
 * 5. With the browser closed, the check fails with what to fix; reopened,
 *    the extension connects again by itself and the check passes.
 *
 * Run: xvfb-run -a -s "-screen 0 2600x1800x24" bun apps/desktop/e2e/browser-extension.ts
 * (after `bun run build:resources`). E2E_SHOTS: where the screenshots go (2x).
 */
import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
} from "node:fs";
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

const FAKE_LLM_PORT = 14_996;
const TITLE_PROMPT_START = "You name chat conversations.";
const CHAT_ASK = "open the bakery composer and tell me who I'm signed in as";
const TASK_ASK = "Post Fresh croissants at 9 on the bakery composer";
const POST_TEXT = "Fresh croissants at 9";
const DONE_PREFIX = "Done: ";
const SIGNED_IN = "Signed in as Ana";
const EXTENSION = join(
  import.meta.dir,
  "..",
  "src-tauri",
  "resources",
  "browser-extension"
);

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
  `<!doctype html><html><head><title>${title}</title><style>body{font-family:system-ui;margin:0;background:#f6f1e9;color:#2b2118}header{background:#2b2118;color:#f6f1e9;padding:18px 36px;font-size:20px;font-weight:600}main{padding:28px 36px;display:grid;gap:14px;max-width:560px}input{font:inherit;padding:8px}button{font:inherit;padding:8px 14px;border-radius:6px;border:1px solid #2b2118;background:#fff}</style></head><body><header>Fern Bakery</header><main>${body}</main></body></html>`;

const serveSite = async () => {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://bakery");
    const signedIn = (request.headers.cookie ?? "").includes("session=ana");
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
        "Composer",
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

// ---- the person's browser -----------------------------------------------------------
const { bin, dataDir, home, hostEnvironment } = makeFakeComputer(OUT, "path");
const display = process.env.DISPLAY ?? "";
const personBrowser = chromium.executablePath();
let person: ChildProcess | undefined;

/**
 * `google-chrome` on the computer's PATH is the person's browser: the same
 * binary and profile (their home's), on the screen. Handoff opens pages in
 * it this way; a running browser takes them into its window. Started as
 * Playwright starts Chromium (`--no-sandbox`): CI runners (Ubuntu 24.04)
 * leave Chrome for Testing no sandbox ("No usable sandbox!").
 */
const writeBrowserCommand = () => {
  const command = join(bin, "google-chrome");
  writeFileSync(
    command,
    `#!/bin/sh\nexport DISPLAY=${display}\nexport HOME=${home}\nexec "${personBrowser}" --force-device-scale-factor=2 --no-first-run --no-default-browser-check --no-sandbox "$@"\n`
  );
  chmodSync(command, 0o755);
  return command;
};

const openPersonBrowser = (command: string, url: string) => {
  person = spawn(
    command,
    [
      `--load-extension=${EXTENSION}`,
      "--window-size=1280,800",
      "--window-position=0,0",
      url,
    ],
    { stdio: "ignore" }
  );
};

const closePersonBrowser = async () => {
  person?.kill("SIGTERM");
  person = undefined;
  await sleep(2000);
};

/** A screenshot of the person's screen (their browser, its tab strip). */
const shootScreen = (name: string) => {
  const path = join(SHOTS, `${name}.png`);
  const shot = spawnSync(
    "import",
    ["-display", display, "-window", "root", "-crop", "2560x1600+0+0", path],
    { stdio: "ignore" }
  );
  if (shot.status === 0) {
    process.stdout.write(`  screenshot ${name}.png (screen)\n`);
  }
};

// ---- the app ------------------------------------------------------------------------
const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);

const shoot = async (tab: Page, name: string) => {
  await tab.screenshot({ path: join(SHOTS, `${name}.png`) });
  process.stdout.write(`  screenshot ${name}.png\n`);
};

const shootSection = async (tab: Page, name: string) => {
  await tab
    .locator("#browser")
    .screenshot({ path: join(SHOTS, `${name}.png`) });
  process.stdout.write(`  screenshot ${name}.png\n`);
};

const finished = async (reply: Locator): Promise<string> => {
  const first = reply.first();
  await first.waitFor({ timeout: STEP_TIMEOUT_MS });
  let said = "";
  await waitFor("the reply to finish", async () => {
    const now = ((await first.textContent()) ?? "").trim();
    const done = now === said && now.length > DONE_PREFIX.length;
    said = now;
    return done;
  });
  return said;
};

const settings = async (tab: Page) => {
  await tab.goto(`${WEB}/settings/connections#browser`);
  await tab.getByText("Your browser").first().waitFor({ timeout: 60_000 });
  await tab.locator("#browser").scrollIntoViewIfNeeded();
};

const connectSteps = async (tab: Page, command: string) => {
  step("Settings: your browser, not connected yet");
  await settings(tab);
  check(
    await tab.getByText("Not connected").first().isVisible(),
    'Settings says "Not connected"'
  );
  await shootSection(tab, "settings-1-not-connected");

  step("Install: the person's browser opens its extensions page");
  openPersonBrowser(command, `${siteUrl}/login`);
  await sleep(4000);
  await tab.getByRole("button", { name: "Open extensions page" }).click();
  await sleep(2500);
  await shootSection(tab, "settings-2-install");
  shootScreen("browser-1-extensions-page");

  step("Connect: pairing in the person's browser, then the check");
  await tab.getByRole("button", { name: "Connect your browser" }).click();
  const working = await tab
    .getByText("Connected · working")
    .first()
    .waitFor({ timeout: 60_000 })
    .then(() => true)
    .catch(() => false);
  check(working, 'the check says "Connected · working"');
  await shootSection(tab, "settings-3-connected");
  shootScreen("browser-2-paired");
};

const homeChat = async (tab: Page) => {
  step("Home chat: reads the site where the person is signed in");
  await tab.goto(`${WEB}/dashboard`);
  const message = tab.getByLabel("Message Handoff");
  await message.waitFor({ timeout: STEP_TIMEOUT_MS });
  await message.fill(CHAT_ASK);
  await message.press("Enter");
  const said = await finished(tab.getByText(DONE_PREFIX, { exact: false }));
  process.stdout.write(`  chat: ${said}\n`);
  await shoot(tab, "chat-own-browser");
  check(said.includes(SIGNED_IN), "the chat used the person's sign-in");
  await sleep(1500);
  shootScreen("browser-3-chat-group");
};

const task = async (tab: Page) => {
  step("A task's lead posts, as the person, from a named tab group");
  await handOff(tab, TASK_ASK);
  const said = await finished(tab.getByText(DONE_PREFIX, { exact: false }));
  process.stdout.write(`  thread: ${said}\n`);
  await shoot(tab, "task-own-browser");
  check(
    posted.includes(`ana: message=${POST_TEXT}`),
    `the site received the post as the person (${posted.join(", ") || "nothing"})`
  );
  await sleep(1500);
  shootScreen("browser-4-task-group");
};

const offAndOn = async (tab: Page, command: string) => {
  step("The check fails with the browser closed, passes once it's back");
  await closePersonBrowser();
  await settings(tab);
  await tab.getByRole("button", { name: "Check", exact: true }).click();
  const fix = await tab
    .getByText("Turn on the Handoff extension", { exact: false })
    .first()
    .waitFor({ timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  check(fix, "the failed check says what to fix");
  await shootSection(tab, "settings-4-check-fails");
  openPersonBrowser(command, "about:blank");
  let back = false;
  for (let tries = 0; tries < 12 && !back; tries += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: the extension reconnects on its own clock
    await sleep(5000);
    await tab.getByRole("button", { name: "Check", exact: true }).click();
    back = await tab
      .getByText("Connected · working")
      .first()
      .waitFor({ timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
  }
  check(back, "reopened, the extension connected again by itself");
  await shootSection(tab, "settings-5-check-passes");
};

// ---- run ----------------------------------------------------------------------------
let exitCode = 1;
const browser = await chromium.launch();
let served: Awaited<ReturnType<typeof serveSite>> | undefined;
try {
  if (!display) {
    throw new Error(
      "Run under a display (xvfb-run): the person's browser is headed."
    );
  }
  if (!existsSync(join(EXTENSION, "manifest.json"))) {
    throw new Error(
      `No bundled extension at ${EXTENSION}: run build:resources.`
    );
  }
  const command = writeBrowserCommand();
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

  await connectSteps(tab, command);
  await homeChat(tab);
  await task(tab);
  await offAndOn(tab, command);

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
  await closePersonBrowser();
  host.process.kill("SIGTERM");
  await host.exited;
  llm.stop();
}
process.exit(exitCode);
