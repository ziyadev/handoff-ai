/**
 * Home and badges tell the truth; search finds things (run.ts).
 *
 * A task's lead asks a yes/no question (request_human, fake-llm.ts
 * NEEDS_YOU_*). Then, in a 2x dark window: the command palette finds the
 * task by a word only said in it (with the matching line) and finds an
 * agent by name; Home's "Needs you" lists the question with Approve /
 * Decline while the Inbox badge counts it, even once read; answering on
 * Home clears both and the lead goes on; nobody idle is listed as working;
 * Tasks > Results lists the files agents made and opens them.
 *
 * Screenshots: `truth-*.png` in E2E_OUT.
 */
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
import {
  NEEDS_YOU_ASK,
  NEEDS_YOU_DONE,
  NEEDS_YOU_QUESTION,
} from "./fake-llm.ts";
import { newWindow } from "./lib/windows.ts";

const WINDOW = { width: 1400, height: 900 };
const STEP_TIMEOUT_MS = 120_000;
const UI_TIMEOUT_MS = 30_000;
const SETTLE_MS = 500;
/** Only said in the question, never in the task's title. */
const SAID_WORD = "Marisol";
const RESULT_NAMES = ["preview.png", "clip.mp4", "notes.md"];
const INBOX_ROW = /^Inbox/u;
const PALETTE_INPUT = /^Find a task/u;
const TEAM_HEADING = /^Team$/u;
const APPROVE = /Approve/u;

interface HomeTruthInput {
  browser: Browser;
  /** Hands a task off from /threads/new and waits for its page. */
  newThread: (text: string) => Promise<void>;
  openUrl: string;
  out: string;
  page: Page;
  step: (text: string) => void;
  web: string;
}

/** Opens the command palette from the sidebar's Search button. */
const openPalette = async (page: Page) => {
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page
    .getByPlaceholder(PALETTE_INPUT)
    .waitFor({ timeout: UI_TIMEOUT_MS });
};

/** The palette finds a task by what was said in it, and an agent by name. */
const paletteChecks = async (input: HomeTruthInput, view: Page) => {
  const { out, step, web } = input;
  step("search: the palette finds a task by a word said in it, with the line");
  await view.goto(`${web}/dashboard`);
  await openPalette(view);
  await view.keyboard.type(SAID_WORD);
  const hit = view.getByRole("option").filter({ hasText: NEEDS_YOU_QUESTION });
  await hit.first().waitFor({ timeout: UI_TIMEOUT_MS });
  await view.waitForTimeout(SETTLE_MS);
  await view.screenshot({ path: join(out, "truth-search-said.png") });
  await view.keyboard.press("Escape");

  step("search: the palette finds an agent by its name");
  await openPalette(view);
  await view.keyboard.type("builder");
  const team = view.locator("[cmdk-group]").filter({
    has: view.locator("[cmdk-group-heading]", { hasText: TEAM_HEADING }),
  });
  await team
    .getByRole("option")
    .filter({ hasText: "Builder" })
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  if ((await view.getByText("Open session workspace").count()) > 0) {
    throw new Error("the palette still lists session workspaces");
  }
  await view.waitForTimeout(SETTLE_MS);
  await view.screenshot({ path: join(out, "truth-palette-agent.png") });
  await view.keyboard.press("Escape");
};

/** The Inbox row's text: "Inbox", then its badge ("1 thing needs you"). */
const inboxBadge = async (view: Page): Promise<string> =>
  (
    (await view.getByRole("link", { name: INBOX_ROW }).first().textContent()) ??
    ""
  )
    .replace("Inbox", "")
    .trim();

