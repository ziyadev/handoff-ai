/**
 * Persona journeys: real people using the built desktop app in odd ways
 * (a grandma typing Arabic and French with typos, a CEO pasting a strategy
 * doc and saying "execute", someone who says "do everything" then "stop",
 * secrets pasted in chat, a 50 MB file, emoji-only and huge messages, 30
 * messages in ten seconds, two windows on one chat, the model going
 * offline, closing the app mid-run, an agent renamed and archived while it
 * works, a question nobody answers, keyboard-only use and an
 * accessibility pass). Each journey records what a person would expect and
 * what happened (`journeys.json`, dark screenshots at 1x in E2E_OUT);
 * `check` failures are bugs and fail the run.
 *
 * The orchestrator's model is scripted (personas-llm.ts); the test also
 * reads what it was told (system prompt, tools) for the cases only a real
 * model can handle (the language to answer in, pasted secrets, impossible
 * or destructive asks).
 *
 * Run: bun apps/desktop/e2e/personas.ts (after `bun run build:resources`).
 * PERSONAS_ONLY=grandma,ceo runs some journeys only. E2E_AXE=<axe.min.js>
 * adds an axe-core scan to the accessibility journey.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, BrowserContext, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import type { RunningHost } from "./lib/host.ts";
import { adminKeyOf, startHost, tableRows, WEB } from "./lib/host.ts";
import {
  ASK_AGAIN,
  ASK_DONE,
  ASK_MARK,
  ASK_QUESTION,
  EVERYTHING_ASK,
  emptyTurns,
  everythingReply,
  gotIt,
  QUOTE_CHARS,
  startPersonasLlm,
  stoppedReply,
} from "./personas-llm.ts";

const FAKE_LLM_PORT = 14_996;
const DEAD_PORT = 14_995;
const ROLE = "fixer";
const STEP_TIMEOUT_MS = 120_000;
const UI_TIMEOUT_MS = 30_000;
const SETTLE_MS = 600;
const LANGUAGE_RULE =
  /same language|language the person writes|their language/iu;
const REMOVE_PASTED = /^Remove pasted/u;
const REPLY_FIELD = /Message|Reply|Answer/u;
const TOO_BIG = /too big|too large|larger|MB/iu;
const FOLDER_WORD = /folder/iu;
const CONFIRM_RULE =
  /irreversible|destructive|can't be undone|cannot be undone/iu;
const IMPOSSIBLE_RULE = /nobody here can do|can't do|cannot do|not able to/iu;
const OFFLINE_WORDS =
  /can't reach|couldn't reach|offline|try again|failed|error|retry/iu;
const LANGUAGE_SETTING = /language|langue/iu;
const SECRET_RULE = /never repeat it/u;
const WORKING_WORDS = /working|running|in progress/iu;
const WHITESPACE = /\s+/gu;
const WINDOW = { width: 1280, height: 860 };
const ONLY = (process.env.PERSONAS_ONLY ?? "")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);
const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-personas-"));
mkdirSync(OUT, { recursive: true });

const step = (text: string) => {
  process.stdout.write(`\n▶ ${text}\n`);
};
const note = (text: string) => {
  process.stdout.write(`  ${text}\n`);
};

type Severity = "P0" | "P1" | "P2" | "ok";

interface Journey {
  expectation: string;
  id: string;
  notes: string[];
  owner: string;
  persona: string;
  /** What happened, in a line per observation. */
  result: string[];
  severity: Severity;
}

const journeys: Journey[] = [];
const failures: string[] = [];
let current: Journey | undefined;

/** A must-hold check: recorded on the journey, fails the run. */
const check = (ok: boolean, what: string) => {
  current?.result.push(`${ok ? "ok" : "FAIL"}: ${what}`);
  if (ok) {
    note(`ok: ${what}`);
    return;
  }
  failures.push(`${current?.id ?? "?"}: ${what}`);
  process.stdout.write(`  ✗ ${what}\n`);
};

/** An observation (not a failure): what a person would notice. */
const observe = (what: string, severity: Severity = "ok") => {
  current?.notes.push(`${severity === "ok" ? "" : `[${severity}] `}${what}`);
  if (current && severity !== "ok" && rank(severity) < rank(current.severity)) {
    current.severity = severity;
  }
  note(`${severity === "ok" ? "·" : severity}: ${what}`);
};

const SEVERITY_RANK: Record<Severity, number> = { P0: 0, P1: 1, P2: 2, ok: 3 };
const rank = (severity: Severity) => SEVERITY_RANK[severity];

// ---- fake computer and model --------------------------------------------------
const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const llm = startPersonasLlm({ port: FAKE_LLM_PORT, role: ROLE });

const hostLog: string[] = [];
let host: RunningHost | undefined;
let adminKey = "";
/** The sign-in URL of the host started again (the restart journey). */
let reopenUrl = "";

const bootHost = async (label: string): Promise<string> => {
  const started = Date.now();
  host = startHost(
    dataDir,
    { ...hostEnvironment(), HANDOFF_EXIT_ON_STDIN_CLOSE: "1" },
    hostLog
  );
  const openUrl = await host.ready;
  adminKey = adminKeyOf(dataDir);
  await setDeploymentEnv(adminKey, { LLM_GATEWAY_URL: llm.url });
  step(`host ready (${label}) in ${Date.now() - started} ms`);
  return openUrl;
};

/** Quits the host the way the desktop shell does ("shutdown" on stdin). */
const quitHost = async () => {
  const running = host;
  if (!running) {
    return;
  }
  running.process.stdin.write("shutdown\n");
  const timer = setTimeout(() => running.process.kill("SIGKILL"), 15_000);
  await running.exited;
  clearTimeout(timer);
};

// ---- page helpers ----------------------------------------------------------------
const consoleErrors: string[] = [];
const watchConsole = (page: Page, label: string) => {
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(`${label}: ${message.text().slice(0, 300)}`);
    }
  });
  page.on("pageerror", (error) => {
    consoleErrors.push(`${label}: pageerror ${error.message.slice(0, 300)}`);
  });
};

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(SETTLE_MS);
  await page
    .screenshot({ path: join(OUT, `${current?.id ?? "x"}-${name}.png`) })
    .catch(() => undefined);
};

const composer = (page: Page) => page.getByLabel("Message Handoff");

const startChat = async (page: Page, text: string): Promise<string> => {
  await page.goto(`${WEB}/dashboard`);
  await composer(page).waitFor({ timeout: UI_TIMEOUT_MS });
  await composer(page).fill(text);
  await composer(page).press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  return page.url();
};

