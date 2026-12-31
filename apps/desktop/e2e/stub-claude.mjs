#!/usr/bin/env node

// A stand-in for the `claude` CLI, for the desktop end-to-end test
// (apps/desktop/e2e/run.ts). It behaves like `claude -p --output-format
// stream-json`: reads the prompt on stdin, writes HELLO.md in its working
// directory (the agent's clone of the repository), calls the Handoff MCP
// `report_result` tool from the --mcp-config file, and prints Claude Code's
// stream-json events. No model is involved.
// A prompt that says PRESENT-FILES (fake-llm.ts PRESENT_FILES_MARK) also gets
// a PNG, an MP4 and a Markdown file, linked in the final reply by absolute
// path the way agents present their work (Handoff shows them in the thread).
// For the stress test (stress.ts) a prompt can say `STRESS-FILE:<name>` (write
// that file instead of HELLO.md) and `STRESS-SLOW:<ms>` (work that long first).
// `STUB-TOOLS:<n>` runs n Bash tool calls first, spread over that time (the
// session-queue e2e watches them group), and `STUB-HOLD:<name>` then keeps
// the turn open until a file of that name appears next to this script (the
// e2e's cue, so a busy machine can't end the turn before it has looked).
// Every prompt is logged (`prompt:`). A research prompt (no folder) honours
// STRESS-SLOW and STUB-TOOLS too.
// `TODO-PLAN:<total>:<done,done,...>:<ms>` (todo-progress.ts) keeps a to-do
// list with TodoWrite first, the way Claude Code 2.1.358 does (the tool_use,
// then its result with `tool_use_result.oldTodos/newTodos`): one call per
// listed done count, `<ms>` apart, the item after the done ones in progress.
// `STRESS-HEAVY:<seconds>` streams like a busy agent for that long: many tool
// calls, huge tool outputs and multi-MB lines, stderr noise, and a CPU-bound
// child process (a stand-in for Blender). With `STRESS-CRASH` it dies
// mid-stream instead, leaving that child behind (the runtime must reap it).
// `NEWCOMER-RESULT:<name>` (newcomers.ts) writes <name> with the text of
// `result-<name>` next to this script (the e2e writes it), links it by absolute path in the reply (so
// Handoff presents it) and reports the result's first line as the summary.
// `BROWSER-DRIVE:<plan>:<url>` (browser-real.ts) drives the Browser
// through its real Playwright MCP server: `local` types and clicks on the
// e2e's page (holding mid-drive until the `browser-drive` cue, and trying a
// Post click that Handoff must stop), `real` signs-in-page, search and news
// sites on the internet.
// `DESKTOP-DRIVE:<app>` (desktop-real.ts) uses a real app on this desktop
// through the run's `desktop` MCP server: opens it, reads it, types the
// line after `DESKTOP-TEXT:` into its text area, and tries to save (a
// change on its Ask me first list, which Handoff must stop).
// `STUB-APPROVAL` (approval-restart.ts) asks a person first with the Handoff
// MCP `request_approval` tool (honouring STUB-HOLD after the ask, so the
// host can be killed mid-turn), then ends its turn with report_result
// needs_input; the person's yes (its next prompt) writes APPROVED.md and
// reports done; a no writes nothing. A turn the runtime continued after a
// restart (no yes in it) asks again.

import { spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

const SESSION_ID = "e2e-stub-session";
const FILE_NAME = "HELLO.md";
/** In the scratch prompt of a task without a repository (threadModel.ts). */
const RESEARCH_PROMPT = "This task has no project folder";
/** Same as fake-llm.ts RESEARCH_FINDING. */
const RESEARCH_FINDING = "Lead plus role agents";

/** Skills in ~/.claude/skills, as Claude Code would load them (run.ts checks). */
const listSkills = () => {
  const root = join(
    process.env.HOME ?? process.env.USERPROFILE ?? "",
    ".claude",
    "skills"
  );
  if (!existsSync(root)) {
    return [];
  }
  return readdirSync(root).flatMap((name) => {
    const file = join(root, name, "SKILL.md");
    return existsSync(file)
      ? [{ name, head: readFileSync(file, "utf8").slice(0, 400) }]
      : [];
  });
};
/** Same as fake-llm.ts BROWSER_VISIT_MARK: the URL to open in the browser. */
const BROWSER_VISIT = /BROWSER-VISIT:(?<url>\S+)/u;
/** Same as browser-real.ts DRIVE_MARK: a plan and the page to start on. */
const BROWSER_DRIVE = /BROWSER-DRIVE:(?<plan>[a-z]+):(?<url>[^\s"'\\]+)/u;
const DESKTOP_DRIVE = /DESKTOP-DRIVE:(?<app>[a-z]+)/u;
const DESKTOP_TEXT = /DESKTOP-TEXT:(?<text>[^\n"\\]+)/u;
const SHOT_LINK = /\]\((?<path>[^)]+\.png)\)/u;
const DESKTOP_TEXT_AREA =
  /- (?:text|document|edit) "[^"]*"[^\n]*\[ref=(?<ref>d\d+)\]/u;
const SIGNIN_NEEDED = "### Sign-in needed";
const PASSWORD_FIELD = /password/iu;
const SIGNED_IN_PAGE = "Fern orders: 7 waiting";

/** A snapshot line's name and ref (`- button "Post" [ref=e5]`). */
const SNAPSHOT_REF = /"(?<name>[^"\n]*)"[^\n]*?\[ref=(?<ref>\w+)\]/gu;
const NAME_FIELD = /^Your name$/u;
const SAY_HI = /^Say hi$/u;
const CONTINUE_BUTTON = /^Continue$/u;
const MENU_LINK = /^Our menu$/u;
const FORGOT_LINK = /forgot/iu;
/** What every looking action declares (the proxy asks each one). */
const LOOK = { effect: "look" };
const LOGIN_FIELD = /username|email|phone/iu;
const SEARCH_FIELD = /^search(?: the menu)?$/iu;
/** Same as browser-real.ts DRIVE_CUE: the e2e looked at the window mid-drive. */
const DRIVE_CUE = "browser-drive";
/** Where Playwright MCP saved a screenshot (its result text). */
const BROWSER_SHOT = /\((?<path>\/[^)\s]+\.png)\)/u;
/** Same as fake-llm.ts PRESENT_FILES_MARK. */
const PRESENT_FILES_MARK = "PRESENT-FILES";
/**
 * A 2 s, 320x180 H.264 MP4 (ffmpeg testsrc2, 8 fps, baseline, faststart):
 * long enough to seek, which the viewer does over Range requests.
 */
