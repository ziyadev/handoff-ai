/**
 * Desktop e2e: a turn that uses the browser never stops or sits in
 * "Thinking…" with nothing to show (a person's report: "it started to work,
 * then it just kept thinking, and I don't see the thinking or anything").
 *
 * The built host on a fake computer, a scripted model and real browser
 * calls: Convex calls the runtime's browser proxy, which drives Playwright
 * MCP in the Handoff window (and, with E2E_EXTENSION=1, in the person's own
 * Chromium through Handoff's extension) against a local site that
 * misbehaves. Each scenario is a Home chat or a task whose model drives the
 * browser one way, the way a real model does: it remembers how far it got,
 * and when a turn offers it no browser tool any more (the forced last
 * steps) it says where it is and ends the turn. The test watches the chat
 * every second, as the person does, and fails when:
 * - "Thinking…" shows with no step for longer than SILENT_MAX_MS,
 * - a running step shows no elapsed time,
 * - the work neither answers nor ends with a visible note and Try again
 *   within its scenario's bound.
 *
 * Scenarios (E2E_SCENARIOS=a,b to pick):
 * - many: 36 browser calls in a row (more steps than one turn has).
 * - slow: nine pages of 25 s each (more time than one turn has).
 * - wait: a browser_wait_for far longer than any bound.
 * - hang: a page that never answers, then a page whose script freezes.
 * - big: a huge page snapshot.
 * - closed: the person closes the Handoff window mid-call.
 * - stop: Stop during a long browser call ends the turn at once.
 * - task: a task's lead does the 36 calls.
 * With E2E_EXTENSION=1 (under a display: xvfb-run), then in the person's
 * browser: ext-many (chat), ext-off (the browser closes mid-call: the
 * extension disconnects), ext-task (a task does the 36 calls).
 *
 * On a build without the fix, many/slow/task stop for good after ten calls
 * ("Still working…", then nothing for 30 minutes) or start over every 3.5
 * minutes ("Handoff's backend was slow or unavailable; retrying").
 *
 * Run: bun apps/desktop/e2e/browser-stall.ts (after `bun run build:resources`).
 * E2E_SHOTS: where the screenshots go (2x).
 */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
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
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import {
  finishOnboarding,
  handOff,
  STEP_TIMEOUT_MS,
  WINDOW,
  windowPort,
} from "./lib/browser-e2e.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import {
  adminKeyOf,
  startHost,
  streamFunctionLogs,
  tableRows,
  WEB,
} from "./lib/host.ts";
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

const FAKE_LLM_PORT = 14_996;
const TITLE_PROMPT_START = "You name chat conversations.";
const DONE_PREFIX = "Done: ";
/** "Thinking…" with no step for longer than this is a silent hang. */
const SILENT_MAX_MS = 20_000;
const SAMPLE_MS = 1000;
const MANY_CALLS = 36;
const SLOW_PAGE_MS = 2500;
/** Nine pages of 25 s: more than a turn's time, each under the page limit. */
const SLOW_CALLS = 9;
const VERY_SLOW_PAGE_MS = 25_000;
const BIG_ITEMS = 20_000;
const MINUTE_MS = 60_000;
const EXTENSION = join(
  import.meta.dir,
  "..",
  "src-tauri",
  "resources",
  "browser-extension"
);

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-browser-stall-"));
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
const page = (title: string, body: string) =>
  `<!doctype html><html><head><title>${title}</title><style>body{font-family:system-ui;margin:0;background:#f6f1e9;color:#2b2118}header{background:#2b2118;color:#f6f1e9;padding:18px 36px;font-size:20px;font-weight:600}main{padding:28px 36px;display:grid;gap:14px;max-width:560px}button{font:inherit;padding:8px 14px;border-radius:6px;border:1px solid #2b2118;background:#fff;justify-self:start}</style></head><body><header>Fern Coffee</header><main>${body}</main></body></html>`;

const bigPage = (): string => {
  const rows: string[] = [];
  for (let index = 0; index < BIG_ITEMS; index += 1) {
    rows.push(`<li><a href="#o${index}">Order ${index} · croissants</a></li>`);
  }
  return page("Every order", `<h1>Every order</h1><ul>${rows.join("")}</ul>`);
};

