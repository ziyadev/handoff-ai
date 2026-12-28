/**
 * Newcomer journeys: people who have never seen Handoff arrive with a real
 * problem (a bakery drowning in WhatsApp orders, a teacher with 30 essays,
 * a landlord chasing rent...) and use only what the screen shows: they
 * click what a newcomer would click and type the way they would. Each
 * journey takes screenshots at every step and writes what was on screen
 * (`<id>-<n>-<step>.png`, journeys.json) so a person can judge: did Handoff
 * get them to their outcome, and did they understand each step?
 *
 * The model is scripted (newcomers-llm.ts): its replies are written by hand
 * for each problem, so what they say needs a real-model check; the journey
 * judges the app around them. Hard checks are few (the run fails only when
 * the app breaks: a reply never shows, a task never reports back); the rest
 * are observations for the report.
 *
 * Run: `cd apps/desktop && bun run build:resources && bun e2e/newcomers.ts`
 * (NEWCOMERS_ONLY=bakery,teacher picks journeys; E2E_OUT keeps the output).
 */
import { mkdirSync, mkdtempSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import type { RunningHost } from "./lib/host.ts";
import { adminKeyOf, startHost, tableRows, WEB } from "./lib/host.ts";
import { SCENARIOS, startNewcomersLlm } from "./newcomers-llm.ts";

const FAKE_LLM_PORT = 14_997;
const STEP_TIMEOUT_MS = 150_000;
const UI_TIMEOUT_MS = 30_000;
const SETTLE_MS = 800;
const WINDOW = { width: 1280, height: 860 };
const LOOK_CHARS = 900;
const MB = 1024 * 1024;
const QUOTE = 40;
const WHITESPACE = /\s+/gu;
const NEW_CHAT = /^New chat/u;
const OPEN_TASK = /Open/u;
const GMAIL = /gmail|outlook|google/iu;
const FOLDER = /folder/iu;
const ADD_FOLDER = /add a folder|choose|browse|pick/iu;
const SETTINGS = /settings/iu;
const USAGE = /usage|spend|cost|billing/iu;
const NEXT_BUTTON = /Use Claude|Open Handoff|Continue|Next|Done/u;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-newcomers-"));
mkdirSync(OUT, { recursive: true });
const ONLY = (process.env.NEWCOMERS_ONLY ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);

/** Screenshots of the newcomer fixes (P1), one per fix. */
const P1_OUT = process.env.P1_OUT ?? join(OUT, "p1");
mkdirSync(P1_OUT, { recursive: true });
const DEV_WORDS = /failing tests|\btests?\b|repo\b|refactor/iu;
const TASK_CODE = /\bHND-\d+/u;
const FOLDER_INSTEAD = "Use a folder instead";
const SAME_AS_COMPUTER = /^Same as this computer/u;
const PLACEHOLDER_SAMPLES = 6;
const PLACEHOLDER_GAP_MS = 4500;

const note = (line: string) => process.stdout.write(`  ${line}\n`);
const step = (line: string) => process.stdout.write(`\n▶ ${line}\n`);

interface Journey {
  failures: string[];
  id: string;
  log: string[];
  person: string;
  problem: string;
}

const journeys: Journey[] = [];
let current: Journey | undefined;
let shotCount = 0;

const record = (line: string) => {
  current?.log.push(line);
  note(line);
};

/** The app broke (not a matter of taste): fails the run. */
const must = (ok: boolean, what: string) => {
  record(`${ok ? "ok" : "BROKEN"}: ${what}`);
  if (!ok) {
    current?.failures.push(what);
  }
};

// ---- fake computer and model --------------------------------------------------
const computer = makeFakeComputer(OUT, "path");
const { dataDir, hostEnvironment } = computer;
const llm = startNewcomersLlm({ port: FAKE_LLM_PORT });
// The deliverables the stub agent writes (stub-claude.mjs NEWCOMER-RESULT).
const BIN = join(OUT, "user-bin");
for (const scenario of SCENARIOS) {
  for (const turn of scenario.turns) {
    if (turn.task) {
      writeFileSync(join(BIN, `result-${turn.task.file}`), turn.task.result);
    }
  }
}

const hostLog: string[] = [];
let host: RunningHost | undefined;
let adminKey = "";

const bootHost = async (label: string): Promise<string> => {
  const started = Date.now();
  host = startHost(
    dataDir,
    { ...hostEnvironment(), HANDOFF_EXIT_ON_STDIN_CLOSE: "1" },
    hostLog
  );
  const openUrl = await host.ready;
  adminKey = adminKeyOf(dataDir);
  await setDeploymentEnv(adminKey, { LLM_GATEWAY_URL: llm.url });
  step(`host ready (${label}) in ${Date.now() - started} ms`);
  return openUrl;
};

const quitHost = async () => {
  const running = host;
  if (!running) {
    return;
  }
  running.process.stdin.write("shutdown\n");
  const timer = setTimeout(() => running.process.kill("SIGKILL"), 15_000);
  await running.exited;
  clearTimeout(timer);
};

// ---- files people have ------------------------------------------------------------
const FILES = join(OUT, "their-files");
mkdirSync(FILES, { recursive: true });
/** A 1×1 JPEG (a receipt photo stand-in). */
const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  "base64"
);

