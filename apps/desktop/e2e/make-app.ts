/**
 * "Make me an app" on a Claude subscription, end to end: the orchestrator's
 * requests go through the runtime's real LLM gateway and pi-ai's real
 * Anthropic provider to a stand-in Anthropic API that holds every request to
 * the real API's extended-thinking rules (anthropic-standin.ts): thinking
 * signed and handed back unchanged with the tool calls it led to, no forced
 * tool choice, turns that alternate.
 * - the first message of a chat asks for an app: Claude thinks at length
 *   (many thinking deltas), says it's on it and calls create_app, saves a
 *   first member (write_app_records), then posts its reply and waits, all
 *   streamed slowly as a real model does. While it works the chat shows its
 *   real steps live ("Designing the app", "Saving records", the elapsed
 *   time, the step list); once it's done they fold into "Worked for … ·
 *   N steps" over the reply. The app is made, the reply shows, no request
 *   is refused, nothing is left loading;
 * - a follow-up in the same chat (thinking with a redacted block): add the
 *   members (write_app_records), reply, wait;
 * - an API error: a request the API refuses ends the turn with a message in
 *   the chat and Try again, never endless loading.
 *
 * - each thinking step carries Claude's own reasoning, folded under its
 *   line until someone opens it (live and in the summary); a tool step
 *   without reasoning has no fold and no placeholder.
 *
 * Run: `bun apps/desktop/e2e/make-app.ts` (after build:resources), with
 * E2E_OUT for the data and screenshots (`make-app-*.png`, `thinking-live-*.png`
 * mid-turn and `thinking-done-*.png`, folded and open, `reasoning-*.png` with a
 * step's reasoning, 2x; E2E_SHOTS puts them elsewhere).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Locator, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import {
  gymApp,
  sampleMembers,
} from "../../../packages/backend/tests/fixtures/apps.ts";
import type { StandinReply } from "../../../packages/runtime/test/support/anthropic-standin.ts";
import {
  answeredTools,
  startAnthropicStandin,
} from "../../../packages/runtime/test/support/anthropic-standin.ts";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost } from "./lib/host.ts";

const OUT = process.env.E2E_OUT ?? join(process.cwd(), "e2e-out-make-app");
const SHOTS = process.env.E2E_SHOTS ?? OUT;
mkdirSync(SHOTS, { recursive: true });
const GATEWAY_PORT = 14_989;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 30_000;
const HOST_TIMEOUT_MS = 240_000;
const WINDOW = { width: 1280, height: 860 };
const CLAUDE_CODE = /^Your Claude account/u;
const CHAT_TITLE = "Gym members app";
const TODAY = new Date().toISOString().slice(0, 10);
const ARTIFACT_ID = /artifactId\\?":\\?"(?<id>[^"\\]+)/u;
const HTTP_BAD_REQUEST = 400;

const APP_ASK = "Make me an app to track my gym members and their renewals.";
const APP_ON_IT = "On it: I'll build you a members app.";
const APP_REPLY = "Your gym app is ready in Apps: Iron House Members.";
const MEMBERS_ASK = "Great, now add my current members to it.";
const MEMBERS_REPLY = "Added your current members to Iron House Members.";
const FAIL_ASK = "Now make me a second app for classes.";
const FAIL_REPLY = "Here's the classes plan. (after Try again)";
const ASKS = [APP_ASK, MEMBERS_ASK, FAIL_ASK];
/** The app turn streams one event this often: slow enough to watch it work. */
const SLOW_MS = 220;
/** A fold's slide (200ms) is over. */
const FOLD_SETTLE_MS = 400;
const WORKED_FOR = /^Worked for \d+[hms](?: \d+[ms])? · \d+ steps$/u;

/** A long think, streamed in many deltas as a real one is. */
const longThinking = (topic: string): string[] =>
  Array.from(
    { length: 24 },
    (_, at) => `Planning ${topic}, step ${at + 1}: fields, pages, layout. `
  );

