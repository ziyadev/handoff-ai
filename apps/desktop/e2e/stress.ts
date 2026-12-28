/**
 * Desktop stress test: the built host (src-tauri/resources) on a fake
 * computer (lib/fake-computer.ts) with a scripted orchestrator model
 * (stress-llm.ts), driven in Chromium. Separate from run.ts (the happy path):
 *
 * 1. Chats: CHAT_COUNT chats opened at once from Home, two messages each, in
 *    parallel: plain, 20k characters, unicode / emoji / RTL, code blocks.
 *    Every message gets exactly one reply, none is lost or shown twice, and
 *    every chat gets a title.
 * 2. Fan-out: one chat starts FANOUT_TASKS tasks at once in two folders (a
 *    git repository whose path has spaces and non-ASCII, and a plain folder
 *    found by name). All finish, each reports back into the chat exactly
 *    once, and the model is called a bounded number of times (no chat <->
 *    task ping-pong), also after a quiet period.
 * 3. Folders: a folder named in Cyrillic is found by name; find_folder in a
 *    huge tree answers in under FIND_LIMIT_MS; a task in a folder that was
 *    deleted after it was added gets a clear answer, not a hang.
 * 4. Restart: the host is killed (SIGKILL, like a crash) while a worker is
 *    busy and started again on the same data: the app comes back signed in,
 *    the chats are intact, and the task ends (done, or failed with a reason).
 * 5. UI: NAV_ROUNDS quick moves between Home, Tasks, Settings and chats with
 *    no console errors and a JS heap that stays bounded; the fixed zoom (no shortcut changes it).
 * 6. Heavy load: HEAVY_TASKS workers at once that stream fast (many tool
 *    calls, MB-sized outputs and lines, stderr noise), each with a CPU-bound
 *    child (a stand-in for Blender), every third one crashing mid-stream.
 *    The host stays up and answers quickly, every worker ends (crashed ones
 *    as failed), no CPU-bound child is left behind, and the pages watching
 *    the work stay smooth. Peak memory and CPU per process, OCC retries,
 *    callbacks, page long tasks and the host's response times go to
 *    `summary.heavy`. `STRESS_ONLY=heavy` runs only this (and the boot).
 * 7. Company (stress-company.ts): a non-dev company with five orchestrators,
 *    twenty roles, skills and routines runs 50 tasks and 10 chats at once:
 *    messages queued while turns run, asks and approvals answered, a second
 *    window across every page, reloads, a quit mid-run like the desktop
 *    shell's and a restart. Lost or duplicated messages, stuck work, orphan
 *    agents, function errors and OCC retries, page timings, memory and the
 *    toasts people saw go to `summary.company` (graphs: company-*.svg).
 *    `STRESS_ONLY=company` runs only this (and the boot).
 *
 * Timings (boot, first reply, task completion, find_folder, navigation) go to
 * `<E2E_OUT>/summary.json`, screenshots next to it.
 *
 * Run: bun apps/desktop/e2e/stress.ts (after `bun run build:resources`).
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, BrowserContext, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import { E2E_SKILL, startFakeSkills } from "./fake-skills.ts";
import {
  git,
  makeFakeComputer,
  makeGitRepo,
  makePlainFolder,
} from "./lib/fake-computer.ts";
import type { RunningHost } from "./lib/host.ts";
import {
  adminKeyOf,
  startHost,
  streamFunctionLogs,
  tableRows,
  WEB,
} from "./lib/host.ts";
import {
  childWith,
  processesWithArg,
  sampleProcess,
} from "./lib/proc-stats.ts";
import { TASKS as COMPANY_TASKS, runCompany } from "./stress-company.ts";
import {
  ackFor,
  FANOUT_ASK,
  FANOUT_TASKS,
  FIND_ASK,
  fanoutReply,
  findReply,
  GONE_ASK,
  goneReply,
  HEAVY_ASK,
  HEAVY_CRASH_EVERY,
  HEAVY_TASKS,
  HEAVY_WORKER_SECONDS,
  heavyReply,
  RESTART_ASK,
  startStressLlm,
} from "./stress-llm.ts";

const FAKE_LLM_PORT = 14_998;
const FAKE_SKILLS_PORT = 14_997;
const ROLE = "fixer";
const CHAT_COUNT = 10;
const LONG_MESSAGE_CHARS = 20_000;
const CHAT_STAGGER_MS = 300;
const NAV_ROUNDS = 200;
const FIND_LIMIT_MS = 3000;
/** Model calls a fan-out chat may make: one create_task per task, one reply, slack. */
const FANOUT_CHAT_CALL_LIMIT = FANOUT_TASKS + 3;
/** Model calls one task may make: delegate, wait, post, set done, wait, slack. */
const TASK_CALL_LIMIT = 8;
/** How long the fan-out waits, quiet, for a ping-pong to show. */
const QUIET_MS = 20_000;
/** A heap this much above the warm one after the navigation fails the run. */
const HEAP_GROWTH_LIMIT = 1.6;
const HEAP_SLACK_BYTES = 15 * 1024 * 1024;
const NAV_WARMUP_ROUNDS = 20;
const STEP_TIMEOUT_MS = 180_000;
const TASK_TIMEOUT_MS = 300_000;
/** After a crash: a busy run must end within this (done or failed). */
const RESTART_OUTCOME_MS = 6 * 60_000;
const HUGE_DIRS = 60;
const HUGE_SUBDIRS = 20;
const HUGE_FILES = 50;
/** `STRESS_ONLY=heavy`: boot, onboarding and the heavy-load phase only. */
const ONLY = process.env.STRESS_ONLY ?? "";
/** stub-claude.mjs BUSY_LOOP_ARG: the CPU-bound child of a heavy worker. */
const BUSY_LOOP_ARG = "--handoff-stress-busy-loop";
/** Every heavy worker must end within this. */
const HEAVY_TIMEOUT_MS = 6 * 60_000;
/** After the workers ended: no CPU-bound child may outlive this. */
const ORPHAN_GRACE_MS = 30_000;
const SAMPLE_MS = 2000;
const PING_MS = 500;
/** The host (runtime + web server) must answer a static file within this. */
const PING_LIMIT_MS = 2000;
/** The page watching the heavy work: total long-task time per minute of load. */
const LONG_TASK_BUDGET_MS_PER_MIN = 6000;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-stress-"));
mkdirSync(OUT, { recursive: true });

const step = (text: string) => {
  process.stdout.write(`\n▶ ${text}\n`);
};
const note = (text: string) => {
  process.stdout.write(`  ${text}\n`);
};

const summary: Record<string, unknown> = {
  startedAt: new Date().toISOString(),
};
const failures: string[] = [];
/** A failed check: recorded, the run goes on, the exit code says it. */
const check = (ok: boolean, what: string) => {
  if (ok) {
    note(`ok: ${what}`);
    return;
  }
  failures.push(what);
  process.stdout.write(`  ✗ ${what}\n`);
};