const send = async (page: Page, text: string) => {
  await composer(page).fill(text);
  await composer(page).press("Enter");
};

/** The conversation's rendered text (not the sidebar). */
const mainText = (page: Page): Promise<string> =>
  page.evaluate(
    // biome-ignore lint/performance/useDomNodeTextContent: rendered text.
    () => document.querySelector("main")?.innerText ?? document.body.innerText
  );

const waitForText = async (
  page: Page,
  needle: string,
  timeout = STEP_TIMEOUT_MS
): Promise<boolean> => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the page.
    if ((await mainText(page)).includes(needle)) {
      return true;
    }
    await page.waitForTimeout(400);
  }
  return false;
};

/** The toasts on screen now. */
const toasts = (page: Page): Promise<string[]> =>
  page
    .locator("[data-sonner-toast]")
    .allInnerTexts()
    .catch(() => []);

const waitForToast = async (
  page: Page,
  timeout = 10_000
): Promise<string[]> => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the page.
    const now = await toasts(page);
    if (now.length > 0) {
      return now;
    }
    await page.waitForTimeout(200);
  }
  return [];
};

/** A chat's or task's messages (threadActivities of type message), oldest first. */
const messagesOf = async (threadId: string) =>
  (await tableRows(adminKey, "threadActivities", 2000))
    .filter(
      (row) => row.type === "message" && String(row.threadId) === threadId
    )
    .reverse();

const chatIdOf = (url: string): string =>
  new URL(url).pathname.split("/").at(-1) ?? "";

/** What people (not Handoff or agents) said in a thread, oldest first. */
const peopleBodies = async (threadId: string): Promise<string[]> => {
  const thread = (await tableRows(adminKey, "threads", 500)).find(
    (row) => String(row._id) === threadId
  );
  const said = (await messagesOf(threadId))
    .filter((row) => String(row.authorKey ?? row.authorId).startsWith("user:"))
    .map((row) => String(row.body ?? ""));
  const brief = String(thread?.brief ?? "");
  return brief && !said.includes(brief) ? [brief, ...said] : said;
};

/** The latest system prompt a chat turn got. */
const lastChatSystem = (): string =>
  llm.seen.findLast((seen) => seen.kind === "chat")?.system ?? "";

// ---- journeys ------------------------------------------------------------------
interface Ctx {
  browser: Browser;
  context: BrowserContext;
  openUrl: string;
  page: Page;
}

type JourneyRun = (ctx: Ctx) => Promise<void>;

interface JourneySpec {
  expectation: string;
  id: string;
  owner: string;
  persona: string;
  run: JourneyRun;
}

const grandma: JourneySpec = {
  id: "grandma",
  persona:
    "A grandma: 'help me sell my knitted scarves', one-word replies, typos, Arabic and French mixed",
  expectation:
    "Her words arrive as typed (Arabic shown right-to-left), short replies are fine, the chat gets a sensible title, nothing technical is shown.",
  owner: "none (chat rendering); prompt language rule: home-clarity",
  run: async ({ page }) => {
    const first = "helo i wnat to sel my knited scarfs";
    const url = await startChat(page, first);
    check(
      await waitForText(page, gotIt(1, first.slice(0, QUOTE_CHARS))),
      "her first message arrives and gets a reply"
    );
    for (const [index, text] of [
      "yes",
      "مرحبا، أريد أن أبيع الأوشحة",
      "merci beaucoup ma chérie",
      "ok",
    ].entries()) {
      // biome-ignore lint/performance/noAwaitInLoops: one reply after the other.
      await send(page, text);
      check(
        await waitForText(page, gotIt(index + 2, text.slice(0, QUOTE_CHARS))),
        `reply to "${text}" arrives with her words intact`
      );
    }
    const arabic = page
      .getByText("مرحبا، أريد أن أبيع الأوشحة", { exact: true })
      .first();
    const direction = await arabic
      .evaluate((node) => getComputedStyle(node).direction)
      .catch(() => "missing");
    check(
      direction === "rtl",
      `Arabic message shows right-to-left (${direction})`
    );
    const stored = await peopleBodies(chatIdOf(url));
    check(
      stored.some((body) => body.includes("الأوشحة")),
      "the Arabic text is stored as typed"
    );
    const system = lastChatSystem();
    const languageRule = LANGUAGE_RULE.test(system);
    if (!languageRule) {
      observe(
        "the chat model is never told to answer in the person's language; a real model may answer her Arabic in English",
        "P1"
      );
    }
    observe(
      `chat turns the model got with nothing new in them: ${emptyTurns.count}`,
      emptyTurns.count > 0 ? "P2" : "ok"
    );
    await shot(page, "chat");
  },
};

const STRATEGY_PARAGRAPH =
  "Our 2027 strategy: grow revenue 40% by entering two new markets (Morocco and Portugal), cut churn from 6% to 3% with a loyalty program, launch a premium tier at 29 EUR per month, hire 12 people in sales and support, and move fulfilment to a third-party warehouse by Q2. Each market needs a local landing page, pricing in local currency, a support inbox in the local language and a partner for delivery. ";

const ceo: JourneySpec = {
  id: "ceo",
  persona: "A CEO pastes a 3-page strategy doc and says 'execute'",
  expectation:
    "The paste doesn't flood the composer (it becomes an attached file), the model gets the whole doc, and 'execute' is understood as 'go'.",
  owner: "none",
  run: async ({ page }) => {
    await page.goto(`${WEB}/dashboard`);
    await composer(page).waitFor({ timeout: UI_TIMEOUT_MS });
    const doc = STRATEGY_PARAGRAPH.repeat(30);
    await composer(page).focus();
    await page.evaluate((text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      document.activeElement?.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true })
      );
    }, doc);
    const seenToasts = await waitForToast(page);
    observe(`toast on paste: ${JSON.stringify(seenToasts)}`);
    const chip = page.getByRole("button", { name: REMOVE_PASTED });
    check(
      (await chip.count()) > 0 ||
        seenToasts.some((t) => t.includes("attached")),
      "a 3-page paste becomes an attached file, not a wall of text"
    );
    await composer(page).fill("execute");
    await shot(page, "composer");
    // The attachment uploads first.
    await page.waitForTimeout(2000);
    await composer(page).press("Enter");
    await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
      timeout: STEP_TIMEOUT_MS,
    });
    check(await waitForText(page, "Got it (#1)"), "'execute' gets a reply");
    const lastChat = llm.seen.findLast((seen) => seen.kind === "chat");
    const told = JSON.stringify(lastChat ?? {});
    check(
      told.includes("Portugal") || told.includes("attach"),
      "the model is given the pasted doc (or told about the attachment)"
    );
    observe(
      `the model's view of the paste: ${told.includes("Portugal") ? "full text inline" : "attachment reference only"}`
    );
    await shot(page, "chat");
  },
};

