/**
 * Desktop e2e for agents handing work to each other (handoff_to_agent,
 * packages/backend/convex/agentHandoffs.ts): the built host on a fake
 * computer and a scripted orchestrator model (below). Two teams that take
 * hand-offs, Sales and Ops, are seeded (devSeed.handoffTeams).
 *
 * 1. Hand off and come back: Sales gets "Confirm order #12" and hands
 *    "Ship order #12" to Ops, waiting for the result. A task opens for Ops;
 *    the Sales task's Hand-offs section shows "Sales → Ops: Ship order #12"
 *    Working, live. Ops reports a tracking number; the hand-off turns Done
 *    with the result on both tasks, and Sales is woken with it and finishes
 *    its own report quoting the tracking number.
 * 2. A loop is blocked: on "Check stock for order #7", Ops tries to hand
 *    the work back to Sales and is refused ("makes a loop"); nothing opens,
 *    Ops reports instead and Sales gets that result.
 * 3. Cancelled stops the chain: on "Confirm order #30", Sales hands
 *    "Ship order #30" to Ops; while Ops works, the person moves the Sales
 *    task to Cancelled ("Stop agents and move to Cancelled"). The Ops task
 *    it opened is cancelled too and the hand-off shows Cancelled, instead
 *    of Ops working on for a task nobody wants. The hand-off cards in both
 *    conversations say Cancelled too (read live, not as they were posted),
 *    never Working.
 * Screenshots (light, 2x) in E2E_SHOTS: handoff-working.png, handoff-done.png,
 * handoff-cancelled.png, handoff-cancelled-ops.png,
 * handoff-cancelled-ops-card.png.
 *
 * Run: bun apps/desktop/e2e/agent-handoff.ts (after `bun run build:resources`).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { runFunction, setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, tableRows, WEB } from "./lib/host.ts";
import type { ChatMessage, ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  calledTools,
  conversationText,
  messageText,
  serveChatCompletions,
  stepName,
  stepResponse,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_996;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const SETTLE_MS = 700;
const WINDOW = { width: 1400, height: 900 };

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-agents-"));
const SHOTS = process.env.E2E_SHOTS ?? join(OUT, "shots");
mkdirSync(SHOTS, { recursive: true });
const CLI_SOURCE = process.env.E2E_CLI ?? "path";

const step = (text: string) => {
  process.stdout.write(`\n▶ ${text}\n`);
};
const failures: string[] = [];
const check = (ok: boolean, what: string) => {
  process.stdout.write(`  ${ok ? "ok" : "✗"}: ${what}\n`);
  if (!ok) {
    failures.push(what);
  }
};

// ---- the orchestrators ---------------------------------------------------------
const ORDER_MARK = "ORDER-12";
const SHIP_MARK = "SHIP-12";
const CYCLE_MARK = "CYCLE-7";
const STOCK_MARK = "STOCK-7";
const SHIP_TASK = "Ship order #12";
const STOCK_TASK = "Check stock for order #7";
const TRACKING = "RX-12345";
const TRACKING_SEEN = /RX-\d+/u;
const SALES_DONE = `Order #12 is confirmed and shipped (tracking ${TRACKING}).`;
const SALES_STOCK_DONE = "Order #7 is confirmed; Ops checked the stock.";
const OPS_SHIPPED = `Shipped order #12: tracking ${TRACKING}.`;
const OPS_STOCK = "Stock for order #7 is fine: 4 left.";
const LEAD_DONE = "All set: the team finished this.";
const LOOP_TEXT = "makes a loop";
const CANCEL_MARK = "ORDER-30";
const CANCEL_SHIP_MARK = "SHIP-30";
const CANCEL_TASK = "Ship order #30";
const STATUS_BUTTON = /^Status: .*Change status$/u;
const CANCELLED_ITEM = /Cancelled/u;
const HANDOFF_CARD_LABEL = /Hand-off/u;

/** Ops's first step waits here, so the chain can be seen Working. */
let releaseOps: () => void = () => undefined;
const opsGate = new Promise<void>((resolve) => {
  releaseOps = resolve;
});
/** Ops's work on order #30 waits here until the test lets it go. */
let releaseCancelled: () => void = () => undefined;
const cancelledGate = new Promise<void>((resolve) => {
  releaseCancelled = resolve;
});
/** Tool results the model saw that refused a loop. */
const loopRefusals: string[] = [];

const isSpecialist = (request: ChatRequest) => {
  const system = request.messages.find((message) => message.role === "system");
  return (system ? messageText(system) : "").includes(
    "You are a specialist orchestrator"
  );
};

