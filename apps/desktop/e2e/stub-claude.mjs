#!/usr/bin/env node
// A stand-in for the `claude` CLI, for the desktop end-to-end test
// (apps/desktop/e2e/run.ts). It behaves like `claude -p --output-format
// stream-json`: reads the prompt on stdin, writes HELLO.md in its working
// directory (the agent's clone of the repository), calls the Handoff MCP
// `report_result` tool from the --mcp-config file, and prints Claude Code's
// stream-json events. No model is involved.
// For the stress test (stress.ts) a prompt can say `STRESS-FILE:<name>` (write
// that file instead of HELLO.md) and `STRESS-SLOW:<ms>` (work that long first).

import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

const SESSION_ID = "e2e-stub-session";
const FILE_NAME = "HELLO.md";
/** In the scratch prompt of a task without a repository (threadModel.ts). */
const RESEARCH_PROMPT = "This task has no repository";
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
const STRESS_FILE = /STRESS-FILE:(?<name>[\w.-]+)/u;
const STRESS_SLOW = /STRESS-SLOW:(?<ms>\d+)/u;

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

const readStdin = async () => {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
};

const mcpServer = () => {
  const arg = process.argv.find((value) => value.startsWith("--mcp-config="));
  if (!arg) {
    return;
  }
  const config = JSON.parse(
    readFileSync(arg.slice("--mcp-config=".length), "utf8")
  );
  const servers = Object.values(config.mcpServers ?? {});
  return servers.find((server) => typeof server.url === "string");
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

/** A research task: no files, findings in report_result. */
const reportResearch = async () => {
  const leftovers = readdirSync(process.cwd());
  note(`scratch entries: ${JSON.stringify(leftovers)}`);
  emit({
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "text", text: "Researched orchestrators." }],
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
        summary:
          "An orchestrator is a lead model that delegates to role agents.",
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
    result: "Researched orchestrators.",
    num_turns: 1,
    duration_ms: 10,
    total_cost_usd: 0,
    usage: { input_tokens: 10, output_tokens: 5 },
  });
};

const main = async () => {
  note(`argv: ${JSON.stringify(process.argv.slice(2)).slice(0, 2000)}`);
  note(`cwd: ${process.cwd()}`);
  note(`skills: ${JSON.stringify(listSkills())}`);
  const prompt = await readStdin();
  emit({ type: "system", subtype: "init", cwd: process.cwd(), tools: [] });
  const research = prompt.includes(RESEARCH_PROMPT);
  note(`research: ${research}`);
  if (research) {
    await reportResearch();
    return;
  }
  const fileName = STRESS_FILE.exec(prompt)?.groups?.name ?? FILE_NAME;
  const slowMs = Number(STRESS_SLOW.exec(prompt)?.groups?.ms ?? 0);
  if (slowMs > 0) {
    note(`working slowly for ${slowMs} ms`);
    await new Promise((done) => setTimeout(done, slowMs));
  }

  writeFileSync(
    join(process.cwd(), fileName),
    `# Hello from Handoff\n\nWritten by the e2e stub agent.\nPrompt length: ${prompt.length}\n`
  );
  emit({
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "text", text: `Created ${fileName}.` }],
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
        facts: [`Added ${fileName}`],
      },
    });
  }

  emit({
    type: "result",
    subtype: "success",
    is_error: false,
    result: `Created ${fileName}.`,
    num_turns: 1,
    duration_ms: 10,
    total_cost_usd: 0,
    usage: { input_tokens: 10, output_tokens: 5 },
  });
};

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