// ---- fake computer ----------------------------------------------------------
const { bin, dataDir, home, hostEnvironment } = makeFakeComputer(OUT, "path");
const desktop = join(home, "Desktop");
/** A git repository whose path has spaces and non-ASCII. */
const gitFolder = makeGitRepo(
  join(desktop, "Mon Projet ü 文件"),
  "# Stress repo\n"
);
/** Added by path in Settings (spaces, accents, CJK). */
const uiFolder = makeGitRepo(join(desktop, "Café Ünïcode 項目"), "# UI\n");
const PLAIN_FOLDER_NAME = "stress-notes";
const plainFolder = makePlainFolder(
  join(desktop, PLAIN_FOLDER_NAME),
  "notes.txt",
  "keep me\n"
);
/** Named in Cyrillic only: found by name. */
const CYRILLIC_NAME = "проект";
makePlainFolder(join(desktop, CYRILLIC_NAME), "файл.txt", "привет\n");
/** Added, then deleted before a task uses it. */
const goneFolder = makeGitRepo(join(desktop, "doomed folder"), "# Doomed\n");
/** A huge tree, with the folder to find deep inside. */
const NEEDLE = "needle-target";
const makeHugeTree = () => {
  const root = join(desktop, "huge-tree");
  for (let dir = 0; dir < HUGE_DIRS; dir += 1) {
    for (let sub = 0; sub < HUGE_SUBDIRS; sub += 1) {
      const path = join(root, `d${dir}`, `s${sub}`);
      mkdirSync(path, { recursive: true });
      for (let file = 0; file < HUGE_FILES; file += 1) {
        writeFileSync(join(path, `f${file}.txt`), "");
      }
    }
  }
  mkdirSync(join(root, "d42", NEEDLE), { recursive: true });
  return HUGE_DIRS * HUGE_SUBDIRS * HUGE_FILES;
};
const hugeStarted = Date.now();
summary.hugeTreeFiles = makeHugeTree();
note(
  `huge tree: ${summary.hugeTreeFiles} files in ${Date.now() - hugeStarted} ms`
);

const llm = startStressLlm({
  gitFolder,
  goneFolder,
  plainFolderName: PLAIN_FOLDER_NAME,
  port: FAKE_LLM_PORT,
  role: ROLE,
});

const skillsCatalog = startFakeSkills(FAKE_SKILLS_PORT);

// ---- host -------------------------------------------------------------------
const hostLog: string[] = [];
let host: RunningHost | undefined;
let stopLogs: () => void = () => {
  // Nothing streams yet.
};

/** Starts the host, waits for it, points the orchestrator at the fake model. */
const bootHost = async (label: string): Promise<string> => {
  const started = Date.now();
  // Quit like the desktop shell: "shutdown" on stdin (src-tauri lib.rs).
  const running = startHost(
    dataDir,
    { ...hostEnvironment(), HANDOFF_EXIT_ON_STDIN_CLOSE: "1" },
    hostLog
  );
  host = running;
  const openUrl = await running.ready;
  // The host sets the real gateway on every start: point it back.
  const adminKey = adminKeyOf(dataDir);
  await setDeploymentEnv(adminKey, {
    LLM_GATEWAY_URL: llm.url,
    HANDOFF_SKILLS_URL: skillsCatalog.url,
  });
  stopLogs();
  stopLogs = streamFunctionLogs(adminKey, join(OUT, "functions.log"));
  const bootMs = Date.now() - started;
  summary[`${label}BootMs`] = bootMs;
  step(`host ready (${label}) in ${bootMs} ms`);
  return openUrl;
};

// ---- page helpers -------------------------------------------------------------
const consoleErrors: string[] = [];
const watchConsole = (page: Page, label: string) => {
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(`${label}: ${message.text().slice(0, 300)}`);
    }
  });
  page.on("pageerror", (error) => {
    consoleErrors.push(`${label}: pageerror ${error.message.slice(0, 300)}`);
  });
};

const shot = (page: Page, name: string) =>
  page.screenshot({ path: join(OUT, `${name}.png`) }).catch(() => undefined);

/** How often `needle` shows on the page outside the sidebar (chat list previews). */
const countOnPage = (page: Page, needle: string): Promise<number> =>
  page.evaluate((text) => {
    // Rendered text: what the person sees (not hidden copies).
    const count = (haystack: string) => haystack.split(text).length - 1;
    const sidebar = [
      ...document.querySelectorAll<HTMLElement>("[data-sidebar='sidebar']"),
    ];
    return (
      // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is the point.
      count(document.body.innerText) -
      // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is the point.
      sidebar.reduce((sum, element) => sum + count(element.innerText), 0)
    );
  }, needle);

const waitForCount = async (
  page: Page,
  needle: string,
  atLeast: number,
  timeout: number
): Promise<number> => {
  const deadline = Date.now() + timeout;
  let seen = 0;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the page.
    seen = await countOnPage(page, needle);
    if (seen >= atLeast) {
      return seen;
    }
    await page.waitForTimeout(500);
  }
  return seen;
};

const composer = (page: Page) => page.getByLabel("Message Handoff");

/** Starts a chat from Home with `text`; resolves with the chat's URL. */
const startChat = async (page: Page, text: string): Promise<string> => {
  await page.goto(`${WEB}/dashboard`);
  await composer(page).waitFor({ timeout: 30_000 });
  await composer(page).fill(text);
  await composer(page).press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  return page.url();
};

const sendInChat = async (page: Page, text: string) => {
  await composer(page).fill(text);
  await composer(page).press("Enter");
};

// ---- 1. chats in parallel ------------------------------------------------------
const marker = (id: string) => `⟦S:${id}⟧`;

/** Messages of every kind a person might send, marked with `id`. */
const messageKinds = (id: string): string[] => {
  const longBody = "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ";
  const long = `${marker(id)} long paste: ${longBody.repeat(
    Math.ceil(LONG_MESSAGE_CHARS / longBody.length)
  )}`.slice(0, LONG_MESSAGE_CHARS);
  return [
    `${marker(id)} hello there, a plain question about my project`,
    long,
    `${marker(id)} unicode: 你好世界 🚀🔥👩‍💻 Ünïcödé — مرحبا بالعالم שלום עולם (RTL) 𝔘𝔫𝔦𝔠𝔬𝔡𝔢`,
    `${marker(id)} code:\n\`\`\`ts\nconst x: Record<string, number> = { "a<b>": 1 };\nconsole.log(\`\${x}\`); // </script>\n\`\`\`\nand \`inline\` too`,
  ];
};

interface ChatRun {
  firstReplyMs: number;
  ids: string[];
  page: Page;
  url: string;
}