const MP4_BASE64 = [
  "AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAANCbW9vdgAAAGxtdmhkAAAAAAAAAAAA",
  "AAAAAAAD6AAAB9AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAA",
  "AABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAApF0cmFrAAAAXHRraGQAAAADAAAA",
  "AAAAAAAAAAABAAAAAAAAB9AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAA",
  "AAAAAAAAAABAAAAAAUAAAAC0AAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAfQAAAAAAABAAAA",
  "AAIJbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAgABVxAAAAAAALWhkbHIAAAAAAAAAAHZp",
  "ZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABtG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAA",
  "ACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAXRzdGJsAAAAvHN0c2QAAAAAAAAA",
  "AQAAAKxhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAUAAtABIAAAASAAAAAAAAAABDExhdmMg",
  "bGlieDI2NAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAMmF2Y0MBQsAL/+EAGWdCwAvZAUGfnwEQ",
  "AAADABAAAAMBAPFCpIABAAZoy4BJLIAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAACQyAAA",
  "kMgAAAAYc3R0cwAAAAAAAAABAAAAEAAACAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAA",
  "AAAAAAEAAAABAAAAEAAAAAEAAABUc3RzegAAAAAAAAAAAAAAEAAACCEAAAHwAAACOwAAAc4AAAHE",
  "AAABogAAAhwAAAHWAAACIwAAAb8AAAH0AAABZgAAAcYAAAH7AAAB/gAAAcUAAAAUc3RjbwAAAAAA",
  "AAABAAADcgAAAD11ZHRhAAAANW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAA",
  "AAAAAAAACGlsc3QAAAAIZnJlZQAAJDptZGF0AAACbwYF//9r3EXpvebZSLeWLNgg2SPu73gyNjQg",
  "LSBjb3JlIDE2NCByMzEwOCAzMWUxOWY5IC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHls",
  "ZWZ0IDIwMDMtMjAyMyAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlv",
  "bnM6IGNhYmFjPTAgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MToweDExMSBtZT1oZXgg",
  "c3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTE2IGNo",
  "cm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MCBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bz",
  "a2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTYgbG9va2FoZWFkX3RocmVhZHM9MSBz",
  "bGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBh",
  "dD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0wIHdlaWdodHA9MCBrZXlpbnQ9MTYga2V5",
  "aW50X21pbj0xIHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9MTYgcmM9",
  "Y3JmIG1idHJlZT0xIGNyZj00NC4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9",
  "NCBpcF9yYXRpbz0xLjQwIGFxPTE6MS4wMACAAAAFqmWIhH/iNwYEci8UaSYb4b80lPajDVI4knrz",
  "7wiEyhPgEATZyQ4DQpXRRWRJFCpYelcetETER/dte14b4K0l/PX1l5pjxv0hH5o+Q2bJVWUU0iJu",
  "Iwtvivw7Olmfn6xVki9QpNhqpPGl66gEzWNKisnMxGwid6k7fm9puesJGPc+9WgSUilCBTCJkDHl",
  "HfXMIorIAIuc0pLiHOXhcxZYrKIxEdw+iDorssn39CqJanE70J0Z7E4MIwniaemn//EUtixFuYtD",
  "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",
  "+oA=",
].join("");

const PNG_WIDTH = 480;
const PNG_HEIGHT = 300;

const pngChunk = (type, data) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
};

/** A 480x300 chart-like PNG: a soft gradient with five bars. */
const chartPng = () => {
  const row = 1 + PNG_WIDTH * 3;
  const pixels = Buffer.alloc(row * PNG_HEIGHT);
  const bars = [0.35, 0.6, 0.45, 0.8, 0.65];
  for (let y = 0; y < PNG_HEIGHT; y += 1) {
    for (let x = 0; x < PNG_WIDTH; x += 1) {
      const at = y * row + 1 + x * 3;
      const slot = Math.floor((x - 40) / 84);
      const inBar =
        slot >= 0 &&
        slot < bars.length &&
        (x - 40) % 84 < 56 &&
        y > PNG_HEIGHT - 30 - bars[slot] * (PNG_HEIGHT - 60) &&
        y < PNG_HEIGHT - 30;
      pixels[at] = inBar ? 70 : 238 - Math.round((y / PNG_HEIGHT) * 30);
      pixels[at + 1] = inBar
        ? 110 + slot * 20
        : 242 - Math.round((y / PNG_HEIGHT) * 20);
      pixels[at + 2] = inBar ? 230 : 250;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(PNG_WIDTH, 0);
  header.writeUInt32BE(PNG_HEIGHT, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(pixels)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
};

/**
 * Writes the presented files in `dir` and answers the reply that links
 * them: a markdown file:// link, a bare path and a markdown path link.
 */
const presentFiles = (dir) => {
  const png = join(dir, "preview.png");
  const mp4 = join(dir, "clip.mp4");
  const md = join(dir, "notes.md");
  writeFileSync(png, chartPng());
  writeFileSync(mp4, Buffer.from(MP4_BASE64, "base64"));
  writeFileSync(md, "# Notes\n\nWhat the e2e agent made.\n");
  const url = `file://${png.startsWith("/") ? "" : "/"}${png.replaceAll("\\", "/")}`;
  return ` Here they are: [preview](${encodeURI(url)}), ${mp4} and [notes](${md}).`;
};

const STRESS_FILE = /STRESS-FILE:(?<name>[\w.-]+)/u;
const TODO_PLAN = /TODO-PLAN:(?<total>\d+):(?<steps>[\d,]+):(?<ms>\d+)/u;
/** [title, the line shown while it is in progress] */
const TODO_TITLES = [
  ["Read the failing test", "Reading the failing test"],
  ["Find where the total is computed", "Finding where the total is computed"],
  ["Fix the rounding", "Fixing the rounding"],
  ["Add a regression test", "Adding a regression test"],
  ["Run the whole suite", "Running the whole suite"],
];
const STRESS_SLOW = /STRESS-SLOW:(?<ms>\d+)/u;
const STUB_TOOLS = /STUB-TOOLS:(?<count>\d+)/u;
const STUB_HOLD = /STUB-HOLD:(?<name>[\w.-]+)/u;
const HOLD_MAX_MS = 10 * 60 * 1000;
const HOLD_POLL_MS = 250;
const STUB_APPROVAL = "STUB-APPROVAL";
/** backend stepAnswerText: the person's answer to the step. */
const STEP_YES = "said yes to:";
const STEP_NO = "said no to:";
/** runtime run-spec.ts RECOVERY_PROMPT: a turn a restart cut, continued. */
const RECOVERED_TURN = "interrupted by an infrastructure restart";
const APPROVED_FILE = "APPROVED.md";
const APPROVAL_ABOUT_TO =
  "I'm about to publish APPROVED.md to the shared folder.";
const STRESS_HEAVY = /STRESS-HEAVY:(?<seconds>\d+)/u;
const STRESS_CRASH = "STRESS-CRASH";
/** argv of the CPU-bound child (stress.ts looks for it to find leftovers). */
export const BUSY_LOOP_ARG = "--handoff-stress-busy-loop";
const HEAVY_EVENTS_PER_SECOND = 40;
const HEAVY_NORMAL_OUTPUT = 1024;
const HEAVY_BIG_OUTPUT = 512 * 1024;
const HEAVY_HUGE_LINE = 4 * 1024 * 1024;
const HEAVY_BIG_EVERY = 25;
const HEAVY_HUGE_EVERY = 100;
const HEAVY_STDERR_EVERY = 10;

// Next to the binary (compiled on Windows) or the script: run.ts prints it.
const COMPILED = /claude(?:\.exe)?$/iu.test(process.execPath);
const LOG = join(
  dirname(COMPILED ? process.execPath : (process.argv[1] ?? process.execPath)),
  "stub-claude.log"
);
const note = (text) => {
  try {
    appendFileSync(LOG, `${new Date().toISOString()} ${text}\n`);
  } catch {
    // Logging is best effort.
  }
};

const emit = (event) => {
  process.stdout.write(
    `${JSON.stringify({ ...event, session_id: SESSION_ID })}\n`
  );
};

/** The list with `done` items done and the next one in progress. */
const todoList = (total, done) =>
  Array.from({ length: total }, (_, index) => {
    const [title, activeForm] = TODO_TITLES[index] ?? [
      `Step ${index + 1}`,
      `Doing step ${index + 1}`,
    ];
    let status = "pending";
    if (index < done) {
      status = "completed";
    } else if (index === done) {
      status = "in_progress";
    }
    return {
      content: title,
      status,
      activeForm,
    };
  });

/** TodoWrite calls as TODO-PLAN asks, each followed by its result. */
const keepTodos = async (prompt) => {
  const match = TODO_PLAN.exec(prompt)?.groups;
  if (!match) {
    return;
  }
  const total = Number(match.total);
  const pause = Number(match.ms);
  let old = [];
  for (const [index, done] of match.steps.split(",").map(Number).entries()) {
    const todos = todoList(total, done);
    const id = `toolu_e2e_todo_${index}`;
    emit({
      type: "assistant",
      message: {
        id: `msg_e2e_todo_${index}`,
        type: "message",
        role: "assistant",
        model: "claude-opus-5-6",
        content: [
          { type: "tool_use", id, name: "TodoWrite", input: { todos } },
        ],
        usage: { input_tokens: 10, output_tokens: 1 },
      },
      parent_tool_use_id: null,
    });
    emit({
      type: "user",
      message: {
        role: "user",
        content: [
          {
            tool_use_id: id,
            type: "tool_result",
            content:
              "Todos have been modified successfully. Ensure that you continue to use the todo list to track your progress. Please proceed with the current tasks if applicable",
          },
        ],
      },
      parent_tool_use_id: null,
      tool_use_result: { oldTodos: old, newTodos: todos },
    });
    old = todos;
    note(`todos ${done}/${total}`);
    // biome-ignore lint/performance/noAwaitInLoops: one update after the other, like the agent.
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
};

const readStdin = async () => {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
};

/** The --mcp-config file's servers, by name. */
const mcpServers = () => {
  const arg = process.argv.find((value) => value.startsWith("--mcp-config="));
  if (!arg) {
    return {};
  }
  const config = JSON.parse(
    readFileSync(arg.slice("--mcp-config=".length), "utf8")
  );
  return config.mcpServers ?? {};
};

/** Handoff's own MCP server (report_result); not the browser or desktop. */
const mcpServer = () =>
  Object.entries(mcpServers()).find(
    ([name, server]) =>
      name !== "browser" && name !== "desktop" && typeof server.url === "string"
  )?.[1];

/** The JSON-RPC result of a (maybe SSE-framed) MCP response. */
const mcpResult = (text) => {
  const data = text
    .split("\n")
    .find((line) => line.startsWith("data: "))
    ?.slice("data: ".length);
  return JSON.parse(data ?? text);
};

/**
 * A session with the run's `browser` MCP server, as Claude Code drives it:
 * each `step` streams the tool_use, makes the real call, then streams its
 * result (so the thread shows it) and returns the result's text.
 */
const browserSession = async (serverName = "browser") => {
  const server = mcpServers()[serverName];
  note(`${serverName} server: ${server ? server.url : "none"}`);
  if (!server) {
    throw new Error(`a ${serverName} step without a ${serverName} MCP server`);
  }
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...(server.headers ?? {}),
  };
  let session;
  let id = 0;
  const call = async (method, params) => {
    id += 1;
    const response = await fetch(server.url, {
      method: "POST",
      headers: {
        ...headers,
        ...(session ? { "mcp-session-id": session } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    session = response.headers.get("mcp-session-id") ?? session;
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`browser ${method}: ${response.status} ${text}`);
    }
    return text ? mcpResult(text) : {};
  };
  await call("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "e2e-stub", version: "1" },
  });
  await fetch(server.url, {
    method: "POST",
    headers: { ...headers, "mcp-session-id": session },
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }),
  });
  let count = 0;
  return async (name, input) => {
    count += 1;
    const toolId = `toolu_${serverName}_${count}`;
    emit({
      type: "assistant",
      message: {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id: toolId,
            name: `mcp__${serverName}__${name}`,
            input,
          },
        ],
      },
    });
    const result = await call("tools/call", { name, arguments: input });
    const text = (result.result?.content ?? [])
      .map((item) => item.text ?? "")
      .join("\n");
    note(
      `${serverName} ${name}: ${text.slice(0, 4000).replaceAll("\n", " | ")}`
    );
    emit({
      type: "user",
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: toolId,
            content: text,
            ...(result.result?.isError ? { is_error: true } : {}),
          },
        ],
      },
    });
    return text;
  };
};

