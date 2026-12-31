/**
 * Desktop end-to-end test: the built host (src-tauri/resources) with a fresh
 * data dir and a fake home that has a Claude Code login, a stand-in `claude`
 * CLI (stub-claude.mjs) and a scripted orchestrator model (fake-llm.ts).
 * Drives the real web app in Chromium: open it the way the desktop window
 * does (signed in to this computer's account, no form), go through the first-run
 * onboarding (name, the Claude Code login found and picked; no folder step)
 * to the Home chat, see the computer's Claude login, add a local folder, hand off a task, and checks that the agent's
 * branch with its commit landed in the folder. Then, in new threads, the
 * orchestrator's add_folder tool adds a folder from a path the person typed,
 * and without a path (no folder dialog here) asks for the path instead of
 * hanging. Then "work on the folder called notes-folder" (a plain folder on
 * the Desktop, no git): the orchestrator finds it by name, adds it and
 * delegates, and the agent's file lands directly in that folder; the PNG,
 * MP4 and Markdown file its reply links are stored on the message and
 * served by the runtime's GET /files (presented-files.ts), and show as a
 * strip under its update that opens each in the viewer; a research task's
 * files (made in its scratch sandbox) still open after the sandbox is gone,
 * and Handoff linking them in the Home chat shows them there, folder too
 * (presented-files-ui.ts). A task that asks a yes/no question shows on
 * Home's "Needs you" and the Inbox badge until answered on Home; the
 * palette finds it by a word said in it and finds agents by name; Tasks >
 * Results lists the files agents made (home-truth.ts). In the Home
 * chat, "hi" gets a reply and no task; "add a HELLO.md to the folder called
 * chat-notes" starts a task linked in the chat (the folder found and added
 * by create_task), the agent writes the file and the task reports back into
 * the chat. A research question in a new chat starts a task with no folder:
 * its agent runs in an empty scratch workspace, reports findings, the task
 * closes on its own and the chat gets the findings. Then the chat talks to
 * others directly: a second team (made with New team on the Team page) answers
 * a message that @mentions it, the next message is Handoff's again, Handoff
 * hands the chat to the fixer role on request (switch_chat_to) and the
 * switcher brings Handoff back; the fixer's Chat button starts a chat with
 * it. Last, "Generate" in the agent's avatar picker draws an avatar with the
 * model and the agent keeps it, then About & updates, Appearance and the quick prompt.
 * Early on, a person talks to an agent's session while it works
 * (session-queue.ts): queued messages go in at its turn's end. The sidebar
 * shows the app version and "Update ready", and Restart to update waits for
 * a working agent (update-ui.ts).
 *
 * Run: bun apps/desktop/e2e/run.ts (after `bun run build:resources`).
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { RUNTIME_URL } from "../host/src/config.ts";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { runAgentMemoryChecks } from "./agent-memory.ts";
import { runApprovalChecks } from "./approvals-ui.ts";
import { runAskFormChecks } from "./ask-forms.ts";
import { runBrowserChecks } from "./browser-use.ts";
import { runBusinessManagerChecks } from "./business-manager.ts";
import {
  AVATAR_MARK,
  CHAT_HI_REPLY,
  CHAT_LIST_ASK,
  CHAT_LIST_REPLY,
  CHAT_TALK_TO_ASK,
  CHAT_TASK_ASK,
  CHAT_TASK_DONE,
  CHAT_TASK_MARK,
  CHAT_TASK_REPLY,
  CHAT_TASK_TITLE,
  CHAT_TITLE,
  chatHiFrom,
  DIRECT_DONE_REPLY,
  DIRECT_FOLDER_ASK,
  DRAFTED_TEAM,
  FOLDER_ADDED_REPLY,
  PICK_FOLDER_ASK,
  PICKER_FALLBACK_REPLY,
  RESEARCH_ANSWER,
  RESEARCH_ASK,
  RESEARCH_FINDING,
  RESEARCH_REPLY,
  STOP_ASK,
  STOP_STORY_END,
  STOP_STORY_START,
  startFakeLlm,
  TICKET_ASK,
  TICKET_BODY,
  TICKET_REPLY_START,
  TICKET_TITLE,
  WRITTEN_INSTRUCTIONS,
} from "./fake-llm.ts";
import { E2E_SKILL, E2E_SKILL_DIR, startFakeSkills } from "./fake-skills.ts";
import { dualShot, runGoogleChecks } from "./google.ts";
import { runHomeTruthChecks } from "./home-truth.ts";
import {
  agyInstallerDir,
  git,
  makeFakeComputer,
  makeGitRepo,
  makePlainFolder,
} from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, WEB } from "./lib/host.ts";
import { rememberSignIn } from "./lib/windows.ts";
import { checkModelFailures } from "./model-failures.ts";
import { expectPresentedFiles } from "./presented-files.ts";
import {
  expectChatStrip,
  expectKeptAfterSandbox,
  expectThreadStrip,
  openFilesWindow,
} from "./presented-files-ui.ts";
import { runSelfUpdateChecks } from "./self-update.ts";
import { runSessionQueueChecks } from "./session-queue.ts";
import { expectTeamHub } from "./team-hub-ui.ts";
import { runUpdateUiChecks } from "./update-ui.ts";
import {
  expectWheelScrolls,
  expectWheelUpWhileFollowing,
  openAndCloseMenu,
} from "./wheel.ts";

const FAKE_LLM_PORT = 14_999;
/** A task thread page (not a chat). */
const TASK_URL = /\/threads\/hnd-\d+/u;
const FAKE_SKILLS_PORT = 14_998;
const ROLE = process.env.E2E_ROLE ?? "fixer";
/** Any folder control (a chip "Folder: …", or "Choose a folder"). */
const FOLDER_CONTROL = /folder/iu;
/** The role's name as people see it (teamSeed.ts: the `fixer` slug is the Builder). */
const ROLE_NAME = process.env.E2E_ROLE_NAME ?? "Builder";
/** The avatar saves in the background; a reload checks it was kept. */
const AVATAR_SAVE_WAIT_MS = 1500;
const AVATAR_SAVE_ATTEMPTS = 3;
const STEP_TIMEOUT_MS = 180_000;
/** A short window, so a short chat already scrolls. */
const SHORT_WINDOW = { width: 1400, height: 420 };
const WINDOW = { width: 1400, height: 900 };
const OUT = process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-e2e-"));

/** The name typed during onboarding. */
const ONBOARDING_NAME = "Dana";

const step = (text: string) => {
  process.stdout.write(`\n▶ ${text}\n`);
};

/**
 * Every agent run got its MCP config (the Handoff tools): the host never
 * logged a failed write (Windows once started `node` as a `#!/bin/sh` shim)
 * and the stand-in CLI saw `--mcp-config` on each run.
 */
const expectMcpOnEveryRun = (log: string, cliDir: string): void => {
  const failed = log
    .split("\n")
    .filter((line) => line.includes("mcp config write failed"));
  if (failed.length > 0) {
    throw new Error(`writing a run's MCP config failed:\n${failed.join("\n")}`);
  }
  const runs = readFileSync(join(cliDir, "stub-claude.log"), "utf8")
    .split("\n")
    .filter((line) => line.includes(" mcp config: "));
  const without = runs.filter((line) => line.endsWith(" mcp config: no"));
  if (runs.length === 0 || without.length > 0) {
    throw new Error(
      `${without.length} of ${runs.length} agent runs had no MCP config`
    );
  }
  process.stdout.write(`  ${runs.length} agent runs, each with MCP config\n`);
};

