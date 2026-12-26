/**
 * Talking to an agent's session (run.ts): a task whose agent runs ten tool
 * calls, then holds its turn open until this check lets it end (fake-llm.ts
 * QUEUE_ASK, stub-claude.mjs STUB-TOOLS / STUB-HOLD). In its
 * session view, the tool calls fold into one group row that shows the step in
 * progress; two messages sent mid-turn show as queued and don't interrupt it;
 * a third is cancelled with its × (its text back in the composer) and never
 * reaches the agent; at the turn's end the two go in, in order, as the next
 * turn (the stub CLI logs its prompt) and show as delivered; then a message
 * to the idle agent resumes it at once. Light and dark screenshots at 2x
 * (E2E_QUEUE_SHOTS, else OUT/session-queue).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Locator, Page } from "playwright";
import { QUEUE_ASK, QUEUE_RELEASE } from "./fake-llm.ts";
import { dualShot } from "./google.ts";
import { openFilesWindow } from "./presented-files-ui.ts";

const STEP_TIMEOUT_MS = 180_000;
const QUEUED_ONE = "QUEUED-ONE: use tabs, not spaces.";
const QUEUED_TWO = "QUEUED-TWO: add a footer line too.";
const QUEUED_DROP = "QUEUED-DROP: this one is never sent.";
const IDLE_PING = "IDLE-PING: one more small change.";
const FIRST_REPLY = "Created QUEUE.md.";
const FOLLOW_UP_REPLY = "Created HELLO.md.";
const TOOLS = 10;
const PROMPT_LINE = /^\S+ prompt: (?<json>.*)$/u;
const COMPOSER = /^Message /u;
const TAKE_OVER = /take over/iu;
const RAN_COMMANDS = /Ran \d+ commands/u;

interface QueueCheck {
  bin: string;
  browser: Browser;
  /** Starts a task thread with this text on the main page; its URL. */
  newThread: (text: string) => Promise<string>;
  openUrl: string;
  out: string;
  step: (text: string) => void;
}

/** Every prompt the stub CLI got, oldest first. */
const prompts = (bin: string): string[] =>
  readFileSync(join(bin, "stub-claude.log"), "utf8")
    .split("\n")
    .flatMap((line) => {
      const json = PROMPT_LINE.exec(line)?.groups?.json;
      return json ? [JSON.parse(json) as string] : [];
    });

const waitForPrompt = async (bin: string, needle: string): Promise<string> => {
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const found = prompts(bin).find((prompt) => prompt.includes(needle));
    if (found !== undefined) {
      return found;
    }
    // biome-ignore lint/performance/noAwaitInLoops: polling the stub's log.
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error(
    `the agent never got "${needle}":\n${prompts(bin).join("\n---\n")}`
  );
};

/** Before reloading a page whose live queries fell behind (loaded machine). */
const STALE_MS = 90_000;

/**
 * Runs `check` (given a timeout); if the page hasn't caught up by then,
 * reloads it once and checks again with the full step timeout.
 */
const settled = async (
  page: Page,
  what: string,
  check: (timeout: number) => Promise<void>
) => {
  try {
    await check(STALE_MS);
  } catch {
    process.stdout.write(`  DIAG: ${what}: not shown after 90s; reloading\n`);
    await page.reload();
    await check(STEP_TIMEOUT_MS);
  }
};

const send = async (composer: Locator, text: string) => {
  await composer.fill(text);
  await composer.press("Enter");
};

