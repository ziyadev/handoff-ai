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
 *   they finish" waits for the agent, then still waits while the person
 *   plays a game or types, and installs at the first quiet moment, saving
 *   the screen to come back to,
 * - nobody asked: it never installs while the person plays a game (no
 *   input, something fullscreen in front) or uses another app (recent input
 *   anywhere on the computer), and installs once they are away
 *   (`update_presence`, presence.rs in the shell),
 * - an install that needs an administrator's permission says so on the
 *   card and never installs on its own.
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
  "- Updates install by themselves while you're away\n- The version and What's new live in the sidebar\n- Restarting waits for agents to finish";
const FIRST_NOTE = "Updates install by themselves while you're away";
const WORKING = /agents? (?:is|are) working/u;
const RESUME_KEY = "handoff:update-resume";
const WAITING = /Updates when/u;
const PRESS_WAIT_MS = 1500;
/** The sidebar asks whether the person is away every 30 s. */
const AWAY_POLL_WAIT_MS = 35_000;
const AWAY_INSTALL_TIMEOUT_MS = 90_000;
const PERMISSION_NOTE = "Needs your permission to install";
/** Playing with a gamepad: no keyboard or mouse for an hour, a game in front. */
const IN_A_GAME = { userIdleMs: 60 * MINUTE_MS, fullscreen: true };
/** Typing in another app: Handoff's window saw nothing, the computer did. */
const IN_ANOTHER_APP = { userIdleMs: 1000, fullscreen: false };
const AWAY = { userIdleMs: 11 * MINUTE_MS, fullscreen: false };
/** Two minutes without input: enough for an update the person asked for. */
const QUIET = { userIdleMs: 3 * MINUTE_MS, fullscreen: false };
/** "Update when they finish" looks for a quiet moment every 10 s. */
const QUIET_POLL_WAIT_MS = 13_000;
const STEP_AWAY = "Updates when you step away";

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
  window.__awayInstalls = 0;
  window.__quietInstalls = 0;
  window.__presenceCalls = 0;
  window.__presence = { userIdleMs: 0, fullscreen: false };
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
      if (command === "update_presence") {
        window.__presenceCalls += 1;
        return window.__presence;
      }
      if (command === "install_update_when_quiet") {
        window.__quietInstalls += 1;
        return null;
      }
      if (command === "install_update_while_away") {
        window.__awayInstalls += 1;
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

interface ShellCounters {
  awayInstalls: number;
  presenceCalls: number;
  restartCalls: number;
}

const counters = (page: Page) =>
  page.evaluate(() => {
    const shell = window as unknown as {
      __awayInstalls: number;
      __presenceCalls: number;
      __restartCalls: number;
    };
    return {
      awayInstalls: shell.__awayInstalls,
      presenceCalls: shell.__presenceCalls,
      restartCalls: shell.__restartCalls,
    } satisfies ShellCounters;
  });

const setPresence = (page: Page, presence: unknown) =>
  page.evaluate((value) => {
    const shell = window as unknown as {
      __presence: unknown;
      __presenceCalls: number;
    };
    shell.__presence = value;
    shell.__presenceCalls = 0;
  }, presence);

/** Presence `what` for a full poll: asked, and nothing installed. */
const expectNoInstall = async (
  page: Page,
  presence: unknown,
  what: string
): Promise<void> => {
  await setPresence(page, presence);
  await page.waitForTimeout(AWAY_POLL_WAIT_MS);
  const after = await counters(page);
  if (after.presenceCalls === 0) {
    throw new Error(`never asked whether the person is away (${what})`);
  }
  if (after.awayInstalls > 0 || after.restartCalls > 0) {
    throw new Error(`installed on its own while ${what}`);
  }
};

/** "Update when they finish", agents done: `what` holds it for a while. */
const expectNoQuietInstall = async (
  page: Page,
  presence: unknown,
  what: string
): Promise<void> => {
  await setPresence(page, presence);
  await page.waitForTimeout(QUIET_POLL_WAIT_MS);
  const after = await page.evaluate(() => {
    const shell = window as unknown as {
      __presenceCalls: number;
      __quietInstalls: number;
      __restartCalls: number;
    };
    return {
      asked: shell.__presenceCalls,
      installs: shell.__quietInstalls + shell.__restartCalls,
    };
  });
  if (after.asked === 0) {
    throw new Error(`never asked whether the person is there (${what})`);
  }
  if (after.installs > 0) {
    throw new Error(`Update when they finish installed while ${what}`);
  }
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
  // Press only once the agent is working (the sidebar's live dot): on a
  // slow runner its worker can still be starting here, and Restart to
  // update with nobody working rightly restarts at once.
  await page
    .locator('[data-sidebar="sidebar"] .bg-st-progress')
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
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

  // The agent finishes while the person is typing: still waits.
  writeFileSync(join(check.bin, UPDATE_HOLD_RELEASE), "");
  await page
    .getByText(UPDATE_HOLD_DONE_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await card.getByText(STEP_AWAY).waitFor({ timeout: STEP_TIMEOUT_MS });
  await shot("update-waits-for-a-quiet-moment");
  await expectNoQuietInstall(page, IN_ANOTHER_APP, "the person is typing");
  step("the agent finished while the person types: still waits");
  await expectNoQuietInstall(page, IN_A_GAME, "a game is in front");
  step("then a game in front: still waits");
  await setPresence(page, QUIET);
  await page.waitForFunction(
    () =>
      (window as unknown as { __quietInstalls: number }).__quietInstalls > 0,
    undefined,
    { timeout: STEP_TIMEOUT_MS }
  );
  if ((await restartCalls(page)) > 0) {
    throw new Error("Update when they finish restarted without checking");
  }
  const resume = await page.evaluate(
    (key) => localStorage.getItem(key),
    RESUME_KEY
  );
  const path = resume ? (JSON.parse(resume) as { path: string }).path : "";
  if (!threadUrl.endsWith(path)) {
    throw new Error(`saved ${path} to come back to, not ${threadUrl}`);
  }
  step(`a quiet moment: installed by itself, coming back to ${path}`);
};

const checkAwayInstall = async (
  page: Page,
  shot: (name: string) => Promise<void>,
  step: (text: string) => void
) => {
  // Needs permission: the card says so, and it never installs on its own.
  await showReply(page, {
    ...ready(),
    status: { ...ready().status, needsPermission: true },
  });
  const card = page.locator('[data-slot="update-card"]');
  await card.getByText(PERMISSION_NOTE).waitFor({ timeout: UI_TIMEOUT_MS });
  await shot("update-needs-permission");
  await setPresence(page, AWAY);
  await page.waitForTimeout(AWAY_POLL_WAIT_MS);
  if ((await counters(page)).awayInstalls > 0) {
    throw new Error("an update that needs permission installed on its own");
  }
  step("needs permission: the card says so, never installs on its own");

  await showReply(page, ready());
  await card.getByText(`v${NEXT}`).waitFor({ timeout: UI_TIMEOUT_MS });
  if ((await card.getByText(PERMISSION_NOTE).count()) > 0) {
    throw new Error("the permission note shows on a per-user install");
  }
  await expectNoInstall(page, IN_A_GAME, "a game is in front");
  step("a game in front, no keyboard or mouse for an hour: waits");
  await expectNoInstall(page, IN_ANOTHER_APP, "the person uses another app");
  step("the person types in another app: waits");
  await setPresence(page, AWAY);
  await page.waitForFunction(
    () => (window as unknown as { __awayInstalls: number }).__awayInstalls > 0,
    undefined,
    { timeout: AWAY_INSTALL_TIMEOUT_MS }
  );
  if ((await counters(page)).restartCalls > 0) {
    throw new Error("the unattended install went through Restart to update");
  }
  step("away from the computer 11 min, nothing in front: installs");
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
  // A busy runner can take longer than 30 s for a page load.
  page.setDefaultNavigationTimeout(STEP_TIMEOUT_MS);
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
    await checkAwayInstall(page, shot, check.step);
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
