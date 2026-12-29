/**
 * Handoff on your phone, for real: the built host on a fake computer with a
 * scripted orchestrator model; the desktop window and a "phone" (Playwright's
 * iPhone emulation) in Chromium.
 *
 * 1. Before pairing nothing listens on the phone port.
 * 2. The window's Settings > Phone makes a code (the QR code's link); the
 *    gateway starts listening. A device without a pairing is refused
 *    (page and Convex API alike).
 * 3. The phone opens the code's link: paired and signed in, on Chat with the
 *    bottom tabs. The same code is refused for a second device.
 * 4. The phone chats: "build me a gym membership app" gets Handoff's reply
 *    (create_app); the Convex sync runs through the gateway.
 * 5. An approval filed the way an agent files one shows as a count on the
 *    Approvals tab; the phone says yes and it goes through.
 * 6. Apps lists the gym app and it opens on the phone.
 * 7. Removing the phone in Settings refuses its next request and closes its
 *    live sync socket; with nothing paired the gateway stops listening.
 *
 * Screenshots (E2E_OUT, and E2E_SHOTS when set): phone-pairing.png,
 * phone-chat.png, phone-approvals.png, phone-apps.png, phone-refused.png,
 * desktop-phone-settings.png.
 *
 * Run: bun apps/desktop/e2e/phone.ts (after `bun run build:resources`).
 */
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, BrowserContext, Page, WebSocket } from "playwright";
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

const FAKE_LLM_PORT = 14_987;
const PHONE_PORT = 14_443;
const PHONE = `https://127.0.0.1:${PHONE_PORT}`;
const CONVEX_URL = "http://127.0.0.1:13210";
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const POLL_MS = 250;
const SETTLE_MS = 800;
const FORBIDDEN = 403;

const GYM_ASK = "build me a gym membership app";
const GYM_REPLY = "Your gym app is ready in Apps.";
const CHAT_URL = /\/chat\//u;
const STEP_ABOUT =
  "I'm about to order 12 kg of candle wax from Northwind Supplies for $48.";
const STEP_CHANGES = "It goes on the card ending 4417 and arrives Thursday.";
const NOT_PAIRED = "This phone isn't paired with Handoff";
const CODE_USED = "This pairing code doesn't work anymore";
const APPROVED_LINE = /^Approved by/u;
const SYNC_SOCKET = /\/api\/[\d.]+\/sync/u;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-phone-"));
const SHOTS = process.env.E2E_SHOTS;
mkdirSync(OUT, { recursive: true });
if (SHOTS) {
  mkdirSync(SHOTS, { recursive: true });
}

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const note = (text: string) => process.stdout.write(`  ${text}\n`);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

// ---- fake computer and model -------------------------------------------------
const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const modelCalls: string[] = [];

const lastUser = (messages: ChatMessage[]): string => {
  const user = messages.findLast((message) => message.role === "user");
  return user ? messageText(user).toLowerCase() : "";
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  const tools = new Set(request.tools?.map((tool) => tool.function.name));
  let next: Step = { text: "Gym app" };
  if (tools.has("create_app")) {
    const turn = turnTools(request.messages);
    if (lastUser(request.messages).includes(GYM_ASK)) {
      next = turn.includes("create_app")
        ? { text: GYM_REPLY }
        : toolCall("create_app", { app: gymApp });
    } else {
      next = { text: "Okay." };
    }
  }
  modelCalls.push("text" in next ? `text: ${next.text}` : next.function.name);
  return stepResponse(request, next, signal);
});

// ---- host -------------------------------------------------------------------
const hostLog: string[] = [];
let host: RunningHost | undefined;

const until = async (what: string, check: () => Promise<boolean>) => {
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  // biome-ignore lint/performance/noAwaitInLoops: polling.
  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(POLL_MS);
  }
};