const FREEZE_PAGE = page(
  "Freezer",
  `<h1>Freezer</h1><button id="freeze">Freeze</button>
<script>document.getElementById("freeze").onclick = () => { for (;;) {} };</script>`
);

const serveSite = async () => {
  const big = bigPage();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://shop");
    const html = (body: string) => {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(body);
    };
    if (url.pathname === "/never") {
      // Never answers.
      return;
    }
    if (url.pathname === "/big") {
      html(big);
      return;
    }
    if (url.pathname === "/freeze") {
      html(FREEZE_PAGE);
      return;
    }
    const ms = Number(url.searchParams.get("ms") ?? SLOW_PAGE_MS);
    const n = url.searchParams.get("n") ?? "0";
    setTimeout(
      () => html(page(`Order page ${n}`, `<h1>Order page ${n}</h1>`)),
      ms
    );
  });
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", done);
  });
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
};

// ---- the model -----------------------------------------------------------------
let siteUrl = "";
const calls: string[] = [];

const lastToolAnswer = (messages: ChatMessage[]): string =>
  messageText(
    [...messages].reverse().find((message) => message.role === "tool") ?? {
      role: "tool",
    }
  );

const refOf = (text: string, name: string): string | undefined =>
  new RegExp(
    `button \\\\?"${name}\\\\?"[^\\n]*?\\[ref=(?<ref>\\w+)\\]`,
    "u"
  ).exec(text)?.groups?.ref;

interface Scenario {
  /** What the person asks (it picks the script). */
  ask: string;
  /** The longest the work may take to answer or end visibly. */
  boundMs: number;
  name: string;
  /** The next step, given how many browser calls it made so far. */
  next: (done: number, answer: string) => Step;
}

const doneText = (done: number, answer: string): Step => ({
  text: `${DONE_PREFIX}${done} browser calls; last answer ${answer.length} chars`,
});

const manyCalls = (done: number, answer: string): Step => {
  if (done >= MANY_CALLS) {
    return doneText(done, answer);
  }
  return done % 2 === 0
    ? toolCall("browser_navigate", {
        url: `${siteUrl}/order?n=${done}&ms=${SLOW_PAGE_MS}`,
      })
    : toolCall("browser_snapshot", {});
};

/** Steps in order, then the answer. */
const script =
  (...steps: ((answer: string) => Step)[]) =>
  (done: number, answer: string): Step =>
    steps[done]?.(answer) ?? doneText(done, answer);

const SCENARIOS: Scenario[] = [
  {
    name: "many",
    ask: "many: open 36 order pages one after another and tell me when done",
    boundMs: 9 * MINUTE_MS,
    next: manyCalls,
  },
  {
    name: "slow",
    ask: "slow: open nine slow order pages and tell me when done",
    boundMs: 9 * MINUTE_MS,
    next: (done, answer) =>
      done >= SLOW_CALLS
        ? doneText(done, answer)
        : toolCall("browser_navigate", {
            url: `${siteUrl}/order?n=${done}&ms=${VERY_SLOW_PAGE_MS}`,
          }),
  },
  {
    name: "wait",
    ask: "wait: wait on the order page for the kitchen",
    boundMs: 5 * MINUTE_MS,
    next: script(
      () => toolCall("browser_navigate", { url: `${siteUrl}/order?ms=10` }),
      () => toolCall("browser_wait_for", { time: 900 })
    ),
  },
  {
    name: "hang",
    ask: "hang: open the page that never loads, then the freezer",
    boundMs: 6 * MINUTE_MS,
    next: script(
      () => toolCall("browser_navigate", { url: `${siteUrl}/never` }),
      () => toolCall("browser_navigate", { url: `${siteUrl}/freeze` }),
      (answer) =>
        toolCall("browser_click", {
          element: "Freeze",
          target: refOf(answer, "Freeze") ?? "missing",
          effect: "look",
        })
    ),
  },
  {
    name: "big",
    ask: "big: read every order on the long page",
    boundMs: 4 * MINUTE_MS,
    next: script(
      () => toolCall("browser_navigate", { url: `${siteUrl}/big` }),
      () => toolCall("browser_snapshot", {})
    ),
  },
  {
    name: "closed",
    ask: "closed: open the slow order page",
    boundMs: 5 * MINUTE_MS,
    next: script(
      () => toolCall("browser_navigate", { url: `${siteUrl}/order?ms=25000` }),
      () => toolCall("browser_snapshot", {})
    ),
  },
  {
    name: "stop",
    ask: "stop: wait for the kitchen a long while",
    boundMs: MINUTE_MS,
    next: script(() => toolCall("browser_wait_for", { time: 300 })),
  },
  {
    name: "ext-many",
    ask: "ext-many: in my browser, open 36 order pages and tell me when done",
    boundMs: 9 * MINUTE_MS,
    next: manyCalls,
  },
  {
    name: "ext-off",
    ask: "ext-off: in my browser, open the slow order page",
    boundMs: 5 * MINUTE_MS,
    next: script(
      () => toolCall("browser_navigate", { url: `${siteUrl}/order?ms=25000` }),
      () => toolCall("browser_snapshot", {})
    ),
  },
];

