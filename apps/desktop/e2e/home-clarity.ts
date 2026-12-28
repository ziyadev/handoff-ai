/**
 * Home chat clarity, end to end (home-clarity-llm.ts): a shop owner asks
 * "make me a marketing team and get it started" and for a tracker. The chat
 * must read at a glance:
 * - a first reply of two short lines, no plan; the team task creates the
 *   team (each change OK'd in the Inbox) and stops: its card shows "Your
 *   Marketing team" (each agent, what it does, Open) and first jobs to
 *   click, and one click asks for that job in the chat;
 * - one living card per task (title, a Working / Needs you / Ready for you
 *   pill, one Next line with one button), never a pile of messages;
 * - no raw worker report or task text in Home (cell refs, formulas,
 *   commands, the worker's findings), and no setup question (Handoff
 *   refuses to ask the owner about a missing tool);
 * - the team on each card (avatars that open the agent's peek), and the
 *   tracker's result as a file chip that opens in the viewer;
 * - "Where are we?" pinned on top, built from the cards;
 * - in the task, the report's details folded under "Details · How it was
 *   checked".
 *
 * Run: `bun apps/desktop/e2e/home-clarity.ts` (after build:resources), with
 * E2E_OUT for the data and screenshots (`clarity-*.png`, dark, 2x).
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import {
  CHAT_REPLY,
  FIRST_JOB_REPLY,
  FIRST_JOBS,
  INFRA_QUESTION,
  MARKETING_TITLE,
  RAW_ANSWER,
  RAW_WORDS,
  SHOP_ASK,
  startHomeClarityLlm,
  TEAM_AGENTS,
  TEAM_NAME,
  TRACKER_TITLE,
} from "./home-clarity-llm.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, WEB } from "./lib/host.ts";

const OUT = process.env.E2E_OUT ?? join(process.cwd(), "e2e-out-clarity");
mkdirSync(OUT, { recursive: true });
const FAKE_LLM_PORT = 14_997;
const ROLE = "fixer";
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 30_000;
const SETTLE_MS = 600;
const WINDOW = { width: 1280, height: 860 };
const HOST_TIMEOUT_MS = 240_000;
const APPROVALS_MAX = 8;
const APPROVE_PAUSE_MS = 4000;
/** An approval's yes, in plain words ("Yes, create the team", "Yes, add it"). */
const APPROVE = /^Yes, /u;
/** The chat's first answer to "make me a team": short, no plan. */
const FIRST_REPLY_MAX = 200;
const CLAUDE_CODE = /^Your Claude account/u;
const WHERE_ARE_WE = /Where are we/u;
const OPEN_TASK = /^Open HND-/u;
const DETAILS = /^Details · How it was checked/u;

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);

const expect = (ok: boolean, what: string) => {
  if (!ok) {
    throw new Error(what);
  }
  process.stdout.write(`  ✓ ${what}\n`);
};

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
  await nameField.fill("Ziyad");
  await page.getByLabel("Email").fill("owner@example.com");
  await nameField.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByRole("button", { name: "Skip" }).click();
  const claude = page.getByRole("button", { name: CLAUDE_CODE });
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

/** The chat's visible text, cards excluded (what the messages say). */
const messagesText = (page: Page) =>
  page.evaluate(() => {
    const rows = [...document.querySelectorAll("li.timeline-row")];
    return rows
      .map((row) => {
        const copy = row.cloneNode(true) as HTMLElement;
        for (const card of copy.querySelectorAll("[data-task-card]")) {
          card.remove();
        }
        return copy.textContent ?? "";
      })
      .join("\n");
  });

/** Everything Home shows: messages, cards and the summary. */
const homeText = (page: Page) =>
  // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is the point.
  page.evaluate(() => document.body.innerText);

const card = (page: Page, title: string) =>
  page.locator("[data-task-card]").filter({ hasText: title });

