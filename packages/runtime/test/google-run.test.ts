import { describe, expect, test } from "bun:test";
import {
  ANTIGRAVITY_MCP_FILE,
  GEMINI_SETTINGS_FILE,
  mcpTurnSetup,
} from "../src/mcp.ts";
import {
  antigravityUserEvent,
  createTurnParser,
  googleContextFiles,
  turnCommand,
} from "../src/run-stream.ts";

const lines = (events: unknown[]): string =>
  `${events.map((event) => JSON.stringify(event)).join("\n")}\n`;

const PASTE_CODE = /paste (?:the|your) code/iu;

const CONVERSATION = "c3b66b04-872b-4fbe-a3a4-058a026ef20a";

/** Antigravity CLI headless stream-json (antigravity.google/docs/cli/headless). */
const ANTIGRAVITY_TURN = [
  {
    event: "init",
    conversation_id: CONVERSATION,
    init: {
      cwd: "/home/user/project",
      tools: ["ask_permission", "run_command", "write_to_file"],
      permission_mode: "request-review",
    },
  },
  {
    event: "step_update",
    step_update: {
      conversation_id: CONVERSATION,
      step_index: 0,
      state: "DONE",
      step_type: "user_input",
    },
  },
  {
    event: "step_update",
    step_update: {
      conversation_id: CONVERSATION,
      step_index: 2,
      state: "ACTIVE",
      step_type: "tool",
      tool_name: "run_command",
      tool_info: {
        name: "run_command",
        parameters: { CommandLine: "echo hello_headless_demo" },
      },
    },
  },
  {
    event: "step_update",
    step_update: {
      conversation_id: CONVERSATION,
      step_index: 2,
      state: "DONE",
      step_type: "tool",
      tool_name: "run_command",
      duration_seconds: 0.07,
      tool_info: {
        name: "run_command",
        parameters: { CommandLine: "echo hello_headless_demo" },
        output: "hello_headless_demo\r\n",
      },
    },
  },
  {
    event: "step_update",
    step_update: {
      conversation_id: CONVERSATION,
      step_index: 3,
      state: "ACTIVE",
      step_type: "agent_response",
      text_delta: "Git rebase destructively ",
    },
  },
  {
    event: "step_update",
    step_update: {
      conversation_id: CONVERSATION,
      step_index: 3,
      state: "DONE",
      step_type: "agent_response",
      text_delta: "rewrites history.\n",
      duration_seconds: 6.28,
      usage: {
        input_tokens: 10_302,
        output_tokens: 582,
        thinking_tokens: 551,
        cache_read_tokens: 8113,
        total_tokens: 10_884,
      },
    },
  },
  {
    event: "step_update",
    step_update: {
      conversation_id: CONVERSATION,
      step_index: 4,
      state: "DONE",
      step_type: "checkpoint",
      duration_seconds: 0.53,
    },
  },
  {
    event: "result",
    result: {
      conversation_id: CONVERSATION,
      status: "SUCCESS",
      response: "Git rebase destructively rewrites history.\n",
      duration_seconds: 6.88,
      num_turns: 1,
      usage: {
        input_tokens: 10_418,
        output_tokens: 589,
        thinking_tokens: 551,
        cache_read_tokens: 8113,
        total_tokens: 11_007,
      },
    },
  },
];

const SESSION = "8a3b9f2e-6c1d-4e5f-9a0b-1c2d3e4f5a6b";