const runChat = async (
  context: BrowserContext,
  index: number
): Promise<ChatRun> => {
  const page = await context.newPage();
  watchConsole(page, `chat${index}`);
  try {
    return await chatTurns(page, index);
  } catch (error) {
    check(false, `chat ${index}: ${String(error).split("\n")[0]}`);
    await shot(page, `chat-${index}-failed`);
    return { firstReplyMs: Number.NaN, ids: [], page, url: page.url() };
  }
};

const chatTurns = async (page: Page, index: number): Promise<ChatRun> => {
  const kinds = messageKinds(`c${index}a`);
  const followKinds = messageKinds(`c${index}b`);
  const first = kinds[index % kinds.length] ?? "";
  const second = followKinds[(index + 1) % followKinds.length] ?? "";
  // Quickly, but one person's pace: not ten in the same millisecond.
  await page.waitForTimeout(index * CHAT_STAGGER_MS);
  const sent = Date.now();
  const url = await startChat(page, first);
  const firstSeen = await waitForCount(
    page,
    ackFor(`c${index}a`),
    1,
    STEP_TIMEOUT_MS
  );
  const firstReplyMs = Date.now() - sent;
  check(firstSeen >= 1, `chat ${index}: first message answered`);
  await sendInChat(page, second);
  const secondSeen = await waitForCount(
    page,
    ackFor(`c${index}b`),
    1,
    STEP_TIMEOUT_MS
  );
  check(secondSeen >= 1, `chat ${index}: second message answered`);
  return { firstReplyMs, ids: [`c${index}a`, `c${index}b`], page, url };
};

const verifyChats = async (runs: ChatRun[]) => {
  // Late duplicates show up after a moment.
  await runs[0]?.page.waitForTimeout(5000);
  for (const run of runs.filter((each) => each.ids.length > 0)) {
    // biome-ignore lint/performance/noAwaitInLoops: one page at a time is enough.
    await run.page.reload();
    await composer(run.page).waitFor({ timeout: 30_000 });
    await waitForCount(run.page, ackFor(run.ids[1] ?? ""), 1, 30_000);
    for (const id of run.ids) {
      // biome-ignore lint/performance/noAwaitInLoops: one count at a time.
      const replies = await countOnPage(run.page, ackFor(id));
      check(
        replies === 1,
        `${id}: exactly one reply on the page (saw ${replies})`
      );
    }
    const title = (
      (await run.page.locator("h1").first().textContent()) ?? ""
    ).trim();
    check(
      title.length > 0 && title !== "New chat",
      `${run.url}: has a title ("${title.slice(0, 40)}")`
    );
  }
};

/** The stored messages: each one sent once, each answered once. */
const verifyStoredMessages = async (ids: string[]) => {
  const messages = (
    await tableRows(adminKeyOf(dataDir), "threadActivities", 2000)
  ).filter((row) => row.type === "message");
  const bodies = messages.map((row) => String(row.body ?? ""));
  for (const id of ids) {
    const sent = bodies.filter(
      (body) => body.includes(marker(id)) && !body.startsWith("ACK ")
    ).length;
    const acks = bodies.filter((body) => body === ackFor(id)).length;
    check(
      sent === 1 && acks === 1,
      `${id}: stored once (${sent}x) and answered once (${acks}x)`
    );
  }
};

/** Threads and the orchestrator's queue, for a failure report. */
const dumpState = async (label: string) => {
  try {
    const adminKey = adminKeyOf(dataDir);
    const dump: Record<string, unknown> = {};
    for (const table of ["threads", "orchestratorEvents", "sessions"]) {
      // biome-ignore lint/performance/noAwaitInLoops: three small reads.
      dump[table] = await tableRows(adminKey, table, 300);
    }
    writeFileSync(join(OUT, `db-${label}.json`), JSON.stringify(dump, null, 2));
  } catch (error) {
    note(`no db dump: ${String(error)}`);
  }
};

// ---- 2. fan-out ----------------------------------------------------------------
const callsOf = (key: string) => llm.perThread.get(key) ?? 0;

const runFanout = async (page: Page) => {
  const id = "fan";
  const started = Date.now();
  await startChat(page, `${FANOUT_ASK} ${marker(id)} run five things at once`);
  await waitForCount(page, fanoutReply(id), 1, STEP_TIMEOUT_MS);
  check(
    (await countOnPage(page, fanoutReply(id))) === 1,
    "fan-out: the chat replied once"
  );
  await shot(page, "20-fanout-started");
  const doneLines = Array.from(
    { length: FANOUT_TASKS },
    (_, index) => `Stress task ${index + 1} is finished`
  );
  const deadline = Date.now() + TASK_TIMEOUT_MS;
  let reported = 0;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the page.
    const counts = await Promise.all(
      doneLines.map((line) => countOnPage(page, line))
    );
    reported = counts.filter((count) => count > 0).length;
    if (reported === FANOUT_TASKS) {
      break;
    }
    await page.waitForTimeout(1000);
  }
  summary.fanoutAllDoneMs = Date.now() - started;
  check(
    reported === FANOUT_TASKS,
    `fan-out: ${reported}/${FANOUT_TASKS} tasks reported done`
  );
  const callsBefore = llm.calls.length;
  await page.waitForTimeout(QUIET_MS);
  await page.reload();
  await composer(page).waitFor({ timeout: 30_000 });
  await waitForCount(page, doneLines[0] ?? "", 1, 30_000);
  await shot(page, "21-fanout-reported");
  for (const line of doneLines) {
    // biome-ignore lint/performance/noAwaitInLoops: one count at a time.
    const count = await countOnPage(page, line);
    check(count === 1, `fan-out: ${line} reported exactly once (saw ${count})`);
  }
  const quietCalls = llm.calls.slice(callsBefore);
  check(
    quietCalls.length === 0,
    `fan-out: no model calls while quiet (${quietCalls.join(", ") || "none"})`
  );
  check(
    callsOf(id) <= FANOUT_CHAT_CALL_LIMIT,
    `fan-out: the chat called the model ${callsOf(id)}x (limit ${FANOUT_CHAT_CALL_LIMIT})`
  );
  const taskCalls: Record<string, number> = {};
  for (let number = 1; number <= FANOUT_TASKS; number += 1) {
    const key = `${id}-${number}`;
    taskCalls[key] = callsOf(key);
    check(
      callsOf(key) <= TASK_CALL_LIMIT,
      `fan-out: task ${number} called the model ${callsOf(key)}x (limit ${TASK_CALL_LIMIT})`
    );
  }
  summary.fanoutModelCalls = { chat: callsOf(id), tasks: taskCalls };
  // The work landed: odd tasks in the git repo (on handoff/* branches), even
  // ones straight in the plain folder.
  for (let number = 2; number <= FANOUT_TASKS; number += 2) {
    check(
      existsSync(join(plainFolder, `stress-${number}.txt`)),
      `fan-out: stress-${number}.txt in the plain folder`
    );
  }
  check(
    readFileSync(join(plainFolder, "notes.txt"), "utf8") === "keep me\n",
    "fan-out: the plain folder's own file is untouched"
  );
  const branches = git(gitFolder, "branch", "--list", "handoff/*")
    .split("\n")
    .map((line) => line.replace("*", "").trim())
    .filter(Boolean);
  const onBranches = new Set(
    branches.flatMap((branch) =>
      git(gitFolder, "ls-tree", "-r", "--name-only", branch).split("\n")
    )
  );
  for (let number = 1; number <= FANOUT_TASKS; number += 2) {
    check(
      onBranches.has(`stress-${number}.txt`),
      `fan-out: stress-${number}.txt on a handoff/* branch of the git folder`
    );
  }
  check(
    git(gitFolder, "status", "--porcelain") === "",
    "fan-out: the git folder's working tree is clean"
  );
};