/** Home's "Needs you" and the Inbox badge are the same set; answer on Home. */
const homeChecks = async (input: HomeTruthInput, view: Page) => {
  const { out, step, web } = input;
  step("Home: the question is in Needs you, and the Inbox badge counts it");
  await view.goto(`${web}/dashboard`);
  const needs = view.getByRole("region", { name: "Needs you" });
  await needs
    .getByText(NEEDS_YOU_QUESTION)
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  const badge = await inboxBadge(view);
  if (badge !== "1 thing needs you") {
    throw new Error(`the Inbox badge says "${badge}", not 1 thing needs you`);
  }
  // Nobody idle is "working": the earlier tasks' agents are all done.
  const working = view.getByRole("region", { name: "Working now" });
  if ((await working.count()) > 0) {
    await working
      .getByText("No agent is working")
      .waitFor({ timeout: STEP_TIMEOUT_MS });
  }
  await needs.scrollIntoViewIfNeeded();
  await view.waitForTimeout(SETTLE_MS);
  await view.screenshot({ path: join(out, "truth-home-needs-you.png") });

  step("Home: reading it (the Inbox row) doesn't answer it");
  await view.goto(`${web}/inbox`);
  await view
    .getByRole("button", { name: APPROVE })
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await view.waitForTimeout(SETTLE_MS);
  await view.screenshot({ path: join(out, "truth-inbox-choices.png") });
  await view.goto(`${web}/dashboard`);
  await needs.getByText(NEEDS_YOU_QUESTION).waitFor({ timeout: UI_TIMEOUT_MS });

  step("Home: Approve answers it in place; the lead goes on");
  await needs.getByRole("button", { name: "Approve" }).first().click();
  await needs
    .getByText(NEEDS_YOU_QUESTION)
    .waitFor({ state: "detached", timeout: STEP_TIMEOUT_MS });
  await view.waitForTimeout(SETTLE_MS);
  const after = await inboxBadge(view);
  if (after.includes("needs you")) {
    throw new Error(`the Inbox badge still says "${after}" once answered`);
  }
  await view.screenshot({ path: join(out, "truth-home-answered.png") });
};

/** Tasks > Results: every file agents made, opened in the viewer. */
const resultsChecks = async (input: HomeTruthInput, view: Page) => {
  const { out, step, web } = input;
  step("Results: the files agents made, with their task and agent");
  await view.goto(`${web}/threads?tab=results`);
  const list = view.getByRole("list", { name: "Results" });
  for (const name of RESULT_NAMES) {
    // biome-ignore lint/performance/noAwaitInLoops: one file after the other.
    await list
      .getByRole("button", { name: `Open ${name}` })
      .first()
      .waitFor({ timeout: UI_TIMEOUT_MS });
  }
  await view.waitForTimeout(SETTLE_MS);
  await view.screenshot({ path: join(out, "truth-results.png") });
  await list.getByRole("button", { name: "Open preview.png" }).first().click();
  await view.locator("[data-file-viewer]").waitFor({ timeout: UI_TIMEOUT_MS });
  await view.keyboard.press("Escape");
};

export const runHomeTruthChecks = async (input: HomeTruthInput) => {
  const { newThread, page, step } = input;
  step("a task asks a yes/no question (request_human)");
  await newThread(`${NEEDS_YOU_ASK}.`);
  const card = page.getByRole("region", { name: "Needs your input" });
  await card.getByText(NEEDS_YOU_QUESTION).waitFor({
    timeout: STEP_TIMEOUT_MS,
  });
  // No choices given: a yes/no question gets Approve / Decline.
  await card
    .getByRole("button", { name: "Decline" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const taskUrl = page.url();

  const view = await newWindow(input.browser, {
    viewport: WINDOW,
    deviceScaleFactor: 2,
    colorScheme: "dark",
  });
  try {
    await view.goto(input.openUrl);
    await view.waitForURL((url) => url.pathname === "/dashboard", {
      timeout: STEP_TIMEOUT_MS,
    });
    await paletteChecks(input, view);
    await homeChecks(input, view);
    await resultsChecks(input, view);
  } finally {
    await view.close();
  }

  step("the lead heard the answer and went on");
  await page.goto(taskUrl);
  await page
    .getByText(NEEDS_YOU_DONE)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
};