const toolResults = (messages: ChatMessage[]) =>
  messages.filter((message) => message.role === "tool").map(messageText);

/** Ops: report the shipping; on the stock task, first try to hand it back. */
const opsScript = async (request: ChatRequest, asked: string) => {
  const all = calledTools(request.messages);
  const stock = asked.includes(STOCK_MARK);
  if (asked.includes(CANCEL_SHIP_MARK) && all.length === 0) {
    await cancelledGate;
  } else if (!stock && all.length === 0) {
    await opsGate;
  }
  if (stock && !all.includes("handoff_to_agent")) {
    return toolCall("handoff_to_agent", {
      agent: "sales",
      task: "Ask Sales about the stock",
      context: "Order #7 stock question.",
      expectedResult: "The stock count.",
      wait: true,
    });
  }
  if (stock) {
    for (const result of toolResults(request.messages)) {
      if (result.includes(LOOP_TEXT) && !loopRefusals.includes(result)) {
        loopRefusals.push(result);
      }
    }
  }
  if (!all.includes("report")) {
    const summary = stock ? OPS_STOCK : OPS_SHIPPED;
    return toolCall("report", {
      verdict: "clear",
      summary,
      findings: [],
      forPerson: summary,
      kind: "done",
      ready: true,
    });
  }
  return toolCall("wait", { on: "person", reason: "nothing left" });
};

/** Sales: hand the shipping (or stock check) to Ops, wait, report with its result. */
const salesScript = (request: ChatRequest, asked: string): Step => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  const cycle = asked.includes(CYCLE_MARK);
  if (asked.includes(CANCEL_MARK) && !all.includes("handoff_to_agent")) {
    return toolCall("handoff_to_agent", {
      agent: "ops",
      task: CANCEL_TASK,
      context: `${CANCEL_SHIP_MARK}: one phone case to Omar, 3 Palm Street, Jeddah.`,
      expectedResult: "The tracking number.",
      wait: true,
    });
  }
  if (!all.includes("handoff_to_agent")) {
    return toolCall("handoff_to_agent", {
      agent: "ops",
      task: cycle ? STOCK_TASK : SHIP_TASK,
      context: cycle
        ? `${STOCK_MARK}: order #7, one charger. Check we have it.`
        : `${SHIP_MARK}: two black phone cases to Dana Lee, 12 King Road, Riyadh.`,
      expectedResult: cycle ? "How many are in stock." : "The tracking number.",
      wait: true,
    });
  }
  if (turn.includes("handoff_to_agent")) {
    return toolCall("wait", { on: "handoff", reason: "Ops's result" });
  }
  if (!all.includes("report")) {
    // The result came back in the wake: quote it.
    const tracking = TRACKING_SEEN.exec(asked)?.[0];
    const summary = cycle
      ? SALES_STOCK_DONE
      : `Order #12 is confirmed and shipped (tracking ${tracking ?? "unknown"}).`;
    return toolCall("report", {
      verdict: "clear",
      summary,
      findings: [],
      forPerson: summary,
      kind: "done",
      ready: true,
    });
  }
  return toolCall("wait", { on: "person", reason: "nothing left" });
};

const nextCall = async (request: ChatRequest): Promise<Step> => {
  const asked = conversationText(request.messages);
  if (!isSpecialist(request)) {
    // A task's lead: woken with its team's report.
    if (!calledTools(request.messages).includes("post_message")) {
      return toolCall("post_message", { text: LEAD_DONE });
    }
    return toolCall("wait", { on: "person", reason: "your next ask" });
  }
  if (
    (asked.includes(SHIP_MARK) ||
      asked.includes(STOCK_MARK) ||
      asked.includes(CANCEL_SHIP_MARK)) &&
    !(
      asked.includes(ORDER_MARK) ||
      asked.includes(CYCLE_MARK) ||
      asked.includes(CANCEL_MARK)
    )
  ) {
    return await opsScript(request, asked);
  }
  return salesScript(request, asked);
};

const calls: string[] = [];
const llm = serveChatCompletions(FAKE_LLM_PORT, async (request, signal) => {
  const next = await nextCall(request);
  calls.push(stepName(next));
  return stepResponse(request, next, signal);
});

// ---- host --------------------------------------------------------------------
const { dataDir, hostEnvironment } = makeFakeComputer(OUT, CLI_SOURCE);
const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);

