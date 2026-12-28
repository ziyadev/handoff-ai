/**
 * Google's harnesses in the desktop e2e test (run.ts), on the stand-in
 * `gemini` / `agy` CLIs (stub-gemini.mjs) and the fake home's Gemini CLI
 * login:
 * - the Gemini CLI login on this computer is found (Agents, AI subscription);
 * - Antigravity in Settings > AI subscription: on PATH mode it isn't
 *   installed; Install (confirmed) runs the stand-in installer
 *   (HANDOFF_AGY_INSTALLER, no network), which fails once (the error and
 *   the install guide show), then Try again installs `agy` off PATH and goes
 *   straight into its own sign-in (the stub's `agy login`); signed out again;
 *   pinned, `agy` sits only where its installer puts it (off PATH), already
 *   signed in (as by the Antigravity app), and is found so;
 * - a role switched to Gemini CLI runs a task: the `gemini` stub gets the
 *   role's model, Handoff's GEMINI.md and MCP settings, and reports back;
 * - a Home chat with Handoff thinking on Gemini 3.1 Pro: the request goes
 *   through the runtime's gateway to the `gemini` CLI and its answer lands.
 * With `shotsDir`, each view is also saved there at 2x, light and dark.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
import { GEMINI_CHAT_REPLY } from "./fake-llm.ts";
import { WEB } from "./lib/host.ts";
import { newWindow } from "./lib/windows.ts";

export interface GoogleCheck {
  /** Where the Antigravity installer puts `agy` (off PATH). */
  agyDir: string;
  bin: string;
  browser: Browser;
  /** "path" or "pinned" (lib/fake-computer.ts). */
  cliSource: string;
  /** The fake LLM's calls so far (proxied Google requests are `google:<model>`). */
  llmCalls: readonly string[];
  /** The desktop sign-in URL the host opens. */
  openUrl: string;
  out: string;
  role: string;
  shotsDir?: string;
  step: (text: string) => void;
  timeoutMs: number;
}

const THEME_SETTLE_MS = 300;
const SAVED_TEXT = /^Saved$/u;
const HOW_IT_RUNS = /^How it runs/u;
const RUNS_ON_GEMINI = /^How it runs.*Gemini 3\.1 Pro/u;
const MODEL_BUTTON = /^Model: /u;
const GEMINI_PRO_ITEM = /^Gemini 3\.1 Pro/u;

