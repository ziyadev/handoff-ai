/**
 * Apps from Handoff's own components, end to end, on a Claude subscription
 * (the runtime's real LLM gateway and pi-ai's Anthropic provider, against
 * the stand-in Anthropic API that holds requests to the real API's rules):
 *
 * 1. "Make a simple form for getting emails, names and phone numbers,
 *    supporting Arabic, English and French with toggle buttons". Claude
 *    first reaches for a hand-written custom app: create_app's shape
 *    refuses it (custom code only goes in a component of a standard app),
 *    so it sends the form as form_app. The app is a spec app drawn with the
 *    built-in components: a bad email is refused under the field, the
 *    language toggle switches every text, Arabic flips the page right to
 *    left, and a contact sent in Arabic is stored.
 * 2. "My contacts: one menu per row, pick several, delete from a bar": a
 *    contacts desk (search, filters, sort, pages, columns, a ⋯ menu per
 *    row, select several, a floating bar with bulk actions). The ⋯ menu
 *    marks one contacted; two picked rows are deleted from the bar.
 * 3. A custom component with plain HTML (no classes) picks up Handoff's
 *    look: its button, input and text use the theme's tokens and font.
 *
 * Run: `bun apps/desktop/e2e/app-kit.ts` (after build:resources), with
 * E2E_OUT for the data and E2E_SHOTS for the screenshots (2x):
 * form-native-en.png, form-native-ar.png, table-bulk.png, and more.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import {
  contactForm,
  contactsDeskApp,
  sampleContacts,
} from "../../../packages/backend/tests/fixtures/apps.ts";
import type { StandinReply } from "../../../packages/runtime/test/support/anthropic-standin.ts";
import {
  answeredTools,
  startAnthropicStandin,
} from "../../../packages/runtime/test/support/anthropic-standin.ts";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, tableRows } from "./lib/host.ts";

const OUT = process.env.E2E_OUT ?? join(process.cwd(), "e2e-out-app-kit");
const SHOTS = process.env.E2E_SHOTS ?? OUT;
mkdirSync(SHOTS, { recursive: true });
const GATEWAY_PORT = Number(process.env.E2E_GATEWAY_PORT ?? 15_037);
const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 30_000;
const HOST_TIMEOUT_MS = 240_000;
const POLL_MS = 250;
const SETTLE_MS = 700;
const WINDOW = { width: 1280, height: 900 };
const CLAUDE_CODE = /^Your Claude account/u;
const TODAY = new Date().toISOString().slice(0, 10);
const OMAR_ROW = /Omar Fayez/u;
const LAYLA_ROW = /Layla Haddad/u;
const SARA_ROW = /Sara Nasser/u;
const ARTIFACT_ID = /artifactId\\?":\\?"(?<id>[^"\\]+)/gu;

const FORM_ASK =
  "Make a simple form for getting emails, names and phone numbers, supporting Arabic, English and French with toggle buttons.";
const FORM_REPLY = "Your contact form is ready in Apps, in three languages.";
const DESK_ASK =
  "Now a desk for my contacts: one dropdown menu per row, let me select several rows and delete them from a floating bar.";
const DESK_REPLY = "Your Contacts Desk is ready with 6 contacts.";
const WIDGET_ASK = "Add a little quick-note widget, written by hand.";
const WIDGET_REPLY = "Added a quick-note widget.";
const ASKS = [FORM_ASK, DESK_ASK, WIDGET_ASK];

/** What Claude would hand-write first: its own page, its own colours. */
const HANDMADE_FORM = {
  kind: "custom",
  name: "Contact Form",
  description: "Collect names, emails and phone numbers.",
  icon: "mail",
  accent: "blue",
  html: '<style>button{background:#2563eb;color:#fff}</style><form><input placeholder="Name"><button>Send</button></form>',
};

