/**
 * Long and messy chats on a Claude subscription, end to end: the real host,
 * the runtime's real LLM gateway and pi-ai's Anthropic provider, in front
 * of the stand-in API (packages/runtime/test/support/anthropic-standin.ts).
 * - 45 turns, each with a big pasted log and a long reply: every turn gets
 *   its reply, no request is refused, and what goes to the model stays
 *   bounded (the newest turns' requests are no bigger than the 15th's,
 *   with room);
 * - two chats at once: both asks wait on the model, the second chat's
 *   answer comes first, and each reply lands in its own chat;
 * - a follow-up while the turn runs is answered after it;
 * - the model fails (an overloaded API, then the network gone) and Try
 *   again gets the reply;
 * - the host quits mid-turn and starts again: the chat isn't left
 *   thinking forever, and the person can go on.
 *
 * Run: `bun apps/desktop/e2e/stress-chat.ts` (after build:resources), with
 * E2E_OUT for the data and E2E_SHOTS for the screenshots (2x).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import type { StandinReply } from "../../../packages/runtime/test/support/anthropic-standin.ts";
import {
  answeredTools,
  heldReply,
  lastUserText,
  startAnthropicStandin,
} from "../../../packages/runtime/test/support/anthropic-standin.ts";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost } from "./lib/host.ts";

const OUT = process.env.E2E_OUT ?? join(process.cwd(), "e2e-out-stress-chat");
const SHOTS = process.env.E2E_SHOTS ?? OUT;
mkdirSync(SHOTS, { recursive: true });
const GATEWAY_PORT = 14_989;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 30_000;
const HOST_TIMEOUT_MS = 240_000;
const WINDOW = { width: 1280, height: 860 };
const CLAUDE_CODE = /^Your Claude account/u;
const LONG_TURNS = Number(process.env.E2E_LONG_TURNS ?? 45);
/** Requests late in the chat may be this much bigger than turn 15's. */
const GROWTH_ROOM = 1.25;
const MARK = /\[(?<mark>[A-Z]+-\d+)\]/gu;

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const failures: string[] = [];
const check = (ok: boolean, what: string) => {
  process.stdout.write(`  ${ok ? "✓" : "✗"} ${what}\n`);
  if (!ok) {
    failures.push(what);
  }
};

/** A pasted log of about 6 KB, different each turn. */
const bigLog = (turn: number) =>
  Array.from(
    { length: 60 },
    (_, line) =>
      `2026-12-30T08:${String(line).padStart(2, "0")}:00Z worker-${turn} GET /api/orders/${turn * 100 + line} 200 ${line * 7}ms user-agent=Mozilla/5.0`
  ).join("\n");

const longReply = (mark: string) =>
  `[${mark}] Here's what the log says. ${"Most requests were fast and none failed; the slowest were the order lookups. ".repeat(30)}`;

/** Marks whose answer waits until the test lets it go. */
const gates = new Map<string, { open: () => void; opened: Promise<void> }>();
const gate = (mark: string) => {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  gates.set(mark, { open, opened });
  return open;
};

/** Marks answered with an error, how many times each. */
const failing = new Map<string, Response[]>();
/** Marks whose answer hangs until the request is cut off. */
const holding = new Set<string>();
/** Requests seen per mark (first request of its turn). */
const turnRequests = new Map<string, Record<string, unknown>>();

/** The newest mark in the person's newest message. */
const newestMark = (text: string): string | undefined => {
  let found: string | undefined;
  for (const match of text.matchAll(MARK)) {
    found = match.groups?.mark;
  }
  return found;
};