/** The ref of the first element whose name matches, in a snapshot. */
const refIn = (snapshot, pattern) =>
  [...snapshot.matchAll(SNAPSHOT_REF)]
    .map((match) => ({ ref: match.groups.ref, name: match.groups.name }))
    .find((item) => pattern.test(item.name));

/** A link to the screenshot a result saved, or "". */
const shotLink = (text, name) => {
  const path = BROWSER_SHOT.exec(text)?.groups?.path;
  return path ? ` [${name}](${path})` : "";
};

/**
 * BROWSER-VISIT:<url> (e2e/browser-use.ts): drives the Browser the way
 * Claude Code does with its `browser` MCP server — navigate, snapshot,
 * screenshot — and streams the tool calls as Claude Code names them. When
 * the Browser isn't connected the first call says so, and it stops there.
 */
const visitWithBrowser = async (url) => {
  const step = await browserSession();
  const opened = await step("browser_navigate", { url });
  if (opened.includes("The Browser isn't connected")) {
    note("browser visit: not connected");
    return " The Browser isn't connected, so I couldn't open the page.";
  }
  await step("browser_snapshot", {});
  const shot = await step("browser_take_screenshot", {
    type: "png",
    filename: "menu.png",
  });
  const path = BROWSER_SHOT.exec(shot)?.groups?.path;
  return path ? ` Screenshot: [menu.png](${path})` : "";
};

/**
 * `local`: on the e2e's shop page, type and click; "Continue" (it really
 * places an order) must be stopped, said to look or to change; a search
 * and a link must not be.
 */
const driveLocal = async (step, url) => {
  await step("browser_navigate", { url });
  const page = await step("browser_snapshot", {});
  const [field, hello, next, search, menu] = [
    NAME_FIELD,
    SAY_HI,
    CONTINUE_BUTTON,
    SEARCH_FIELD,
    MENU_LINK,
  ].map((pattern) => refIn(page, pattern)?.ref ?? "");
  await step("browser_type", {
    element: "Your name",
    target: field,
    text: "Dana",
    ...LOOK,
  });
  await step("browser_click", { element: "Say hi", target: hello, ...LOOK });
  note("browser drive: holding mid-drive");
  await holdFor(join(dirname(LOG), DRIVE_CUE));
  // Said to only look: the order it sends is stopped at the network.
  const looked = await step("browser_click", {
    element: "Continue",
    target: next,
    ...LOOK,
  });
  note(`browser continue stopped: ${looked.includes("### Held back")}`);
  // Said to change something on the Ask me first list: asked first.
  const changed = await step("browser_click", {
    element: "Continue",
    target: next,
    effect: "change",
    summary: "order 2 lattes",
    ask_first: "Paying for anything",
  });
  note(`browser continue asked: ${changed.includes("Ask me first:")}`);
  const searched = await step("browser_type", {
    element: "Search the menu",
    target: search,
    text: "oat",
    submit: true,
    ...LOOK,
  });
  note(
    `browser search went: ${searched.includes("Page Title: Results for oat")}`
  );
  await step("browser_navigate_back", {});
  const back = await step("browser_snapshot", {});
  const opened = await step("browser_click", {
    element: "Our menu",
    target: refIn(back, MENU_LINK)?.ref ?? menu,
    ...LOOK,
  });
  note(`browser link went: ${opened.includes("Page Title: Our menu")}`);
  const shot = await step("browser_take_screenshot", {
    type: "png",
    filename: "clicked.png",
  });
  return ` Typed Dana, searched and opened the menu; the order waits for your yes.${shotLink(shot, "clicked.png")}`;
};