/** A screenshot in `out`, plus light and dark at 2x in `shotsDir`. */
export const dualShot = async (
  page: Page,
  out: string,
  name: string,
  shotsDir?: string
): Promise<void> => {
  await page.screenshot({ path: join(out, `${name}.png`) });
  if (!shotsDir) {
    return;
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForTimeout(THEME_SETTLE_MS);
  await page.screenshot({ path: join(shotsDir, `${name}-light.png`) });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(THEME_SETTLE_MS);
  await page.screenshot({ path: join(shotsDir, `${name}-dark.png`) });
  await page.emulateMedia({ colorScheme: "light" });
};

const stubLog = (bin: string): string => {
  try {
    return readFileSync(join(bin, "stub-gemini.log"), "utf8");
  } catch {
    return "";
  }
};

const expectLog = (bin: string, needle: string, what: string): void => {
  const log = stubLog(bin);
  if (!log.includes(needle)) {
    throw new Error(`${what} (no "${needle}" in stub-gemini.log):\n${log}`);
  }
};

const checkDetected = async (page: Page, check: GoogleCheck) => {
  const shot = (name: string) =>
    dualShot(page, check.out, name, check.shotsDir);
  check.step("Google: the Gemini CLI login on this computer is found");
  await page.goto(`${WEB}/harnesses`);
  await page.getByText("Gemini CLI").first().waitFor({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await shot("g01-agents-google");
  await page.goto(`${WEB}/settings/ai-subscription`);
  const row = page
    .locator("div", { has: page.getByText("Gemini CLI", { exact: true }) })
    .filter({ hasText: "Signed in" })
    .last();
  await row.waitFor({ timeout: 60_000 });
  await shot("g02-settings-google-signed-in");
};

const ANTIGRAVITY_ROW = "Google AI Pro / Ultra (Antigravity CLI)";

/** The Antigravity row of Settings > AI subscription (its SettingsRow). */
const antigravityRow = (page: Page) =>
  page
    .getByText(ANTIGRAVITY_ROW, { exact: true })
    .locator(
      "xpath=ancestor::div[contains(@class, 'grid-cols-[minmax(0,1fr)_auto]')][1]"
    );

/** Waits until the Antigravity row's badge says `text`. */
const rowSays = async (page: Page, text: string, timeout = 30_000) => {
  await antigravityRow(page)
    .getByText(text, { exact: true })
    .waitFor({ timeout });
  return antigravityRow(page);
};

const checkAntigravitySignIn = async (page: Page, check: GoogleCheck) => {
  const shot = (name: string) =>
    dualShot(page, check.out, name, check.shotsDir);
  await page.goto(`${WEB}/settings/ai-subscription`);
  if (check.cliSource === "pinned") {
    check.step(
      "Google: agy only where its installer puts it, signed in: found and signed in"
    );
    await rowSays(page, "Signed in", 60_000);
    await shot("g02e-antigravity-found-off-path");
    return;
  }
  check.step("Google: Antigravity CLI not installed: an Install button");
  const missing = await rowSays(page, "Not installed", 60_000);
  await shot("g02a-antigravity-not-installed");

  check.step("Google: Install asks first, then runs Google's installer");
  await missing.getByRole("button", { name: "Install" }).click();
  const confirm = page.getByRole("alertdialog");
  await confirm
    .getByText("Install Google's Antigravity CLI from antigravity.google?")
    .waitFor({ timeout: 10_000 });
  await shot("g02a1-antigravity-install-confirm");
  await confirm.getByRole("button", { name: "Install" }).click();
  await page
    .getByText("Installing the Antigravity CLI…")
    .waitFor({ timeout: 30_000 });
  await page
    .getByText("Downloading the Antigravity CLI (e2e)...")
    .waitFor({ timeout: 10_000 });
  await shot("g02a2-antigravity-installing");

  check.step("Google: a failed install shows why, and the install guide");
  await page
    .getByText("Error: couldn't reach the download server (e2e)")
    .waitFor({ timeout: 30_000 });
  const guide = page.getByRole("link", { name: "Open install guide" });
  if (
    (await guide.getAttribute("href")) !==
    "https://antigravity.google/docs/cli/install"
  ) {
    throw new Error("the install guide link doesn't go to the official page");
  }
  await guide.scrollIntoViewIfNeeded();
  await shot("g02a3-antigravity-install-failed");

  check.step("Google: Try again installs agy off PATH, then signs it in");
  await page.getByRole("button", { name: "Try again" }).click();
  // Installed: the row refreshes and goes straight into `agy login`.
  await page
    .getByText("Waiting for you to sign in in your browser…")
    .waitFor({ timeout: 60_000 });
  // On Windows the stand-in is an npm-style `agy.cmd` shim.
  const installedAgy = ["agy", "agy.cmd"].some((name) =>
    existsSync(join(check.agyDir, name))
  );
  if (!installedAgy) {
    throw new Error(`the installer didn't put agy in ${check.agyDir}`);
  }
  const openPage = page.getByRole("link", { name: "Open sign-in page" });
  await openPage.waitFor({ timeout: 10_000 });
  await openPage.scrollIntoViewIfNeeded();
  await shot("g02c-antigravity-signing-in");
  await rowSays(page, "Signed in", 60_000);
  await page
    .getByText("Waiting for you to sign in in your browser…")
    .waitFor({ state: "detached", timeout: 10_000 });
  await shot("g02d-antigravity-signed-in");
  expectLog(check.agyDir, "agy login: signed in", "agy login never ran");

  check.step("Google: Sign out (confirmed) signs agy out");
  await antigravityRow(page).getByRole("button", { name: "Sign out" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Sign out" })
    .click();
  await rowSays(page, "Not signed in");
  await shot("g02b-antigravity-sign-in");
  expectLog(check.agyDir, "agy logout", "agy logout never ran");
};

const switchRoleToGemini = async (page: Page, check: GoogleCheck) => {
  const shot = (name: string) =>
    dualShot(page, check.out, name, check.shotsDir);
  check.step(`Google: @${check.role} runs on Gemini CLI from now on`);
  await page.goto(`${WEB}/agents/${check.role}`);
  // "How it runs" on the agent's profile: changes save themselves.
  await page.getByRole("button", { name: HOW_IT_RUNS }).click();
  await page.getByLabel("AI app").click();
  await page.getByRole("option", { name: "Gemini CLI" }).click();
  await page.getByLabel("Model").click();
  await page
    .getByRole("option", { name: "Gemini 3.1 Pro" })
    .waitFor({ timeout: 10_000 });
  await shot("g03-role-gemini-models");
  await page.getByRole("option", { name: "Gemini 3.1 Pro" }).click();
  await shot("g04-role-set-to-gemini");
  await page.getByText(SAVED_TEXT).first().waitFor({ timeout: 30_000 });
  await page
    .getByRole("button", { name: RUNS_ON_GEMINI })
    .waitFor({ timeout: 30_000 });
};

const fillTask = async (
  page: Page,
  text: string,
  attemptsLeft = 10
): Promise<void> => {
  await page.getByLabel("What should get done?").fill(text);
  if (await page.getByRole("button", { name: "Hand off" }).isEnabled()) {
    return;
  }
  if (attemptsLeft <= 1) {
    throw new Error("the Hand off button never turned on");
  }
  await page.waitForTimeout(1000);
  await fillTask(page, text, attemptsLeft - 1);
};

const runGeminiTask = async (page: Page, check: GoogleCheck) => {
  const shot = (name: string) =>
    dualShot(page, check.out, name, check.shotsDir);
  check.step("Google: a task through the Gemini role, start to finish");
  await page.goto(`${WEB}/threads/new`);
  await fillTask(page, "Add a HELLO.md with a greeting, written by Gemini.");
  await page.getByRole("button", { name: "Hand off" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/threads/hnd-"), {
    timeout: check.timeoutMs,
  });
  check.step(`thread open: ${page.url()}`);
  await page
    .getByText("Done: the fixer added HELLO.md")
    .first()
    .waitFor({ timeout: check.timeoutMs });
  await page.waitForLoadState("networkidle");
  await shot("g05-gemini-task-done");
  expectLog(
    check.bin,
    "turn model=gemini-3.1-pro-preview approval=yolo",
    "the role's Gemini model never reached the CLI"
  );
  expectLog(
    check.bin,
    "GEMINI.md: yes",
    "Handoff's rules weren't in GEMINI.md"
  );
  expectLog(
    check.bin,
    "login: oauth_creds=yes gca=true",
    "the run didn't get the Gemini CLI login"
  );
  expectLog(check.bin, "report_result: sent", "the stub never reported back");
};

const chatOnGemini = async (page: Page, check: GoogleCheck) => {
  const shot = (name: string) =>
    dualShot(page, check.out, name, check.shotsDir);
  check.step("Google: a Home chat with Handoff thinking on Gemini 3.1 Pro");
  await page.goto(`${WEB}/dashboard`);
  const message = page.getByLabel("Message Handoff");
  await message.waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: MODEL_BUTTON }).click();
  const gemini = page.getByRole("menuitemradio", { name: GEMINI_PRO_ITEM });
  await gemini.waitFor({ timeout: 10_000 });
  await shot("g06-model-menu-gemini");
  await gemini.click();
  await page
    .getByRole("button", { name: "Model: Gemini 3.1 Pro" })
    .waitFor({ timeout: 10_000 });
  await message.fill("hi, which model is this?");
  await message.press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: check.timeoutMs,
  });
  await page
    .getByText(GEMINI_CHAT_REPLY)
    .first()
    .waitFor({ timeout: check.timeoutMs });
  await shot("g07-chat-on-gemini");
  if (
    !check.llmCalls.includes("google:google-gemini-cli/gemini-3.1-pro-preview")
  ) {
    throw new Error(
      `the chat never asked for Gemini: ${check.llmCalls.join(", ")}`
    );
  }
  expectLog(
    check.bin,
    "gateway model=gemini-3.1-pro-preview",
    "the runtime's gateway never ran the gemini CLI"
  );
};

/** Every Google check, in a 2x window of its own (signed in by `openUrl`). */
export const runGoogleChecks = async (check: GoogleCheck): Promise<void> => {
  const page = await newWindow(check.browser, {
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 2,
  });
  try {
    await page.goto(check.openUrl);
    await page.waitForURL((url) => url.pathname === "/dashboard", {
      timeout: check.timeoutMs,
    });
    await checkDetected(page, check);
    await checkAntigravitySignIn(page, check);
    await switchRoleToGemini(page, check);
    await runGeminiTask(page, check);
    await chatOnGemini(page, check);
  } catch (error) {
    await page
      .screenshot({ path: join(check.out, "google-failure.png") })
      .catch(() => 0);
    throw error;
  } finally {
    await page.close();
  }
};
