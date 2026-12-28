/**
 * App updates in the sidebar (run.ts), on the real web app with the update
 * commands of the desktop shell played by the page (a stand-in for
 * `window.__TAURI_INTERNALS__` that answers `update_status` from a state
 * this check sets, and records `restart_to_update`). The real window test
 * (window-smoke.ts) covers the shell's own background check and download.
 *
 * - the version sits next to the gear; it opens "Up to date · checked 2 min
 *   ago" with Check now and What's new (the release's bullets),
 * - a download shows as a thin line, then "Update ready · v0.1.53" with its
 *   first note and Restart to update,
 * - with an agent working (fake-llm.ts UPDATE_HOLD_ASK, held by its cue),
 *   Restart to update asks "… working" instead of restarting; "Update when
 *   they finish" restarts by itself once the agent is done, and saves the
 *   screen to come back to.
 *
 * Dark screenshots at 2x in E2E_UPDATE_SHOTS (else OUT/updates).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
import {
  UPDATE_HOLD_ASK,
  UPDATE_HOLD_DONE_REPLY,
  UPDATE_HOLD_RELEASE,
} from "./fake-llm.ts";

const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 30_000;
const SETTLE_MS = 400;
const WINDOW = { width: 1400, height: 900 };
const CURRENT = "0.1.52";
const NEXT = "0.1.53";
const MINUTE_MS = 60_000;
const NOTES =
  "- Updates install by themselves when Handoff is idle\n- The version and What's new live in the sidebar\n- Restarting waits for agents to finish";
const FIRST_NOTE = "Updates install by themselves when Handoff is idle";
const WORKING = /agents? (?:is|are) working/u;
const RESUME_KEY = "handoff:update-resume";
const WAITING = /Updates when/u;
const PRESS_WAIT_MS = 1500;

interface UpdateUiCheck {
  bin: string;
  browser: Browser;
  /** Starts a task thread with this text on the main page; its URL. */
  newThread: (text: string) => Promise<string>;
  openUrl: string;
  out: string;
  step: (text: string) => void;
}

/**
 * The desktop shell's update commands, played in the page. `__updateReply`
 * is what `update_status` answers; `__restartCalls` counts restarts.
 */
const FAKE_SHELL = `(() => {
  window.__restartCalls = 0;
  window.__updateReply = null;
  window.__TAURI_INTERNALS__ = {
    invoke: async (command) => {
      if (command === "update_status" || command === "check_for_updates") {
        return window.__updateReply;
      }
      if (command === "restart_to_update") {
        window.__restartCalls += 1;
        return null;
      }
      return null;
    },
  };
})();`;

const setReply = (page: Page, reply: unknown) =>
  page.evaluate((value) => {
    (window as unknown as { __updateReply: unknown }).__updateReply = value;
  }, reply);

const restartCalls = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __restartCalls: number }).__restartCalls
  );

/** The sidebar polls `update_status` every 10 s: reload to see a new state now. */
const showReply = async (page: Page, reply: unknown) => {
  await page.evaluate((value) => {
    (window as unknown as { __updateReply: unknown }).__updateReply = value;
  }, reply);
  await page.reload();
  await setReply(page, reply);
};

const upToDate = () => ({
  currentVersion: CURRENT,
  status: { state: "upToDate" },
  checkedAt: Date.now() - 2 * MINUTE_MS,
  latest: { version: CURRENT, notes: NOTES },
});

const ready = () => ({
  currentVersion: CURRENT,
  status: { state: "ready", version: NEXT, notes: NOTES },
  checkedAt: Date.now() - MINUTE_MS,
  latest: { version: NEXT, notes: NOTES },
});

const checkVersion = async (
  page: Page,
  shot: (name: string) => Promise<void>,
  step: (text: string) => void
) => {
  const version = page.getByRole("button", {
    name: `Handoff v${CURRENT}: updates`,
  });
  await version.waitFor({ timeout: UI_TIMEOUT_MS });
  await shot("sidebar-version");
  await version.click();
  const panel = page.locator('[data-slot="version-panel"]');
  await panel
    .getByText("Up to date · checked 2 min ago")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await panel.getByRole("button", { name: "Check now" }).waitFor();
  await panel.getByRole("button", { name: "What's new" }).click();
  await panel.getByText(FIRST_NOTE).waitFor({ timeout: UI_TIMEOUT_MS });
  await shot("whats-new-popover");
  step("the version opens: up to date, Check now, What's new");
  await page.keyboard.press("Escape");
};