const homeChecks = async (page: Page) => {
  const marketing = card(page, MARKETING_TITLE);
  const tracker = card(page, TRACKER_TITLE);

  step("each task is one card: the new team waits for the owner's OK");
  await marketing
    .locator("[data-card-status='needs-you']")
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await marketing
    .getByRole("link", { name: "Review" })
    .waitFor({ timeout: UI_TIMEOUT_MS });

  step("the tracker is ready, with its file to open");
  await tracker
    .locator("[data-card-status='ready']")
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await tracker
    .getByRole("button", { name: "Open file" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.waitForTimeout(SETTLE_MS);

  expect(
    (await page.locator("[data-task-card]").count()) === 2,
    "two tasks, two cards (no duplicates in the flow)"
  );
  const nexts = await Promise.all(
    [marketing, tracker].map(async (each) =>
      ((await each.locator("[data-card-next]").textContent()) ?? "").trim()
    )
  );
  for (const next of nexts) {
    expect(next.length > "Next: ".length, `a Next line: "${next}"`);
  }
  const shown = await homeText(page);
  for (const word of RAW_WORDS) {
    expect(!shown.includes(word), `Home never shows "${word}"`);
  }
  expect(
    !shown.includes(INFRA_QUESTION),
    "the setup question never reached the owner"
  );
  const messages = await messagesText(page);
  expect(
    !messages.includes(RAW_ANSWER.slice(0, 30)),
    "the task's raw answer stays in the task"
  );
  const lines = messages
    .split("\n")
    .filter((line) => line.includes(TRACKER_TITLE)).length;
  expect(lines <= 1, `at most one chat line about the tracker (${lines})`);
  expect(
    (await tracker.locator("[data-card-member]").count()) > 0,
    "the tracker's card shows its team (avatars that open a peek)"
  );
};

/** Approves the marketing lead's workspace changes, one by one, in the Inbox. */
const approveTeam = async (page: Page) => {
  const chatUrl = page.url();
  let approved = 0;
  for (let round = 0; round < APPROVALS_MAX; round += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one approval after the other.
    await page.goto(`${WEB}/inbox`);
    const approve = page.getByRole("button", { name: APPROVE }).first();
    const shown = await approve
      .waitFor({ timeout: UI_TIMEOUT_MS })
      .then(() => true)
      .catch(() => false);
    if (shown) {
      await approve.click();
      approved += 1;
      await page.waitForTimeout(APPROVE_PAUSE_MS);
    }
    await page.goto(chatUrl);
    const ready = await card(page, MARKETING_TITLE)
      .locator("[data-card-status='ready']")
      .waitFor({ timeout: APPROVE_PAUSE_MS * 2 })
      .then(() => true)
      .catch(() => false);
    if (ready) {
      break;
    }
  }
  expect(approved > 0, `the owner OK'd the team in the Inbox (${approved})`);
};

const teamChecks = async (page: Page) => {
  const marketing = card(page, MARKETING_TITLE);
  step("the owner OKs the team: the card shows it, with first jobs, and stops");
  await approveTeam(page);
  await marketing
    .locator("[data-card-status='ready']")
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  const team = marketing.locator("[data-card-new-team]");
  await team.waitFor({ timeout: UI_TIMEOUT_MS });
  for (const agent of TEAM_AGENTS) {
    // biome-ignore lint/performance/noAwaitInLoops: one agent after the other.
    await team.getByText(agent.name, { exact: true }).waitFor();
    await team.getByText(agent.purpose).waitFor();
    await team
      .getByRole("link", { name: `Open ${agent.name}` })
      .waitFor({ timeout: UI_TIMEOUT_MS });
  }
  const starters = (
    await marketing.locator("[data-card-starter]").allTextContents()
  ).map((text) => text.trim());
  expect(
    JSON.stringify(starters) === JSON.stringify(FIRST_JOBS),
    `first jobs to click: ${JSON.stringify(starters)}`
  );
  const messages = await messagesText(page);
  expect(
    messages.includes(TEAM_NAME) &&
      !messages.toLowerCase().includes("calendar"),
    "no long plan: the chat only says the team is ready"
  );
  await marketing.scrollIntoViewIfNeeded();
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(OUT, "clarity-team-card.png") });

  step("one click on a first job asks for it in the chat");
  await marketing.locator("[data-card-starter]").first().click();
  await page
    .getByText(FIRST_JOB_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  expect(true, "the first job went out and Handoff answered");
};

const expandedChecks = async (page: Page) => {
  const tracker = card(page, TRACKER_TITLE);
  step("a card opens to what's done, what you get and your team");
  await tracker.getByRole("button", { name: "More" }).click();
  const chip = tracker.locator("[data-card-file]").first();
  await chip.waitFor({ timeout: UI_TIMEOUT_MS });
  await tracker.getByText("Your team").waitFor({ timeout: UI_TIMEOUT_MS });
  await page.waitForTimeout(SETTLE_MS);
  await tracker.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(OUT, "clarity-card-expanded.png") });
  await chip.click();
  await page.locator("[data-file-viewer]").waitFor({ timeout: UI_TIMEOUT_MS });
  expect(true, "the file chip opens the file viewer");
  await page.keyboard.press("Escape");
  const member = tracker.locator("[data-card-member]").first();
  await member.click();
  await page.waitForURL((url) => url.searchParams.has("peek"), {
    timeout: UI_TIMEOUT_MS,
  });
  expect(true, `an avatar opens the agent's peek (${page.url()})`);
  await page.goBack();
  await tracker.getByRole("button", { name: "Less" }).click();
};

