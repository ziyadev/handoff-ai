/**
 * Follow-up turns on a Claude subscription, end to end: the orchestrator's
 * requests go through the runtime's real LLM gateway and pi-ai's real
 * Anthropic provider (a Claude Pro/Max sign-in) to a stand-in Anthropic API
 * that checks every request the way the real one does and answers 400 when
 * it breaks a rule (packages/runtime/test/support/anthropic-standin.ts).
 * - a chat of three turns: the first message and two follow-ups in the same
 *   chat each get their reply, and no request is refused;
 * - Stop: a message whose answer hangs, then away to Home and back: the
 *   chat still shows Handoff thinking and the composer's Stop; Stop ends the
 *   turn (the "stopped" line, the model request is cut off) and the
 *   thinking row goes;
 * - no endless thinking: a model that goes silent mid-answer ends the turn
 *   on its own (MODEL_SILENCE_MS): the chat says the model stopped
 *   responding and offers Try again, which gets the reply.
 *
 * Run: `bun apps/desktop/e2e/followup.ts` (after build:resources), with
 * E2E_OUT for the data and screenshots (`followup-*.png`, 2x).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import type { StandinReply } from "../../../packages/runtime/test/support/anthropic-standin.ts";
import {
  answeredTools,
  heldReply,
  lastUserText,
  startAnthropicStandin,
} from "../../../packages/runtime/test/support/anthropic-standin.ts";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost } from "./lib/host.ts";

const OUT = process.env.E2E_OUT ?? join(process.cwd(), "e2e-out-followup");
const SHOTS = process.env.E2E_SHOTS ?? OUT;
mkdirSync(SHOTS, { recursive: true });
const GATEWAY_PORT = 14_987;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 30_000;
const HOST_TIMEOUT_MS = 240_000;
const WINDOW = { width: 1280, height: 860 };
const CLAUDE_CODE = /^Your Claude account/u;
const CHAT_TITLE = "Landing page copy";

const TURNS = [
  { ask: "Hi Handoff, are you there?", reply: "Yes, I'm here. (reply one)" },
  {
    ask: "Can Tim look at the landing page copy?",
    reply: "Sure, Tim can take the landing page copy. (reply two)",
  },
  {
    ask: "Thanks. And when will it be ready?",
    reply: "It should be ready by tomorrow. (reply three)",
  },
] as const;

const STOP_ASK = "Write me a very long story about lighthouses.";
const STALL_ASK = "Summarize the landing page feedback.";
const STALL_REPLY = "Here's the summary: people love it. (after Try again)";
/** The orchestrator's liveness limit (orchestratorLive MODEL_SILENCE_MS) plus margin. */
const STALL_TIMEOUT_MS = 90_000 + 120_000;
const ASKS = [...TURNS.map((turn) => turn.ask), STOP_ASK, STALL_ASK];

/** Model requests the stand-in held that were then cut off. */
let cutOff = 0;
let stallAttempts = 0;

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

/**
 * How Claude answers a turn: it posts its reply with post_message, then
 * ends the turn with wait (on the person), as the lead's prompt asks. A
 * request without tools (the chat's title) gets a title. STOP_ASK's answer
 * hangs until it is cut off; STALL_ASK's does the first time.
 */
