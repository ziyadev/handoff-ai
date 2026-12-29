/**
 * The usage meter, end to end (usage-meter-llm.ts): every model answer
 * carries token usage and the plan-limit headers the local gateway passes
 * through from the provider.
 * - a first chat: Settings > Usage shows Claude's 5-hour and weekly windows
 *   (35%, 12%) and the lead's tokens and runs for today;
 * - a second chat at 86%: the meter turns amber and a warning names the
 *   login, the window and when it resets;
 * - a third chat gets a 429: the limit-hit alert names Claude, the 5-hour
 *   window and the reset time, and offers switching the agents to the other
 *   signed-in login (ChatGPT, a fake ~/.codex login); one click moves them,
 *   and the next answer comes from a ChatGPT model.
 *
 * Run: `bun apps/desktop/e2e/usage-meter.ts` (after build:resources), with
 * E2E_OUT for the data and screenshots (`usage-*.png`, 2x).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost } from "./lib/host.ts";
import {
  AFTER_REPLY,
  OK_REPLY,
  startUsageMeterLlm,
  USAGE_AFTER_ASK,
  USAGE_LIMIT_ASK,
  USAGE_OK_ASK,
  USAGE_WARN_ASK,
  WARN_REPLY,
} from "./usage-meter-llm.ts";

const OUT = process.env.E2E_OUT ?? join(process.cwd(), "e2e-out-usage");
const SHOTS = process.env.E2E_SHOTS ?? OUT;
mkdirSync(SHOTS, { recursive: true });
const FAKE_LLM_PORT = 14_986;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 30_000;
const HOST_TIMEOUT_MS = 240_000;
const SETTLE_MS = 700;
const WINDOW = { width: 1280, height: 860 };
const HOUR_S = 3600;
const CLAUDE_CODE = /^Your Claude account/u;
const SWITCH = /^Switch agents to ChatGPT/u;

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);

const expect = (ok: boolean, what: string) => {
  if (!ok) {
    throw new Error(what);
  }
  process.stdout.write(`  ✓ ${what}\n`);
};

/** A signed-in ChatGPT login where the Codex CLI keeps it (not a real token). */
const writeCodexLogin = (homeDir: string) => {
  const part = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 24 * HOUR_S;
  const access = `${part({ alg: "none" })}.${part({ exp, email: "e2e@example.com" })}.sig`;
  mkdirSync(join(homeDir, ".codex"), { recursive: true });
  writeFileSync(
    join(homeDir, ".codex", "auth.json"),
    JSON.stringify({
      tokens: {
        access_token: access,
        refresh_token: "e2e-fake-refresh",
        account_id: "acct_e2e",
      },
    })
  );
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

/** A new chat from Home; waits for `reply` when given. */
const chat = async (
  page: Page,
  openUrl: string,
  ask: string,
  reply?: string
) => {
  await page.goto(new URL("/dashboard", openUrl).toString());
  const box = page.getByLabel("Message Handoff");
  await box.waitFor({ timeout: UI_TIMEOUT_MS });
  await box.fill(ask);
  await box.press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  if (reply) {
    await page.getByText(reply).first().waitFor({ timeout: STEP_TIMEOUT_MS });
  }
};

const openUsage = async (page: Page, openUrl: string) => {
  await page.goto(new URL("/settings/usage", openUrl).toString());
  await page
    .getByRole("heading", { name: "Usage", level: 1 })
    .waitFor({ timeout: UI_TIMEOUT_MS });
};

const meter = (page: Page, name: string) =>
  page.locator(`[data-meter="${name}"]`);

/** Waits until the meter shows `percent` (live query). */
const waitForPercent = async (page: Page, name: string, percent: number) => {
  await page
    .locator(`[data-meter="${name}"][data-percent="${percent}"]`)
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  return (await meter(page, name).getAttribute("data-tone")) ?? "";
};

const llm = startUsageMeterLlm(FAKE_LLM_PORT);
const { dataDir, home, hostEnvironment } = makeFakeComputer(OUT, "path");
writeCodexLogin(home);
step(`starting the host (data: ${dataDir})`);
const host = startHost(dataDir, hostEnvironment());
const browser = await chromium.launch();
let code = 1;
try {
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: llm.url });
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
  // The open URL signs this window in, then lands on Home.
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });

  step("a first answer: the meter fills from what the provider reported");
  await chat(page, openUrl, USAGE_OK_ASK, OK_REPLY);
  await openUsage(page, openUrl);
  const fiveHour = "Claude 5-hour limit";
  expect(
    (await waitForPercent(page, fiveHour, 35)) === "ok",
    "Claude's 5-hour window shows 35%, in ink"
  );
  expect(
    (await waitForPercent(page, "Claude weekly limit", 12)) === "ok",
    "the weekly window shows 12%"
  );
  const lead = page.locator("[data-agent^='orchestrator:']").first();
  await lead.waitFor({ timeout: UI_TIMEOUT_MS });
  const leadText = (await lead.textContent()) ?? "";
  expect(
    leadText.includes("tokens") && leadText.includes("run"),
    `the lead's tokens and runs show: "${leadText}"`
  );
  expect(
    (await page.locator("[data-limit-state]").count()) === 0,
    "no warning yet"
  );

  step("a second answer at 86%: amber, and a warning");
  await chat(page, openUrl, USAGE_WARN_ASK, WARN_REPLY);
  await openUsage(page, openUrl);
  expect(
    (await waitForPercent(page, fiveHour, 86)) === "warning",
    "the 5-hour meter turns amber at 86%"
  );
  const warning = page.locator("[data-limit-state='warning']");
  await warning.waitFor({ timeout: UI_TIMEOUT_MS });
  const warningText = (await warning.textContent()) ?? "";
  expect(
    warningText.includes("Claude is at 86% of its 5-hour limit") &&
      warningText.includes("resets at"),
    `the warning names the login, window and reset: "${warningText}"`
  );
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(SHOTS, "usage-warning.png") });

  step("a third call hits the limit");
  await chat(page, openUrl, USAGE_LIMIT_ASK);
  await openUsage(page, openUrl);
  const limited = page.locator("[data-limit-state='limited']");
  await limited.waitFor({ timeout: STEP_TIMEOUT_MS });
  const limitedText = (await limited.textContent()) ?? "";
  expect(
    limitedText.includes("Claude hit its 5-hour limit") &&
      limitedText.includes("It resets at"),
    `the limit-hit alert names the login, window and reset: "${limitedText}"`
  );
  expect(
    (await meter(page, fiveHour).getAttribute("data-tone")) === "limited",
    "the 5-hour meter is red at the cap"
  );
  const switchButton = page.getByRole("button", { name: SWITCH });
  await switchButton.waitFor({ timeout: UI_TIMEOUT_MS });
  expect(true, "it offers switching to the other signed-in login (ChatGPT)");
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(SHOTS, "usage-limit-hit.png") });

  step("one click moves the agents to ChatGPT");
  await switchButton.click();
  await page
    .getByText("moved to ChatGPT", { exact: false })
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await chat(page, openUrl, USAGE_AFTER_ASK, AFTER_REPLY);
  expect(
    llm.models.at(-1)?.startsWith("openai-codex/") === true,
    `the next answer came from a ChatGPT model (${llm.models.at(-1)})`
  );
  await openUsage(page, openUrl);
  await waitForPercent(page, "ChatGPT 5-hour limit", 18);
  expect(true, "ChatGPT's own windows show after its first answer");

  step("usage meter: all checks passed");
  code = 0;
} catch (error) {
  process.stderr.write(`\n✗ ${error instanceof Error ? error.stack : error}\n`);
  process.stderr.write(`\n  models asked: ${llm.models.join(", ")}\n`);
} finally {
  await browser.close().catch(() => undefined);
  host.process.kill("SIGTERM");
  await host.exited.catch(() => undefined);
}
process.exit(code);
