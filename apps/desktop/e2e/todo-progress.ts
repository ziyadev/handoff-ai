/**
 * Desktop e2e for agents' to-do progress: the built host on a fake computer
 * (lib/fake-computer.ts), the stand-in `claude` keeping a to-do list with
 * TodoWrite the way Claude Code does (stub-claude.mjs `TODO-PLAN`), and a
 * scripted orchestrator (below). Driven in Chromium:
 *
 * 1. Live counts: an agent goes 0/4 -> 1/4 -> 2/4 -> 4/4 with pauses. The
 *    thread page shows every count, each within LATENCY_LIMIT_MS of the
 *    agent writing it and while the run is still going, with the item it is
 *    on. Screenshots at 2/4 (light and dark, 2x).
 * 2. Under the plan: the lead plans a step and delegates it; the agent's own
 *    list shows under that step (2/5 with the item it is on). Screenshots.
 * 3. Stress: STRESS_AGENTS agents at once, each updating its list
 *    STRESS_STEPS times, STRESS_PAUSE_MS apart. Every TodoWrite reaches the
 *    transcript, every list ends complete, and host.log has no write
 *    conflict on the lists.
 *
 * Run: bun apps/desktop/e2e/todo-progress.ts (after `bun run build:resources`).
 * E2E_CLI=pinned|path as run.ts; E2E_SHOTS: where the screenshots go.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, tableRows, WEB } from "./lib/host.ts";
import type { ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  calledTools,
  conversationText,
  serveChatCompletions,
  stepName,
  stepResponse,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_997;
const ROLE = "fixer";
const STEP_TIMEOUT_MS = 180_000;
const UI_PAUSE_MS = 4000;
/** An update shows on the page this soon after the agent wrote it. */
const LATENCY_LIMIT_MS = 1500;
/** The first comes with the run's start (its callbacks go first, in order). */
const FIRST_LATENCY_LIMIT_MS = 3000;
const STRESS_AGENTS = 8;
const STRESS_STEPS = 20;
const STRESS_PAUSE_MS = 150;
const STRESS_TIMEOUT_MS = 900_000;
/** How long the transcript may trail the complete lists. */
const TRANSCRIPT_TIMEOUT_MS = 60_000;
const SAMPLE_MS = 50;
const WINDOW = { width: 1400, height: 900 };
const THEMES = ["light", "dark"] as const;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-todos-"));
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

// ---- the orchestrator ------------------------------------------------------
/** In the person's text: the lead plans a step and links it to the worker. */
const PLANNED_MARK = "TODO-PLANNED";
const TODO_PLAN = /TODO-PLAN:[\d:,]+/u;
const TAG = /⟦T:(?<id>[\w-]+)⟧/u;
const STUB_TODO_LINE = /^(?<at>\S+) todos (?<count>\d+\/\d+)$/u;
const CHECKLIST_REGION = /checklist$/u;
const SESSION_TODOS = /sessionTodos/u;
const CONFLICT = /occ|Optimistic concurrency|changed while/iu;
const FAILED_CALLBACK = /run callback .* failed/u;
const OCC_FAILED = /Optimistic concurrency control failed/u;
export const doneReply = (id: string) => `Finished ⟦T:${id}⟧.`;

/** Delegate the person's ask (its TODO-PLAN for the agent), wait, say done. */
const nextCall = (request: ChatRequest): Step => {
  const asked = conversationText(request.messages);
  const id = TAG.exec(asked)?.groups?.id ?? "x";
  const plan = TODO_PLAN.exec(asked)?.[0] ?? "";
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  const planned = asked.includes(PLANNED_MARK);
  if (planned && !all.includes("update_todos")) {
    return toolCall("update_todos", {
      items: [
        { title: "Fix the checkout total" },
        { title: "Tell the team what changed" },
      ],
    });
  }
  if (!all.includes("delegate")) {
    return toolCall("delegate", {
      role: ROLE,
      summary: "Fix the checkout total",
      task: `Fix the checkout total ⟦T:${id}⟧. ${plan}`,
      ...(planned ? { todoIds: ["t1"] } : {}),
    });
  }
  if (turn.includes("delegate")) {
    return toolCall("wait", {
      on: "worker",
      agent: `@${ROLE}`,
      reason: `@${ROLE} to report`,
    });
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: doneReply(id) });
  }
  return toolCall("wait", { on: "person", reason: "your review" });
};

const calls: string[] = [];
const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  const next = nextCall(request);
  calls.push(stepName(next));
  return stepResponse(request, next, signal);
});

// ---- host --------------------------------------------------------------------
const { bin, dataDir, hostEnvironment } = makeFakeComputer(OUT, CLI_SOURCE);
const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);