// ---- fake computer --------------------------------------------------------
// Where the stand-in `claude` lives (E2E_CLI, lib/fake-computer.ts): on
// PATH ("path", default) or pinned in <dataDir>/tools ("pinned").
const CLI_SOURCE = process.env.E2E_CLI ?? "path";
const { bin, dataDir, hostEnvironment } = makeFakeComputer(OUT, CLI_SOURCE);
const home = join(OUT, "home");
const project = join(OUT, "my-project");
const secondProject = join(OUT, "second-project");
/** A plain folder (no git) on the fake Desktop, found by name. */
const DIRECT_FOLDER_NAME = "notes-folder";
const directFolder = join(home, "Desktop", DIRECT_FOLDER_NAME);
/** A plain folder the Home chat names for its task. */
const CHAT_FOLDER_NAME = "chat-notes";
/** A task card in the Home chat ("Task HND-3"). */
const TASK_CARD = /^Task HND-\d+/u;
const chatFolder = join(home, "Desktop", CHAT_FOLDER_NAME);
makeGitRepo(project, "# My project\n");
makeGitRepo(secondProject, "# Second project\n");
makePlainFolder(directFolder, "todo.txt", "buy milk\n");
makePlainFolder(chatFolder, "ideas.txt", "a chat-made task\n");

// ---- start ------------------------------------------------------------------
const skillsCatalog = startFakeSkills(FAKE_SKILLS_PORT);
/** Optional: 2x light and dark screenshots of the Google views go here. */
const GOOGLE_SHOTS = process.env.E2E_GOOGLE_SHOTS;
if (GOOGLE_SHOTS) {
  mkdirSync(GOOGLE_SHOTS, { recursive: true });
}
const llm = startFakeLlm({
  chatFolder: { name: CHAT_FOLDER_NAME, path: chatFolder },
  directFolder: { name: DIRECT_FOLDER_NAME, path: directFolder },
  googleGateway: {
    url: `${RUNTIME_URL}/llm/v1`,
    secret: () =>
      (
        JSON.parse(readFileSync(join(dataDir, "secrets.json"), "utf8")) as {
          SERVICE_SECRET: string;
        }
      ).SERVICE_SECRET,
  },
  folderPath: secondProject,
  port: FAKE_LLM_PORT,
  role: ROLE,
  task: "Create HELLO.md in the repository root with a short greeting, commit it, and report.",
});

step(`starting the host (data: ${dataDir})`);
const host = startHost(dataDir, hostEnvironment());
const hostLog = host.log;

let exitCode = 1;
/** The streamed reply's first words: they find its row. */
const LIST_START = CHAT_LIST_REPLY.slice(0, 18);
/** The reply on screen, sampled this often while it streams and lands. */
const SAMPLE_MS = 40;
/** How long the samples run on after the reply's message landed. */
const AFTER_LAND_MS = 1500;

interface StreamSample {
  /** Rows showing the orchestrator: its reply, its typing row, "Thinking". */
  agentRows: number;
  draft: boolean;
  /** The reply row's text length (0 before it shows). */
  length: number;
  markdown: boolean;
}

/**
 * Sends CHAT_LIST_ASK in the open chat and samples the page as the reply
 * streams in and lands: one orchestrator row the whole time (no typing row
 * or second bubble under the reply), the text never shrinks once written
 * (the message taking over from the draft wipes nothing), and it ends as
 * Markdown (a list, bold).
 */
const watchStreamedReply = async (
  page: Page,
  shot: (name: string) => Promise<unknown>
) => {
  await page.evaluate(
    ({ start, every }) => {
      const samples: StreamSample[] = [];
      (
        window as unknown as { __streamSamples: StreamSample[] }
      ).__streamSamples = samples;
      window.setInterval(() => {
        const rows = [...document.querySelectorAll("li.timeline-row")];
        const reply = rows.find((row) =>
          (row.textContent ?? "").includes(start)
        );
        const typing = [
          ...document.querySelectorAll("[data-slot='agent-typing']"),
        ].filter((row) => row.getBoundingClientRect().height > 0).length;
        const thinking = document.querySelectorAll(
          "[aria-label='Handoff is thinking']"
        ).length;
        const drafts = rows.filter((row) =>
          row.querySelector("[data-slot='draft']")
        ).length;
        samples.push({
          agentRows:
            (reply ? 1 : 0) + typing + thinking + Math.max(0, drafts - 1),
          draft: drafts > 0,
          length: reply ? (reply.textContent ?? "").length : 0,
          markdown: Boolean(
            reply?.querySelector("li") && reply.querySelector("strong")
          ),
        });
      }, every);
    },
    { every: SAMPLE_MS, start: LIST_START }
  );
  const message = page.getByLabel("Message Handoff");
  await message.fill(`Please ${CHAT_LIST_ASK}.`);
  await message.press("Enter");
  await page
    .locator("[data-slot='draft']")
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await page.waitForTimeout(600);
  await shot("08b-chat-streaming");
  // Landed: the message (not the draft) holds the whole reply.
  await page.waitForFunction(
    (start) =>
      [...document.querySelectorAll("li.timeline-row")].some(
        (row) =>
          (row.textContent ?? "").includes(start) &&
          !row.querySelector("[data-slot='draft']") &&
          row.querySelector("strong")
      ),
    LIST_START,
    { timeout: STEP_TIMEOUT_MS }
  );
  await shot("08c-chat-markdown-landed");
  await page.waitForTimeout(300);
  await shot("08d-chat-markdown-landed-300ms");
  await page.waitForTimeout(AFTER_LAND_MS);
  const samples = await page.evaluate(
    () =>
      (window as unknown as { __streamSamples: StreamSample[] }).__streamSamples
  );
  const seen = samples.filter((sample) => sample.length > 0);
  const extra = seen.find((sample) => sample.agentRows > 1);
  if (extra) {
    throw new Error(
      `a second orchestrator row showed with the reply: ${JSON.stringify(extra)}`
    );
  }
  let longest = 0;
  for (const sample of seen) {
    if (sample.length < longest - 1) {
      throw new Error(
        `the reply shrank from ${longest} to ${sample.length} characters (wiped and written again)`
      );
    }
    longest = Math.max(longest, sample.length);
  }
  const last = seen.at(-1);
  if (!last?.markdown) {
    throw new Error(
      `the reply didn't land as Markdown: ${JSON.stringify(last)}`
    );
  }
  step(
    `streamed reply: ${seen.length} samples, ${seen.filter((sample) => sample.draft).length} while streaming, one orchestrator row, never shrank, Markdown`
  );
};

/** The caption buttons (Windows, Linux) above every side panel's own. */
const expectSheetClearOfCaptionButtons = async (page: Page) => {
  const captions = page.locator(".desktop-window-controls");
  if (!(await captions.isVisible())) {
    return;
  }
  const captionBottom = await captions.evaluate(
    (node) => node.getBoundingClientRect().bottom
  );
  const sheetTop = await page
    .locator("[data-slot='sheet-content']")
    .evaluate((node) => node.getBoundingClientRect().top);
  if (sheetTop < captionBottom - 1) {
    throw new Error(
      `the side panel (top ${sheetTop}px) is under the caption buttons (to ${captionBottom}px)`
    );
  }
};

