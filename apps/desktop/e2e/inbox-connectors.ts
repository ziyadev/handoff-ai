/**
 * Customer messages in the real desktop app (docs/inbox-connectors.md): the
 * built host on a fake computer with a scripted lead model, and fake Google,
 * Gmail and WhatsApp Cloud API servers speaking the real API shapes
 * (packages/backend/tests/fixtures/fake-inbox.ts), reached through
 * HANDOFF_INBOX_URLS. Chromium at 2x.
 *
 * 1. Connect Gmail: Settings > Apps & folders > Customer messages, paste a
 *    Desktop app OAuth client, Sign in with Google. The fake consent screen
 *    sends the browser back to Handoff's loopback callback, which trades the
 *    code (PKCE) for tokens.
 * 2. A customer's email is waiting: the first poll stores it, opens a task
 *    and wakes the lead, which drafts a reply with draft_customer_reply.
 * 3. Inbox > Customers shows the conversation and the reply waiting for an
 *    OK; nothing has been sent.
 * 4. Approve and send: the fake Gmail receives exactly one message, with
 *    the approved text, threaded under the customer's email. It stays one.
 * 5. WhatsApp: connect with a token, then Meta's signed webhook delivers a
 *    message; an unsigned one is refused.
 *
 * Screenshots (E2E_SHOTS, else E2E_OUT): inbox-connect.png,
 * inbox-conversations.png, inbox-draft.png, inbox-sent.png,
 * inbox-accounts.png.
 *
 * Run: bun apps/desktop/e2e/inbox-connectors.ts (after `bun run build:resources`).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { signWhatsappBody } from "../../../packages/backend/convex/customerInboxProviders/whatsapp.ts";
import {
  FAKE_PHONE_NUMBER_ID,
  FAKE_WHATSAPP_TOKEN,
  serveFakeInbox,
} from "../../../packages/backend/tests/fixtures/fake-inbox.ts";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import type { RunningHost } from "./lib/host.ts";
import { adminKeyOf, startHost, tableRows } from "./lib/host.ts";
import type { ChatMessage, ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  messageText,
  serveChatCompletions,
  stepResponse,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_991;
const FAKE_INBOX_PORT = 14_992;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const SETTLE_MS = 800;
const POLL_MS = 250;
/** After the send: long enough for a duplicate to show up if there were one. */
const STILL_ONE_MS = 6000;

const CUSTOMER = "Sam Rivera";
const CUSTOMER_EMAIL = "sam@example.com";
const SUBJECT = "Saturday class";
const QUESTION =
  "Hi! Is there still room in the 10am yoga class on Saturday? I'd like to bring a friend.";
const REPLY =
  "Hi Sam, yes: there are 4 spots left in Saturday's 10am class, so bring your friend along. See you there!";
const APP_SECRET = "meta-app-secret";
const GMAIL_CHOICE = /^Gmail/u;
const WHATSAPP_CHOICE = /^WhatsApp/u;
const CONVERSATION_ID = /conversation_id: (?<id>[a-z0-9]+)/u;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-inbox-e2e-"));
const SHOTS = process.env.E2E_SHOTS ?? OUT;
mkdirSync(SHOTS, { recursive: true });

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const note = (text: string) => process.stdout.write(`  ${text}\n`);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

// ---- fake providers, computer and model ------------------------------------------------
const inbox = serveFakeInbox(FAKE_INBOX_PORT);
inbox.gmailThreads.set("18c2f0a1b2", {
  historyId: "7001",
  messages: [
    {
      id: "18c2f0a1b2",
      from: `${CUSTOMER} <${CUSTOMER_EMAIL}>`,
      subject: SUBJECT,
      internalDate: Date.now() - 5 * 60_000,
      messageId: "<CAF-sam-1@mail.example.com>",
      text: QUESTION,
    },
  ],
});

const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const modelCalls: string[] = [];
const drafted = new Set<string>();

const lastUser = (messages: ChatMessage[]): string => {
  const user = messages.findLast((message) => message.role === "user");
  return user ? messageText(user) : "";
};

/** The lead: draft a reply to each conversation it is woken for, then wait. */
const leadScript = (request: ChatRequest): Step => {
  const turn = turnTools(request.messages);
  if (turn.includes("draft_customer_reply")) {
    return toolCall("wait", { on: "approval", reason: "the person's OK" });
  }
  const id = lastUser(request.messages).match(CONVERSATION_ID)?.groups?.id;
  if (id && !drafted.has(id)) {
    drafted.add(id);
    const text = lastUser(request.messages).includes("WhatsApp")
      ? "Hi Kerry, yes, tomorrow at 6pm works. See you then!"
      : REPLY;
    return toolCall("draft_customer_reply", { conversation_id: id, text });
  }
  return toolCall("wait", { on: "person", reason: "nothing left" });
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  const tools = new Set(request.tools?.map((tool) => tool.function.name));
  const next: Step = tools.has("draft_customer_reply")
    ? leadScript(request)
    : { text: "Customer reply" };
  modelCalls.push("text" in next ? `text: ${next.text}` : next.function.name);
  return stepResponse(request, next, signal);
});