const checkStates = async (
  page: Page,
  shot: (name: string) => Promise<void>,
  step: (text: string) => void
) => {
  await showReply(page, {
    currentVersion: CURRENT,
    status: {
      state: "downloading",
      version: NEXT,
      downloaded: 40,
      total: 100,
    },
  });
  await page
    .locator('[data-slot="update-progress"][aria-valuenow="40"]')
    .waitFor({ timeout: UI_TIMEOUT_MS });
  if ((await page.locator('[data-slot="update-card"]').count()) > 0) {
    throw new Error("the Update ready card shows while downloading");
  }
  step("downloading: a thin progress line, no card");

  await showReply(page, ready());
  const card = page.locator('[data-slot="update-card"]');
  await card.getByText(`v${NEXT}`).waitFor({ timeout: UI_TIMEOUT_MS });
  await card.getByText(FIRST_NOTE).waitFor();
  await card.getByRole("button", { name: "Restart to update" }).waitFor();
  await shot("update-ready-card");
  step(`ready: "Update ready · v${NEXT}", its first note, Restart to update`);
};

/** Presses Restart to update until "… working" opens; never a restart. */
const pressUntilAsked = async (page: Page, deadline: number): Promise<void> => {
  const dialog = page.getByRole("alertdialog");
  if (await dialog.isVisible()) {
    return;
  }
  if (Date.now() > deadline) {
    throw new Error("Restart to update never asked about the working agent");
  }
  if ((await restartCalls(page)) > 0) {
    throw new Error("Restart to update restarted with an agent working");
  }
  await page
    .locator('[data-slot="update-card"]')
    .getByRole("button", { name: "Restart to update" })
    .click();
  await page.waitForTimeout(PRESS_WAIT_MS);
  await pressUntilAsked(page, deadline);
};

const checkSafeRestart = async (
  check: UpdateUiCheck,
  page: Page,
  threadUrl: string,
  shot: (name: string) => Promise<void>
) => {
  const { step } = check;
  await page.goto(threadUrl);
  await setReply(page, ready());
  const card = page.locator('[data-slot="update-card"]');
  await card
    .getByRole("button", { name: "Restart to update" })
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  const dialog = page.getByRole("alertdialog");
  // The agent may still be starting: press until the question comes.
  await pressUntilAsked(page, Date.now() + STEP_TIMEOUT_MS);
  await dialog.getByText(WORKING).waitFor();
  await page.waitForTimeout(SETTLE_MS);
  await shot("agents-working-prompt");
  step(`asks first: "${await dialog.getByRole("heading").textContent()}"`);

  await dialog.getByRole("button", { name: "Update when they finish" }).click();
  await card.getByText(WAITING).waitFor({ timeout: UI_TIMEOUT_MS });
  if ((await restartCalls(page)) > 0) {
    throw new Error("restarted before the agent finished");
  }
  step("Update when they finish: waits, nothing restarted yet");

  writeFileSync(join(check.bin, UPDATE_HOLD_RELEASE), "");
  await page
    .getByText(UPDATE_HOLD_DONE_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await page.waitForFunction(
    () => (window as unknown as { __restartCalls: number }).__restartCalls > 0,
    undefined,
    { timeout: STEP_TIMEOUT_MS }
  );
  const resume = await page.evaluate(
    (key) => localStorage.getItem(key),
    RESUME_KEY
  );
  const path = resume ? (JSON.parse(resume) as { path: string }).path : "";
  if (!threadUrl.endsWith(path)) {
    throw new Error(`saved ${path} to come back to, not ${threadUrl}`);
  }
  step(`the agent finished: restarted by itself, coming back to ${path}`);
};

export const runUpdateUiChecks = async (check: UpdateUiCheck) => {
  const shotsDir = process.env.E2E_UPDATE_SHOTS || join(check.out, "updates");
  mkdirSync(shotsDir, { recursive: true });
  check.step("app updates in the sidebar");
  const threadUrl = await check.newThread(UPDATE_HOLD_ASK);
  const page = await check.browser.newPage({
    viewport: WINDOW,
    deviceScaleFactor: 2,
    colorScheme: "dark",
  });
  const shot = async (name: string) => {
    await page.waitForTimeout(SETTLE_MS);
    await page.screenshot({ path: join(shotsDir, `${name}.png`) });
  };
  await page.addInitScript(FAKE_SHELL);
  await page.addInitScript((reply) => {
    (window as unknown as { __updateReply: unknown }).__updateReply = reply;
  }, upToDate());
  try {
    await page.goto(check.openUrl);
    await page.waitForURL((url) => url.pathname === "/dashboard", {
      timeout: STEP_TIMEOUT_MS,
    });
    await checkVersion(page, shot, check.step);
    await checkStates(page, shot, check.step);
    await checkSafeRestart(check, page, threadUrl, shot);
  } catch (error) {
    await page.screenshot({ path: join(check.out, "updates-failure.png") });
    writeFileSync(
      join(check.out, "updates-failure.html"),
      await page.content()
    );
    throw error;
  } finally {
    await page.close();
  }
};