const answerFor = (
  body: Record<string, unknown>,
  signal: AbortSignal
): StandinReply | Response => {
  if (!(Array.isArray(body.tools) && body.tools.length > 0)) {
    return { text: CHAT_TITLE };
  }
  const answered = answeredTools(body);
  if (answered.includes("post_message")) {
    return {
      tools: [
        { name: "wait", input: { on: "person", reason: "their next message" } },
      ],
    };
  }
  if (answered.length > 0) {
    return { text: "" };
  }
  const ask = newestAsk(lastUserText(body));
  const hold = () =>
    heldReply(String(body.model), signal, () => {
      cutOff += 1;
    });
  if (ask === STOP_ASK) {
    return hold();
  }
  if (ask === STALL_ASK) {
    stallAttempts += 1;
    if (stallAttempts === 1) {
      return hold();
    }
    return { tools: [{ name: "post_message", input: { text: STALL_REPLY } }] };
  }
  const turn = TURNS.find((entry) => entry.ask === ask);
  return {
    tools: [{ name: "post_message", input: { text: turn?.reply ?? "Noted." } }],
  };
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

const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const secret = () =>
  (
    JSON.parse(readFileSync(join(dataDir, "secrets.json"), "utf8")) as {
      SERVICE_SECRET: string;
    }
  ).SERVICE_SECRET;
const gatewayDir = join(OUT, "gateway");
const standin = startAnthropicStandin({
  answer: answerFor,
  dataDir: gatewayDir,
  port: GATEWAY_PORT,
  serviceSecret: secret,
});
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

  step("a chat of three turns: every turn gets its reply");
  for (const [index, turn] of TURNS.entries()) {
    const before = standin.requests.length;
    // biome-ignore lint/performance/noAwaitInLoops: the turns go one after another.
    await send(page, turn.ask);
    if (index === 0) {
      await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
        timeout: STEP_TIMEOUT_MS,
      });
    }
    try {
      await page
        .getByText(turn.reply)
        .first()
        .waitFor({ timeout: STEP_TIMEOUT_MS });
    } finally {
      writeFileSync(
        join(OUT, `followup-requests-${index + 1}.json`),
        JSON.stringify(standin.requests.slice(before), null, 2)
      );
    }
    expect(true, `turn ${index + 1} got its reply`);
  }
  expect(
    standin.rejected.length === 0,
    `no request was refused (${standin.rejected.join(" | ")})`
  );
  // The last turn wrapped up (its wait): nothing shows as working.
  await page
    .getByRole("button", { name: "Stop", exact: true })
    .waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  await page.screenshot({ path: join(SHOTS, "followup-fixed.png") });
  const chatUrl = page.url();

  step("Stop: still there after going away and back, and it stops the turn");
  await send(page, STOP_ASK);
  await page.getByText(STOP_ASK).first().waitFor({ timeout: UI_TIMEOUT_MS });
  const stopButton = page.getByRole("button", { name: "Stop", exact: true });
  await stopButton.waitFor({ timeout: UI_TIMEOUT_MS });
  await page.goto(new URL("/dashboard", openUrl).toString());
  await page.getByLabel("Message Handoff").waitFor({ timeout: UI_TIMEOUT_MS });
  await page.goto(chatUrl);
  await working(page).waitFor({ timeout: UI_TIMEOUT_MS });
  await stopButton.waitFor({ timeout: UI_TIMEOUT_MS });
  // Stop stays up with text typed too (next to Send).
  await page.getByLabel("Message Handoff").fill("one more thing");
  await stopButton.waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByLabel("Message Handoff").fill("");
  expect(true, "back in the chat: Handoff thinking, and Stop in the composer");
  await stopButton.hover();
  await page.screenshot({ path: join(SHOTS, "followup-stop.png") });
  const cutBefore = cutOff;
  await stopButton.click();
  await page
    .getByText("Stopped", { exact: true })
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await stopButton.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  await working(page).waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  const cutDeadline = Date.now() + UI_TIMEOUT_MS;
  while (cutOff === cutBefore && Date.now() < cutDeadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polls the stand-in.
    await page.waitForTimeout(250);
  }
  expect(
    cutOff > cutBefore,
    "Stop ended the turn and cut off its model request"
  );

  step("a model that goes silent: the turn ends on its own, with Try again");
  await send(page, STALL_ASK);
  await page
    .getByText("The model stopped responding")
    .first()
    .waitFor({ timeout: STALL_TIMEOUT_MS });
  const tryAgain = page.getByRole("button", { name: "Try again" });
  await tryAgain.waitFor({ timeout: UI_TIMEOUT_MS });
  await working(page).waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  expect(cutOff > cutBefore + 1, "the silent model request was cut off");
  expect(true, "the stalled turn ended with a message and Try again");
  await page.screenshot({ path: join(SHOTS, "followup-stalled.png") });
  await tryAgain.click();
  await page
    .getByText(STALL_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  expect(true, "Try again got the reply");
  expect(
    standin.rejected.length === 0,
    `still no request refused (${standin.rejected.join(" | ")})`
  );
  await page.screenshot({ path: join(SHOTS, "followup-after-retry.png") });
  code = 0;
} catch (error) {
  process.stdout.write(`\n✗ ${error instanceof Error ? error.stack : error}\n`);
  writeFileSync(
    join(OUT, "followup-rejected.json"),
    JSON.stringify(standin.rejected, null, 2)
  );
} finally {
  await browser.close();
  standin.stop();
  host.process.kill("SIGTERM");
  await host.exited;
}
process.exit(code);
