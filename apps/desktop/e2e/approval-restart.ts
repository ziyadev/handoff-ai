/**
 * A pending approval survives the app quitting, end to end: the real host,
 * the stand-in `claude` CLI (stub-claude.mjs STUB-APPROVAL) and the scripted
 * orchestrator model (fake-llm.ts). The fixer asks a person before
 * publishing a file; while the yes is pending the host is killed (SIGKILL,
 * like a crash) and started again on the same data.
 * - waiting: the fixer had ended its turn waiting for the answer;
 * - held: the fixer was still mid-turn when the host died;
 * - quit: mid-turn too, and the app quits (SIGTERM: it stops its agents).
 * Each time, after the restart the person still sees the request on the
 * task (one card, nothing silently gone), says yes, and the fixer's work
 * finishes: APPROVED.md is on its branch and the lead says it's done.
 * - lost-yes: the person says yes while the host hangs (SIGSTOP: Convex
 *   takes the answer, the runtime never gets it), then it dies (SIGKILL).
 *   After the restart the yes still reaches the fixer, which publishes.
 * - gone: the fixer's session can't come back after the restart (failed
 *   here through the run's own failure path). The card says it stopped
 *   when Handoff closed and offers Try again; that runs the step again, the
 *   fixer asks again, the person says yes, and the work finishes.
 *
 * Run: `bun apps/desktop/e2e/approval-restart.ts` (after build:resources),
 * with E2E_OUT for the data and E2E_SHOTS for the screenshots (2x);
 * E2E_SHOT_TAG prefixes their names ("before", "after").
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { runFunction, setDeploymentEnv } from "../host/src/convex-admin.ts";
import {
  APPROVAL_DONE_REPLY,
  APPROVAL_HELD_ASK,
  APPROVAL_IDLE_ASK,
  startFakeLlm,
} from "./fake-llm.ts";
import { git, makeFakeComputer, makeGitRepo } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, tableRows, WEB } from "./lib/host.ts";

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-approval-"));
const SHOTS = process.env.E2E_SHOTS ?? OUT;
const TAG = process.env.E2E_SHOT_TAG ? `${process.env.E2E_SHOT_TAG}-` : "";
mkdirSync(SHOTS, { recursive: true });
const FAKE_LLM_PORT = 14_997;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const WINDOW = { width: 1280, height: 860 };
const ROLE = "fixer";
const ABOUT_TO = "I'm about to publish APPROVED.md to the shared folder.";
const APPROVED_FILE = "APPROVED.md";
const APPROVED_LINE = /^Approved by/u;
const CLAUDE_CODE = /^Your Claude account/u;

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const failures: string[] = [];
const check = (ok: boolean, what: string) => {
  process.stdout.write(`  ${ok ? "✓" : "✗"} ${what}\n`);
  if (!ok) {
    failures.push(what);
  }
};

const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const project = makeGitRepo(join(OUT, "my-project"), "# My project\n");
const llm = startFakeLlm({
  chatFolder: { name: "unused-chat", path: join(OUT, "unused-chat") },
  directFolder: { name: "unused-direct", path: join(OUT, "unused-direct") },
  folderPath: join(OUT, "unused-folder"),
  port: FAKE_LLM_PORT,
  role: ROLE,
  task: "Create HELLO.md in the repository root with a short greeting, commit it, and report.",
});

step(`starting the host (data: ${dataDir})`);
const hostLog: string[] = [];
let host = startHost(dataDir, hostEnvironment(), hostLog);
const browser = await chromium.launch();

const shot = (page: Page, name: string) =>
  page.screenshot({ path: join(SHOTS, `${TAG}approval-restart-${name}.png`) });

/** The approval card on the task (the one with "Yes, go ahead"). */
const approvalCard = (page: Page) =>
  page
    .locator("section[aria-label]")
    .filter({
      has: page.getByRole("button", { name: "Yes, go ahead", exact: true }),
    })
    .first();

const onboard = async (page: Page, openUrl: string) => {
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/onboarding", {
    timeout: STEP_TIMEOUT_MS,
  });
  await page
    .getByRole("heading", { name: "Welcome to Handoff" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.keyboard.press("Enter");
  const nameField = page.getByLabel("Your name");
  await nameField.waitFor();
  await nameField.fill("Dana");
  await page.getByLabel("Email").fill("dana@example.com");
  await nameField.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByRole("button", { name: "Skip" }).click();
  const claude = page.getByRole("button", { name: CLAUDE_CODE });
  await claude
    .getByText("Signed in as e2e@example.com")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await claude.click();
  await page.getByRole("button", { name: "Use Claude" }).click();
  await page.getByRole("button", { name: "Open Handoff" }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: UI_TIMEOUT_MS,
  });
};

const addFolder = async (page: Page) => {
  await page.goto(`${WEB}/threads/new`);
  await page.getByRole("button", { name: "Folder: No folder" }).click();
  await page.getByRole("option", { name: "Add a folder…" }).click();
  await page.getByRole("textbox", { name: "Folder" }).fill(project);
  await page.getByRole("button", { name: "Add folder" }).click();
  await page.getByText("my-project").first().waitFor({ timeout: 30_000 });
};

