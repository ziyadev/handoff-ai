/**
 * One place for AI accounts (Settings > AI accounts), end to end, on the
 * fake computer (lib/fake-computer.ts: Claude Code and Gemini CLI logins,
 * a GitHub token for Copilot):
 * - Settings lists each AI account once, with one status: no "AI
 *   subscription" page (its old address lands here), and Apps & folders no
 *   longer lists AI accounts;
 * - Claude's login on the computer (Claude Code) is carried over once into
 *   Handoff's one sign-in store, for agents and Handoff alike, and Handoff
 *   thinks with it;
 * - "Use for Handoff" on Gemini CLI moves every orchestrator to it, and a
 *   Home chat's model request really goes to Gemini CLI's model;
 * - when the sign-in expires and can't be renewed, the row (and the agent
 *   sheet) say "Sign in again" in that one place, which starts Claude's
 *   own sign-in in the browser (pi-ai OAuth);
 * - the list follows the real sign-ins while it is open (no reload);
 * - Sign out of Claude stops agents and Handoff using it, and the Claude
 *   Code login still on the computer is not picked up again;
 * - the Settings dot (sidebar Settings, and AI accounts in Settings' nav)
 *   shows only while a sign-in needs the person: on with the expired
 *   sign-in, off once it is signed in again, and off after signing out on
 *   purpose (a person's report: "always a red dot on AI accounts, nothing
 *   there to act on"); accounts never signed in don't light it.
 *
 * Run: `bun apps/desktop/e2e/ai-accounts.ts` (after build:resources), with
 * E2E_OUT for the data and screenshots (`accounts-*.png`, dark, 2x; also
 * in E2E_SHOTS when set).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Locator, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, tableRows, WEB } from "./lib/host.ts";
import { serveChatCompletions, stepResponse } from "./lib/openai-fake.ts";

const OUT = process.env.E2E_OUT ?? join(process.cwd(), "e2e-out-accounts");
const SHOTS = process.env.E2E_SHOTS ?? OUT;
mkdirSync(SHOTS, { recursive: true });
const FAKE_LLM_PORT = 14_996;
const HOST_TIMEOUT_MS = 240_000;
const STEP_TIMEOUT_MS = 120_000;
const UI_TIMEOUT_MS = 30_000;
const SETTLE_MS = 600;
const WINDOW = { width: 1280, height: 1000 };
const ACCOUNTS = "/settings/ai-accounts";
const ACCOUNT_NAMES = [
  "Claude",
  "ChatGPT",
  "GitHub Copilot",
  "Google AI Pro / Ultra",
  "Gemini CLI",
];
const GEMINI_MODEL = "google-gemini-cli/gemini-3.1-pro-preview";
/** Every model request on Gemini CLI's account (chat titles use its fast model). */
const GEMINI_ACCOUNT = "google-gemini-cli/";
const CHAT_ASK = "Say hello in one line.";
const CHAT_REPLY = "Hello from the account you chose.";
const CLAUDE_CODE = /Claude/u;
const OLD_PAGE = /AI subscription/u;
/** The agent sheet when its account needs a sign-in (expired or none). */
const sheetSignedOut = (page: Page): Locator =>
  page
    .getByText("sign-in expired", { exact: false })
    .or(page.getByText("isn't signed in", { exact: false }));

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const expect = (ok: boolean, what: string) => {
  if (!ok) {
    throw new Error(`expected: ${what}`);
  }
  process.stdout.write(`  ✓ ${what}\n`);
};

/** The models the orchestrator asked for. */
const models: string[] = [];
const llm = serveChatCompletions(FAKE_LLM_PORT, (request) => {
  models.push(request.model);
  return stepResponse(request, { text: CHAT_REPLY });
});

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
  await nameField.fill("Sam");
  await page.getByLabel("Email").fill("owner@example.com");
  await nameField.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByRole("button", { name: "Skip" }).click();
  const claude = page.getByRole("button", { name: CLAUDE_CODE }).first();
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