const finishOnboarding = async (page: Page) => {
  await page.waitForURL(
    (url) => url.pathname === "/onboarding" || url.pathname === "/dashboard",
    { timeout: STEP_TIMEOUT_MS }
  );
  if (new URL(page.url()).pathname !== "/onboarding") {
    return;
  }
  await page
    .getByRole("heading", { name: "Welcome to Handoff" })
    .waitFor({ timeout: 30_000 });
  await page.keyboard.press("Enter");
  const name = page.getByLabel("Your name");
  await name.fill("Dana");
  await page.getByLabel("Email").fill("dana@example.com");
  await name.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Skip" }).click();
  await page
    .getByRole("button", { name: "Use Claude" })
    .click({ timeout: 60_000 });
  await page
    .getByRole("button", { name: "Open Handoff" })
    .click({ timeout: 30_000 });
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: 30_000,
  });
};

interface HandoffRow {
  chain: string[];
  fromThreadId: string;
  result?: { summary: string };
  status: string;
  task: string;
  toThreadId: string;
}

const waitFor = async <T>(
  what: string,
  read: () => Promise<T | undefined>,
  timeout = STEP_TIMEOUT_MS
): Promise<T> => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polled.
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`timed out waiting for ${what}`);
};

const handoffRows = async (adminKey: string) =>
  (await tableRows(adminKey, "agentHandoffs", 50)) as unknown as HandoffRow[];

const reportOf = async (adminKey: string, threadId: string, text: string) =>
  (await tableRows(adminKey, "threadActivities", 500)).find(
    (row) =>
      row.threadId === threadId &&
      row.type === "report" &&
      String(row.summary ?? "").includes(text)
  );

const chainSection = (page: Page) =>
  page.getByRole("region", { name: "Hand-offs" });

const settle = (page: Page) => page.waitForTimeout(SETTLE_MS);
/** The hand-off card in the conversation (timeline-cards.tsx HandoffCard). */
const handoffCard = (page: Page) =>
  page.locator("article").filter({ hasText: HANDOFF_CARD_LABEL }).first();
/** What the hand-off card's footer says once it reads `status`, else now. */
const cardSays = async (page: Page, status: string) => {
  const card = handoffCard(page);
  await card
    .locator(`[data-handoff-card-status="${status}"]`)
    .waitFor({ timeout: UI_TIMEOUT_MS })
    .catch(() => undefined);
  return (
    (await card
      .locator("[data-handoff-card-status]")
      .first()
      .getAttribute("data-handoff-card-status")
      .catch(() => null)) ?? "missing"
  );
};

// ---- 1. hand off and come back --------------------------------------------------
const handOffAndBack = async (
  page: Page,
  adminKey: string,
  seeded: { organizationId: string; userId: string }
) => {
  const task = (await runFunction(adminKey, "devSeed:teamTask", {
    ...seeded,
    team: "sales",
    title: "Confirm order #12",
    brief: `${ORDER_MARK}: the customer confirmed order #12 (two black phone cases). Get it shipped.`,
  })) as { key: string; threadId: string };
  const row = await waitFor("Sales's hand-off to Ops", async () =>
    (await handoffRows(adminKey)).find(
      (item) => item.fromThreadId === task.threadId
    )
  );
  check(row.task === SHIP_TASK, `Sales handed "${row.task}" to Ops`);
  check(row.status === "working", "the hand-off is working while Ops works");
  await page.goto(`${WEB}/threads/${task.key.toLowerCase()}`);
  const section = chainSection(page);
  await section.waitFor({ timeout: UI_TIMEOUT_MS });
  const line = section.locator('[data-handoff-status="working"]').first();
  await line.waitFor({ timeout: UI_TIMEOUT_MS });
  const text = (await line.textContent()) ?? "";
  check(
    text.includes("Sales") &&
      text.includes("Ops") &&
      text.includes(SHIP_TASK) &&
      text.includes("Working"),
    `the chain shows "Sales → Ops: ${SHIP_TASK}" Working: "${text}"`
  );
  await settle(page);
  await page.screenshot({ path: join(SHOTS, "handoff-working.png") });

  step("Ops ships it and reports; the result goes back to Sales");
  releaseOps();
  await section
    .locator('[data-handoff-status="done"]')
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  const done = (
    (await section
      .locator('[data-handoff-status="done"]')
      .first()
      .textContent()) ?? ""
  ).trim();
  check(
    done.includes("Done") && done.includes(TRACKING),
    `live: the chain turned Done with Ops's result: "${done}"`
  );
  const salesReport = await waitFor("Sales's own report", () =>
    reportOf(adminKey, task.threadId, TRACKING)
  );
  check(
    String(salesReport.summary) === SALES_DONE,
    `Sales got the result and continued: "${String(salesReport.summary)}"`
  );
  const settled = (await handoffRows(adminKey)).find(
    (item) => item.fromThreadId === task.threadId
  );
  check(
    settled?.status === "done" && settled.result?.summary === OPS_SHIPPED,
    `the hand-off is stored done with Ops's report (${settled?.status})`
  );
  await page
    .getByText(SALES_DONE)
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS })
    .catch(() => undefined);
  await settle(page);
  await page.screenshot({ path: join(SHOTS, "handoff-done.png") });
  // The Ops task shows the same chain, coming from Sales.
  const opsTask = (await tableRows(adminKey, "threads", 50)).find(
    (item) => item._id === settled?.toThreadId
  );
  await page.goto(`${WEB}/threads/hnd-${String(opsTask?.number ?? "")}`);
  const opsLine = chainSection(page)
    .locator('[data-handoff-status="done"]')
    .first();
  await opsLine.waitFor({ timeout: UI_TIMEOUT_MS });
  check(
    ((await opsLine.textContent()) ?? "").includes("Sales"),
    "the Ops task shows where its work came from"
  );
  await settle(page);
  await page.screenshot({ path: join(OUT, "handoff-ops-task.png") });
};