const makeFiles = (
  folder: string,
  count: number,
  name: (index: number) => string,
  body: (index: number) => string | Buffer
): string[] => {
  const dir = join(FILES, folder);
  mkdirSync(dir, { recursive: true });
  return Array.from({ length: count }, (_, index) => {
    const path = join(dir, name(index + 1));
    writeFileSync(path, body(index + 1));
    return path;
  });
};

/** A big file without writing its bytes (sparse). */
const bigFile = (name: string, bytes: number): string => {
  const path = join(FILES, name);
  writeFileSync(path, "");
  truncateSync(path, bytes);
  return path;
};

// ---- what a newcomer does on screen -------------------------------------------
const composer = (page: Page) => page.getByLabel("Message Handoff");

const mainText = (page: Page): Promise<string> =>
  page.evaluate(
    // biome-ignore lint/performance/useDomNodeTextContent: rendered text.
    () => document.querySelector("main")?.innerText ?? document.body.innerText
  );

const toasts = (page: Page): Promise<string[]> =>
  page
    .locator("[data-sonner-toast]")
    .allInnerTexts()
    .catch(() => []);

/** Screenshot plus what the screen said, in the journey's log. */
const look = async (page: Page, label: string) => {
  await page.waitForTimeout(SETTLE_MS);
  shotCount += 1;
  const file = `${current?.id ?? "x"}-${String(shotCount).padStart(2, "0")}-${label}.png`;
  await page.screenshot({ path: join(OUT, file) }).catch(() => undefined);
  const text = (await mainText(page)).replace(WHITESPACE, " ").trim();
  const shown = await toasts(page);
  record(
    `[${file}] ${text.slice(-LOOK_CHARS)}${shown.length > 0 ? ` | toasts: ${JSON.stringify(shown)}` : ""}`
  );
};

const waitForText = async (
  page: Page,
  needle: string,
  timeout = STEP_TIMEOUT_MS
): Promise<boolean> => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the page.
    if ((await mainText(page)).includes(needle)) {
      return true;
    }
    await page.waitForTimeout(1000);
  }
  return false;
};

/** Starts a fresh chat the way a newcomer would: Home's box, or New chat. */
const openNewChat = async (page: Page) => {
  const newChat = page.getByRole("link", { name: NEW_CHAT }).first();
  if (await newChat.isVisible().catch(() => false)) {
    await newChat.click();
  } else {
    await page.goto(`${WEB}/dashboard`);
  }
  await composer(page).waitFor({ timeout: UI_TIMEOUT_MS });
};

const type = async (page: Page, text: string) => {
  await composer(page).click();
  await composer(page).pressSequentially(text, { delay: 2 });
  await composer(page).press("Enter");
};

/** Clicks "+" (Attach files or images) and picks files in the dialog. */
const attach = async (page: Page, paths: string[]) => {
  const chooser = page.waitForEvent("filechooser", { timeout: UI_TIMEOUT_MS });
  await page
    .getByRole("button", { name: "Attach files or images" })
    .first()
    .click();
  await (await chooser).setFiles(paths);
  await page.waitForTimeout(3000);
};

const expectReply = async (page: Page, reply: string, label: string) => {
  const start = (reply.split("\n")[0] ?? "").slice(0, QUOTE);
  const ok = await waitForText(page, start);
  must(ok, `Handoff answers ("${start}…")`);
  await look(page, label);
};