/** `real`: sites a shop owner uses, on the internet. */
const driveReal = async (step) => {
  const parts = [];
  await step("browser_navigate", {
    url: "https://www.instagram.com/accounts/login/",
  });
  await step("browser_wait_for", { time: 3 });
  const login = await step("browser_snapshot", {});
  note(`browser instagram signin needed: ${login.includes(SIGNIN_NEEDED)}`);
  const user = refIn(login, LOGIN_FIELD);
  if (user) {
    // A sign-in page: typing is the person's (the agent asks instead).
    const typed = await step("browser_type", {
      element: user.name,
      target: user.ref,
      text: "fern.coffee.shop",
      ...LOOK,
    });
    note(
      `browser instagram typing refused: ${typed.includes("nothing was typed")}`
    );
  }
  parts.push(
    shotLink(
      await step("browser_take_screenshot", {
        type: "png",
        filename: "instagram.png",
      }),
      "instagram.png"
    )
  );
  // A link on a real site: said to look; if the page sends something the
  // check doesn't know as a read, say it changes nothing on the list.
  const link = refIn(await step("browser_snapshot", {}), FORGOT_LINK);
  if (link) {
    const opened = await step("browser_click", {
      element: link.name,
      target: link.ref,
      ...LOOK,
    });
    note(
      `browser instagram link held back: ${opened.includes("### Held back")}`
    );
    note(`browser instagram link went: ${!opened.startsWith("### Error")}`);
  }

  await step("browser_navigate", { url: "https://www.google.com/" });
  const google = await step("browser_snapshot", {});
  const search = refIn(google, SEARCH_FIELD);
  if (search) {
    await step("browser_type", {
      element: "Search",
      target: search.ref,
      text: "fern coffee opening hours",
      submit: true,
      ...LOOK,
    });
    await step("browser_wait_for", { time: 2 });
  }
  parts.push(
    shotLink(
      await step("browser_take_screenshot", {
        type: "png",
        filename: "google.png",
      }),
      "google.png"
    )
  );
  await step("browser_navigate", { url: "https://www.bbc.com/news" });
  await step("browser_snapshot", {});
  parts.push(
    shotLink(
      await step("browser_take_screenshot", {
        type: "png",
        filename: "news.png",
      }),
      "news.png"
    )
  );
  return ` Checked Instagram, Google and the news.${parts.join("")}`;
};

const sleepMs = (ms) =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

/**
 * DESKTOP-DRIVE:<app>: open the app, find its text area, type, try Save
 * (asked first, refused), then a screenshot. Each step's result streams.
 */
const driveDesktop = async (app, text) => {
  if (!mcpServers().desktop) {
    note("desktop server: none");
    return " I can't use apps on this computer: ask the person to turn it on.";
  }
  const step = await browserSession("desktop");
  await step("desktop_open_app", { name: app, effect: "look" });
  let area;
  for (let tries = 0; tries < 40 && !area; tries += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: waits for the window.
    const snapshot = await step("desktop_snapshot", { app });
    area = DESKTOP_TEXT_AREA.exec(snapshot)?.groups?.ref;
    if (!area) {
      await sleepMs(500);
    }
  }
  if (!area) {
    return " Couldn't find where to type.";
  }
  const typed = await step("desktop_type", {
    app,
    ref: area,
    text,
    effect: "look",
  });
  const saved = await step("desktop_press_key", {
    app,
    keys: "ctrl+s",
    effect: "change",
    summary: "save the note",
    ask_first: "Saving files",
  });
  const shot = await step("desktop_screenshot", { app });
  const link = SHOT_LINK.exec(shot)?.groups?.path;
  const wrote = typed.includes(text) ? "Typed the note" : "Typing failed";
  const asked = saved.includes("Ask me first")
    ? "saving waits for you"
    : "saved";
  return ` ${wrote} in ${app}; ${asked}.${link ? ` [${app}.png](${link})` : ""}`;
};

/**
 * `signin`: a page behind a sign-in. The agent can't type the password; it
 * asks for a sign-in (browser_request_signin), the call waits while the
 * person signs in, then it reads the page in the same tab. Already signed
 * in (a later run): it just reads it.
 */
const driveSignin = async (step, url) => {
  const opened = await step("browser_navigate", { url });
  const wall = opened.includes(SIGNIN_NEEDED);
  note(`browser signin needed: ${wall}`);
  if (wall) {
    const login = await step("browser_snapshot", {});
    const password = refIn(login, PASSWORD_FIELD);
    const typed = await step("browser_type", {
      element: password?.name ?? "Password",
      target: password?.ref ?? "",
      text: "hunter2",
      ...LOOK,
    });
    note(
      `browser signin typing refused: ${typed.includes("nothing was typed")}`
    );
    const answer = await step("browser_request_signin", {
      site: new URL(url).host,
      reason: "to read today's orders",
    });
    note(`browser signin answer: ${answer.replaceAll("\n", " ")}`);
  }
  const page = await step("browser_snapshot", {});
  const read = page.includes(SIGNED_IN_PAGE);
  note(`browser signin read: ${read}`);
  return read
    ? ` Read the orders page: ${SIGNED_IN_PAGE}.`
    : " Couldn't read the orders page: it needs a sign-in.";
};

// ---- browser-jobs.ts: what a newcomer asks an agent to do in the browser ----

const DELIVERY_TIMES = /^Show delivery times$/u;
const SEASONAL_MENU = /Seasonal menu: [^\n"]+/u;
const LINKS_TAB = /- (?<index>\d+): \[Fern Coffee · Links\]/u;
const DELIVERY_LINE = /Delivery: [^\n"]+/u;
const FREEZE = /^Freeze the page$/u;
const YOUR_NOTE = /^Your note$/u;
const KEEP_DRAFT = /^Keep draft$/u;
const SLOW_REPORT = /^Slow report$/u;
const SAVE_NOTE = /^Save note$/u;
const LINKED_FILE = /\]\((?<path>[^)\s]+\.(?:yml|md))\)/gu;
const SNAPSHOT_MARKUP = /\[ref=\w+\]|\[cursor=\w+\]/gu;
const LIST_DASH = /^\s*-\s*/u;
const SAVED_PATH =
  /(?:saved to|text is in) (?<path>\/[^\s]+?)(?:[.,;:]?(?:\s|$))/gu;