// ---- 3. folders ----------------------------------------------------------------
/** Settings > Connections > Add a folder, by path; waits for its row. */
const addFolderInUi = async (page: Page, path: string) => {
  await page.goto(`${WEB}/settings/connections`);
  await page.getByRole("button", { name: "Add a folder" }).first().click();
  await page.getByRole("textbox", { name: "Folder" }).fill(path);
  await page.getByRole("button", { name: "Add folder" }).click();
  await page.getByText(path).first().waitFor({ timeout: 30_000 });
};

const newThread = async (page: Page, text: string) => {
  await page.goto(`${WEB}/threads/new`);
  await page.getByLabel("What should get done?").fill(text);
  await page.getByRole("button", { name: "Hand off" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/threads/hnd-"), {
    timeout: STEP_TIMEOUT_MS,
  });
};

/** A thread that asks find_folder for `query`; resolves with its answer. */
const findInThread = async (
  page: Page,
  id: string,
  query: string
): Promise<string> => {
  try {
    await newThread(page, `${FIND_ASK} «${query}» ${marker(id)}`);
    const reply = page.getByText(findReply(id, "").trim()).first();
    await reply.waitFor({ timeout: STEP_TIMEOUT_MS });
    return (await reply.textContent()) ?? "";
  } catch (error) {
    // Recorded by the caller's checks; the run goes on to the next section.
    note(
      `${id}: ${error instanceof Error ? error.message.split("\n")[0] : error}`
    );
    return "";
  }
};

const runFolders = async (page: Page) => {
  step("a folder whose path has spaces and non-ASCII, added in the app");
  await addFolderInUi(page, uiFolder);
  await shot(page, "30-folder-unicode-added");

  step("a folder named in Cyrillic, found by name");
  const cyrillic = await findInThread(page, "find-cyr", CYRILLIC_NAME);
  note(cyrillic);
  check(
    cyrillic.includes(`Desktop/${CYRILLIC_NAME}`),
    "find_folder finds a folder named in Cyrillic"
  );
  await shot(page, "31-find-cyrillic");

  step("find_folder in a huge tree");
  const huge = await findInThread(page, "find-huge", NEEDLE);
  note(huge);
  const findMs = llm.findTimings.get("find-huge") ?? Number.POSITIVE_INFINITY;
  summary.findFolderHugeMs = findMs;
  summary.findFolderCyrillicMs = llm.findTimings.get("find-cyr");
  check(huge.includes(NEEDLE), "find_folder finds the folder in the huge tree");
  check(
    findMs < FIND_LIMIT_MS,
    `find_folder in the huge tree took ${findMs} ms (limit ${FIND_LIMIT_MS})`
  );

  step("a folder deleted after it was added");
  await addFolderInUi(page, goneFolder);
  rmSync(goneFolder, { recursive: true, force: true });
  await startChat(page, `${GONE_ASK} ${marker("gone")} work in that folder`);
  const gone = page.getByText(goneReply("gone", "").trim()).first();
  await gone.waitFor({ timeout: STEP_TIMEOUT_MS });
  const answer = (await gone.textContent()) ?? "";
  note(answer);
  summary.deletedFolderAnswer = answer.slice(0, 300);
  check(
    answer.includes('"ok":false'),
    "create_task in a deleted folder answers with an error (no task)"
  );
  await shot(page, "32-deleted-folder");
  await page.goto(`${WEB}/settings/connections`);
  await page.getByText(goneFolder).first().waitFor({ timeout: 30_000 });
  await shot(page, "33-connections-with-deleted-folder");
};

// ---- 4. restart -----------------------------------------------------------------
const stubLog = () => {
  try {
    return readFileSync(join(bin, "stub-claude.log"), "utf8");
  } catch {
    return "";
  }
};

const RESTART_OUTCOME =
  /Slow stress task(?<outcome> is finished|: \S+ is ready to open| is ready for you| is stuck|: stopped before it finished| has a question for you)/u;

const runRestart = async (page: Page, browser: Browser): Promise<Page> => {
  await page.goto(`${WEB}/dashboard`);
  await composer(page).waitFor({ timeout: 30_000 });
  const chatsBefore = await page.locator("a[href^='/chat/']").count();
  const chatUrl = await startChat(page, `${RESTART_ASK} ${marker("rst")} slow`);
  await waitForCount(page, ackFor("rst"), 1, STEP_TIMEOUT_MS);
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  while (!stubLog().includes("working slowly") && Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the stub's log.
    await page.waitForTimeout(500);
  }
  check(
    stubLog().includes("working slowly"),
    "restart: the slow worker started"
  );
  step("kill the host (SIGKILL) while the worker is busy");
  if (host) {
    host.process.kill("SIGKILL");
    await host.exited;
  }
  await shot(page, "40-host-killed");
  const killedAt = Date.now();
  const openUrl = await bootHost("restart");
  await page
    .context()
    .close()
    .catch(() => undefined);
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  const next = await context.newPage();
  watchConsole(next, "after-restart");
  await next.goto(openUrl);
  await next.waitForURL((url) => !url.pathname.includes("sign-in"), {
    timeout: STEP_TIMEOUT_MS,
  });
  await next.goto(chatUrl);
  await composer(next).waitFor({ timeout: 30_000 });
  check(
    (await waitForCount(next, ackFor("rst"), 1, 30_000)) === 1,
    "restart: the chat is intact"
  );
  const chatsAfter = await next.locator("a[href^='/chat/']").count();
  note(`chat links in the sidebar: ${chatsBefore} before, ${chatsAfter} after`);
  check(
    chatsAfter >= Math.min(chatsBefore, 1),
    "restart: the chat list is back"
  );
  await shot(next, "41-after-restart");
  let outcome = "";
  const outcomeDeadline = Date.now() + RESTART_OUTCOME_MS;
  while (!outcome && Date.now() < outcomeDeadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the page.
    const text = await next.evaluate(
      // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is the point.
      () => document.body.innerText
    );
    outcome = RESTART_OUTCOME.exec(text)?.groups?.outcome ?? "";
    if (!outcome) {
      await next.waitForTimeout(2000);
    }
  }
  summary.restartOutcome = outcome || "none";
  summary.restartOutcomeMs = Date.now() - killedAt;
  note(`after the restart the task: ${outcome || "never ended"}`);
  check(
    outcome.includes("finished") || outcome.includes("ready"),
    `restart: the busy task ended (done, or failed with a reason): ${outcome || "never ended"}`
  );
  await shot(next, "42-restart-task-outcome");
  return next;
};