const handOff = async (page: Page, text: string): Promise<string> => {
  await page.goto(`${WEB}/threads/new`);
  const field = page.getByLabel("What should get done?");
  const handOffButton = page.getByRole("button", { name: "Hand off" });
  // A fill before the page hydrates is lost: fill until the button turns on.
  for (let attempt = 0; attempt < 10; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: retried one at a time.
    await field.fill(text);
    if (await handOffButton.isEnabled()) {
      break;
    }
    await page.waitForTimeout(1000);
  }
  await handOffButton.click();
  await page.waitForURL((url) => url.pathname.startsWith("/threads/hnd-"), {
    timeout: STEP_TIMEOUT_MS,
  });
  return page.url();
};

/** Pending approval rows of the step, read from the database. */
const pendingSteps = async () =>
  (await tableRows(adminKeyOf(dataDir), "threadActivities")).filter(
    (row) =>
      row.type === "approval" &&
      row.state === "pending" &&
      row.question === ABOUT_TO
  );

const waitUntil = async (what: string, done: () => Promise<boolean>) => {
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling.
    if (await done()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`timed out: ${what}`);
};

/** APPROVED.md on one of the fixer's branches in the folder. */
const approvedOnBranch = (): boolean => {
  const branches = git(project, "branch", "--list", "handoff/*")
    .split("\n")
    .map((line) => line.replace("*", "").trim())
    .filter(Boolean);
  return branches.some((branch) => {
    try {
      return git(project, "ls-tree", "--name-only", branch).includes(
        APPROVED_FILE
      );
    } catch {
      return false;
    }
  });
};

const killAndRestart = async (signal: NodeJS.Signals): Promise<string> => {
  host.process.kill(signal);
  await host.exited;
  host = startHost(dataDir, hostEnvironment(), hostLog);
  const again = await host.ready;
  // The host points the deployment at its own gateway on every start.
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: llm.url });
  return again;
};

/** Deletes the fixer's branches (each scenario checks for a fresh one). */
const resetBranches = () => {
  for (const branch of git(project, "branch", "--list", "handoff/*")
    .split("\n")
    .map((line) => line.replace("*", "").trim())
    .filter(Boolean)) {
    git(project, "branch", "-D", branch);
  }
};