let failAttempts = 0;

/** Of the asks in `text`, the one the person made last. */
const newestAsk = (text: string): string | undefined => {
  let best: string | undefined;
  let at = -1;
  for (const ask of ASKS) {
    const index = text.lastIndexOf(ask);
    if (index > at) {
      at = index;
      best = ask;
    }
  }
  return best;
};

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);

const expect = (ok: boolean, what: string) => {
  if (!ok) {
    throw new Error(what);
  }
  process.stdout.write(`  ✓ ${what}\n`);
};

const appIdIn = (body: Record<string, unknown>): string =>
  ARTIFACT_ID.exec(JSON.stringify(body.messages))?.groups?.id ?? "";

const refusedRequest = () =>
  Response.json(
    {
      type: "error",
      error: {
        type: "invalid_request_error",
        message: "messages.3.content.0: an upstream rule the stand-in made up",
      },
    },
    { status: HTTP_BAD_REQUEST }
  );

/** The tool step after `answered`: the reply, then wait; undefined = first step. */
const followThrough = (
  answered: string[],
  reply: string,
  topic: string
): StandinReply | undefined => {
  if (answered.includes("post_message")) {
    return {
      tools: [
        { name: "wait", input: { on: "person", reason: "their next message" } },
      ],
    };
  }
  if (answered.length > 0) {
    return {
      thinking: longThinking(`the reply about ${topic}`),
      tools: [{ name: "post_message", input: { text: reply } }],
    };
  }
};

/**
 * The app ask, slowly: think, create_app, save a first member, reply, wait.
 * Each request streams one event every SLOW_MS, as a real long turn does.
 */
const appTurn = (
  answered: string[],
  body: Record<string, unknown>
): StandinReply => {
  if (answered.includes("create_app")) {
    return {
      pacedMs: SLOW_MS,
      thinking: longThinking("the first member").slice(0, 8),
      tools: [
        {
          name: "write_app_records",
          input: {
            app_id: appIdIn(body),
            collection: "members",
            add: sampleMembers(TODAY).slice(-1),
          },
        },
      ],
    };
  }
  const next =
    answered.includes("write_app_records") || answered.includes("post_message")
      ? followThrough(answered, APP_REPLY, "the app")
      : undefined;
  if (next) {
    return { ...next, pacedMs: next.thinking ? SLOW_MS : undefined };
  }
  return {
    pacedMs: SLOW_MS,
    thinking: longThinking("the gym app"),
    text: APP_ON_IT,
    tools: [{ name: "create_app", input: { app: gymApp } }],
  };
};

/**
 * How Claude answers. A request without tools (the chat's title) gets a
 * title. Each ask: think at length, act (create_app, write_app_records),
 * post the reply, wait. FAIL_ASK's first request is refused by the API.
 */
const answerFor = (body: Record<string, unknown>): StandinReply | Response => {
  if (!(Array.isArray(body.tools) && body.tools.length > 0)) {
    return { text: CHAT_TITLE };
  }
  const answered = answeredTools(body);
  // The newest ask anywhere: mid-turn the last user message is tool results.
  const ask = newestAsk(JSON.stringify(body.messages));
  if (ask === MEMBERS_ASK) {
    return (
      followThrough(answered, MEMBERS_REPLY, "the members") ?? {
        redacted: true,
        thinking: longThinking("the members"),
        tools: [
          {
            name: "write_app_records",
            input: {
              app_id: appIdIn(body),
              collection: "members",
              add: sampleMembers(TODAY).slice(0, 3),
            },
          },
        ],
      }
    );
  }
  if (ask === FAIL_ASK) {
    const next = followThrough(answered, FAIL_REPLY, "classes");
    if (next) {
      return next;
    }
    failAttempts += 1;
    return failAttempts === 1
      ? refusedRequest()
      : {
          thinking: longThinking("classes"),
          tools: [{ name: "post_message", input: { text: FAIL_REPLY } }],
        };
  }
  return appTurn(answered, body);
};

