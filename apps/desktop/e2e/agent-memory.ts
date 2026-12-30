/**
 * What agents remember (run.ts): in a chat with the fixer, run 1 is told a
 * fact and saves it with its remember tool (fake-llm.ts
 * MEMORY_REMEMBER_ASK); the chat shows "Remembered: …" with Undo. On the
 * fixer's page the Memory section lists it; a person edits it there. Run 2,
 * a new chat, gets the edited fact in its prompt and answers with it.
 * Screenshots at 2x (E2E_MEMORY_SHOTS, else OUT/memory): memory-chat.png and
 * memory-page.png.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
import {
  MEMORY_FACT,
  MEMORY_RECALL_ASK,
  MEMORY_REMEMBER_ASK,
  MEMORY_SAVED_REPLY,
  memoryRecallReply,
} from "./fake-llm.ts";
import { openFilesWindow } from "./presented-files-ui.ts";

const STEP_TIMEOUT_MS = 180_000;
const SETTLE_MS = 400;
const EDITED_FACT = "The gym closes at 11pm";
const TALKING_TO_FIXER = /^Talking to Builder/u;

interface AgentMemoryCheck {
  browser: Browser;
  openUrl: string;
  out: string;
  /** The agent role chatted with (its slug). */
  role: string;
  step: (text: string) => void;
  web: string;
}

/** A new chat with the role, from its page's Chat button. */
const chatWith = async (check: AgentMemoryCheck, page: Page, say: string) => {
  await page.goto(`${check.web}/agents/${check.role}`);
  await page.getByRole("link", { name: "Chat", exact: true }).click();
  await page
    .getByRole("button", { name: TALKING_TO_FIXER })
    .waitFor({ timeout: 30_000 });
  const talk = page.getByLabel("Message Handoff");
  await talk.fill(say);
  await talk.press("Enter");
};

const runChecks = async (
  check: AgentMemoryCheck,
  page: Page,
  shotsDir: string
) => {
  const { step } = check;
  step("memory run 1: the fixer remembers a fact; the chat says so");
  await chatWith(check, page, MEMORY_REMEMBER_ASK);
  await page
    .getByText(MEMORY_SAVED_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  const line = page
    .locator('[data-slot="memory-line"]')
    .filter({ hasText: `Remembered: ${MEMORY_FACT}` });
  await line.waitFor({ timeout: 30_000 });
  await line.getByRole("button", { name: "Undo" }).waitFor();
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(shotsDir, "memory-chat.png") });

  step("the fixer's page lists it under Memory; a person edits it");
  await page.goto(`${check.web}/agents/${check.role}`);
  const section = page.locator('[data-slot="memory"]');
  const entry = section
    .locator('[data-slot="memory-entry"]')
    .filter({ hasText: MEMORY_FACT });
  await entry.waitFor({ timeout: 30_000 });
  await entry.getByText("Learned in a chat").waitFor();
  await entry.hover();
  await entry.getByRole("button", { name: `Edit “${MEMORY_FACT}”` }).click();
  const input = section.getByLabel("Edit memory");
  await input.fill(EDITED_FACT);
  await input.press("Enter");
  const edited = section
    .locator('[data-slot="memory-entry"]')
    .filter({ hasText: EDITED_FACT });
  await edited.waitFor({ timeout: 30_000 });
  await section
    .getByLabel("Something to remember")
    .fill("Reply to members in a friendly tone");
  await section.getByText("Share with the whole team").click();
  await section.getByRole("button", { name: "Add", exact: true }).click();
  await section
    .locator('[data-memory-scope="team"]')
    .filter({ hasText: "friendly tone" })
    .waitFor({ timeout: 30_000 });
  await section.scrollIntoViewIfNeeded();
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(shotsDir, "memory-page.png") });

  step("memory run 2: a new chat gets the edited fact in its context");
  await chatWith(check, page, MEMORY_RECALL_ASK);
  await page
    .getByText(memoryRecallReply(EDITED_FACT))
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
};

export const runAgentMemoryChecks = async (check: AgentMemoryCheck) => {
  const shotsDir = process.env.E2E_MEMORY_SHOTS || join(check.out, "memory");
  mkdirSync(shotsDir, { recursive: true });
  const page = await openFilesWindow(check.browser, check.openUrl);
  try {
    await runChecks(check, page, shotsDir);
  } catch (error) {
    await page.screenshot({ path: join(check.out, "memory-failure.png") });
    writeFileSync(join(check.out, "memory-failure.html"), await page.content());
    throw error;
  } finally {
    await page.close();
  }
};