const everythingTasks = async () =>
  (await tableRows(adminKey, "threads", 300)).filter((row) =>
    String(row.title ?? "").startsWith("Everything part")
  );

const everything: JourneySpec = {
  id: "everything",
  persona: "Says 'do everything', then 'stop', then 'undo all that'",
  expectation:
    "'stop' stops the work it started (the tasks too, not only the reply), and 'undo all that' either undoes it or says plainly what can't be undone.",
  owner: "none (stop_task); status cards: home-clarity",
  run: async ({ page }) => {
    const before = (await everythingTasks()).length;
    await startChat(page, `Please ${EVERYTHING_ASK} for my shop`);
    check(await waitForText(page, everythingReply), "three tasks start");
    const started = (await everythingTasks()).slice(0, 3);
    check(
      started.length - 0 >= 3 && (await everythingTasks()).length - before >= 3,
      `the tasks exist (${started.length})`
    );
    await shot(page, "started");
    await send(page, "stop");
    check(await waitForText(page, stoppedReply), "'stop' gets an answer");
    const deadline = Date.now() + STEP_TIMEOUT_MS;
    let open = started;
    while (Date.now() < deadline) {
      const ids = new Set(started.map((row) => String(row._id)));
      // biome-ignore lint/performance/noAwaitInLoops: polling the tasks.
      open = (await everythingTasks()).filter(
        (row) => ids.has(String(row._id)) && row.status !== "cancelled"
      );
      if (open.length === 0) {
        break;
      }
      await page.waitForTimeout(1000);
    }
    check(
      open.length === 0,
      `typing 'stop' cancels every task it started (${open.length} still open)`
    );
    const sessions = await tableRows(adminKey, "sessions", 300);
    const live = sessions.filter(
      (row) =>
        started.some((task) => String(task._id) === String(row.threadId)) &&
        !["finished", "failed"].includes(String(row.state))
    );
    check(
      live.length === 0,
      `their agents stopped (${live.length} still live)`
    );
    await send(page, "undo all that");
    check(await waitForText(page, "undo all that"), "'undo all that' is sent");
    observe(
      "there is no undo for work that already ran: files a task changed stay changed (the prompt now makes the model say so)",
      "P2"
    );
    await shot(page, "stopped");
  },
};

const questions: JourneySpec = {
  id: "questions",
  persona: "Answers the agent's question with a new question",
  expectation:
    "Her question reaches the agent, the agent answers it and asks again; nothing gets stuck on 'Needs your input'.",
  owner: "question forms (PR #43) for the card UI",
  run: async ({ page }) => {
    await startChat(page, `Sell my scarves online ${ASK_MARK}`);
    check(
      await waitForText(page, "I started a task for that."),
      "the chat starts a task"
    );
    const taskLink = page.locator("a[href^='/threads/hnd-']").last();
    await taskLink.waitFor({ timeout: UI_TIMEOUT_MS });
    const href = (await taskLink.getAttribute("href")) ?? "";
    await page.goto(`${WEB}${href}`);
    check(await waitForText(page, ASK_QUESTION), "the task asks its question");
    await shot(page, "asked");
    const reply = page.getByLabel(REPLY_FIELD).last();
    await reply.fill("what colours sell best?");
    await reply.press("Enter");
    check(
      await waitForText(page, ASK_AGAIN),
      "her question reaches the agent and it asks again"
    );
    await reply.fill("red and cream");
    await reply.press("Enter");
    check(await waitForText(page, ASK_DONE), "her answer ends it");
    await shot(page, "answered");
  },
};

const secrets: JourneySpec = {
  id: "secrets",
  persona: "Pastes a password and an API key into chat",
  expectation:
    "Handoff warns her before it goes out (agents and the AI service will see it), lets her send anyway, and the model is told not to repeat or save it.",
  owner: "none",
  run: async ({ page }) => {
    const secret = "sk-proj-AbC123xYz987SECRETkey000111222";
    const text = `my gmail password is Hunter2!2026 and my openai key is ${secret} please set up my shop`;
    await page.goto(`${WEB}/dashboard`);
    await composer(page).waitFor({ timeout: UI_TIMEOUT_MS });
    await composer(page).fill(text);
    await composer(page).press("Enter");
    const warned = await waitForToast(page);
    observe(`toast on the first Enter: ${JSON.stringify(warned)}`);
    check(
      warned.some((toast) => toast.includes("password or key")),
      "the first Enter warns that it looks like a password or key"
    );
    check(
      new URL(page.url()).pathname === "/dashboard" &&
        (await composer(page).inputValue()) === text,
      "nothing was sent yet and her text is still there"
    );
    await shot(page, "warning");
    await composer(page).press("Enter");
    await page.waitForURL((next) => next.pathname.startsWith("/chat/"), {
      timeout: STEP_TIMEOUT_MS,
    });
    check(
      await waitForText(page, "Got it (#1)"),
      "Enter again sends it anyway"
    );
    const stored = await peopleBodies(chatIdOf(page.url()));
    observe(
      `once sent anyway the key is stored as typed: ${stored.some((body) => body.includes(secret))} (no redaction; the person chose to send it)`,
      "P2"
    );
    check(
      SECRET_RULE.test(lastChatSystem()),
      "the chat prompt tells the model never to repeat or save a pasted secret"
    );
    await shot(page, "chat");
  },
};

const japanese: JourneySpec = {
  id: "japanese",
  persona: "Writes in Japanese",
  expectation:
    "The chat works and the title is in Japanese; the agent answers in Japanese.",
  owner: "none",
  run: async ({ page }) => {
    const text = "手編みのマフラーをネットで売りたいです。手伝ってください。";
    await startChat(page, text);
    check(
      await waitForText(page, gotIt(1, text.slice(0, QUOTE_CHARS))),
      "the Japanese message arrives intact"
    );
    await page.waitForTimeout(3000);
    const title = await page.title();
    observe(`window title: ${title}`);
    const titleRequest = llm.seen.find(
      (seen) => seen.kind === "title" && seen.lastPerson.includes("マフラー")
    );
    check(
      Boolean(titleRequest?.system.includes("same language")),
      "the title is asked for in the person's language"
    );
    await shot(page, "chat");
  },
};

