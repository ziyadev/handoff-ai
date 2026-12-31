/**
 * Desktop e2e for the flow map (components/flow, convex/flowMap.ts): the
 * built host on a fake computer (lib/fake-computer.ts), the stand-in
 * `claude` for helpers (stub-claude.mjs) and a scripted lead (below).
 * Driven in Chromium:
 *
 * 1. A task: the lead makes an app (create_app), hands two jobs to two
 *    helpers (one checks a local web page in the browser, BROWSER-VISIT),
 *    waits for both and says it's done. The Flow tab shows You → Handoff →
 *    both helpers, with the arrows in between; each helper's status goes
 *    working → done while the page is open; the lead's card carries the
 *    app chip and the browsing helper the browser chip; a click on a
 *    helper opens its steps beside the map. Screenshots mid-run and
 *    finished (light and dark), the side panel and full screen.
 * 2. A routine: its page previews the planned flow (what starts it → the
 *    team that gets the work → its helpers). Screenshots.
 *
 * Run: bun apps/desktop/e2e/flow-map.ts (after `bun run build:resources`).
 * E2E_CLI=pinned|path as run.ts; E2E_SHOTS: where the screenshots go.
 * Keep E2E_OUT short: Chrome's profile socket lives under it, and a long
 * path makes the browser abort ("Socket path too long").
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { ordersApp } from "../../../packages/backend/tests/fixtures/apps.ts";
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

const FAKE_LLM_PORT = 14_996;
const ROLE = "fixer";
const STEP_TIMEOUT_MS = 240_000;
const SAMPLE_MS = 100;
const WINDOW = { width: 1440, height: 900 };
const THEMES = ["light", "dark"] as const;
/** How long each helper works (ms): long enough to see it working. */
const BROWSE_MS = 20_000;
const WRITE_MS = 32_000;
const DONE_TEXT = "Both helpers are done ⟦T:flow⟧.";
const BROWSE_JOB = "Check the spring menu on the café's site";
const WRITE_JOB = "Write a short note for the team";

const OUT = process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-flow-"));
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

// ---- the site the helper checks (local, no internet) ---------------------------
const PAGE = `<!doctype html><html><head><title>Fern Coffee · Spring menu</title></head>
<body><h1>Spring menu</h1><ul><li>Cherry blossom latte $5.40</li>
<li>Honey lavender cold brew $5.10</li></ul></body></html>`;
const site = createServer((_, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(PAGE);
});
await new Promise<void>((done) => {
  site.listen(0, "127.0.0.1", done);
});
const SITE_URL = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;

// ---- the lead ------------------------------------------------------------------
const FLOW_MARK = "⟦T:flow⟧";

/** Make the app, hand off both jobs, wait for each helper, say done. */
const leadStep = (request: ChatRequest): Step => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  const delegated = all.filter((name) => name === "delegate").length;
  const waits = all.filter((name) => name === "wait").length;
  if (!all.includes("create_app")) {
    return toolCall("create_app", { app: ordersApp });
  }
  if (delegated === 0) {
    return toolCall("delegate", {
      role: ROLE,
      summary: BROWSE_JOB,
      task: `${BROWSE_JOB}. STUB-TOOLS:3 STRESS-SLOW:${BROWSE_MS} BROWSER-VISIT:${SITE_URL}`,
    });
  }
  if (delegated === 1) {
    return toolCall("delegate", {
      role: ROLE,
      summary: WRITE_JOB,
      task: `${WRITE_JOB}. STUB-TOOLS:4 STRESS-SLOW:${WRITE_MS}`,
    });
  }
  if (turn.includes("post_message")) {
    return toolCall("wait", { on: "person", reason: "your review" });
  }
  if (waits === 0) {
    return toolCall("wait", {
      on: "worker",
      agent: `@${ROLE}`,
      reason: `@${ROLE} to report`,
    });
  }
  if (waits === 1) {
    return toolCall("wait", {
      on: "worker",
      agent: `@${ROLE}-2`,
      reason: `@${ROLE}-2 to report`,
    });
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: DONE_TEXT });
  }
  return toolCall("wait", { on: "person", reason: "your review" });
};