/** A request to the gateway as a stranger on the network (no cookie). */
const gatewayFetch = async (
  path: string,
  init: RequestInit = {}
): Promise<Response> =>
  await fetch(`${PHONE}${path}`, {
    ...init,
    redirect: "manual",
    tls: { rejectUnauthorized: false },
  } as RequestInit);

const listening = async (): Promise<boolean> => {
  try {
    await gatewayFetch("/");
    return true;
  } catch {
    return false;
  }
};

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
  const file = join(OUT, `${name}.png`);
  await page.screenshot({ path: file });
  if (SHOTS) {
    copyFileSync(file, join(SHOTS, `${name}.png`));
  }
  note(`screenshot ${name}.png`);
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
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.keyboard.press("Enter");
  const name = page.getByLabel("Your name");
  await name.fill("Dana");
  await page.getByLabel("Email").fill("dana@example.com");
  await name.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByRole("button", { name: "Skip" }).click();
  await page
    .getByRole("button", { name: "Use Claude" })
    .click({ timeout: UI_TIMEOUT_MS });
  await page
    .getByRole("button", { name: "Open Handoff" })
    .click({ timeout: UI_TIMEOUT_MS });
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: UI_TIMEOUT_MS,
  });
};

const phoneContext = async (browser: Browser): Promise<BrowserContext> =>
  await browser.newContext({
    ...devices["iPhone 15"],
    ignoreHTTPSErrors: true,
    colorScheme: "light",
  });

// ---- steps --------------------------------------------------------------------
const makeCode = async (window: Page, origin: string): Promise<string> => {
  step("Settings > Phone: Pair a phone shows a code; the gateway listens");
  await window.goto(`${origin}/settings/phone`);
  await window
    .getByRole("button", { name: "Pair a phone" })
    .click({ timeout: UI_TIMEOUT_MS });
  const link = window.locator("[data-pairing-url]");
  await link.waitFor({ timeout: UI_TIMEOUT_MS });
  await window
    .getByRole("img", { name: "Pairing code for your phone" })
    .waitFor();
  const url = await link.getAttribute("data-pairing-url");
  if (!url?.startsWith(`${PHONE}/pair?t=`)) {
    throw new Error(`unexpected pairing link: ${url}`);
  }
  await until("the gateway to listen", listening);
  await shot(window, "desktop-phone-settings");
  note("QR code shown; the gateway listens");
  return url;
};

const expectStrangerRefused = async (browser: Browser) => {
  step("A device that isn't paired is refused");
  for (const path of [
    "/",
    "/dashboard",
    "/api/query",
    "/api/auth/get-session",
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: one path after the other.
    const response = await gatewayFetch(path);
    if (response.status !== FORBIDDEN) {
      throw new Error(`${path} answered ${response.status} without pairing`);
    }
  }
  const forged = await gatewayFetch("/dashboard", {
    headers: { cookie: "handoff-device=forged-value" },
  });
  if (forged.status !== FORBIDDEN) {
    throw new Error(`a forged device cookie got ${forged.status}`);
  }
  const context = await phoneContext(browser);
  const page = await context.newPage();
  await page.goto(`${PHONE}/dashboard`);
  await page.getByRole("heading", { name: NOT_PAIRED }).waitFor();
  await context.close();
  note("pages, Convex and auth all 403; a forged cookie too");
};

const pairPhone = async (browser: Browser, code: string, window: Page) => {
  step("The phone opens the code's link: paired, signed in, on Chat");
  const context = await phoneContext(browser);
  const page = await context.newPage();
  await page.goto(code);
  await page.waitForURL(
    (url) => url.origin === PHONE && url.pathname === "/dashboard",
    { timeout: STEP_TIMEOUT_MS }
  );
  const tabs = page.getByRole("navigation", { name: "Phone" });
  for (const name of ["Chat", "Approvals", "Apps"]) {
    // biome-ignore lint/performance/noAwaitInLoops: one tab after the other.
    await tabs.getByRole("link", { name }).waitFor({ timeout: UI_TIMEOUT_MS });
  }
  await page.getByLabel("Message Handoff").waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "phone-pairing");
  const cookies = await context.cookies();
  if (cookies.some((cookie) => cookie.name === "handoff-desktop-key")) {
    throw new Error("the phone got the desktop sign-in key");
  }
  await window
    .getByRole("list", { name: "Paired phones" })
    .getByText("iPhone")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  note("paired as iPhone, signed in, tabs Chat / Approvals / Apps");

  const again = await phoneContext(browser);
  const second = await again.newPage();
  await second.goto(code);
  await second.getByRole("heading", { name: CODE_USED }).waitFor();
  await again.close();
  note("the same code is refused for a second device");
  return page;
};