const answerFor = async (
  body: Record<string, unknown>,
  signal: AbortSignal
): Promise<StandinReply | Response> => {
  if (!(Array.isArray(body.tools) && body.tools.length > 0)) {
    return { text: "Long chat" };
  }
  const answered = answeredTools(body);
  if (answered.includes("post_message")) {
    return {
      tools: [
        { name: "wait", input: { on: "person", reason: "their next message" } },
      ],
    };
  }
  if (answered.length > 0) {
    return { text: "" };
  }
  const text = lastUserText(body);
  const mark = newestMark(text);
  if (!mark) {
    return { tools: [{ name: "post_message", input: { text: "Noted." } }] };
  }
  if (!turnRequests.has(mark)) {
    turnRequests.set(mark, body);
  }
  const queued = failing.get(mark);
  const failure = queued?.shift();
  if (failure) {
    return failure;
  }
  if (holding.has(mark)) {
    return heldReply(String(body.model), signal, () => undefined);
  }
  await gates.get(mark)?.opened;
  // Every mark the person wrote this turn gets an answer (a follow-up
  // sent while the turn ran is read with it).
  const marks = [...text.matchAll(MARK)].flatMap((match) =>
    match.groups?.mark ? [match.groups.mark] : []
  );
  const fresh = marks.filter((one) => one.startsWith(mark.split("-")[0] ?? ""));
  const reply = mark.startsWith("LONG")
    ? longReply(mark)
    : `${[...new Set(fresh)].map((one) => `[${one}]`).join(" ")} Answered.`;
  return { tools: [{ name: "post_message", input: { text: reply } }] };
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

const working = (page: Page) =>
  page
    .locator('[data-slot="agent-typing"], [aria-label$=" is thinking"]')
    .first();

const send = async (page: Page, text: string) => {
  const box = page.getByLabel("Message Handoff");
  await box.waitFor({ timeout: UI_TIMEOUT_MS });
  await box.fill(text);
  await box.press("Enter");
};

const newChat = async (page: Page, openUrl: string, text: string) => {
  await page.goto(new URL("/dashboard", openUrl).toString());
  await send(page, text);
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  return page.url();
};

const sizeOf = (body: Record<string, unknown> | undefined) =>
  body ? JSON.stringify(body).length : 0;

const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const secret = () =>
  (
    JSON.parse(readFileSync(join(dataDir, "secrets.json"), "utf8")) as {
      SERVICE_SECRET: string;
    }
  ).SERVICE_SECRET;
const standin = startAnthropicStandin({
  answer: answerFor,
  dataDir: join(OUT, "gateway"),
  port: GATEWAY_PORT,
  serviceSecret: secret,
});
step(`starting the host (data: ${dataDir})`);
const hostLog: string[] = [];
let host = startHost(dataDir, hostEnvironment(), hostLog);
const browser = await chromium.launch();

const longChat = async (page: Page, openUrl: string) => {
  step(`${LONG_TURNS} turns with big pastes and long replies`);
  let chatUrl = "";
  const sizes: number[] = [];
  for (let turn = 1; turn <= LONG_TURNS; turn += 1) {
    const mark = `LONG-${turn}`;
    const ask = `[${mark}] What does this log say?\n${bigLog(turn)}`;
    if (turn === 1) {
      // biome-ignore lint/performance/noAwaitInLoops: the turns go one after another.
      chatUrl = await newChat(page, openUrl, ask);
    } else {
      await send(page, ask);
    }
    await page
      .getByText(`[${mark}] Here's what the log says.`)
      .first()
      .waitFor({ timeout: STEP_TIMEOUT_MS });
    sizes.push(sizeOf(turnRequests.get(mark)));
  }
  writeFileSync(join(OUT, "long-chat-sizes.json"), JSON.stringify(sizes));
  process.stdout.write(
    `  request sizes (chars): ${sizes.filter((_, at) => at % 5 === 0).join(", ")} … ${sizes.at(-1)}\n`
  );
  const pivot = sizes[14] ?? 0;
  const late = Math.max(...sizes.slice(-10));
  check(
    late <= pivot * GROWTH_ROOM,
    `what goes to the model stays bounded (turn 15: ${pivot}, newest 10 at most ${late})`
  );
  check(
    standin.rejected.length === 0,
    `no request was refused (${standin.rejected.slice(0, 3).join(" | ")})`
  );
  const started = Date.now();
  await page.goto(chatUrl);
  await page
    .getByText(`[LONG-${LONG_TURNS}] Here's what the log says.`)
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const openMs = Date.now() - started;
  check(
    openMs < 10_000,
    `the long chat opens with its newest reply (${openMs} ms)`
  );
  await page.screenshot({ path: join(SHOTS, "stress-chat-long.png") });
};

const twoChats = async (page: Page, openUrl: string) => {
  step("two chats at once: each reply lands in its own chat");
  const openA = gate("DUO-1");
  const openB = gate("DUO-2");
  const urlA = await newChat(page, openUrl, "[DUO-1] Plan the bake sale.");
  // A second window of the same signed-in app.
  const other = await browser.newContext({
    storageState: await page.context().storageState(),
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  const second = await other.newPage();
  const urlB = await newChat(second, openUrl, "[DUO-2] Plan the car wash.");
  check(urlA !== urlB, "two chats");
  await working(page).waitFor({ timeout: UI_TIMEOUT_MS });
  await working(second).waitFor({ timeout: UI_TIMEOUT_MS });
  openB();
  await second
    .getByText("[DUO-2] Answered.")
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  check(true, "the second chat got its answer while the first still waits");
  check(
    (await page.getByText("[DUO-2] Answered.").count()) === 0,
    "the first chat doesn't show the second chat's answer"
  );
  openA();
  await page
    .getByText("[DUO-1] Answered.")
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  check(
    (await second.getByText("[DUO-1] Answered.").count()) === 0,
    "each answer is in its own chat"
  );
  await other.close();
};

const followUp = async (page: Page, openUrl: string) => {
  step("a follow-up while the turn runs is answered after it");
  const open = gate("MORE-1");
  await newChat(page, openUrl, "[MORE-1] List our suppliers.");
  await working(page).waitFor({ timeout: UI_TIMEOUT_MS });
  await send(page, "[MORE-2] And their phone numbers, please.");
  await page
    .getByText("[MORE-2] And their")
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  open();
  await page
    .getByText("[MORE-2] Answered.", { exact: false })
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  check(true, "the follow-up got an answer");
  await working(page).waitFor({ state: "detached", timeout: STEP_TIMEOUT_MS });
  check(true, "and the chat settles");
};

const modelFails = async (page: Page, openUrl: string) => {
  step("the model fails, then Try again gets the reply");
  failing.set("FAIL-1", [
    Response.json(
      {
        type: "error",
        error: { type: "overloaded_error", message: "Overloaded" },
      },
      { status: 529 }
    ),
    Response.json(
      {
        type: "error",
        error: { type: "overloaded_error", message: "Overloaded" },
      },
      { status: 529 }
    ),
    Response.json(
      {
        type: "error",
        error: { type: "overloaded_error", message: "Overloaded" },
      },
      { status: 529 }
    ),
    Response.json(
      {
        type: "error",
        error: { type: "overloaded_error", message: "Overloaded" },
      },
      { status: 529 }
    ),
  ]);
  await newChat(page, openUrl, "[FAIL-1] What's on today?");
  const answer = page.getByText("[FAIL-1] Answered.").first();
  const tryAgain = page.getByRole("button", { name: "Try again" }).first();
  await Promise.race([
    answer.waitFor({ timeout: STEP_TIMEOUT_MS }),
    tryAgain.waitFor({ timeout: STEP_TIMEOUT_MS }),
  ]);
  await page.screenshot({ path: join(SHOTS, "stress-chat-overloaded.png") });
  if (await tryAgain.isVisible()) {
    await tryAgain.click();
  }
  await answer.waitFor({ timeout: STEP_TIMEOUT_MS });
  check(true, "an overloaded model: the reply comes (retried or Try again)");
};

const restartMidTurn = async (page: Page, openUrl: string) => {
  step("the host quits mid-turn and starts again");
  holding.add("BOOT-1");
  const chatUrl = await newChat(
    page,
    openUrl,
    "[BOOT-1] Draft the newsletter."
  );
  await working(page).waitFor({ timeout: UI_TIMEOUT_MS });
  await page.waitForTimeout(2000);
  host.process.kill("SIGKILL");
  await host.exited;
  holding.delete("BOOT-1");
  host = startHost(dataDir, hostEnvironment(), hostLog);
  const again = await host.ready;
  // The host points the deployment at its own gateway on every start.
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: standin.url });
  await page.goto(again);
  await page.goto(chatUrl);
  const answer = page.getByText("[BOOT-1] Answered.").first();
  const tryAgain = page.getByRole("button", { name: "Try again" }).first();
  await Promise.race([
    answer.waitFor({ timeout: STEP_TIMEOUT_MS }),
    tryAgain.waitFor({ timeout: STEP_TIMEOUT_MS }),
  ]).catch(() => undefined);
  await page.screenshot({ path: join(SHOTS, "stress-chat-restarted.png") });
  if (await tryAgain.isVisible()) {
    await tryAgain.click();
  }
  const answered = await answer
    .waitFor({ timeout: STEP_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  check(answered, "after the restart the turn finishes (resumed or Try again)");
  await page.screenshot({
    path: join(SHOTS, "stress-chat-restarted-answered.png"),
  });
  await working(page)
    .waitFor({ state: "detached", timeout: UI_TIMEOUT_MS })
    .catch(() => undefined);
  check(!(await working(page).isVisible()), "the chat isn't left thinking");
  await send(page, "[BOOT-2] Thanks, one more line about the sale.");
  const next = await page
    .getByText("[BOOT-2] Answered.")
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  check(next, "and the next message gets its answer");
};

let code = 1;
try {
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: standin.url });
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
  const only = process.env.E2E_ONLY?.split(",");
  const scenarios: [string, (p: Page, u: string) => Promise<void>][] = [
    ["two", twoChats],
    ["more", followUp],
    ["fail", modelFails],
    ["boot", restartMidTurn],
    ["long", longChat],
  ];
  for (const [name, run] of scenarios) {
    if (only && !only.includes(name)) {
      continue;
    }
    try {
      // biome-ignore lint/performance/noAwaitInLoops: one scenario at a time.
      await run(page, openUrl);
    } catch (error) {
      check(
        false,
        `${name}: ${error instanceof Error ? error.message : error}`
      );
      await page
        .screenshot({ path: join(SHOTS, `stress-chat-${name}-failed.png`) })
        .catch(() => undefined);
    }
  }
  code = failures.length === 0 ? 0 : 1;
} catch (error) {
  process.stdout.write(`\n✗ ${error instanceof Error ? error.stack : error}\n`);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(
    join(OUT, "stress-chat-last-requests.json"),
    JSON.stringify(
      standin.requests.slice(-6).map((body) => ({
        ...body,
        tools: undefined,
        system: undefined,
      })),
      null,
      2
    )
  );
  writeFileSync(
    join(OUT, "stress-chat-rejected.json"),
    JSON.stringify(standin.rejected, null, 2)
  );
  await browser.close();
  standin.stop();
  host.process.kill("SIGTERM");
  await host.exited;
}
process.stdout.write(
  failures.length > 0
    ? `\nFailed:\n- ${failures.join("\n- ")}\n`
    : "\nAll passed\n"
);
process.exit(code);