/** Whether the fixer's work finished: APPROVED.md, and the lead says so. */
const checkFinished = async (page: Page, name: string) => {
  const finished = await waitUntil(
    `${name}: APPROVED.md on the fixer's branch`,
    () => Promise.resolve(approvedOnBranch())
  )
    .then(() => true)
    .catch(() => false);
  check(finished, `${name}: the fixer published APPROVED.md after the yes`);
  const said = await page
    .getByText(APPROVAL_DONE_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  check(said, `${name}: the lead says the work is done`);
};

/** The yes lands while the host hangs; then it dies and starts again. */
const lostYes = async (page: Page, name: string, threadUrl: string) => {
  step(`${name}: the host hangs (SIGSTOP); the person says yes`);
  host.process.kill("SIGSTOP");
  await approvalCard(page)
    .getByRole("button", { name: "Yes, go ahead", exact: true })
    .click();
  await page
    .getByText(APPROVED_LINE)
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  // Convex has the answer; its delivery to the hung runtime is in flight.
  await page.waitForTimeout(3000);
  await shot(page, `${name}-2-answered-while-hung`);
  step(`${name}: the host dies (SIGKILL) and starts again`);
  const again = await killAndRestart("SIGKILL");
  await page.goto(again);
  await page.goto(threadUrl);
  await checkFinished(page, name);
  await page.waitForTimeout(1500);
  await shot(page, `${name}-3-approved-done`);
  resetBranches();
};

const TERMINAL = new Set(["finished", "failed"]);
const TRY_AGAIN = "Try again";
const STOPPED_LINE = /^Stopped when Handoff closed/u;

/** The fixer's live session, newest first. */
const liveFixerSession = async (): Promise<string | undefined> => {
  const rows = await tableRows(adminKeyOf(dataDir), "sessions");
  const live = rows
    .filter((row) => row.agentKey === ROLE && !TERMINAL.has(String(row.state)))
    .sort(
      (a, b) => Number(b._creationTime ?? 0) - Number(a._creationTime ?? 0)
    );
  return live[0]?._id as string | undefined;
};

/** The fixer can't come back after the restart: Try again runs it again. */
const gone = async (page: Page, name: string, threadUrl: string) => {
  step(`${name}: the fixer's session ends; the host dies and starts again`);
  const sessionId = await liveFixerSession();
  check(sessionId !== undefined, `${name}: the fixer has a live session`);
  await runFunction(adminKeyOf(dataDir), "threadRuns:recordStartFailure", {
    sessionId,
    error: "its conversation could not be restored",
  });
  const again = await killAndRestart("SIGKILL");
  await page.goto(again);
  await page.goto(threadUrl);
  const retry = page.getByRole("button", { name: TRY_AGAIN, exact: true });
  const offered = await retry
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  check(offered, `${name}: the card offers Try again`);
  check(
    await page.getByText(STOPPED_LINE).first().isVisible(),
    `${name}: the card says it stopped when Handoff closed`
  );
  check(
    (await pendingSteps()).length === 0,
    `${name}: no request left pending that nobody can take`
  );
  await page.waitForTimeout(1500);
  await shot(page, `${name}-2-try-again`);
  if (!offered) {
    writeFileSync(join(OUT, `${name}-page.html`), await page.content());
    return;
  }
  step(`${name}: Try again; the fixer asks again and the person says yes`);
  await retry.first().click();
  const card = approvalCard(page);
  const askedAgain = await card
    .waitFor({ timeout: STEP_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  check(askedAgain, `${name}: the fixer asks again`);
  if (!askedAgain) {
    return;
  }
  await page.waitForTimeout(1500);
  await shot(page, `${name}-3-asked-again`);
  await card
    .getByRole("button", { name: "Yes, go ahead", exact: true })
    .click();
  await checkFinished(page, name);
  await page.waitForTimeout(1500);
  await shot(page, `${name}-4-approved-done`);
  resetBranches();
};

const scenario = async (
  page: Page,
  name: string,
  ask: string,
  signal: NodeJS.Signals
): Promise<void> => {
  step(`${name}: the fixer asks first, then the host dies`);
  const threadUrl = await handOff(page, ask);
  step(`thread open: ${threadUrl}`);
  await approvalCard(page).waitFor({ timeout: STEP_TIMEOUT_MS });
  await approvalCard(page)
    .getByRole("heading", { name: ABOUT_TO })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  if (name === "waiting") {
    // Its turn ended: the fixer waits for the answer.
    await page
      .getByText("Waiting for approval")
      .first()
      .waitFor({ timeout: STEP_TIMEOUT_MS })
      .catch(() => undefined);
  }
  await page.waitForTimeout(1500);
  await shot(page, `${name}-1-pending`);
  if (name === "lost-yes") {
    await lostYes(page, name, threadUrl);
    return;
  }
  if (name === "gone") {
    await gone(page, name, threadUrl);
    return;
  }

  step(`${name}: stop the host (${signal}) and start it again`);
  const again = await killAndRestart(signal);
  await page.goto(again);
  await page.goto(threadUrl);
  const card = approvalCard(page);
  const shown = await card
    .waitFor({ timeout: STEP_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  // Give the restart's recovery a moment to settle before looking.
  await page.waitForTimeout(5000);
  await shot(page, `${name}-2-after-restart`);
  const stillShown = shown && (await card.isVisible());
  check(stillShown, `${name}: after the restart the request is still shown`);
  const pending = await pendingSteps();
  check(
    pending.length === 1,
    `${name}: exactly one pending request for the step (${pending.length})`
  );
  if (!stillShown) {
    writeFileSync(join(OUT, `${name}-page.html`), await page.content());
    return;
  }

  step(`${name}: the person says yes; the fixer's work finishes`);
  await card
    .getByRole("button", { name: "Yes, go ahead", exact: true })
    .click();
  await page
    .getByText(APPROVED_LINE)
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await checkFinished(page, name);
  await page.waitForTimeout(1500);
  await shot(page, `${name}-3-approved-done`);
  resetBranches();
};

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
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  step("add the project folder");
  await addFolder(page);
  const only = process.env.E2E_ONLY?.split(",");
  // SIGKILL is a crash; SIGTERM is the app quitting (it stops its agents).
  const scenarios: [string, string, NodeJS.Signals][] = [
    ["waiting", APPROVAL_IDLE_ASK, "SIGKILL"],
    ["held", APPROVAL_HELD_ASK, "SIGKILL"],
    ["quit", APPROVAL_HELD_ASK, "SIGTERM"],
    ["lost-yes", APPROVAL_IDLE_ASK, "SIGKILL"],
    ["gone", APPROVAL_IDLE_ASK, "SIGKILL"],
  ];
  for (const [name, ask, signal] of scenarios) {
    if (only && !only.includes(name)) {
      continue;
    }
    try {
      // biome-ignore lint/performance/noAwaitInLoops: one scenario at a time.
      await scenario(page, name, ask, signal);
    } catch (error) {
      check(
        false,
        `${name}: ${error instanceof Error ? error.message : error}`
      );
      await page
        .screenshot({
          path: join(SHOTS, `${TAG}approval-restart-${name}-failed.png`),
        })
        .catch(() => undefined);
    }
  }
  code = failures.length === 0 ? 0 : 1;
} catch (error) {
  process.stdout.write(`\n✗ ${error instanceof Error ? error.stack : error}\n`);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  await browser.close();
  llm.stop();
  host.process.kill("SIGTERM");
  await host.exited;
}
process.stdout.write(
  failures.length > 0
    ? `\nFailed:\n- ${failures.join("\n- ")}\n`
    : "\nAll passed\n"
);
process.exit(code);
