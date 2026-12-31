/**
 * Desktop e2e: Handoff itself uses the browser, in the Home chat and as a
 * task's lead (docs/browser.md "Every agent"). The built host on a fake
 * computer, and a scripted model that calls the browser tools the
 * orchestrator is given, so every step runs for real: Convex calls the
 * runtime's browser proxy, which drives the Playwright MCP server attached
 * to the Browser (the person's Chromium with Handoff's extension, headed
 * under Xvfb), against a local site.
 *
 * 1. Home chat: "go to <site>/board and click Show order 4821". The chat
 *    lists browser tools, opens the page, clicks the button (a look), and
 *    answers with what the page then showed; the thread says "used the
 *    browser · opened …"; the tab is in the person's browser, where the
 *    person can watch it. On a build where the chat had no browser it
 *    answered "I can't click around in your browser": this fails there.
 * 2. Task: "Mark order 4821 ready". The task's lead opens the page and
 *    clicks Mark ready (a change, outside the Ask me first list): the site
 *    receives it, and the thread relays what the page said.
 *
 * Run: xvfb-run -a -s "-screen 0 2600x1800x24" bun apps/desktop/e2e/browser-chat.ts
 * (after `bun run build:resources`).
 * E2E_SHOTS: where the screenshots go (2x).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { adminKeyOf, startHost, tableRows, WEB } from "./lib/host.ts";
import type { ChatMessage, ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  conversationText,
  messageText,
  serveChatCompletions,
  stepName,
  stepResponse,
  textJson,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";
import { personBrowser, shootPersonTab } from "./lib/person-browser.ts";

const FAKE_LLM_PORT = 14_996;
const TITLE_PROMPT_START = "You name chat conversations.";
const ORDER_LINE = "Order 4821: 12 croissants, ready at 9:30";
const MARKED_LINE = "Order 4821 marked ready";
const CHAT_ASK = "go to the orders board and click Show order 4821";
const TASK_ASK = "Mark order 4821 ready on the orders board";
const NO_BROWSER = "I can't click around in your browser from this chat.";
const DONE_PREFIX = "Done: ";

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-browser-chat-"));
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

// ---- the site --------------------------------------------------------------------
const BOARD = `<!doctype html><html><head><title>Orders board</title>
<style>body{font-family:system-ui;margin:0;background:#f6f1e9;color:#2b2118}
header{background:#2b2118;color:#f6f1e9;padding:18px 36px;font-size:20px;font-weight:600}
main{padding:28px 36px;display:grid;gap:14px;max-width:560px}
button{font:inherit;padding:8px 14px;border-radius:6px;border:1px solid #2b2118;background:#fff;cursor:pointer;justify-self:start}</style>
</head><body><header>Fern Coffee</header><main><h1>Orders board</h1>
<button id="show">Show order 4821</button><p id="details"></p>
<button id="ready">Mark ready</button><p id="status"></p>
<script>
document.getElementById("show").onclick = () => {
  document.getElementById("details").textContent = ${JSON.stringify(ORDER_LINE)};
};
document.getElementById("ready").onclick = async () => {
  const answer = await fetch("/board/ready", { method: "POST", body: "4821" });
  document.getElementById("status").textContent = answer.ok ? ${JSON.stringify(MARKED_LINE)} : "Not saved";
};
</script></main></body></html>`;

const marked: string[] = [];

const serveSite = async () => {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://shop");
    if (request.method === "POST" && url.pathname === "/board/ready") {
      let body = "";
      request.on("data", (chunk: Buffer) => {
        body += chunk.toString();
      });
      request.on("end", () => {
        marked.push(body);
        response.writeHead(201);
        response.end("ok");
      });
      return;
    }
    // The board takes a moment, so the live step can be seen.
    setTimeout(() => {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(BOARD);
    }, 1500);
  });
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", done);
  });
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}/board` };
};

// ---- the model -----------------------------------------------------------------
let siteUrl = "";
const calls: string[] = [];
const offeredTools: string[][] = [];

/** The latest tool answer the model got. */
const lastToolAnswer = (messages: ChatMessage[]): string =>
  messageText(
    [...messages].reverse().find((message) => message.role === "tool") ?? {
      role: "tool",
    }
  );

/** A button's ref in a snapshot (JSON-escaped quotes or not). */
const refOf = (text: string, name: string): string | undefined =>
  new RegExp(
    `button \\\\?"${name}\\\\?"[^\\n]*?\\[ref=(?<ref>\\w+)\\]`,
    "u"
  ).exec(text)?.groups?.ref;

const lineOf = (text: string, line: string): string =>
  text.includes(line) ? line : "not on the page";

/** The Home chat: open the board, click Show, answer from the page. */
const chatStep = (request: ChatRequest, offered: string[]): Step => {
  if (!offered.includes("browser_navigate")) {
    return { text: NO_BROWSER };
  }
  const turn = turnTools(request.messages);
  if (!turn.includes("browser_navigate")) {
    return toolCall("browser_navigate", { url: siteUrl });
  }
  const answer = lastToolAnswer(request.messages);
  if (!turn.includes("browser_click")) {
    return toolCall("browser_click", {
      element: "Show order 4821",
      target: refOf(answer, "Show order 4821") ?? "missing",
      effect: "look",
    });
  }
  return { text: `${DONE_PREFIX}${lineOf(answer, ORDER_LINE)}` };
};