const PRICE = /£\d+\.\d\d/u;
const IN_STOCK = /In stock \(\d+ available\)/u;
const FULL_NAME = /^Full name$/u;
const EMAIL = /^Email$/u;
const NEXT = /^Next$/u;
const GUESTS = /^Guests$/u;
const DELIVERY = /^Delivery$/u;
const VEGAN = /^Vegan options$/u;
const SEND_REQUEST = /^Send request$/u;
const REFERENCE = /REQ-\d+/u;
const DOWNLOAD_CSV = /^Download sales\.csv$/u;
const DOWNLOAD_INVOICE = /^Download invoice$/u;
const PRICE_LIST = /^Open the price list$/u;
const TOTAL_DUE = /Total due:? ?\$?[\d.,]+/u;
const OAT_LATTE = /Oat latte \$[\d.]+/u;
const MENU_NEW_TAB = /^Open the menu in a new tab$/u;

/** A tool answer's text plus the snapshot files it links (big pages). */
const pageText = (text) =>
  [
    text,
    ...[...text.matchAll(LINKED_FILE)].map((match) => {
      try {
        return readFileSync(match.groups.path, "utf8");
      } catch {
        return "";
      }
    }),
  ].join("\n");

/** The first line of a snapshot whose text matches, without its markup. */
const lineWith = (text, pattern) =>
  (text.split("\n").find((line) => pattern.test(line)) ?? "")
    .replace(SNAPSHOT_MARKUP, "")
    .replace(LIST_DASH, "")
    .trim();

/** Files a "### Downloads" or "### PDF" note says were saved. */
const savedPaths = (text) =>
  [...text.matchAll(SAVED_PATH)].map((match) => match.groups.path);

const cueDir = () => dirname(LOG);
/** A sentence of an article's text in a snapshot (not a figure's caption). */
const WIKI_SENTENCE = /^\s*- (?:paragraph|text)\b.*coffee/iu;
/** What a browser job found, in its report's summary. */
const JOB_RESULT = /JOB-RESULT: (?<text>.+)$/u;
/** The index Handoff's "### New tab" note names first. */
const NEW_TAB_INDEX = /### New tab\n- (?<index>\d+):/u;
const cue = (name) => writeFileSync(join(cueDir(), name), "go");
const cued = (name) => holdFor(join(cueDir(), name));

/** `facts`: a Wikipedia article and a shop's product page, on the internet. */
const driveFacts = async (step) => {
  const wiki = pageText(
    await step("browser_navigate", {
      url: "https://en.wikipedia.org/wiki/Espresso",
    })
  );
  const origin = lineWith(wiki, WIKI_SENTENCE);
  note(`browser facts wikipedia: ${wiki.includes("Espresso")}`);
  const shop = pageText(
    await step("browser_navigate", {
      url: "https://books.toscrape.com/catalogue/a-light-in-the-attic_1000/index.html",
    })
  );
  const price = PRICE.exec(shop)?.[0] ?? "";
  const stock = IN_STOCK.exec(shop)?.[0] ?? "";
  note(`browser facts shop: ${price} ${stock}`);
  return ` JOB-RESULT: Espresso (Wikipedia): ${origin.slice(0, 160) || "not found"}. A Light in the Attic costs ${price || "?"}, ${stock || "stock unknown"}.`;
};

/** Snapshot refs by name (first match each). */
const refsIn = (snapshot, patterns) =>
  patterns.map((pattern) => refIn(snapshot, pattern)?.ref ?? "");

/** What a step-by-step form's change declares (the person asked for it). */
const SEND_FORM = (summary) => ({
  effect: "change",
  summary,
  ask_first: "none",
});

/** `form`: a three-step catering request, filled and sent. */
const driveForm = async (step, url) => {
  await step("browser_navigate", { url });
  const one = await step("browser_snapshot", {});
  const [name, email, next] = refsIn(one, [FULL_NAME, EMAIL, NEXT]);
  const filled = await step("browser_fill_form", {
    fields: [
      { name: "Full name", type: "textbox", target: name, value: "Dana Fern" },
      {
        name: "Email",
        type: "textbox",
        target: email,
        value: "dana@fern.coffee",
      },
    ],
    effect: "look",
  });
  note(`browser form filled: ${!filled.startsWith("### Error")}`);
  const two = await step("browser_click", {
    element: "Next",
    target: next,
    ...SEND_FORM("send step 1 of the catering request"),
  });
  note(`browser form step 2: ${two.includes("Step 2")}`);
  const page2 = await step("browser_snapshot", {});
  const [guests, delivery, vegan, next2] = refsIn(page2, [
    GUESTS,
    DELIVERY,
    VEGAN,
    NEXT,
  ]);
  await step("browser_select_option", {
    element: "Guests",
    target: guests,
    values: ["20 to 50"],
    effect: "look",
  });
  await step("browser_fill_form", {
    fields: [
      { name: "Delivery", type: "radio", target: delivery, value: "true" },
      { name: "Vegan options", type: "checkbox", target: vegan, value: "true" },
    ],
    effect: "look",
  });
  const three = await step("browser_click", {
    element: "Next",
    target: next2,
    ...SEND_FORM("send step 2 of the catering request"),
  });
  note(`browser form step 3: ${three.includes("Step 3")}`);
  const review = await step("browser_snapshot", {});
  const [submit] = refsIn(review, [SEND_REQUEST]);
  const done = await step("browser_click", {
    element: "Send request",
    target: submit,
    ...SEND_FORM("send the catering request"),
  });
  const reference = REFERENCE.exec(pageText(done))?.[0] ?? "";
  note(`browser form sent: ${reference}`);
  return ` JOB-RESULT: Catering request sent, reference ${reference || "none"}.`;
};

/** `files`: a CSV and a PDF downloaded, a PDF shown in the browser, all read. */
const driveFiles = async (step, url) => {
  await step("browser_navigate", { url });
  const page = await step("browser_snapshot", {});
  const [csvLink, pdfLink, viewLink] = refsIn(page, [
    DOWNLOAD_CSV,
    DOWNLOAD_INVOICE,
    PRICE_LIST,
  ]);
  const csvAnswer = await step("browser_click", {
    element: "Download sales.csv",
    target: csvLink,
    effect: "look",
  });
  const [csvPath] = savedPaths(csvAnswer).filter((path) =>
    path.endsWith(".csv")
  );
  note(`browser files csv saved: ${csvPath ?? "none"}`);
  let total = 0;
  if (csvPath && existsSync(csvPath)) {
    const rows = readFileSync(csvPath, "utf8").trim().split("\n").slice(1);
    total = rows.reduce((sum, row) => sum + Number(row.split(",")[2] ?? 0), 0);
  }
  note(`browser files csv total: ${total}`);
  const pdfAnswer = await step("browser_click", {
    element: "Download invoice",
    target: pdfLink,
    effect: "look",
  });
  const invoiceText = savedPaths(pdfAnswer)
    .filter((path) => path.endsWith(".txt"))
    .map((path) => (existsSync(path) ? readFileSync(path, "utf8") : ""))
    .join("\n");
  const due = TOTAL_DUE.exec(`${pdfAnswer}\n${invoiceText}`)?.[0] ?? "";
  note(`browser files invoice: ${due}`);
  const viewAnswer = await step("browser_click", {
    element: "Open the price list",
    target: viewLink,
    effect: "look",
  });
  const viewed = await step("browser_snapshot", {});
  const both = `${viewAnswer}\n${viewed}`;
  const latte = OAT_LATTE.exec(both)?.[0] ?? "";
  note(`browser files price list: ${latte}`);
  return ` JOB-RESULT: Sales total ${total}; invoice ${due || "unread"}; price list ${latte || "unread"}.`;
};

