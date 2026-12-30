/**
 * Design review screenshots: every main screen of the built desktop host, in
 * light and dark, for a before/after design pass. Not a test: it only fails
 * when a screen can't be reached.
 *
 * Covers onboarding (each step), Home, a chat (empty, working, done,
 * error), Tasks and a task, Inbox, Team and an agent, Apps and an app,
 * Routines, every desktop Settings page, empty states (before anything is
 * made) and the phone companion.
 *
 * Run: `E2E_SHOTS=<dir> bun apps/desktop/e2e/design-shots.ts` (after
 * `bun run build:resources`). Shots are named `<screen>-<light|dark>.png`.
 * `E2E_SCALE=2` shoots at device scale 2 (sharper, for reviews).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, BrowserContext, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium, devices } from "playwright";
import { gymApp } from "../../../packages/backend/tests/fixtures/apps.ts";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import type { RunningHost } from "./lib/host.ts";
import { adminKeyOf, startHost } from "./lib/host.ts";
import type { ChatMessage, Step } from "./lib/openai-fake.ts";
import {
  messageText,
  serveChatCompletions,
  stepResponse,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";
import { failureFor } from "./model-failures.ts";

const FAKE_LLM_PORT = 14_986;
const CONVEX_URL = "http://127.0.0.1:13210";
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const SETTLE_MS = 900;
/** The Tauri windows' sizes (src-tauri/src/startup.rs). */
const WINDOW = { width: 1280, height: 820 };
const ONBOARDING = { width: 440, height: 600 };
const SCALE = Number(process.env.E2E_SCALE ?? "1") || 1;
/** Home at other window sizes: a short laptop, a small window, a big screen. */
const HOME_SIZES = [
  { name: "1280x800", width: 1280, height: 800 },
  { name: "1024x700", width: 1024, height: 700 },
  { name: "1920x1080", width: 1920, height: 1080 },
] as const;

const GYM_ASK = "build me a gym membership app";
const GYM_REPLY = "Your gym app is ready in Apps. Open it from the sidebar.";
const HI_ASK = "What can you help my shop with this week?";
const HI_REPLY =
  "I can draft this week's promo post, check your stock sheet for items running low, and reply to customer messages. Want me to start with the promo?";
const SLOW_ASK = "Write a long plan for the spring sale";
const SLOW_REPLY = Array.from(
  { length: 120 },
  (_, index) => `Step ${index + 1}: prepare the spring sale.`
).join(" ");
const ERROR_ASK = "Summarise yesterday's orders FAIL-SIGNED-OUT";
const CHAT_URL = /\/chat\//u;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-design-"));
const SHOTS = process.env.E2E_SHOTS ?? join(OUT, "shots");
mkdirSync(SHOTS, { recursive: true });

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const note = (text: string) => process.stdout.write(`  ${text}\n`);

const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");

const lastUser = (messages: ChatMessage[]): string => {
  const user = messages.findLast((message) => message.role === "user");
  return user ? messageText(user).toLowerCase() : "";
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  const failure = failureFor(request);
  if (failure) {
    return failure;
  }
  const tools = new Set(request.tools?.map((tool) => tool.function.name));
  let next: Step = { text: "Spring sale plan" };
  if (tools.has("create_app")) {
    const said = lastUser(request.messages);
    const turn = turnTools(request.messages);
    if (said.includes(GYM_ASK)) {
      next = turn.includes("create_app")
        ? { text: GYM_REPLY }
        : toolCall("create_app", { app: gymApp });
    } else if (said.includes(SLOW_ASK.toLowerCase())) {
      next = { text: SLOW_REPLY, slow: { ms: 400, words: 2 } };
    } else if (said.includes(HI_ASK.toLowerCase())) {
      next = { text: HI_REPLY };
    } else {
      next = { text: "Okay." };
    }
  }
  return stepResponse(request, next, signal);
});