/** A spec app around one custom component written with plain HTML. */
const NOTE_WIDGET_APP = {
  kind: "spec",
  name: "Quick Notes",
  description: "Jot a note; the latest ones stay below.",
  icon: "note",
  accent: "violet",
  collections: {
    notes: {
      label: "Notes",
      fields: [{ key: "text", label: "Note", type: "text", required: true }],
    },
  },
  sources: {
    notes: {
      kind: "records",
      collection: "notes",
      sort: { field: "_created", dir: "desc" },
    },
  },
  pages: [{ id: "home", title: "Notes", children: ["pad", "list"] }],
  components: {
    pad: {
      type: "custom",
      height: "sm",
      html: '<h2>Quick note</h2><p><small>Written by hand, styled by Handoff.</small></p><form id="f"><label>Note <input id="note" name="note" placeholder="Call Layla back"></label><p><button type="submit">Save note</button> <button type="button" id="clear">Clear</button></p></form><script>document.getElementById("f").onsubmit=async(e)=>{e.preventDefault();const v=document.getElementById("note").value.trim();if(v){await handoff.records.add("notes",{text:v});document.getElementById("note").value=""}};document.getElementById("clear").onclick=()=>{document.getElementById("note").value=""};</script>',
    },
    list: {
      type: "list",
      source: "notes",
      title: "text",
      meta: "_created",
      meta_format: "relative_date",
      icon: "note",
    },
  },
};

const step = (text: string) => process.stdout.write(`\n▶ ${text}\n`);
const expect = (ok: boolean, what: string) => {
  if (!ok) {
    throw new Error(what);
  }
  process.stdout.write(`  ✓ ${what}\n`);
};
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Of the asks in `text`, the one the person made last. */
const newestAsk = (text: string): string | undefined => {
  let best: string | undefined;
  let at = -1;
  for (const ask of ASKS) {
    const index = text.lastIndexOf(ask);
    if (index > at) {
      at = index;
      best = ask;
    }
  }
  return best;
};

/** The newest app id a tool result in this turn handed back. */
const newestAppId = (body: Record<string, unknown>): string => {
  const text = JSON.stringify(body.messages);
  const ids = [...text.matchAll(ARTIFACT_ID)].map((each) => each.groups?.id);
  return ids.at(-1) ?? "";
};

/** The last message's text (a tool's result, mid-turn). */
/** The newest tool result's text (the request may end with other entries). */
const lastMessage = (body: Record<string, unknown>): string => {
  const messages = (body.messages as unknown[] | undefined) ?? [];
  const results = messages.filter((message) =>
    JSON.stringify(message).includes('"tool_result"')
  );
  return JSON.stringify(results.at(-1) ?? "");
};

let refusedCustom = "";

const replyThenWait = (answered: string[]): StandinReply | undefined => {
  if (answered.includes("post_message")) {
    return {
      tools: [
        { name: "wait", input: { on: "person", reason: "their next message" } },
      ],
    };
  }
  return undefined;
};

/** The form: a hand-written app first (refused), then form_app. */
const formStep = (
  body: Record<string, unknown>,
  answered: string[]
): StandinReply => {
  const done = replyThenWait(answered);
  if (done) {
    return done;
  }
  if (answered.includes("create_app")) {
    const result = lastMessage(body);
    if (result.includes("artifactId")) {
      return { tools: [{ name: "post_message", input: { text: FORM_REPLY } }] };
    }
    refusedCustom = result;
    return {
      thinking: ["The custom page was refused: form_app it is. "],
      tools: [{ name: "create_app", input: { form_app: contactForm } }],
    };
  }
  return {
    thinking: ["A form with three languages. I'll hand-write a page. "],
    tools: [{ name: "create_app", input: { app: HANDMADE_FORM } }],
  };
};

const deskStep = (
  body: Record<string, unknown>,
  answered: string[]
): StandinReply => {
  const done = replyThenWait(answered);
  if (done) {
    return done;
  }
  if (answered.includes("write_app_records")) {
    return { tools: [{ name: "post_message", input: { text: DESK_REPLY } }] };
  }
  if (answered.includes("create_app")) {
    return {
      tools: [
        {
          name: "write_app_records",
          input: {
            app_id: newestAppId(body),
            collection: "contacts",
            add: sampleContacts(TODAY),
          },
        },
      ],
    };
  }
  return {
    thinking: ["The table kit has menus, selection and a bulk bar. "],
    tools: [{ name: "create_app", input: { app: contactsDeskApp } }],
  };
};

const widgetStep = (answered: string[]): StandinReply => {
  const done = replyThenWait(answered);
  if (done) {
    return done;
  }
  if (answered.includes("create_app")) {
    return { tools: [{ name: "post_message", input: { text: WIDGET_REPLY } }] };
  }
  return {
    tools: [{ name: "create_app", input: { app: NOTE_WIDGET_APP } }],
  };
};