const onboard = async (page: Page, openUrl: string) => {
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/onboarding", {
    timeout: HOST_TIMEOUT_MS,
  });
  await page
    .getByRole("heading", { name: "Welcome to Handoff" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.keyboard.press("Enter");
  const nameField = page.getByLabel("Your name");
  await nameField.waitFor();
  await nameField.fill("Ziyad");
  await page.getByLabel("Email").fill("owner@example.com");
  await nameField.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByRole("button", { name: "Skip" }).click();
  const claude = page.getByRole("button", { name: CLAUDE_CODE });
  await claude
    .getByText("Signed in as e2e@example.com")
    .waitFor({ timeout: 60_000 });
  await claude.click();
  await page.getByRole("button", { name: "Use Claude" }).click();
  await page.getByRole("button", { name: "Open Handoff" }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: UI_TIMEOUT_MS,
  });
};

/** What shows Handoff on it: the thinking row or its live typing row. */
const working = (page: Page) =>
  page
    .locator('[data-slot="agent-typing"], [aria-label$=" is thinking"]')
    .first();

const send = async (page: Page, text: string) => {
  const box = page.getByLabel("Message Handoff");
  await box.waitFor({ timeout: UI_TIMEOUT_MS });
  await box.fill(text);
  await box.press("Enter");
};

/** The turn wrapped up: no Stop, no thinking row. */
const settled = async (page: Page) => {
  await page
    .getByRole("button", { name: "Stop", exact: true })
    .waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  await working(page).waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
};

/** The live line's step, as people read it. */
const liveStep = (page: Page) =>
  page.locator('[data-slot="agent-typing"] [data-slot="agent-step"]').first();

/**
 * A fold's toggle is closed, and the list it controls isn't drawn or is
 * inert (folded away; Collapse keeps it once opened).
 */
const expectFolded = async (toggle: Locator, what: string) => {
  const expanded = await toggle.getAttribute("aria-expanded");
  const controls = (await toggle.getAttribute("aria-controls")) ?? "";
  const shown = await toggle.page().evaluate((id) => {
    const list = document.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    return list !== null && !list.inert;
  }, controls);
  expect(
    expanded === "false" && !shown,
    `${what} is folded (aria-expanded=${expanded}, list shown: ${shown})`
  );
};

/**
 * Mid-turn, the chat says what Handoff is really doing in one folded line:
 * the tool running ("Designing the app", then "Saving records") with the
 * elapsed time. It never opens on its own; a click opens the step list,
 * which grows as tools start and finish.
 */
const watchProgress = async (page: Page) => {
  const designing = page
    .locator('[data-slot="agent-step"]')
    .filter({ hasText: "Designing the app" })
    .first();
  await designing.waitFor({ timeout: STEP_TIMEOUT_MS });
  expect(
    true,
    `the live line names the step: "${await liveStep(page).textContent()}"`
  );
  const toggle = page
    .locator('[data-slot="agent-typing"] [data-slot="steps-toggle"]')
    .first();
  const steps = page.locator(
    '[data-slot="agent-typing"] [data-slot="work-step"]'
  );
  await expectFolded(toggle, "the live line");
  await page.screenshot({ path: join(SHOTS, "thinking-live-collapsed.png") });
  await toggle.press("Enter");
  expect(
    (await toggle.getAttribute("aria-expanded")) === "true",
    "Enter on the live line opens it"
  );
  await steps.filter({ hasText: "Designing the app" }).first().waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  const labels = await steps.allInnerTexts();
  expect(
    labels.some((text) => text.startsWith("Thinking")),
    `the step list shows the thinking before it (${labels.join(" | ")})`
  );
  await page.waitForTimeout(FOLD_SETTLE_MS);
  await page.screenshot({ path: join(SHOTS, "thinking-live-expanded.png") });
  await steps.filter({ hasText: "Saving records" }).first().waitFor({
    timeout: STEP_TIMEOUT_MS,
  });
  const done = await steps
    .filter({ hasText: "Designing the app" })
    .first()
    .getAttribute("data-running");
  expect(done === null, "a finished step stops running as the next one starts");
  // The thinking before create_app carries Claude's reasoning: a fold of
  // its own on that step, closed; the tool's own step has none.
  const reasoned = page.locator(
    '[data-slot="agent-typing"] [data-slot="step-reasoning-toggle"]'
  );
  await reasoned.first().waitFor({ timeout: UI_TIMEOUT_MS });
  await expectFolded(reasoned.first(), "the live step's reasoning");
  expect(
    (await steps
      .filter({ hasText: "Designing the app" })
      .first()
      .locator('[data-slot="step-reasoning-toggle"]')
      .count()) === 0,
    "a tool step with no reasoning has no fold and no placeholder"
  );
  await page.screenshot({ path: join(SHOTS, "reasoning-live-folded.png") });
};