// ---- 2. a loop is blocked --------------------------------------------------------
const loopBlocked = async (
  adminKey: string,
  seeded: { organizationId: string; userId: string }
) => {
  const task = (await runFunction(adminKey, "devSeed:teamTask", {
    ...seeded,
    team: "sales",
    title: "Confirm order #7",
    brief: `${CYCLE_MARK}: the customer confirmed order #7 (one charger).`,
  })) as { key: string; threadId: string };
  const report = await waitFor("Sales's report on order #7", () =>
    reportOf(adminKey, task.threadId, SALES_STOCK_DONE)
  );
  check(report !== undefined, "Sales got Ops's result and reported");
  check(
    loopRefusals.some((text) => text.includes("Sales → Ops → Sales")),
    `Ops's hand-back was refused as a loop: "${loopRefusals[0]?.slice(0, 160) ?? "none"}"`
  );
  const rows = await handoffRows(adminKey);
  const stock = rows.find((item) => item.fromThreadId === task.threadId);
  check(
    stock?.status === "done" && stock.result?.summary === OPS_STOCK,
    "the stock hand-off finished with Ops's report"
  );
  check(
    !rows.some((item) => item.fromThreadId === stock?.toThreadId),
    "nothing was handed back from the Ops task"
  );
};

// ---- 3. cancelling stops the chain ------------------------------------------------
const threadStatus = async (adminKey: string, threadId: string) =>
  String(
    (await tableRows(adminKey, "threads", 100)).find(
      (item) => item._id === threadId
    )?.status ?? ""
  );

