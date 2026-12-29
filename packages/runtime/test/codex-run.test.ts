import { describe, expect, test } from "bun:test";
import { mcpTurnSetup } from "../src/mcp.ts";
import { createTurnParser, turnCommand } from "../src/run-stream.ts";

const line = (value: unknown): string => `${JSON.stringify(value)}\n`;

/** A successful `codex exec --json` turn (Codex CLI 0.171.0 event shapes). */
const SUCCESS = [
  { type: "thread.started", thread_id: "0199a2a7-4ade-74c0-b902-54d68be17858" },
  { type: "turn.started" },
  {
    type: "item.completed",
    item: { id: "item_0", type: "reasoning", text: "Looking at the tests" },
  },
  {
    type: "item.started",
    item: {
      id: "item_1",
      type: "command_execution",
      command: "bash -lc 'bun test'",
      aggregated_output: "",
      exit_code: null,
      status: "in_progress",
    },
  },
  {
    type: "item.completed",
    item: {
      id: "item_1",
      type: "command_execution",
      command: "bash -lc 'bun test'",
      aggregated_output: "3 pass\n",
      exit_code: 0,
      status: "completed",
    },
  },
  {
    type: "item.completed",
    item: {
      id: "item_2",
      type: "file_change",
      changes: [{ path: "src/a.ts", kind: "update" }],
      status: "completed",
    },
  },
  {
    type: "item.completed",
    item: {
      id: "item_3",
      type: "mcp_tool_call",
      server: "handoff",
      tool: "report_result",
      arguments: { summary: "Fixed it" },
      result: { content: [{ type: "text", text: "ok" }] },
      status: "completed",
    },
  },
  {
    type: "item.completed",
    item: { id: "item_4", type: "agent_message", text: "Fixed the bug." },
  },
  {
    type: "turn.completed",
    usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 },
  },
];

describe("Codex turns", () => {
  test("parses a turn into items, the final message and the thread id", () => {
    const parser = createTurnParser("codex", "t1-");
    const text = SUCCESS.map(line).join("");
    // Arbitrary chunking.
    const items = [
      ...parser.feed(text.slice(0, 50)),
      ...parser.feed(text.slice(50)),
      ...parser.finish(),
    ];
    expect(items.map((item) => item.type)).toEqual([
      "thought",
      "tool-call",
      "tool-result",
      "tool-call",
      "tool-result",
      "tool-call",
      "tool-result",
      "message",
    ]);
    expect(items[1]).toMatchObject({
      tool: "Bash",
      command: "bash -lc 'bun test'",
    });
    expect(items[2]).toMatchObject({ output: "3 pass\n", exitCode: 0 });
    expect(items[3]).toMatchObject({
      tool: "Edit",
      command: "update src/a.ts",
    });
    expect(items[5]).toMatchObject({
      tool: "handoff.report_result",
      command: '{"summary":"Fixed it"}',
    });
    expect(items[6]).toMatchObject({ output: "ok" });
    expect(items.map((item) => item.id)).toEqual([
      "t1-1",
      "t1-2",
      "t1-3",
      "t1-4",
      "t1-5",
      "t1-6",
      "t1-7",
      "t1-8",
    ]);
    expect(parser.summary()).toEqual({
      finalText: "Fixed the bug.",
      sawResult: true,
      cliSessionId: "0199a2a7-4ade-74c0-b902-54d68be17858",
      usage: { inputTokens: 10, outputTokens: 5 },
    });
  });

  test("a failed turn (real 0.171.0 output) is the turn's error", () => {
    const parser = createTurnParser("codex", "t1-");
    const output = [
      "Reading additional input from stdin...\n",
      line({ type: "thread.started", thread_id: "01a2a7f6" }),
      line({ type: "turn.started" }),
      "2026-12-24T12:11:06Z ERROR codex_api: failed to connect\n",
      line({ type: "error", message: "Reconnecting... 2/5 (401)" }),
      line({
        type: "item.completed",
        item: { id: "item_0", type: "error", message: "Falling back" },
      }),
      line({
        type: "turn.failed",
        error: { message: "unexpected status 401 Unauthorized" },
      }),
    ].join("");
    expect([...parser.feed(output), ...parser.finish()]).toEqual([]);
    expect(parser.summary()).toMatchObject({
      error: "unexpected status 401 Unauthorized",
      sawResult: true,
      cliSessionId: "01a2a7f6",
    });
  });

  test("a CLI that dies mid-turn reports its last error event", () => {
    const parser = createTurnParser("codex", "t1-");
    parser.feed(line({ type: "error", message: "stream disconnected" }));
    expect(parser.summary().error).toBe("stream disconnected");
  });

  test("command: exec --json, prompt on stdin, resume, no token var, no env -u", () => {
    const first = turnCommand({
      harnessId: "codex",
      prompt: "-fix it",
      token: "",
      cleanEnv: false,
      credentialEnv: { CODEX_HOME: "/Users/dev/.codex" },
      repoEnv: { OPENAI_API_KEY: "nope", MY_VAR: "keep" },
      model: "gpt-6.2-sol",
    });
    expect(first.cmd.slice(0, 4)).toEqual([
      "codex",
      "exec",
      "--json",
      "--skip-git-repo-check",
    ]);
    expect(first.cmd).toContain("--dangerously-bypass-approvals-and-sandbox");
    expect(first.cmd.at(-1)).toBe("-");
    expect(first.cmd.join(" ")).toContain("--model gpt-6.2-sol");
    expect(
      first.cmd.some((arg) => arg.startsWith("developer_instructions="))
    ).toBe(true);
    expect(first.stdin).toBe("-fix it");
    expect(first.env.CODEX_HOME).toBe("/Users/dev/.codex");
    expect(first.env.MY_VAR).toBe("keep");
    expect(first.env.HOME).toBe("/home/agent");
    expect(Object.keys(first.env)).not.toContain("undefined");

    const resumed = turnCommand({
      harnessId: "codex",
      prompt: "next",
      token: "",
      cliSessionId: "0199a2a7",
      permissionMode: "plan",
      repoEnv: {},
    });
    // Cloud (default): the other credential variables are unset.
    expect(resumed.cmd[0]).toBe("env");
    const resume = resumed.cmd.indexOf("resume");
    expect(resumed.cmd[resume + 1]).toBe("0199a2a7");
    expect(resumed.cmd).toContain('sandbox_mode="read-only"');
    expect(resumed.cmd).not.toContain(
      "--dangerously-bypass-approvals-and-sandbox"
    );
    expect(resumed.stdin).toContain("plan mode");
  });

  test("MCP servers: -c flags, header values only in the environment", () => {
    const setup = mcpTurnSetup("codex", [
      {
        name: "handoff",
        url: "https://example.com/mcp",
        headers: { Authorization: "Bearer secret-token" },
        allowedTools: ["report_result"],
      },
    ]);
    expect(setup?.files).toEqual([]);
    expect(setup?.args).toEqual([
      "-c",
      'mcp_servers.handoff.url="https://example.com/mcp"',
      "-c",
      'mcp_servers.handoff.env_http_headers={ "Authorization" = "HANDOFF_MCP_0_0" }',
      "-c",
      'mcp_servers.handoff.enabled_tools=["report_result"]',
    ]);
    expect(setup?.args.join(" ")).not.toContain("secret-token");
    expect(setup?.env).toEqual({ HANDOFF_MCP_0_0: "Bearer secret-token" });
  });
});
