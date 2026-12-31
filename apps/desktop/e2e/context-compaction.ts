/**
 * Desktop e2e: a long browser job keeps a faithful memory (Pi's compaction
 * in the orchestrator, packages/backend/convex/historyMemory.ts).
 *
 * The built host on a fake computer, a scripted model and real browser
 * calls (the runtime's browser proxy driving Playwright MCP in the Handoff
 * window) against a local shop whose pages are big. A Home chat asks for
 * PAGES pages, one browser call each: more than a turn has steps, so the
 * job goes on over continuation turns, and more history than the model's
 * threshold, so the older part is summarized. The scripted model answers
 * the summary requests itself, deterministically (the ask and every
 * "FACT n" line it is shown, the previous summary's included, in Pi's
 * format), and at the end answers with aisle 0's code from what it is sent.
 *
 * It checks:
 * - a summary is made (a summary request, a contextSummaries row) and the
 *   first request after it sends at most the history threshold, the
 *   summary in front;
 * - aisle 0's fact, from the first page, is still in what the model sees
 *   after compaction, and the final answer carries its code;
 * - the "Summarized earlier context" step shows in the live steps;
 * - the turn finishes (the answer is in the chat).
 *
 * Run: bun apps/desktop/e2e/context-compaction.ts (after `bun run
 * build:resources`). E2E_SHOTS: where the screenshots go (2x).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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
  STEP_TIMEOUT_MS,
  WINDOW,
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
/** Pi's SUMMARIZATION_SYSTEM_PROMPT (contextCompaction.ts). */
const SUMMARY_SYSTEM_START = "You are a context summarization assistant.";
/** Pi's COMPACTION_SUMMARY_PREFIX: the summary as the model gets it. */
const SUMMARY_PREFIX =
  "The conversation history before this point was compacted into the following summary";
const DONE_PREFIX = "Done: ";
const ASK =
  "compaction: read every aisle page of the shop, then tell me aisle 0's locker code";
/** Browser calls the job takes: over three turns' worth of steps. */
const PAGES = 42;
/** List items per page: a page snapshot of about 12k chars. */
const PAGE_ITEMS = 70;
/** A summary takes a moment, as a real model's does. */
const SUMMARY_DELAY_MS = 4000;
/**
 * The history threshold for the chat's model (Claude Sonnet 5.6, a 1M
 * window): contextCompaction.ts HISTORY_TOKEN_CEILING.
 */
const HISTORY_TOKEN_CEILING = 50_000;
/** pi-ai's chars per token (its estimate). */
const CHARS_PER_TOKEN = 3.5;
const COMPACTED_LABEL = "Summarized earlier context";
const BOUND_MS = 15 * 60_000;
const SAMPLE_MS = 1000;

const OUT =
  process.env.E2E_OUT ??
  mkdtempSync(join(tmpdir(), "handoff-context-compaction-"));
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

// ---- the shop --------------------------------------------------------------------
const codeOf = (aisle: number) => `K${4000 + aisle * 37}`;
const factOf = (aisle: number) =>
  `FACT ${aisle}: the locker code for aisle ${aisle} is ${codeOf(aisle)}`;
const FACT_LINE =
  /FACT (?<aisle>\d+): the locker code for aisle \d+ is (?<code>K\d+)/gu;

const aislePage = (aisle: number): string => {
  const items: string[] = [];
  for (let index = 0; index < PAGE_ITEMS; index += 1) {
    items.push(
      `<li>Shelf ${index} of aisle ${aisle}: oat flour, rye flour, spelt, cane sugar, sea salt and dried yeast, restocked weekly</li>`
    );
  }
  return `<!doctype html><html><head><title>Aisle ${aisle}</title></head><body><h1>Aisle ${aisle}</h1><p>${factOf(aisle)}</p><ul>${items.join("")}</ul></body></html>`;
};

const serveSite = async () => {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://shop");
    const aisle = Number(url.searchParams.get("aisle") ?? "0");
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(aislePage(aisle));
  });
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", done);
  });
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
};