/**
 * Records where a new chat's first message (the first bubble) is, every
 * frame, from the send on; expectFirstMessageSteady checks it.
 */
const watchFirstMessage = async (page: Page) => {
  await page.evaluate(() => {
    const tops: number[] = [];
    (window as unknown as { __firstTops: number[] }).__firstTops = tops;
    const started = performance.now();
    const sample = () => {
      const bubble = document.querySelector("main [data-copy-group]");
      if (bubble && bubble.getAnimations({ subtree: true }).length === 0) {
        tops.push(bubble.getBoundingClientRect().top);
      }
      if (performance.now() - started < 6000) {
        requestAnimationFrame(sample);
      }
    };
    requestAnimationFrame(sample);
  });
};

/**
 * Once in place, the first message only ever moves up (the reply grows
 * under it): nothing pushes it down when the chat's timeline takes over
 * from the sent message.
 */
const expectFirstMessageSteady = async (page: Page) => {
  await page.waitForTimeout(1000);
  const tops = await page.evaluate(
    () => (window as unknown as { __firstTops: number[] }).__firstTops
  );
  const drops = tops.flatMap((top, index) => {
    const before = tops[index - 1];
    return before !== undefined && top > before + 1 ? [top - before] : [];
  });
  if (tops.length === 0 || drops.length > 0) {
    throw new Error(
      `the first message jumped down: ${JSON.stringify(drops)} (${tops.length} samples)`
    );
  }
};

/** Over the composer's long-paste limit: it becomes a text file. */
const LONG_PASTE = Array.from(
  { length: 700 },
  (_, line) => `line ${line} of a long pasted log`
).join("\n");

/**
 * A 30k-character paste turns into "Pasted text.txt"; Enter sends it with
 * no text, and two quick messages after it go out without it (an
 * attachment is sent once).
 */
const sendLongPaste = async (
  page: Page,
  shot: (name: string) => Promise<unknown>
) => {
  await page.goto(`${WEB}/dashboard`);
  const message = page.getByLabel("Message Handoff");
  await message.fill("hi");
  await message.press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  await page.getByText(CHAT_HI_REPLY).first().waitFor({ timeout: 60_000 });
  await message.focus();
  await message.evaluate((field, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    field.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: data,
      })
    );
  }, LONG_PASTE);
  const chip = page.getByRole("button", { name: "Remove Pasted text.txt" });
  await chip.waitFor({ timeout: 30_000 });
  await page
    .getByRole("button", { name: "Send" })
    .and(page.locator(":enabled"))
    .waitFor({ timeout: 30_000 });
  await message.press("Enter");
  await message.fill("after the paste one");
  await message.press("Enter");
  await message.fill("after the paste two");
  await message.press("Enter");
  const timeline = page.locator("li.timeline-row");
  await timeline
    .filter({ hasText: "Pasted text.txt" })
    .first()
    .waitFor({ timeout: 30_000 });
  await Promise.all(
    ["after the paste one", "after the paste two"].map((text) =>
      timeline.filter({ hasText: text }).first().waitFor({ timeout: 30_000 })
    )
  );
  await chip.waitFor({ state: "detached", timeout: 30_000 });
  const files = await timeline.filter({ hasText: "Pasted text.txt" }).count();
  if (files !== 1) {
    throw new Error(`the pasted file went out ${files} times`);
  }
  await shot("22c-chat-long-paste");
};