/** A task's lead: open the board, click Mark ready, relay what it said. */
const taskStep = (request: ChatRequest, offered: string[]): Step => {
  const turn = turnTools(request.messages);
  if (turn.includes("post_message")) {
    return toolCall("wait", { on: "person", reason: "your next ask" });
  }
  if (!offered.includes("browser_navigate")) {
    return toolCall("post_message", { text: `${DONE_PREFIX}${NO_BROWSER}` });
  }
  if (!turn.includes("browser_navigate")) {
    return toolCall("browser_navigate", { url: siteUrl });
  }
  const answer = lastToolAnswer(request.messages);
  if (!turn.includes("browser_click")) {
    return toolCall("browser_click", {
      element: "Mark ready",
      target: refOf(answer, "Mark ready") ?? "missing",
      effect: "change",
      summary: "Mark order 4821 ready",
      ask_first: "none",
    });
  }
  return toolCall("post_message", {
    text: `${DONE_PREFIX}${lineOf(answer, MARKED_LINE)}`,
  });
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  if (
    String(request.messages[0]?.content ?? "").startsWith(TITLE_PROMPT_START)
  ) {
    calls.push("title");
    return textJson(request, JSON.stringify("Orders board"));
  }
  const offered = (request.tools ?? []).map((item) => item.function.name);
  const asked = conversationText(request.messages);
  const next = asked.includes(TASK_ASK)
    ? taskStep(request, offered)
    : chatStep(request, offered);
  offeredTools.push(offered.filter((name) => name.startsWith("browser_")));
  calls.push(
    `${stepName(next)} <- ${lastToolAnswer(request.messages).slice(0, 3000)}`
  );
  return stepResponse(request, next, signal);
});

// ---- host --------------------------------------------------------------------
const { bin, dataDir, home, hostEnvironment } = makeFakeComputer(OUT, "path");
const person = personBrowser({ bin, home });
const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);

const shoot = async (page: Page, name: string) => {
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  process.stdout.write(`  screenshot ${name}.png\n`);
};

/** The person's tab on the board (in the Browser), once it shows `line`. */
const watchTab = async (line: string, name: string) => {
  const look = await person.look();
  try {
    let tab: Page | undefined;
    await waitFor("the board in the Browser", async () => {
      const pages = look.pages.filter((page) => page.url().startsWith(siteUrl));
      // What the tab shows (the page's script holds the line too).
      const shows = await Promise.all(
        pages.map(async (page) => {
          try {
            return await page.getByText(line).first().isVisible();
          } catch {
            return false;
          }
        })
      );
      tab = pages.find((_, index) => shows[index]);
      return tab !== undefined;
    }).catch(() => undefined);
    check(
      tab !== undefined,
      `the person can watch the tab: it shows "${line}"`
    );
    if (tab) {
      await shootPersonTab(tab, join(SHOTS, `${name}.png`));
      process.stdout.write(`  screenshot ${name}.png\n`);
    }
  } finally {
    await look.done().catch(() => undefined);
  }
};

/** A reply's text once it stops streaming. */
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

const browserLines = async (): Promise<string[]> =>
  (await tableRows(adminKeyOf(dataDir), "threadActivities", 500))
    .map((row) => String(row.text ?? ""))
    .filter((text) => text.startsWith("used the browser"));

const homeChat = async (page: Page) => {
  await page.goto(`${WEB}/dashboard`);
  const message = page.getByLabel("Message Handoff");
  await message.waitFor({ timeout: STEP_TIMEOUT_MS });
  await message.fill(CHAT_ASK);
  await message.press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  // The live step while the page loads.
  const live = await page
    .getByText("Opening 127.0.0.1", { exact: false })
    .first()
    .waitFor({ timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  check(live, 'the chat shows the step live ("Opening 127.0.0.1")');
  if (live) {
    await shoot(page, "chat-browser-live");
  }
  const said = await finished(
    page.getByText(DONE_PREFIX, { exact: false }).or(page.getByText(NO_BROWSER))
  );
  process.stdout.write(`  chat: ${said}\n`);
  await shoot(page, "chat-browser-answer");
  check(
    offeredTools.some((names) => names.includes("browser_click")),
    "the chat's lead was given the browser tools"
  );
  check(
    !said.includes(NO_BROWSER),
    "the chat never says it can't use the browser"
  );
  check(
    said.includes(ORDER_LINE),
    "the chat answered from the page after its click"
  );
  await watchTab(ORDER_LINE, "chat-browser-window");
};

const task = async (page: Page) => {
  await handOff(page, TASK_ASK);
  const said = await finished(page.getByText(DONE_PREFIX, { exact: false }));
  process.stdout.write(`  thread: ${said}\n`);
  await shoot(page, "task-browser-thread");
  check(
    said.includes(MARKED_LINE),
    "the task's lead relayed what the page said"
  );
  check(marked.includes("4821"), "the site received Mark ready (a change)");
  await watchTab(MARKED_LINE, "task-browser-window");
};

// ---- run ---------------------------------------------------------------------------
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
  const page = await context.newPage();
  await page.goto(openUrl);
  await finishOnboarding(page);
  step("The Browser: the person's Chrome, connected in Settings");
  await person.open();
  check(await person.connect(page), 'Settings says "Connected · working"');

  step("Home chat: go to a page and click a button");
  await homeChat(page);
  step("a task's lead: open the page and make a change");
  await task(page);

  const lines = await browserLines();
  process.stdout.write(`  browser lines: ${lines.join(" | ")}\n`);
  check(
    lines.some((text) => text.includes("127.0.0.1")),
    'the thread says "used the browser · opened …"'
  );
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
  writeFileSync(join(OUT, "model-calls.log"), calls.join("\n"));
  served?.server.close();
  await browser.close();
  await person.close();
  host.process.kill("SIGTERM");
  await host.exited;
  llm.stop();
}
process.stdout.write(`out: ${OUT}\n`);
process.exit(exitCode);