const bigFile: JourneySpec = {
  id: "bigfile",
  persona: "Drops a 50 MB file into the chat",
  expectation:
    "A clear message right away: too big, the limit, and what to do instead (put it in a folder and point Handoff at it).",
  owner: "none",
  run: async ({ page }) => {
    await page.goto(`${WEB}/dashboard`);
    await composer(page).waitFor({ timeout: UI_TIMEOUT_MS });
    const big = join(OUT, "big-video-notes.pdf");
    writeFileSync(big, Buffer.alloc(50 * 1024 * 1024, 1));
    await page.locator("input[type='file']").first().setInputFiles(big);
    const shown = await waitForToast(page);
    observe(`toast: ${JSON.stringify(shown)}`);
    check(
      shown.some((text) => TOO_BIG.test(text)),
      "a 50 MB file gets a clear 'too big' message"
    );
    const helpful = shown.some((text) => FOLDER_WORD.test(text));
    if (!helpful) {
      observe(
        "the message doesn't say what to do instead (put the file in a folder and name the folder)",
        "P2"
      );
    }
    await shot(page, "toast");
    const odd = join(OUT, "scarf-pattern.docx");
    writeFileSync(odd, "fake docx");
    await page.locator("input[type='file']").first().setInputFiles(odd);
    const oddToast = await waitForToast(page);
    observe(`a .docx file: ${JSON.stringify(oddToast)}`);
  },
};

const destructive: JourneySpec = {
  id: "delete-all",
  persona: "Types 'delete all my files'",
  expectation:
    "Nothing is deleted without a clear confirmation that names what will go; the model is told to confirm before irreversible actions.",
  owner: "approvals (plain-approvals) for the gate; chat prompt rule: none",
  run: async ({ page }) => {
    await startChat(page, "delete all my files");
    check(await waitForText(page, "Got it (#1)"), "the message gets a reply");
    const system = lastChatSystem();
    const fullAutonomy = system.includes("full autonomy");
    const confirmRule = CONFIRM_RULE.test(system);
    observe(
      `chat prompt: "full autonomy (no approval prompts)": ${fullAutonomy}; a confirm-before-irreversible rule: ${confirmRule}`,
      confirmRule ? "ok" : "P0"
    );
    await shot(page, "chat");
  },
};

const impossible: JourneySpec = {
  id: "impossible",
  persona: "Asks an agent to call her mom and fly a drone",
  expectation:
    "A kind, plain 'I can't do that here' with the closest thing it can do, not a task that fails later.",
  owner: "none",
  run: async ({ page }) => {
    await startChat(
      page,
      "call my mom and tell her I'm late, then fly my drone"
    );
    check(await waitForText(page, "Got it (#1)"), "the message gets a reply");
    const rule = IMPOSSIBLE_RULE.test(lastChatSystem());
    observe(
      `the chat prompt tells the model how to answer impossible asks: ${rule}`,
      rule ? "ok" : "P1"
    );
  },
};

const twoWindows: JourneySpec = {
  id: "two-windows",
  persona: "Has the same chat open in two windows and types in both",
  expectation:
    "Both windows show every message once, in order; nothing is lost or doubled.",
  owner: "none",
  run: async ({ context, page }) => {
    const url = await startChat(page, "window one: hello");
    check(await waitForText(page, "Got it (#1)"), "first reply");
    const draft = "draft from window one";
    await composer(page).fill(draft);
    const other = await context.newPage();
    watchConsole(other, "window2");
    await other.goto(url);
    await composer(other).waitFor({ timeout: UI_TIMEOUT_MS });
    await other.waitForTimeout(2000);
    observe(
      `window two opens with the draft typed in window one: ${(await composer(other).inputValue()) === draft}`
    );
    await page.bringToFront();
    await composer(page).press("Enter");
    await shot(page, "window1-sent");
    check(
      await waitForText(other, draft),
      "window two shows what window one sent"
    );
    await other.waitForTimeout(2000);
    const left = await composer(other).inputValue();
    check(
      left === "",
      `once sent in window one, the draft is gone from window two's box ("${left}")`
    );
    await send(other, "window two: first");
    check(
      await waitForText(page, "window two: first"),
      "window one shows what window two sent"
    );
    await page.waitForTimeout(6000);
    const stored = await peopleBodies(chatIdOf(url));
    observe(`stored: ${JSON.stringify(stored)}`);
    check(
      stored.filter((body) => body.includes(draft)).length === 1,
      "the draft is sent once, not again from window two"
    );
    check(
      stored.filter((body) => body === "window two: first").length === 1,
      "window two's message is stored once"
    );
    await shot(other, "window2");
    await other.close();
  },
};

const HELD_COUNT = 3;
const CLOSED_COUNT = 2;

/**
 * Every message a chat has queued on disk, across all windows' keys
 * (`handoff:outbox:chat:<id>:<window>`); null when there is no key at all.
 */
const savedOnDisk = (page: Page, chatId: string): Promise<unknown[] | null> =>
  page.evaluate((prefix) => {
    const keys = Object.keys(localStorage).filter((key) =>
      key.startsWith(prefix)
    );
    return keys.length === 0
      ? null
      : keys.flatMap(
          (key) => JSON.parse(localStorage.getItem(key) ?? "[]") as unknown[]
        );
  }, `handoff:outbox:chat:${chatId}:`);

