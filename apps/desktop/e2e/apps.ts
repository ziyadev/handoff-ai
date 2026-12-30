/**
 * Apps in the real desktop app: the built host on a fake computer with a
 * scripted orchestrator model, driven in Chromium at 2x, light and dark.
 *
 * 1. "Build me a gym membership app": Handoff calls create_app with a
 *    design-system app (members table with renewal status, a sign-up form,
 *    a "who's due" page, an agent button). Apps shows its icon, name and
 *    description. Handoff adds the current members (write_app_records); a
 *    person signs one up through the form.
 * 2. "Draft Arabic renewal messages" (an ask_agent action) wakes Handoff
 *    with the members due; it writes Arabic drafts into the app's messages
 *    collection and they show on the page.
 * 3. "Redesign it": update_app patches the definition (teal, a sidebar,
 *    member cards). Same records, new version.
 * 4. "A laptop dashboard": battery, storage and CPU from this computer
 *    (the runtime's /computer/metrics; the battery is a fake power_supply
 *    folder), stats and charts that fill in while it's open.
 * 5. "A cake orders app": pages with navigation and state: a new order from
 *    its form, the board filtered, a row opens its detail page, Mark ready
 *    changes the record.
 * 6. "A front desk check-in kiosk": a spec app whose page is one custom
 *    component (the agent's own HTML) in its sandboxed frame, sharing the gym's members (a linked collection):
 *    checking a member in updates the same record the gym app shows.
 * 7. Templates: Apps' "Start from a template" makes the Gym members app,
 *    offers "Ask an agent to adapt it" with a prefilled message; with its
 *    sample records cleared it shows the empty state ("No members yet"), and its "Add the first member" form
 *    makes it go away. Then the laptop dashboard seen from a Handoff that
 *    isn't on that computer shows the computer-only empty state.
 * 8. "A studio site": a custom component with several files, three pages (one in a
 *    folder) with a shared stylesheet (and its @import), shared JS modules
 *    that import each other, and an SVG logo. Its links navigate between
 *    pages inside the sandbox, which still has no network. Then update_app
 *    edits two files (no resend of the rest) and the change shows.
 *
 * Screenshots (E2E_OUT): apps-<name>-<light|dark>.png.
 *
 * Run: bun apps/desktop/e2e/apps.ts (after `bun run build:resources`).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { FrameLocator, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import {
  gymApp,
  gymRedesign,
  kioskSpecApp,
  laptopApp,
  ordersApp,
  sampleClasses,
  sampleMembers,
  studioEdits,
  studioSpecApp,
} from "../../../packages/backend/tests/fixtures/apps.ts";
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

const FAKE_LLM_PORT = 14_988;
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 60_000;
const SETTLE_MS = 800;
const POLL_MS = 250;
const READINGS_WAIT_MS = 12_000;

const GYM_ASK = "build me a gym membership app";
const MEMBERS_ASK = "add my current members";
const REDESIGN_ASK = "redesign the gym app";
const LAPTOP_ASK = "make a laptop analytics dashboard";
const ORDERS_ASK = "make me a cake orders app";
const KIOSK_ASK = "make a front desk check-in kiosk";
const STUDIO_ASK = "make a website-style app for my studio";
const STUDIO_EDIT_ASK = "rename the studio app";
const APP_ACTION = "a person used the app";
const GYM_REPLY = "Your gym app is ready in Apps.";
const MEMBERS_REPLY = "Added your 5 members.";
const DRAFTS_REPLY = "The Arabic drafts are in the app.";
const REDESIGN_REPLY = "Redesigned: teal, a sidebar and member cards.";
const LAPTOP_REPLY = "Your laptop dashboard is ready.";
const ORDERS_REPLY = "Your orders app is ready.";
const KIOSK_REPLY = "The check-in kiosk is ready.";
const STUDIO_REPLY = "Your studio app is ready: three pages.";
const STUDIO_EDIT_REPLY = "Renamed it Pulse Studio Nine, in pink.";
const ID_IN_RESULT = /"artifactId":"(?<id>[^"]+)"/u;
const CHAT_URL = /\/chat\//u;
const APP_URL = /\/artifacts\//u;
const TEMPLATE_NAME = "Gym members";
const TEMPLATE_MEMBER = "Rana Aziz";

const OUT = process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-apps-"));
mkdirSync(OUT, { recursive: true });

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const note = (text: string) => process.stdout.write(`  ${text}\n`);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const localDay = (): string => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
};
const TODAY = localDay();

// ---- fake computer (a battery too) and model ---------------------------------------
const { dataDir, home, hostEnvironment } = makeFakeComputer(OUT, "path");
const powerDir = join(home, "power_supply");
mkdirSync(join(powerDir, "BAT0"), { recursive: true });
writeFileSync(join(powerDir, "BAT0", "capacity"), "76\n");
writeFileSync(join(powerDir, "BAT0", "status"), "Discharging\n");

const modelCalls: string[] = [];
const EVENTS_HEADING = "New events:";

const lastUser = (messages: ChatMessage[]): string => {
  const user = messages.findLast((message) => message.role === "user");
  const text = user ? messageText(user) : "";
  const at = text.lastIndexOf(EVENTS_HEADING);
  return at === -1 ? text : text.slice(at);
};

/** The id from the tool result that made (or updated) `title`. */
const appIdOf = (messages: ChatMessage[], title: string): string => {
  for (const message of messages) {
    const text = messageText(message);
    if (message.role === "tool" && text.includes(`"title":"${title}"`)) {
      const id = ID_IN_RESULT.exec(text)?.groups?.id;
      if (id) {
        return id;
      }
    }
  }
  return "";
};