// ---- the model -------------------------------------------------------------------
let siteUrl = "";
let pagesRead = 0;
const calls: string[] = [];

interface SummaryCall {
  at: number;
  facts: number;
  promptChars: number;
}
const summaryCalls: SummaryCall[] = [];

interface MainCall {
  at: number;
  /** The turn's first step (its prompt is the last message). */
  firstStep: boolean;
  /** The summary is in front of the history. */
  hasSummary: boolean;
  /** Estimated tokens of the history (before the turn's prompt). */
  historyTokens: number;
  /** Aisle 0's fact is somewhere in what it was sent. */
  seesFirstFact: boolean;
}
const mainCalls: MainCall[] = [];

const textOfMessage = (message: ChatMessage): string => messageText(message);

/** The facts a text shows, by aisle. */
const factsIn = (text: string): Map<number, string> => {
  const found = new Map<number, string>();
  for (const match of text.matchAll(FACT_LINE)) {
    const aisle = Number(match.groups?.aisle);
    const code = match.groups?.code;
    if (code) {
      found.set(aisle, code);
    }
  }
  return found;
};

/**
 * The summary a model writes, deterministically: the ask (or the previous
 * summary's goal) and every fact it is shown, in Pi's format.
 */
const summaryText = (prompt: string): string => {
  const facts = factsIn(prompt);
  const goal = prompt.includes(ASK) ? ASK : "read the shop's aisle pages";
  const read = [...facts.keys()].sort((a, b) => a - b);
  return [
    "## Goal",
    goal,
    "",
    "## Constraints & Preferences",
    "- (none)",
    "",
    "## Progress",
    "### Done",
    `- [x] Read aisle pages ${read.join(", ")}`,
    "",
    "### In Progress",
    "- [ ] Reading the remaining aisle pages",
    "",
    "## Key Decisions",
    "- **One page at a time**: each page is read with browser_navigate",
    "",
    "## Next Steps",
    "1. Read the next aisle page",
    "",
    "## Critical Context",
    ...read.map((aisle) => `- ${factOf(aisle)}`),
  ].join("\n");
};

/** The history's size: everything before the turn's prompt (the last user message). */
const historyTokensOf = (messages: ChatMessage[]): number => {
  let lastUser = -1;
  for (const [index, message] of messages.entries()) {
    if (message.role === "user") {
      lastUser = index;
    }
  }
  const history = messages.slice(1, Math.max(1, lastUser));
  const chars = history
    .map((message) =>
      [
        textOfMessage(message),
        ...(message.tool_calls ?? []).map(
          (call) => call.function.name + call.function.arguments
        ),
      ].join("")
    )
    .join("").length;
  return Math.ceil(chars / CHARS_PER_TOKEN);
};

/** What a real model does when its turn offers no browser tool any more. */
const forcedStep = (offered: string[], turn: string[]): Step => {
  if (offered.includes("post_message") && !turn.includes("post_message")) {
    return toolCall("post_message", {
      text: `Still working: ${pagesRead} of ${PAGES} aisle pages read.`,
    });
  }
  return toolCall("wait", { on: "person", reason: "the rest of the pages" });
};

const nextStep = (request: ChatRequest): Step => {
  const offered = (request.tools ?? []).map((item) => item.function.name);
  const turn = turnTools(request.messages);
  if (!offered.includes("browser_navigate")) {
    return forcedStep(offered, turn);
  }
  if (pagesRead >= PAGES) {
    const code =
      factsIn(request.messages.map(textOfMessage).join("\n")).get(0) ??
      "unknown";
    return {
      text: `${DONE_PREFIX}read all ${PAGES} aisle pages. Aisle 0's locker code is ${code}.`,
    };
  }
  const aisle = pagesRead;
  pagesRead += 1;
  return toolCall("browser_navigate", {
    url: `${siteUrl}/aisle?aisle=${aisle}`,
  });
};