const TASK_PREFIX = "Task ";
const scenarioOf = (asked: string): Scenario | undefined =>
  SCENARIOS.find((item) => asked.includes(item.ask));

/** Browser calls each conversation made so far: the model remembers. */
const progress = new Map<string, number>();

/**
 * What a real model does when its turn offers no browser tool any more (the
 * forced last steps): it says where it got to, or ends the turn waiting.
 */
const forcedStep = (offered: string[], turn: string[], done: number): Step => {
  if (offered.includes("post_message") && !turn.includes("post_message")) {
    return toolCall("post_message", {
      text: `Still working: ${done} browser calls so far.`,
    });
  }
  return toolCall("wait", { on: "person", reason: "the rest of the pages" });
};

const nextStep = (request: ChatRequest, scenario: Scenario): Step => {
  const asked = conversationText(request.messages);
  const task = asked.includes(TASK_PREFIX);
  const key = `${task ? "task" : "chat"}:${scenario.name}`;
  const done = progress.get(key) ?? 0;
  const turn = turnTools(request.messages);
  const offered = (request.tools ?? []).map((item) => item.function.name);
  if (task && turn.includes("post_message")) {
    return toolCall("wait", { on: "person", reason: "your next ask" });
  }
  if (!offered.includes("browser_navigate")) {
    return forcedStep(offered, turn, done);
  }
  const next = scenario.next(done, lastToolAnswer(request.messages));
  if ("text" in next) {
    return task ? toolCall("post_message", { text: next.text }) : next;
  }
  progress.set(key, done + 1);
  return next;
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  if (
    String(request.messages[0]?.content ?? "").startsWith(TITLE_PROMPT_START)
  ) {
    return textJson(request, JSON.stringify("Orders"));
  }
  const scenario = scenarioOf(conversationText(request.messages));
  const next: Step = scenario
    ? nextStep(request, scenario)
    : { text: `${DONE_PREFIX}nothing to do` };
  calls.push(
    `${new Date().toISOString()} ${scenario?.name ?? "-"} ${stepName(next)} <- ${lastToolAnswer(request.messages).slice(0, 300).replaceAll("\n", " ")}`
  );
  return stepResponse(request, next, signal);
});

// ---- host --------------------------------------------------------------------
const { bin, dataDir, home, hostEnvironment } = makeFakeComputer(OUT, "path");
const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);

const shoot = async (tab: Page, name: string) => {
  await tab.screenshot({ path: join(SHOTS, `${name}.png`) });
  process.stdout.write(`  screenshot ${name}.png\n`);
};

/** What the person sees under the messages, once. */
interface Seen {
  answered: boolean;
  /** The step line's elapsed time ("12s"). */
  elapsed: string;
  /** A note with Try again ("Couldn't reply", "didn't finish"). */
  failedVisibly: boolean;
  /** The step line of the working agent. */
  step: string;
  thinking: boolean;
}