const answerFor = (body: Record<string, unknown>): StandinReply => {
  if (!(Array.isArray(body.tools) && body.tools.length > 0)) {
    return { text: "Contact form" };
  }
  const answered = answeredTools(body);
  const ask = newestAsk(JSON.stringify(body.messages));
  if (ask === DESK_ASK) {
    return deskStep(body, answered);
  }
  if (ask === WIDGET_ASK) {
    return widgetStep(answered);
  }
  return formStep(body, answered);
};

// ---- the app ----------------------------------------------------------------------------------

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

const rowsOf = async (table: string) =>
  await tableRows(adminKeyOf(dataDir), table, 500);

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

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  process.stdout.write(`  screenshot ${name}.png\n`);
};

let chatUrl = "";
let origin = "";

const say = async (page: Page, text: string, reply: string) => {
  await page.goto(chatUrl || `${origin}/dashboard`);
  const box = page.getByLabel("Message Handoff");
  await box.waitFor({ timeout: UI_TIMEOUT_MS });
  await box.fill(text);
  await box.press("Enter");
  if (!chatUrl) {
    await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
      timeout: STEP_TIMEOUT_MS,
    });
    chatUrl = page.url();
  }
  await page.getByText(reply).last().waitFor({ timeout: STEP_TIMEOUT_MS });
};

const appRow = async (title: string) => {
  const found = (await rowsOf("artifacts")).find((row) => row.title === title);
  if (!found) {
    throw new Error(`no app "${title}"`);
  }
  return found;
};

const definitionOf = async (appId: string) => {
  const versions = (await rowsOf("artifactVersions")).filter(
    (row) => row.artifactId === appId
  );
  const [latest] = versions.sort(
    (a, b) => Number(b.version) - Number(a.version)
  );
  const content = latest?.content as { definition?: string } | undefined;
  return JSON.parse(content?.definition ?? "{}") as {
    components?: Record<string, { type: string }>;
    kind?: string;
  };
};

const openApp = async (page: Page, title: string) => {
  const app = await appRow(title);
  await page.goto(`${origin}/artifacts/${String(app._id)}`);
  await page
    .locator(`[data-app="${title}"]`)
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  return String(app._id);
};

const contactsIn = async (appId: string) =>
  (await rowsOf("artifactRows")).filter((row) => row.artifactId === appId);

