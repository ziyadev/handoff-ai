/**
 * Follow-up turns on a Claude subscription, end to end: the orchestrator's
 * requests go through the runtime's real LLM gateway and pi-ai's real
 * Anthropic provider (a Claude Pro/Max sign-in) to a stand-in Anthropic API
 * that checks every request the way the real one does and answers 400 when
 * it breaks a rule (packages/runtime/test/support/anthropic-standin.ts).
 * - a chat of three turns: the first message and two follow-ups in the same
 *   chat each get their reply, and no request is refused;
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
 * request without tools (the chat's title) gets a title.
 */
const answerFor = (body: Record<string, unknown>): StandinReply => {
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
  const text = lastUserText(body);
  const turn = [...TURNS].reverse().find((entry) => text.includes(entry.ask));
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
  await page.screenshot({ path: join(SHOTS, "followup-fixed.png") });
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