const once = (turn: string[], tool: string, call: Step, reply: string): Step =>
  turn.includes(tool) ? { text: reply } : call;

const ARABIC = (name: string) =>
  `مرحبا ${name}، نذكرك بأن اشتراكك في آيرون هاوس يتجدد قريبا. نتطلع لرؤيتك!`;

/** Woken by the Draft button: drafts for each member in the records CSV. */
const draftsTurn = (
  request: ChatRequest,
  ask: string,
  turn: string[]
): Step => {
  if (turn.includes("write_app_records")) {
    return { text: DRAFTS_REPLY };
  }
  // The members due come with the wake, as CSV; draft for each named.
  const names = sampleMembers(TODAY)
    .map((member) => member.name)
    .filter((name) => ask.includes(name));
  return toolCall("write_app_records", {
    app_id: appIdOf(request.messages, gymApp.name),
    collection: "messages",
    add: names.map((name) => ({ member: name, message: ARABIC(name) })),
  });
};

const chatScript = (request: ChatRequest): Step => {
  const raw = lastUser(request.messages);
  const ask = raw.toLowerCase();
  const turn = turnTools(request.messages);
  const gymId = () => appIdOf(request.messages, gymApp.name);
  if (ask.includes(APP_ACTION)) {
    return draftsTurn(request, raw, turn);
  }
  if (ask.includes(GYM_ASK)) {
    return once(
      turn,
      "create_app",
      toolCall("create_app", { app: gymApp }),
      GYM_REPLY
    );
  }
  if (ask.includes(MEMBERS_ASK)) {
    return once(
      turn,
      "write_app_records",
      toolCall("write_app_records", {
        app_id: gymId(),
        collection: "members",
        add: sampleMembers(TODAY).slice(0, 4),
      }),
      MEMBERS_REPLY
    );
  }
  if (ask.includes(REDESIGN_ASK)) {
    return once(
      turn,
      "update_app",
      toolCall("update_app", {
        app_id: gymId(),
        patch: gymRedesign,
        change: "Teal, a sidebar and member cards",
      }),
      REDESIGN_REPLY
    );
  }
  if (ask.includes(LAPTOP_ASK)) {
    return once(
      turn,
      "create_app",
      toolCall("create_app", { app: laptopApp }),
      LAPTOP_REPLY
    );
  }
  if (ask.includes(ORDERS_ASK)) {
    return once(
      turn,
      "create_app",
      toolCall("create_app", { app: ordersApp }),
      ORDERS_REPLY
    );
  }
  if (ask.includes(KIOSK_ASK)) {
    return once(
      turn,
      "create_app",
      toolCall("create_app", { app: kioskSpecApp(gymId()) }),
      KIOSK_REPLY
    );
  }
  if (ask.includes(STUDIO_ASK)) {
    if (!turn.includes("create_app")) {
      return toolCall("create_app", { app: studioSpecApp });
    }
    if (!turn.includes("write_app_records")) {
      return toolCall("write_app_records", {
        app_id: appIdOf(request.messages, studioSpecApp.name),
        collection: "classes",
        add: sampleClasses,
      });
    }
    return { text: STUDIO_REPLY };
  }
  if (ask.includes(STUDIO_EDIT_ASK)) {
    return once(
      turn,
      "update_app",
      toolCall("update_app", {
        app_id: appIdOf(request.messages, studioSpecApp.name),
        files: studioEdits,
        component: "site",
        change: "Renamed, pink accent",
      }),
      STUDIO_EDIT_REPLY
    );
  }
  return { text: "Okay." };
};