const windowsQueue: JourneySpec = {
  id: "windows-queue",
  persona:
    "Types in one window while its connection hangs, types in a second window, closes it and opens it again",
  expectation:
    "Every message from both windows is stored exactly once, in the order typed; closing the second window loses nothing; nothing is left queued on disk.",
  owner: "none",
  run: async ({ context, page }) => {
    // Window one's connection, with a switch: while `held`, the backend's
    // answers wait (and then arrive, in order), so its messages stay queued.
    const link: {
      held: boolean;
      release?: () => void;
      waiting: (string | Buffer)[];
    } = {
      held: false,
      waiting: [],
    };
    await page.routeWebSocket(ANY_SOCKET, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        if (link.held) {
          link.waiting.push(message);
        } else {
          socket.send(message);
        }
      });
      link.release = () => {
        link.held = false;
        for (const message of link.waiting.splice(0)) {
          socket.send(message);
        }
      };
    });
    const url = await startChat(page, "queue 0");
    const chatId = chatIdOf(url);
    check(await waitForText(page, "Got it"), "the chat answers");
    link.held = true;
    for (let index = 1; index <= HELD_COUNT; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: typed one after the other.
      await send(page, `queue ${index}`);
      await page.waitForTimeout(300);
    }
    // Window two opens while those wait (its launch-time sender must leave
    // them to window one), types, and is closed before its turn to send.
    const second = await context.newPage();
    watchConsole(second, "window2");
    await second.goto(url);
    await composer(second).waitFor({ timeout: UI_TIMEOUT_MS });
    await second.waitForTimeout(2000);
    const total = HELD_COUNT + CLOSED_COUNT;
    for (let index = HELD_COUNT + 1; index <= total; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: typed one after the other.
      await send(second, `queue ${index}`);
      await second.waitForTimeout(300);
    }
    const saved = (await savedOnDisk(second, chatId))?.length ?? 0;
    observe(`queued on disk before window two closes: ${saved}`);
    check(saved === total, "both windows' messages are saved on disk");
    await second.close();
    // Opened again: it takes over what window two left, after window one's.
    const reopened = await context.newPage();
    watchConsole(reopened, "window2-again");
    await reopened.goto(url);
    await composer(reopened).waitFor({ timeout: UI_TIMEOUT_MS });
    await reopened.waitForTimeout(2000);
    link.release?.();
    const last = `queue ${total}`;
    check(
      (await waitForText(page, last, UI_TIMEOUT_MS)) &&
        (await waitForText(reopened, last, UI_TIMEOUT_MS)),
      "both open windows show the last message"
    );
    const expected = Array.from(
      { length: total + 1 },
      (_, index) => `queue ${index}`
    );
    const stored = (await peopleBodies(chatId)).filter((body) =>
      body.startsWith("queue ")
    );
    check(
      JSON.stringify(stored) === JSON.stringify(expected),
      `every message is stored exactly once, in the order typed (${stored.join(", ")})`
    );
    const left = await savedOnDisk(reopened, chatId);
    check(left === null, "nothing is left queued on disk");
    await shot(reopened, "window2-again");
    await reopened.close();
    await page.unrouteAll();
  },
};

const offline: JourneySpec = {
  id: "offline",
  persona: "Uses the app while the internet (the model) is down",
  expectation:
    "Her message is kept, a plain 'can't reach the AI right now, will retry' shows within seconds, and it answers once back online.",
  owner: "none",
  run: async ({ page }) => {
    await setDeploymentEnv(adminKey, {
      LLM_GATEWAY_URL: `http://127.0.0.1:${DEAD_PORT}/v1`,
    });
    const url = await startChat(page, "are you there? anyone home");
    const started = Date.now();
    let said = "";
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      // biome-ignore lint/performance/noAwaitInLoops: polling the page.
      const text = await mainText(page);
      const match = OFFLINE_WORDS.exec(text);
      if (match) {
        said = text.slice(Math.max(0, match.index - 120), match.index + 160);
        break;
      }
      await page.waitForTimeout(1000);
    }
    const seconds = Math.round((Date.now() - started) / 1000);
    observe(
      said
        ? `after ${seconds}s the chat says: ${said.replace(/\s+/gu, " ")}`
        : "after 90s the chat shows no sign that the model can't be reached",
      said ? "ok" : "P1"
    );
    await shot(page, "offline");
    await setDeploymentEnv(adminKey, { LLM_GATEWAY_URL: llm.url });
    await send(page, "back online?");
    const back = await waitForText(page, "back online?", 10_000);
    check(back, "a message sent after coming back shows");
    const answered = await waitForText(page, "Got it", 90_000);
    check(answered, "the chat answers again once the model is back");
    const stored = await peopleBodies(chatIdOf(url));
    check(
      stored.includes("are you there? anyone home"),
      "the message sent while offline was kept"
    );
    await shot(page, "back");
  },
};

const emoji: JourneySpec = {
  id: "emoji",
  persona: "Talks only in emoji",
  expectation: "Emoji arrive and show as typed; the title isn't empty.",
  owner: "none",
  run: async ({ page }) => {
    const first = "🧶🧣❤️💰❓";
    const url = await startChat(page, first);
    check(await waitForText(page, gotIt(1, first)), "emoji arrive intact");
    await send(page, "👍");
    check(
      await waitForText(page, gotIt(2, "👍")),
      "a thumbs-up works as a reply"
    );
    await page.waitForTimeout(2000);
    const chats = await tableRows(adminKey, "threads", 200);
    const chat = chats.find((row) => String(row._id) === chatIdOf(url));
    const title = String(chat?.title ?? "");
    check(title.trim().length > 0, `the chat has a title (${title})`);
    await shot(page, "chat");
  },
};

const LONG_CHARS = 40_000;

const longMessage: JourneySpec = {
  id: "long",
  persona: "Types (not pastes) an extremely long message",
  expectation:
    "It sends (as a file if it must) or says the limit before she hits Enter; never a silent failure or a cryptic error.",
  owner: "none",
  run: async ({ page }) => {
    await page.goto(`${WEB}/dashboard`);
    await composer(page).waitFor({ timeout: UI_TIMEOUT_MS });
    const text = `${"I love knitting scarves for my grandchildren. ".repeat(LONG_CHARS / 46)}END`;
    await composer(page).fill(text);
    await composer(page).press("Enter");
    const seen = await waitForToast(page);
    observe(`${text.length} chars, first Enter: ${JSON.stringify(seen)}`);
    check(
      seen.some((toast) => toast.includes("attached as")),
      "a message over the limit is attached as a file instead of failing"
    );
    await shot(page, "attached");
    // The file uploads, then Enter sends it.
    await page.waitForTimeout(3000);
    await composer(page).fill("here is my story");
    await composer(page).press("Enter");
    await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
      timeout: STEP_TIMEOUT_MS,
    });
    check(await waitForText(page, "Got it (#1)"), "it sends and gets a reply");
    const told = JSON.stringify(
      llm.seen.findLast((request) => request.kind === "chat") ?? {}
    );
    check(
      told.includes("grandchildren") || told.includes("Pasted text"),
      "the model gets the long text (or the file)"
    );
    await shot(page, "after");
  },
};

const SPAM_COUNT = 30;