const stubLog = () => {
  try {
    return readFileSync(join(bin, "stub-claude.log"), "utf8");
  } catch {
    return "";
  }
};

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
  await name.fill("Todo");
  await page.getByLabel("Email").fill("todo@example.com");
  await name.press("Enter");
  // The kind of work (a starter team): not needed here.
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

/** Hands off `text` from New task (no folder); resolves on the thread page. */
const handOff = async (page: Page, text: string, attempts = 10) => {
  const field = page.getByLabel("What should get done?");
  // A busy dev server can drop a page load: load it again.
  for (let tries = 3; tries > 0; tries -= 1) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: retried in order.
      await page.goto(`${WEB}/threads/new`, { timeout: STEP_TIMEOUT_MS });
      await field.waitFor({ timeout: 60_000 });
      break;
    } catch (error) {
      if (tries === 1) {
        throw error;
      }
    }
  }
  // A fill before the page hydrates is lost: fill until Hand off turns on.
  for (let left = attempts; left > 0; left -= 1) {
    // biome-ignore lint/performance/noAwaitInLoops: retried in order.
    await field.fill(text);
    if (await page.getByRole("button", { name: "Hand off" }).isEnabled()) {
      break;
    }
    await page.waitForTimeout(1000);
  }
  await page.getByRole("button", { name: "Hand off" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/threads/hnd-"), {
    timeout: STEP_TIMEOUT_MS,
  });
};

interface CountSample {
  at: number;
  /** The run is done (the lead's closing message is on the page). */
  finished: boolean;
  line: string;
  text: string;
}

/** Records every count the page shows (and the line beside it) until stopped. */
const watchCounts = async (page: Page, doneText: string) => {
  await page.evaluate(
    ({ every, done }) => {
      const samples: CountSample[] = [];
      (window as unknown as { __counts: CountSample[] }).__counts = samples;
      window.setInterval(() => {
        const count = document.querySelector("[data-agent-todo-count]");
        if (!count) {
          return;
        }
        const text = (count.textContent ?? "").trim();
        const owner = count.closest("[data-agent-checklist]");
        const line = (owner?.textContent ?? "").trim();
        const last = samples.at(-1);
        if (last?.text === text && last.line === line) {
          return;
        }
        samples.push({
          at: Date.now(),
          // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is the point.
          finished: document.body.innerText.includes(done),
          line,
          text,
        });
      }, every);
    },
    { every: SAMPLE_MS, done: doneText }
  );
};

const countSamples = async (page: Page) =>
  await page.evaluate(
    () => (window as unknown as { __counts: CountSample[] }).__counts
  );

const waitForCount = async (page: Page, text: string) => {
  await page.waitForFunction(
    (wanted) =>
      [...document.querySelectorAll("[data-agent-todo-count]")].some(
        (node) => (node.textContent ?? "").trim() === wanted
      ),
    text,
    { timeout: STEP_TIMEOUT_MS }
  );
};