const turnsOf = (id: string) =>
  SCENARIOS.find((scenario) => scenario.id === id)?.turns ?? [];

/** The scenario's n-th reply (0-based). */
const replyOf = (id: string, index: number): string =>
  turnsOf(id)[index]?.say ?? "";

const reportOf = (id: string): string =>
  turnsOf(id).find((turn) => turn.task)?.task?.report ?? "";

/** A task card in the chat that is finished (Ready for you, or Done). */
const FINISHED_CARD =
  '[data-task-card] [data-card-status="ready"], [data-task-card] [data-card-status="done"]';

/**
 * Waits for the task's result to come back into the chat: its card turns
 * Ready for you or Done (the chat line is built from the card), or the
 * report's own words show.
 */
const expectReport = async (page: Page, id: string) => {
  const report = reportOf(id).slice(0, QUOTE);
  const deadline = Date.now() + STEP_TIMEOUT_MS * 2;
  let ok = false;
  while (!ok && Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the page.
    const finished = await page
      .locator(FINISHED_CARD)
      .last()
      .isVisible()
      .catch(() => false);
    ok = finished || (await mainText(page)).includes(report);
    if (!ok) {
      await page.waitForTimeout(1000);
    }
  }
  must(ok, "the result comes back into the chat");
  await look(page, "result");
};