const lookAt = async (tab: Page): Promise<Seen> =>
  await tab.evaluate((donePrefix) => {
    const visible = (element: Element | null | undefined): boolean =>
      element instanceof HTMLElement && element.offsetParent !== null;
    const thinking = [
      ...document.querySelectorAll('[role="status"][aria-label]'),
    ].some(
      (element) =>
        (element.getAttribute("aria-label") ?? "").endsWith("is thinking") &&
        visible(element)
    );
    const row = document.querySelector('[data-slot="agent-typing"]');
    const stepLine = row?.querySelector('[data-slot="agent-step"]');
    const shown = visible(row);
    const tryAgain = [...document.querySelectorAll("button")].some(
      (button) => button.textContent?.trim() === "Try again" && visible(button)
    );
    return {
      thinking,
      step: shown ? (stepLine?.textContent?.trim() ?? "") : "",
      elapsed: shown
        ? (stepLine?.nextElementSibling?.textContent?.trim() ?? "")
        : "",
      answered: (document.body.textContent ?? "").includes(donePrefix),
      failedVisibly: tryAgain,
    };
  }, DONE_PREFIX);

interface Watch {
  answered: boolean;
  failedVisibly: boolean;
  longestSilentMs: number;
  noElapsed: number;
  steps: string[];
  tookMs: number;
}

/** Folds one look into the watch so far; returns whether the turn is over. */
const record = (
  watch: Watch & { silentSince?: number },
  seen: Seen,
  now: number
): boolean => {
  watch.answered = seen.answered;
  watch.failedVisibly = seen.failedVisibly;
  if (seen.step && watch.steps.at(-1) !== seen.step) {
    watch.steps.push(seen.step);
  }
  if (seen.step && !seen.elapsed) {
    watch.noElapsed += 1;
  }
  if (seen.thinking && !seen.step) {
    watch.silentSince ??= now;
    watch.longestSilentMs = Math.max(
      watch.longestSilentMs,
      now - watch.silentSince
    );
  } else {
    watch.silentSince = undefined;
  }
  return seen.answered || (seen.failedVisibly && !seen.step);
};

/**
 * Watches the chat once a second until the work answers or ends visibly
 * (or `boundMs` passes), with a screenshot mid-work and at the end.
 */
const watchTurn = async (
  tab: Page,
  name: string,
  boundMs: number,
  during?: (elapsedMs: number) => Promise<void>
): Promise<Watch> => {
  const started = Date.now();
  const watch: Watch & { silentSince?: number } = {
    answered: false,
    failedVisibly: false,
    longestSilentMs: 0,
    noElapsed: 0,
    steps: [],
    tookMs: 0,
  };
  const timeline: string[] = [];
  let shotStep = false;
  let over = false;
  while (!over && Date.now() - started < boundMs) {
    const now = Date.now();
    // biome-ignore lint/performance/noAwaitInLoops: one look per second, in order.
    const seen = await lookAt(tab).catch(() => undefined);
    if (seen) {
      timeline.push(
        `${Math.round((now - started) / 1000)}s ${JSON.stringify(seen)}`
      );
      over = record(watch, seen, now);
      if (seen.step && !shotStep && now - started > 20_000) {
        shotStep = true;
        await shoot(tab, `${name}-step`);
      }
    }
    await during?.(now - started);
    await sleep(SAMPLE_MS);
  }
  writeFileSync(join(OUT, `${name}-timeline.log`), timeline.join("\n"));
  await shoot(tab, `${name}-end`);
  watch.tookMs = Date.now() - started;
  return watch;
};

const report = (name: string, watched: Watch, bound: number) => {
  process.stdout.write(
    `  ${name}: ${watched.answered ? "answered" : "no answer"}, ${watched.failedVisibly ? "Try again shown" : "no Try again"}, took ${Math.round(watched.tookMs / 1000)} s, longest silent "Thinking…" ${Math.round(watched.longestSilentMs / 1000)} s, ${watched.steps.length} steps seen (${watched.steps.slice(0, 4).join(" | ")}…)\n`
  );
  check(
    watched.longestSilentMs <= SILENT_MAX_MS,
    `${name}: "Thinking…" never shows with no step for over ${SILENT_MAX_MS / 1000} s (longest ${Math.round(watched.longestSilentMs / 1000)} s)`
  );
  check(
    watched.answered || watched.failedVisibly,
    `${name}: the work answers or ends with a note and Try again within ${Math.round(bound / MINUTE_MS)} min`
  );
  check(
    watched.noElapsed === 0,
    `${name}: every running step shows its elapsed time`
  );
};