/** Gemini CLI 0.74 `--output-format stream-json` (core/src/output/types.ts). */
const GEMINI_TURN = [
  {
    type: "init",
    timestamp: "2026-12-25T10:00:00.000Z",
    session_id: SESSION,
    model: "gemini-3.1-pro-preview",
  },
  {
    type: "message",
    timestamp: "2026-12-25T10:00:00.010Z",
    role: "user",
    content: "Add HELLO.md",
  },
  {
    type: "message",
    timestamp: "2026-12-25T10:00:01.000Z",
    role: "assistant",
    content: "I'll create ",
    delta: true,
  },
  {
    type: "message",
    timestamp: "2026-12-25T10:00:01.100Z",
    role: "assistant",
    content: "the file.",
    delta: true,
  },
  {
    type: "tool_use",
    timestamp: "2026-12-25T10:00:02.000Z",
    tool_name: "write_file",
    tool_id: "write_file-1",
    parameters: { file_path: "HELLO.md", content: "# Hello\n" },
  },
  {
    type: "tool_result",
    timestamp: "2026-12-25T10:00:02.100Z",
    tool_id: "write_file-1",
    status: "success",
    output: "Created HELLO.md",
  },
  {
    type: "tool_use",
    timestamp: "2026-12-25T10:00:03.000Z",
    tool_name: "run_shell_command",
    tool_id: "run_shell_command-2",
    parameters: { command: "cat missing.txt" },
  },
  {
    type: "tool_result",
    timestamp: "2026-12-25T10:00:03.100Z",
    tool_id: "run_shell_command-2",
    status: "error",
    error: { type: "execution_failed", message: "No such file" },
  },
  {
    type: "error",
    timestamp: "2026-12-25T10:00:03.200Z",
    severity: "warning",
    message: "Loop detection: retrying",
  },
  {
    type: "message",
    timestamp: "2026-12-25T10:00:04.000Z",
    role: "assistant",
    content: "Done: HELLO.md is in place.",
    delta: true,
  },
  {
    type: "result",
    timestamp: "2026-12-25T10:00:04.100Z",
    status: "success",
    stats: {
      total_tokens: 2140,
      input_tokens: 1900,
      output_tokens: 240,
      cached: 800,
      input: 1100,
      duration_ms: 4100,
      tool_calls: 2,
    },
  },
];

describe("antigravity stream-json parser", () => {
  test("tool steps, one message per response step, conversation and usage", () => {
    const parser = createTurnParser("antigravity", "a-");
    const items = [...parser.feed(lines(ANTIGRAVITY_TURN)), ...parser.finish()];
    expect(items).toEqual([
      {
        type: "tool-call",
        id: "a-1",
        tool: "run_command",
        command: "echo hello_headless_demo",
      },
      { type: "tool-result", id: "a-2", output: "hello_headless_demo\r\n" },
      {
        type: "message",
        id: "a-3",
        authorId: "agent",
        text: "Git rebase destructively rewrites history.",
      },
    ]);
    const summary = parser.summary();
    expect(summary.cliSessionId).toBe(CONVERSATION);
    expect(summary.sawResult).toBe(true);
    expect(summary.finalText).toBe(
      "Git rebase destructively rewrites history."
    );
    expect(summary.usage).toEqual({ inputTokens: 10_418, outputTokens: 589 });
    expect(summary.error).toBeUndefined();
  });

  test("a finished tool step without its ACTIVE update shows call and result", () => {
    const parser = createTurnParser("antigravity", "a-");
    const [, , , done] = ANTIGRAVITY_TURN;
    expect(parser.feed(lines([done]))).toEqual([
      {
        type: "tool-call",
        id: "a-1",
        tool: "run_command",
        command: "echo hello_headless_demo",
      },
      { type: "tool-result", id: "a-2", output: "hello_headless_demo\r\n" },
    ]);
  });

  test("a result that isn't SUCCESS is the turn's error", () => {
    const parser = createTurnParser("antigravity", "a-");
    parser.feed(
      lines([
        {
          event: "result",
          result: {
            conversation_id: CONVERSATION,
            status: "ERROR",
            error: { message: "authentication required" },
          },
        },
      ])
    );
    expect(parser.summary().error).toBe("authentication required");
    const canceled = createTurnParser("antigravity", "a-");
    canceled.feed(
      lines([{ event: "result", result: { status: "CANCELED", response: "" } }])
    );
    expect(canceled.summary().error).toBe(
      "The Antigravity turn ended CANCELED."
    );
  });
});