const answerSummary = async (request: ChatRequest): Promise<Response> => {
  const prompt = request.messages
    .filter((message) => message.role === "user")
    .map(textOfMessage)
    .join("\n");
  summaryCalls.push({
    at: Date.now(),
    promptChars: prompt.length,
    facts: factsIn(prompt).size,
  });
  calls.push(
    `${new Date().toISOString()} summary <- ${prompt.length} chars, ${factsIn(prompt).size} facts`
  );
  await sleep(SUMMARY_DELAY_MS);
  return textJson(request, summaryText(prompt));
};

const llm = serveChatCompletions(FAKE_LLM_PORT, async (request, signal) => {
  const system = String(request.messages[0]?.content ?? "");
  if (system.startsWith(TITLE_PROMPT_START)) {
    return textJson(request, JSON.stringify("Aisles"));
  }
  const summaryAsked = request.messages.some(
    (message) =>
      message.role === "system" &&
      textOfMessage(message).includes(SUMMARY_SYSTEM_START)
  );
  if (summaryAsked) {
    return await answerSummary(request);
  }
  if (
    !(
      conversationText(request.messages).includes("compaction:") ||
      conversationText(request.messages).includes(SUMMARY_PREFIX)
    )
  ) {
    return stepResponse(
      request,
      { text: `${DONE_PREFIX}nothing to do` },
      signal
    );
  }
  const all = request.messages.map(textOfMessage).join("\n");
  const last = request.messages.at(-1);
  mainCalls.push({
    at: Date.now(),
    historyTokens: historyTokensOf(request.messages),
    hasSummary: request.messages
      .slice(1, 3)
      .some((message) => textOfMessage(message).includes(SUMMARY_PREFIX)),
    seesFirstFact: factsIn(all).has(0),
    firstStep: last?.role === "user",
  });
  const next = nextStep(request);
  calls.push(
    `${new Date().toISOString()} ${stepName(next)} <- ${mainCalls.at(-1)?.historyTokens} history tokens, summary ${mainCalls.at(-1)?.hasSummary}, fact 0 ${mainCalls.at(-1)?.seesFirstFact}`
  );
  return stepResponse(request, next, signal);
});

// ---- host --------------------------------------------------------------------------
const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);

const shoot = async (tab: Page, name: string) => {
  await tab.screenshot({ path: join(SHOTS, `${name}.png`) });
  process.stdout.write(`  screenshot ${join(SHOTS, `${name}.png`)}\n`);
};

/** Opens the live steps list (it starts folded) when it is there. */
const openLiveSteps = async (tab: Page) => {
  await tab
    .evaluate(() => {
      const toggle = document.querySelector(
        '[data-slot="agent-typing"] [data-slot="steps-toggle"]'
      );
      if (
        toggle instanceof HTMLElement &&
        toggle.getAttribute("aria-expanded") === "false"
      ) {
        toggle.click();
      }
    })
    .catch(() => undefined);
};

const compactedStepShown = async (tab: Page): Promise<boolean> =>
  await tab
    .evaluate(
      (label) =>
        [...document.querySelectorAll('[data-slot="work-step"]')].some(
          (element) =>
            element instanceof HTMLElement &&
            element.offsetParent !== null &&
            (element.textContent ?? "").includes(label)
        ),
      COMPACTED_LABEL
    )
    .catch(() => false);

const answered = async (tab: Page): Promise<string | undefined> =>
  await tab
    .evaluate((prefix) => {
      const text = document.body.textContent ?? "";
      const at = text.indexOf(`${prefix}read all`);
      return at === -1 ? undefined : text.slice(at, at + 160);
    }, DONE_PREFIX)
    .catch(() => undefined);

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

