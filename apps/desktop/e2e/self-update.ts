/**
 * Agents update themselves (run.ts): a task says "update yourself with this
 * feedback" and the lead changes its own files in that turn (fake-llm.ts
 * SELF_UPDATE_ASK: USER.md written then edited, a new skill, its fixer's
 * AGENT.md), never by delegating, then says what changed. The thread shows
 * one "Handoff updated USER.md · added skill … · updated Builder" line that
 * opens to each change's diff with Undo; Undo on the skill takes it off.
 * The fixer's peek (Team page): AGENT.md (its instructions, with the new
 * line), what it has learned (MEMORY.md, USER.md); "Add skill" puts the
 * workspace skill on it in one click; What changed lists the edit. Light and dark screenshots at 2x
 * (E2E_SELF_SHOTS, else OUT/self-update).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
import { moveMemoryIntoFiles } from "../host/src/convex-admin.ts";
import {
  LEGACY_MEMORY_LINE,
  SELF_UPDATE_AGENT_LINE,
  SELF_UPDATE_ASK,
  SELF_UPDATE_REPLY,
  SELF_UPDATE_SKILL,
} from "./fake-llm.ts";
import { dualShot } from "./google.ts";
import { openFilesWindow } from "./presented-files-ui.ts";

const STEP_TIMEOUT_MS = 180_000;
const LINE = /updated USER\.md · added skill fern-documentary · updated /u;

interface SelfUpdateCheck {
  /** The local backend's admin key (the host's startup calls use it). */
  adminKey: string;
  browser: Browser;
  /** Starts a task thread with this text on the main page; its URL. */
  newThread: (text: string) => Promise<string>;
  openUrl: string;
  out: string;
  /** The role the lead updates (its slug). */
  role: string;
  step: (text: string) => void;
  web: string;
}

const checkThread = async (
  check: SelfUpdateCheck,
  page: Page,
  threadUrl: string,
  shotsDir: string
) => {
  const { step } = check;
  const shot = (name: string) => dualShot(page, check.out, name, shotsDir);
  await page.goto(threadUrl);
  await page
    .getByText(SELF_UPDATE_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  const line = page.getByRole("button", { name: LINE });
  await line.waitFor({ timeout: STEP_TIMEOUT_MS });

  step("the line opens to each change, with its diff and Undo");
  await line.click();
  const changes = page.locator('[data-slot="file-change"]');
  await changes.first().waitFor({ timeout: 30_000 });
  const count = await changes.count();
  if (count !== 4) {
    throw new Error(`expected 4 changes under the line, got ${count}`);
  }
  await changes
    .filter({ hasText: "AGENT.md" })
    .getByRole("button", { name: "Show changes in" })
    .click();
  await page.getByText(SELF_UPDATE_AGENT_LINE).first().waitFor({
    timeout: 30_000,
  });
  await line.scrollIntoViewIfNeeded();
  await shot("thread-self-update");

  // The skill stays: the fixer's Brain below adds it in one click.
  step("Undo takes the last USER.md edit back");
  const userEdit = changes.filter({ hasText: "updated USER.md" }).last();
  await userEdit.getByRole("button", { name: "Undo" }).click();
  await userEdit.getByText("Undone").waitFor({ timeout: 30_000 });
};

const PEEK_PANEL = "[data-agent-peek]";

const checkBrain = async (
  check: SelfUpdateCheck,
  page: Page,
  shotsDir: string
) => {
  const { step } = check;
  const shot = (name: string) => dualShot(page, check.out, name, shotsDir);
  step("the fixer's peek: AGENT.md, what it learned, Add skill, What changed");
  await page.goto(`${check.web}/teams?peek=role:${check.role}`);
  const panel = page.locator(PEEK_PANEL);
  await panel
    .getByText(SELF_UPDATE_AGENT_LINE)
    .first()
    .waitFor({ timeout: 30_000 });
  const learned = panel.getByRole("heading", { name: "What it has learned" });
  await learned.waitFor({ timeout: 30_000 });
  await panel.getByText("MEMORY.md", { exact: true }).first().waitFor();
  await learned.scrollIntoViewIfNeeded();
  await shot("peek-brain");

  await panel.getByRole("button", { name: "Add skill" }).first().click();
  const picker = page.getByRole("dialog").last();
  await picker
    .getByText(SELF_UPDATE_SKILL)
    .first()
    .waitFor({ timeout: 30_000 });
  await shot("peek-skill-picker");
  await picker
    .getByRole("button", { name: `Add ${SELF_UPDATE_SKILL}` })
    .click();
  await page.keyboard.press("Escape");
  await panel
    .getByRole("list", { name: "Skills" })
    .getByText(SELF_UPDATE_SKILL)
    .waitFor({ timeout: 30_000 });
  const changed = panel.getByRole("heading", { name: "What changed" });
  await changed.scrollIntoViewIfNeeded();
  await panel
    .getByText("You · ", { exact: false })
    .first()
    .waitFor({ timeout: 30_000 });
  await shot("peek-what-changed");
};

/**
 * The note the lead saved the old way (memory_save) moves into its MEMORY.md
 * with the call the host makes on every start, and only once.
 */
const checkMemoryMove = async (check: SelfUpdateCheck, page: Page) => {
  check.step("old memory moves into MEMORY.md (the host's startup call)");
  const moved = await moveMemoryIntoFiles(check.adminKey);
  if (moved < 1) {
    throw new Error("the startup call moved no memory notes");
  }
  if ((await moveMemoryIntoFiles(check.adminKey)) !== 0) {
    throw new Error("a second startup call moved notes again");
  }
  await page.goto(`${check.web}/teams?peek=team:handoff`);
  const panel = page.locator(PEEK_PANEL);
  await panel.getByText("MEMORY.md", { exact: true }).first().click();
  await panel
    .locator("textarea")
    .filter({ hasText: LEGACY_MEMORY_LINE })
    .last()
    .waitFor({ timeout: 30_000 });
};

export const runSelfUpdateChecks = async (check: SelfUpdateCheck) => {
  const shotsDir = process.env.E2E_SELF_SHOTS || join(check.out, "self-update");
  mkdirSync(shotsDir, { recursive: true });
  check.step("update yourself: the lead changes its own files this turn");
  const threadUrl = await check.newThread(SELF_UPDATE_ASK);
  const page = await openFilesWindow(check.browser, check.openUrl);
  try {
    await checkThread(check, page, threadUrl, shotsDir);
    await checkBrain(check, page, shotsDir);
    await checkMemoryMove(check, page);
  } catch (error) {
    await page.screenshot({ path: join(check.out, "self-update-failure.png") });
    writeFileSync(
      join(check.out, "self-update-failure.html"),
      await page.content()
    );
    throw error;
  } finally {
    await page.close();
  }
};