/**
 * After the turn: one folded "Worked for … · N steps" over the reply, open on
 * a click. The live line was opened by hand, and that stays with this turn:
 * so close it, check that it is folded, and open it again.
 */
const checkSummary = async (page: Page) => {
  const summary = page.locator('[data-slot="work-summary"]').first();
  await summary.waitFor({ timeout: UI_TIMEOUT_MS });
  const toggle = summary.locator('[data-slot="steps-toggle"]');
  const steps = summary.locator('[data-slot="work-step"]');
  const text = ((await toggle.textContent()) ?? "").trim();
  expect(WORKED_FOR.test(text), `the turn folds into "${text}"`);
  expect(
    (await toggle.getAttribute("aria-expanded")) === "true",
    "the turn opened by hand mid-turn stays open once it's over"
  );
  await toggle.click();
  await page.waitForTimeout(FOLD_SETTLE_MS);
  await expectFolded(toggle, "the summary, closed again,");
  await page.screenshot({ path: join(SHOTS, "thinking-done-collapsed.png") });
  await toggle.click();
  await steps.first().waitFor({ timeout: UI_TIMEOUT_MS });
  const labels = await steps.allInnerTexts();
  expect(
    ["Designing the app", "Saving records"].every((label) =>
      labels.some((item) => item.startsWith(label))
    ),
    `its steps open under it (${labels.join(" | ")})`
  );
  await page.waitForTimeout(FOLD_SETTLE_MS);
  await page.screenshot({ path: join(SHOTS, "thinking-done-expanded.png") });
  // Each step shows the reasoning that led to it, once someone opens it:
  // read when the turn opens, closed until then.
  const reasonToggle = summary
    .locator('[data-slot="step-reasoning-toggle"]')
    .first();
  await reasonToggle.waitFor({ timeout: UI_TIMEOUT_MS });
  await expectFolded(reasonToggle, "the finished step's reasoning");
  await reasonToggle.click();
  const reasoning = summary.locator('[data-slot="step-reasoning"]').first();
  await reasoning.waitFor({ timeout: UI_TIMEOUT_MS });
  const thought = ((await reasoning.textContent()) ?? "").trim();
  expect(
    thought.startsWith(longThinking("the gym app").join("").slice(0, 60)),
    `opened, the step shows Claude's thinking ("${thought.slice(0, 60)}…")`
  );
  await page.waitForTimeout(FOLD_SETTLE_MS);
  await reasonToggle.evaluate((button) =>
    button.scrollIntoView({ block: "center" })
  );
  await page.screenshot({ path: join(SHOTS, "reasoning-done-open.png") });
};