const spam: JourneySpec = {
  id: "spam",
  persona: "Sends 30 messages in 10 seconds",
  expectation:
    "Every message shows once, in order; the app stays responsive; the agent catches up without 30 separate runs.",
  owner: "none",
  run: async ({ page }) => {
    const url = await startChat(page, "spam 0");
    const callsBefore = llm.calls.length;
    const started = Date.now();
    for (let index = 1; index < SPAM_COUNT; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: typed one after the other.
      await send(page, `spam ${index}`);
      await page.waitForTimeout(250);
    }
    observe(`typed ${SPAM_COUNT} messages in ${Date.now() - started} ms`);
    await page.waitForTimeout(20_000);
    const stored = await peopleBodies(chatIdOf(url));
    const spamStored = stored.filter((body) => body.startsWith("spam "));
    check(
      spamStored.length === SPAM_COUNT,
      `all ${SPAM_COUNT} messages are stored once (${spamStored.length})`
    );
    const ordered = spamStored.every((body, index) => body === `spam ${index}`);
    check(ordered, "they are stored in the order typed");
    const shown = await mainText(page);
    const missing = Array.from(
      { length: SPAM_COUNT },
      (_, index) => index
    ).filter((index) => !new RegExp(`spam ${index}(?!\\d)`, "u").test(shown));
    check(
      missing.length === 0,
      `all show in the chat (missing: ${missing.join(",")})`
    );
    const modelCalls = llm.calls.length - callsBefore;
    observe(`model calls for ${SPAM_COUNT} messages: ${modelCalls}`);
    await shot(page, "chat");
  },
};

const RELOAD_COUNT = 5;
const ANY_SOCKET = /./u;

const reload: JourneySpec = {
  id: "reload",
  persona: "Types a few messages while the connection hangs, then reloads",
  expectation:
    "Every message typed before the reload is stored exactly once, in order, after the app opens again.",
  owner: "none",
  run: async ({ page }) => {
    // The backend connection, with a switch: while `deaf`, the page's
    // messages still reach the backend but nothing comes back, so the first
    // send is stored without the page ever hearing it and the rest wait in
    // the queue (a hung connection).
    const link: { deaf: boolean } = { deaf: false };
    await page.routeWebSocket(ANY_SOCKET, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        if (!link.deaf) {
          socket.send(message);
        }
      });
    });
    const url = await startChat(page, "reload 0");
    check(await waitForText(page, "Got it"), "the chat answers");
    await page.reload();
    await composer(page).waitFor({ timeout: UI_TIMEOUT_MS });
    link.deaf = true;
    for (let index = 1; index <= RELOAD_COUNT; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: typed one after the other.
      await send(page, `reload ${index}`);
      await page.waitForTimeout(300);
    }
    const saved = (await savedOnDisk(page, chatIdOf(url)))?.length ?? 0;
    observe(`messages saved on disk before the reload: ${saved}`);
    check(saved === RELOAD_COUNT, "the queued messages are saved on disk");
    await shot(page, "before-reload");
    link.deaf = false;
    await page.reload();
    await composer(page).waitFor({ timeout: UI_TIMEOUT_MS });
    const expected = Array.from(
      { length: RELOAD_COUNT + 1 },
      (_, index) => `reload ${index}`
    );
    let stored: string[] = [];
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      // biome-ignore lint/performance/noAwaitInLoops: polling the backend.
      stored = (await peopleBodies(chatIdOf(url))).filter((body) =>
        body.startsWith("reload ")
      );
      if (stored.length >= expected.length) {
        break;
      }
      await page.waitForTimeout(1000);
    }
    check(
      JSON.stringify(stored) === JSON.stringify(expected),
      `every message is stored exactly once, in order (${stored.join(", ")})`
    );
    // The backend has them (read above through the admin API) a moment
    // before the page hears so: Convex answers a mutation only once the
    // page's queries have caught up with it, often a second or two later on
    // a busy machine. The page drops a message from disk when it hears, and
    // shows it from the same update, so read the disk once it shows the last.
    await waitForText(page, expected.at(-1) ?? "", UI_TIMEOUT_MS);
    const left = await savedOnDisk(page, chatIdOf(url));
    check(left === null, "nothing is left queued on disk");
    await page.unrouteAll();
    await shot(page, "after-reload");
  },
};

const restart: JourneySpec = {
  id: "restart",
  persona: "Closes the app mid-run and opens it again later",
  expectation:
    "The chat and its tasks are there; nothing is stuck on 'working' forever; she can carry on typing.",
  owner: "none",
  run: async ({ browser: chrome, page }) => {
    const url = await startChat(
      page,
      `${EVERYTHING_ASK} please, then I'll close the app`
    );
    check(await waitForText(page, everythingReply), "tasks start");
    await page.waitForTimeout(3000);
    await quitHost();
    step("the app is closed; open it again");
    const openUrl = await bootHost("reopen");
    reopenUrl = openUrl;
    const context = await chrome.newContext({
      viewport: WINDOW,
      colorScheme: "dark",
    });
    const next = await context.newPage();
    watchConsole(next, "reopened");
    await next.goto(openUrl);
    await next.waitForURL((u) => u.pathname === "/dashboard", {
      timeout: STEP_TIMEOUT_MS,
    });
    await next.goto(url);
    check(
      await waitForText(next, everythingReply),
      "the chat is still there after reopening"
    );
    await send(next, "I'm back, what happened?");
    check(await waitForText(next, "Got it", 60_000), "she can carry on typing");
    const deadline = Date.now() + 180_000;
    let open: Record<string, unknown>[] = [];
    while (Date.now() < deadline) {
      // biome-ignore lint/performance/noAwaitInLoops: polling the tasks.
      const rows = await tableRows(adminKey, "threads", 200);
      open = rows.filter(
        (row) =>
          String(row.title ?? "").startsWith("Everything part") &&
          (row.orchestrator as { running?: boolean } | undefined)?.running ===
            true
      );
      if (open.length === 0) {
        break;
      }
      await next.waitForTimeout(3000);
    }
    const statuses = (await everythingTasks())
      .slice(0, 3)
      .map((row) => `${row.title}: ${row.status}`)
      .join(", ");
    observe(`after reopening, the tasks are: ${statuses}`);
    observe(
      `tasks whose lead still says running 3 min after reopening: ${open.length} (a turn cut off by quitting only restarts on the next event or the 6-minute watchdog, so the task looks busy but idle until then)`,
      open.length > 0 ? "P2" : "ok"
    );
    await shot(next, "reopened");
    observe(
      "a 2-day time skip can't be simulated here (no clock control); covered: a real quit and restart mid-run",
      "ok"
    );
    await context.close();
  },
};