const chatFromPhone = async (page: Page) => {
  step("The phone chats with Handoff through the gateway");
  const box = page.getByLabel("Message Handoff");
  await box.fill(`Please ${GYM_ASK}.`);
  await box.press("Enter");
  await page.waitForURL(CHAT_URL, { timeout: STEP_TIMEOUT_MS });
  await page.getByText(GYM_REPLY).last().waitFor({ timeout: STEP_TIMEOUT_MS });
  await shot(page, "phone-chat");
  note("Handoff replied on the phone");
};

const approveFromPhone = async (page: Page) => {
  step("An approval shows on the Approvals tab; the phone says yes");
  const session = (await page.evaluate(async () => {
    const response = await fetch("/api/auth/get-session");
    return await response.json();
  })) as { session: { activeOrganizationId: string }; user: { id: string } };
  const seeded = await mutation<{
    key: string;
    leadKey: string;
    threadId: string;
  }>("devSeed:longThread", {
    organizationId: session.session.activeOrganizationId,
    userId: session.user.id,
    items: 0,
  });
  await mutation("threadOps:requestApproval", {
    threadId: seeded.threadId,
    question: STEP_ABOUT,
    detail: STEP_CHANGES,
    canUndo: false,
    askFirst: "spending money",
    authorKey: seeded.leadKey,
    purpose: {
      kind: "mcp_write",
      tool: "mcp__shop__place_order",
    },
  });
  const tabs = page.getByRole("navigation", { name: "Phone" });
  const tab = tabs.getByRole("link", { name: "Approvals, 1 waiting" });
  await tab.waitFor({ timeout: UI_TIMEOUT_MS });
  note("the Approvals tab shows 1 waiting, live");
  await tab.click();
  await page.waitForURL(
    (url) =>
      url.pathname === "/inbox" &&
      url.searchParams.get("filter") === "approvals",
    { timeout: UI_TIMEOUT_MS }
  );
  await page.getByText(STEP_ABOUT).first().click({ timeout: UI_TIMEOUT_MS });
  const yes = page.getByRole("button", { name: "Yes, go ahead", exact: true });
  await yes.waitFor({ timeout: UI_TIMEOUT_MS });
  // Above the tab bar, for the screenshot.
  await yes.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await shot(page, "phone-approvals");
  const box = await yes.boundingBox();
  if (!box || box.height < 36) {
    throw new Error(
      `the yes button is too small to tap: ${JSON.stringify(box)}`
    );
  }
  await yes.click();
  // Leaves at once, as a phone often does (screen locked, page changed):
  // the gateway keeps Convex working on the yes until it's saved.
  await page.goto(`${PHONE}/threads/${seeded.key.toLowerCase()}`);
  await page
    .getByText(APPROVED_LINE)
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await tabs
    .getByRole("link", { name: "Approvals", exact: true })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  note("approved from the phone; the badge cleared");
};

const openAppFromPhone = async (page: Page) => {
  step("Apps lists the gym app and it opens on the phone");
  await page
    .getByRole("navigation", { name: "Phone" })
    .getByRole("link", { name: "Apps" })
    .click();
  await page.waitForURL((url) => url.pathname === "/apps", {
    timeout: UI_TIMEOUT_MS,
  });
  await page
    .getByRole("heading", { name: gymApp.name })
    .click({ timeout: UI_TIMEOUT_MS });
  await page
    .locator(`[data-app="${gymApp.name}"]`)
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "phone-apps");
  note("the gym app is open on the phone");
};