/** Watches the chat until the answer shows; shoots the summary step once. */
const watch = async (tab: Page) => {
  const started = Date.now();
  let shotStep = false;
  let answer: string | undefined;
  while (!answer && Date.now() - started < BOUND_MS) {
    // biome-ignore lint/performance/noAwaitInLoops: one look per second, in order.
    await openLiveSteps(tab);
    if (!shotStep && (await compactedStepShown(tab))) {
      shotStep = true;
      await tab
        .locator('[data-slot="work-step"]', { hasText: COMPACTED_LABEL })
        .first()
        .scrollIntoViewIfNeeded()
        .catch(() => undefined);
      await shoot(tab, "summarized-step");
    }
    answer = await answered(tab);
    await sleep(SAMPLE_MS);
  }
  return { answer, shotStep, tookMs: Date.now() - started };
};

/** Opens every finished turn's steps, for the last shot. */
const openFinishedTurns = async (tab: Page) => {
  await tab
    .evaluate(() => {
      for (const toggle of document.querySelectorAll(
        '[data-slot="work-summary"] [data-slot="steps-toggle"]'
      )) {
        if (
          toggle instanceof HTMLElement &&
          toggle.getAttribute("aria-expanded") === "false"
        ) {
          toggle.click();
        }
      }
    })
    .catch(() => undefined);
  await sleep(500);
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

  step(`Home chat: a browser job of ${PAGES} pages`);
  await newChat(tab, ASK);
  const watched = await watch(tab);
  await sleep(2000);
  await openFinishedTurns(tab);
  await shoot(tab, "finished-chat");

  step("What the model was sent");
  const summaries = await tableRows(adminKey, "contextSummaries", 10);
  writeFileSync(
    join(OUT, "summaries.json"),
    JSON.stringify(summaries, null, 2)
  );
  const [row] = summaries;
  check(
    summaryCalls.length > 0,
    `a summary was asked for (${summaryCalls.length} requests)`
  );
  check(
    row !== undefined && Number(row.compactions) >= 1,
    `the chat's memory is stored with its cut point (${String(row?.compactions ?? 0)} compactions, cut at order ${String(row?.firstKeptOrder)})`
  );
  check(
    typeof row?.summary === "string" && row.summary.includes(factOf(0)),
    "the stored summary keeps aisle 0's fact"
  );
  const firstSummaryAt = summaryCalls[0]?.at ?? Number.POSITIVE_INFINITY;
  const after = mainCalls.filter((call) => call.at > firstSummaryAt);
  const nextFirst = after.find((call) => call.firstStep);
  check(
    nextFirst?.hasSummary === true,
    "the first request after the summary sends it in front of the history"
  );
  check(
    nextFirst !== undefined && nextFirst.historyTokens <= HISTORY_TOKEN_CEILING,
    `that request's history stays under the threshold (~${nextFirst?.historyTokens ?? "?"} of ${HISTORY_TOKEN_CEILING} tokens)`
  );
  const largestFirst = Math.max(
    0,
    ...after.filter((call) => call.firstStep).map((call) => call.historyTokens)
  );
  check(
    largestFirst <= HISTORY_TOKEN_CEILING,
    `every turn after it starts under the threshold (largest ~${largestFirst} tokens)`
  );
  check(
    after.length > 0 && after.every((call) => call.seesFirstFact),
    `aisle 0's fact is in every request after compaction (${after.filter((call) => call.seesFirstFact).length} of ${after.length})`
  );
  check(pagesRead >= PAGES, `all ${PAGES} pages were read (${pagesRead})`);
  check(
    watched.answer?.includes(codeOf(0)) === true,
    `the turn finishes with aisle 0's code (${watched.answer ?? "no answer"})`
  );
  check(
    watched.shotStep,
    `the "${COMPACTED_LABEL}" step shows in the live steps`
  );
  const turns = await tableRows(adminKey, "threadTurns", 50);
  writeFileSync(join(OUT, "turns.json"), JSON.stringify(turns, null, 2));
  exitCode = failures.length === 0 ? 0 : 1;
  step(
    exitCode === 0
      ? `PASS in ${Math.round(watched.tookMs / 1000)} s (screenshots in ${SHOTS})`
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
  host.process.kill("SIGTERM");
  await host.exited;
  llm.stop();
}
process.stdout.write(`out: ${OUT}\n`);
process.exit(exitCode);