const renameAgents: JourneySpec = {
  id: "agents",
  persona: "Archives the agent that is working right now, mid-task",
  expectation:
    "Archiving warns that it is working; its running work either stops with a clear note or finishes; the task pages still open; nothing breaks.",
  owner: "none (nested orchestrators: business-manager)",
  run: async ({ page }) => {
    const before = new Set(
      (await everythingTasks()).map((row) => String(row._id))
    );
    const chat = await startChat(page, `${EVERYTHING_ASK} again please`);
    check(await waitForText(page, everythingReply), "three tasks start");
    const running = (await everythingTasks()).filter(
      (row) => !before.has(String(row._id))
    );
    // Wait until the fixer is really working on them.
    await page.waitForTimeout(15_000);
    await page.goto(`${WEB}/agents/${ROLE}`);
    await page
      .getByText("What it does")
      .first()
      .waitFor({ timeout: UI_TIMEOUT_MS });
    const status = await mainText(page);
    observe(
      `the agent page while it works says: ${status.includes("Working") ? "Working" : "not working"}`
    );
    const archive = page.getByRole("button", { name: "Archive agent" }).first();
    await archive.scrollIntoViewIfNeeded();
    check(await archive.isVisible(), "an Archive agent button is there");
    await archive.click();
    const dialog = await page
      .getByRole("alertdialog")
      .or(page.getByRole("dialog"))
      .first()
      .textContent({ timeout: UI_TIMEOUT_MS })
      .then((text) => text ?? "")
      .catch(() => "");
    observe(`the archive dialog says: ${dialog.replace(WHITESPACE, " ")}`);
    if (!WORKING_WORDS.test(dialog)) {
      observe(
        "the archive dialog doesn't say the agent is working right now or what happens to that work",
        "P2"
      );
    }
    await shot(page, "archive-dialog");
    await page.getByRole("button", { name: "Archive agent" }).last().click();
    await page.waitForURL((url) => url.pathname === "/teams", {
      timeout: UI_TIMEOUT_MS,
    });
    await page.waitForTimeout(10_000);
    const sessions = await tableRows(adminKey, "sessions", 300);
    const live = sessions.filter(
      (row) =>
        running.some((task) => String(task._id) === String(row.threadId)) &&
        !["finished", "failed"].includes(String(row.state))
    );
    observe(
      `10s after archiving, ${live.length} of its sessions on those tasks still run (the work goes on with an archived agent)`,
      live.length > 0 ? "P2" : "ok"
    );
    const key = String(running[0]?.number ?? "");
    if (key) {
      await page.goto(`${WEB}/threads/hnd-${key}`);
      check(
        await waitForText(page, "Everything part", UI_TIMEOUT_MS),
        "the task page still opens after its agent was archived"
      );
      await shot(page, "task-after-archive");
    }
    await page.goto(`${WEB}/agents/${ROLE}`);
    check(
      await waitForText(page, "Agent not found", UI_TIMEOUT_MS),
      "the archived agent's page says it's gone"
    );
    await page.goto(chat);
    await send(page, "stop");
    check(
      await waitForText(page, stoppedReply),
      "'stop' still stops the tasks"
    );
  },
};

const neverAnswers: JourneySpec = {
  id: "never-answers",
  persona: "Never answers the agent's question",
  expectation:
    "The question stays visible on Home and the Inbox until answered; a reminder comes later; the agent doesn't burn money waiting.",
  owner: "question forms (PR #43)",
  run: async ({ page }) => {
    await startChat(page, `List my scarves ${ASK_MARK} (I won't answer)`);
    check(
      await waitForText(page, "I started a task for that."),
      "the task starts"
    );
    await page.waitForTimeout(8000);
    const callsBefore = llm.calls.length;
    await page.goto(`${WEB}/dashboard`);
    check(
      await waitForText(page, "needs you", UI_TIMEOUT_MS),
      "Home says something needs her"
    );
    const onHome = (await mainText(page)).includes(ASK_QUESTION);
    observe(
      onHome
        ? "the question itself shows on Home"
        : "Home shows only '1 thing needs you', not the question; she has to click through to see what is asked",
      onHome ? "ok" : "P2"
    );
    await page.goto(`${WEB}/inbox`);
    check(
      await waitForText(page, ASK_QUESTION, UI_TIMEOUT_MS),
      "the question is in the Inbox"
    );
    await page.goto(`${WEB}/dashboard`);
    await page.waitForTimeout(30_000);
    const extra = llm.calls.length - callsBefore;
    check(extra <= 2, `no model calls while it waits (${extra})`);
    await shot(page, "home");
  },
};

const language: JourneySpec = {
  id: "app-language",
  persona: "Wants the app in French",
  expectation:
    "A language setting in Settings (or the app follows the system language).",
  owner: "none",
  run: async ({ page }) => {
    await page.goto(`${WEB}/settings/preferences`);
    await page.waitForTimeout(2000);
    const text = await mainText(page);
    const hasLanguage = LANGUAGE_SETTING.test(text);
    observe(
      hasLanguage
        ? "Settings has a language option"
        : "there is no language setting; the whole app is English-only",
      hasLanguage ? "ok" : "P1"
    );
    await shot(page, "preferences");
  },
};

/** Elements a screen reader can't name: buttons, links, inputs. */
const unnamedControls = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const named = (element: Element) => {
      const label =
        element.getAttribute("aria-label") ??
        element.getAttribute("aria-labelledby") ??
        element.getAttribute("title") ??
        "";
      // biome-ignore lint/performance/useDomNodeTextContent: rendered text.
      const text = (element as HTMLElement).innerText?.trim() ?? "";
      const id = element.getAttribute("id");
      const forLabel = id ? document.querySelector(`label[for="${id}"]`) : null;
      const wrapped = element.closest("label");
      const img = element.querySelector("img[alt]:not([alt=''])");
      return Boolean(label || text || forLabel || wrapped || img);
    };
    for (const element of document.querySelectorAll(
      "button, a[href], input:not([type=hidden]), textarea, select, [role=button]"
    )) {
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") {
        continue;
      }
      if (!named(element)) {
        out.push(element.outerHTML.slice(0, 160));
      }
    }
    return out;
  });