const newChat = async (tab: Page, ask: string) => {
  await tab.goto(`${WEB}/dashboard`);
  const message = tab.getByLabel("Message Handoff");
  await message.waitFor({ timeout: STEP_TIMEOUT_MS });
  await message.fill(ask);
  await message.press("Enter");
  await tab.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
};

/** Closes the Handoff window the way the person would (CDP Browser.close). */
const closeHandoffWindow = async () => {
  const port = windowPort(dataDir);
  const version = (await (
    await fetch(`http://127.0.0.1:${port}/json/version`)
  ).json()) as { webSocketDebuggerUrl: string };
  const socket = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise<void>((done, fail) => {
    socket.onopen = () => {
      socket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
      done();
    };
    socket.onerror = () => fail(new Error("no DevTools connection"));
  });
  await sleep(1000);
  socket.close();
};

/** Once, `afterMs` into the turn: what the person does mid-call. */
const onceAfter = (afterMs: number, what: string, act: () => Promise<void>) => {
  let done = false;
  return async (elapsedMs: number) => {
    if (done || elapsedMs < afterMs) {
      return;
    }
    done = true;
    process.stdout.write(`  ${what}\n`);
    await act().catch((error: unknown) => {
      process.stdout.write(`  that failed: ${String(error)}\n`);
    });
  };
};

const runChat = async (
  tab: Page,
  scenario: Scenario,
  during?: (elapsedMs: number) => Promise<void>
) => {
  step(`Home chat: ${scenario.name}`);
  await newChat(tab, scenario.ask);
  const watched = await watchTurn(
    tab,
    `chat-${scenario.name}`,
    scenario.boundMs,
    during
  );
  report(scenario.name, watched, scenario.boundMs);
};

const runStop = async (tab: Page, scenario: Scenario) => {
  step("Home chat: Stop during a long browser call");
  await newChat(tab, scenario.ask);
  const stop = tab.getByRole("button", { name: "Stop", exact: true });
  await stop.waitFor({ timeout: MINUTE_MS });
  await sleep(8000);
  await shoot(tab, "chat-stop-before");
  const pressed = Date.now();
  await stop.click();
  let ended = false;
  while (Date.now() - pressed < scenario.boundMs && !ended) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the chat.
    const seen = await lookAt(tab);
    const working = await stop.isVisible().catch(() => false);
    ended = !(seen.thinking || seen.step || working);
    await sleep(500);
  }
  const tookMs = Date.now() - pressed;
  await shoot(tab, "chat-stop-after");
  check(
    ended && tookMs < 15_000,
    `stop: Stop ends the turn at once (${Math.round(tookMs / 1000)} s)`
  );
};

const runTask = async (tab: Page, scenario: Scenario, name: string) => {
  step(`Task: ${name}`);
  await handOff(tab, `${TASK_PREFIX}${scenario.ask}`);
  const watched = await watchTurn(tab, name, scenario.boundMs);
  report(name, watched, scenario.boundMs);
};

// ---- the person's own browser (E2E_EXTENSION=1) ------------------------------------
const display = process.env.DISPLAY ?? "";
let person: ChildProcess | undefined;

/** `google-chrome` on PATH is the person's browser (as browser-extension.ts). */
const writeBrowserCommand = (): string => {
  const command = join(bin, "google-chrome");
  writeFileSync(
    command,
    `#!/bin/sh\nexport DISPLAY=${display}\nexport HOME=${home}\nexec "${chromium.executablePath()}" --no-first-run --no-default-browser-check --no-sandbox "$@"\n`
  );
  chmodSync(command, 0o755);
  return command;
};

const openPersonBrowser = (command: string) => {
  person = spawn(
    command,
    [`--load-extension=${EXTENSION}`, "--window-size=1280,800", "about:blank"],
    { stdio: "ignore" }
  );
};

const closePersonBrowser = async () => {
  person?.kill("SIGTERM");
  person = undefined;
  await sleep(2000);
};