describe("gemini stream-json parser", () => {
  test("joins streamed text, maps tools, keeps warnings out", () => {
    const parser = createTurnParser("gemini-cli", "g-");
    const items = [...parser.feed(lines(GEMINI_TURN)), ...parser.finish()];
    expect(items).toEqual([
      {
        type: "message",
        id: "g-1",
        authorId: "agent",
        text: "I'll create the file.",
      },
      { type: "tool-call", id: "g-2", tool: "write_file", command: "HELLO.md" },
      { type: "tool-result", id: "g-3", output: "Created HELLO.md" },
      {
        type: "tool-call",
        id: "g-4",
        tool: "run_shell_command",
        command: "cat missing.txt",
      },
      { type: "tool-result", id: "g-5", output: "No such file", exitCode: 1 },
      {
        type: "message",
        id: "g-6",
        authorId: "agent",
        text: "Done: HELLO.md is in place.",
      },
    ]);
    const summary = parser.summary();
    expect(summary.cliSessionId).toBe(SESSION);
    expect(summary.sawResult).toBe(true);
    expect(summary.finalText).toBe("Done: HELLO.md is in place.");
    expect(summary.usage).toEqual({ inputTokens: 1900, outputTokens: 240 });
    expect(summary.error).toBeUndefined();
  });

  test("text still pending at the end of stdout is flushed", () => {
    const parser = createTurnParser("gemini-cli", "g-");
    expect(
      parser.feed(
        lines([
          { type: "message", role: "assistant", content: "Hi", delta: true },
        ])
      )
    ).toEqual([]);
    expect(parser.finish()).toEqual([
      { type: "message", id: "g-1", authorId: "agent", text: "Hi" },
    ]);
  });

  test("an error result, or an error without one, is the turn's error", () => {
    const failed = createTurnParser("gemini-cli", "g-");
    failed.feed(
      lines([
        {
          type: "result",
          status: "error",
          error: {
            type: "FatalAuthenticationError",
            message: "Please set an Auth method",
          },
          stats: {},
        },
      ])
    );
    expect(failed.summary().error).toBe("Please set an Auth method");
    const crashed = createTurnParser("gemini-cli", "g-");
    crashed.feed(
      lines([{ type: "error", severity: "error", message: "Quota exceeded" }])
    );
    expect(crashed.summary().error).toBe("Quota exceeded");
  });
});