// ---- host ----------------------------------------------------------------------------
const hostLog: string[] = [];
let host: RunningHost | undefined;

const bootHost = async (): Promise<string> => {
  host = startHost(
    dataDir,
    { ...hostEnvironment(), HANDOFF_EXIT_ON_STDIN_CLOSE: "1" },
    hostLog
  );
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), {
    LLM_GATEWAY_URL: llm.url,
    HANDOFF_INBOX_URLS: JSON.stringify(inbox.endpoints),
  });
  return openUrl;
};

const rowsOf = async (table: string) =>
  await tableRows(adminKeyOf(dataDir), table, 200);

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

// ---- UI --------------------------------------------------------------------------------
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(SHOTS, `inbox-${name}.png`) });
  note(`screenshot inbox-${name}.png`);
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

let origin = "";

const connectGmail = async (page: Page) => {
  step("connect Gmail with a Desktop app OAuth client (loopback sign-in)");
  await page.goto(`${origin}/settings/connections#customer-messages`);
  await page
    .getByRole("button", { name: "Connect an account" })
    .click({ timeout: UI_TIMEOUT_MS });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: GMAIL_CHOICE }).click();
  await dialog
    .getByLabel("Client ID")
    .fill("98765-e2e.apps.googleusercontent.com");
  await dialog.getByLabel("Client secret").fill("GOCSPX-e2e-secret");
  await shot(page, "connect");
  const popup = page.context().waitForEvent("page");
  await dialog.getByRole("button", { name: "Sign in with Google" }).click();
  const signIn = await popup;
  await page.getByText("Gmail connected").waitFor({ timeout: STEP_TIMEOUT_MS });
  note(`signed in through ${new URL(signIn.url()).host}`);
  await signIn.close().catch(() => 0);
  const exchange = inbox.tokenRequests.find(
    (form) => form.get("grant_type") === "authorization_code"
  );
  if (!exchange?.get("code_verifier")) {
    throw new Error("the code exchange had no PKCE verifier");
  }
  const secrets = await rowsOf("customerSecrets");
  const leaked = JSON.stringify(secrets).includes("GOCSPX-e2e-secret");
  if (leaked) {
    throw new Error("the client secret was stored in plain text");
  }
  note("connected; credentials stored encrypted");
};

const drafts = async () => await rowsOf("customerDrafts");

const agentDrafts = async (page: Page) => {
  step("the first poll stores the email; the lead drafts a reply");
  await until("a draft waiting for approval", async () =>
    (await drafts()).some((row) => row.status === "awaiting_approval")
  );
  if (inbox.sends.length > 0) {
    throw new Error("something was sent before anyone approved it");
  }
  const threads = await rowsOf("threads");
  const task = threads.find((row) =>
    String(row.title).startsWith(`Reply to ${CUSTOMER}`)
  );
  if (!task) {
    throw new Error("no task was opened for the email");
  }
  note(`task "${String(task.title)}" drafted a reply; nothing sent`);
  await page.goto(`${origin}/inbox?filter=customers`);
  const list = page.getByRole("list", { name: "Customer conversations" });
  await list.getByText(CUSTOMER).first().waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "conversations");
  const waiting = page.getByRole("region", {
    name: "Reply waiting for your OK",
  });
  await waiting.getByText(REPLY).waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "draft");
};

const approve = async (page: Page) => {
  step("Approve and send: exactly one email reaches Gmail");
  await page.getByRole("button", { name: "Approve and send" }).click();
  await until("Gmail received the reply", () =>
    Promise.resolve(inbox.sends.length > 0)
  );
  await until("the draft is sent", async () =>
    (await drafts()).some((row) => row.status === "sent")
  );
  await page
    .getByRole("list", { name: "Messages" })
    .getByText(REPLY)
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "sent");
  await sleep(STILL_ONE_MS);
  const gmailSends = inbox.sends.filter((send) => send.provider === "gmail");
  if (gmailSends.length !== 1) {
    throw new Error(`expected exactly one send, saw ${gmailSends.length}`);
  }
  const [sent] = gmailSends;
  const raw = sent?.raw ?? "";
  const body = Buffer.from(
    raw.split("\r\n\r\n")[1]?.replaceAll("\r\n", "") ?? "",
    "base64"
  ).toString("utf8");
  const checks = [
    raw.includes(`To: ${CUSTOMER_EMAIL}`),
    raw.includes(`Subject: Re: ${SUBJECT}`),
    raw.includes("In-Reply-To: <CAF-sam-1@mail.example.com>"),
    sent?.body.threadId === "18c2f0a1b2",
    body === REPLY,
  ];
  if (checks.includes(false)) {
    throw new Error(`the sent email isn't the approved reply:\n${raw}`);
  }
  note("one email, the approved text, threaded under Sam's email");
};