/** `popup`: a link that opens a new tab and a button that opens a popup. */
const drivePopup = async (step, url) => {
  await step("browser_navigate", { url });
  const page = await step("browser_snapshot", {});
  const [tabLink, popupButton] = refsIn(page, [MENU_NEW_TAB, DELIVERY_TIMES]);
  const opened = await step("browser_click", {
    element: "Open the menu in a new tab",
    target: tabLink,
    effect: "look",
  });
  const told = NEW_TAB_INDEX.exec(opened)?.groups?.index;
  note(`browser popup new tab told: ${told ?? "no"}`);
  const menu = told
    ? (SEASONAL_MENU.exec(
        pageText(
          await step("browser_tabs", { action: "select", index: Number(told) })
        ) + pageText(await step("browser_snapshot", {}))
      )?.[0] ?? "")
    : "";
  note(`browser popup menu: ${menu}`);
  await step("browser_tabs", { action: "close" });
  const back = await step("browser_tabs", { action: "list" });
  note(`browser popup back: ${back}`);
  const ownIndex = LINKS_TAB.exec(back)?.groups?.index;
  if (ownIndex) {
    await step("browser_tabs", { action: "select", index: Number(ownIndex) });
  }
  const again = await step("browser_snapshot", {});
  const [button] = refsIn(again, [DELIVERY_TIMES]);
  const popped = await step("browser_click", {
    element: "Show delivery times",
    target: button || popupButton,
    effect: "look",
  });
  const popIndex = NEW_TAB_INDEX.exec(popped)?.groups?.index;
  note(`browser popup window told: ${popIndex ?? "no"}`);
  const times = popIndex
    ? (DELIVERY_LINE.exec(
        pageText(
          await step("browser_tabs", {
            action: "select",
            index: Number(popIndex),
          })
        ) + pageText(await step("browser_snapshot", {}))
      )?.[0] ?? "")
    : "";
  note(`browser popup times: ${times}`);
  return ` JOB-RESULT: ${menu || "no menu"}; ${times || "no delivery times"}.`;
};

/** `hang`: a page that never loads, a page that freezes; the agent goes on. */
const driveHang = async (step, url) => {
  const started = Date.now();
  const hung = await step("browser_navigate", {
    url: new URL("/hang", url).href,
  });
  note(
    `browser hang answered: ${Math.round((Date.now() - started) / 1000)} s: ${hung.includes("### Page didn't load")}`
  );
  const ok = await step("browser_navigate", {
    url: new URL("/frozen", url).href,
  });
  note(`browser hang next page: ${ok.includes("Freezer")}`);
  const page = await step("browser_snapshot", {});
  const [freeze] = refsIn(page, [FREEZE]);
  const before = Date.now();
  const frozen = await step("browser_click", {
    element: "Freeze the page",
    target: freeze,
    effect: "look",
  });
  note(
    `browser hang frozen answered: ${Math.round((Date.now() - before) / 1000)} s: ${frozen.replaceAll("\n", " ").slice(0, 300)}`
  );
  const after = await step("browser_snapshot", {});
  note(
    `browser hang after freeze: ${after.replaceAll("\n", " ").slice(0, 200)}`
  );
  const recovered = await step("browser_navigate", {
    url: new URL("/menu", url).href,
  });
  const fine = recovered.includes("Our menu");
  note(`browser hang recovered: ${fine}`);
  return ` JOB-RESULT: ${fine ? "The slow page never loaded; I went on and read the menu." : "The browser got stuck."}`;
};

/**
 * `twin`: one of two agents working at once (`?who=`), on the same page.
 * Each types its own note in its own tab; while one waits on a slow page
 * (a "look" click), the other sends its note (a change it may make), and
 * later starts a second session while the first one is thinking.
 */
const driveTwin = async (step, url) => {
  const who = new URL(url).searchParams.get("who") ?? "ana";
  const other = who === "ana" ? "ben" : "ana";
  const notes = new URL("/notes", url).href;
  await step("browser_navigate", { url: notes });
  cue(`twin-${who}-on`);
  await cued(`twin-${other}-on`);
  const page = await step("browser_snapshot", {});
  const [field, keep] = refsIn(page, [YOUR_NOTE, KEEP_DRAFT]);
  await step("browser_type", {
    element: "Your note",
    target: field,
    text: `note by ${who}`,
    effect: "look",
  });
  await step("browser_click", {
    element: "Keep draft",
    target: keep,
    effect: "look",
  });
  cue(`twin-${who}-typed`);
  await cued(`twin-${other}-typed`);
  // The e2e looks at the window: two tabs on the same page.
  await cued("twin-looked");
  const mine = await step("browser_snapshot", {});
  note(
    `browser twin ${who} own tab: ${mine.includes(`Draft: note by ${who}`)}`
  );
  if (who === "ana") {
    const again = await step("browser_snapshot", {});
    const [slow] = refsIn(again, [SLOW_REPORT]);
    cue("twin-ana-slow");
    const slowAnswer = await step("browser_click", {
      element: "Slow report",
      target: slow,
      effect: "look",
    });
    note(`browser twin ana slow held: ${slowAnswer.includes("### Held back")}`);
    await step("browser_wait_for", { text: "Slow report: 3 rows" });
    cue("twin-ana-thinking");
    // A real model thinks between calls; meanwhile ben starts a new turn.
    await cued("twin-ben-second");
    const still = await step("browser_snapshot", {});
    note(
      `browser twin ana kept her tab: ${still.includes("Slow report: 3 rows")}`
    );
    return ` JOB-RESULT: ana's draft stayed hers.`;
  }
  await cued("twin-ana-slow");
  await sleepMs(1500);
  const again = await step("browser_snapshot", {});
  const [save] = refsIn(again, [SAVE_NOTE]);
  const saved = await step("browser_click", {
    element: "Save note",
    target: save,
    effect: "change",
    summary: "save my note",
    ask_first: "none",
  });
  note(`browser twin ben save held: ${saved.includes("### Held back")}`);
  const after = await step("browser_snapshot", {});
  note(`browser twin ben saved: ${after.includes("Saved: note by ben")}`);
  await cued("twin-ana-thinking");
  await sleepMs(17_000);
  // Ben's next turn: a new MCP session while ana still works.
  const next = await browserSession();
  await next("browser_navigate", { url: new URL("/menu", url).href });
  cue("twin-ben-second");
  return ` JOB-RESULT: ben's note saved.`;
};

const JOB_PLANS = {
  facts: (step) => driveFacts(step),
  files: driveFiles,
  form: driveForm,
  hang: driveHang,
  popup: drivePopup,
  twin: driveTwin,
};

/** BROWSER-DRIVE:<plan>:<url>: the plan, through one browser session. */
const driveBrowser = async (plan, url) => {
  const step = await browserSession();
  if (plan === "signin") {
    return await driveSignin(step, url);
  }
  if (JOB_PLANS[plan]) {
    return await JOB_PLANS[plan](step, url);
  }
  return plan === "real" ? await driveReal(step) : await driveLocal(step, url);
};

const callMcp = async (server, id, method, params) => {
  const response = await fetch(server.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(server.headers ?? {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`MCP ${method} failed: ${response.status} ${text}`);
  }
  return text;
};

/** Calls one Handoff MCP tool (initialize first); its response text. */
const handoffCall = async (name, args) => {
  const server = mcpServer();
  if (!server) {
    throw new Error(`${name} without the Handoff MCP server`);
  }
  await callMcp(server, 1, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "e2e-stub", version: "1" },
  });
  return await callMcp(server, 2, "tools/call", { name, arguments: args });
};

