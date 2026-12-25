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
/** Same as fake-llm.ts PRESENT_FILES_MARK. */
const PRESENT_FILES_MARK = "PRESENT-FILES";
/** A 1x1 PNG. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
/** A 16x16, 0.2 s H.264 MP4 (ffmpeg lavfi color source, faststart). */
const MP4_BASE64 =
  "AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMVbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAAMgAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAj90cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAAMgAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAADIAAAAAAABAAAAAAG3bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAACABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABYm1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAASJzdGJsAAAAvnN0c2QAAAAAAAAAAQAAAK5hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANGF2Y0MBZAAK/+EAF2dkAAqs2V7ARAAAAwAEAAADACg8SJZYAQAGaOvjyyLA/fj4AAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAAG+QAABvkAAAABhzdHRzAAAAAAAAAAEAAAABAAAIAAAAABxzdHNjAAAAAAAAAAEAAAABAAAAAQAAAAEAAAAUc3RzegAAAAAAAALKAAAAAQAAABRzdGNvAAAAAAAAAAEAAANFAAAAYnVkdGEAAABabWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAtaWxzdAAAACWpdG9vAAAAHWRhdGEAAAABAAAAAExhdmY2MC4xNi4xMDAAAAAIZnJlZQAAAtJtZGF0AAACrQYF//+p3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NCByMzEwOCAzMWUxOWY5IC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyMyAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MzoweDExMyBtZT1oZXggc3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MSBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0zIGJfcHlyYW1pZD0yIGJfYWRhcHQ9MSBiX2JpYXM9MCBkaXJlY3Q9MSB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWlnaHRwPTIga2V5aW50PTI1MCBrZXlpbnRfbWluPTUgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAAVZYiEAD///uZ1+BTY8h6SxAYgqcOB";

/**
 * Writes the presented files in `dir` and answers the reply that links
 * them: a markdown file:// link, a bare path and a markdown path link.
 */
const presentFiles = (dir) => {
  const png = join(dir, "preview.png");
  const mp4 = join(dir, "clip.mp4");
  const md = join(dir, "notes.md");
  writeFileSync(png, Buffer.from(PNG_BASE64, "base64"));
  writeFileSync(mp4, Buffer.from(MP4_BASE64, "base64"));
  writeFileSync(md, "# Notes\n\nWhat the e2e agent made.\n");
  const url = `file://${png.startsWith("/") ? "" : "/"}${png.replaceAll("\\", "/")}`;
  return ` Here they are: [preview](${encodeURI(url)}), ${mp4} and [notes](${md}).`;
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
        facts: [`Added ${fileName}`],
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
