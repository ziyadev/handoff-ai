/**
 * The Team page, the agent peek and the in-place profile in the real app
 * (run.ts). From the sidebar's Team row: every team with its agents as
 * cards; one click on a card opens the agent's peek over the page (the URL
 * carries `?peek=role:<slug>`), J steps to the next one and Esc closes it.
 * In a thread, an agent's avatar or name opens the same peek over the
 * thread. On the agent's own page the instructions are edited in place and
 * save themselves (no Edit, no Save): a reload still shows the change.
 *
 * Runs in its own window at deviceScaleFactor 2 and writes the screenshots
 * the feature is shown with (`team-*-{light,dark}.png` in E2E_OUT).
 */
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
import { newWindow } from "./lib/windows.ts";

const WINDOW = { width: 1400, height: 900 };
const STEP_TIMEOUT_MS = 120_000;
const UI_TIMEOUT_MS = 30_000;
const SETTLE_MS = 450;
const THEMES = ["light", "dark"] as const;

const TEAM_ROW = /^Team/u;
const PEEK_PANEL = "[data-agent-peek]";
const PEEK_LINK = "[data-peek-link]";
/** Added to the agent's instructions, then looked for after a reload. */
const INSTRUCTIONS_NOTE = "Say which files you changed in one line.";

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);

const shotBoth = async (page: Page, out: string, name: string) => {
  for (const theme of THEMES) {
    // biome-ignore lint/performance/noAwaitInLoops: one theme after the other.
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(SETTLE_MS);
    await page.screenshot({ path: join(out, `team-${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
};

const peekOf = (page: Page) => new URL(page.url()).searchParams.get("peek");

const waitForPeek = async (page: Page, expected?: string) => {
  await page.waitForURL(
    (url) => {
      const peek = url.searchParams.get("peek");
      return expected === undefined ? peek !== null : peek === expected;
    },
    { timeout: UI_TIMEOUT_MS }
  );
  await page.locator(PEEK_PANEL).waitFor({ timeout: UI_TIMEOUT_MS });
};

/** A window signed in like the desktop app's, at 2x for the screenshots. */
const openWindow = async (browser: Browser, openUrl: string) => {
  const page = await newWindow(browser, {
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  return page;
};

const expectHubAndPeek = async (
  page: Page,
  { out, role, roleName }: { out: string; role: string; roleName: string }
) => {
  step("Team: the sidebar row opens every team with its agents as cards");
  await page.getByRole("link", { name: TEAM_ROW }).first().click();
  await page.waitForURL((url) => url.pathname === "/teams");
  await page.getByRole("heading", { name: "Team", exact: true }).waitFor();
  const card = page.getByRole("link", { name: roleName, exact: true });
  await card.first().waitFor({ timeout: UI_TIMEOUT_MS });
  await page.waitForLoadState("networkidle");
  await shotBoth(page, out, "hub");

  step("one click on a card peeks the agent over the Team page");
  await card.first().click();
  await waitForPeek(page, `role:${role}`);
  const name = page.locator(PEEK_PANEL).getByLabel("Agent name");
  if ((await name.inputValue()) !== roleName) {
    throw new Error(`the peek shows ${await name.inputValue()}`);
  }
  await page.waitForLoadState("networkidle");
  await shotBoth(page, out, "peek");

  step("J steps to the next agent or team; Esc closes the peek");
  await page.keyboard.press("j");
  await page.waitForURL(
    (url) => url.searchParams.get("peek") !== `role:${role}`,
    {
      timeout: UI_TIMEOUT_MS,
    }
  );
  await page.keyboard.press("Escape");
  await page.waitForURL((url) => url.searchParams.get("peek") === null, {
    timeout: UI_TIMEOUT_MS,
  });
  if (new URL(page.url()).pathname !== "/teams") {
    throw new Error(`closing the peek left the Team page: ${page.url()}`);
  }
};

const expectPeekFromThread = async (
  page: Page,
  { out, threadUrl }: { out: string; threadUrl: string }
) => {
  step("in a thread, an agent's avatar or name peeks it over the thread");
  await page.goto(threadUrl);
  const link = page.locator(PEEK_LINK).first();
  await link.waitFor({ timeout: UI_TIMEOUT_MS });
  await link.click();
  await waitForPeek(page);
  const thread = new URL(threadUrl).pathname;
  if (new URL(page.url()).pathname !== thread) {
    throw new Error(`the peek left the thread: ${page.url()}`);
  }
  process.stdout.write(`  peeked ${peekOf(page)}\n`);
  await page.waitForLoadState("networkidle");
  await shotBoth(page, out, "peek-from-thread");
  await page.keyboard.press("Escape");
};

const expectInPlaceInstructions = async (
  page: Page,
  { out, role }: { out: string; role: string }
) => {
  step("the agent's page: instructions edit in place and save themselves");
  await page.goto(`${new URL(page.url()).origin}/agents/${role}`);
  await page.getByRole("button", { name: "Edit instructions" }).click();
  const editor = page.getByRole("textbox", { name: "Instructions" });
  await editor.waitFor({ timeout: UI_TIMEOUT_MS });
  await editor.press("End");
  await editor.press("Control+End");
  await editor.pressSequentially(`\n\n${INSTRUCTIONS_NOTE}`);
  await page.getByText("Saved", { exact: true }).first().waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  await shotBoth(page, out, "profile-editing");
  await editor.press("Escape");
  await page.reload();
  await page.getByText(INSTRUCTIONS_NOTE).first().waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  await page.waitForLoadState("networkidle");
  await shotBoth(page, out, "profile");
};

export const expectTeamHub = async (
  browser: Browser,
  options: {
    openUrl: string;
    out: string;
    role: string;
    roleName: string;
    threadUrl: string;
  }
): Promise<void> => {
  const page = await openWindow(browser, options.openUrl);
  try {
    await expectHubAndPeek(page, options);
    await expectPeekFromThread(page, options);
    await expectInPlaceInstructions(page, options);
  } finally {
    await page.close();
  }
};