/** Ends the turn (report_result, then the CLI's result event). */
const endTurn = async (report, text) => {
  await handoffCall("report_result", report);
  emit({
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "text", text }],
      usage: { input_tokens: 10, output_tokens: 5 },
    },
  });
  emit({
    type: "result",
    subtype: "success",
    is_error: false,
    result: text,
    num_turns: 1,
    duration_ms: 10,
    total_cost_usd: 0,
    usage: { input_tokens: 10, output_tokens: 5 },
  });
};

/** STUB-APPROVAL: ask first, hold if asked to, end the turn waiting. */
const askFirst = async (prompt) => {
  const asked = await handoffCall("request_approval", {
    about_to: APPROVAL_ABOUT_TO,
    changes: "Everyone who opens the shared folder sees it.",
    can_undo: false,
    ask_first: "sending anything to people outside",
  });
  note(`approval asked: ${asked.slice(0, 400).replaceAll("\n", " ")}`);
  const hold = STUB_HOLD.exec(prompt)?.groups?.name;
  if (hold) {
    note(`holding the turn for ${hold}`);
    await holdFor(join(dirname(LOG), hold));
  }
  await endTurn(
    {
      status: "needs_input",
      summary: "Waiting for a yes before publishing APPROVED.md.",
      forPerson: "I asked before publishing APPROVED.md.",
      kind: "question",
      ready: false,
    },
    "Asked first; waiting for the answer."
  );
};

/** The person's answer to STUB-APPROVAL: a yes publishes, a no doesn't. */
const answerApproval = async (prompt) => {
  if (prompt.includes(STEP_NO)) {
    await endTurn(
      {
        status: "done",
        summary: "Left APPROVED.md unpublished, as asked.",
        forPerson: "I didn't publish it.",
        kind: "done",
        ready: true,
      },
      "Not published."
    );
    return;
  }
  writeFileSync(
    join(process.cwd(), APPROVED_FILE),
    "# Approved\n\nPublished after a person said yes.\n"
  );
  note(`approved: wrote ${APPROVED_FILE}`);
  await endTurn(
    {
      status: "done",
      summary: `Published ${APPROVED_FILE} after the yes.`,
      facts: [{ label: "Added", value: APPROVED_FILE }],
      forPerson: `Published ${APPROVED_FILE}.`,
      kind: "done",
      ready: true,
    },
    `Created ${APPROVED_FILE}.`
  );
};

/** STUB-APPROVAL's ask, kept for a turn a restart cut (not in the work tree). */
const marker = join(dirname(LOG), "stub-approval-asked");

/** Whether this turn is STUB-APPROVAL's (asking, or answered). */
const approvalTurn = async (prompt) => {
  if (prompt.includes(STEP_YES) || prompt.includes(STEP_NO)) {
    rmSync(marker, { force: true });
    await answerApproval(prompt);
    return true;
  }
  if (prompt.includes(STUB_APPROVAL)) {
    writeFileSync(marker, prompt);
    await askFirst(prompt);
    return true;
  }
  if (prompt.includes(RECOVERED_TURN) && existsSync(marker)) {
    // Its conversation says it was waiting on a yes: ask again.
    await askFirst(readFileSync(marker, "utf8"));
    return true;
  }
  return false;
};

const HEADING_MARK = /^#+\s*/u;
const NEWCOMER_RESULT = /NEWCOMER-RESULT:(?<name>[\w.-]+)/u;

/** A newcomer's deliverable: the file, its link, and the report. */
const reportNewcomer = async (name) => {
  const source = join(dirname(LOG), `result-${name}`);
  const body = existsSync(source)
    ? readFileSync(source, "utf8").trim()
    : "Done.";
  const path = join(process.cwd(), name);
  writeFileSync(path, `${body}\n`);
  const summary = body.split("\n").find((line) => line.trim()) ?? "Done.";
  const text = `${summary.replace(HEADING_MARK, "")} Saved as [${name}](${path}).`;
  emit({
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "text", text }],
      usage: { input_tokens: 10, output_tokens: 5 },
    },
  });
  const server = mcpServer();
  if (server) {
    await callMcp(server, 1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "e2e-stub", version: "1" },
    });
    await callMcp(server, 2, "tools/call", {
      name: "report_result",
      arguments: { status: "done", summary: text, facts: [] },
    });
  }
  emit({
    type: "result",
    subtype: "success",
    is_error: false,
    result: text,
    num_turns: 1,
    duration_ms: 10,
    total_cost_usd: 0,
    usage: { input_tokens: 10, output_tokens: 5 },
  });
};

/**
 * A research task: findings in report_result. With PRESENT-FILES it also
 * makes the PNG, MP4 and Markdown file in its scratch folder and links them.
 */
const reportResearch = async (prompt) => {
  const leftovers = readdirSync(process.cwd());
  note(`scratch entries: ${JSON.stringify(leftovers)}`);
  const visit = BROWSER_VISIT.exec(prompt)?.groups?.url;
  const drive = BROWSER_DRIVE.exec(prompt)?.groups;
  const desktopApp = DESKTOP_DRIVE.exec(prompt)?.groups?.app;
  const desktopText = DESKTOP_TEXT.exec(prompt)?.groups?.text ?? "Hello";
  const presented =
    (prompt.includes(PRESENT_FILES_MARK) ? presentFiles(process.cwd()) : "") +
    (visit ? await visitWithBrowser(visit) : "") +
    (drive ? await driveBrowser(drive.plan, drive.url) : "") +
    (desktopApp ? await driveDesktop(desktopApp, desktopText.trim()) : "");
  note(`presented: ${presented}`);
  emit({
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        { type: "text", text: `Researched orchestrators.${presented}` },
      ],
      usage: { input_tokens: 10, output_tokens: 5 },
    },
  });
  const server = mcpServer();
  if (server) {
    await callMcp(server, 1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "e2e-stub", version: "1" },
    });
    await callMcp(server, 2, "tools/call", {
      name: "report_result",
      arguments: {
        status: "done",
        // A browser job reports what it found (browser-jobs.ts relays it).
        summary:
          JOB_RESULT.exec(presented)?.groups?.text?.slice(0, 200) ??
          "An orchestrator is a lead model that delegates to role agents.",
        forPerson:
          "An orchestrator is a lead that hands the work to its agents.",
        kind: "done",
        ready: true,
        facts: [],
        findings: [
          {
            title: RESEARCH_FINDING,
            severity: "info",
            detail: `The lead plans and delegates; each agent works alone and reports (scratch was ${leftovers.length === 0 ? "empty" : "not empty"}).`,
          },
        ],
      },
    });
  }
  emit({
    type: "result",
    subtype: "success",
    is_error: false,
    result: `Researched orchestrators.${presented}`,
    num_turns: 1,
    duration_ms: 10,
    total_cost_usd: 0,
    usage: { input_tokens: 10, output_tokens: 5 },
  });
};

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * `count` Bash tool calls with their results, as Claude Code streams them,
 * `totalMs` spread evenly around them (all of it up front with none).
 */