// ---- 6. heavy load -------------------------------------------------------------
interface HeavyStats {
  busyPeak: number;
  convexCpuPeak: number;
  convexRssPeak: number;
  hostCpuPeak: number;
  hostRssPeak: number;
  pingFailures: number;
  pings: number[];
}

const percentile = (values: number[], at: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return (
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * at))] ?? 0
  );
};

/** Samples the host and Convex processes and pings the host until stopped. */
const watchHost = (hostPid: number) => {
  const stats: HeavyStats = {
    busyPeak: 0,
    convexCpuPeak: 0,
    convexRssPeak: 0,
    hostCpuPeak: 0,
    hostRssPeak: 0,
    pingFailures: 0,
    pings: [],
  };
  const convexPid = childWith(hostPid, "convex-local-backend");
  let last = {
    at: Date.now(),
    host: sampleProcess(hostPid)?.cpuSeconds ?? 0,
    convex: convexPid ? (sampleProcess(convexPid)?.cpuSeconds ?? 0) : 0,
  };
  const sampler = setInterval(() => {
    const now = Date.now();
    const hostNow = sampleProcess(hostPid);
    const convex = convexPid ? sampleProcess(convexPid) : undefined;
    const seconds = (now - last.at) / 1000;
    if (hostNow) {
      stats.hostRssPeak = Math.max(stats.hostRssPeak, hostNow.rssMB);
      stats.hostCpuPeak = Math.max(
        stats.hostCpuPeak,
        Math.round(((hostNow.cpuSeconds - last.host) / seconds) * 100)
      );
    }
    if (convex) {
      stats.convexRssPeak = Math.max(stats.convexRssPeak, convex.rssMB);
      stats.convexCpuPeak = Math.max(
        stats.convexCpuPeak,
        Math.round(((convex.cpuSeconds - last.convex) / seconds) * 100)
      );
    }
    stats.busyPeak = Math.max(
      stats.busyPeak,
      processesWithArg(BUSY_LOOP_ARG).length
    );
    last = {
      at: now,
      host: hostNow?.cpuSeconds ?? last.host,
      convex: convex?.cpuSeconds ?? last.convex,
    };
  }, SAMPLE_MS);
  let pinging = true;
  const ping = async () => {
    while (pinging) {
      const started = Date.now();
      try {
        // biome-ignore lint/performance/noAwaitInLoops: one ping at a time.
        const response = await fetch(`${WEB}/favicon.svg`, {
          signal: AbortSignal.timeout(10_000),
        });
        await response.arrayBuffer();
        stats.pings.push(Date.now() - started);
      } catch {
        stats.pingFailures += 1;
      }
      await new Promise((done) => setTimeout(done, PING_MS));
    }
  };
  const pinged = ping();
  return {
    stats,
    stop: async () => {
      clearInterval(sampler);
      pinging = false;
      await pinged;
    },
  };
};

/**
 * Starts counting the page's long tasks (PerformanceObserver) and its
 * "fades": a page dropping back to its loading skeleton (`aria-busy`) or
 * the lost-connection bar showing while it is open.
 */
const watchLongTasks = (page: Page) =>
  page.evaluate(() => {
    const record = { count: 0, totalMs: 0, maxMs: 0, fades: 0 };
    Object.assign(window, { __longTasks: record });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        record.count += 1;
        record.totalMs += entry.duration;
        record.maxMs = Math.max(record.maxMs, entry.duration);
      }
    }).observe({ type: "longtask", buffered: false });
    const fading = (node: Node): boolean =>
      node instanceof HTMLElement &&
      (node.matches("[aria-busy='true']") ||
        (node.getAttribute("role") === "status" &&
          (node.textContent ?? "").includes("Reconnecting")));
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (fading(node)) {
            record.fades += 1;
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });

const longTasksOf = (page: Page) =>
  page
    .evaluate(
      () =>
        (
          window as unknown as {
            __longTasks?: {
              count: number;
              fades: number;
              maxMs: number;
              totalMs: number;
            };
          }
        ).__longTasks ?? { count: 0, fades: 0, maxMs: 0, totalMs: 0 }
    )
    .catch(() => ({ count: -1, fades: 0, maxMs: 0, totalMs: 0 }));

const countMatches = (text: string, pattern: RegExp): number =>
  text.match(pattern)?.length ?? 0;
const OCC_LINE = /Optimistic concurrency control failed/gu;
const CALLBACK_LINE = /"POST \/harness\/callback HTTP/gu;
const PROMISE_AFTER_REJECT = /Promise handler added after reject/gu;
/** A task's lead must delegate within this (it once sat unstarted 15 min). */
const LEAD_START_LIMIT_MS = 120_000;
const FUNCTION_TIMEOUT = /Function execution timed out/gu;
const functionsLog = (): string => {
  try {
    return readFileSync(join(OUT, "functions.log"), "utf8");
  } catch {
    return "";
  }
};

interface HeavySession {
  _id: string;
  /** From the task's creation to its worker's session: the lead got going. */
  leadStartMs: number;
  state: string;
  threadId: string;
}

/** The heavy tasks' worker sessions (their threads are "Heavy task N"). */
const heavySessions = async (): Promise<HeavySession[]> => {
  const adminKey = adminKeyOf(dataDir);
  const threads = await tableRows(adminKey, "threads", 500);
  const heavyThreads = new Map(
    threads
      .filter((row) => String(row.title ?? "").startsWith("Heavy task "))
      .map((row) => [String(row._id), Number(row._creationTime)])
  );
  const sessions = await tableRows(adminKey, "sessions", 500);
  return sessions
    .filter((row) => heavyThreads.has(String(row.threadId)))
    .map((row) => ({
      _id: String(row._id),
      leadStartMs: Math.round(
        Number(row._creationTime) -
          (heavyThreads.get(String(row.threadId)) ?? 0)
      ),
      state: String(row.state),
      threadId: String(row.threadId),
    }));
};