const connectPersonBrowser = async (tab: Page) => {
  step("The person's browser: connect Handoff's extension");
  const command = writeBrowserCommand();
  openPersonBrowser(command);
  await sleep(4000);
  await tab.goto(`${WEB}/settings/connections#browser`);
  await tab.getByText("Your browser").first().waitFor({ timeout: MINUTE_MS });
  await tab.getByRole("button", { name: "Connect your browser" }).click();
  const connected = await tab
    .getByText("Connected · working")
    .first()
    .waitFor({ timeout: MINUTE_MS })
    .then(() => true)
    .catch(() => false);
  check(connected, 'the extension check says "Connected · working"');
  return connected;
};

const runExtension = async (tab: Page, chosen: Set<string>) => {
  if (!(display && existsSync(join(EXTENSION, "manifest.json")))) {
    check(false, "the person's browser needs a display and the extension");
    return;
  }
  if (!(await connectPersonBrowser(tab))) {
    return;
  }
  const byName = (name: string) =>
    SCENARIOS.find((scenario) => scenario.name === name);
  const many = byName("ext-many");
  const off = byName("ext-off");
  if (many && chosen.has("ext-many")) {
    await runChat(tab, many);
  }
  if (many && chosen.has("ext-task")) {
    await runTask(tab, many, "task-ext-many");
  }
  if (off && chosen.has("ext-off")) {
    await runChat(
      tab,
      off,
      onceAfter(
        8000,
        "closing the person's browser mid-call",
        closePersonBrowser
      )
    );
  }
};

// ---- run ---------------------------------------------------------------------------
const WINDOW_SCENARIOS = "many,slow,wait,hang,big,closed,stop,task";
const EXTENSION_SCENARIOS = "ext-many,ext-off,ext-task";
const picked = new Set(
  (
    process.env.E2E_SCENARIOS ??
    (process.env.E2E_EXTENSION === "1"
      ? `${WINDOW_SCENARIOS},${EXTENSION_SCENARIOS}`
      : WINDOW_SCENARIOS)
  )
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean)
);

const runWindow = async (tab: Page) => {
  for (const scenario of SCENARIOS) {
    if (!picked.has(scenario.name) || scenario.name.startsWith("ext-")) {
      continue;
    }
    if (scenario.name === "stop") {
      // biome-ignore lint/performance/noAwaitInLoops: one chat at a time.
      await runStop(tab, scenario);
    } else if (scenario.name === "closed") {
      await runChat(
        tab,
        scenario,
        onceAfter(
          8000,
          "closing the Handoff window mid-call",
          closeHandoffWindow
        )
      );
    } else {
      await runChat(tab, scenario);
    }
  }
  const many = SCENARIOS.find((item) => item.name === "many");
  if (picked.has("task") && many) {
    await runTask(tab, many, "task-many");
  }
};

let exitCode = 1;
const browser = await chromium.launch();
let served: Awaited<ReturnType<typeof serveSite>> | undefined;
let stopLogs: (() => void) | undefined;
try {
  const openUrl = await host.ready;
  const adminKey = adminKeyOf(dataDir);
  await setDeploymentEnv(adminKey, { LLM_GATEWAY_URL: llm.url });
  stopLogs = streamFunctionLogs(adminKey, join(OUT, "functions.log"));
  served = await serveSite();
  siteUrl = served.url;
  const context = await browser.newContext({
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  const tab = await context.newPage();
  await tab.goto(openUrl);
  await finishOnboarding(tab);

  await runWindow(tab);
  if ([...picked].some((name) => name.startsWith("ext-"))) {
    await runExtension(tab, picked);
  }
  const turns = await tableRows(adminKey, "threadTurns", 50);
  writeFileSync(join(OUT, "turns.json"), JSON.stringify(turns, null, 2));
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
  stopLogs?.();
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "model-calls.log"), calls.join("\n"));
  served?.server.close();
  await browser.close();
  await closePersonBrowser();
  host.process.kill("SIGTERM");
  await host.exited;
  llm.stop();
}
process.stdout.write(`out: ${OUT}\n`);
process.exit(exitCode);