const browser = await chromium.launch();
try {
  const started = Date.now();
  const openUrl = await host.ready;
  step(`host ready in ${Math.round((Date.now() - started) / 1000)}s`);

  const adminKey = adminKeyOf(dataDir);
  await setDeploymentEnv(adminKey, {
    LLM_GATEWAY_URL: llm.url,
    HANDOFF_SKILLS_URL: skillsCatalog.url,
  });

  const page = await browser.newPage({ viewport: WINDOW });
  const shot = (name: string) =>
    page.screenshot({ path: join(OUT, `${name}.png`) });

  step("no key: the password form, not a silent sign-in");
  await page.goto(`${WEB}/api/desktop/sign-in?key=wrong`);
  await page.getByLabel("Password").waitFor({ timeout: 30_000 });
  await shot("00-no-key");

  step("open the app like the desktop window: signed in, no form");
  if (!openUrl.includes("/api/desktop/sign-in?key=")) {
    throw new Error(`the host opens ${openUrl}, not the desktop sign-in`);
  }
  step("first run: onboarding in a small window, then Home");
  // The onboarding window's size at the app's 125% zoom.
  const onboarding = await browser.newPage({
    viewport: { width: 352, height: 480 },
    deviceScaleFactor: GOOGLE_SHOTS ? 2 : 1.25,
  });
  const obShot = (name: string) =>
    onboarding.screenshot({ path: join(OUT, `${name}.png`) });
  await onboarding.goto(openUrl);
  await onboarding.waitForURL((url) => url.pathname === "/onboarding", {
    timeout: STEP_TIMEOUT_MS,
  });
  await onboarding
    .getByRole("heading", { name: "Welcome to Handoff" })
    .waitFor({ timeout: 30_000 });
  await obShot("01a-onboarding-welcome");
  await onboarding.keyboard.press("Enter");
  const nameField = onboarding.getByLabel("Your name");
  await nameField.waitFor();
  await nameField.fill(ONBOARDING_NAME);
  await onboarding.getByLabel("Email").fill("dana@example.com");
  await obShot("01b-onboarding-name");
  await nameField.press("Enter");
  // The kinds of work: skipped here, so the default team (the coding
  // agents the rest of this run uses) stays as it is.
  await onboarding
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: 30_000 });
  await obShot("01b2-onboarding-work");
  await onboarding.getByRole("button", { name: "Skip" }).click();
  // The fake home is signed in to Claude Code: it's found and suggested.
  // Scoped to Claude Code: the `agy` stand-in may be signed in as the same
  // account, so the bare text can match two choices.
  await onboarding
    .getByRole("button", { name: /^Your Claude account/u })
    .getByText("Signed in as e2e@example.com")
    .waitFor({ timeout: 60_000 });
  await obShot("01c-onboarding-harness");
  // Google's Antigravity is a choice too (pinned, its stand-in `agy` is
  // signed in where its installer puts it; on PATH mode it isn't installed
  // yet: the sign-in help shows).
  await onboarding.getByRole("button", { name: /^Google/u }).click();
  await onboarding
    .getByRole("button", { name: "Use Google" })
    .waitFor({ timeout: 10_000 });
  if (CLI_SOURCE !== "pinned") {
    // Not installed: the same Install / Sign in control as Settings.
    const install = onboarding
      .getByRole("region", { name: /sign-in$/u })
      .getByRole("button", { name: "Install" });
    await install.waitFor({ timeout: 30_000 });
    await install.scrollIntoViewIfNeeded();
  }
  await dualShot(onboarding, OUT, "g00-onboarding-google", GOOGLE_SHOTS);
  await onboarding
    .getByRole("button", { name: /^Your Claude account/u })
    .click();
  await onboarding.getByRole("button", { name: "Use Claude" }).click();
  // No folder step: folders are found later, from the chat.
  await onboarding
    .getByRole("heading", { name: `You're all set, ${ONBOARDING_NAME}` })
    .waitFor({ timeout: 30_000 });
  await obShot("01d-onboarding-done");
  // No desktop shell here: Open Handoff goes Home.
  await onboarding.getByRole("button", { name: "Open Handoff" }).click();
  await onboarding.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: 30_000,
  });
  await onboarding.close();

  step("then the main window: signed in, straight to the Home chat");
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  await page.waitForLoadState("networkidle");
  await shot("01-signed-in");

  step("sign out, then back in with one click (the key is in a cookie)");
  const signedOut = await page.evaluate(async () => {
    const response = await fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    return response.ok;
  });
  if (!signedOut) {
    throw new Error("signing out failed");
  }
  await page.goto(`${WEB}/sign-in?signedOut=true`);
  await page.getByRole("link", { name: "Sign in", exact: true }).waitFor();
  await shot("01b-signed-out-page");
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.includes("sign-in"), {
    timeout: STEP_TIMEOUT_MS,
  });
  // The later windows share this session, like the desktop shell's.
  await rememberSignIn(page);

  step("Home is a chat with Handoff");
  await page.goto(`${WEB}/dashboard`);
  await page
    .getByRole("heading", { name: "What are we working on?" })
    .waitFor({ timeout: 30_000 });
  await page.getByLabel("Message Handoff").waitFor();
  await shot("01c-home-chat");

  step("the Claude sign-in (carried over from Claude Code once) is used");
  await page.goto(`${WEB}/harnesses`);
  await page.waitForLoadState("networkidle");
  await shot("02-agents");

  step("Skills: find one on the (stub) skills.sh catalog, add it to the fixer");
  // Through the sidebar's "Tools" menu, where Skills lives.
  await page.goto(`${WEB}/dashboard`);
  await page.getByRole("button", { name: "Tools", exact: true }).click();
  await shot("03a1-agents-tools-menu");
  await page.getByRole("menuitem", { name: /^Skills/u }).click();
  await page.waitForURL((url) => url.pathname === "/skills");
  await page.getByRole("heading", { name: "Skills", exact: true }).waitFor();
  await page.waitForLoadState("networkidle");
  await shot("03a2-skills-page");
  await page.getByLabel("Search skills").fill("greeting");
  await page
    .getByRole("button", { name: new RegExp(E2E_SKILL.name, "u") })
    .first()
    .click({ timeout: 30_000 });
  await page.getByText("Start every HELLO.md").waitFor({ timeout: 30_000 });
  await shot("03b-skill-detail");
  await expectSheetClearOfCaptionButtons(page);
  await page.getByRole("button", { name: "Add to…" }).click();
  await page
    .getByRole("checkbox", { name: new RegExp(`^${ROLE_NAME}`, "u") })
    .click();
  await shot("03c-skill-add-to");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "On 1" }).waitFor({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await page.goto(`${WEB}/agents/${ROLE}`);
  await page
    .getByRole("link", { name: new RegExp(E2E_SKILL.name, "u") })
    .waitFor({ timeout: 30_000 });
  await shot("03d-role-skills");

  step("add the project folder");
  await page.goto(`${WEB}/threads/new`);
  // A new task needs no folder ("No folder" is picked); the picker adds one.
  await page.getByRole("button", { name: "Folder: No folder" }).click();
  await shot("03a-no-folder-default");
  await page.getByRole("option", { name: "Add a folder…" }).click();
  await page.getByRole("textbox", { name: "Folder" }).fill(project);
  await page.getByRole("button", { name: "Add folder" }).click();
  await page.getByText("my-project").first().waitFor({ timeout: 30_000 });
  await shot("03-folder-added");

  // A fill before the page hydrates is lost (slow Windows runners): fill until
  // the Hand off button turns on.
  const fillTask = async (text: string, attemptsLeft = 10): Promise<void> => {
    await page.getByLabel("What should get done?").fill(text);
    if (await page.getByRole("button", { name: "Hand off" }).isEnabled()) {
      return;
    }
    if (attemptsLeft <= 1) {
      throw new Error("the Hand off button never turned on");
    }
    await page.waitForTimeout(1000);
    await fillTask(text, attemptsLeft - 1);
  };

  step("hand off a task");
  await fillTask("Add a HELLO.md with a greeting to the project.");
  await page.getByRole("button", { name: "Hand off" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/threads/hnd-"), {
    timeout: STEP_TIMEOUT_MS,
  });
  step(`thread open: ${page.url()}`);
  await page
    .getByText("Done: the fixer added HELLO.md")
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await shot("04-thread-done");

  step("the fixer's CLI found the skill in its home's .claude/skills");
  const stubLog = readFileSync(join(bin, "stub-claude.log"), "utf8");
  const sawSkill = stubLog
    .split("\n")
    .some(
      (line) =>
        line.includes(" skills: ") &&
        line.includes(`"${E2E_SKILL_DIR}"`) &&
        line.includes("Start every HELLO.md")
    );
  if (!sawSkill) {
    throw new Error(
      `the agent's home had no .claude/skills/${E2E_SKILL_DIR}/SKILL.md:\n${stubLog}`
    );
  }

  step("the agent's branch is in the folder, the user's files untouched");
  const branches = git(project, "branch", "--list", "handoff/*");
  const branch = branches.replace("*", "").trim().split("\n")[0]?.trim();
  if (!branch) {
    throw new Error("no handoff/* branch in the folder");
  }
  const hello = git(project, "show", `${branch}:HELLO.md`);
  process.stdout.write(`  ${branch}:\n${hello}\n`);
  process.stdout.write(
    `  checked out: ${git(project, "branch", "--show-current")}\n`
  );
  process.stdout.write(`  model calls: ${llm.calls.join(", ")}\n`);

  const newThread = async (text: string) => {
    await page.goto(`${WEB}/threads/new`);
    await fillTask(text);
    await page.getByRole("button", { name: "Hand off" }).click();
    await page.waitForURL((url) => url.pathname.startsWith("/threads/hnd-"), {
      timeout: STEP_TIMEOUT_MS,
    });
    step(`thread open: ${page.url()}`);
  };

  await runSessionQueueChecks({
    bin,
    browser,
    newThread: async (text) => {
      await newThread(text);
      return page.url();
    },
    openUrl,
    out: OUT,
    step,
  });

  await runUpdateUiChecks({
    bin,
    browser,
    newThread: async (text) => {
      await newThread(text);
      return page.url();
    },
    openUrl,
    out: OUT,
    step,
  });

  await runSelfUpdateChecks({
    adminKey,
    browser,
    newThread: async (text) => {
      await newThread(text);
      return page.url();
    },
    openUrl,
    out: OUT,
    role: ROLE,
    step,
    web: WEB,
  });

  await runAgentMemoryChecks({
    browser,
    openUrl,
    out: OUT,
    role: ROLE,
    step,
    web: WEB,
  });

  await runBrowserChecks({
    browser,
    dataDir,
    newThread: async (text) => {
      await newThread(text);
      return page.url();
    },
    openUrl,
    out: OUT,
    role: ROLE,
    step,
    web: WEB,
  });

  await runApprovalChecks({
    adminKey,
    browser,
    openUrl,
    out: OUT,
    step,
    web: WEB,
  });

  step("a path typed in a thread: the orchestrator adds that folder");
  await newThread(`Can you add the folder ${secondProject} to Handoff?`);
  await page
    .getByText(FOLDER_ADDED_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await page.goto(`${WEB}/settings/connections`);
  await page.getByText("second-project").first().waitFor({ timeout: 30_000 });
  await shot("05-folder-added-by-orchestrator");

  step("pick a folder with no dialog: asked for the path, no hang");
  await newThread(`${PICK_FOLDER_ASK}.`);
  await page
    .getByText(PICKER_FALLBACK_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await shot("06-picker-fallback");

  step("a plain folder named in a thread: found, added, worked on in place");
  await newThread(
    `${DIRECT_FOLDER_ASK} ${DIRECT_FOLDER_NAME} and add a HELLO.md there.`
  );
  await page
    .getByText(DIRECT_DONE_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await shot("07-direct-folder-done");
  const direct = readFileSync(join(directFolder, "HELLO.md"), "utf8");
  process.stdout.write(`  ${directFolder}/HELLO.md:\n${direct}\n`);
  if (existsSync(join(directFolder, ".git"))) {
    throw new Error("git was set up in the plain folder");
  }
  if (readFileSync(join(directFolder, "todo.txt"), "utf8") !== "buy milk\n") {
    throw new Error("the plain folder's own file changed");
  }
  // Its reply linked the PNG, MP4 and Markdown it made: stored and served.
  await expectPresentedFiles({
    adminKey: adminKeyOf(dataDir),
    dataDir,
    folder: directFolder,
  });
  step("presented files: the strip under the update, each opens in the viewer");
  const directThreadUrl = page.url();
  const filesPage = await openFilesWindow(browser, openUrl);
  await expectThreadStrip(filesPage, { out: OUT, threadUrl: directThreadUrl });

  await runHomeTruthChecks({
    browser,
    newThread,
    openUrl,
    out: OUT,
    page,
    step,
    web: WEB,
  });

  await runAskFormChecks({
    browser,
    newThread,
    openUrl,
    out: OUT,
    page,
    step,
    web: WEB,
  });

  /** The task links on the Tasks page (chats never show there). */
  // The Tasks page's own rows: the sidebar lists only a few recent tasks.
  const taskLinks = async () => {
    await page.goto(`${WEB}/threads`);
    await page.waitForLoadState("networkidle");
    const rows = page.locator('main a[href^="/threads/hnd-"]');
    await rows.first().waitFor({ timeout: 30_000 });
    return await rows.count();
  };
  const tasksBefore = await taskLinks();

  step('Home chat: "hi" gets an answer, and no task');
  await page.goto(`${WEB}/dashboard`);
  const message = page.getByLabel("Message Handoff");
  await message.fill("hi");
  await watchFirstMessage(page);
  await message.press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  step(`chat open: ${page.url()}`);
  const chatUrl = page.url();
  await page
    .getByText(CHAT_HI_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await shot("08-chat-hi");
  await expectFirstMessageSteady(page);
  // The fast model names the chat (it was "hi" until then).
  await page.getByText(CHAT_TITLE).first().waitFor({ timeout: 30_000 });
  if (llm.calls.includes("create_task")) {
    throw new Error('"hi" started a task');
  }
  const tasksAfterHi = await taskLinks();
  if (tasksAfterHi !== tasksBefore) {
    throw new Error(
      `the chat shows on the Tasks page (${tasksBefore} -> ${tasksAfterHi})`
    );
  }

  step("Home chat: a Markdown reply streams in and lands as it streamed");
  await page.goto(chatUrl);
  await page
    .getByText(CHAT_HI_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await watchStreamedReply(page, shot);

  step("Home chat: a folder task, linked in the chat, reports back");
  await page.goto(chatUrl);
  await page.getByText(CHAT_HI_REPLY).first().waitFor({ timeout: 30_000 });
  await page.setViewportSize(SHORT_WINDOW);
  const taskAsk = `Please ${CHAT_TASK_ASK} ${CHAT_FOLDER_NAME}.`;
  await page.getByLabel("Message Handoff").fill(taskAsk);
  await page.getByLabel("Message Handoff").press("Enter");
  await page.getByText(taskAsk).first().waitFor({ timeout: 30_000 });
  // The mouse wheel works while the reply comes in, and holds.
  await expectWheelUpWhileFollowing(page, () =>
    page
      .getByText(CHAT_TASK_REPLY)
      .first()
      .waitFor({ timeout: STEP_TIMEOUT_MS })
  );
  // The task's card in the chat's flow.
  const chip = page
    .getByRole("article", { name: TASK_CARD })
    .getByRole("link")
    .first();
  await chip.waitFor({ timeout: STEP_TIMEOUT_MS });
  // The back-report: one plain line from the task's card, never the lead's
  // own words (those stay in the task).
  await page
    .getByText(`${CHAT_TASK_TITLE} is finished.`)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  if ((await page.getByText(CHAT_TASK_DONE).count()) > 0) {
    throw new Error("the task's own words were copied into the chat");
  }
  await shot("09-chat-task-reported");
  step("the mouse wheel scrolls the chat, also after a menu was open");
  await expectWheelScrolls(page, "chat");
  await openAndCloseMenu(page);
  await expectWheelScrolls(page, "chat after a menu");
  await page.setViewportSize(WINDOW);
  const chatHello = readFileSync(join(chatFolder, "HELLO.md"), "utf8");
  process.stdout.write(`  ${chatFolder}/HELLO.md:\n${chatHello}\n`);
  if (existsSync(join(chatFolder, ".git"))) {
    throw new Error("git was set up in the chat's plain folder");
  }
  // The task opens beside the chat.
  await chip.click();
  await page
    .getByText(`${CHAT_TASK_MARK} `)
    .first()
    .waitFor({ timeout: 30_000 });
  await shot("10-chat-task-page");
  if ((await taskLinks()) !== tasksBefore + 1) {
    throw new Error("the chat's task isn't on the Tasks page");
  }
  await page.getByText(CHAT_TASK_TITLE).first().waitFor({ timeout: 30_000 });
  await shot("11-tasks-page");
  await page.setViewportSize({ ...SHORT_WINDOW, height: 300 });
  await expectWheelScrolls(page, "tasks page");
  await page.setViewportSize(WINDOW);

  step("Home chat: Stop ends a reply halfway, the next message works");
  await page.goto(`${WEB}/dashboard`);
  await page.getByLabel("Message Handoff").fill(STOP_ASK);
  await page.getByLabel("Message Handoff").press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  // The reply streams in; meanwhile the send button is Stop.
  await page
    .getByText(STOP_STORY_START)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  const stopButton = page.getByRole("button", { name: "Stop", exact: true });
  await stopButton.waitFor({ timeout: 30_000 });
  await stopButton.hover();
  await shot("12a-chat-stop-button");
  const stoppedAt = Date.now();
  await stopButton.click();
  await page.getByText("Stopped", { exact: true }).first().waitFor({
    timeout: 30_000,
  });
  const stopMs = Date.now() - stoppedAt;
  step(`stopped in ${stopMs} ms`);
  await stopButton.waitFor({ state: "detached", timeout: 30_000 });
  // What it had written stays; the rest never came.
  await page.getByText(STOP_STORY_START).first().waitFor({ timeout: 10_000 });
  if ((await page.getByText(STOP_STORY_END).count()) > 0) {
    throw new Error("the stopped reply ran to its end");
  }
  if ((await page.getByLabel("Handoff is thinking").count()) > 0) {
    throw new Error("Handoff still shows thinking after Stop");
  }
  await shot("12b-chat-stopped");
  await page.getByLabel("Message Handoff").fill("hi");
  await page.getByLabel("Message Handoff").press("Enter");
  await page
    .getByText(CHAT_HI_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await shot("12c-chat-after-stop");

  step("Home chat: a research question runs as a task without a folder");
  const callsBefore = llm.calls.length;
  await page.goto(`${WEB}/dashboard`);
  const ask = page.getByLabel("Message Handoff");
  await ask.fill(`Please ${RESEARCH_ASK}.`);
  await ask.press("Enter");
  await page.waitForURL(
    (url) => url.pathname.startsWith("/chat/") && url.href !== chatUrl,
    { timeout: STEP_TIMEOUT_MS }
  );
  await page
    .getByText(RESEARCH_REPLY)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await shot("18-research-chat-started");
  // The task closes by itself; its card says the result is ready, and the
  // findings stay in the task (no report dump in the chat).
  await page
    .locator("[data-task-card] [data-card-status='ready']")
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await page
    .getByText("is ready to open.")
    .first()
    .waitFor({ timeout: 30_000 });
  if ((await page.getByText(RESEARCH_FINDING).count()) > 0) {
    throw new Error("the research findings were pasted into the chat");
  }
  await shot("19-research-chat-summary");
  const researchCalls = llm.calls.slice(callsBefore);
  process.stdout.write(`  research calls: ${researchCalls.join(", ")}\n`);
  if (researchCalls.some((call) => call.endsWith("_folder"))) {
    throw new Error(`the research task looked for a folder: ${researchCalls}`);
  }
  if (!researchCalls.includes("delegate")) {
    throw new Error("the research task never delegated");
  }
  // The agent ran in a scratch folder in Handoff's own data, not the user's.
  const researchLog = readFileSync(join(bin, "stub-claude.log"), "utf8");
  const research = researchLog.lastIndexOf("research: true");
  const cwd = researchLog
    .slice(0, research)
    .split("cwd: ")
    .at(-1)
    ?.split("\n")[0];
  process.stdout.write(`  research agent cwd: ${cwd}\n`);
  if (!(research > 0 && cwd?.startsWith(dataDir))) {
    throw new Error(
      `the research agent didn't run in a scratch folder: ${cwd}`
    );
  }
  const taskHref = await page
    .getByRole("article", { name: TASK_CARD })
    .getByRole("link")
    .first()
    .getAttribute("href", { timeout: 30_000 });
  if (!(taskHref && TASK_URL.test(taskHref))) {
    throw new Error(`the chat's task chip doesn't link a task: ${taskHref}`);
  }
  await page.goto(new URL(taskHref, page.url()).toString());
  await page.getByText(RESEARCH_ANSWER).first().waitFor({ timeout: 30_000 });
  // Closed on its own: the findings are the answer, no merge to do.
  await page
    .getByText("Closed — result above")
    .first()
    .waitFor({ timeout: 30_000 });
  await page.getByText("Result", { exact: true }).first().waitFor();
  await shot("20-research-task");

  step(
    "presented files: a scratch task's files still open after its sandbox is gone"
  );
  await expectKeptAfterSandbox(filesPage, {
    adminKey,
    dataDir,
    out: OUT,
    taskUrl: page.url(),
  });

  step("presented files: Handoff links them in the Home chat; folder viewer");
  await expectChatStrip(filesPage, {
    folder: directFolder,
    folderName: DIRECT_FOLDER_NAME,
    out: OUT,
    web: WEB,
  });
  await filesPage.close();

  step("Home chat: a backlog ticket, straight to the point, nothing starts");
  const ticketCallsBefore = llm.calls.length;
  await page.goto(`${WEB}/dashboard`);
  const ticketAsk = page.getByLabel("Message Handoff");
  await ticketAsk.fill(`Please ${TICKET_ASK}, related to HND-1.`);
  await ticketAsk.press("Enter");
  await page
    .getByText(TICKET_REPLY_START)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  // Landed: the reply is a message, no longer a streaming draft.
  await page
    .locator("[data-slot='draft']")
    .first()
    .waitFor({ state: "detached", timeout: 30_000 });
  await shot("21-chat-backlog-ticket");
  const ticketHref = await page
    .getByRole("article", { name: TASK_CARD })
    .getByRole("link")
    .first()
    .getAttribute("href", { timeout: 30_000 });
  if (!(ticketHref && TASK_URL.test(ticketHref))) {
    throw new Error(`the ticket's card doesn't link a task: ${ticketHref}`);
  }
  await page.goto(new URL(ticketHref, page.url()).toString());
  await page.getByText(TICKET_TITLE).first().waitFor({ timeout: 30_000 });
  await page.getByText(TICKET_BODY).first().waitFor({ timeout: 30_000 });
  await page.getByText("Backlog").first().waitFor({ timeout: 30_000 });
  await page.getByText("HND-1").first().waitFor({ timeout: 30_000 });
  await shot("22-backlog-ticket");
  const ticketCalls = llm.calls.slice(ticketCallsBefore);
  process.stdout.write(`  ticket calls: ${ticketCalls.join(", ")}\n`);
  if (ticketCalls.includes("delegate")) {
    throw new Error(`a backlog ticket started work: ${ticketCalls}`);
  }

  step("Home chat: a long paste goes alone, and once");
  await sendLongPaste(page, shot);

  step("the folder lives in the chat's header, never in the composer");
  // The long paste left us in its chat: no folder yet, one icon in the header.
  await page
    .locator("header")
    .getByRole("button", { name: "Choose a folder" })
    .first()
    .waitFor({ timeout: 30_000 });
  const composerFolders = async () =>
    await page
      .locator("form")
      .filter({ has: page.getByLabel("Message Handoff") })
      .getByRole("button", { name: FOLDER_CONTROL })
      .count();
  if ((await composerFolders()) > 0) {
    throw new Error("a chat's composer shows a folder control");
  }
  await shot("23-chat-folder-in-header");
  await page.goto(`${WEB}/dashboard`);
  await page.getByLabel("Message Handoff").waitFor({ timeout: 30_000 });
  if (
    (await composerFolders()) > 0 ||
    (await page.getByText("No folder").count()) > 0
  ) {
    throw new Error("Home's composer shows a folder control");
  }

  step("a second team, made with New team on the Team page");
  const SECOND = "Research Lead";
  await page.goto(`${WEB}/dashboard`);
  await page.getByRole("link", { name: /^Team/u }).first().click();
  await page.waitForURL((url) => url.pathname === "/teams");
  await page.getByRole("button", { name: "New team" }).click();
  await page.getByRole("heading", { name: "New team" }).waitFor();
  await page.getByRole("tab", { name: "Describe it" }).click();
  await page
    .getByLabel("What should this team take care of?")
    .fill("Research questions for us and write up what they find");
  await page.getByRole("button", { name: "Draft my team" }).click();
  await page.getByLabel("Team name").waitFor({ timeout: STEP_TIMEOUT_MS });
  await page.getByLabel("Team name").fill(SECOND);
  await page.getByRole("button", { name: "Create team" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/orchestrators/"), {
    timeout: 30_000,
  });
  const secondSlug = page.url().split("/orchestrators/")[1]?.split(/[?#]/u)[0];
  if (!secondSlug) {
    throw new Error(`no orchestrator page: ${page.url()}`);
  }
  step(`  created @${secondSlug}`);

  step(
    "@ in the chat lists orchestrators and agents; the mentioned one answers"
  );
  await page.goto(`${WEB}/dashboard`);
  const talk = page.getByLabel("Message Handoff");
  await talk.fill("@");
  const menu = page.getByRole("listbox", { name: "Talk to" });
  await menu.getByRole("option", { name: SECOND }).waitFor({ timeout: 30_000 });
  await menu.getByRole("option", { name: "Builder" }).first().waitFor();
  await page.getByText("Orchestrators", { exact: true }).first().waitFor();
  await page.getByText("Agents", { exact: true }).first().waitFor();
  await page.waitForTimeout(400);
  await shot("12a-mention-menu");
  await menu.getByRole("option", { name: SECOND }).click();
  if ((await talk.inputValue()) !== `@${secondSlug} `) {
    throw new Error(`the pick typed "${await talk.inputValue()}"`);
  }
  await talk.pressSequentially("what's new?");
  await talk.press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  const otherChat = page.url();
  const fromSecond = page.getByText(chatHiFrom(SECOND)).first();
  await fromSecond.waitFor({ timeout: STEP_TIMEOUT_MS });
  // Attributed to it: its name heads the reply.
  const author = page
    .locator("[data-copy-group]", { has: page.getByText(chatHiFrom(SECOND)) })
    .getByText(SECOND, { exact: true });
  await author.first().waitFor({ timeout: 30_000 });
  await shot("12b-reply-from-second-orchestrator");

  step("the next message goes back to Handoff");
  await talk.fill("thanks");
  await talk.press("Enter");
  await page.getByText(CHAT_HI_REPLY).first().waitFor({
    timeout: STEP_TIMEOUT_MS,
  });

  step("Handoff hands the chat to the fixer; it answers from then on");
  await talk.fill(`${CHAT_TALK_TO_ASK} ${ROLE}`);
  await talk.press("Enter");
  await page.getByText("Here's Builder.").first().waitFor({
    timeout: STEP_TIMEOUT_MS,
  });
  const switcher = page.getByRole("button", { name: /^Talking to Builder/u });
  await switcher.waitFor({ timeout: 30_000 });
  await talk.fill("hello");
  // Sampled while Builder answers: one typing row at most, and it's Builder's
  // (never a stale Handoff row from before the handover).
  const typingRows = page.locator('[data-slot="agent-typing"]');
  const seen: string[][] = [];
  const hints = new Set<string>();
  const fixerReply = page.getByText(chatHiFrom("Builder")).first();
  await talk.press("Enter");
  const sampleUntilAnswered = async (deadline: number): Promise<void> => {
    if (await fixerReply.isVisible()) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error("Builder never answered");
    }
    seen.push(await typingRows.allInnerTexts());
    // The composer names who answers, too (its rotating hints included).
    hints.add((await talk.getAttribute("placeholder")) ?? "");
    await page.waitForTimeout(100);
    await sampleUntilAnswered(deadline);
  };
  await sampleUntilAnswered(Date.now() + STEP_TIMEOUT_MS);
  // Settled: nobody else is left thinking.
  await page.waitForTimeout(2500);
  seen.push(await typingRows.allInnerTexts());
  const bad = seen.find(
    (rows) => rows.length > 1 || rows.some((row) => !row.includes("Builder"))
  );
  if (bad) {
    throw new Error(
      `wrong typing rows after the handover: ${JSON.stringify(bad)}`
    );
  }
  hints.add((await talk.getAttribute("placeholder")) ?? "");
  if ([...hints].some((hint) => hint.includes("Handoff"))) {
    throw new Error(`the composer still names Handoff: ${[...hints]}`);
  }
  step(
    `  typing rows sampled ${seen.length}x, ${seen.filter((rows) => rows.length > 0).length} showing: only Builder's`
  );
  await shot("12c-talking-to-fixer");
  const handoffItem = page
    .getByRole("menuitemradio", { name: /Handoff/u })
    .first();
  const openSwitcher = async (name: string) => {
    await switcher.click();
    await handoffItem.waitFor();
    // Past the menu's open animation.
    await page.waitForTimeout(600);
    await shot(name);
  };
  await openSwitcher("12d-switcher-open");
  await page.keyboard.press("Escape");
  await page.emulateMedia({ colorScheme: "dark" });
  await openSwitcher("12d-switcher-open-dark");
  await handoffItem.click();
  await page
    .getByRole("button", { name: /^Talking to Handoff/u })
    .waitFor({ timeout: 30_000 });
  await talk.fill("@");
  await page
    .getByRole("listbox", { name: "Talk to" })
    .getByRole("option", { name: SECOND })
    .waitFor();
  await page.waitForTimeout(400);
  await shot("12a-mention-menu-dark");
  await talk.fill("");
  await page.goto(otherChat);
  await page.getByText(chatHiFrom("Builder")).first().waitFor({
    timeout: 30_000,
  });
  await shot("12e-chat-dark");
  await page.emulateMedia({ colorScheme: "light" });

  step("the fixer's Chat button starts a chat with it");
  await page.goto(`${WEB}/agents/${ROLE}`);
  await page.getByRole("link", { name: "Chat", exact: true }).click();
  await page
    .getByRole("button", { name: /^Talking to Builder/u })
    .waitFor({ timeout: 30_000 });
  await shot("12f-new-chat-with-fixer");

  step(
    "Generate an avatar for the agent: the model draws it, the agent keeps it"
  );
  // From the Team page: one click on the agent's card peeks it; its avatar
  // opens the picker, and picking saves at once (no Edit, no Save).
  await page.goto(`${WEB}/teams`);
  await page
    .getByRole("link", { name: /^Builder$/u })
    .first()
    .click();
  await page.waitForURL(
    (url) => url.searchParams.get("peek") === `role:${ROLE}`
  );
  const avatarButton = page.getByRole("button", { name: /^Change .*avatar$/u });
  await avatarButton.first().click();
  await page.getByRole("button", { name: "Generate" }).click();
  // The model's own drawing (not the composer's stand-in).
  await page
    .getByText(AVATAR_MARK.why)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await shot("12-avatar-drawn");
  await page.getByRole("button", { name: "Use it" }).click();
  const drawn = page.getByRole("radio", { name: "Drawn for this agent" });
  // Picked: the agent wears it at once (saved in the background).
  await drawn.waitFor({ state: "attached", timeout: 30_000 });
  await page.keyboard.press("Escape");
  // Kept: a reload (the peek is in the URL) still shows it picked.
  const keptAfterReload = async (attemptsLeft: number): Promise<boolean> => {
    await page.waitForTimeout(AVATAR_SAVE_WAIT_MS);
    await page.reload();
    await avatarButton.first().click();
    await drawn.waitFor({ state: "attached", timeout: 30_000 });
    if ((await drawn.isChecked()) || attemptsLeft <= 1) {
      return drawn.isChecked();
    }
    await page.keyboard.press("Escape");
    return keptAfterReload(attemptsLeft - 1);
  };
  if (!(await keptAfterReload(AVATAR_SAVE_ATTEMPTS))) {
    throw new Error("the drawn avatar wasn't saved on the agent");
  }
  const rendered = await page
    .locator("label", { has: drawn })
    .locator("svg path, svg rect, svg circle")
    .count();
  if (rendered === 0) {
    throw new Error("the drawn avatar didn't render");
  }
  await shot("13-avatar-saved");
  await expectTeamHub(browser, {
    openUrl,
    out: OUT,
    role: ROLE,
    roleName: "Builder",
    threadUrl: directThreadUrl,
  });
  if (!llm.calls.includes("draw_mark")) {
    throw new Error("Generate never asked the model");
  }
  step("New team from one sentence, then a three-field New agent on it");
  await page.goto(`${WEB}/dashboard`);
  const teamComposer = page.getByLabel("Message Handoff");
  await teamComposer.fill("/team");
  await page.getByRole("option", { name: /New team/u }).waitFor();
  await teamComposer.press("Enter");
  await page.getByRole("heading", { name: "New team" }).waitFor();
  await page.getByRole("tab", { name: "Describe it" }).click();
  await page
    .getByLabel("What should this team take care of?")
    .fill("Plan our company events and book the venues");
  await page.getByRole("button", { name: "Draft my team" }).click();
  // The model's draft, editable before anything is made.
  await page
    .getByLabel(`${DRAFTED_TEAM.agents[0]?.name}: name`)
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await shot("13b-new-team-draft");
  await page.getByRole("button", { name: "Create team" }).click();
  await page.waitForURL((url) => url.pathname === "/orchestrators/events", {
    timeout: 30_000,
  });
  await page.goto(`${WEB}/dashboard`);
  const agentComposer = page.getByLabel("Message Handoff");
  await agentComposer.fill("/agent");
  await page.getByRole("option", { name: /New agent/u }).waitFor();
  await agentComposer.press("Enter");
  await page.getByRole("heading", { name: "New agent" }).waitFor();
  await page.getByLabel("Name").fill("Newsletter writer");
  await page
    .getByLabel("What should it do?")
    .fill("Writes our weekly newsletter from the week's news");
  await page.getByRole("button", { name: "Write it for me" }).click();
  // "Write it for me" fills the box with the model's instructions.
  await page.waitForFunction(
    (written) =>
      [...document.querySelectorAll("textarea")].some(
        (box) => box.value === written
      ),
    WRITTEN_INSTRUCTIONS,
    { timeout: STEP_TIMEOUT_MS }
  );
  await shot("13c-new-agent");
  await page.getByRole("button", { name: "Create agent" }).click();
  // The new agent opens in its peek, in place.
  await page.waitForURL(
    (url) => url.searchParams.get("peek") === "role:newsletter-writer",
    { timeout: 30_000 }
  );
  for (const call of ["team_draft", "agent_instructions"]) {
    if (!llm.calls.includes(call)) {
      throw new Error(`the create flows never asked the model (${call})`);
    }
  }

  process.stdout.write(`  model calls: ${llm.calls.join(", ")}\n`);
  const log = hostLog.join("");
  if (CLI_SOURCE !== "pinned" && log.includes("tools: installing")) {
    throw new Error(
      `the runtime installed CLIs although they're on PATH:\n${log}`
    );
  }
  // Windows: agents ran on Handoff's own POSIX tools, set up on first
  // start, never the runner's Git (E2E_NO_GIT takes it off PATH).
  if (
    process.platform === "win32" &&
    !log.includes("tools: Windows tools ready")
  ) {
    throw new Error(`Handoff's Windows tools were never set up:\n${log}`);
  }

  await runGoogleChecks({
    bin,
    cliSource: CLI_SOURCE,
    agyDir: agyInstallerDir(home),
    browser,
    llmCalls: llm.calls,
    openUrl,
    out: OUT,
    role: ROLE,
    shotsDir: GOOGLE_SHOTS,
    step,
    timeoutMs: STEP_TIMEOUT_MS,
  });

  step("About & updates: no Tauri API in a browser, no crash");
  await page.goto(`${WEB}/settings/updates`);
  await page
    .getByRole("heading", { name: "About & updates" })
    .waitFor({ timeout: 30_000 });
  await page
    .getByText("Updates are checked and installed by the Handoff desktop app")
    .waitFor({ timeout: 30_000 });
  await shot("14-about-and-updates");
  await page.goto(`${WEB}/settings/appearance`);
  await page.getByRole("heading", { name: "Appearance" }).first().waitFor({
    timeout: 30_000,
  });
  await shot("15-settings-appearance");

  step("quick prompt: only the palette, over a transparent page");
  // The same page (signed in), at the quick window's size.
  const quick = page;
  await quick.setViewportSize({ width: 760, height: 540 });
  await quick.goto(`${WEB}/quick`);
  const prompt = quick.getByPlaceholder("Ask Handoff or run a command…");
  await prompt.waitFor({ timeout: 30_000 });
  const background = await quick.evaluate(() =>
    [document.documentElement, document.body]
      .map((element) => getComputedStyle(element).backgroundColor)
      .join(" ")
  );
  if (background !== "rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)") {
    throw new Error(`the quick prompt's page isn't transparent: ${background}`);
  }
  await quick.screenshot({
    path: join(OUT, "16-quick-prompt.png"),
    omitBackground: true,
  });
  // A command name runs the command; a sentence asks Handoff.
  await prompt.fill("dark");
  await quick
    .getByRole("option")
    .first()
    .getByText("Mode: Dark")
    .waitFor({ timeout: 10_000 });
  await prompt.fill("why is the build slow on my laptop");
  await quick
    .getByRole("option")
    .first()
    .getByText("Ask Handoff:")
    .waitFor({ timeout: 10_000 });
  await quick.screenshot({
    path: join(OUT, "17-quick-prompt-ask.png"),
    omitBackground: true,
  });
  // A failing model says why, in its own chats (before the manager takes
  // new chats over).
  await checkModelFailures(page, WEB, step);
  // Last: a business manager changes who new chats talk to.
  await runBusinessManagerChecks({
    browser,
    openUrl,
    out: OUT,
    step,
    web: WEB,
  });

  step("every agent run got the Handoff MCP config");
  expectMcpOnEveryRun(hostLog.join(""), bin);
  exitCode = 0;
  step(`PASS (screenshots in ${OUT})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : error}\n`
  );
  process.stdout.write(`model calls: ${llm.calls.join(", ")}\n`);
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  process.stdout.write(`host log: ${join(OUT, "host.log")}\n`);
  try {
    process.stdout.write(
      `stub claude log:\n${readFileSync(join(bin, "stub-claude.log"), "utf8")}\n`
    );
  } catch {
    process.stdout.write("stub claude never ran\n");
  }
  const [open] = browser.contexts().flatMap((context) => context.pages());
  await open?.screenshot({ path: join(OUT, "failure.png") }).catch(() => 0);
} finally {
  await browser.close();
  host.process.kill("SIGTERM");
  llm.stop();
  skillsCatalog.stop();
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  try {
    copyFileSync(join(bin, "stub-claude.log"), join(OUT, "stub-claude.log"));
  } catch {
    // The stub never ran.
  }
  try {
    copyFileSync(join(bin, "stub-gemini.log"), join(OUT, "stub-gemini.log"));
  } catch {
    // The Gemini stub never ran.
  }
}
process.exit(exitCode);