const UNSETTLED = new Set(["starting", "running"]);

/** Polls until `count` heavy workers exist (or the step times out). */
const waitForWorkers = async (page: Page): Promise<HeavySession[]> => {
  let sessions: HeavySession[] = [];
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  while (sessions.length < HEAVY_TASKS && Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the database.
    sessions = await heavySessions().catch(() => []);
    await page.waitForTimeout(1000);
  }
  return sessions;
};

/** Polls until every worker ended or the host died; the last states seen. */
const waitForWorkersToEnd = async (
  page: Page,
  started: HeavySession[]
): Promise<{ hostDied: boolean; sessions: HeavySession[] }> => {
  let sessions = started;
  const deadline = Date.now() + HEAVY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (host?.process.exitCode !== null) {
      return { hostDied: true, sessions };
    }
    // biome-ignore lint/performance/noAwaitInLoops: polling the database.
    const seen = await heavySessions().catch(() => []);
    sessions = seen.length > 0 ? seen : sessions;
    const running = sessions.filter((each) => UNSETTLED.has(each.state));
    if (sessions.length >= HEAVY_TASKS && running.length === 0) {
      break;
    }
    await page.waitForTimeout(2000);
  }
  return { hostDied: false, sessions };
};

/** CPU-bound children still running after the grace period. */
const leftoverChildren = async (page: Page): Promise<number[]> => {
  const deadline = Date.now() + ORPHAN_GRACE_MS;
  let leftovers = processesWithArg(BUSY_LOOP_ARG);
  while (leftovers.length > 0 && Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the processes.
    await page.waitForTimeout(1000);
    leftovers = processesWithArg(BUSY_LOOP_ARG);
  }
  return leftovers;
};

type LongTasks = Awaited<ReturnType<typeof longTasksOf>>;

interface HeavyOutcome {
  hostDied: boolean;
  leftovers: number[];
  loadMs: number;
  log: string;
  pages: Record<string, LongTasks>;
  sessions: HeavySession[];
  stats: HeavyStats;
  transcriptHeap: number;
}

const reportHeavy = (outcome: HeavyOutcome) => {
  const { stats, sessions, pages, loadMs, log, leftovers } = outcome;
  const states: Record<string, number> = {};
  for (const session of sessions) {
    states[session.state] = (states[session.state] ?? 0) + 1;
  }
  const p95 = percentile(stats.pings, 0.95);
  const leadStartMax = Math.max(0, ...sessions.map((each) => each.leadStartMs));
  const timeouts = countMatches(functionsLog(), FUNCTION_TIMEOUT);
  summary.heavy = {
    workers: sessions.length,
    states,
    loadMs,
    hostAlive: !outcome.hostDied,
    hostRssPeakMB: stats.hostRssPeak,
    hostCpuPeakPct: stats.hostCpuPeak,
    convexRssPeakMB: stats.convexRssPeak,
    convexCpuPeakPct: stats.convexCpuPeak,
    busyChildrenPeak: stats.busyPeak,
    busyChildrenLeft: leftovers.length,
    pingMs: {
      p50: percentile(stats.pings, 0.5),
      p95,
      max: percentile(stats.pings, 1),
      failures: stats.pingFailures,
    },
    occRetries: countMatches(log, OCC_LINE),
    callbacks: countMatches(log, CALLBACK_LINE),
    promiseAfterReject: countMatches(log, PROMISE_AFTER_REJECT),
    functionTimeouts: timeouts,
    leadStartMsMax: leadStartMax,
    longTasks: pages,
    transcriptHeapMB: Math.round(outcome.transcriptHeap / 1024 / 1024),
  };
  note(JSON.stringify(summary.heavy));
  check(!outcome.hostDied, "heavy: the host stayed up");
  const running = sessions.filter((each) => UNSETTLED.has(each.state));
  check(
    sessions.length === HEAVY_TASKS && running.length === 0,
    `heavy: every worker ended (${JSON.stringify(states)})`
  );
  check(
    leadStartMax < LEAD_START_LIMIT_MS,
    `heavy: every task's lead delegated soon (slowest ${Math.round(leadStartMax / 1000)} s)`
  );
  check(
    timeouts === 0,
    `heavy: no backend function timed out (worker reports, lead turns: ${timeouts})`
  );
  const failed = sessions.filter((each) => each.state === "failed").length;
  const crashing = Math.floor(HEAVY_TASKS / HEAVY_CRASH_EVERY);
  check(
    failed >= crashing,
    `heavy: the ${crashing} crashed workers show as failed (${failed} failed)`
  );
  check(
    leftovers.length === 0,
    `heavy: no CPU-bound child left behind (${leftovers.length} left)`
  );
  check(
    stats.pingFailures === 0 && p95 < PING_LIMIT_MS,
    `heavy: the host answered quickly (p95 ${p95} ms, ${stats.pingFailures} failed)`
  );
  const minutes = Math.max(1, loadMs / 60_000);
  for (const [name, tasks] of Object.entries(pages)) {
    check(
      tasks.totalMs / minutes < LONG_TASK_BUDGET_MS_PER_MIN,
      `heavy: the ${name} page stayed smooth (${Math.round(tasks.totalMs)} ms of long tasks in ${Math.round(loadMs / 1000)} s, longest ${Math.round(tasks.maxMs)} ms)`
    );
    check(
      tasks.fades === 0,
      `heavy: the ${name} page never fell back to loading (${tasks.fades} times)`
    );
  }
};

/** Characters of text a rendered page's main area shows at least. */
const MIN_PAGE_TEXT = 200;
const SHOWCASE_WAIT_MS = 30_000;

/**
 * Screenshots for people (dark, 2x) of the heavy run: a page in its own
 * context with the main one's login. Saved as heavy-*.png in the output.
 */
const showcase = async (context: BrowserContext) => {
  const browser = context.browser();
  if (!browser) {
    return null;
  }
  const shots = await browser.newContext({
    colorScheme: "dark",
    deviceScaleFactor: 2,
    storageState: await context.storageState(),
    viewport: { width: 1440, height: 900 },
  });
  const page = await shots.newPage();
  const take = async (url: string, name: string) => {
    await page.goto(url).catch(() => undefined);
    // Rendered, not a blank page still loading on a busy machine.
    await page
      .waitForFunction(
        (min) =>
          (document.querySelector("main")?.textContent ?? "").length > min,
        MIN_PAGE_TEXT,
        { timeout: SHOWCASE_WAIT_MS }
      )
      .catch(() => undefined);
    await page.waitForTimeout(1500);
    await shot(page, name);
  };
  return { close: () => shots.close(), take };
};

