/**
 * Desktop e2e: the composer's context ring shows what the last model
 * request carried, by kind (packages/backend/convex/contextBreakdown.ts,
 * apps/web/src/components/composer/context-breakdown.tsx).
 *
 * The built host on a fake computer, a scripted model and real browser
 * calls (the runtime's browser proxy driving Playwright MCP) against a local
 * page. A Home chat gets two messages:
 * 1. "hello": the model answers in text, no tool call;
 * 2. "read the page": the model opens the local page and reads it
 *    (browser_navigate, browser_snapshot), then answers.
 * The scripted model reports input tokens near what it was sent (as a real
 * provider does), so the card's total is the provider's count.
 *
 * It checks, from the card the ring opens (keyboard focus, then hover):
 * - the kinds add up to the total; system instructions and tool
 *   definitions are there, the total is under the window;
 * - after the first turn there are no tool results; after the second the
 *   tool results are there, the total grew and the largest tool results
 *   name the browser and the page's host;
 * - the compaction marker and the free space / reserve rows show;
 * - screenshots at 2x, light and dark, of both cards.
 *
 * Run: bun apps/desktop/e2e/context-breakdown.ts (after `bun run
 * build:resources`). E2E_SHOTS: where the screenshots go.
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
import type { ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  conversationText,
  serveChatCompletions,
  stepName,
  stepResponse,
  textJson,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_995;
const TITLE_PROMPT_START = "You name chat conversations.";
const HELLO = "ctxcard: hello, what can you do?";
const READ = "ctxcard: read the price page and tell me the oat price";
const HELLO_REPLY = "Hi! I can browse, build apps and run tasks for you.";
const READ_REPLY = "Done: oat flour is 3.20 a bag.";
/** List items on the page: a snapshot of a few thousand tokens. */
const PAGE_ITEMS = 120;
/** The fake's own constant usage, replaced by a count near what was sent. */
const FAKE_PROMPT_TOKENS = '"prompt_tokens":100';
/** Chars per token a provider's tokenizer roughly lands on for JSON. */
const PROVIDER_CHARS_PER_TOKEN = 3.2;
const CARD_TIMEOUT_MS = 90_000;
const THOUSAND = 1000;
const TOKEN_TEXT = /(?<value>[\d.]+)(?<unit>[kM]?)/u;
const MILLION = 1_000_000;

const OUT =
  process.env.E2E_OUT ??
  mkdtempSync(join(tmpdir(), "handoff-context-breakdown-"));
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

// ---- the page ----------------------------------------------------------------------
const pricePage = (): string => {
  const items: string[] = [];
  for (let index = 0; index < PAGE_ITEMS; index += 1) {
    items.push(
      `<li>Item ${index}: oat flour, rye flour, spelt and cane sugar, 3.20 a bag, restocked weekly</li>`
    );
  }
  return `<!doctype html><html><head><title>Prices</title></head><body><h1>Prices</h1><ul>${items.join("")}</ul></body></html>`;
};

const serveSite = async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(pricePage());
  });
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", done);
  });
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
};

// ---- the model -----------------------------------------------------------------------
let siteUrl = "";
const calls: string[] = [];

const nextStep = (request: ChatRequest): Step => {
  const offered = (request.tools ?? []).map((item) => item.function.name);
  const turn = turnTools(request.messages);
  const last = request.messages.findLast((message) => message.role === "user");
  const lastText = conversationText(last ? [last] : []);
  if (!lastText.includes(READ)) {
    return { text: HELLO_REPLY };
  }
  if (
    offered.includes("browser_navigate") &&
    !turn.includes("browser_navigate")
  ) {
    return toolCall("browser_navigate", { url: `${siteUrl}/prices` });
  }
  if (
    offered.includes("browser_snapshot") &&
    !turn.includes("browser_snapshot")
  ) {
    return toolCall("browser_snapshot", {});
  }
  return { text: READ_REPLY };
};

/** The response with input tokens near what the request carried. */
const withRealUsage = async (
  response: Response,
  request: ChatRequest
): Promise<Response> => {
  const sent = JSON.stringify({
    messages: request.messages,
    tools: request.tools ?? [],
  }).length;
  const tokens = Math.ceil(sent / PROVIDER_CHARS_PER_TOKEN);
  const body = (await response.text()).replaceAll(
    FAKE_PROMPT_TOKENS,
    `"prompt_tokens":${tokens}`
  );
  return new Response(body, { headers: response.headers });
};