describe("google turn commands", () => {
  test("antigravity: stream-json both ways, model, resume, permission mode", () => {
    const command = turnCommand({
      harnessId: "antigravity",
      prompt: "hi",
      token: "",
      repoEnv: {},
      cleanEnv: false,
      model: "gemini-4-neon",
      cliSessionId: CONVERSATION,
      permissionMode: "bypassPermissions",
    });
    expect(command.cmd).toEqual([
      "agy",
      "--no-server",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--dangerously-skip-permissions",
      "--model",
      "gemini-4-neon",
      "--conversation",
      CONVERSATION,
    ]);
    expect(command.stdin).toBe(antigravityUserEvent("hi"));
    expect(JSON.parse(antigravityUserEvent("hi"))).toEqual({
      event: "user",
      message: { content: "hi" },
    });
    const plan = turnCommand({
      harnessId: "antigravity",
      prompt: "hi",
      token: "",
      repoEnv: {},
      permissionMode: "plan",
    });
    expect(plan.cmd).toContain("plan");
    expect(plan.cmd).not.toContain("--dangerously-skip-permissions");
  });

  test("gemini: prompt on stdin, approval mode, resume, trusted folder", () => {
    const command = turnCommand({
      harnessId: "gemini-cli",
      prompt: "hi",
      token: "",
      repoEnv: {},
      cleanEnv: false,
      model: "gemini-3.1-pro-preview",
      cliSessionId: SESSION,
      permissionMode: "bypassPermissions",
    });
    expect(command.cmd.slice(0, 5)).toEqual([
      "gemini",
      "--output-format",
      "stream-json",
      "--approval-mode",
      "yolo",
    ]);
    expect(command.cmd).toContain("gemini-3.1-pro-preview");
    expect(command.cmd.join(" ")).toContain(`--resume ${SESSION}`);
    expect(command.cmd).not.toContain("hi");
    expect(command.stdin).toBe("hi");
    expect(command.env.GEMINI_CLI_TRUST_WORKSPACE).toBe("true");
    // A dead login prints a link instead of opening a browser from a run.
    expect(command.env.NO_BROWSER).toBe("true");
    const plan = turnCommand({
      harnessId: "gemini-cli",
      prompt: "hi",
      token: "",
      repoEnv: {},
      permissionMode: "plan",
    });
    expect(plan.cmd.join(" ")).toContain("--approval-mode plan");
  });

  test("both get Handoff's rules as their GEMINI.md", () => {
    for (const harnessId of ["antigravity", "gemini-cli"] as const) {
      const [file] = googleContextFiles({
        harnessId,
        plan: false,
        scratch: false,
      });
      expect(file?.path).toBe(".gemini/GEMINI.md");
      expect(file?.content).toContain("report_result");
      // Never a sign-in from inside a run; no codes asked for.
      expect(file?.content).toContain("Never start a Google sign-in");
      expect(file?.content).not.toMatch(PASTE_CODE);
    }
    const [agy] = googleContextFiles({
      harnessId: "antigravity",
      plan: false,
      scratch: false,
    });
    expect(agy?.content).toContain("generate_image");
    const [gemini] = googleContextFiles({
      harnessId: "gemini-cli",
      plan: false,
      scratch: false,
    });
    expect(gemini?.content).toContain("no image-generation tool");
    expect(
      googleContextFiles({ harnessId: "codex", plan: false, scratch: false })
    ).toEqual([]);
  });
});

describe("google MCP config", () => {
  const servers = [
    {
      name: "handoff",
      url: "http://127.0.0.1:4000/mcp",
      headers: { Authorization: "Bearer t" },
      allowedTools: ["report_result"],
    },
  ];

  test("antigravity: a streamable-HTTP mcp_config.json in its home", () => {
    const setup = mcpTurnSetup("antigravity", servers, true);
    expect(setup?.files[0]?.path).toBe(ANTIGRAVITY_MCP_FILE);
    expect(JSON.parse(setup?.files[0]?.content ?? "{}")).toEqual({
      mcpServers: {
        handoff: {
          serverUrl: "http://127.0.0.1:4000/mcp",
          headers: { Authorization: "Bearer t" },
          enabledTools: ["report_result"],
        },
      },
    });
    expect(setup?.args).toEqual([
      "--settings",
      JSON.stringify({
        permissions: { allow: ["mcp(handoff/report_result)"] },
      }),
    ]);
  });

  test("gemini: system settings with trusted servers, allowed by name", () => {
    const setup = mcpTurnSetup("gemini-cli", servers);
    expect(setup?.files[0]?.path).toBe(GEMINI_SETTINGS_FILE);
    expect(JSON.parse(setup?.files[0]?.content ?? "{}")).toEqual({
      mcpServers: {
        handoff: {
          httpUrl: "http://127.0.0.1:4000/mcp",
          headers: { Authorization: "Bearer t" },
          trust: true,
          includeTools: ["report_result"],
        },
      },
    });
    expect(setup?.args).toEqual(["--allowed-mcp-server-names", "handoff"]);
    expect(setup?.env).toEqual({
      GEMINI_CLI_SYSTEM_SETTINGS_PATH: GEMINI_SETTINGS_FILE,
    });
  });
});