const cancelStopsChain = async (
  page: Page,
  adminKey: string,
  seeded: { organizationId: string; userId: string }
) => {
  const task = (await runFunction(adminKey, "devSeed:teamTask", {
    ...seeded,
    team: "sales",
    title: "Confirm order #30",
    brief: `${CANCEL_MARK}: the customer confirmed order #30 (one phone case). Get it shipped.`,
  })) as { key: string; threadId: string };
  const row = await waitFor("Sales's hand-off of order #30", async () =>
    (await handoffRows(adminKey)).find(
      (item) => item.fromThreadId === task.threadId
    )
  );
  check(row.status === "working", "Ops works on order #30");
  await page.goto(`${WEB}/threads/${task.key.toLowerCase()}`);
  await chainSection(page)
    .locator('[data-handoff-status="working"]')
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  step("the person cancels the Sales task while Ops works");
  await page.getByRole("button", { name: STATUS_BUTTON }).click();
  await page.getByRole("menuitem", { name: CANCELLED_ITEM }).click();
  const confirm = page.getByRole("button", {
    name: "Stop agents and move to Cancelled",
  });
  if (await confirm.isVisible({ timeout: 3000 }).catch(() => false)) {
    await confirm.click();
  }
  await waitFor(
    "the Sales task cancelled",
    async () =>
      (await threadStatus(adminKey, task.threadId)) === "cancelled"
        ? true
        : undefined,
    UI_TIMEOUT_MS
  );
  const opsStatus = await waitFor(
    "the Ops task to close",
    async () => {
      const status = await threadStatus(adminKey, row.toThreadId);
      return status === "cancelled" ? status : undefined;
    },
    UI_TIMEOUT_MS
  ).catch(async () => await threadStatus(adminKey, row.toThreadId));
  check(
    opsStatus === "cancelled",
    `the Ops task it handed work to is cancelled too (${opsStatus})`
  );
  const settled = (await handoffRows(adminKey)).find(
    (item) => item.fromThreadId === task.threadId
  );
  check(
    settled?.status === "cancelled",
    `the hand-off shows Cancelled (${settled?.status})`
  );
  await page
    .locator('[data-handoff-status="cancelled"]')
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS })
    .catch(() => undefined);
  const salesCard = await cardSays(page, "cancelled");
  check(
    salesCard === "cancelled",
    `the cancelled task's hand-off card says Cancelled (${salesCard})`
  );
  await settle(page);
  await page.screenshot({ path: join(SHOTS, "handoff-cancelled.png") });
  const opsTask = (await tableRows(adminKey, "threads", 100)).find(
    (item) => item._id === row.toThreadId
  );
  await page.goto(`${WEB}/threads/hnd-${String(opsTask?.number ?? "")}`);
  await page
    .getByRole("button", { name: STATUS_BUTTON })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const opsCard = await cardSays(page, "cancelled");
  const opsCardText =
    (await handoffCard(page)
      .locator("footer")
      .textContent()
      .catch(() => null)) ?? "";
  check(
    opsCard === "cancelled" &&
      opsCardText.includes("Cancelled") &&
      !opsCardText.includes("Working"),
    `the Ops task's hand-off card says Cancelled, not Working (${opsCard}: "${opsCardText.trim()}")`
  );
  await settle(page);
  await page.screenshot({
    path: join(SHOTS, "handoff-cancelled-ops.png"),
  });
  await handoffCard(page).screenshot({
    path: join(SHOTS, "handoff-cancelled-ops-card.png"),
  });
  // Ops's model answer comes back late: the task stays cancelled.
  releaseCancelled();
  await page.waitForTimeout(3000);
  check(
    (await threadStatus(adminKey, row.toThreadId)) === "cancelled",
    "a late answer from Ops doesn't reopen its task"
  );
};

// ---- run ---------------------------------------------------------------------------
let exitCode = 1;
const browser = await chromium.launch();
try {
  const openUrl = await host.ready;
  const adminKey = adminKeyOf(dataDir);
  await setDeploymentEnv(adminKey, { LLM_GATEWAY_URL: llm.url });
  const page = await browser.newPage({
    viewport: WINDOW,
    deviceScaleFactor: 2,
    colorScheme: "light",
  });
  await page.goto(openUrl);
  await finishOnboarding(page);
  const session = (await page.evaluate(async () => {
    const response = await fetch("/api/auth/get-session");
    return await response.json();
  })) as { session: { activeOrganizationId: string }; user: { id: string } };
  const seeded = {
    organizationId: session.session.activeOrganizationId,
    userId: session.user.id,
  };
  await runFunction(adminKey, "devSeed:handoffTeams", {
    ...seeded,
    teams: [
      {
        name: "Sales",
        charter: "Takes orders and confirms them with customers.",
      },
      { name: "Ops", charter: "Ships confirmed orders and tracks them." },
    ],
  });

  step("Sales hands Ops the confirmed order and waits for the result");
  await handOffAndBack(page, adminKey, seeded);
  step("Ops tries to hand work back to Sales: blocked as a loop");
  await loopBlocked(adminKey, seeded);
  step("Sales hands order #30 to Ops, then the person cancels the Sales task");
  await cancelStopsChain(page, adminKey, seeded);
  exitCode = failures.length === 0 ? 0 : 1;
  step(
    exitCode === 0
      ? `PASS (screenshots in ${SHOTS})`
      : `FAIL: ${failures.join("; ")}`
  );
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = browser.contexts().flatMap((context) => context.pages());
  await open?.screenshot({ path: join(OUT, "failure.png") }).catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "model-calls.log"), calls.join("\n"));
  try {
    writeFileSync(
      join(OUT, "db-handoffs.json"),
      JSON.stringify(await handoffRows(adminKeyOf(dataDir)), null, 2)
    );
  } catch {
    // The host may be gone already.
  }
  await browser.close();
  host.process.kill("SIGTERM");
  await host.exited;
  llm.stop();
}
process.stdout.write(`out: ${OUT}\n`);
process.exit(exitCode);