const llm = serveChatCompletions(FAKE_LLM_PORT, async (request, signal) => {
  const system = String(request.messages[0]?.content ?? "");
  if (system.startsWith(TITLE_PROMPT_START)) {
    return textJson(request, JSON.stringify("Prices"));
  }
  if (!conversationText(request.messages).includes("ctxcard:")) {
    return stepResponse(request, { text: "Nothing to do." }, signal);
  }
  const next = nextStep(request);
  calls.push(`${new Date().toISOString()} ${stepName(next)}`);
  return await withRealUsage(stepResponse(request, next, signal), request);
});

// ---- host ----------------------------------------------------------------------------
const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);

/** "12.3k" -> 12300, "1M" -> 1000000, "≈840" -> 840. */
const tokensOf = (text: string): number => {
  const match = TOKEN_TEXT.exec(text.replace("≈", ""));
  if (!match?.groups) {
    return Number.NaN;
  }
  const value = Number(match.groups.value);
  if (match.groups.unit === "M") {
    return value * MILLION;
  }
  return match.groups.unit === "k" ? value * THOUSAND : value;
};

interface CardReading {
  approx: boolean;
  compactMarker: boolean;
  /** Each kind's tokens by its label. */
  kinds: Map<string, number>;
  summarized: boolean;
  topResults: string[];
  total: number;
  totalText: string;
  window: number;
}

const readCard = async (tab: Page): Promise<CardReading> => {
  const card = tab.locator('[data-slot="context-card"]');
  await card.waitFor({ state: "visible", timeout: 10_000 });
  const raw = await card.evaluate((element) => {
    const rows = [
      ...element.querySelectorAll('ul[aria-label="Context by kind"] > li'),
    ]
      .filter((row) => row.querySelectorAll("span").length >= 3)
      .map((row) => {
        const spans = row.querySelectorAll(":scope > span");
        return {
          label: spans[1]?.textContent ?? "",
          tokens: spans[2]?.textContent ?? "",
        };
      });
    return {
      total:
        element.querySelector('[data-slot="context-total"]')?.textContent ?? "",
      rows,
      marker: element.querySelector('[data-slot="compact-marker"]') !== null,
      summarized:
        element.querySelector('[data-slot="context-summarized"]') !== null,
      top: [
        ...element.querySelectorAll('[data-slot="top-tool-results"] li'),
      ].map((row) => row.textContent ?? ""),
    };
  });
  const [used = "", rest = ""] = raw.total.split("/");
  return {
    totalText: raw.total,
    approx: raw.total.includes("≈"),
    total: tokensOf(used),
    window: tokensOf(rest),
    kinds: new Map(raw.rows.map((row) => [row.label, tokensOf(row.tokens)])),
    compactMarker: raw.marker,
    summarized: raw.summarized,
    topResults: raw.top,
  };
};

const ring = (tab: Page) => tab.locator('[data-slot="context-ring"]').first();

/** Opens the card from the keyboard (focus), reads it, closes it with Escape. */
const openByFocus = async (tab: Page): Promise<CardReading> => {
  await ring(tab).focus();
  const reading = await readCard(tab);
  return reading;
};

const closeCard = async (tab: Page) => {
  await tab.keyboard.press("Escape");
  await tab
    .locator('[data-slot="context-card"]')
    .waitFor({ state: "hidden", timeout: 5000 })
    .catch(() => undefined);
  await tab.locator("body").click({ position: { x: 5, y: 5 } });
};

const shoot = async (tab: Page, name: string) => {
  const path = join(SHOTS, `${name}.png`);
  await tab.screenshot({ path });
  process.stdout.write(`  screenshot ${path}\n`);
};

/** Light and dark shots with the card open. */
const shootBoth = async (tab: Page, name: string) => {
  await shoot(tab, `${name}-light`);
  await tab.emulateMedia({ colorScheme: "dark" });
  await tab.evaluate(() => document.documentElement.classList.add("dark"));
  await sleep(400);
  await shoot(tab, `${name}-dark`);
  await tab.emulateMedia({ colorScheme: "light" });
  await tab.evaluate(() => document.documentElement.classList.remove("dark"));
  await sleep(200);
};

const waitForText = async (tab: Page, text: string) => {
  await tab
    .getByText(text, { exact: false })
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
};

/** Waits until the ring shows a total other than `previous`. */
const waitForRing = async (tab: Page, previous: string | null) => {
  const started = Date.now();
  while (Date.now() - started < CARD_TIMEOUT_MS) {
    // biome-ignore lint/performance/noAwaitInLoops: polled in order.
    const label = await ring(tab)
      .getAttribute("aria-label", { timeout: 2000 })
      .catch(() => null);
    if (label && label !== previous) {
      return label;
    }
    await sleep(500);
  }
  return null;
};

