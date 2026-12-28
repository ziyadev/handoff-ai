/**
 * Agents ask with a form (run.ts). In a 2x dark window:
 * - Home chat: the shop owner writes SHOP_ASK; Handoff asks a 3-question
 *   form (fake-llm.ts SHOP_QUESTIONS) that docks above the composer. The
 *   owner answers with the keyboard (types the shop, 2 picks French, picks
 *   two channels, Enter sends); the card in the chat settles to a summary
 *   of the answers, and Handoff says back what it heard (shopDoneReply:
 *   the agent got the "Q: … A: …" text and the JSON).
 * - A task asks a 2-question form: one Inbox row for the form; its dialog
 *   answers it (the optional discount skipped) and the lead goes on.
 * Screenshots (dark, 2x) in E2E_ASK_SHOTS, else OUT/ask-forms.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
import {
  FORM_TASK_ASK,
  FORM_TASK_DONE,
  FORM_TASK_INTRO,
  SHOP_ASK,
  SHOP_INTRO,
  shopDoneReply,
} from "./fake-llm.ts";
import { newWindow } from "./lib/windows.ts";

const WINDOW = { width: 1400, height: 900 };
const STEP_TIMEOUT_MS = 120_000;
const UI_TIMEOUT_MS = 30_000;
const SETTLE_MS = 600;
const SHOP = "Tech Corner, Lyon";
const FORM = "[data-ask-form]";
const SHOP_FORM_LABEL = /asks 3 questions/u;
const TASK_FORM_LABEL = /asks 2 questions/u;
const ANSWER_TWO = /Answer 2 questions/u;

interface AskFormsInput {
  browser: Browser;
  /** Hands a task off from /threads/new (on the main page). */
  newThread: (text: string) => Promise<void>;
  openUrl: string;
  out: string;
  page: Page;
  step: (text: string) => void;
  web: string;
}

const settle = (view: Page) => view.waitForTimeout(SETTLE_MS);

/** The shop owner's Home chat: the docked form, answered by keyboard. */
const chatForm = async (input: AskFormsInput, view: Page, shots: string) => {
  const { step, web } = input;
  step("Home chat: Handoff asks the shop owner a 3-question form");
  await view.goto(`${web}/dashboard`);
  const message = view.getByLabel("Message Handoff");
  await message.fill(SHOP_ASK);
  await message.press("Enter");
  await view.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  const form = view.locator(FORM);
  await form.waitFor({ timeout: STEP_TIMEOUT_MS });
  if (!SHOP_FORM_LABEL.test((await form.getAttribute("aria-label")) ?? "")) {
    throw new Error("the docked form doesn't say it asks 3 questions");
  }
  // The card in the chat names the questions.
  const card = view.locator('[data-ask-card="open"]');
  await card.getByText(SHOP_INTRO).waitFor({ timeout: UI_TIMEOUT_MS });
  await settle(view);
  await view.screenshot({ path: join(shots, "01-home-chat-form.png") });

  step("the owner answers: types, picks with number keys, Enter goes on");
  await form.getByLabel("What's your shop called").fill(SHOP);
  await view.keyboard.press("Enter");
  await form
    .getByText("Which language should your posts and ads be in?")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await form.focus();
  // "2" picks French, and a single pick moves on by itself.
  await view.keyboard.press("2");
  await form
    .getByText("Where do you want to reach customers?")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await view.keyboard.press("1");
  await view.keyboard.press("3");
  await settle(view);
  await view.screenshot({ path: join(shots, "02-home-chat-mid-answer.png") });

  // Back keeps the answer given.
  await form.getByRole("button", { name: "Back" }).click();
  await form
    .getByRole("button", { name: "French", pressed: true })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await form.getByRole("button", { name: "Next" }).click();
  await form.focus();
  await view.keyboard.press("Enter");

  step("sent: the card settles to the answers, and Handoff heard them");
  await form.waitFor({ state: "detached", timeout: STEP_TIMEOUT_MS });
  const settled = view.locator('[data-ask-card="settled"]');
  await settled.getByText(SHOP).waitFor({ timeout: UI_TIMEOUT_MS });
  await settled
    .getByText("Instagram, WhatsApp")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await view
    .getByText(shopDoneReply([SHOP, "French", "Instagram, WhatsApp"]))
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await settle(view);
  await view.screenshot({ path: join(shots, "03-home-chat-answered.png") });
};

/** A task's form: one Inbox row, answered from its dialog. */
const inboxForm = async (input: AskFormsInput, view: Page, shots: string) => {
  const { newThread, page, step, web } = input;
  step("a task asks a 2-question form: one Inbox row for it");
  await newThread(`${FORM_TASK_ASK}.`);
  const taskUrl = page.url();
  await page.locator(FORM).waitFor({ timeout: STEP_TIMEOUT_MS });
  await view.goto(`${web}/inbox`);
  const rows = view.getByText(FORM_TASK_INTRO);
  await rows.first().waitFor({ timeout: UI_TIMEOUT_MS });
  await rows.first().click();
  const answer = view.getByRole("button", { name: ANSWER_TWO });
  await answer.first().waitFor({ timeout: UI_TIMEOUT_MS });
  await settle(view);
  await view.screenshot({ path: join(shots, "04-inbox-row.png") });

  step("its dialog answers it: 1 picks, the optional discount left empty");
  await answer.first().click();
  const dialog = view.getByRole("dialog");
  const form = dialog.locator(FORM);
  await form.waitFor({ timeout: UI_TIMEOUT_MS });
  if (!TASK_FORM_LABEL.test((await form.getAttribute("aria-label")) ?? "")) {
    throw new Error("the Inbox dialog doesn't hold the 2-question form");
  }
  await view.keyboard.press("1");
  await form
    .getByText("How big is the discount, in percent?")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await settle(view);
  await view.screenshot({ path: join(shots, "05-inbox-dialog.png") });
  await form.getByRole("button", { name: "Send answers" }).click();
  await dialog.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });

  step("the lead got the answers and went on");
  await page.goto(taskUrl);
  await page
    .getByText(`${FORM_TASK_DONE} (All customers · (skipped))`)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
};

export const runAskFormChecks = async (input: AskFormsInput) => {
  const shots = process.env.E2E_ASK_SHOTS || join(input.out, "ask-forms");
  mkdirSync(shots, { recursive: true });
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
    await chatForm(input, view, shots);
    await inboxForm(input, view, shots);
  } catch (error) {
    await view.screenshot({ path: join(input.out, "ask-forms-failure.png") });
    throw error;
  } finally {
    await view.close();
  }
};