/** The follow-up's turn was never opened: its summary is folded. */
const checkFollowUpFolded = async (page: Page) => {
  const summary = page.locator('[data-slot="work-summary"]').last();
  await summary.waitFor({ timeout: UI_TIMEOUT_MS });
  await expectFolded(
    summary.locator('[data-slot="steps-toggle"]'),
    "a turn nobody opened"
  );
};

const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const secret = () =>
  (
    JSON.parse(readFileSync(join(dataDir, "secrets.json"), "utf8")) as {
      SERVICE_SECRET: string;
    }
  ).SERVICE_SECRET;
const standin = startAnthropicStandin({
  answer: answerFor,
  dataDir: join(OUT, "gateway"),
  port: GATEWAY_PORT,
  serviceSecret: secret,
});
const saveRequests = (name: string, from: number) =>
  writeFileSync(
    join(OUT, `make-app-requests-${name}.json`),
    JSON.stringify(standin.requests.slice(from), null, 2)
  );

step(`starting the host (data: ${dataDir})`);
const host = startHost(dataDir, hostEnvironment());
const browser = await chromium.launch();
let code = 1;
try {
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: standin.url });
  step("onboarding");
  const first = await browser.newPage({
    viewport: { width: 352, height: 480 },
  });
  await onboard(first, openUrl);
  await first.close();

  const page = await browser.newPage({
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });

  step("the first message asks for an app: create_app, the reply, no spinner");
  let before = standin.requests.length;
  await send(page, APP_ASK);
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  try {
    await watchProgress(page);
    await page.getByText(APP_REPLY).first().waitFor({
      timeout: STEP_TIMEOUT_MS,
    });
  } finally {
    saveRequests("app", before);
  }
  await settled(page);
  expect(true, "the app turn got its reply and wrapped up");
  await checkSummary(page);
  expect(
    standin.rejected.length === 0,
    `no request was refused (${standin.rejected.join(" | ")})`
  );
  const toolTurn = standin.requests
    .slice(before)
    .some((body) => answeredTools(body).includes("create_app"));
  expect(toolTurn, "create_app ran and its result went back to Claude");

  step("a follow-up with redacted thinking: add the members");
  before = standin.requests.length;
  await send(page, MEMBERS_ASK);
  try {
    await page.getByText(MEMBERS_REPLY).first().waitFor({
      timeout: STEP_TIMEOUT_MS,
    });
  } finally {
    saveRequests("members", before);
  }
  await settled(page);
  expect(
    standin.rejected.length === 0,
    `still no request refused (${standin.rejected.join(" | ")})`
  );
  await checkFollowUpFolded(page);
  await page.screenshot({ path: join(SHOTS, "make-app-fixed.png") });

  step("an API error ends the turn with a message, not endless loading");
  await send(page, FAIL_ASK);
  const tryAgain = page.getByRole("button", { name: "Try again" });
  await tryAgain.waitFor({ timeout: STEP_TIMEOUT_MS });
  await working(page).waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  expect(true, "the refused request ended the turn with Try again");
  await page.screenshot({ path: join(SHOTS, "make-app-error.png") });
  await tryAgain.click();
  await page.getByText(FAIL_REPLY).first().waitFor({
    timeout: STEP_TIMEOUT_MS,
  });
  await settled(page);
  expect(true, "Try again got the reply");
  await page.screenshot({ path: join(SHOTS, "make-app-after-retry.png") });
  code = 0;
} catch (error) {
  process.stdout.write(`\n✗ ${error instanceof Error ? error.stack : error}\n`);
  try {
    const pages = browser.contexts().flatMap((context) => context.pages());
    await pages
      .at(-1)
      ?.screenshot({ path: join(SHOTS, "make-app-failed.png") });
  } catch {
    // No page to show.
  }
} finally {
  writeFileSync(
    join(OUT, "make-app-rejected.json"),
    JSON.stringify(standin.rejected, null, 2)
  );
  await browser.close();
  standin.stop();
  host.process.kill("SIGTERM");
  await host.exited;
}
process.exit(code);