const mutation = async <T>(
  path: string,
  args: Record<string, unknown>
): Promise<T> => {
  const response = await fetch(`${CONVEX_URL}/api/mutation`, {
    method: "POST",
    headers: {
      Authorization: `Convex ${adminKeyOf(dataDir)}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ path, format: "json", args }),
  });
  const body = (await response.json()) as {
    errorMessage?: string;
    status: string;
    value?: unknown;
  };
  if (body.status !== "success") {
    throw new Error(`${path}: ${body.errorMessage ?? response.status}`);
  }
  return body.value as T;
};

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  note(`${name}.png`);
};

/** Opens `path` and shoots it; a screen that fails to load is noted, not fatal. */
const visit = async (
  page: Page,
  origin: string,
  path: string,
  name: string
) => {
  try {
    await page.goto(`${origin}${path}`);
    await page
      .waitForLoadState("networkidle", { timeout: 8000 })
      .catch(() => 0);
    await shot(page, name);
  } catch (error) {
    note(`could not shoot ${name}: ${String(error)}`);
  }
};

const onboard = async (page: Page, openUrl: string) => {
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/onboarding", {
    timeout: STEP_TIMEOUT_MS,
  });
  await page
    .getByRole("heading", { name: "Welcome to Handoff" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "onboarding-1-welcome");
  await page.keyboard.press("Enter");
  const name = page.getByLabel("Your name");
  await name.waitFor();
  await shot(page, "onboarding-2-name");
  await name.fill("Dana");
  await page.getByLabel("Email").fill("dana@example.com");
  await name.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "onboarding-3-focus");
  await page.getByRole("button", { name: "Skip" }).click();
  const claude = page.getByRole("button", { name: "Use Claude" });
  await claude.waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "onboarding-4-ai");
  await claude.click();
  const open = page.getByRole("button", { name: "Open Handoff" });
  await open.waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "onboarding-5-ready");
  await open.click();
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: UI_TIMEOUT_MS,
  });
};

const windowContext = async (
  browser: Browser,
  scheme: "light" | "dark"
): Promise<BrowserContext> => {
  const context = await browser.newContext({
    viewport: WINDOW,
    colorScheme: scheme,
    deviceScaleFactor: SCALE,
  });
  await context.addInitScript(() => {
    Object.assign(window, {
      __TAURI_INTERNALS__: { invoke: () => Promise.resolve(null) },
    });
  });
  return context;
};

const sendFromHome = async (page: Page, origin: string, text: string) => {
  await page.goto(`${origin}/dashboard`);
  const box = page.getByLabel("Message Handoff");
  await box.waitFor({ timeout: UI_TIMEOUT_MS });
  await box.fill(text);
  await box.press("Enter");
  await page.waitForURL(CHAT_URL, { timeout: STEP_TIMEOUT_MS });
  return page.url();
};

const SETTINGS = [
  "preferences",
  "appearance",
  "updates",
  "phone",
  "ai-accounts",
  "connections",
  "ask-first",
  "usage",
  "profile",
  "mcp-server",
  "api-tokens",
] as const;

interface Made {
  agentPath?: string;
  appPath?: string;
  chatDone: string;
  chatError: string;
  taskPath?: string;
}

const emptyStates = async (page: Page, origin: string) => {
  step("empty states (nothing made yet)");
  await visit(page, origin, "/dashboard", "empty-home");
  await visit(page, origin, "/apps", "empty-apps");
  await visit(page, origin, "/teams", "empty-team");
  await visit(page, origin, "/routines", "empty-routines");
  await visit(page, origin, "/inbox", "empty-inbox");
  await visit(page, origin, "/threads", "empty-tasks");
  await visit(page, origin, "/sessions", "empty-activity");
};

const makeContent = async (page: Page, origin: string): Promise<Made> => {
  step("chat: working (streaming)");
  await sendFromHome(page, origin, SLOW_ASK);
  await page.getByText("Step 3:").first().waitFor({ timeout: STEP_TIMEOUT_MS });
  await shot(page, "chat-working-light");

  step("chat: done");
  const chatDone = await sendFromHome(page, origin, HI_ASK);
  await page.getByText(HI_REPLY).first().waitFor({ timeout: STEP_TIMEOUT_MS });

  step("chat: error");
  const chatError = await sendFromHome(page, origin, ERROR_ASK);
  await page
    .getByText("sign-in expired", { exact: false })
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS })
    .catch(() => note("no error line seen"));

  step("an app");
  await sendFromHome(page, origin, `Please ${GYM_ASK}.`);
  await page.getByText(GYM_REPLY).first().waitFor({ timeout: STEP_TIMEOUT_MS });

  step("a team, a task with an approval");
  const session = (await page.evaluate(async () => {
    const response = await fetch("/api/auth/get-session");
    return await response.json();
  })) as { session: { activeOrganizationId: string }; user: { id: string } };
  const ids = {
    organizationId: session.session.activeOrganizationId,
    userId: session.user.id,
  };
  await mutation("devSeed:handoffTeams", {
    ...ids,
    teams: [
      {
        name: "Marketing",
        charter: "Posts, promos and the weekly newsletter for the shop.",
      },
      { name: "Front desk", charter: "Answers members and books classes." },
    ],
  });
  const seeded = await mutation<{
    key: string;
    leadKey: string;
    threadId: string;
  }>("devSeed:longThread", { ...ids, items: 6 });
  await mutation("threadOps:requestApproval", {
    threadId: seeded.threadId,
    question:
      "I'm about to order 12 kg of candle wax from Northwind Supplies for $48.",
    detail: "It goes on the card ending 4417 and arrives Thursday.",
    canUndo: false,
    askFirst: "spending money",
    authorKey: seeded.leadKey,
    purpose: { kind: "mcp_write", tool: "mcp__shop__place_order" },
  });
  const made: Made = {
    chatDone,
    chatError,
    taskPath: `/threads/${seeded.key.toLowerCase()}`,
  };
  await page.goto(`${origin}/apps`);
  const card = page.locator("a[data-app-card]").first();
  await card.waitFor({ timeout: UI_TIMEOUT_MS }).catch(() => 0);
  made.appPath =
    (await card.getAttribute("href").catch(() => null)) ?? undefined;
  await page.goto(`${origin}/teams`);
  const agent = page.getByText("Researcher", { exact: true }).first();
  if (
    await agent.waitFor({ timeout: UI_TIMEOUT_MS }).then(
      () => true,
      () => false
    )
  ) {
    await agent.click();
    await page.waitForTimeout(SETTLE_MS);
    const url = new URL(page.url());
    made.agentPath = `${url.pathname}${url.search}`;
  }
  return made;
};

const screens = async (
  page: Page,
  origin: string,
  scheme: string,
  made: Made
) => {
  step(`screens, ${scheme}`);
  await visit(page, origin, "/dashboard", `home-${scheme}`);
  for (const size of HOME_SIZES) {
    // biome-ignore lint/performance/noAwaitInLoops: one size after the other.
    await page.setViewportSize(size);
    await visit(page, origin, "/dashboard", `home-${size.name}-${scheme}`);
  }
  await page.setViewportSize(WINDOW);
  await visit(
    page,
    origin,
    new URL(made.chatDone).pathname,
    `chat-done-${scheme}`
  );
  await visit(
    page,
    origin,
    new URL(made.chatError).pathname,
    `chat-error-${scheme}`
  );
  await visit(page, origin, "/threads", `tasks-${scheme}`);
  if (made.taskPath) {
    await visit(page, origin, made.taskPath, `task-${scheme}`);
  }
  await visit(page, origin, "/inbox", `inbox-${scheme}`);
  await visit(page, origin, "/teams", `team-${scheme}`);
  await visit(page, origin, "/agents", `agents-${scheme}`);
  if (made.agentPath) {
    await visit(page, origin, made.agentPath, `agent-${scheme}`);
  }
  await visit(page, origin, "/apps", `apps-${scheme}`);
  if (made.appPath) {
    await visit(page, origin, made.appPath, `app-${scheme}`);
  }
  await visit(page, origin, "/routines", `routines-${scheme}`);
  await visit(page, origin, "/sessions", `activity-${scheme}`);
  await visit(page, origin, "/skills", `skills-${scheme}`);
  for (const name of SETTINGS) {
    // biome-ignore lint/performance/noAwaitInLoops: one page after the other.
    await visit(
      page,
      origin,
      `/settings/${name}`,
      `settings-${name}-${scheme}`
    );
  }
};

const POLL_MS = 250;

/** Waits until the phone gateway answers (without using the pairing code). */
const gatewayListening = async (code: string) => {
  const deadline = Date.now() + UI_TIMEOUT_MS;
  const answers = () =>
    fetch(new URL("/", code), {
      redirect: "manual",
      tls: { rejectUnauthorized: false },
    } as RequestInit).then(
      () => true,
      () => false
    );
  // biome-ignore lint/performance/noAwaitInLoops: polling.
  while (!(await answers())) {
    if (Date.now() > deadline) {
      throw new Error("the phone gateway never listened");
    }
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
};

const phoneShots = async (browser: Browser, window: Page, origin: string) => {
  step("phone companion");
  await window.goto(`${origin}/settings/phone`);
  await window
    .getByRole("button", { name: "Pair a phone" })
    .click({ timeout: UI_TIMEOUT_MS });
  const link = window.locator("[data-pairing-url]");
  await link.waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(window, "settings-phone-pairing-light");
  const code = await link.getAttribute("data-pairing-url");
  if (!code) {
    throw new Error("no pairing link");
  }
  // The gateway starts listening a moment after the code shows.
  await gatewayListening(code);
  const context = await browser.newContext({
    ...devices["iPhone 15"],
    deviceScaleFactor: process.env.E2E_SCALE
      ? SCALE
      : devices["iPhone 15"].deviceScaleFactor,
    ignoreHTTPSErrors: true,
    colorScheme: "light",
  });
  const phone = await context.newPage();
  await phone.goto(code);
  await phone.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  const phoneOrigin = new URL(phone.url()).origin;
  for (const scheme of ["light", "dark"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: one scheme after the other.
    await phone.emulateMedia({ colorScheme: scheme });
    await visit(phone, phoneOrigin, "/dashboard", `phone-home-${scheme}`);
    await visit(
      phone,
      phoneOrigin,
      "/inbox?filter=approvals",
      `phone-approvals-${scheme}`
    );
    await visit(phone, phoneOrigin, "/apps", `phone-apps-${scheme}`);
    await visit(phone, phoneOrigin, "/threads", `phone-tasks-${scheme}`);
  }
  await context.close();
};

let exitCode = 1;
const hostLog: string[] = [];
let host: RunningHost | undefined;
const chrome = await chromium.launch();
try {
  step("boot the host");
  host = startHost(
    dataDir,
    {
      ...hostEnvironment(),
      HANDOFF_EXIT_ON_STDIN_CLOSE: "1",
      HANDOFF_PHONE_ADDRESS: "127.0.0.1",
    },
    hostLog
  );
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: llm.url });
  const { origin } = new URL(openUrl);

  step("onboarding");
  const first = await (
    await chrome.newContext({
      viewport: ONBOARDING,
      colorScheme: "light",
      deviceScaleFactor: SCALE,
    })
  ).newPage();
  await onboard(first, openUrl);
  await first.context().close();

  const light = await (await windowContext(chrome, "light")).newPage();
  await light.goto(openUrl);
  await light.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  await emptyStates(light, origin);
  const made = await makeContent(light, origin);
  await screens(light, origin, "light", made);

  const dark = await (await windowContext(chrome, "dark")).newPage();
  await dark.goto(openUrl);
  await dark.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  await screens(dark, origin, "dark", made);
  await phoneShots(chrome, light, origin);
  exitCode = 0;
  step(`done (shots in ${SHOTS})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const pages = chrome.contexts().flatMap((context) => context.pages());
  for (const [index, page] of pages.entries()) {
    // biome-ignore lint/performance/noAwaitInLoops: one screenshot at a time.
    await page
      .screenshot({ path: join(OUT, `design-failure-${index}.png`) })
      .catch(() => 0);
  }
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  await chrome.close();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
}
process.exit(exitCode);