const row = (page: Page, providerId: string): Locator =>
  page.locator(`li[data-account="${providerId}"]`);

const rowSays = async (page: Page, providerId: string, text: string) => {
  try {
    await row(page, providerId)
      .getByText(text, { exact: true })
      .first()
      .waitFor({ timeout: STEP_TIMEOUT_MS });
  } catch (error) {
    // What the row said instead, so a failure in CI says why.
    const said = await row(page, providerId)
      .first()
      .textContent({ timeout: 1000 })
      .then((content) => content ?? "")
      .catch(() => "(no row)");
    throw new Error(
      `the ${providerId} row never said "${text}"; it says: ${said}`,
      { cause: error }
    );
  }
};

/** The Settings dot's words (apps/web lib/nav-counts.ts SIGN_IN_ATTENTION). */
const SIGN_IN_ATTENTION = "An AI account needs you to sign in again";
const DOT_POLL_MS = 500;
const AI_ACCOUNTS_LINK = /AI accounts/u;

/** Whether the Settings nav's AI accounts row carries the dot. */
const hasDot = async (page: Page): Promise<boolean> =>
  (await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("link", { name: AI_ACCOUNTS_LINK })
    .getByText(SIGN_IN_ATTENTION)
    .count()) > 0;

/** Waits until the dot is `on` (or off), from live state (nav.counts). */
const dotIs = async (page: Page, on: boolean, what: string) => {
  const until = Date.now() + STEP_TIMEOUT_MS;
  // biome-ignore lint/performance/noAwaitInLoops: polling one page.
  while ((await hasDot(page)) !== on) {
    if (Date.now() > until) {
      throw new Error(
        `expected: ${what} (the dot stayed ${on ? "off" : "on"})`
      );
    }
    await page.waitForTimeout(DOT_POLL_MS);
  }
  // It stays that way (not a blink while a check runs).
  await page.waitForTimeout(SETTLE_MS * 3);
  expect((await hasDot(page)) === on, what);
};

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

const listChecks = async (page: Page) => {
  step("Settings lists each AI account once, with one status");
  await page.goto(`${WEB}/settings/ai-subscription`);
  await page.waitForURL((url) => url.pathname === ACCOUNTS, {
    timeout: UI_TIMEOUT_MS,
  });
  expect(true, "the old AI subscription address lands on AI accounts");
  const list = page.getByRole("list", { name: "AI accounts" });
  await list.waitFor({ timeout: UI_TIMEOUT_MS });
  await rowSays(page, "anthropic", "Signed in");
  // Google's rows come with the local runtime's sign-in status.
  await rowSays(page, "google-gemini-cli", "Signed in");
  const names = await list
    .locator("li[data-account] a[data-row]")
    .allTextContents();
  expect(
    JSON.stringify(names) === JSON.stringify(ACCOUNT_NAMES),
    `each account once, in order (${names.join(", ")})`
  );
  const nav = page.getByRole("navigation", { name: "Settings" });
  expect(
    (await nav.getByText(OLD_PAGE).count()) === 0,
    "no AI subscription page in Settings"
  );
  expect(
    (await nav.getByRole("link", { name: "AI accounts" }).count()) === 1,
    "one AI accounts page in Settings"
  );
  await rowSays(page, "anthropic", "Handoff uses this");
  await row(page, "anthropic")
    .getByText("Signed in as e2e@example.com", { exact: false })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await rowSays(page, "google-gemini-cli", "Signed in");
  expect(true, "Claude and Gemini CLI signed in; Handoff thinks with Claude");
  await dotIs(
    page,
    false,
    "no Settings dot: the accounts not signed in (ChatGPT, Google AI Pro) are nothing to act on"
  );
  await shot(page, "accounts-after-1");

  await page.goto(`${WEB}/settings/connections`);
  await page
    .getByRole("heading", { name: "Apps & folders", level: 1 })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(
    (await page.getByRole("list", { name: "AI accounts" }).count()) === 0,
    "Apps & folders doesn't list AI accounts again"
  );
};