const runHeavy = async (context: BrowserContext, page: Page) => {
  const hostPid = host?.process.pid;
  if (!hostPid) {
    check(false, "heavy: the host has a pid");
    return;
  }
  const logStart = hostLog.join("").length;
  const watcher = watchHost(hostPid);
  const id = "heavy";
  const started = Date.now();
  await startChat(page, `${HEAVY_ASK} ${marker(id)} render everything`);
  await watchLongTasks(page);
  await waitForCount(page, heavyReply(id), 1, STEP_TIMEOUT_MS);
  const workers = await waitForWorkers(page);
  note(`heavy: ${workers.length} workers started`);
  // A second page watches one worker's live transcript, a third the board.
  const transcript = await context.newPage();
  watchConsole(transcript, "heavy-transcript");
  const board = await context.newPage();
  watchConsole(board, "heavy-board");
  if (workers[0]) {
    await transcript.goto(`${WEB}/sessions/${workers[0]._id}`);
    await watchLongTasks(transcript);
  }
  await board.goto(`${WEB}/threads`);
  await watchLongTasks(board);
  await shot(transcript, "60-heavy-transcript");
  const shots = await showcase(context);
  await page.waitForTimeout(8000);
  await shots?.take(`${WEB}/threads`, "heavy-board-running");
  if (workers[0]) {
    await shots?.take(
      `${WEB}/sessions/${workers[0]._id}`,
      "heavy-transcript-live"
    );
  }
  const { hostDied, sessions } = await waitForWorkersToEnd(page, workers);
  const loadMs = Date.now() - started;
  await shot(transcript, "61-heavy-transcript-end");
  await shot(board, "62-heavy-board-end");
  const crashed = sessions.find((each) => each.state === "failed");
  if (!hostDied && crashed) {
    await shots?.take(
      `${WEB}/sessions/${crashed._id}`,
      "heavy-crashed-worker-failed"
    );
  }
  if (!hostDied) {
    await shots?.take(`${WEB}/threads`, "heavy-board-end");
  }
  await shots?.close();
  const pages = {
    chat: await longTasksOf(page),
    transcript: await longTasksOf(transcript),
    board: await longTasksOf(board),
  };
  const leftovers = await leftoverChildren(page);
  await watcher.stop();
  reportHeavy({
    hostDied,
    leftovers,
    loadMs,
    log: hostLog.join("").slice(logStart),
    pages,
    sessions,
    stats: watcher.stats,
    transcriptHeap: await heapUsed(transcript).catch(() => 0),
  });
  await transcript.close();
  await board.close();
  if (!hostDied) {
    await page.goto(`${WEB}/dashboard`);
  }
};

// ---- 5. UI ------------------------------------------------------------------------
const heapUsed = async (page: Page): Promise<number> => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize } = (await cdp.send("Runtime.getHeapUsage")) as {
    usedSize: number;
  };
  await cdp.detach();
  return usedSize;
};

/** Clicks the first link to `href` (`prefix` matches the start); false if none. */
const clickLink = async (
  page: Page,
  selector: string,
  nth: number
): Promise<boolean> => {
  const links = page.locator(selector);
  const count = await links.count();
  if (count === 0) {
    return false;
  }
  await links.nth(nth % count).click();
  return true;
};

const navigateOnce = async (page: Page, round: number) => {
  const target = round % 4;
  if (target === 0) {
    if (!(await clickLink(page, "a[href='/dashboard']", 0))) {
      await page.goto(`${WEB}/dashboard`);
    }
    await page.waitForURL((url) => url.pathname === "/dashboard");
    return;
  }
  if (target === 1) {
    if (!(await clickLink(page, "a[href='/threads']", 0))) {
      await page.goto(`${WEB}/threads`);
    }
    await page.waitForURL((url) => url.pathname === "/threads");
    return;
  }
  if (target === 2) {
    await page.keyboard.press("Control+,");
    await page.waitForURL((url) => url.pathname.startsWith("/settings"));
    // The floating Preferences window closes back to the page behind it.
    await page.getByRole("button", { name: "Close settings" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/settings"));
    return;
  }
  if (!(await clickLink(page, "a[href^='/chat/']", round))) {
    await page.goto(`${WEB}/dashboard`);
  }
  await page.waitForURL(
    (url) => url.pathname.startsWith("/chat/") || url.pathname === "/dashboard"
  );
};

const runNavigation = async (page: Page) => {
  await page.goto(`${WEB}/dashboard`);
  await composer(page).waitFor({ timeout: 30_000 });
  const errorsBefore = consoleErrors.length;
  let warmHeap = 0;
  const started = Date.now();
  for (let round = 0; round < NAV_ROUNDS; round += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: navigation is sequential.
    await navigateOnce(page, round);
    if (round === NAV_WARMUP_ROUNDS) {
      warmHeap = await heapUsed(page);
    }
  }
  const navMs = Date.now() - started;
  await page.goto(`${WEB}/dashboard`).catch(() => undefined);
  await composer(page).waitFor({ timeout: 30_000 });
  // Back to a page after the moves, without a reload: same as the last round.
  await navigateOnce(page, 1);
  const finalHeap = await heapUsed(page);
  summary.navigation = {
    rounds: NAV_ROUNDS,
    totalMs: navMs,
    avgMs: Math.round(navMs / NAV_ROUNDS),
    warmHeapMB: Math.round(warmHeap / 1024 / 1024),
    finalHeapMB: Math.round(finalHeap / 1024 / 1024),
  };
  note(JSON.stringify(summary.navigation));
  const navErrors = consoleErrors.slice(errorsBefore);
  check(
    navErrors.length === 0,
    `navigation: no console errors (${navErrors.slice(0, 5).join(" | ")})`
  );
  check(
    finalHeap < warmHeap * HEAP_GROWTH_LIMIT + HEAP_SLACK_BYTES,
    `navigation: heap ${Math.round(finalHeap / 1024 / 1024)} MB vs ${Math.round(warmHeap / 1024 / 1024)} MB warm`
  );
  await shot(page, "50-after-navigation");
};

/** Zoom shortcuts, with the Tauri bridge stood in for (records the calls). */
const runZoom = async (browser: Browser, openUrl: string) => {
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  await context.addInitScript(() => {
    const calls: unknown[] = [];
    Object.assign(window, {
      __zoomCalls: calls,
      __TAURI_INTERNALS__: {
        invoke: (command: string, args?: unknown) => {
          calls.push([command, args]);
          return Promise.resolve(null);
        },
      },
    });
  });
  const page = await context.newPage();
  await page.goto(openUrl);
  await page.waitForURL((url) => !url.pathname.includes("sign-in"), {
    timeout: STEP_TIMEOUT_MS,
  });
  await page.goto(`${WEB}/threads`);
  await page.waitForLoadState("networkidle");
  const zoomCallsNow = async () => {
    const calls = await page.evaluate(
      () =>
        (window as unknown as { __zoomCalls: [string, { value?: number }][] })
          .__zoomCalls
    );
    return calls.filter(([command]) => command.includes("zoom"));
  };
  // One fixed level (desktop-shell.ts): set at launch, no shortcut moves it.
  const atLaunch = await zoomCallsNow();
  await page.locator("body").click({ position: { x: 700, y: 450 } });
  for (const keys of ["Control+=", "Control+-", "Control+0"]) {
    // biome-ignore lint/performance/noAwaitInLoops: one shortcut at a time.
    await page.keyboard.press(keys);
  }
  await page.mouse.move(700, 450);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -300);
  await page.keyboard.up("Control");
  const after = await zoomCallsNow();
  const saved = await page.evaluate(() =>
    localStorage.getItem("handoff:desktop-zoom")
  );
  const launchLevels = atLaunch.map(([, args]) => args?.value);
  summary.zoom = {
    atLaunch: launchLevels,
    afterShortcuts: after.length,
    saved,
  };
  note(JSON.stringify(summary.zoom));
  check(
    atLaunch.length > 0 && atLaunch.every(([, args]) => args?.value === 1.1),
    `zoom: set to the fixed 110% at launch (${JSON.stringify(launchLevels)})`
  );
  check(
    after.length === atLaunch.length,
    `zoom: Ctrl+=, Ctrl+-, Ctrl+0 and Ctrl+wheel change nothing (${after.length - atLaunch.length} more calls)`
  );
  check(saved === null, `zoom: no saved zoom level (${saved})`);
  await context.close();
};

/**
 * First run: the onboarding (welcome, name, the Claude Code login found,
 * done), then Home. run.ts checks each screen; this only gets through it.
 */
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
  await name.fill("Stress");
  await page.getByLabel("Email").fill("stress@example.com");
  await name.press("Enter");
  // The kind of work (a starter team): not needed here.
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Skip" }).click();
  await page
    .getByRole("button", { name: "Use Claude Code" })
    .click({ timeout: 60_000 });
  await page
    .getByRole("button", { name: "Open Handoff" })
    .click({ timeout: 30_000 });
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: 30_000,
  });
};