const calls: string[] = [];
const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  const asked = conversationText(request.messages);
  const next: Step = asked.includes(FLOW_MARK)
    ? leadStep(request)
    : { text: "Done." };
  calls.push(stepName(next));
  return stepResponse(request, next, signal);
});

// ---- host ----------------------------------------------------------------------
const { bin, dataDir, hostEnvironment } = makeFakeComputer(OUT, CLI_SOURCE);
const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);

const stubLog = () => {
  try {
    return readFileSync(join(bin, "stub-claude.log"), "utf8");
  } catch {
    return "";
  }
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
  await name.fill("Flow");
  await page.getByLabel("Email").fill("flow@example.com");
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
  for (let tries = 3; tries > 0; tries -= 1) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: retried in order.
      await page.goto(`${WEB}/threads/new`, { timeout: STEP_TIMEOUT_MS });
      await field.waitFor({ timeout: 60_000 });
      break;
    } catch (error) {
      if (tries === 1) {
        throw error;
      }
    }
  }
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

const shotBoth = async (page: Page, name: string) => {
  for (const theme of THEMES) {
    // biome-ignore lint/performance/noAwaitInLoops: one theme after the other.
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
};

interface StatusSample {
  at: number;
  statuses: Record<string, string>;
}

/** Records each card's status whenever one changes, until the page closes. */
const watchStatuses = async (page: Page) => {
  await page.evaluate((every) => {
    const samples: StatusSample[] = [];
    (window as unknown as { __flow: StatusSample[] }).__flow = samples;
    window.setInterval(() => {
      const statuses: Record<string, string> = {};
      for (const node of document.querySelectorAll<HTMLElement>(
        "[data-flow-tab] [data-flow-node]"
      )) {
        statuses[node.dataset.flowNode ?? ""] = node.dataset.status ?? "";
      }
      const last = samples.at(-1);
      if (JSON.stringify(last?.statuses) !== JSON.stringify(statuses)) {
        samples.push({ at: Date.now(), statuses });
      }
    }, every);
  }, SAMPLE_MS);
};

const statusSamples = async (page: Page) =>
  await page.evaluate(
    () => (window as unknown as { __flow: StatusSample[] }).__flow
  );

const card = (page: Page, id: string) =>
  page.locator(`[data-flow-tab] [data-flow-node="${id}"]`);

const waitForStatus = async (page: Page, id: string, status: string) => {
  await card(page, id)
    .and(page.locator(`[data-status="${status}"]`))
    .waitFor({ timeout: STEP_TIMEOUT_MS });
};

/** A card this short on screen is unreadable (the map shrank too far). */
const MIN_CARD_PX = 60;

/** Every card's height on screen (CSS px), and that each is readable. */
const checkReadable = async (page: Page, scope: string, when: string) => {
  const heights = await page
    .locator(`${scope} [data-flow-node]`)
    .evaluateAll((nodes) =>
      nodes.map((node) => Math.round(node.getBoundingClientRect().height))
    );
  check(
    heights.length > 0 && heights.every((height) => height >= MIN_CARD_PX),
    `${when}: every card is at least ${MIN_CARD_PX}px tall (${heights.join(", ")})`
  );
};

const edgeIn = async (page: Page, from: string, to: string) =>
  (await page
    .locator(
      `[data-flow-tab] [data-flow-edge][data-from="${from}"][data-to="${to}"]`
    )
    .count()) > 0;

// ---- 1. a task -------------------------------------------------------------------
const helperA = `agent:${ROLE}`;
const helperB = `agent:${ROLE}-2`;

const taskMap = async (chrome: Browser, openUrl: string) => {
  const page = await chrome.newPage({ viewport: WINDOW, deviceScaleFactor: 2 });
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  await handOff(page, `Get the spring menu out to the team ${FLOW_MARK}`);
  const threadUrl = page.url();
  step("the Flow tab");
  await page.getByRole("radio", { name: "Flow" }).click();
  await page.waitForURL((url) => url.searchParams.get("view") === "flow");
  await page.locator("[data-flow-tab]").waitFor({ timeout: 60_000 });
  await watchStatuses(page);
  await card(page, "you").waitFor({ timeout: STEP_TIMEOUT_MS });
  const lead = page.locator(
    '[data-flow-tab] [data-flow-node][data-kind="lead"]'
  );
  await lead.waitFor({ timeout: STEP_TIMEOUT_MS });
  const leadId = (await lead.getAttribute("data-flow-node")) ?? "";
  check(leadId.startsWith("agent:"), `the lead's card is there (${leadId})`);

  step("both helpers working, side by side");
  await waitForStatus(page, helperA, "working");
  await waitForStatus(page, helperB, "working");
  check(
    (await card(page, helperA).getAttribute("data-kind")) === "helper" &&
      (await card(page, helperB).getAttribute("data-kind")) === "helper",
    "two helper cards"
  );
  check(await edgeIn(page, "you", leadId), "an arrow from You to Handoff");
  check(
    (await edgeIn(page, leadId, helperA)) &&
      (await edgeIn(page, leadId, helperB)),
    "an arrow from Handoff to each helper"
  );
  const handedA =
    (await page
      .locator(`[data-flow-tab] [data-flow-edge][data-to="${helperA}"]`)
      .textContent()) ?? "";
  check(
    handedA.includes(BROWSE_JOB),
    `the arrow says what was handed: "${handedA}"`
  );
  await page.waitForTimeout(1500);
  await checkReadable(page, "[data-flow-tab]", "panel closed");
  await shotBoth(page, "flow-live");

  step("the browsing helper's chip, and its steps in the side panel");
  await card(page, helperA)
    .locator('[data-flow-tool="browser"]')
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  check(true, "the browsing helper shows the browser chip");
  await card(page, helperA).click();
  const panel = page.locator(`[data-flow-tab] [data-flow-panel="${helperA}"]`);
  await panel.waitFor({ timeout: 30_000 });
  const steps = panel.locator("[data-flow-steps]");
  await steps.waitFor({ timeout: 60_000 });
  await page.waitForFunction(
    (selector) =>
      (document.querySelector(selector)?.textContent ?? "").length > 20,
    `[data-flow-tab] [data-flow-panel="${helperA}"] [data-flow-steps]`,
    { timeout: 60_000 }
  );
  const panelText = (await panel.textContent()) ?? "";
  check(panelText.includes(BROWSE_JOB), "the panel shows what it was handed");
  check(
    (await steps.textContent())?.trim() !== "No steps yet.",
    `the panel shows its steps: "${((await steps.textContent()) ?? "").slice(0, 80)}"`
  );
  await page.waitForTimeout(800);
  await checkReadable(page, "[data-flow-tab]", "panel open");
  await shotBoth(page, "flow-panel");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached", timeout: 10_000 });

  step("working → done");
  await waitForStatus(page, helperA, "done");
  await waitForStatus(page, helperB, "done");
  await page
    .getByText(DONE_TEXT)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS })
    .catch(() => undefined);
  const samples = await statusSamples(page);
  for (const id of [helperA, helperB]) {
    const seen = samples
      .map((sample) => sample.statuses[id])
      .filter((status): status is string => Boolean(status))
      .filter((status, index, list) => list[index - 1] !== status);
    check(
      seen.includes("working") &&
        seen.at(-1) === "done" &&
        seen.indexOf("working") < seen.lastIndexOf("done"),
      `${id} went ${seen.join(" → ")} while the page was open`
    );
  }
  await card(page, leadId)
    .locator('[data-flow-tool="app"]')
    .waitFor({ timeout: 60_000 });
  check(true, "Handoff's card shows the app it made");
  // Helpers report back: their result shows on their cards.
  await page.waitForTimeout(1500);
  await checkReadable(page, "[data-flow-tab]", "finished");
  await shotBoth(page, "flow-done");

  step("the lead's steps in the side panel");
  await card(page, leadId).click();
  const leadPanel = page.locator(
    `[data-flow-tab] [data-flow-panel="${leadId}"]`
  );
  await leadPanel.waitFor({ timeout: 30_000 });
  await leadPanel.locator("[data-flow-steps]").waitFor({ timeout: 30_000 });
  check(true, "the lead's panel shows its steps");
  await page.keyboard.press("Escape");

  step("open full screen");
  await page.getByRole("button", { name: "Open full screen" }).click();
  const full = page.locator("[data-flow-full]");
  await full.waitFor({ timeout: 10_000 });
  check(
    (await full.locator("[data-flow-node]").count()) >= 4,
    "full screen shows the same map"
  );
  await page.waitForTimeout(800);
  await checkReadable(page, "[data-flow-full]", "full screen");
  await shotBoth(page, "flow-full");
  await page.keyboard.press("Escape");

  // Keyboard: the cards are buttons in the tab order.
  await page.goto(
    threadUrl.includes("?") ? threadUrl : `${threadUrl}?view=flow`
  );
  await page.locator("[data-flow-tab]").waitFor({ timeout: 60_000 });
  await card(page, "you").waitFor({ timeout: 60_000 });
  const focusable = await page
    .locator("[data-flow-tab] button[data-flow-node]")
    .count();
  check(focusable >= 4, `every card is a button (${focusable})`);
  await page.close();
};