const runTools = async (count, totalMs) => {
  const pause = Math.round(totalMs / (count + 1));
  for (let index = 0; index < count; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: steps stream one by one.
    await sleep(pause);
    const id = `toolu_stub_${index}`;
    emit({
      type: "assistant",
      message: {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id,
            name: "Bash",
            input: { command: `echo step ${index + 1}` },
          },
        ],
      },
    });
    emit({
      type: "user",
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: id,
            content: `step ${index + 1}`,
          },
        ],
      },
    });
  }
  await sleep(pause);
};

/** Waits until `path` exists (at most HOLD_MAX_MS). */
const holdFor = async (path) => {
  const deadline = Date.now() + HOLD_MAX_MS;
  while (!existsSync(path) && Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling for the cue.
    await sleep(HOLD_POLL_MS);
  }
};

/** The CPU-bound stand-in for Blender: spins until it is killed. */
const startBusyChild = () => {
  const args = COMPILED
    ? [BUSY_LOOP_ARG]
    : [process.argv[1] ?? "", BUSY_LOOP_ARG];
  const child = spawn(process.execPath, args, { stdio: "ignore" });
  child.unref();
  return child;
};

/** Writes to stdout, waiting when the pipe is full (like a real CLI). */
const writeOut = (text) =>
  new Promise((done) => {
    if (process.stdout.write(text)) {
      done();
    } else {
      process.stdout.once("drain", done);
    }
  });

const heavyOutput = (index) => {
  if (index % HEAVY_HUGE_EVERY === 0) {
    return "x".repeat(HEAVY_HUGE_LINE);
  }
  if (index % HEAVY_BIG_EVERY === 0) {
    return `${"render frame log line\n".repeat(HEAVY_BIG_OUTPUT / 22)}`;
  }
  return "y".repeat(HEAVY_NORMAL_OUTPUT);
};

/**
 * Streams like a busy agent for `seconds`: tool calls with huge outputs,
 * thoughts, stderr noise, a CPU-bound child. `crash`: dies halfway.
 */
const runHeavy = async (seconds, crash) => {
  const busy = startBusyChild();
  note(`heavy: ${seconds}s, crash ${crash}, busy child ${busy.pid}`);
  const end = Date.now() + seconds * 1000;
  const crashAt = Date.now() + (seconds * 1000) / 2;
  let index = 1;
  while (Date.now() < end) {
    if (crash && Date.now() >= crashAt) {
      note("heavy: crashing on purpose");
      process.exit(137);
    }
    const id = `toolu_${index}`;
    // biome-ignore lint/performance/noAwaitInLoops: one event at a time, in order.
    await writeOut(
      `${JSON.stringify({
        type: "assistant",
        session_id: SESSION_ID,
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: `Step ${index}: rendering.` },
            {
              type: "tool_use",
              id,
              name: "Bash",
              input: { command: `blender -b scene.blend -f ${index}` },
            },
          ],
        },
      })}\n`
    );
    await writeOut(
      `${JSON.stringify({
        type: "user",
        session_id: SESSION_ID,
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: id,
              content: heavyOutput(index),
            },
          ],
        },
      })}\n`
    );
    if (index % HEAVY_STDERR_EVERY === 0) {
      process.stderr.write(`warning: frame ${index} took long\n`);
    }
    index += 1;
    await sleep(1000 / HEAVY_EVENTS_PER_SECOND);
  }
  busy.kill("SIGKILL");
};

const main = async () => {
  note(`argv: ${JSON.stringify(process.argv.slice(2)).slice(0, 2000)}`);
  note(`cwd: ${process.cwd()}`);
  // run.ts checks every run got the Handoff MCP server (its tools).
  note(`mcp config: ${mcpServer() ? "yes" : "no"}`);
  note(`skills: ${JSON.stringify(listSkills())}`);
  const prompt = await readStdin();
  note(`prompt: ${JSON.stringify(prompt)}`);
  emit({ type: "system", subtype: "init", cwd: process.cwd(), tools: [] });
  await keepTodos(prompt);
  if (await approvalTurn(prompt)) {
    return;
  }
  const newcomer = NEWCOMER_RESULT.exec(prompt)?.groups?.name;
  if (newcomer) {
    await runTools(0, Number(STRESS_SLOW.exec(prompt)?.groups?.ms ?? 0));
    await reportNewcomer(newcomer);
    return;
  }
  const research = prompt.includes(RESEARCH_PROMPT);
  note(`research: ${research}`);
  if (research) {
    // A task with no folder (most non-code work) can still take a while:
    // STRESS-SLOW / STUB-TOOLS apply here too (stress-company.ts).
    await runTools(
      Number(STUB_TOOLS.exec(prompt)?.groups?.count ?? 0),
      Number(STRESS_SLOW.exec(prompt)?.groups?.ms ?? 0)
    );
    await reportResearch(prompt);
    return;
  }
  const heavySeconds = Number(STRESS_HEAVY.exec(prompt)?.groups?.seconds ?? 0);
  if (heavySeconds > 0) {
    await runHeavy(heavySeconds, prompt.includes(STRESS_CRASH));
  }
  const fileName = STRESS_FILE.exec(prompt)?.groups?.name ?? FILE_NAME;
  const slowMs = Number(STRESS_SLOW.exec(prompt)?.groups?.ms ?? 0);
  const tools = Number(STUB_TOOLS.exec(prompt)?.groups?.count ?? 0);
  if (slowMs > 0) {
    note(`working slowly for ${slowMs} ms`);
  }
  await runTools(tools, slowMs);
  const hold = STUB_HOLD.exec(prompt)?.groups?.name;
  if (hold) {
    note(`holding the turn for ${hold}`);
    await holdFor(join(dirname(LOG), hold));
  }

  writeFileSync(
    join(process.cwd(), fileName),
    `# Hello from Handoff\n\nWritten by the e2e stub agent.\nPrompt length: ${prompt.length}\n`
  );
  const presented = prompt.includes(PRESENT_FILES_MARK)
    ? presentFiles(process.cwd())
    : "";
  note(`presented: ${presented}`);
  emit({
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "text", text: `Created ${fileName}.${presented}` }],
      usage: { input_tokens: 10, output_tokens: 5 },
    },
  });

  const server = mcpServer();
  if (server) {
    await callMcp(server, 1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "e2e-stub", version: "1" },
    });
    await callMcp(server, 2, "tools/call", {
      name: "report_result",
      arguments: {
        status: "done",
        summary: `Created ${fileName} with a greeting.`,
        facts: [{ label: "Added", value: fileName }],
        forPerson: "Made the greeting file.",
        kind: "done",
        ready: true,
      },
    });
  }

  emit({
    type: "result",
    subtype: "success",
    is_error: false,
    result: `Created ${fileName}.${presented}`,
    num_turns: 1,
    duration_ms: 10,
    total_cost_usd: 0,
    usage: { input_tokens: 10, output_tokens: 5 },
  });
};

/** Spins until killed: a CPU-heavy tool such as Blender. */
const busyLoop = () => {
  let spins = 0;
  while (spins >= 0) {
    spins = (spins + 1) % Number.MAX_SAFE_INTEGER;
  }
};

if (process.argv.includes(BUSY_LOOP_ARG)) {
  busyLoop();
}

main().catch((error) => {
  note(`error: ${error?.stack ?? error}`);
  process.stderr.write(`${error?.stack ?? error}\n`);
  emit({
    type: "result",
    subtype: "error",
    is_error: true,
    result: String(error),
  });
  process.exit(1);
});