const checkQueue = async (
  check: QueueCheck,
  page: Page,
  threadUrl: string,
  shotsDir: string
) => {
  const { bin, out, step } = check;
  const shot = (name: string) => dualShot(page, out, name, shotsDir);
  await page.goto(`${threadUrl}?session=fixer`);
  const composer = page.getByRole("textbox", { name: COMPOSER });
  await composer.waitFor({ timeout: STEP_TIMEOUT_MS });
  if ((await page.getByRole("button", { name: TAKE_OVER }).count()) > 0) {
    throw new Error("the session view still offers Take over");
  }

  step("its tool calls fold into one group that shows the step in progress");
  const group = page.locator('[data-slot="step-group"]').first();
  await settled(page, "tool group", async (timeout) => {
    await group.getByText(RAN_COMMANDS).waitFor({ timeout });
  });
  // The step in progress, with its pulse, while the turn runs.
  await group.locator(".animate-pulse").waitFor({ timeout: STEP_TIMEOUT_MS });
  await shot("group-running");

  step("two messages mid-turn: queued, not interrupting; a third cancelled");
  await send(composer, QUEUED_ONE);
  await send(composer, QUEUED_TWO);
  await send(composer, QUEUED_DROP);
  const queued = page.locator('[data-slot="queued-message"]');
  await queued.nth(2).waitFor({ timeout: 30_000 });
  await queued
    .filter({ hasText: "QUEUED-DROP" })
    .getByRole("button", { name: "Cancel queued message" })
    .click();
  // Its text is back in the composer, to edit and send again.
  const deadline = Date.now() + 30_000;
  // biome-ignore lint/performance/noAwaitInLoops: polling the composer.
  while ((await composer.inputValue()) !== QUEUED_DROP) {
    if (Date.now() > deadline) {
      throw new Error("a cancelled message's text didn't come back");
    }
    await page.waitForTimeout(100);
  }
  await composer.fill("");
  await page.waitForFunction(
    () =>
      document.querySelectorAll('[data-slot="queued-message"]').length === 2,
    undefined,
    { timeout: 30_000 }
  );
  const notes = await queued.allInnerTexts();
  if (
    !(
      notes[0]?.includes("QUEUED-ONE") &&
      notes[1]?.includes("QUEUED-TWO") &&
      notes.every((note) => note.includes("sent when"))
    )
  ) {
    throw new Error(
      `queued messages aren't shown in order: ${notes.join(" | ")}`
    );
  }
  if (prompts(bin).some((prompt) => prompt.includes("QUEUED-"))) {
    throw new Error("a queued message reached the agent mid-turn");
  }
  await page.getByRole("button", { name: "Stop" }).waitFor();
  await shot("queued");

  step("at the turn's end both go in, in order, as its next turn");
  writeFileSync(join(bin, QUEUE_RELEASE), "");
  await page
    .getByText(FIRST_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  const delivered = await waitForPrompt(bin, "QUEUED-ONE");
  const one = delivered.indexOf(QUEUED_ONE);
  const two = delivered.indexOf(QUEUED_TWO);
  if (!(one >= 0 && two > one) || delivered.includes("QUEUED-DROP")) {
    throw new Error(`the agent's next turn got: ${delivered}`);
  }
  const firstTurn = prompts(bin).find((prompt) =>
    prompt.includes("STUB-TOOLS")
  );
  if (
    prompts(bin).indexOf(delivered) <= prompts(bin).indexOf(firstTurn ?? "")
  ) {
    throw new Error("the queued messages went in before the first turn");
  }
  await settled(page, "delivered", async (timeout) => {
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-slot="queued-message"]').length === 0,
      undefined,
      { timeout }
    );
    await page.getByText(FOLLOW_UP_REPLY).first().waitFor({ timeout });
  });
  await page.getByText(QUEUED_ONE).first().waitFor();
  await page.getByText(QUEUED_TWO).first().waitFor();
  await shot("delivered");

  step(
    `the first turn: ${TOOLS} tools then a message are one group + the message`
  );
  const firstGroup = page.locator('[data-slot="step-group"]').first();
  await firstGroup.getByText(RAN_COMMANDS).waitFor();
  await shot("group-collapsed");
  await firstGroup.getByRole("button").first().click();
  const rows = firstGroup.locator("ol > li");
  await rows.first().waitFor();
  if ((await rows.count()) !== TOOLS) {
    throw new Error(
      `the group holds ${await rows.count()} steps, not ${TOOLS}: ${(await rows.allInnerTexts()).join(" | ")}`
    );
  }
  await shot("group-expanded");
  await firstGroup.getByRole("button").first().click();

  step("a message to the idle agent resumes it at once");
  const stop = page.getByRole("button", { name: "Stop" });
  await settled(page, "idle", async (timeout) => {
    await composer.waitFor({ timeout });
    await stop.waitFor({ state: "detached", timeout });
  });
  await send(composer, IDLE_PING);
  await waitForPrompt(bin, "IDLE-PING");
  // It went straight in (the agent's next turn got it), shown as sent.
  await settled(page, "resumed", async (timeout) => {
    await page.getByText(IDLE_PING).first().waitFor({ timeout });
  });
  if ((await queued.count()) !== 0) {
    throw new Error("a message to the idle agent stayed queued");
  }
  await shot("idle-resumed");
};

export const runSessionQueueChecks = async (check: QueueCheck) => {
  const shotsDir =
    process.env.E2E_QUEUE_SHOTS || join(check.out, "session-queue");
  mkdirSync(shotsDir, { recursive: true });
  check.step("session view: a slow task to talk to while it works");
  const threadUrl = await check.newThread(QUEUE_ASK);
  const page = await openFilesWindow(check.browser, check.openUrl);
  try {
    await checkQueue(check, page, threadUrl, shotsDir);
  } catch (error) {
    await page.screenshot({ path: join(check.out, "queue-failure.png") });
    writeFileSync(join(check.out, "queue-failure.html"), await page.content());
    throw error;
  } finally {
    await page.close();
  }
};