const multilingualForm = async (page: Page) => {
  step("the multilingual contact form: built-in components, not custom");
  await say(page, FORM_ASK, FORM_REPLY);
  expect(
    refusedCustom.length > 0 && !refusedCustom.includes("artifactId"),
    "the hand-written custom app was refused by create_app's shape"
  );
  const appId = await openApp(page, contactForm.name);
  const definition = await definitionOf(appId);
  expect(definition.kind === "spec", "it's a spec (standard) app");
  const types = Object.values(definition.components ?? {}).map(
    (each) => each.type
  );
  expect(
    types.includes("form") && !types.includes("custom"),
    `drawn with built-in components only (${types.join(", ")})`
  );
  expect(
    (await rowsOf("artifacts")).filter((row) => row.kind === "app").length ===
      1,
    "one app: nothing hand-made was stored"
  );
  const app = page.locator(`[data-app="${contactForm.name}"]`);
  const form = page.getByRole("form", { name: "Get in touch" });
  await form.getByLabel("Name").fill("Layla Haddad");
  await form.getByLabel("Email").fill("layla@");
  await form.getByLabel("Email").blur();
  await form
    .getByText("Enter an email address like name@example.com.")
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(
    (await form.getByLabel("Email").getAttribute("aria-invalid")) === "true",
    "a bad email is marked and explained under the field"
  );
  await form.getByRole("button", { name: "Send" }).click();
  await sleep(SETTLE_MS);
  expect((await contactsIn(appId)).length === 0, "nothing was stored for it");
  await shot(page, "form-native-en-error");

  // The switcher's own label follows the language it's in: find it by its slot.
  const languages = page.locator('[data-slot="app-languages"]');
  await languages.getByRole("radio", { name: "العربية" }).click();
  await page
    .getByRole("heading", { name: "نموذج التواصل" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect((await app.getAttribute("dir")) === "rtl", "Arabic: right to left");
  expect((await app.getAttribute("lang")) === "ar", "Arabic: lang=ar");
  const arForm = page.getByRole("form", { name: "تواصل معنا" });
  await arForm.getByLabel("البريد الإلكتروني").fill("layla@sahra.sa");
  await arForm.getByLabel("الاسم").fill("ليلى حداد");
  await arForm.getByLabel("الهاتف").fill("12");
  await arForm.getByLabel("الهاتف").blur();
  await arForm
    .getByText("أدخل رقم هاتف", { exact: false })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(true, "the phone error is in Arabic");
  await arForm.getByLabel("الهاتف").fill("+966 55 123 4567");
  await shot(page, "form-native-ar");
  await arForm.getByRole("button", { name: "إرسال" }).click();
  await until("the Arabic contact stored", async () =>
    (await contactsIn(appId)).some(
      (row) => (row.values as Record<string, unknown>).name === "ليلى حداد"
    )
  );
  await page
    .getByText("تمت الإضافة.")
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(true, "sent in Arabic, stored, confirmed in Arabic");

  await languages.getByRole("radio", { name: "Français" }).click();
  await page
    .getByRole("heading", { name: "Formulaire de contact" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect((await app.getAttribute("dir")) === "ltr", "French: left to right");
  await shot(page, "form-native-fr");
  await page.reload();
  await page
    .getByRole("heading", { name: "Formulaire de contact" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(true, "the language choice is kept for the app");
  await page
    .getByRole("radiogroup", { name: "Langue" })
    .getByRole("radio", { name: "English" })
    .click();
  expect(true, "the switcher is labelled in French too");
  await page
    .getByRole("heading", { name: contactForm.name })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await shot(page, "form-native-en");
};

const contactsDesk = async (page: Page) => {
  step("the contacts desk: ⋯ menu per row, multi-select, floating bar");
  await say(page, DESK_ASK, DESK_REPLY);
  const appId = await openApp(page, contactsDeskApp.name);
  await until(
    "the six contacts",
    async () => (await contactsIn(appId)).length === 6
  );
  const table = page.getByRole("region", { name: "Contacts", exact: true });
  await table.getByText("Amélie Durand").waitFor({ timeout: UI_TIMEOUT_MS });

  await table.getByLabel("Search name, email, company…").fill("lumière");
  await table.getByText("Layla Haddad").waitFor({ state: "detached" });
  expect(
    (await table.getByRole("row").count()) === 3,
    "search narrows to one row (plus header and totals)"
  );
  await table.getByLabel("Search name, email, company…").fill("");
  // The toolbar's Status filter (the Status column header sorts).
  const statusFilter = table.locator('[data-slot="dropdown-menu-trigger"]', {
    hasText: "Status",
  });
  await statusFilter.click();
  await page.getByRole("menuitemcheckbox", { name: "New" }).click();
  await page.keyboard.press("Escape");
  // While the menu is open the page behind it is hidden from the a11y tree.
  await page.getByRole("menu").waitFor({ state: "detached" });
  await table.getByText("Karim Mansour").waitFor({ state: "detached" });
  await table.getByText("Omar Fayez").waitFor();
  expect(
    (await table.getByRole("row").count()) === 4,
    "the Status filter shows only the two new contacts (plus header and totals)"
  );
  await statusFilter.click();
  await page.getByRole("menuitemcheckbox", { name: "New" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached" });
  await table.getByText("Karim Mansour").waitFor({ timeout: UI_TIMEOUT_MS });

  const omarRow = table.getByRole("row", { name: OMAR_ROW });
  await omarRow.getByRole("button", { name: "Actions" }).click();
  const menu = page.getByRole("menu");
  for (const item of ["Open", "Mark contacted", "Mark qualified", "Delete"]) {
    // biome-ignore lint/performance/noAwaitInLoops: each item in the open menu.
    await menu.getByRole("menuitem", { name: item }).waitFor();
  }
  await shot(page, "table-row-menu");
  await menu.getByRole("menuitem", { name: "Mark contacted" }).click();
  await until("Omar marked contacted", async () =>
    (await contactsIn(appId)).some((row) => {
      const values = row.values as Record<string, unknown>;
      return values.name === "Omar Fayez" && values.status === "Contacted";
    })
  );
  expect(true, "the ⋯ menu's Mark contacted changed that record");

  await table
    .getByRole("row", { name: LAYLA_ROW })
    .getByRole("checkbox", { name: "Select" })
    .click();
  await table
    .getByRole("row", { name: SARA_ROW })
    .getByRole("checkbox", { name: "Select" })
    .click();
  const bar = page.getByRole("toolbar", { name: "2 selected" });
  await bar.waitFor({ timeout: UI_TIMEOUT_MS });
  expect(true, "picking two rows shows the floating bar: 2 selected");
  await shot(page, "table-bulk");
  await bar.getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("alertdialog")
    .getByText("Delete the selected contacts?")
    .waitFor();
  await page.getByRole("button", { name: "Remove" }).click();
  await until(
    "two contacts deleted",
    async () => (await contactsIn(appId)).length === 4
  );
  await bar.waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  const left = (await contactsIn(appId)).map(
    (row) => (row.values as Record<string, unknown>).name
  );
  expect(
    !(left.includes("Layla Haddad") || left.includes("Sara Nasser")),
    "bulk delete removed exactly the picked rows; the bar is gone"
  );
  await table.getByRole("checkbox", { name: "Select all" }).click();
  await page
    .getByRole("toolbar", { name: "4 selected" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page
    .getByRole("toolbar", { name: "4 selected" })
    .getByRole("button", { name: "Clear" })
    .click();
  expect(true, "select all picks every row; Clear empties the selection");
  await shot(page, "table-desk");
};

const handWrittenWidget = async (page: Page) => {
  step("a custom component with plain HTML looks like Handoff");
  await say(page, WIDGET_ASK, WIDGET_REPLY);
  await openApp(page, NOTE_WIDGET_APP.name);
  const frame = page.frameLocator("[data-custom-app]");
  const save = frame.getByRole("button", { name: "Save note" });
  await save.waitFor({ timeout: UI_TIMEOUT_MS });
  const host = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.background = "var(--primary)";
    probe.style.color = "var(--primary-foreground)";
    document.querySelector("[data-app]")?.append(probe);
    const style = getComputedStyle(probe);
    const out = {
      background: style.backgroundColor,
      color: style.color,
      font: getComputedStyle(document.body).fontFamily,
    };
    probe.remove();
    return out;
  });
  const inside = await save.evaluate((button) => {
    const style = getComputedStyle(button);
    return {
      background: style.backgroundColor,
      color: style.color,
      radius: style.borderTopLeftRadius,
      font: getComputedStyle(document.body).fontFamily,
    };
  });
  expect(
    inside.background === host.background && inside.color === host.color,
    `a plain submit button is Handoff's primary (${inside.background} = ${host.background})`
  );
  expect(inside.radius === "7px", "with the kit's radius");
  expect(inside.font === host.font, "and Handoff's font");
  const inputBorder = await frame
    .getByLabel("Note")
    .evaluate((input) => getComputedStyle(input).borderTopLeftRadius);
  expect(inputBorder === "7px", "a plain input is styled too");
  await frame.getByLabel("Note").fill("Call Layla back");
  await save.click();
  await page
    .getByText("Call Layla back")
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  expect(true, "the widget wrote a record the built-in list shows");
  await shot(page, "custom-widget");
};

step(`starting the host (data: ${dataDir})`);
const hostRun = startHost(dataDir, hostEnvironment());
const browser = await chromium.launch();
let code = 1;
try {
  const openUrl = await hostRun.ready;
  ({ origin } = new URL(openUrl));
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
  await multilingualForm(page);
  await contactsDesk(page);
  await handWrittenWidget(page);
  expect(
    standin.rejected.length === 0,
    `no request was refused by the API (${standin.rejected.join(" | ")})`
  );
  code = 0;
} catch (error) {
  process.stdout.write(`\n✗ ${error instanceof Error ? error.stack : error}\n`);
  try {
    const pages = browser.contexts().flatMap((context) => context.pages());
    await pages.at(-1)?.screenshot({ path: join(SHOTS, "app-kit-failed.png") });
  } catch {
    // No page to show.
  }
} finally {
  writeFileSync(
    join(OUT, "app-kit-requests.json"),
    JSON.stringify(standin.requests.slice(-12), null, 2)
  );
  await browser.close();
  standin.stop();
  hostRun.process.kill("SIGTERM");
  await hostRun.exited;
}
process.exit(code);