/** The company phase (stress-company.ts). */
const runCompanyPhase = (context: BrowserContext, page: Page) =>
  runCompany(
    {
      bin,
      bootHost,
      browser: chrome,
      check,
      consoleErrors,
      dataDir,
      host: () => host,
      hostLog,
      note,
      out: OUT,
      skill: {
        id: E2E_SKILL.id,
        installs: E2E_SKILL.installs,
        name: E2E_SKILL.name,
      },
      step,
      summary,
      watchConsole,
    },
    context,
    page
  );

/** Every phase, in order (the default). */
const runAll = async (context: BrowserContext, main: Page, openUrl: string) => {
  step(`${CHAT_COUNT} chats at once, two messages each`);
  const chatsStarted = Date.now();
  const runs = await Promise.all(
    Array.from({ length: CHAT_COUNT }, (_, index) => runChat(context, index))
  );
  summary.chatsAllAnsweredMs = Date.now() - chatsStarted;
  const latencies = runs.map((run) => run.firstReplyMs).sort((a, b) => a - b);
  summary.firstReplyMs = {
    min: latencies[0],
    median: latencies[Math.floor(latencies.length / 2)],
    max: latencies.at(-1),
  };
  note(`first reply: ${JSON.stringify(summary.firstReplyMs)}`);
  await shot(runs[1]?.page ?? main, "10-chat-long-message");
  await shot(runs[2]?.page ?? main, "11-chat-unicode");
  await shot(runs[3]?.page ?? main, "12-chat-code");
  await verifyChats(runs);
  await verifyStoredMessages(runs.flatMap((run) => run.ids));
  await Promise.all(runs.map((run) => run.page.close()));

  step(`one chat starts ${FANOUT_TASKS} tasks in two folders`);
  await runFanout(main);

  step("folder edge cases");
  await runFolders(main);

  step("restart the host mid-task");
  const afterRestart = await runRestart(main, chrome);

  step(`UI: ${NAV_ROUNDS} quick moves`);
  await runNavigation(afterRestart);

  step(
    `heavy load: ${HEAVY_TASKS} workers for ${HEAVY_WORKER_SECONDS}s, every ${HEAVY_CRASH_EVERY}rd crashing`
  );
  await runHeavy(afterRestart.context(), afterRestart);

  step(`company: ${COMPANY_TASKS} tasks across five orchestrators`);
  await runCompanyPhase(afterRestart.context(), afterRestart);

  step("zoom shortcuts");
  await runZoom(
    chrome,
    `${WEB}/api/desktop/sign-in?key=${new URL(openUrl).searchParams.get("key") ?? ""}`
  );
};

// ---- run --------------------------------------------------------------------------
let exitCode = 1;
const chrome = await chromium.launch();
try {
  const openUrl = await bootHost("first");
  const context = await chrome.newContext({
    viewport: { width: 1400, height: 900 },
  });
  const main = await context.newPage();
  watchConsole(main, "main");
  await main.goto(openUrl);
  await finishOnboarding(main);

  if (ONLY === "company") {
    await runCompanyPhase(context, main);
  } else if (ONLY === "heavy") {
    step(
      `heavy load: ${HEAVY_TASKS} workers for ${HEAVY_WORKER_SECONDS}s, every ${HEAVY_CRASH_EVERY}rd crashing`
    );
    await runHeavy(context, main);
  } else {
    await runAll(context, main, openUrl);
  }

  summary.consoleErrors = consoleErrors.slice(0, 50);
  exitCode = failures.length === 0 ? 0 : 1;
  step(
    exitCode === 0
      ? `PASS (summary and screenshots in ${OUT})`
      : `FAIL: ${failures.length} checks failed`
  );
} catch (error) {
  failures.push(
    error instanceof Error ? (error.stack ?? error.message) : String(error)
  );
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : error}\n`
  );
  await dumpState("failure");
  const [open] = chrome.contexts().flatMap((context) => context.pages());
  await open?.screenshot({ path: join(OUT, "failure.png") }).catch(() => 0);
} finally {
  if (failures.length > 0) {
    await dumpState("end");
  }
  summary.failures = failures;
  summary.modelCalls = llm.calls.length;
  summary.finishedAt = new Date().toISOString();
  writeFileSync(join(OUT, "summary.json"), JSON.stringify(summary, null, 2));
  writeFileSync(join(OUT, "model-calls.log"), llm.calls.join("\n"));
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "stub-claude.log"), stubLog());
  await chrome.close();
  stopLogs();
  host?.process.kill("SIGTERM");
  await host?.exited;
  llm.stop();
  skillsCatalog.stop();
}
process.stdout.write(`summary: ${join(OUT, "summary.json")}\n`);
process.exit(exitCode);
