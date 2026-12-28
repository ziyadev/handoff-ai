/**
 * The business manager (run.ts, last: it changes who new chats talk to).
 * In a 2x dark window:
 * - Home: the owner types BUSINESS_SAY and gets the offer "Create a manager
 *   for your business"; sent, the running chat offers it too. One click
 *   makes "Riyadh Shop Manager", and the chat talks to it from then on.
 * - The owner asks for a summer sale. The manager starts a task, asks once
 *   to add a Marketing team under it (the approval card), hands Marketing
 *   the posters; Marketing gives them to its Poster Designer. The task's
 *   agents panel shows the breadcrumbs, the manager reports in plain words.
 * - The Team page shows the org chart: manager → Marketing → its agent.
 * Screenshots (dark, 2x) in E2E_MANAGER_SHOTS, else OUT/business-manager.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
import {
  BUSINESS_SAY,
  DEPARTMENT_NAME,
  DEPARTMENT_ROLE,
  MANAGER_ASK,
  MANAGER_CHAT_REPLY,
  MANAGER_NAME,
  MANAGER_REPORT,
  MANAGER_TASK_TITLE,
} from "./fake-llm.ts";
import { newWindow } from "./lib/windows.ts";

const WINDOW = { width: 1400, height: 900 };
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 30_000;
const SETTLE_MS = 700;
const APPROVAL_QUESTION = `Add a ${DEPARTMENT_NAME} team under ${MANAGER_NAME}?`;

interface BusinessManagerInput {
  browser: Browser;
  openUrl: string;
  out: string;
  step: (text: string) => void;
  web: string;
}

const settle = (view: Page) => view.waitForTimeout(SETTLE_MS);

/**
 * Home: typing the business offers a manager; so does the running chat
 * once it's sent. The chat hands over to the manager, which starts the work.
 */
const homeOffer = async (
  input: BusinessManagerInput,
  view: Page,
  shots: string
) => {
  const { step, web } = input;
  step("Home: describing the business offers a manager for it");
  await view.goto(`${web}/dashboard`);
  const message = view.getByLabel("Message Handoff");
  await message.fill(BUSINESS_SAY);
  const offer = view.getByRole("region", {
    name: "Create a manager for your business",
  });
  await offer.waitFor({ timeout: UI_TIMEOUT_MS });
  await settle(view);
  await view.screenshot({ path: join(shots, "01-home-manager-offer.png") });

  step("sent anyway: the running chat offers the manager too");
  await message.press("Enter");
  await view.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  await offer.waitFor({ timeout: STEP_TIMEOUT_MS });
  await settle(view);
  await view.screenshot({ path: join(shots, "02-chat-manager-offer.png") });
  await offer.getByRole("button", { name: `Create ${MANAGER_NAME}` }).click();
  await offer.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  await view
    .getByRole("button", {
      name: `Talking to ${MANAGER_NAME}. Change who you talk to`,
    })
    .waitFor({ timeout: UI_TIMEOUT_MS });

  step("the owner just talks to the manager; it starts the work");
  await message.fill(MANAGER_ASK);
  await message.press("Enter");
  await view
    .getByText(MANAGER_CHAT_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await settle(view);
  await view.screenshot({ path: join(shots, "03-home-chat-manager.png") });
};

/** The task: one approval adds Marketing; breadcrumbs; the plain report. */
const managerTask = async (
  input: BusinessManagerInput,
  view: Page,
  shots: string
) => {
  const { step, web } = input;
  step("the manager's task asks once to add a Marketing team under it");
  await view.goto(`${web}/threads`);
  const row = view
    .locator('main a[href^="/threads/hnd-"]')
    .filter({ hasText: MANAGER_TASK_TITLE })
    .first();
  await row.waitFor({ timeout: STEP_TIMEOUT_MS });
  await row.click();
  const card = view.getByLabel(APPROVAL_QUESTION).first();
  await card.waitFor({ timeout: STEP_TIMEOUT_MS });
  await card.scrollIntoViewIfNeeded();
  await settle(view);
  await view.screenshot({
    path: join(shots, "04-add-department-approval.png"),
  });
  await card.getByRole("button", { name: "Yes, add it" }).click();

  step("Marketing takes the posters to its designer: breadcrumbs show who");
  const trail = view.getByRole("list", { name: "Who handed work to whom" });
  await trail
    .getByRole("button", { name: DEPARTMENT_ROLE })
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await trail
    .getByRole("button", { name: MANAGER_NAME })
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await settle(view);
  await view.screenshot({ path: join(shots, "05-task-breadcrumbs.png") });

  step("the manager reports up in plain words");
  await view
    .getByText(MANAGER_REPORT)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await settle(view);
  await view.screenshot({ path: join(shots, "06-task-manager-report.png") });
};

/** The Team page: manager → Marketing → Poster Designer. */
const orgChart = async (
  input: BusinessManagerInput,
  view: Page,
  shots: string
) => {
  const { step, web } = input;
  step("the Team page shows the org chart under the manager");
  await view.goto(`${web}/teams`);
  const chart = view.getByRole("region", { name: "Your business" });
  await chart.waitFor({ timeout: UI_TIMEOUT_MS });
  await chart
    .getByText(MANAGER_NAME)
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await chart
    .getByText(DEPARTMENT_NAME, { exact: true })
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await chart
    .getByText(DEPARTMENT_ROLE)
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await settle(view);
  await chart.screenshot({ path: join(shots, "07-team-org-chart.png") });
  await view.screenshot({ path: join(shots, "08-team-page.png") });
  // A name opens its peek, like everywhere else.
  await chart.getByRole("link", { name: DEPARTMENT_NAME }).first().click();
  await view.waitForURL((url) => url.search.includes("peek=team"), {
    timeout: UI_TIMEOUT_MS,
  });
  // Collapsing the manager hides its departments.
  await chart.getByRole("button", { name: `Collapse ${MANAGER_NAME}` }).click();
  await chart
    .getByRole("button", { name: `Expand ${MANAGER_NAME}` })
    .waitFor({ timeout: UI_TIMEOUT_MS });
};

export const runBusinessManagerChecks = async (input: BusinessManagerInput) => {
  const shots =
    process.env.E2E_MANAGER_SHOTS || join(input.out, "business-manager");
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
    await homeOffer(input, view, shots);
    await managerTask(input, view, shots);
    await orgChart(input, view, shots);
  } catch (error) {
    await view.screenshot({
      path: join(input.out, "business-manager-failure.png"),
    });
    throw error;
  } finally {
    await view.close();
  }
};