const summaryChecks = async (page: Page) => {
  step('"Where are we?" sums the tasks up, from their cards');
  const summary = page.locator("[data-where-are-we]");
  await summary.waitFor({ timeout: UI_TIMEOUT_MS });
  const head = (await summary.textContent()) ?? "";
  expect(
    head.includes("2 tasks: 1 needs you, 1 is ready for you."),
    `the summary's headline: "${head}"`
  );
  await summary.getByRole("button", { name: WHERE_ARE_WE }).click();
  await summary
    .getByText(`${MARKETING_TITLE}`, { exact: false })
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(OUT, "clarity-where-are-we.png") });
  await summary.getByRole("button", { name: WHERE_ARE_WE }).click();
};

const taskChecks = async (page: Page) => {
  step("in the task, the report's details are folded away");
  const tracker = card(page, TRACKER_TITLE);
  const href = await tracker
    .getByRole("link", { name: OPEN_TASK })
    .getAttribute("href");
  await page.goto(new URL(href ?? "/", page.url()).toString());
  await page
    .getByRole("button", { name: DETAILS })
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const finding = page.getByText("Lead plus role agents");
  expect(
    (await finding.count()) === 0 || !(await finding.first().isVisible()),
    "the findings start folded"
  );
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(OUT, "clarity-task-details.png") });
};

const llm = startHomeClarityLlm({ port: FAKE_LLM_PORT, role: ROLE });
const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
step(`starting the host (data: ${dataDir})`);
const host = startHost(dataDir, hostEnvironment());
const browser = await chromium.launch();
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
    colorScheme: "dark",
  });
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });

  step("the owner asks for marketing and a tracker");
  const message = page.getByLabel("Message Handoff");
  await message.fill(SHOP_ASK);
  await message.press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  await page
    .getByText(CHAT_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  expect(
    CHAT_REPLY.length < FIRST_REPLY_MAX,
    "the first reply is two short lines, no plan"
  );

  await homeChecks(page);
  await page.screenshot({ path: join(OUT, "clarity-home-cards.png") });
  await summaryChecks(page);
  await expandedChecks(page);
  await teamChecks(page);
  await taskChecks(page);
  process.stdout.write(`\n  model calls: ${llm.calls.join(", ")}\n`);
  expect(
    llm.calls.filter((call) => call === "request_human").length === 1,
    "the setup question was tried once, refused, and never asked again"
  );
  step("home clarity: all checks passed");
  code = 0;
} catch (error) {
  process.stderr.write(`\n✗ ${error instanceof Error ? error.stack : error}\n`);
} finally {
  await browser.close().catch(() => undefined);
  host.process.kill("SIGTERM");
  await host.exited.catch(() => undefined);
}
process.exit(code);