const shotBoth = async (page: Page, name: string) => {
  for (const theme of THEMES) {
    // biome-ignore lint/performance/noAwaitInLoops: one theme after the other.
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(350);
    await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
};

/** When the stub wrote each `todos d/t` line for the prompt tagged `id`. */
const stubTimes = (): { at: number; count: string }[] =>
  stubLog()
    .split("\n")
    .flatMap((row) => {
      const match = STUB_TODO_LINE.exec(row);
      return match?.groups
        ? [
            {
              at: Date.parse(match.groups.at ?? ""),
              count: match.groups.count ?? "",
            },
          ]
        : [];
    });

// ---- 1. live counts ------------------------------------------------------------
const liveCounts = async (chrome: Browser, openUrl: string) => {
  const page = await chrome.newPage({
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  const before = stubTimes().length;
  await handOff(
    page,
    `Fix the checkout total ⟦T:live⟧ TODO-PLAN:4:0,1,2,4:${UI_PAUSE_MS}`
  );
  await watchCounts(page, doneReply("live"));
  await waitForCount(page, "2/4");
  await page.waitForTimeout(300);
  await shotBoth(page, "todo-live-2of4");
  // Opened: every item with its check.
  await page
    .getByRole("region", { name: CHECKLIST_REGION })
    .getByRole("button")
    .first()
    .click();
  await page.waitForTimeout(400);
  await shotBoth(page, "todo-live-2of4-open");
  await page.waitForFunction(
    () =>
      (window as unknown as { __counts: CountSample[] }).__counts.some(
        (sample) => sample.text === "4/4"
      ),
    undefined,
    { timeout: STEP_TIMEOUT_MS }
  );
  const samples = await countSamples(page);
  const counts = [...new Set(samples.map((sample) => sample.text))];
  check(
    JSON.stringify(counts) === JSON.stringify(["0/4", "1/4", "2/4", "4/4"]),
    `every count shows, in order: ${counts.join(" → ")}`
  );
  check(
    samples.every((sample) => !sample.finished),
    "each count showed while the run was still going"
  );
  const lineAt2 = samples.find((sample) => sample.text === "2/4")?.line ?? "";
  check(
    lineAt2.includes("Fixing the rounding"),
    `2/4 shows the item it is on: "${lineAt2}"`
  );
  const written = stubTimes().slice(before);
  const lags = written.map((write) => {
    const shown = samples.find((sample) => sample.text === write.count);
    return shown ? shown.at - write.at : Number.POSITIVE_INFINITY;
  });
  check(
    lags.length === 4 &&
      lags.every(
        (lag, index) =>
          lag < (index === 0 ? FIRST_LATENCY_LIMIT_MS : LATENCY_LIMIT_MS)
      ),
    `each update showed within ${LATENCY_LIMIT_MS} ms (the first, with the run's start, ${FIRST_LATENCY_LIMIT_MS} ms): ${lags.join(", ")} ms`
  );
  await page.getByText(doneReply("live")).first().waitFor({
    timeout: STEP_TIMEOUT_MS,
  });
  await page.close();
};

// ---- 2. under the plan ---------------------------------------------------------
const underThePlan = async (chrome: Browser, openUrl: string) => {
  const page = await chrome.newPage({
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  await handOff(
    page,
    `Fix the checkout total ⟦T:plan⟧ ${PLANNED_MARK} TODO-PLAN:5:0,1,2,3,5:${UI_PAUSE_MS}`
  );
  await waitForCount(page, "2/5");
  // Under the plan step (inline, or the plan pinned above the composer),
  // not as a card of its own.
  const stepLine = page
    .locator('section[aria-label$="lan"] [data-agent-checklist]')
    .filter({ hasText: "2/5" })
    .first();
  await stepLine.waitFor({ timeout: STEP_TIMEOUT_MS });
  const line = (await stepLine.textContent()) ?? "";
  check(
    line.includes("Fixing the rounding"),
    `the plan step shows the agent's 2/5 and its item: "${line.slice(-40)}"`
  );
  check(
    (await page.getByRole("region", { name: CHECKLIST_REGION }).count()) === 0,
    "no separate checklist card while the plan shows it"
  );
  await page.waitForTimeout(300);
  await shotBoth(page, "todo-plan-2of5");
  await page.getByText(doneReply("plan")).first().waitFor({
    timeout: STEP_TIMEOUT_MS,
  });
  await page.close();
};

// ---- 3. stress -------------------------------------------------------------------
const stress = async (chrome: Browser, openUrl: string) => {
  const context = await chrome.newContext({ viewport: WINDOW });
  const steps = Array.from({ length: STRESS_STEPS + 1 }, (_, done) => done);
  // Signed in once, then one page per agent (one at a time: the web server
  // is the dev build).
  const pages: Page[] = [];
  for (let index = 0; index < STRESS_AGENTS; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one page after the other.
    const page = await context.newPage();
    await page.goto(index === 0 ? openUrl : `${WEB}/dashboard`, {
      timeout: STEP_TIMEOUT_MS,
    });
    await page.waitForURL((url) => url.pathname === "/dashboard", {
      timeout: STEP_TIMEOUT_MS,
    });
    pages.push(page);
  }
  const started = Date.now();
  // Handed off one after the other (a burst of hand-offs is its own test,
  // stress.ts); the agents then run side by side, as many as the harness's
  // run slots allow (sessionCapacity), the rest queued.
  for (const [index, page] of pages.entries()) {
    // biome-ignore lint/performance/noAwaitInLoops: one hand-off at a time.
    await handOff(
      page,
      `Fix the checkout total ⟦T:s${index}⟧ TODO-PLAN:${STRESS_STEPS}:${steps.join(",")}:${STRESS_PAUSE_MS}`
    );
  }
  await Promise.all(
    pages.map((page, index) => watchCounts(page, doneReply(`s${index}`)))
  );
  // What's under test is the agents' lists, not the lead's wrap-up: wait
  // until every list is stored complete.
  const adminKey = adminKeyOf(dataDir);
  const isComplete = (row: Record<string, unknown>) => {
    const listed = row.items as { status: string }[];
    return (
      listed.length === STRESS_STEPS &&
      listed.every((item) => item.status === "done")
    );
  };
  const deadline = Date.now() + STRESS_TIMEOUT_MS;
  let completeLists = 0;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polled.
    const rows = await tableRows(adminKey, "sessionTodos", 500);
    completeLists = rows.filter(isComplete).length;
    if (completeLists >= STRESS_AGENTS) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  process.stdout.write(
    `  ${completeLists} lists complete in ${Date.now() - started} ms\n`
  );
  const seen = await Promise.all(pages.map((page) => countSamples(page)));
  const backwards = seen.filter((samples) =>
    samples.some((sample, index) => {
      const before = samples[index - 1];
      return (
        before !== undefined &&
        Number.parseInt(sample.text, 10) < Number.parseInt(before.text, 10)
      );
    })
  );
  check(
    backwards.length === 0,
    `no page's count ever went backwards (${seen.map((samples) => samples.length).join(", ")} counts seen)`
  );
  // How many agents were updating their lists at the same moment.
  let running = 0;
  let overlap = 0;
  for (const write of stubTimes()) {
    if (write.count === `0/${STRESS_STEPS}`) {
      running += 1;
      overlap = Math.max(overlap, running);
    } else if (write.count === `${STRESS_STEPS}/${STRESS_STEPS}`) {
      running -= 1;
    }
  }
  process.stdout.write(`  at most ${overlap} agents updating at once\n`);
  const sessions = (await tableRows(adminKey, "sessions", 500)).filter((row) =>
    String(row.agentKey ?? "").startsWith(ROLE)
  );
  const lists = await tableRows(adminKey, "sessionTodos", 500);
  const stressed = lists.filter(
    (row) => (row.items as unknown[]).length === STRESS_STEPS
  );
  check(
    stressed.length === STRESS_AGENTS,
    `${STRESS_AGENTS} agents' lists stored (${stressed.length})`
  );
  const complete = stressed.filter((row) =>
    (row.items as { status: string }[]).every((item) => item.status === "done")
  );
  check(
    complete.length === STRESS_AGENTS,
    `every list ends ${STRESS_STEPS}/${STRESS_STEPS} (${complete.length} of ${STRESS_AGENTS})`
  );
  // A finished run's transcript may already be archived (no rows left).
  const transcriptWrites = async () => {
    const items = await tableRows(adminKey, "sessionItems", 5000);
    return stressed
      .map((row) => items.filter((item) => item.sessionId === row.sessionId))
      .filter((rows) => rows.length > 0)
      .map(
        (rows) =>
          rows.filter(
            (item) => item.type === "tool-call" && item.tool === "TodoWrite"
          ).length
      );
  };
  const allWritten = (counts: number[]) =>
    counts.length > 0 && counts.every((count) => count === STRESS_STEPS + 1);
  // The list goes out first, on its own (harnessCallback.ts); the items
  // follow in their batch, retried while the thread is busy, so the
  // transcript can trail the list by several seconds.
  const transcriptDeadline = Date.now() + TRANSCRIPT_TIMEOUT_MS;
  let writes = await transcriptWrites();
  while (!allWritten(writes) && Date.now() < transcriptDeadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polled.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    writes = await transcriptWrites();
  }
  check(
    allWritten(writes),
    `every TodoWrite reached the transcript: ${writes.join(", ")} of ${STRESS_STEPS + 1}`
  );
  process.stdout.write(
    `  worker sessions: ${sessions.map((row) => String(row.status)).join(", ")}\n`
  );
  writeFileSync(
    join(OUT, "db-stress.json"),
    JSON.stringify(
      {
        sessions,
        sessionTodos: lists,
        threads: await tableRows(adminKey, "threads", 100),
      },
      null,
      2
    )
  );
  const log = hostLog.join("");
  const conflicts = log
    .split("\n")
    .filter((row) => SESSION_TODOS.test(row) && CONFLICT.test(row));
  check(
    conflicts.length === 0,
    `no write conflicts on the lists in host.log (${conflicts.length})`
  );
  const failed = log.split("\n").filter((row) => FAILED_CALLBACK.test(row));
  check(failed.length === 0, `no failed run callbacks (${failed.length})`);
  const otherOcc = log.split("\n").filter((row) => OCC_FAILED.test(row)).length;
  process.stdout.write(`  other OCC retries in host.log: ${otherOcc}\n`);
  await context.close();
};

// ---- run ---------------------------------------------------------------------------
let exitCode = 1;
const browser = await chromium.launch();
try {
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: llm.url });
  const first = await browser.newPage({ viewport: WINDOW });
  await first.goto(openUrl);
  await finishOnboarding(first);
  await first.close();

  step("live counts: 0/4 -> 1/4 -> 2/4 -> 4/4 while the agent works");
  await liveCounts(browser, openUrl);
  step("under the plan: the agent's list under the step it works on");
  await underThePlan(browser, openUrl);
  step(
    `stress: ${STRESS_AGENTS} agents, ${STRESS_STEPS} updates each, ${STRESS_PAUSE_MS} ms apart`
  );
  await stress(browser, openUrl);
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
  writeFileSync(join(OUT, "stub-claude.log"), stubLog());
  writeFileSync(join(OUT, "model-calls.log"), calls.join("\n"));
  await browser.close();
  host.process.kill("SIGTERM");
  await host.exited;
  llm.stop();
}
process.stdout.write(`out: ${OUT}\n`);
process.exit(exitCode);