const whatsapp = async (page: Page) => {
  step("WhatsApp: connect with a token; Meta's signed webhook delivers");
  await page.goto(`${origin}/settings/connections#customer-messages`);
  await page
    .getByRole("button", { name: "Connect an account" })
    .click({ timeout: UI_TIMEOUT_MS });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: WHATSAPP_CHOICE }).click();
  await dialog.getByLabel("Phone number ID").fill(FAKE_PHONE_NUMBER_ID);
  await dialog.getByLabel("Access token").fill(FAKE_WHATSAPP_TOKEN);
  await dialog.getByLabel("App secret").fill(APP_SECRET);
  await dialog.getByRole("button", { name: "Connect WhatsApp" }).click();
  const codes = dialog.locator("code");
  await codes.nth(1).waitFor({ timeout: UI_TIMEOUT_MS });
  const webhookUrl = (await codes.nth(0).textContent()) ?? "";
  const verifyToken = (await codes.nth(1).textContent()) ?? "";
  await dialog.getByRole("button", { name: "Done" }).click();

  const check = await fetch(
    `${webhookUrl}?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=1158201444`
  );
  if ((await check.text()) !== "1158201444") {
    throw new Error("Meta's URL check failed");
  }
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: FAKE_PHONE_NUMBER_ID },
              contacts: [
                { profile: { name: "Kerry Fisher" }, wa_id: "16315551181" },
              ],
              messages: [
                {
                  from: "16315551181",
                  id: "wamid.e2e1",
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: "Can I come to the 6pm class tomorrow?" },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const unsigned = await fetch(webhookUrl, { method: "POST", body });
  if (unsigned.status !== 403) {
    throw new Error(`an unsigned webhook got ${unsigned.status}`);
  }
  const signed = await fetch(webhookUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Hub-Signature-256": await signWhatsappBody(APP_SECRET, body),
    },
    body,
  });
  if (signed.status !== 200) {
    throw new Error(`the signed webhook got ${signed.status}`);
  }
  await until("the WhatsApp message stored", async () =>
    (await rowsOf("customerMessages")).some(
      (row) => row.externalId === "wamid.e2e1"
    )
  );
  await page.goto(`${origin}/settings/connections#customer-messages`);
  await page
    .getByRole("list", { name: "Customer message accounts" })
    .getByText("Acme Gym")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "accounts");
  if (inbox.sends.some((send) => send.provider === "whatsapp")) {
    throw new Error("WhatsApp sent without an approval");
  }
  note("signed delivery stored, unsigned refused, nothing sent");
};

// ---- run --------------------------------------------------------------------------------
let exitCode = 1;
const chrome = await chromium.launch();
try {
  step("boot the host");
  const openUrl = await bootHost();
  ({ origin } = new URL(openUrl));
  const windowOptions = {
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "light" as const,
  };
  const first = await (await chrome.newContext(windowOptions)).newPage();
  first.setDefaultNavigationTimeout(STEP_TIMEOUT_MS);
  await first.goto(openUrl);
  await finishOnboarding(first);
  await first.context().close();
  const context = await chrome.newContext(windowOptions);
  await context.addInitScript(() => {
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: () => Promise.resolve(null),
      },
    });
  });
  context.setDefaultNavigationTimeout(STEP_TIMEOUT_MS);
  const page = await context.newPage();
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });

  await connectGmail(page);
  await agentDrafts(page);
  await approve(page);
  await whatsapp(page);
  exitCode = 0;
  step(`PASS (screenshots in ${SHOTS})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open
    ?.screenshot({ path: join(OUT, "inbox-failure.png") })
    .catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "model-calls.log"), modelCalls.join("\n"));
  writeFileSync(
    join(OUT, "provider-sends.json"),
    JSON.stringify(inbox.sends, null, 2)
  );
  await chrome.close();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
  inbox.stop();
}
process.exit(exitCode);
