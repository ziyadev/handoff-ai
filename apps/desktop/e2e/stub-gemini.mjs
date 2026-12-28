#!/usr/bin/env node
// A stand-in for Google's CLIs, for the desktop end-to-end test
// (apps/desktop/e2e/run.ts). No model is involved.
// - `gemini --output-format stream-json` (a worker turn): reads the prompt on
//   stdin, writes HELLO.md in its working directory, calls the Handoff MCP
//   `report_result` tool from the system settings Handoff wrote
//   (GEMINI_CLI_SYSTEM_SETTINGS_PATH, allowed by --allowed-mcp-server-names)
//   and prints Gemini CLI's stream-json events.
// - `gemini --output-format json` (the orchestrator's gateway): answers the
//   chat with GEMINI_CHAT_REPLY as the `{text, tool_calls}` JSON it asks for.
// - `agy` (installed as `agy`): `login --status` answers from a marker file
//   next to it (`agy-signed-in`); `login` prints its sign-in URL like the
//   real CLI, "signs in" after AGY_LOGIN_DELAY_MS (writes the marker) and
//   exits; `logout` removes the marker. A turn (`--input-format
//   stream-json`: an agent run, or Handoff's sign-in check) reads its
//   `user` event and, with `agy-turn-mode` next to it saying `sign-in`,
//   behaves like an agy whose sign-in expired mid-run: it prints Google's
//   sign-in link, asks for the authorization code and waits (Handoff must
//   stop it at once and ask the person to reconnect, never loop). Otherwise
//   it answers with Antigravity's stream-json events.

import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

const SESSION_ID = "e2e-gemini-session";
const AGY = /agy/u;
const FILE_NAME = "HELLO.md";
/** Same as fake-llm.ts GEMINI_CHAT_REPLY. */
const GEMINI_CHAT_REPLY = "Hi! Gemini here, thinking for Handoff today.";
/** Same as fake-llm.ts GEMINI_CHAT_TITLE. */
const GEMINI_CHAT_TITLE = "Hello from Gemini";
/** How chatTitles.ts's TITLE_SYSTEM_PROMPT starts. */
const TITLE_PROMPT_START = "You name chat conversations.";

const script = process.argv[1] ?? process.execPath;
const LOG = join(dirname(script), "stub-gemini.log");
const AGY_SIGNED_IN = join(dirname(script), "agy-signed-in");
const AGY_TURN_MODE = join(dirname(script), "agy-turn-mode");
/** How long the "expired" agy waits for a code nobody can type. */
const AGY_CODE_WAIT_MS = 120_000;
/** Long enough for the e2e to see (and photograph) the sign-in in progress. */
const AGY_LOGIN_DELAY_MS = 6000;
const AGY_AUTH_URL =
  "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=e2e.apps.googleusercontent.com&redirect_uri=http%3A%2F%2Flocalhost%3A38373%2Fauth%2Fcallback&response_type=code&state=e2e";
const note = (text) => {
  try {
    appendFileSync(LOG, `${new Date().toISOString()} ${text}\n`);
  } catch {
    // Logging is best effort.
  }
};

const argAfter = (flag) => {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
};

const readStdin = async () => {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
};

const now = () => new Date().toISOString();
const emit = (event) => {
  process.stdout.write(`${JSON.stringify({ ...event, timestamp: now() })}\n`);
};

/** The Handoff server from Handoff's system settings, if it's allowed. */
const mcpServer = () => {
  const file = process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH;
  const allowed = (argAfter("--allowed-mcp-server-names") ?? "").split(",");
  if (!(file && existsSync(file))) {
    return;
  }
  const settings = JSON.parse(readFileSync(file, "utf8"));
  const entry = Object.entries(settings.mcpServers ?? {}).find(
    ([name, server]) =>
      allowed.includes(name) && typeof server.httpUrl === "string"
  );
  return entry?.[1];
};