// ---- 2. a routine ---------------------------------------------------------------
const routinePreview = async (chrome: Browser, openUrl: string) => {
  const page = await chrome.newPage({ viewport: WINDOW, deviceScaleFactor: 2 });
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  await page.goto(`${WEB}/routines?new=true&template=weekly-summary`);
  const create = page.getByRole("button", { name: "Create routine" });
  await create.waitFor({ timeout: 60_000 });
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("button")].some(
        (button) =>
          button.textContent?.includes("Create routine") && !button.disabled
      ),
    undefined,
    { timeout: 60_000 }
  );
  await create.click();
  await page.waitForURL((url) => url.pathname.startsWith("/routines/"), {
    timeout: 60_000,
  });
  const plan = page.locator("[data-flow-plan]");
  await plan.locator('[data-flow-node][data-kind="start"]').waitFor({
    timeout: 60_000,
  });
  const kinds = await plan
    .locator("[data-flow-node]")
    .evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLElement).dataset.kind ?? "")
    );
  check(
    kinds.includes("start") && kinds.includes("lead"),
    `the routine's plan: ${kinds.join(", ")}`
  );
  const statuses = await plan
    .locator("[data-flow-node]")
    .evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLElement).dataset.status ?? "")
    );
  check(
    statuses.every((status) => status === "planned"),
    "every card is planned (nothing has run)"
  );
  const startText =
    (await plan.locator('[data-flow-node][data-kind="start"]').textContent()) ??
    "";
  check(
    startText.toLowerCase().includes("friday"),
    `the start card says when: "${startText}"`
  );
  await plan.scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  await checkReadable(page, "[data-flow-plan]", "routine plan");
  await shotBoth(page, "flow-routine");
  const helper = plan.locator('[data-flow-node][data-kind="helper"]').first();
  if ((await helper.count()) > 0) {
    await helper.click();
    await plan.locator("[data-flow-panel]").waitFor({ timeout: 10_000 });
    await page.waitForTimeout(500);
    await plan.screenshot({
      path: join(SHOTS, "flow-routine-panel-light.png"),
    });
  }
  await page.close();
};

// ---- run --------------------------------------------------------------------------
let exitCode = 1;
const browser = await chromium.launch();
try {
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: llm.url });
  const first = await browser.newPage({ viewport: WINDOW });
  await first.goto(openUrl);
  await finishOnboarding(first);
  await first.close();

  step("a task: Handoff makes an app and hands two jobs to two helpers");
  await taskMap(browser, openUrl);
  step("a routine: its page previews the planned flow");
  await routinePreview(browser, openUrl);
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
  const adminKey = adminKeyOf(dataDir);
  const dump: Record<string, unknown> = {};
  for (const table of ["threadAgents", "threadActivities", "sessions"]) {
    // biome-ignore lint/performance/noAwaitInLoops: a few tables, in order.
    dump[table] = await tableRows(adminKey, table, 200).catch(() => []);
  }
  writeFileSync(join(OUT, "db.json"), JSON.stringify(dump, null, 2));
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "stub-claude.log"), stubLog());
  writeFileSync(join(OUT, "model-calls.log"), calls.join("\n"));
  await browser.close();
  host.process.kill("SIGTERM");
  await host.exited;
  llm.stop();
  site.close();
}
process.stdout.write(`out: ${OUT}\n`);
process.exit(exitCode);