const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  const tools = new Set(request.tools?.map((tool) => tool.function.name));
  const next: Step = tools.has("create_app")
    ? chatScript(request)
    : { text: "Gym apps" };
  modelCalls.push("text" in next ? `text: ${next.text}` : next.function.name);
  return stepResponse(request, next, signal);
});

// ---- host ----------------------------------------------------------------------------
const hostLog: string[] = [];
let host: RunningHost | undefined;

const bootHost = async (): Promise<string> => {
  host = startHost(
    dataDir,
    {
      ...hostEnvironment(),
      HANDOFF_EXIT_ON_STDIN_CLOSE: "1",
      HANDOFF_POWER_SUPPLY_DIR: powerDir,
    },
    hostLog
  );
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: llm.url });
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
  await page.screenshot({ path: join(OUT, `apps-${name}.png`) });
  note(`screenshot apps-${name}.png`);
};

/** The same view in light and dark (the theme follows the system here). */
const shotBoth = async (
  page: Page,
  name: string,
  ready: () => Promise<void>
) => {
  for (const scheme of ["light", "dark"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: one theme, then the other.
    await page.emulateMedia({ colorScheme: scheme });
    await page.reload();
    await ready();
    await shot(page, `${name}-${scheme}`);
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

let chatUrl = "";
let origin = "";

/** Says something in the chat (a new one from Home the first time). */
const say = async (page: Page, text: string, reply: string) => {
  if (chatUrl) {
    await page.goto(chatUrl);
  } else {
    await page.goto(`${origin}/dashboard`);
  }
  const box = page.getByLabel("Message Handoff");
  await box.fill(text);
  await box.press("Enter");
  if (!chatUrl) {
    await page.waitForURL(CHAT_URL, { timeout: STEP_TIMEOUT_MS });
    chatUrl = page.url();
  }
  await page.getByText(reply).last().waitFor({ timeout: STEP_TIMEOUT_MS });
};

const appRow = async (title: string) => {
  const rows = await rowsOf("artifacts");
  const found = rows.find((row) => row.title === title);
  if (!found) {
    throw new Error(`no app "${title}"`);
  }
  return found;
};

const openApp = async (page: Page, title: string) => {
  const app = await appRow(title);
  await page.goto(`${origin}/artifacts/${String(app._id)}`);
  await page
    .locator(`[data-app="${title}"], [data-custom-app]`)
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  return String(app._id);
};

const gymBuilt = async (page: Page) => {
  step("Gym: create_app, Apps shows icon, name and description");
  await say(page, `Please ${GYM_ASK}.`, GYM_REPLY);
  const app = await appRow(gymApp.name);
  const card = app.app as { icon?: string; accent?: string } | undefined;
  if (app.kind !== "app" || card?.icon !== "dumbbell") {
    throw new Error(
      `the gym app wasn't stored as an app: ${JSON.stringify(app)}`
    );
  }
  await page.goto(`${origin}/apps`);
  await page
    .getByRole("heading", { name: gymApp.name })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByText(gymApp.description).waitFor();
  await page.locator('[data-app-icon="dumbbell"]').first().waitFor();
  note("Apps: dumbbell icon, name and description");

  step("Gym: the agent adds members; a person signs one up in the form");
  await say(page, `Please ${MEMBERS_ASK}.`, MEMBERS_REPLY);
  await openApp(page, gymApp.name);
  await page
    .getByRole("button", { name: "Sign up", exact: true })
    .first()
    .click();
  const form = page.getByRole("form", { name: "New member" });
  await form.waitFor({ timeout: UI_TIMEOUT_MS });
  const [, , , , fifth] = sampleMembers(TODAY);
  await form.getByLabel("Name").fill(String(fifth?.name));
  await form.getByLabel("Phone").fill(String(fifth?.phone));
  await form.getByLabel("Renews on").fill(String(fifth?.renews));
  await form.getByRole("button", { name: "Sign up" }).click();
  await until(
    "5 members stored",
    async () => (await rowsOf("artifactRows")).length === 5
  );
  await page.getByRole("button", { name: "Members", exact: true }).click();
  const table = page.getByRole("region", { name: "Members", exact: true });
  await table.getByRole("cell", { name: String(fifth?.name) }).waitFor({
    timeout: UI_TIMEOUT_MS,
  });
  await table.getByText("Expired").first().waitFor();
  await table.getByText("Due soon").first().waitFor();
  note("5 members; renewal status derived (Active, Due soon, Expired)");
  await page.getByLabel("Find a member").fill("lin");
  await table.getByRole("cell", { name: "Lina Saleh" }).waitFor();
  if ((await table.getByRole("row").count()) !== 2) {
    throw new Error("search didn't filter the members");
  }
  note("search filters through state");
  await shotBoth(page, "gym-members", async () => {
    await page
      .getByRole("region", { name: "Members", exact: true })
      .waitFor({ timeout: UI_TIMEOUT_MS });
  });
};

const gymDrafts = async (page: Page) => {
  step("Who's due: the agent button drafts Arabic renewal messages");
  const id = await openApp(page, gymApp.name);
  await page.getByRole("button", { name: "Who's due" }).click();
  await page.getByText("Yousef Karim").waitFor({ timeout: UI_TIMEOUT_MS });
  await page
    .getByRole("button", { name: "Draft Arabic renewal messages" })
    .click();
  await page
    .getByText("Asked. The drafts will show up below.")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const drafts = page.getByRole("region", { name: "Renewal messages" });
  await drafts.getByText("مرحبا").first().waitFor({ timeout: STEP_TIMEOUT_MS });
  const messages = (await rowsOf("artifactRows")).filter(
    (row) => row.collection === "messages" && row.artifactId === id
  );
  if (messages.length !== 3) {
    throw new Error(
      `expected 3 drafts (the members due), got ${messages.length}`
    );
  }
  note("3 Arabic drafts written by the agent, shown in the app");
  await shotBoth(page, "gym-due", async () => {
    await page.getByRole("button", { name: "Who's due" }).click();
    await page
      .getByRole("region", { name: "Renewal messages" })
      .getByText("مرحبا")
      .first()
      .waitFor({ timeout: UI_TIMEOUT_MS });
  });
};

const gymRedesigned = async (page: Page) => {
  step("Redesign: update_app patches layout and colours; records stay");
  await say(
    page,
    `Please ${REDESIGN_ASK}: teal, a sidebar, member cards.`,
    REDESIGN_REPLY
  );
  const app = await appRow(gymApp.name);
  const card = app.app as { accent?: string };
  if (app.latestVersion !== 2 || card.accent !== "teal") {
    throw new Error(
      `not redesigned: v${String(app.latestVersion)} ${card.accent}`
    );
  }
  await openApp(page, gymApp.name);
  const nav = page.getByRole("navigation", { name: "App pages" });
  await nav.waitFor({ timeout: UI_TIMEOUT_MS });
  if ((await page.locator("[data-app] table").count()) > 0) {
    throw new Error("the members table is still there after the redesign");
  }
  await page.getByText("Omar Haddad").first().waitFor();
  note("v2: teal accent, sidebar pages, member cards, same 5 members");
  await shotBoth(page, "gym-redesign", async () => {
    await page
      .getByText("Omar Haddad")
      .first()
      .waitFor({ timeout: UI_TIMEOUT_MS });
  });
};

const laptop = async (page: Page) => {
  step("Laptop dashboard: battery, storage and CPU from this computer");
  await say(page, `Please ${LAPTOP_ASK}.`, LAPTOP_REPLY);
  await openApp(page, laptopApp.name);
  const battery = page.locator('[data-stat="Battery"]');
  await battery.getByText("76%").waitFor({ timeout: UI_TIMEOUT_MS });
  await page.locator('[data-stat="CPU"]').getByText("%").waitFor();
  await page.locator('[data-chart="bar"]').first().waitFor();
  await page.waitForTimeout(READINGS_WAIT_MS);
  if ((await page.locator('[data-chart="line"] svg path').count()) < 2) {
    throw new Error("the CPU chart has no lines");
  }
  note(
    "battery 76% (fake power supply), CPU and storage read live; charts drawn"
  );
  await shotBoth(page, "laptop", async () => {
    await page
      .locator('[data-stat="Battery"]')
      .getByText("76%")
      .waitFor({ timeout: UI_TIMEOUT_MS });
    await page.waitForTimeout(READINGS_WAIT_MS);
  });
};

const orders = async (page: Page) => {
  step("Orders: pages, navigation and state");
  await say(page, `Please ${ORDERS_ASK}.`, ORDERS_REPLY);
  await openApp(page, ordersApp.name);
  await page.getByRole("button", { name: "New order" }).click();
  const form = page.getByRole("form", { name: "New order" });
  await form.getByLabel("Customer").fill("Maya");
  await form.getByLabel("Cake").fill("Lemon drizzle");
  await form.getByLabel("Price").fill("42");
  await form.getByRole("button", { name: "Save order" }).click();
  const table = page.getByRole("region", { name: "Orders", exact: true });
  await table.getByText("Lemon drizzle").waitFor({ timeout: UI_TIMEOUT_MS });
  note("saved from the New order page; after_submit went back to Orders");
  await table.getByRole("button", { name: "Maya" }).click();
  await page
    .getByRole("button", { name: "Mark ready" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByText("Lemon drizzle").first().waitFor();
  await shot(page, "orders-detail-dark");
  await page.getByRole("button", { name: "Mark ready" }).click();
  await until("the order marked ready", async () =>
    (await rowsOf("artifactRows")).some(
      (row) => (row.values as Record<string, unknown>).status === "Ready"
    )
  );
  await page.getByRole("button", { name: "All orders" }).click();
  await page.getByRole("radio", { name: "Ready" }).click();
  await table.getByText("Lemon drizzle").waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByRole("radio", { name: "New" }).click();
  await table.getByText("No orders here.").waitFor({ timeout: UI_TIMEOUT_MS });
  note(
    "row click opened its detail; Mark ready updated it; the filter is state"
  );
  await page.getByRole("radio", { name: "All" }).click();
  await shotBoth(page, "orders", async () => {
    await page
      .getByRole("region", { name: "Orders", exact: true })
      .getByText("Lemon drizzle")
      .waitFor({ timeout: UI_TIMEOUT_MS });
  });
};

const kioskFrame = (page: Page): FrameLocator =>
  page.frameLocator("[data-custom-app]");

const kiosk = async (page: Page) => {
  step("Kiosk: a custom app sharing the gym's members");
  await say(page, `Please ${KIOSK_ASK} for the gym.`, KIOSK_REPLY);
  const app = await appRow(kioskSpecApp("").name);
  if ((app.app as { kind?: string }).kind !== "spec") {
    throw new Error("the kiosk isn't a spec app with a custom component");
  }
  await openApp(page, app.title as string);
  const frame = kioskFrame(page);
  await frame.getByText("Omar Haddad").waitFor({ timeout: UI_TIMEOUT_MS });
  await frame.getByLabel("Your name").fill("omar");
  await frame.getByRole("button", { name: "Check in" }).click();
  await frame
    .getByText("Welcome, Omar Haddad!")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await until("Omar checked in", async () =>
    (await rowsOf("artifactRows")).some((row) => {
      const values = row.values as Record<string, unknown>;
      return (
        values.name === "Omar Haddad" &&
        values.last_visit === TODAY &&
        values.visits === 15
      );
    })
  );
  note("check-in wrote visits 15 and today to the gym's own member record");
  await frame.getByLabel("Your name").fill("");
  await shotBoth(page, "kiosk", async () => {
    await kioskFrame(page)
      .getByText("Omar Haddad")
      .waitFor({ timeout: UI_TIMEOUT_MS });
  });
  await openApp(page, gymApp.name);
  await page.getByText("Omar Haddad").first().waitFor();
  note("the gym app shows the same members");
  await page.goto(`${origin}/apps`);
  await page
    .getByRole("heading", { name: app.title as string })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shotBoth(page, "list", async () => {
    await page
      .getByRole("heading", { name: app.title as string })
      .waitFor({ timeout: UI_TIMEOUT_MS });
  });
};

const studioFrame = (page: Page): FrameLocator =>
  page.frameLocator("[data-custom-app]");

const onPage = async (page: Page, path: string) => {
  await page
    .locator(`[data-custom-app-page="${path}"]`)
    .waitFor({ timeout: UI_TIMEOUT_MS });
};

const accentOf = async (page: Page): Promise<string> =>
  await studioFrame(page)
    .locator('.studio-nav a[aria-current="page"]')
    .evaluate((link) => getComputedStyle(link).backgroundColor);

const STUDIO_VIOLET = "rgb(124, 58, 237)";
const STUDIO_PINK = "rgb(219, 39, 119)";

const studio = async (page: Page) => {
  step("Studio: a multi-file custom app (pages, shared CSS and JS, an image)");
  await say(page, `Please ${STUDIO_ASK}.`, STUDIO_REPLY);
  const app = await appRow(studioSpecApp.name);
  if ((app.app as { kind?: string }).kind !== "spec") {
    throw new Error("the studio isn't a spec app with a custom component");
  }
  await openApp(page, studioSpecApp.name);
  await onPage(page, "index.html");
  const frame = studioFrame(page);
  await frame
    .getByText("3 classes, 18 spots open")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await frame.getByText("Pulse Studio", { exact: true }).waitFor();
  if ((await accentOf(page)) !== STUDIO_VIOLET) {
    throw new Error(
      `the shared stylesheet didn't load: ${await accentOf(page)}`
    );
  }
  const logoWidth = await frame
    .locator(".studio-brand img")
    .evaluate((img) => (img as HTMLImageElement).naturalWidth);
  if (logoWidth === 0) {
    throw new Error("the logo (handoff.asset) didn't load");
  }
  const network = await frame.locator("body").evaluate(() =>
    fetch("https://example.com/").then(
      () => "reached",
      () => "blocked"
    )
  );
  if (network !== "blocked") {
    throw new Error("the multi-file app reached the network");
  }
  note(
    "home: modules imported each other, records read, @import CSS, logo; no network"
  );

  await frame
    .getByRole("navigation", { name: "Studio pages" })
    .getByRole("link", { name: "Classes" })
    .click();
  await onPage(page, "classes.html");
  await frame
    .getByRole("cell", { name: "Power HIIT" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  if ((await accentOf(page)) !== STUDIO_VIOLET) {
    throw new Error("the classes page lost the shared stylesheet");
  }
  await shot(page, "multi-classes");
  await frame.getByRole("link", { name: "Meet the team" }).click();
  await onPage(page, "pages/about.html");
  await frame
    .getByRole("heading", { name: "About the studio" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  const aboutLogo = await frame
    .getByAltText("Pulse Studio logo")
    .evaluate((img) => (img as HTMLImageElement).naturalWidth);
  if (aboutLogo === 0) {
    throw new Error("../img/logo.svg didn't resolve from pages/about.html");
  }
  await frame.getByRole("link", { name: "Back to today" }).click();
  await onPage(page, "index.html");
  await frame
    .getByText("3 classes, 18 spots open")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  note("navigated home → classes → pages/about.html#team → home");

  step("Studio: update_app edits two files; the change shows");
  await say(page, `Please ${STUDIO_EDIT_ASK}: Nine, pink.`, STUDIO_EDIT_REPLY);
  const edited = await appRow(studioSpecApp.name);
  if (edited.latestVersion !== 2) {
    throw new Error(`expected version 2, got ${String(edited.latestVersion)}`);
  }
  await openApp(page, studioSpecApp.name);
  await onPage(page, "index.html");
  await frame
    .getByText("Pulse Studio Nine", { exact: true })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  if ((await accentOf(page)) !== STUDIO_PINK) {
    throw new Error(`the edited tokens didn't apply: ${await accentOf(page)}`);
  }
  await frame
    .getByRole("navigation", { name: "Studio pages" })
    .getByRole("link", { name: "Classes" })
    .click();
  await onPage(page, "classes.html");
  await frame
    .getByRole("cell", { name: "Power HIIT" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await frame.getByText("Pulse Studio Nine", { exact: true }).waitFor();
  note(
    "v2: the brand (js/nav.js) and accent (css/tokens.css) changed everywhere"
  );
  await shot(page, "multi-edited");
};

const templates = async (page: Page) => {
  step(
    "Templates: pick Gym members, adapt offered, samples cleared, empty until a record"
  );
  await page.goto(`${origin}/apps`);
  const gallery = page.getByRole("region", { name: "Start from a template" });
  await gallery.waitFor({ timeout: UI_TIMEOUT_MS });
  for (const id of [
    "gym_members",
    "shop_orders",
    "leads",
    "bookings",
    "expenses",
    "team_tasks",
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: one tile at a time.
    await gallery.locator(`[data-app-template="${id}"]`).waitFor();
  }
  await shot(page, "tpl-gallery");
  await page
    .getByRole("button", { name: `Use the ${TEMPLATE_NAME} template` })
    .click();
  await page.waitForURL(APP_URL, { timeout: UI_TIMEOUT_MS });
  const dialog = page.getByRole("dialog", { name: "Ask an agent to adapt it" });
  await dialog.waitFor({ timeout: UI_TIMEOUT_MS });
  const prompt = await dialog.getByLabel("Message to the agent").inputValue();
  if (!prompt.includes(`Adapt my "${TEMPLATE_NAME}" app`)) {
    throw new Error(`the adapt prompt isn't prefilled: ${prompt}`);
  }
  note("made from the template; adapt offered with a prefilled message");
  await dialog.getByRole("button", { name: "Not now" }).click();
  await dialog.waitFor({ state: "hidden" });
  // It comes with sample records; cleared, it's empty until a first member.
  const samples = page.locator("[data-app-samples]");
  await samples.getByRole("button", { name: "Clear sample records" }).click();
  await samples.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  await until("the samples cleared", async () => {
    const made = await appRow(TEMPLATE_NAME);
    return made?.rowCount === 0;
  });
  const app = await appRow(TEMPLATE_NAME);
  const thread = (await rowsOf("threads")).find(
    (row) => row._id === app.threadId
  );
  if (thread?.kind !== "chat" || app.rowCount !== 0) {
    throw new Error(
      `the template app isn't an empty app in a chat: ${String(thread?.kind)}`
    );
  }
  const empty = page.locator('[data-app-empty="records"]');
  await empty.getByText("No members yet").waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "tpl-empty");
  await empty.getByRole("button", { name: "Add the first member" }).click();
  const form = page.getByRole("form", { name: "New member" });
  await form.waitFor({ timeout: UI_TIMEOUT_MS });
  await form.getByLabel("Name").fill(TEMPLATE_MEMBER);
  await form.getByRole("button", { name: "Sign up" }).click();
  await until("the first member stored", async () =>
    (await rowsOf("artifactRows")).some(
      (row) =>
        row.artifactId === app._id &&
        (row.values as Record<string, unknown>).name === TEMPLATE_MEMBER
    )
  );
  await page
    .getByRole("region", { name: "Members", exact: true })
    .getByRole("cell", { name: TEMPLATE_MEMBER })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  if ((await page.locator("[data-app-empty]").count()) !== 0) {
    throw new Error("the empty state is still there after the first member");
  }
  note("added the first member from its form; the empty state went away");
  await shot(page, "tpl-app");

  step("Computer-only app seen from elsewhere: says where to open it");
  const adminKey = adminKeyOf(dataDir);
  await setDeploymentEnv(adminKey, { HANDOFF_DESKTOP: "0" });
  try {
    await openApp(page, laptopApp.name);
    const elsewhere = page.locator('[data-app-empty="elsewhere"]');
    await elsewhere
      .getByText("This app shows one computer")
      .waitFor({ timeout: UI_TIMEOUT_MS });
    await elsewhere.getByText("Open Handoff on that computer").waitFor();
    note("the laptop dashboard explains it only shows on that computer");
    await shot(page, "tpl-computer");
  } finally {
    await setDeploymentEnv(adminKey, { HANDOFF_DESKTOP: "1" });
  }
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
    colorScheme: "dark" as const,
  };
  const first = await (await chrome.newContext(windowOptions)).newPage();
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
  const page = await context.newPage();
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });

  await gymBuilt(page);
  await gymDrafts(page);
  await gymRedesigned(page);
  await laptop(page);
  await orders(page);
  await kiosk(page);
  await templates(page);
  await studio(page);
  exitCode = 0;
  step(`PASS (screenshots in ${OUT})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open
    ?.screenshot({ path: join(OUT, "apps-failure.png") })
    .catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "model-calls.log"), modelCalls.join("\n"));
  await chrome.close();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
}
process.exit(exitCode);