const callMcp = async (server, id, method, params) => {
  const response = await fetch(server.httpUrl, {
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

const readdirSafe = (dir) => (existsSync(dir) ? readdirSync(dir) : []);

const home = () => process.env.HOME ?? process.env.USERPROFILE ?? "";

/** A worker turn, like `gemini --output-format stream-json`. */
const workerTurn = async (prompt) => {
  const model = argAfter("--model") ?? "auto";
  const context = join(home(), ".gemini", "GEMINI.md");
  note(`turn model=${model} approval=${argAfter("--approval-mode")}`);
  note(`GEMINI.md: ${existsSync(context) ? "yes" : "no"}`);
  note(
    `login: oauth_creds=${existsSync(join(home(), ".gemini", "oauth_creds.json")) ? "yes" : "no"} gca=${process.env.GOOGLE_GENAI_USE_GCA ?? ""}`
  );
  note(
    `skills: ${JSON.stringify(readdirSafe(join(home(), ".agents", "skills")))}`
  );
  emit({ type: "init", session_id: SESSION_ID, model });
  emit({ type: "message", role: "user", content: prompt.slice(0, 200) });
  emit({
    type: "message",
    role: "assistant",
    content: "Writing ",
    delta: true,
  });
  emit({
    type: "message",
    role: "assistant",
    content: `${FILE_NAME} now.`,
    delta: true,
  });
  const content = `# Hello from Handoff\n\nWritten by the e2e Gemini stub (${model}).\n`;
  emit({
    type: "tool_use",
    tool_name: "write_file",
    tool_id: "write_file-1",
    parameters: { file_path: FILE_NAME, content },
  });
  writeFileSync(join(process.cwd(), FILE_NAME), content);
  emit({
    type: "tool_result",
    tool_id: "write_file-1",
    status: "success",
    output: `Created ${FILE_NAME}`,
  });
  const server = mcpServer();
  note(`mcp: ${server ? "handoff" : "none"}`);
  if (server) {
    await callMcp(server, 1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "e2e-gemini-stub", version: "1" },
    });
    await callMcp(server, 2, "tools/call", {
      name: "report_result",
      arguments: {
        status: "done",
        summary: `Gemini created ${FILE_NAME} with a greeting.`,
        facts: [{ label: "Added", value: FILE_NAME }],
        forPerson: "Made the greeting file.",
        kind: "done",
        ready: true,
      },
    });
    note("report_result: sent");
  }
  emit({
    type: "message",
    role: "assistant",
    content: `Created ${FILE_NAME}.`,
    delta: true,
  });
  emit({
    type: "result",
    status: "success",
    stats: {
      total_tokens: 120,
      input_tokens: 100,
      output_tokens: 20,
      cached: 0,
      input: 100,
      duration_ms: 10,
      tool_calls: 1,
    },
  });
};

/** An orchestrator request, like `gemini --output-format json`. */
const gatewayAnswer = (prompt) => {
  const model = argAfter("--model") ?? "auto";
  const title = prompt.includes(TITLE_PROMPT_START);
  note(`gateway model=${model} title=${title} prompt=${prompt.length}`);
  const text = title ? GEMINI_CHAT_TITLE : GEMINI_CHAT_REPLY;
  process.stdout.write(
    `${JSON.stringify({
      session_id: SESSION_ID,
      response: JSON.stringify({ text, tool_calls: [] }),
      stats: {
        models: { [model]: { tokens: { prompt: 900, candidates: 12 } } },
      },
    })}\n`
  );
};

/** One headless `agy` turn (an agent run or Handoff's sign-in check). */
const agyTurn = async () => {
  const input = await readStdin();
  let content = "";
  try {
    content = String(JSON.parse(input.trim()).message?.content ?? "");
  } catch {
    content = input;
  }
  const mode = existsSync(AGY_TURN_MODE)
    ? readFileSync(AGY_TURN_MODE, "utf8").trim()
    : "ok";
  note(
    `agy turn: mode=${mode} prompt=${content.slice(0, 60).replaceAll("\n", " ")}`
  );
  if (mode === "sign-in") {
    process.stderr.write(
      `Your sign-in has expired. Open this URL in your browser to sign in:\n\n  ${AGY_AUTH_URL}\n\nEnter the authorization code: `
    );
    await new Promise((resolve) => setTimeout(resolve, AGY_CODE_WAIT_MS));
    note("agy turn: still waiting for a code (nobody stopped it)");
    process.exit(1);
  }
  const conversation = "e2e-agy-conversation";
  const answer = content.includes("single word OK")
    ? "OK"
    : "Done: nothing to change.";
  emit({
    event: "init",
    conversation_id: conversation,
    init: { cwd: process.cwd() },
  });
  emit({
    event: "step_update",
    step_update: {
      conversation_id: conversation,
      step_index: 1,
      state: "DONE",
      step_type: "agent_response",
      text_delta: answer,
    },
  });
  emit({
    event: "result",
    result: {
      status: "SUCCESS",
      response: answer,
      usage: { input_tokens: 10, output_tokens: 2 },
    },
  });
};

/** The `agy` stand-in: sign-in status, sign-in and sign-out. */
const agy = async (args) => {
  const [command, flag] = args;
  if (command === "login" && flag === "--status") {
    const signedIn = existsSync(AGY_SIGNED_IN);
    note(`agy login --status: ${signedIn ? "signed in" : "signed out"}`);
    if (!signedIn) {
      process.stderr.write(
        "Error: not signed in; run 'agy login' to sign in\n"
      );
      process.exit(1);
    }
    return;
  }
  if (command === "login") {
    note("agy login: started");
    process.stdout.write(
      `Opening your browser to sign in with Google...\nIf the browser doesn't open automatically, visit:\n\n  ${AGY_AUTH_URL}\n\nWaiting for sign-in to complete...\n`
    );
    await new Promise((resolve) => setTimeout(resolve, AGY_LOGIN_DELAY_MS));
    writeFileSync(AGY_SIGNED_IN, "e2e@example.com\n");
    note("agy login: signed in");
    process.stdout.write("Signed in.\n");
    return;
  }
  if (command === "logout") {
    rmSync(AGY_SIGNED_IN, { force: true });
    note("agy logout");
    return;
  }
  if (args.includes("--input-format")) {
    await agyTurn();
    return;
  }
  process.stderr.write(
    "The e2e agy stub only answers `agy login [--status]` and `agy logout`.\n"
  );
  process.exit(1);
};

const main = async () => {
  note(
    `argv: ${basename(script)} ${JSON.stringify(process.argv.slice(2)).slice(0, 600)}`
  );
  if (AGY.test(basename(script))) {
    await agy(process.argv.slice(2));
    return;
  }
  const prompt = await readStdin();
  if (argAfter("--output-format") === "stream-json") {
    await workerTurn(prompt);
    return;
  }
  gatewayAnswer(prompt);
};

main().catch((error) => {
  note(`error: ${error?.stack ?? error}`);
  process.stderr.write(`${error?.stack ?? error}\n`);
  emit({
    type: "result",
    status: "error",
    error: { type: "Error", message: String(error) },
  });
  process.exit(1);
});