const sumKinds = (reading: CardReading) => {
  let total = 0;
  for (const [label, tokens] of reading.kinds) {
    if (label !== "Free space" && label !== "Reserved for the reply") {
      total += tokens;
    }
  }
  return total;
};

/** Each kind is rounded to 0.1k in the card: the sum may drift that much. */
const ROUNDING_SLACK = 0.06;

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

  step("Home chat, first message: a text answer, no tool call");
  await tab.goto(`${WEB}/dashboard`);
  const message = tab.getByLabel("Message Handoff");
  await message.waitFor({ timeout: STEP_TIMEOUT_MS });
  await message.fill(HELLO);
  await message.press("Enter");
  await tab.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  await waitForText(tab, HELLO_REPLY);
  const firstLabel = await waitForRing(tab, null);
  check(firstLabel !== null, `the ring shows (${firstLabel ?? "none"})`);
  const first = await openByFocus(tab);
  process.stdout.write(
    `  card: ${first.totalText}; ${[...first.kinds].map(([label, tokens]) => `${label} ${tokens}`).join(", ")}\n`
  );
  check(true, "keyboard focus opens the card");
  check(
    !first.approx,
    `the total is the provider's count, no ≈ (${first.totalText})`
  );
  check(
    first.total > 1000 && first.total < first.window,
    `the total is plausible: ${first.total} of a ${first.window} window`
  );
  check(
    (first.kinds.get("System instructions") ?? 0) > 500 &&
      (first.kinds.get("Tool definitions") ?? 0) > 500,
    `system instructions (${first.kinds.get("System instructions")}) and tool definitions (${first.kinds.get("Tool definitions")}) are there`
  );
  check(
    (first.kinds.get("Messages") ?? 0) > 0 &&
      (first.kinds.get("Thread state") ?? 0) > 0,
    "messages and the thread state are there"
  );
  check(
    !first.kinds.has("Tool results"),
    "no tool results before any tool call"
  );
  check(
    Math.abs(sumKinds(first) - first.total) <=
      Math.max(300, first.total * ROUNDING_SLACK),
    `the kinds add up to the total (${sumKinds(first)} vs ${first.total})`
  );
  check(
    first.kinds.has("Free space") && first.kinds.has("Reserved for the reply"),
    "free space and the reply's reserve are listed"
  );
  check(first.compactMarker, "the compaction marker is drawn");
  await shootBoth(tab, "card-first-turn");
  await closeCard(tab);

  step("Second message: two real browser calls, then the answer");
  const composer = tab.getByLabel("Message Handoff");
  await composer.fill(READ);
  await composer.press("Enter");
  await waitForText(tab, READ_REPLY);
  const secondLabel = await waitForRing(tab, firstLabel);
  check(
    secondLabel !== null,
    `the ring changes after the tool calls (${secondLabel ?? "unchanged"})`
  );
  // Hover opens it too.
  await ring(tab).hover();
  const second = await readCard(tab);
  process.stdout.write(
    `  card: ${second.totalText}; ${[...second.kinds].map(([label, tokens]) => `${label} ${tokens}`).join(", ")}; top: ${second.topResults.join(" | ")}\n`
  );
  check(true, "hovering the ring opens the card");
  check(
    second.total > first.total,
    `the total grew (${first.total} -> ${second.total})`
  );
  check(
    (second.kinds.get("Tool results") ?? 0) > 500,
    `tool results are counted (${second.kinds.get("Tool results")})`
  );
  check(
    (second.kinds.get("Tool calls") ?? 0) > 0,
    `tool calls are counted (${second.kinds.get("Tool calls")})`
  );
  const host127 = new URL(siteUrl).host;
  check(
    second.topResults.some(
      (row) => row.includes("browser") && row.includes(host127)
    ),
    `the largest tool results name the browser call and the page (${second.topResults.join(" | ")})`
  );
  check(
    Math.abs(sumKinds(second) - second.total) <=
      Math.max(300, second.total * ROUNDING_SLACK),
    `the kinds add up to the total (${sumKinds(second)} vs ${second.total})`
  );
  await shootBoth(tab, "card-after-tool-calls");
  await closeCard(tab);

  const stats = await tableRows(adminKey, "orchestratorTurnStats", 20);
  writeFileSync(join(OUT, "turn-stats.json"), JSON.stringify(stats, null, 2));
  check(
    stats.some(
      (row) => typeof row.context === "object" && row.context !== null
    ),
    "the turn stats store the breakdown"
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