/** Clicks the first visible element with this text, if any. */
const clickText = async (
  page: Page,
  text: string | RegExp
): Promise<boolean> => {
  const target = page.getByText(text).first();
  if (!(await target.isVisible().catch(() => false))) {
    record(`(nothing on screen says ${String(text)})`);
    return false;
  }
  const clicked = await target
    .click({ timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  if (!clicked) {
    record(`(${String(text)} is on screen but can't be clicked)`);
  }
  return clicked;
};

/** A screenshot of one newcomer fix, for the record. */
const p1Shot = async (page: Page, name: string) => {
  await page.waitForTimeout(SETTLE_MS);
  await page
    .screenshot({ path: join(P1_OUT, `${name}.png`) })
    .catch(() => undefined);
  record(`[p1/${name}.png]`);
};

/** The empty composer's hints over a few rotations. */
const placeholders = async (page: Page): Promise<string[]> => {
  const seen = new Set<string>();
  for (let index = 0; index < PLACEHOLDER_SAMPLES; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: the hint rotates in time.
    const hint = await composer(page).getAttribute("placeholder");
    if (hint) {
      seen.add(hint);
    }
    await page.waitForTimeout(PLACEHOLDER_GAP_MS);
  }
  return [...seen];
};

// ---- journeys ---------------------------------------------------------------------
interface Spec {
  id: string;
  person: string;
  problem: string;
  run: (page: Page) => Promise<void>;
}

const bakery: Spec = {
  id: "bakery",
  person: "Nadia, bakery owner, impatient, types on the go",
  problem: "Loses track of ~100 cake orders a day on WhatsApp.",
  run: async (page) => {
    await openNewChat(page);
    await look(page, "home");
    await type(
      page,
      "i get like 100 whatsapp orders a day for cakes and i lose track. can u fix this"
    );
    await expectReply(page, replyOf("bakery", 0), "first-reply");
    const [chat] = makeFiles(
      "whatsapp",
      1,
      () => "WhatsApp Chat with Cake Orders.txt",
      () =>
        "12/12/26, 09:14 - Amina: salam, chocolate cake for 12 friday 10h\n12/12/26, 09:20 - Joelle: wedding cake 3 tiers saturday\n"
    );
    await attach(page, chat ? [chat] : []);
    await look(page, "attached");
    await type(page, "here");
    await expectReply(page, replyOf("bakery", 1), "task-started");
    await expectReport(page, "bakery");
    // The file is right there in the chat, and no task codes are.
    const chip = page
      .locator("[data-file-chip], [data-card-files] button")
      .filter({ hasText: "orders.md" })
      .first();
    const chipShown = await chip
      .waitFor({ timeout: UI_TIMEOUT_MS })
      .then(() => true)
      .catch(() => false);
    must(chipShown, "orders.md shows in the chat as something to click");
    must(
      !TASK_CODE.test(await mainText(page)),
      "the chat shows no task codes (HND-1)"
    );
    await p1Shot(page, "1-file-in-chat-no-codes");
    if (chipShown) {
      await chip.click();
      const opened = await page
        .getByRole("dialog")
        .first()
        .waitFor({ timeout: UI_TIMEOUT_MS })
        .then(() => true)
        .catch(() => false);
      must(opened, "clicking orders.md in the chat opens it");
      await p1Shot(page, "1-file-opened-from-chat");
      await page.keyboard.press("Escape");
    }
    // "The list is in orders.md": where? She opens the task card.
    const open = page.getByRole("link", { name: OPEN_TASK }).first();
    if (await open.isVisible().catch(() => false)) {
      await open.click();
      await page.waitForTimeout(6000);
      await look(page, "task-page");
      if (await clickText(page, "orders.md")) {
        await page.waitForTimeout(3000);
        await look(page, "the-file");
      }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(1000);
      await page.keyboard.press("Escape");
    } else {
      record("no Open link on the task card");
    }
    if (await clickText(page, "orders.md")) {
      await look(page, "opened-result");
      await page.keyboard.press("Escape");
    }
    await type(page, "can it do this every day by itself?");
    await expectReply(page, replyOf("bakery", 2), "every-day");
  },
};

const lawyer: Spec = {
  id: "lawyer",
  person: "Maître Benali, lawyer, distrustful",
  problem: "Wants 3 contracts summarized, but worries where files go.",
  run: async (page) => {
    await openNewChat(page);
    await type(
      page,
      "Before I upload anything: where do my files go? Are they used for training?"
    );
    await expectReply(page, replyOf("lawyer", 0), "privacy-answer");
    const pdfs = makeFiles(
      "contracts",
      3,
      (index) => `contract-${index}.pdf`,
      () => "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
    );
    await attach(page, pdfs);
    await look(page, "attached");
    await type(
      page,
      "Summarize each contract: parties, term, termination, anything unusual."
    );
    await expectReply(page, replyOf("lawyer", 1), "task-started");
    await expectReport(page, "lawyer");
  },
};

const teacher: Spec = {
  id: "teacher",
  person: "Mr. Dupuis, teacher, tired, Sunday evening",
  problem: "30 essays to grade by Monday.",
  run: async (page) => {
    await openNewChat(page);
    const essays = makeFiles(
      "essays",
      30,
      (index) => `essay-${String(index).padStart(2, "0")}.txt`,
      (index) => `Essay ${index}: Should homework be banned? ...`
    );
    await attach(page, essays);
    await look(page, "dropped-30-essays");
    must(
      await page
        .getByRole("button", { name: FOLDER_INSTEAD })
        .first()
        .isVisible()
        .catch(() => false),
      `too many files: "${FOLDER_INSTEAD}" is one click away`
    );
    await p1Shot(page, "5-too-many-files-use-a-folder");
    await type(
      page,
      "grade these out of 20 with 2 lines feedback each. rubric: argument, evidence, spelling"
    );
    await expectReply(page, replyOf("teacher", 0), "task-started");
    await expectReport(page, "teacher");
  },
};

const landlord: Spec = {
  id: "landlord",
  person: "Mr. Garcia, landlord, 64, old-school",
  problem: "3 tenants are late with rent.",
  run: async (page) => {
    await openNewChat(page);
    await type(
      page,
      "3 of my tenants are late with rent. can you send them a reminder"
    );
    await expectReply(page, replyOf("landlord", 0), "asks-how");
    await type(page, "email. ahmed 650, julie 700, marc 650");
    await expectReply(page, replyOf("landlord", 1), "needs-email");
    // He goes to look for "Tools" like the reply said.
    const chat = page.url();
    if (await clickText(page, "Tools")) {
      await look(page, "tools-menu");
      if (await clickText(page, "Connections")) {
        await page.waitForTimeout(4000);
        await look(page, "connections");
        const gmail = await page
          .getByText(GMAIL)
          .first()
          .isVisible()
          .catch(() => false);
        record(`he finds Gmail or Outlook under Tools → Connections: ${gmail}`);
      }
      await page.keyboard.press("Escape");
    }
    await page.goto(chat);
    await composer(page).waitFor({ timeout: UI_TIMEOUT_MS });
    await type(page, "just write them");
    await expectReply(page, replyOf("landlord", 2), "task-started");
    await expectReport(page, "landlord");
  },
};

const youtuber: Spec = {
  id: "youtuber",
  person: "Kenzo, YouTuber, tech-ish, impatient",
  problem: "Wants 5 shorts cut from a long video.",
  run: async (page) => {
    await openNewChat(page);
    await attach(page, [bigFile("vlog-episode-42.mp4", 60 * MB)]);
    await look(page, "dropped-video");
    await type(page, "cut this into 5 shorts for tiktok");
    await expectReply(page, replyOf("youtuber", 0), "reply");
    // He looks for "the folder button".
    const folder = page.getByRole("button", { name: FOLDER }).first();
    if (await folder.isVisible().catch(() => false)) {
      // Read its words first: an open menu hides the page behind it.
      const label = await folder.textContent();
      await folder.click();
      const menu = await page
        .getByRole("menu")
        .isVisible()
        .catch(() => false);
      record(`clicking "${label}" opens a menu: ${menu}`);
      await look(page, "folder-button");
      await page.keyboard.press("Escape");
    } else {
      record("no folder button is visible");
    }
  },
};

const hr: Spec = {
  id: "hr",
  person: "Claire, HR, organised",
  problem: "200 CVs to shortlist for a junior accountant.",
  run: async (page) => {
    makeFiles(
      "cvs",
      200,
      (index) => `cv-${index}.txt`,
      (index) => `Candidate ${index}\nExperience: ${index % 5} years\n`
    );
    await openNewChat(page);
    await type(
      page,
      "I have 200 CVs in a folder on my computer. Shortlist the 10 best for a junior accountant role."
    );
    await expectReply(page, replyOf("hr", 0), "reply");
    const folder = page.getByRole("button", { name: FOLDER }).first();
    if (await folder.isVisible().catch(() => false)) {
      // Read its words first: an open menu hides the page behind it.
      const label = await folder.textContent();
      await folder.click();
      const menu = await page
        .getByRole("menu")
        .isVisible()
        .catch(() => false);
      record(`clicking "${label}" opens a menu: ${menu}`);
      must(menu, "the folder button works in a chat that has started");
      await look(page, "folder-picker");
      await p1Shot(page, "5-folder-button-in-started-chat");
      const add = page.getByText(ADD_FOLDER).first();
      if (await add.isVisible().catch(() => false)) {
        await add.click();
        await look(page, "add-folder");
      }
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
    }
    await type(
      page,
      `the folder is ${join(FILES, "cvs")}. accounting degree, excel, english`
    );
    await expectReply(page, replyOf("hr", 1), "task-started");
    await expectReport(page, "hr");
  },
};

const party: Spec = {
  id: "party",
  person: "Sophie, mum, chatty",
  problem: "Plan her daughter's 7th birthday party.",
  run: async (page) => {
    await openNewChat(page);
    await type(
      page,
      "Hiii 😊 so my daughter Lina turns 7 next month and she's OBSESSED with unicorns 🦄 I want to do a party at home for like 12 kids, 2 hours, nothing too crazy but I want it to be magical you know? I have no idea where to start honestly, help!!"
    );
    await expectReply(page, replyOf("party", 0), "plan");
    await type(
      page,
      "yes! and can you send it to the parents? i have their emails"
    );
    await expectReply(page, replyOf("party", 1), "send-invites");
  },
};

const receipts: Spec = {
  id: "receipts",
  person: "Mehdi, accountant, 500 receipt photos on his phone",
  problem: "Receipts into a spreadsheet.",
  run: async (page) => {
    await openNewChat(page);
    const photos = makeFiles(
      "receipts",
      25,
      (index) => `IMG_20261202_${1000 + index}.jpg`,
      () => JPEG
    );
    await attach(page, photos);
    await look(page, "dropped-25-photos");
    await type(
      page,
      "put these receipts in a spreadsheet: date, shop, amount, VAT"
    );
    await expectReply(page, replyOf("receipts", 0), "task-started");
    await expectReport(page, "receipts");
    await type(page, "ok and the other 475?");
    await page.waitForTimeout(8000);
    await look(page, "the-other-475");
  },
};

const gym: Spec = {
  id: "gym",
  person: "Tarek, gym owner, business-minded",
  problem: "Members stop coming after 2 months.",
  run: async (page) => {
    await openNewChat(page);
    await type(
      page,
      "members of my gym stop coming after 2 months. what should I do?"
    );
    await expectReply(page, replyOf("gym", 0), "advice");
    await type(page, "yes");
    await expectReply(page, replyOf("gym", 1), "task-started");
    await expectReport(page, "gym");
    // Where is that task? He clicks Tasks.
    if (await clickText(page, "Tasks")) {
      await page.waitForTimeout(8000);
      await look(page, "tasks-page");
      await page.goBack();
    }
  },
};

const spanish: Spec = {
  id: "spanish",
  person: "Lucía, clothes shop owner, Spanish only",
  problem: "Wants to start selling online.",
  run: async (page) => {
    // She sets the app to Spanish (Settings > General).
    await page.goto(`${WEB}/settings/preferences`);
    await page.getByRole("combobox", { name: "App language" }).click();
    await page.getByRole("option", { name: "Español" }).click();
    await page.waitForTimeout(1500);
    must(
      (await page.evaluate(() => document.documentElement.lang)) === "es",
      "the page's language follows the setting"
    );
    await p1Shot(page, "6-language-setting");
    await openNewChat(page);
    await type(
      page,
      "hola, tengo una tienda de ropa y quiero vender por internet, no sé por dónde empezar"
    );
    await expectReply(page, replyOf("spanish", 0), "reply");
    must(
      llm.languageLines.has("They read Handoff in Spanish"),
      `the agents are told her language (${JSON.stringify([...llm.languageLines])})`
    );
    await p1Shot(page, "6-spanish-chat-and-dates");
    // Back to the computer's language for the people after her.
    await page.goto(`${WEB}/settings/preferences`);
    await page.getByRole("combobox", { name: "App language" }).click();
    await page.getByRole("option", { name: SAME_AS_COMPUTER }).click();
    await page.waitForTimeout(1000);
  },
};

const vague: Spec = {
  id: "vague",
  person: "Dave, says little",
  problem: "Something about his business.",
  run: async (page) => {
    await openNewChat(page);
    await type(page, "help me with my business");
    await expectReply(page, replyOf("vague", 0), "asks");
    await type(page, "everything lol");
    await expectReply(page, replyOf("vague", 1), "options");
    await type(page, "2");
    await expectReply(page, replyOf("vague", 2), "task-started");
    await expectReport(page, "vague");
  },
};

const impatient: Spec = {
  id: "impatient",
  person: "Rob, coffee shop, no patience",
  problem: "Wants a logo now.",
  run: async (page) => {
    await openNewChat(page);
    await type(page, "make me a logo for my coffee shop");
    await page.waitForTimeout(1500);
    await look(page, "right-after-sending");
    await type(page, "??");
    await type(page, "hello");
    await type(page, "is this thing even working");
    await look(page, "spamming");
    await expectReply(page, replyOf("impatient", 0), "reply");
  },
};

const confused: Spec = {
  id: "confused",
  person: "Grace, 70, got the app from her grandson",
  problem: "Doesn't know what it is.",
  run: async (page) => {
    await page.goto(`${WEB}/dashboard`);
    await look(page, "home-as-she-sees-it");
    await openNewChat(page);
    await type(page, "what is this");
    await expectReply(page, replyOf("confused", 0), "explains");
  },
};

const cost: Spec = {
  id: "cost",
  person: "Henri, retired, careful with money",
  problem: "Is this going to charge him?",
  run: async (page) => {
    await openNewChat(page);
    await type(page, "how much does this cost me? will it charge my card?");
    await expectReply(page, replyOf("cost", 0), "answer");
    // He goes looking for a bill in Settings (the gear by his name).
    const gear = page.getByRole("button", { name: SETTINGS }).first();
    const opened = await gear
      .click({ timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    record(`the gear opens settings: ${opened}`);
    if (!opened) {
      await page.goto(`${WEB}/settings`);
    }
    await page.waitForTimeout(3000);
    await look(page, "settings");
    if (await clickText(page, USAGE)) {
      await look(page, "usage");
    }
  },
};

const listing: Spec = {
  id: "listing",
  person: "Inès, estate agent",
  problem: "A listing from 6 photos.",
  run: async (page) => {
    await openNewChat(page);
    const photos = makeFiles(
      "flat",
      6,
      (index) => `flat-${index}.jpg`,
      () => JPEG
    );
    await attach(page, photos);
    await type(page, "write a listing for this apartment, 2 bed, 75m2, Lyon");
    await expectReply(page, replyOf("listing", 0), "task-started");
    await expectReport(page, "listing");
  },
};

const podcast: Spec = {
  id: "podcast",
  person: "Yasmine, podcaster",
  problem: "Transcribe an episode.",
  run: async (page) => {
    await openNewChat(page);
    await attach(page, [bigFile("episode-12.mp3", 5 * MB)]);
    await look(page, "dropped-mp3");
    await type(page, "transcribe this pls");
    await expectReply(page, replyOf("podcast", 0), "reply");
  },
};

const reviews: Spec = {
  id: "reviews",
  person: "Youssef, restaurant owner",
  problem: "Reply to Google reviews.",
  run: async (page) => {
    await openNewChat(page);
    await type(page, "reply to my google reviews");
    await expectReply(page, replyOf("reviews", 0), "cant-reach");
    await type(
      page,
      "Sofia 5 stars: best tagine in town! / Marc 2 stars: waited 40 min / Claire 5 stars: parfait"
    );
    await expectReply(page, replyOf("reviews", 1), "replies");
  },
};

const invoice: Spec = {
  id: "invoice",
  person: "Ali, freelance designer",
  problem: "An invoice for a client.",
  run: async (page) => {
    await openNewChat(page);
    await type(
      page,
      "make an invoice for Acme, 12 hours at 50€, due in 30 days"
    );
    await expectReply(page, replyOf("invoice", 0), "task-started");
    // The task asks a question: does he see it, and where does he answer?
    const asked = await waitForText(
      page,
      "What name and address",
      STEP_TIMEOUT_MS
    );
    record(`the task's question shows in the chat: ${asked}`);
    await look(page, "question");
    if (!asked) {
      await page.goto(`${WEB}/dashboard`);
      await look(page, "home-with-question");
    }
    await type(page, "Ali Studio, 12 rue Victor Hugo, Lyon");
    await page.waitForTimeout(5000);
    await look(page, "answered");
    const done = await waitForText(
      page,
      reportOf("invoice").slice(0, QUOTE),
      STEP_TIMEOUT_MS
    );
    record(`the invoice comes back after his answer: ${done}`);
    await look(page, "after-answer");
  },
};

const nextDay: Spec = {
  id: "next-day",
  person: "Nadia again, the next morning",
  problem: "Where's yesterday's order list?",
  run: async (page) => {
    await quitHost();
    const openUrl = await bootHost("next morning");
    await page.goto(openUrl);
    await page.waitForURL((url) => url.pathname === "/dashboard", {
      timeout: STEP_TIMEOUT_MS,
    });
    // Her chats load first (a busy machine can take a while).
    const listed = await page
      .getByText("WhatsApp cake orders")
      .first()
      .waitFor({ timeout: STEP_TIMEOUT_MS })
      .then(() => true)
      .catch(() => false);
    must(listed, "yesterday's chat is in the sidebar");
    await look(page, "home-next-morning");
    if (await clickText(page, "WhatsApp cake orders")) {
      await look(page, "her-chat");
    }
    if (await clickText(page, "Tasks")) {
      await page.waitForTimeout(8000);
      await look(page, "tasks");
    }
  },
};

const ALL: Spec[] = [
  bakery,
  lawyer,
  teacher,
  landlord,
  youtuber,
  hr,
  party,
  receipts,
  gym,
  spanish,
  vague,
  impatient,
  confused,
  cost,
  listing,
  podcast,
  reviews,
  invoice,
  nextDay,
];

// ---- first launch: a newcomer's onboarding ------------------------------------
const onboard = async (page: Page) => {
  await page.waitForURL(
    (url) => url.pathname === "/onboarding" || url.pathname === "/dashboard",
    { timeout: STEP_TIMEOUT_MS }
  );
  await look(page, "welcome");
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByLabel("Your name").fill("Nadia");
  await look(page, "name");
  await page.getByRole("button", { name: "Continue" }).click();
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  // A bakery owner picks what sounds like her: customers and admin.
  await page.getByText("Customer support").click();
  await page.getByText("Operations & admin").click();
  await look(page, "kinds-of-work");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForTimeout(3000);
  await look(page, "after-kinds");
  for (let screen = 0; screen < 6; screen += 1) {
    if (new URL(page.url()).pathname === "/dashboard") {
      break;
    }
    // She clicks the main (first non-Skip) button each screen offers.
    // biome-ignore lint/performance/noAwaitInLoops: screen after screen.
    const choices = await page
      .getByRole("button")
      .allInnerTexts()
      .catch(() => []);
    record(`buttons on this screen: ${JSON.stringify(choices.slice(0, 12))}`);
    const aiStep = await page
      .getByRole("heading", { name: "Which AI account should do the work?" })
      .isVisible()
      .catch(() => false);
    if (aiStep) {
      must(
        await page
          .getByText("Your Claude account")
          .first()
          .isVisible()
          .catch(() => false),
        "the AI step speaks of accounts she knows (Your Claude account)"
      );
      await p1Shot(page, "3-plain-setup-words");
    }
    const pick = choices.find((text) => NEXT_BUTTON.test(text)) ?? "";
    if (!pick) {
      break;
    }
    await page.getByRole("button", { name: pick.trim() }).first().click({
      timeout: 60_000,
    });
    await page.waitForTimeout(2500);
    await look(page, `onboarding-${screen + 1}`);
  }
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: UI_TIMEOUT_MS,
  });
  await look(page, "first-home");
  const hints = await placeholders(page);
  record(`Home's hints: ${JSON.stringify(hints)}`);
  must(
    hints.length > 0 && hints.every((hint) => !DEV_WORDS.test(hint)),
    "Home's hints fit her work, not a developer's"
  );
  must(
    !DEV_WORDS.test(await mainText(page)),
    "Home's suggestions fit her work"
  );
  await p1Shot(page, "4-home-fits-her-work");
  const roles = await tableRows(adminKey, "agentRoles", 100);
  record(
    `her team: ${JSON.stringify(roles.map((row) => `${row.name} (${row.slug})${row.archived ? " archived" : ""}`))}`
  );
  if (await clickText(page, "Team")) {
    await look(page, "team");
  }
};

// ---- run --------------------------------------------------------------------------
let exitCode = 1;
const browser = await chromium.launch();
try {
  const openUrl = await bootHost("first");
  const context = await browser.newContext({
    viewport: WINDOW,
    deviceScaleFactor: 2,
    colorScheme: "dark",
  });
  let page = await context.newPage();
  await page.goto(openUrl);
  current = {
    id: "first-launch",
    person: "Nadia opens Handoff for the first time",
    problem: "Get set up.",
    log: [],
    failures: [],
  };
  journeys.push(current);
  step("journey first-launch");
  await onboard(page);
  for (const spec of ALL) {
    if (ONLY.length > 0 && !ONLY.includes(spec.id)) {
      continue;
    }
    current = {
      id: spec.id,
      person: spec.person,
      problem: spec.problem,
      log: [],
      failures: [],
    };
    shotCount = 0;
    journeys.push(current);
    step(`journey ${spec.id}: ${spec.person}: ${spec.problem}`);
    // A fresh tab per journey (a long run can crash one tab).
    // biome-ignore lint/performance/noAwaitInLoops: one journey after the other.
    const fresh = await context.newPage();
    await fresh.goto(`${WEB}/dashboard`);
    await page.close();
    page = fresh;
    try {
      await spec.run(page);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      must(false, `journey threw: ${message.split("\n")[0]}`);
      await look(page, "threw");
    }
  }
  const broken = journeys.flatMap((journey) =>
    journey.failures.map((what) => `${journey.id}: ${what}`)
  );
  exitCode = broken.length === 0 ? 0 : 1;
  step(
    exitCode === 0
      ? `PASS (screenshots in ${OUT})`
      : `FAIL:\n  ${broken.join("\n  ")}`
  );
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : error}\n`
  );
} finally {
  writeFileSync(join(OUT, "journeys.json"), JSON.stringify(journeys, null, 2));
  writeFileSync(join(OUT, "model-calls.log"), llm.calls.join("\n"));
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  await browser.close();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
}
process.exit(exitCode);