const removePhone = async (window: Page, page: Page, sockets: WebSocket[]) => {
  step("Removing the phone shuts it out at once");
  // The page's own socket (sockets of pages navigated away from never
  // report their close).
  const current = sockets.at(-1);
  if (!current || current.isClosed()) {
    throw new Error("the phone has no live sync socket");
  }
  await window.goto(new URL("/settings/phone", window.url()).href);
  // A new code stays live, so the gateway keeps listening: the removed
  // phone is refused by the device check, not by a closed port.
  await window
    .getByRole("button", { name: "Pair a phone" })
    .click({ timeout: UI_TIMEOUT_MS });
  await window
    .locator("[data-pairing-url]")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await window
    .getByRole("button", { name: "Remove iPhone" })
    .click({ timeout: UI_TIMEOUT_MS });
  await window.getByText("No phones yet.").waitFor({ timeout: UI_TIMEOUT_MS });
  await until("the phone's sync socket to close", () =>
    Promise.resolve(current.isClosed())
  );
  note("its live sync socket was closed");
  const status = await page.evaluate(
    async () => (await fetch("/api/auth/get-session")).status
  );
  if (status !== FORBIDDEN) {
    throw new Error(`a removed phone still got ${status}`);
  }
  await page.reload();
  await page.getByRole("heading", { name: NOT_PAIRED }).waitFor();
  await shot(page, "phone-refused");
  note("its next request and a reload are refused");
  await window.getByRole("button", { name: "Cancel" }).click();
  await until(
    "the gateway to stop listening",
    async () => !(await listening())
  );
  note("nothing paired and no live code: the gateway stopped listening");
};

// ---- run ------------------------------------------------------------------------
let exitCode = 1;
const chrome = await chromium.launch();
try {
  step("boot the host; nothing listens on the phone port yet");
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
  if (await listening()) {
    throw new Error("the phone gateway listens before any pairing");
  }
  const windowOptions = {
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "light" as const,
  };
  const first = await (await chrome.newContext(windowOptions)).newPage();
  await first.goto(openUrl);
  await finishOnboarding(first);
  await first.context().close();
  const windowContext = await chrome.newContext(windowOptions);
  await windowContext.addInitScript(() => {
    Object.assign(window, {
      __TAURI_INTERNALS__: { invoke: () => Promise.resolve(null) },
    });
  });
  const window = await windowContext.newPage();
  await window.goto(openUrl);
  await window.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });

  const code = await makeCode(window, origin);
  await expectStrangerRefused(chrome);
  const phone = await pairPhone(chrome, code, window);
  const sockets: WebSocket[] = [];
  phone.on("websocket", (socket) => {
    if (SYNC_SOCKET.test(socket.url())) {
      sockets.push(socket);
    }
  });
  // The socket opened while pairing predates the listener: reload once.
  await phone.reload();
  await phone.getByLabel("Message Handoff").waitFor({ timeout: UI_TIMEOUT_MS });
  await chatFromPhone(phone);
  await approveFromPhone(phone);
  await openAppFromPhone(phone);
  await removePhone(window, phone, sockets);
  exitCode = 0;
  step(`PASS (screenshots in ${OUT})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const pages = chrome.contexts().flatMap((context) => context.pages());
  for (const [index, page] of pages.entries()) {
    // biome-ignore lint/performance/noAwaitInLoops: one screenshot at a time.
    await page
      .screenshot({ path: join(OUT, `phone-failure-${index}.png`) })
      .catch(() => 0);
  }
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "model-calls.log"), modelCalls.join("\n"));
  await chrome.close();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
}
process.exit(exitCode);