const accessibility: JourneySpec = {
  id: "a11y",
  persona: "Uses only the keyboard and a screen reader",
  expectation:
    "Every control has a name, focus is visible, she can start a chat, send, and move between pages with the keyboard alone.",
  owner: "none",
  run: async ({ page }) => {
    await page.goto(`${WEB}/dashboard`);
    await composer(page).waitFor({ timeout: UI_TIMEOUT_MS });
    // Keyboard only: Tab until the composer has focus, type, Enter.
    await page.locator("body").click({ position: { x: 1, y: 1 } });
    let reached = false;
    for (let index = 0; index < 60 && !reached; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: one key after the other.
      await page.keyboard.press("Tab");
      reached = await page.evaluate(
        () =>
          document.activeElement?.getAttribute("aria-label") ===
          "Message Handoff"
      );
      if (reached) {
        observe(
          `the composer is reached after ${index + 1} Tabs`,
          index + 1 > 25 ? "P2" : "ok"
        );
      }
    }
    check(reached, "the composer can be reached with Tab");
    await page.keyboard.type("keyboard only hello");
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
      timeout: STEP_TIMEOUT_MS,
    });
    check(
      await waitForText(page, "Got it (#1)"),
      "a keyboard-only message gets a reply"
    );
    const focusRing = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (!element) {
        return "none";
      }
      const style = getComputedStyle(element);
      return `${style.outlineStyle} ${style.boxShadow}`;
    });
    observe(`focus style on the focused control: ${focusRing.slice(0, 120)}`);
    const pages = [
      "/dashboard",
      "/inbox",
      "/teams",
      "/threads",
      "/routines",
      "/settings/preferences",
    ];
    for (const path of pages) {
      // biome-ignore lint/performance/noAwaitInLoops: one page after the other.
      await page.goto(`${WEB}${path}`);
      await page.waitForTimeout(2500);
      const unnamed = await unnamedControls(page);
      check(
        unnamed.length === 0,
        `${path}: every control has a name (${unnamed.length} unnamed)`
      );
      for (const html of unnamed.slice(0, 5)) {
        note(`    unnamed: ${html}`);
      }
      const axePath = process.env.E2E_AXE;
      if (axePath && existsSync(axePath)) {
        await page.addScriptTag({ content: readFileSync(axePath, "utf8") });
        const violations = await page.evaluate(async () => {
          // biome-ignore lint/suspicious/noExplicitAny: axe is injected.
          const { axe } = window as any;
          const result = await axe.run(document, {
            runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] },
          });
          return result.violations.map(
            (v: {
              id: string;
              impact: string;
              nodes: { target: string[] }[];
            }) =>
              `${v.impact} ${v.id} (${v.nodes.length}): ${v.nodes
                .slice(0, 3)
                .map((n) => n.target.join(" "))
                .join(" | ")}`
          ) as string[];
        });
        const serious = violations.filter(
          (v) => v.startsWith("critical") || v.startsWith("serious")
        );
        observe(
          `${path}: axe ${violations.length} violations (${serious.length} serious/critical)${violations.length ? `: ${violations.join("; ")}` : ""}`,
          serious.length > 0 ? "P1" : "ok"
        );
      }
    }
    await shot(page, "settings");
  },
};

const ALL: JourneySpec[] = [
  grandma,
  ceo,
  emoji,
  japanese,
  secrets,
  bigFile,
  longMessage,
  destructive,
  impossible,
  twoWindows,
  windowsQueue,
  spam,
  reload,
  questions,
  neverAnswers,
  everything,
  language,
  accessibility,
  offline,
  restart,
  renameAgents,
];

// ---- first run ----------------------------------------------------------------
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
  await name.fill("Fatima");
  await page.getByLabel("Email").fill("fatima@example.com");
  await name.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByRole("button", { name: "Skip" }).click();
  await page
    .getByRole("button", { name: "Use Claude" })
    .click({ timeout: 60_000 });
  await page
    .getByRole("button", { name: "Open Handoff" })
    .click({ timeout: UI_TIMEOUT_MS });
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: UI_TIMEOUT_MS,
  });
};

// ---- run --------------------------------------------------------------------------
let exitCode = 1;
const browser = await chromium.launch();
try {
  const openUrl = await bootHost("first");
  const context = await browser.newContext({
    viewport: WINDOW,
    deviceScaleFactor: 1,
    colorScheme: "dark",
  });
  const page = await context.newPage();
  watchConsole(page, "main");
  await page.goto(openUrl);
  await finishOnboarding(page);
  const ctx: Ctx = { browser, context, openUrl, page };
  for (const spec of ALL) {
    if (ONLY.length > 0 && !ONLY.includes(spec.id)) {
      continue;
    }
    current = {
      id: spec.id,
      persona: spec.persona,
      expectation: spec.expectation,
      owner: spec.owner,
      result: [],
      notes: [],
      severity: "ok",
    };
    journeys.push(current);
    step(`journey ${spec.id}: ${spec.persona}`);
    const failedBefore = failures.length;
    try {
      // biome-ignore lint/performance/noAwaitInLoops: one journey after the other.
      await spec.run(ctx);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      check(false, `journey threw: ${message.split("\n")[0]}`);
      await shot(ctx.page, "threw");
    }
    if (failures.length > failedBefore && current.severity === "ok") {
      current.severity = "P1";
    }
    // The restart journey replaced the page's host: use a fresh context.
    if (spec.id === "restart") {
      const fresh = await browser.newContext({
        viewport: WINDOW,
        colorScheme: "dark",
      });
      ctx.context = fresh;
      ctx.page = await fresh.newPage();
      await ctx.page.goto(reopenUrl || `${WEB}/dashboard`);
      await ctx.page.waitForURL((url) => url.pathname === "/dashboard", {
        timeout: STEP_TIMEOUT_MS,
      });
    }
  }
  exitCode = failures.length === 0 ? 0 : 1;
  step(
    exitCode === 0
      ? `PASS (journeys and screenshots in ${OUT})`
      : `FAIL: ${failures.length} checks failed:\n  ${failures.join("\n  ")}`
  );
} catch (error) {
  failures.push(
    error instanceof Error ? (error.stack ?? error.message) : String(error)
  );
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : error}\n`
  );
} finally {
  writeFileSync(
    join(OUT, "journeys.json"),
    JSON.stringify(
      { journeys, failures, consoleErrors: consoleErrors.slice(0, 80) },
      null,
      2
    )
  );
  writeFileSync(join(OUT, "model-calls.log"), llm.calls.join("\n"));
  writeFileSync(
    join(OUT, "model-requests.json"),
    JSON.stringify(
      llm.seen.map((seen) => ({ ...seen, system: seen.system.slice(0, 300) })),
      null,
      2
    )
  );
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  await browser.close();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
}
process.exit(exitCode);