const chooseChecks = async (page: Page, adminKey: string) => {
  step('"Use for Handoff" on Gemini CLI: the orchestrators think with it');
  await page.goto(`${WEB}${ACCOUNTS}`);
  await row(page, "google-gemini-cli")
    .getByRole("button", { name: "Use for Handoff" })
    .click();
  await rowSays(page, "google-gemini-cli", "Handoff uses this");
  expect(
    (await row(page, "anthropic").getByText("Handoff uses this").count()) === 0,
    "only one account is Handoff's"
  );
  const orchestrators = await tableRows(adminKey, "orchestrators");
  expect(
    orchestrators.length > 0 &&
      orchestrators.every((doc) => doc.modelId === GEMINI_MODEL),
    `every orchestrator moved to ${GEMINI_MODEL}`
  );
  await shot(page, "accounts-after-2-use-for-handoff");

  await page.goto(`${WEB}/dashboard`);
  const message = page.getByLabel("Message Handoff");
  await message.fill(CHAT_ASK);
  await message.press("Enter");
  await page
    .getByText(CHAT_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  expect(
    models.includes(GEMINI_MODEL) &&
      models.every((model) => model.startsWith(GEMINI_ACCOUNT)),
    `the chat's model requests went to Gemini CLI (${[...new Set(models)].join(", ")})`
  );
};

/** Handoff's one sign-in store (pi-ai's auth.json shape). */
const authFile = (data: string): string => join(data, "llm", "auth.json");

const readAuth = (
  data: string
): Record<string, Record<string, unknown> | undefined> =>
  JSON.parse(readFileSync(authFile(data), "utf8"));

const expiryChecks = async (page: Page, data: string) => {
  step("The Claude sign-in expires: one Sign in again, in one place");
  const saved = readAuth(data);
  expect(
    saved.anthropic?.type === "oauth" && saved.anthropic.refresh === "",
    "the Claude Code login was carried over once, as Handoff's own sign-in (access token only)"
  );
  writeFileSync(
    authFile(data),
    JSON.stringify({
      ...saved,
      anthropic: { ...saved.anthropic, expires: Date.now() - 1000 },
    })
  );
  await page.goto(`${WEB}${ACCOUNTS}`);
  await rowSays(page, "anthropic", "Needs sign-in");
  const again = row(page, "anthropic").getByRole("button", {
    name: "Sign in again",
  });
  await again.waitFor({ timeout: UI_TIMEOUT_MS });
  await dotIs(
    page,
    true,
    "the Settings dot is on: Claude's sign-in expired, and its row says Sign in again"
  );
  await shot(page, "accounts-after-3-expired");
  await page.goto(`${WEB}${ACCOUNTS}?harness=claude-code`);
  await sheetSignedOut(page).first().waitFor({ timeout: STEP_TIMEOUT_MS });
  expect(true, "the Claude agent sheet asks to sign in");
  await page.keyboard.press("Escape");

  step("Sign in again starts Claude's own sign-in in the browser (pi-ai)");
  const popup = page.context().waitForEvent("page", { timeout: UI_TIMEOUT_MS });
  await row(page, "anthropic")
    .getByRole("button", { name: "Sign in again" })
    .click();
  const panel = row(page, "anthropic").getByText(
    "Waiting for you to sign in in your browser",
    { exact: false }
  );
  await panel.waitFor({ timeout: STEP_TIMEOUT_MS });
  // Offline here: the page that opened can't load, so read the link.
  const opened = await popup.catch(() => undefined);
  const signInUrl =
    (await row(page, "anthropic")
      .getByRole("link", { name: "Open sign-in page" })
      .getAttribute("href")) ?? "";
  expect(
    signInUrl.includes("claude.ai") || signInUrl.includes("anthropic.com"),
    `the browser opens Claude's sign-in page (${signInUrl.split("?")[0]})`
  );
  await opened?.close().catch(() => undefined);
  await shot(page, "accounts-after-4-sign-in-again");
  await row(page, "anthropic").getByRole("button", { name: "Cancel" }).click();

  // As if the browser sign-in finished: the store has a fresh credential.
  // The page stays open: it shows the change without a reload.
  writeFileSync(authFile(data), JSON.stringify(saved));
  await rowSays(page, "anthropic", "Signed in");
  expect(
    true,
    "signed in again for agents and Handoff, shown on the open page"
  );
  await dotIs(page, false, "signed in again: the Settings dot is gone");
};

const signOutChecks = async (page: Page, data: string) => {
  step("Sign out of Claude: agents and Handoff stop using it, everywhere");
  await page.goto(`${WEB}${ACCOUNTS}`);
  await rowSays(page, "anthropic", "Signed in");
  await row(page, "anthropic")
    .getByRole("button", { name: "Sign out" })
    .click();
  const dialog = page.getByRole("alertdialog");
  await dialog
    .getByText("until you sign in again", { exact: false })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await dialog.getByRole("button", { name: "Sign out" }).click();
  await rowSays(page, "anthropic", "Not signed in");
  await dotIs(
    page,
    false,
    "signed out on purpose: no Settings dot (nothing to act on)"
  );
  await shot(page, "accounts-after-5-signed-out");
  expect(
    readAuth(data).anthropic === undefined,
    "the one stored Claude sign-in is gone"
  );
  // The agent sheet (what runs see) follows; the Claude Code login still on
  // the computer isn't picked up again.
  await page.goto(`${WEB}${ACCOUNTS}?harness=claude-code`);
  await sheetSignedOut(page).first().waitFor({ timeout: STEP_TIMEOUT_MS });
  expect(true, "the Claude agent sheet says it isn't signed in");
  await page.keyboard.press("Escape");
  await page.reload();
  await rowSays(page, "anthropic", "Not signed in");
  expect(true, "the computer's Claude Code login doesn't count by itself");
  await page.goto(`${WEB}/dashboard`);
  await page.waitForTimeout(SETTLE_MS * 3);
  expect(
    (await page.getByText(SIGN_IN_ATTENTION).count()) === 0,
    "no dot on the sidebar's Settings either, away from the page"
  );
};

const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
step(`starting the host (data: ${dataDir})`);
const host = startHost(dataDir, {
  ...hostEnvironment(),
  COPILOT_GITHUB_TOKEN: "gho_e2eFakeCopilotTokenNotReal0123456789",
});
const browser = await chromium.launch();
let code = 1;
try {
  const openUrl = await host.ready;
  const adminKey = adminKeyOf(dataDir);
  await setDeploymentEnv(adminKey, { LLM_GATEWAY_URL: llm.url });
  step("onboarding");
  const first = await browser.newPage({
    viewport: { width: 352, height: 480 },
  });
  await onboard(first, openUrl);
  await first.close();
  const page = await browser.newPage({
    viewport: WINDOW,
    deviceScaleFactor: 2,
    colorScheme: "dark",
  });
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  await listChecks(page);
  await chooseChecks(page, adminKey);
  await expiryChecks(page, dataDir);
  await signOutChecks(page, dataDir);
  step("AI accounts: all checks passed");
  code = 0;
} catch (error) {
  process.stderr.write(`\n✗ ${error instanceof Error ? error.stack : error}\n`);
  process.stderr.write(`\nhost log tail:\n${host.log.join("").slice(-4000)}\n`);
} finally {
  await browser.close().catch(() => undefined);
  host.process.kill("SIGTERM");
  await host.exited.catch(() => undefined);
  llm.stop();
}
process.exit(code);
