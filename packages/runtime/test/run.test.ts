import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { browserAccessOf, PERSON_APPROVED_MARK } from "../src/browser-spec.ts";
import { callbackOutcome, sendRunCallback } from "../src/callback.ts";
import type { Env } from "../src/env.ts";
import type { SyncState } from "../src/git-sync.ts";
import { syncPromptLine } from "../src/git-sync.ts";
import type { RunCallback, SessionItem } from "../src/run-spec.ts";
import {
  checkoutCommand,
  chunkItems,
  cleanItem,
  commitCommand,
  commitMessage,
  createItemBatcher,
  discardCommand,
  fitRunCallback,
  isTerminalRunEvent,
  jsonBytes,
  MAX_MESSAGE_TEXT,
  MAX_TOOL_OUTPUT,
  MAX_TURN_RECOVERIES,
  parseCommitOutput,
  parseDiscardOutput,
  parseHead,
  parseRunMessage,
  parseRunResume,
  parseRunStart,
  parseRunStop,
  parseRunSuspend,
  parseTranscriptPaths,
  pushGitToken,
  queueAfterInterruption,
  queueAfterSuspend,
  RECOVERY_PROMPT,
  RUN_CAPABILITIES,
  sessionRunnerName,
  sessionSnapshotCommand,
  sessionSnapshotKey,
  trackingRefspec,
  transcriptPathsCommand,
  turnCostUsd,
} from "../src/run-spec.ts";
import {
  createTurnParser,
  describeToolInput,
  headAndTail,
  RUN_SYSTEM_PROMPT,
  turnCommand,
} from "../src/run-stream.ts";
import { RunSession } from "../src/session.ts";

const GIT_TOKEN = "ghs_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const CLAUDE_TOKEN =
  "sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdEfGhIjKlMnOp";

const startBody = (): Record<string, unknown> => ({
  organizationId: "org_1",
  userId: "user-1",
  sessionId: "sess1",
  harnessId: "claude-code",
  model: "haiku",
  repo: {
    fullName: "octocat/Hello-World",
    cloneUrl: "https://github.com/octocat/Hello-World.git",
    branch: "master",
    workBranch: "handoff/hnd-1-fixer",
  },
  snapshotKey: "repo-snapshots/v1/org_1/repo1/prep1.tar.zst",
  gitToken: GIT_TOKEN,
  env: { NPM_TOKEN: "x" },
  prompt: "Fix the bug",
  instance: "basic",
});

const withField = (field: string, value: unknown): Record<string, unknown> => ({
  ...startBody(),
  [field]: value,
});

const withRepo = (patch: Record<string, unknown>): Record<string, unknown> => ({
  ...startBody(),
  repo: { ...(startBody().repo as object), ...patch },
});

describe("run request validation", () => {
  test("accepts a full start body", () => {
    const parsed = parseRunStart(startBody());
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.harnessId).toBe("claude-code");
      expect(parsed.value.snapshotKey).toBe(
        "repo-snapshots/v1/org_1/repo1/prep1.tar.zst"
      );
    }
  });

  test("optional fields default", () => {
    const body = startBody();
    body.model = undefined;
    body.snapshotKey = undefined;
    body.instance = undefined;
    body.env = undefined;
    body.gitToken = "";
    const parsed = parseRunStart(body);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.instance).toBe("basic");
      expect(parsed.value.env).toEqual({});
      expect("model" in parsed.value).toBe(false);
      expect("snapshotKey" in parsed.value).toBe(false);
    }
  });

  test.each([
    ["harnessId", "gemini"],
    ["harnessId", "nope"],
    ["sessionId", "a/b"],
    ["organizationId", ""],
    ["model", "--evil"],
    ["model", "a b"],
    ["prompt", "   "],
    ["prompt", "x".repeat(40_000)],
    ["gitToken", "has space"],
    ["instance", "huge"],
    ["instance", "lite"],
    ["env", { "bad-name": "x" }],
    // Another org's snapshot, or a path escape.
    ["snapshotKey", "repo-snapshots/v1/org_2/repo1/prep1.tar.zst"],
    ["snapshotKey", "repo-snapshots/v1/org_1/../x/prep1.tar.zst"],
    ["snapshotKey", "repo-snapshots/v1/org_1/repo1/prep1.tar"],
  ])("rejects %s = %p", (field, value) => {
    expect(parseRunStart(withField(field, value)).ok).toBe(false);
  });

  test.each([
    [{ workBranch: "master" }],
    [{ workBranch: "-x" }],
    [{ branch: "has space" }],
    [{ cloneUrl: "https://evil.com/a/b.git" }],
  ])("rejects repo %p", (patch) => {
    expect(parseRunStart(withRepo(patch)).ok).toBe(false);
  });

  const ref = {
    organizationId: "org_1",
    userId: "user-1",
    sessionId: "sess1",
    runnerName: "session:sess1",
  };

  test("message and stop need the session's runner", () => {
    expect(sessionRunnerName("sess1")).toBe("session:sess1");
    expect(parseRunMessage({ ...ref, text: "next" }).ok).toBe(true);
    expect(parseRunStop(ref).ok).toBe(true);
    expect(
      parseRunMessage({ ...ref, runnerName: "session:other", text: "x" }).ok
    ).toBe(false);
    expect(parseRunStop({ ...ref, runnerName: "run:x" }).ok).toBe(false);
    expect(parseRunMessage({ ...ref, text: "" }).ok).toBe(false);
  });

  test("start and message carry the role's read-only flag", () => {
    const start = parseRunStart(withField("readOnly", true));
    expect(start.ok && start.value.readOnly).toBe(true);
    const plain = parseRunStart(startBody());
    expect(plain.ok && "readOnly" in plain.value).toBe(false);
    expect(parseRunStart(withField("readOnly", "yes")).ok).toBe(false);
    const message = parseRunMessage({ ...ref, text: "x", readOnly: false });
    expect(message.ok && message.value.readOnly).toBe(false);
    const kept = parseRunMessage({ ...ref, text: "x" });
    expect(kept.ok && "readOnly" in kept.value).toBe(false);
    expect(parseRunMessage({ ...ref, text: "x", readOnly: 1 }).ok).toBe(false);
  });

  test("message takes an optional fresh git token", () => {
    const parsed = parseRunMessage({ ...ref, text: "x", gitToken: GIT_TOKEN });
    expect(parsed.ok && parsed.value.gitToken).toBe(GIT_TOKEN);
    expect(parseRunMessage({ ...ref, text: "x", gitToken: "a b" }).ok).toBe(
      false
    );
  });

  test("start takes an optional startRef and fetchRefs on the repo", () => {
    const parsed = parseRunStart(
      withRepo({
        startRef: "handoff/hnd-1-lead",
        fetchRefs: ["refs/heads/handoff/hnd-1-*", "refs/pull/84/head"],
      })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.repo.startRef).toBe("handoff/hnd-1-lead");
      expect(parsed.value.repo.fetchRefs).toEqual([
        "refs/heads/handoff/hnd-1-*",
        "refs/pull/84/head",
      ]);
    }
    const plain = parseRunStart(startBody());
    expect(plain.ok && "startRef" in plain.value.repo).toBe(false);
    expect(plain.ok && "fetchRefs" in plain.value.repo).toBe(false);
  });

  test.each([
    [{ startRef: "" }],
    [{ startRef: "a..b" }],
    [{ startRef: "has space" }],
    [{ startRef: "x".repeat(256) }],
    [{ startRef: 7 }],
    [{ fetchRefs: "refs/pull/1/head" }],
    [{ fetchRefs: ["ok", "bad ref"] }],
    [{ fetchRefs: ["refs/heads/a..b"] }],
    [{ fetchRefs: Array.from({ length: 21 }, (_, i) => `b${i}`) }],
  ])("rejects repo refs %p", (patch) => {
    expect(parseRunStart(withRepo(patch)).ok).toBe(false);
  });

  test("message takes optional fetchRefs and a messageId", () => {
    const parsed = parseRunMessage({
      ...ref,
      text: "x",
      fetchRefs: ["refs/pull/9/head"],
      messageId: "m_1",
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.fetchRefs).toEqual(["refs/pull/9/head"]);
      expect(parsed.value.messageId).toBe("m_1");
    }
    const plain = parseRunMessage({ ...ref, text: "x" });
    expect(plain.ok && "fetchRefs" in plain.value).toBe(false);
    expect(plain.ok && "messageId" in plain.value).toBe(false);
    // An empty list is kept: it clears the refs later turns fetch.
    const empty = parseRunMessage({ ...ref, text: "x", fetchRefs: [] });
    expect(empty.ok && empty.value.fetchRefs).toEqual([]);
  });

  test.each([
    [{ fetchRefs: ["a b"] }],
    [{ fetchRefs: [1] }],
    [{ fetchRefs: {} }],
    [{ messageId: "" }],
    [{ messageId: "x".repeat(129) }],
    [{ messageId: 5 }],
  ])("message rejects %p", (patch) => {
    expect(parseRunMessage({ ...ref, text: "x", ...patch }).ok).toBe(false);
  });

  test("pushes use the latest git token a follow-up sent", () => {
    expect(pushGitToken("ghs_old", "ghs_fresh")).toBe("ghs_fresh");
    expect(pushGitToken("ghs_old", undefined)).toBe("ghs_old");
    expect(pushGitToken("ghs_old", "")).toBe("ghs_old");
  });
});

const claudeLines = [
  {
    type: "system",
    subtype: "init",
    session_id: "11111111-2222-3333-4444-555555555555",
    tools: ["Bash"],
  },
  {
    type: "assistant",
    session_id: "11111111-2222-3333-4444-555555555555",
    message: {
      content: [
        { type: "thinking", thinking: "Let me look." },
        { type: "text", text: "Listing files." },
        {
          type: "tool_use",
          id: "toolu_1",
          name: "Bash",
          input: { command: "ls -la", description: "List" },
        },
      ],
    },
  },
  {
    type: "user",
    message: {
      content: [
        {
          type: "tool_result",
          tool_use_id: "toolu_1",
          content: "README\nsrc",
          is_error: false,
        },
      ],
    },
  },
  {
    type: "assistant",
    message: {
      content: [
        {
          type: "tool_use",
          id: "toolu_2",
          name: "Read",
          input: { file_path: "src/a.ts", offset: 10, limit: 5 },
        },
      ],
    },
  },
  {
    type: "user",
    message: {
      content: [
        {
          type: "tool_result",
          tool_use_id: "toolu_2",
          content: [{ type: "text", text: "boom" }],
          is_error: true,
        },
      ],
    },
  },
  { type: "system", subtype: "api_retry", attempt: 1 },
  {
    type: "assistant",
    message: { content: [{ type: "text", text: "Hi, two files." }] },
  },
  {
    type: "result",
    subtype: "success",
    is_error: false,
    result: "Hi, two files.",
    session_id: "11111111-2222-3333-4444-555555555555",
    total_cost_usd: 0.0123,
  },
];

describe("claude stream-json parser", () => {
  test("maps events to items, captures session and cost", () => {
    const parser = createTurnParser("claude-code", "t1-");
    const text = `${claudeLines.map((line) => JSON.stringify(line)).join("\n")}\n`;
    // Arbitrary chunk boundaries, including mid-line.
    const items: SessionItem[] = [];
    for (let at = 0; at < text.length; at += 37) {
      items.push(...parser.feed(text.slice(at, at + 37)));
    }
    items.push(...parser.finish());
    expect(items).toEqual([
      { type: "thought", id: "t1-1", text: "Let me look." },
      {
        type: "message",
        id: "t1-2",
        authorId: "agent",
        text: "Listing files.",
      },
      { type: "tool-call", id: "t1-3", tool: "Bash", command: "ls -la" },
      { type: "tool-result", id: "t1-4", output: "README\nsrc" },
      {
        type: "tool-call",
        id: "t1-5",
        tool: "Read",
        command: "src/a.ts:10-15",
      },
      { type: "tool-result", id: "t1-6", output: "boom", exitCode: 1 },
      {
        type: "message",
        id: "t1-7",
        authorId: "agent",
        text: "Hi, two files.",
      },
    ]);
    expect(parser.summary()).toEqual({
      cliSessionId: "11111111-2222-3333-4444-555555555555",
      costUsd: 0.0123,
      finalText: "Hi, two files.",
      sawResult: true,
    });
  });

  test("an error result becomes the turn error", () => {
    const parser = createTurnParser("claude-code", "t2-");
    parser.feed(
      `${JSON.stringify({
        type: "result",
        is_error: true,
        result: "Failed to authenticate. API Error: 401",
        total_cost_usd: 0,
      })}`
    );
    parser.finish();
    expect(parser.summary().error).toBe(
      "Failed to authenticate. API Error: 401"
    );
  });

  test("ignores non-JSON noise", () => {
    const parser = createTurnParser("claude-code", "t-");
    expect(parser.feed("warning: something\n{not json}\n")).toEqual([]);
    expect(parser.summary().sawResult).toBe(false);
  });
});

describe("cursor stream-json parser", () => {
  test("tool calls, results and session id", () => {
    const parser = createTurnParser("cursor", "c-");
    const lines = [
      { type: "system", subtype: "init", session_id: "chat-1" },
      { type: "user", message: { content: [{ type: "text", text: "hi" }] } },
      {
        type: "tool_call",
        subtype: "started",
        call_id: "1",
        tool_call: { shellToolCall: { args: { command: "ls" } } },
      },
      {
        type: "tool_call",
        subtype: "completed",
        call_id: "1",
        tool_call: {
          shellToolCall: {
            args: { command: "ls" },
            result: { success: { stdout: "a\nb", exitCode: 0 } },
          },
        },
      },
      {
        type: "assistant",
        message: { content: [{ type: "text", text: "Done." }] },
      },
      { type: "result", subtype: "success", result: "Done.", is_error: false },
    ];
    const items = parser.feed(
      `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`
    );
    expect(items).toEqual([
      { type: "tool-call", id: "c-1", tool: "Shell", command: "ls" },
      { type: "tool-result", id: "c-2", output: "a\nb", exitCode: 0 },
      { type: "message", id: "c-3", authorId: "agent", text: "Done." },
    ]);
    expect(parser.summary().cliSessionId).toBe("chat-1");
    expect(parser.summary().finalText).toBe("Done.");
  });
});

describe("copilot plain text", () => {
  test("whole stdout becomes one message at the end", () => {
    const parser = createTurnParser("github-copilot", "p-");
    expect(parser.feed("Hello ")).toEqual([]);
    expect(parser.feed("world\n")).toEqual([]);
    expect(parser.finish()).toEqual([
      { type: "message", id: "p-1", authorId: "agent", text: "Hello world" },
    ]);
    expect(parser.summary().finalText).toBe("Hello world");
  });
});

describe("tool input labels", () => {
  test("common tools", () => {
    expect(describeToolInput("Edit", { file_path: "a.ts" })).toBe("a.ts");
    expect(describeToolInput("Grep", { pattern: "foo" })).toBe("foo");
    expect(describeToolInput("X", { a: 1 })).toBe('{"a":1}');
  });
});

describe("turn command", () => {
  test("claude: prompt on stdin, token env, sandbox flag, resume", () => {
    const spec = turnCommand({
      harnessId: "claude-code",
      prompt: "-starts with a dash",
      token: CLAUDE_TOKEN,
      model: "haiku",
      cliSessionId: "abc",
      repoEnv: {
        ANTHROPIC_API_KEY: "nope",
        HOME: "/evil",
        MY_SECRET: "keep",
      },
    });
    expect(spec.stdin).toBe("-starts with a dash");
    expect(spec.cmd).not.toContain("-starts with a dash");
    expect(spec.cmd).toContain("--dangerously-skip-permissions");
    expect(spec.cmd.join(" ")).toContain("--resume abc");
    expect(spec.cmd.join(" ")).toContain("--model haiku");
    expect(spec.cmd.join(" ")).toContain("-u ANTHROPIC_API_KEY");
    expect(spec.cmd.join(" ")).not.toContain("-u CLAUDE_CODE_OAUTH_TOKEN");
    expect(spec.env.CLAUDE_CODE_OAUTH_TOKEN).toBe(CLAUDE_TOKEN);
    expect(spec.env.IS_SANDBOX).toBe("1");
    expect(spec.env.HOME).toBe("/home/agent");
    expect(spec.env.MY_SECRET).toBe("keep");
    expect(spec.env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  test("copilot and cursor keep the prompt in one argv item", () => {
    const copilot = turnCommand({
      harnessId: "github-copilot",
      prompt: "-x",
      token: "t",
      cliSessionId: "uuid-1",
      repoEnv: {},
    });
    expect(copilot.cmd).toContain("--prompt=-x");
    expect(copilot.cmd).toContain("--session-id=uuid-1");
    expect(copilot.env.COPILOT_GITHUB_TOKEN).toBe("t");
    const cursor = turnCommand({
      harnessId: "cursor",
      prompt: "-x",
      token: "k",
      repoEnv: {},
    });
    expect(cursor.cmd.slice(-2)).toEqual(["--", "-x"]);
    expect(cursor.env.CURSOR_API_KEY).toBe("k");
  });
});

describe("turn command permission mode", () => {
  const base = { prompt: "do it", token: "t", repoEnv: {} } as const;

  test("claude: plan swaps the bypass flag for plan mode", () => {
    const plan = turnCommand({
      ...base,
      harnessId: "claude-code",
      permissionMode: "plan",
    });
    const joined = plan.cmd.join(" ");
    expect(plan.cmd).not.toContain("--dangerously-skip-permissions");
    expect(joined).toContain("--permission-mode plan");
    expect(joined).toContain("--permission-prompts none");
    // MCP pre-approvals come from mcpTurnSetup, never a fixed list here.
    expect(joined).not.toContain("--allowedTools");
    expect(joined).toContain("This turn runs in plan mode");
    expect(plan.env.IS_SANDBOX).toBe("1");
    expect(plan.stdin).toBe("do it");
    for (const permissionMode of [undefined, "bypassPermissions"] as const) {
      const bypass = turnCommand({
        ...base,
        harnessId: "claude-code",
        ...(permissionMode ? { permissionMode } : {}),
      });
      expect(bypass.cmd).toContain("--dangerously-skip-permissions");
      expect(bypass.cmd.join(" ")).not.toContain("--permission-mode");
      expect(bypass.cmd.join(" ")).not.toContain("plan mode");
    }
  });

  test("copilot: plan denies write and shell, prompt carries the note", () => {
    const plan = turnCommand({
      ...base,
      harnessId: "github-copilot",
      permissionMode: "plan",
    });
    expect(plan.cmd).toContain("--allow-all");
    expect(plan.cmd).toContain("--deny-tool=write");
    expect(plan.cmd).toContain("--deny-tool=shell");
    expect(
      plan.cmd.some((arg) => arg.startsWith("--prompt=This turn runs"))
    ).toBe(true);
    const bypass = turnCommand({ ...base, harnessId: "github-copilot" });
    expect(bypass.cmd.join(" ")).not.toContain("--deny-tool");
    expect(bypass.cmd).toContain("--prompt=do it");
  });

  test("cursor: plan drops --force and sets --mode plan", () => {
    const plan = turnCommand({
      ...base,
      harnessId: "cursor",
      permissionMode: "plan",
    });
    expect(plan.cmd).not.toContain("--force");
    expect(plan.cmd).toContain("--trust");
    expect(plan.cmd.join(" ")).toContain("--mode plan");
    expect(plan.cmd.at(-1)).toContain("This turn runs in plan mode");
    const bypass = turnCommand({ ...base, harnessId: "cursor" });
    expect(bypass.cmd).toContain("--force");
    expect(bypass.cmd).not.toContain("--mode");
    expect(bypass.cmd.at(-1)).toBe("do it");
  });
});

describe("items: clamping, batching, body size", () => {
  test("clamps per type and redacts secrets", () => {
    const output = cleanItem(
      { type: "tool-result", id: "1", output: `${"a".repeat(5000)}END` },
      []
    );
    expect(output.type === "tool-result" && output.output.length).toBe(
      MAX_TOOL_OUTPUT
    );
    expect(output.type === "tool-result" && output.output.endsWith("END")).toBe(
      true
    );
    const message = cleanItem(
      {
        type: "message",
        id: "2",
        authorId: "agent",
        text: `START ${GIT_TOKEN} ${"b".repeat(9000)}`,
      },
      [GIT_TOKEN]
    );
    expect(message.type === "message" && message.text.length).toBe(
      MAX_MESSAGE_TEXT
    );
    expect(message.type === "message" && message.text).not.toContain(GIT_TOKEN);
    expect(message.type === "message" && message.text.startsWith("START")).toBe(
      true
    );
  });

  const bigItems = (n: number): SessionItem[] =>
    Array.from({ length: n }, (_, index) =>
      cleanItem(
        { type: "tool-result", id: `i${index}`, output: "é".repeat(5000) },
        []
      )
    );

  test("chunks stay under 50 items and the byte cap", () => {
    const chunks = chunkItems(bigItems(120));
    expect(chunks.flat()).toHaveLength(120);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(50);
      const body: RunCallback = {
        kind: "run",
        organizationId: "org_1",
        userId: "user-1",
        sessionId: "sess1",
        cliSessionId: "11111111-2222-3333-4444-555555555555",
        event: "items",
        items: chunk,
      };
      expect(jsonBytes(body)).toBeLessThan(64 * 1024);
    }
  });

  test("batcher sends at 50 items, then on the timer, in order", async () => {
    const sent: string[][] = [];
    const batcher = createItemBatcher({
      intervalMs: 20,
      send: async (chunk) => {
        await Promise.resolve();
        sent.push(chunk.map((item) => item.id));
      },
    });
    const items = Array.from({ length: 53 }, (_, index) => ({
      type: "thought" as const,
      id: String(index),
      text: "x",
    }));
    batcher.add(items.slice(0, 50));
    await batcher.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toHaveLength(50);
    batcher.add(items.slice(50));
    expect(sent).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(sent).toEqual([sent[0] ?? [], ["50", "51", "52"]]);
    await batcher.flush();
    expect(sent).toHaveLength(2);
  });

  test("fitRunCallback trims the result text", () => {
    const payload: RunCallback = {
      kind: "run",
      organizationId: "o",
      userId: "u",
      sessionId: "s",
      event: "turn-finished",
      result: { text: "x".repeat(100_000), pushed: false },
    };
    const fitted = fitRunCallback(payload, 10_000);
    expect(jsonBytes(fitted)).toBeLessThanOrEqual(10_000);
    expect(fitted.result?.pushed).toBe(false);
  });
});

describe("git after a turn", () => {
  test("parses commit output", () => {
    const sha = "a".repeat(40);
    expect(
      parseCommitOutput(
        `remote=no\nhead=${sha}\npush=yes\nstat= 3 files changed, 10 insertions(+), 2 deletions(-)\n`
      )
    ).toEqual({
      head: sha,
      needsPush: true,
      remoteExists: false,
      skippedFiles: 0,
      filesChanged: 3,
      additions: 10,
      deletions: 2,
    });
    expect(parseCommitOutput("remote=yes\nhead=x\npush=no\nstat=\n")).toEqual({
      needsPush: false,
      remoteExists: true,
      skippedFiles: 0,
      filesChanged: 0,
      additions: 0,
      deletions: 0,
    });
    expect(
      parseCommitOutput("stat= 1 file changed, 1 insertion(+)").filesChanged
    ).toBe(1);
  });

  test("reports the turn's own commits and diff when its start is known", () => {
    const head = "b".repeat(40);
    const older = "c".repeat(40);
    const parsed = parseCommitOutput(
      [
        "remote=yes",
        `head=${head}`,
        "push=yes",
        "stat= 3 files changed, 52 insertions(+)",
        "turnbase=yes",
        "turnstat= 1 file changed, 1 insertion(+)",
        `commit=${head} docs(utils): document truncate = clamp`,
        `commit=${older} wip`,
        "commit=nope not a sha",
      ].join("\n")
    );
    expect(parsed.turn).toEqual({
      filesChanged: 1,
      additions: 1,
      deletions: 0,
      commits: [
        { sha: head, subject: "docs(utils): document truncate = clamp" },
        { sha: older, subject: "wip" },
      ],
    });
    // A re-run with no new commits: the turn is empty, the branch isn't.
    const rerun = parseCommitOutput(
      `remote=yes\nhead=${head}\npush=no\nstat= 3 files changed, 52 insertions(+)\nturnbase=yes\nturnstat=\n`
    );
    expect(rerun.filesChanged).toBe(3);
    expect(rerun.turn).toEqual({
      filesChanged: 0,
      additions: 0,
      deletions: 0,
      commits: [],
    });
    expect(parseHead(`${head}\n`)).toBe(head);
    expect(parseHead("fatal: not a git repository")).toBeUndefined();
  });

  test("the commit script passes the turn's start as $4", () => {
    const cmd = commitCommand(
      {
        fullName: "acme/shop",
        cloneUrl: "https://github.com/acme/shop.git",
        branch: "main",
        workBranch: "handoff/hnd-1-fixer",
      },
      "msg",
      "d".repeat(40)
    );
    expect(cmd.slice(-5)).toEqual([
      "commit",
      "main",
      "handoff/hnd-1-fixer",
      "msg",
      "d".repeat(40),
    ]);
    expect(cmd[2]).toContain(
      'git log -n 20 --format="commit=%H %s" "$4..HEAD"'
    );
  });

  test("the commit leaves out large files only and counts them", () => {
    const cmd = commitCommand(
      {
        fullName: "acme/shop",
        cloneUrl: "https://github.com/acme/shop.git",
        branch: "main",
        workBranch: "handoff/hnd-1-fixer",
      },
      "msg"
    );
    expect(cmd[2]).toContain("-gt 5242880");
    expect(cmd[2]).not.toContain("*.log");
    expect(cmd[2]).not.toContain("*.dump");
    expect(cmd[2]).toContain('echo "skipped=$skipped"');
    expect(
      parseCommitOutput(
        `remote=yes\nhead=${"a".repeat(40)}\npush=yes\nskipped=3\nstat=\n`
      ).skippedFiles
    ).toBe(3);
  });

  test("a read-only turn's discard script never commits or pushes", () => {
    const cmd = discardCommand("d".repeat(40));
    expect(cmd.slice(-2)).toEqual(["discard", "d".repeat(40)]);
    expect(cmd[2]).toContain("git reset -q --hard HEAD");
    expect(cmd[2]).toContain("git clean -q -f -d");
    expect(cmd[2]).not.toContain("git commit");
    expect(cmd[2]).not.toContain("git push");
    expect(cmd[2]).not.toContain("git add");
    expect(discardCommand().at(-1)).toBe("");
    expect(parseDiscardOutput("dirty=yes\ncommits=0\n")).toEqual({
      dirty: true,
      commits: 0,
    });
    expect(parseDiscardOutput("dirty=no\ncommits=2\n")).toEqual({
      dirty: false,
      commits: 2,
    });
    expect(parseDiscardOutput("")).toEqual({ dirty: false, commits: 0 });
  });

  test("commit message from the prompt", () => {
    expect(commitMessage("\n  Fix the login bug\nmore", 2)).toBe(
      "Fix the login bug\n\nHandoff agent, turn 2."
    );
    expect(commitMessage("", 1)).toBe("Uncommitted changes from turn 1");
    expect(commitMessage("y".repeat(200), 1).split("\n")[0]).toHaveLength(72);
  });
});

describe("turn cost", () => {
  test("a resumed Claude turn costs the difference from the last total", () => {
    // First turn: the CLI's total is the turn's cost.
    expect(turnCostUsd(0.42, undefined)).toBe(0.42);
    // Resumed: total_cost_usd continues from the transcript's saved total.
    expect(turnCostUsd(0.5, 0.42)).toBeCloseTo(0.08);
    // A total below the last one: the CLI started counting afresh.
    expect(turnCostUsd(0.1, 0.42)).toBe(0.1);
    expect(turnCostUsd(undefined, 0.42)).toBeUndefined();
  });
});

describe("CLI error output", () => {
  test("keeps the start and the end of long output", () => {
    const output = `Cannot use this model: gpt-6.2-sol. Available models: ${"model-a, ".repeat(400)}model-z`;
    const kept = headAndTail(output, 2000);
    expect(kept.length).toBeLessThanOrEqual(2000);
    expect(kept.startsWith("Cannot use this model: gpt-6.2-sol")).toBe(true);
    expect(kept.endsWith("model-z")).toBe(true);
    expect(headAndTail("short", 2000)).toBe("short");
  });
});

describe("turn-end instructions", () => {
  test("the system prompt asks for report_result, with the plain-note fallback", () => {
    expect(RUN_SYSTEM_PROMPT).toContain(
      "End every turn by calling the handoff report_result tool with a ≤200-char summary that leads with the result. Don't write a summary in plain text."
    );
    expect(RUN_SYSTEM_PROMPT).toContain(
      "Only if the handoff tools aren't available"
    );
  });
});

describe("push retries", () => {
  test("the commit script only commits staged changes, never an empty commit", () => {
    const cmd = commitCommand(
      {
        fullName: "acme/shop",
        cloneUrl: "https://github.com/acme/shop.git",
        branch: "main",
        workBranch: "handoff/hnd-1-fixer",
      },
      "msg"
    );
    expect(cmd[2]).toContain("if ! git diff --cached --quiet; then");
    expect(cmd[2]).not.toContain("--allow-empty");
  });

  test("the system prompt forbids empty commits and says retries need none", () => {
    expect(RUN_SYSTEM_PROMPT).toContain("never create empty commits");
    expect(RUN_SYSTEM_PROMPT).toContain("re-pushes unpushed commits");
  });
});

describe("suspend and resume", () => {
  const ref = {
    organizationId: "org_1",
    userId: "user-1",
    sessionId: "sess1",
    runnerName: "session:sess1",
  };

  test("suspend and resume bodies use the session's runner", () => {
    expect(parseRunSuspend(ref).ok).toBe(true);
    expect(parseRunSuspend({ ...ref, runnerName: "session:other" }).ok).toBe(
      false
    );
    expect(parseRunResume(ref).ok).toBe(true);
    const fresh = parseRunResume({ ...ref, gitToken: GIT_TOKEN });
    expect(fresh.ok && fresh.value.gitToken).toBe(GIT_TOKEN);
    expect(parseRunResume({ ...ref, gitToken: "a b" }).ok).toBe(false);
  });

  test("one snapshot key per session, under the org", () => {
    expect(sessionSnapshotKey(ref)).toBe(
      "session-snapshots/v1/org_1/sess1.tar.zst"
    );
  });

  test("only Claude Code transcripts are kept, by a safe id", () => {
    const cmd = transcriptPathsCommand("claude-code", "abc-123");
    expect(cmd?.at(-1)).toBe("abc-123");
    expect(cmd?.join(" ")).not.toContain("credentials");
    expect(transcriptPathsCommand("claude-code", undefined)).toBeUndefined();
    expect(transcriptPathsCommand("claude-code", "../x")).toBeUndefined();
    expect(transcriptPathsCommand("cursor", "abc-123")).toBeUndefined();
  });

  test("transcript paths stay inside .claude/projects", () => {
    expect(
      parseTranscriptPaths(
        [
          ".claude/projects/-home-agent-work/abc-123.jsonl",
          ".claude/projects/-home-agent-work/abc-123",
          ".claude/.credentials.json",
          ".claude/projects/../x/abc.jsonl",
          "",
        ].join("\n")
      )
    ).toEqual([
      ".claude/projects/-home-agent-work/abc-123.jsonl",
      ".claude/projects/-home-agent-work/abc-123",
    ]);
  });

  test("the snapshot tars the work tree plus the transcript args", () => {
    const cmd = sessionSnapshotCommand([
      ".claude/projects/-home-agent-work/abc-123.jsonl",
    ]);
    expect(cmd.slice(0, 2)).toEqual(["sh", "-c"]);
    expect(cmd[2]).toContain("for d in work .cache");
    expect(cmd.slice(3)).toEqual([
      "snapshot",
      ".claude/projects/-home-agent-work/abc-123.jsonl",
    ]);
  });
});

describe("queue after a suspend", () => {
  const cut = { prompt: "Fix the bug", recorded: true };

  test("no cut turn: the queue stays", () => {
    expect(
      queueAfterSuspend({
        harnessId: "claude-code",
        queue: ["next"],
        transcriptsSaved: true,
      })
    ).toEqual(["next"]);
  });

  test("a turn the saved Claude transcript holds isn't re-run", () => {
    expect(
      queueAfterSuspend({
        harnessId: "claude-code",
        inFlight: cut,
        queue: ["next"],
        transcriptsSaved: true,
      })
    ).toEqual(["next"]);
  });

  test("cut before the CLI took it, without a transcript, or on another harness: re-queued first", () => {
    const requeued = ["Fix the bug", "next"];
    expect(
      queueAfterSuspend({
        harnessId: "claude-code",
        inFlight: { ...cut, recorded: false },
        queue: ["next"],
        transcriptsSaved: true,
      })
    ).toEqual(requeued);
    expect(
      queueAfterSuspend({
        harnessId: "claude-code",
        inFlight: cut,
        queue: ["next"],
        transcriptsSaved: false,
      })
    ).toEqual(requeued);
    expect(
      queueAfterSuspend({
        harnessId: "cursor",
        inFlight: cut,
        queue: ["next"],
        transcriptsSaved: true,
      })
    ).toEqual(requeued);
  });
});

describe("checkout", () => {
  const repo = {
    fullName: "acme/shop",
    cloneUrl: "https://github.com/acme/shop.git",
    branch: "main",
    workBranch: "handoff/hnd-1-fixer",
  };

  test("without a startRef the new branch starts from the base", () => {
    const cmd = checkoutCommand(repo);
    expect(cmd.slice(3)).toEqual([
      "checkout",
      "main",
      "handoff/hnd-1-fixer",
      "",
      "",
    ]);
    // Local commits the remote lacks are kept, not reset away.
    expect(cmd[2]).toContain('git checkout -q "$2"');
    expect(cmd[2]).toContain('--not "$start"');
    expect(cmd[2]).not.toContain("hnd-1");
  });

  test("a startRef is fetched to its tracking ref and used when new", () => {
    expect(
      checkoutCommand({ ...repo, startRef: "handoff/hnd-1-lead" }).slice(-2)
    ).toEqual([
      "refs/heads/handoff/hnd-1-lead",
      "refs/remotes/origin/handoff/hnd-1-lead",
    ]);
    expect(
      checkoutCommand({ ...repo, startRef: "refs/pull/84/head" }).slice(-2)
    ).toEqual(["refs/pull/84/head", "refs/remotes/origin/pr/84"]);
    // Unsupported refs fall back to the base.
    expect(
      checkoutCommand({ ...repo, startRef: "refs/tags/v1" }).slice(-2)
    ).toEqual(["", ""]);
  });

  test("tracking refs", () => {
    expect(trackingRefspec("refs/pull/*/head")).toEqual({
      src: "refs/pull/*/head",
      dst: "refs/remotes/origin/pr/*",
    });
    expect(trackingRefspec("refs/heads/handoff/hnd-12-*")).toEqual({
      src: "refs/heads/handoff/hnd-12-*",
      dst: "refs/remotes/origin/handoff/hnd-12-*",
    });
    expect(trackingRefspec("main")).toEqual({
      src: "refs/heads/main",
      dst: "refs/remotes/origin/main",
    });
    expect(trackingRefspec("refs/heads/")).toBeUndefined();
    expect(trackingRefspec("refs/pull/x/head")).toBeUndefined();
  });
});

describe("git sync prompt line", () => {
  const repo = { branch: "main", workBranch: "handoff/hnd-12-fixer" };
  const quiet: SyncState = {
    baseFetched: true,
    workFetchFailed: false,
    mergeBase: "ok",
    behind: 0,
    fetched: [],
    missing: [],
  };

  test("empty when nothing happened and nothing extra was fetched", () => {
    expect(syncPromptLine({ repo, announceBehind: true })).toBe("");
    expect(
      syncPromptLine({
        repo,
        announceBehind: true,
        sync: quiet,
        reconcile: { state: "ahead", rewritten: false, conflicts: [] },
      })
    ).toBe("");
    // Behind, but already told about this base head.
    expect(
      syncPromptLine({
        repo,
        announceBehind: false,
        sync: { ...quiet, behind: 4 },
      })
    ).toBe("");
  });

  test("the base moved and extra refs are available", () => {
    expect(
      syncPromptLine({
        repo,
        announceBehind: true,
        sync: {
          ...quiet,
          behind: 12,
          fetched: ["origin/handoff/hnd-12-reviewer", "origin/pr/84"],
        },
      })
    ).toBe(
      "Git sync: `origin/main` has 12 new commits since your branch's merge base. Available: `origin/handoff/hnd-12-reviewer`, `origin/pr/84`. To take in main, run `git merge origin/main` (never rebase)."
    );
  });

  test("fetch failures are named", () => {
    expect(
      syncPromptLine({
        repo,
        announceBehind: false,
        sync: { ...quiet, baseFetched: false, missing: ["refs/pull/9/head"] },
      })
    ).toBe(
      "Git sync: Could not fetch `origin/main`; it may be stale. Could not fetch: `refs/pull/9/head`."
    );
  });

  test("remote commits taken in, or a conflict", () => {
    for (const state of ["merged", "fast-forwarded"] as const) {
      expect(
        syncPromptLine({
          repo,
          announceBehind: false,
          reconcile: { state, rewritten: false, conflicts: [] },
        })
      ).toBe(
        "Git sync: Your branch now includes commits pushed to it from outside."
      );
    }
    expect(
      syncPromptLine({
        repo,
        announceBehind: false,
        reconcile: { state: "diverged", rewritten: false, conflicts: ["a.ts"] },
      })
    ).toBe(
      "Git sync: `origin/handoff/hnd-12-fixer` has commits that conflict with yours (a.ts); run `git merge origin/handoff/hnd-12-fixer`, resolve the conflicts and commit (never rebase)."
    );
  });

  test("the last push failed or converted a rebase", () => {
    expect(
      syncPromptLine({
        repo,
        announceBehind: false,
        previous: { pushFailed: "protected" },
      })
    ).toBe(
      "Git sync: Your last turn's commits were not pushed: the branch is protected on GitHub."
    );
    const rewritten =
      "Git sync: Your rebase was converted to a merge so it could be pushed. Never rebase, amend or force-push here.";
    expect(
      syncPromptLine({
        repo,
        announceBehind: false,
        previous: { rewritten: true },
      })
    ).toBe(rewritten);
    // Said once even when this sync converted one too.
    expect(
      syncPromptLine({
        repo,
        announceBehind: false,
        previous: { rewritten: true },
        reconcile: { state: "merged", rewritten: true, conflicts: [] },
      })
    ).toBe(rewritten);
    // A diverged push that still conflicts: the conflict line alone.
    const line = syncPromptLine({
      repo,
      announceBehind: false,
      previous: { pushFailed: "diverged" },
      reconcile: { state: "diverged", rewritten: false, conflicts: [] },
    });
    expect(line).not.toContain("not pushed");
    expect(line).toContain("conflict with yours");
  });
});

describe("run capabilities", () => {
  test("advertises plan mode, so Convex can fail closed without it", () => {
    expect([...RUN_CAPABILITIES.permissionModes]).toEqual([
      "plan",
      "bypassPermissions",
    ]);
  });

  test("advertises the pre-turn git sync", () => {
    expect(RUN_CAPABILITIES.features).toContain("sync");
  });
});

describe("run callback delivery", () => {
  const response = (status: number): Response =>
    new Response(JSON.stringify({ ok: status === 200 }), { status });

  test.each([
    [200, "ack"],
    [404, "drop"],
    [400, "drop"],
    [413, "drop"],
    [401, "retry"],
    [429, "retry"],
    [500, "retry"],
    [503, "retry"],
  ] as const)("HTTP %i is %s", async (status, outcome) => {
    expect(callbackOutcome(status)).toBe(outcome);
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() =>
      Promise.resolve(response(status))) as unknown as typeof fetch;
    try {
      expect(
        await sendRunCallback(
          { siteUrl: "https://convex.test", secret: "s" },
          { kind: "run" }
        )
      ).toBe(outcome);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("a timeout or a network error is retried", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() =>
      Promise.reject(
        new DOMException("timed out", "TimeoutError")
      )) as unknown as typeof fetch;
    try {
      expect(
        await sendRunCallback(
          { siteUrl: "https://convex.test", secret: "s" },
          { kind: "run" }
        )
      ).toBe("retry");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("fitRunCallback keeps seq and turn when it trims", () => {
    const fitted = fitRunCallback(
      {
        kind: "run",
        organizationId: "o",
        userId: "u",
        sessionId: "s",
        event: "turn-finished",
        seq: 41,
        turn: 7,
        result: { text: "x".repeat(100_000), pushed: false },
      },
      10_000
    );
    expect(jsonBytes(fitted)).toBeLessThanOrEqual(10_000);
    expect(fitted.seq).toBe(41);
    expect(fitted.turn).toBe(7);
  });

  test("terminal events are the lifecycle ones", () => {
    expect(isTerminalRunEvent("turn-finished")).toBe(true);
    expect(isTerminalRunEvent("failed")).toBe(true);
    expect(isTerminalRunEvent("remote-control-ended")).toBe(true);
    expect(isTerminalRunEvent("items")).toBe(false);
    expect(isTerminalRunEvent("started")).toBe(false);
  });
});

// --- RunSession over an in-memory Durable Object ------------------------------

const OWNER = { organizationId: "org_1", userId: "user-1" };
const SESSION_REF = {
  ...OWNER,
  sessionId: "sess1",
  runnerName: sessionRunnerName("sess1"),
};

interface FakeObject {
  alarm: number | null;
  ctx: DurableObjectState;
  kv: Map<string, unknown>;
}

const fakeObject = (): FakeObject => {
  const kv = new Map<string, unknown>();
  const object: FakeObject = { kv, alarm: null, ctx: {} as DurableObjectState };
  const storage = {
    kv: {
      get: (key: string) => kv.get(key),
      put: (key: string, value: unknown) => {
        kv.set(key, structuredClone(value));
      },
      delete: (key: string) => kv.delete(key),
      list: ({ prefix }: { prefix: string }) =>
        [...kv.entries()]
          .filter(([key]) => key.startsWith(prefix))
          .sort(([a], [b]) => (a < b ? -1 : 1)),
    },
    getAlarm: () => Promise.resolve(object.alarm),
    setAlarm: (at: number) => {
      object.alarm = at;
      return Promise.resolve();
    },
    deleteAlarm: () => {
      object.alarm = null;
      return Promise.resolve();
    },
  };
  object.ctx = {
    storage,
    waitUntil: () => undefined,
  } as unknown as DurableObjectState;
  return object;
};

const ENV = {
  CONVEX_SITE_URL: "https://convex.test",
  SERVICE_SECRET: "secret",
} as unknown as Env;

const seedSession = (
  object: FakeObject,
  overrides: Record<string, unknown> = {}
): void => {
  object.kv.set("session", {
    ...OWNER,
    sessionId: "sess1",
    harnessId: "claude-code",
    repo: {},
    instance: "standard",
    sealed: {},
    queue: [],
    status: "idle",
    ready: true,
    startedNotified: true,
    turns: 2,
    lastActivityAt: 1000,
    ...overrides,
  });
};

/** Records every callback body the session sends; answers `status`. */
const captureFetch = (status = 200) => {
  const bodies: RunCallback[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((_url: URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as RunCallback);
    return Promise.resolve(new Response("{}", { status }));
  }) as unknown as typeof fetch;
  const restore = (): void => {
    globalThis.fetch = realFetch;
  };
  return { bodies, restore };
};

const tickMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("run session status", () => {
  test("an unknown session does not exist", async () => {
    const session = new RunSession(fakeObject().ctx, ENV);
    expect(await session.status(SESSION_REF)).toEqual({
      ok: true,
      value: { exists: false },
    });
  });

  test.each(["idle", "running", "stopped"] as const)(
    "reports a %s session",
    async (status) => {
      const object = fakeObject();
      seedSession(object, {
        status,
        queue: ["next"],
        ...(status === "running"
          ? { inFlight: { prompt: "p", recorded: true } }
          : {}),
      });
      const session = new RunSession(object.ctx, ENV);
      const reply = await session.status(SESSION_REF);
      expect(reply).toEqual({
        ok: true,
        value: {
          exists: true,
          status,
          turns: 2,
          queueLength: 1,
          inFlight: status === "running",
          active: false,
          lastActivityAt: 1000,
          outbox: { pending: 0, lastSeq: 0 },
        },
      });
    }
  );

  test("another identity's session answers 404", async () => {
    const object = fakeObject();
    seedSession(object);
    const session = new RunSession(object.ctx, ENV);
    const reply = await session.status({ ...SESSION_REF, userId: "user-2" });
    expect(reply.ok).toBe(false);
    expect(reply.ok ? 0 : reply.status).toBe(404);
  });

  test("pending callbacks, flush and the last terminal event", async () => {
    const object = fakeObject();
    seedSession(object, { status: "suspended" });
    const down = captureFetch(503);
    try {
      const session = new RunSession(object.ctx, ENV);
      // A resume posts `resumed` (terminal); Convex is down.
      await session.resume(SESSION_REF).catch(() => undefined);
      await tickMicrotasks();
      const pending = await session.status(SESSION_REF);
      if (!(pending.ok && pending.value.exists)) {
        throw new Error("expected a session");
      }
      expect(pending.value.outbox.pending).toBeGreaterThan(0);
      expect(pending.value.lastTerminal?.event).toBe("resumed");
      expect(pending.value.lastTerminal?.seq).toBe(1);
      expect(pending.value.lastTerminal?.turn).toBe(2);
      // The alarm stays armed for the retry.
      expect(object.alarm).not.toBeNull();
    } finally {
      down.restore();
    }
    const up = captureFetch(200);
    try {
      const session = new RunSession(object.ctx, ENV);
      const flushed = await session.status({ ...SESSION_REF, flush: true });
      if (!(flushed.ok && flushed.value.exists)) {
        throw new Error("expected a session");
      }
      expect(flushed.value.outbox.pending).toBe(0);
      expect(up.bodies[0]?.event).toBe("resumed");
      expect(up.bodies[0]?.seq).toBe(1);
      // Kept after delivery so Convex can re-apply it.
      expect(flushed.value.lastTerminal?.seq).toBe(1);
    } finally {
      up.restore();
    }
  });
});

describe("to-do lists ahead of their callbacks", () => {
  type Post = (state: unknown, body: Record<string, unknown>) => void;
  const postOf = (session: RunSession): Post => {
    const post = Reflect.get(session, "post") as Post;
    return post.bind(session);
  };
  const todos = [{ id: "1", title: "Fix it", status: "in_progress" }];

  /** Holds every callback until `release`, recording the bodies. */
  const holdFetch = ({ todosStatus = 200 } = {}) => {
    const bodies: Record<string, unknown>[] = [];
    const waiting: (() => void)[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = ((_url: URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      const reply = () => new Response("{}", { status: 200 });
      if (body.kind === "run-todos") {
        return Promise.resolve(new Response("{}", { status: todosStatus }));
      }
      return new Promise<Response>((resolve) => {
        waiting.push(() => resolve(reply()));
      });
    }) as unknown as typeof fetch;
    const release = async () => {
      while (waiting.length > 0) {
        waiting.shift()?.();
        // biome-ignore lint/performance/noAwaitInLoops: one delivery at a time, like the outbox.
        await tickMicrotasks();
      }
    };
    const restore = (): void => {
      globalThis.fetch = realFetch;
    };
    return { bodies, release, restore };
  };

  test("a list behind a slow callback goes ahead; its callback follows without it", async () => {
    const object = fakeObject();
    seedSession(object, { status: "running" });
    const held = holdFetch();
    try {
      const session = new RunSession(object.ctx, ENV);
      const state = object.kv.get("session");
      const post = postOf(session);
      post(state, { event: "started" });
      post(state, { event: "items", items: [], todos });
      await tickMicrotasks();
      expect(held.bodies.map((body) => [body.kind, body.seq])).toEqual([
        ["run", 1],
        ["run-todos", 2],
      ]);
      expect(held.bodies[1]).toEqual({
        kind: "run-todos",
        organizationId: OWNER.organizationId,
        userId: OWNER.userId,
        sessionId: "sess1",
        seq: 2,
        turn: 2,
        todos,
      });
      await held.release();
      expect(held.bodies.map((body) => [body.kind, body.seq])).toEqual([
        ["run", 1],
        ["run-todos", 2],
        ["run", 2],
      ]);
      // Convex has the list already: the callback doesn't write it again.
      expect(held.bodies[2]?.todos).toBeUndefined();
    } finally {
      held.restore();
    }
  });

  test("a list never goes ahead while a callback carrying one is out", async () => {
    const object = fakeObject();
    seedSession(object, { status: "running" });
    const held = holdFetch();
    try {
      const session = new RunSession(object.ctx, ENV);
      const state = object.kv.get("session");
      const post = postOf(session);
      post(state, { event: "items", items: [], todos });
      await tickMicrotasks();
      const later = [{ id: "1", title: "Fix it", status: "done" }];
      post(state, { event: "items", items: [], todos: later });
      post(state, { event: "items", items: [], todos: later });
      await tickMicrotasks();
      // Only the first callback is out: its list is being written.
      expect(held.bodies.map((body) => [body.kind, body.seq])).toEqual([
        ["run", 1],
      ]);
      await held.release();
      // Then one list ahead (the newest), and the callbacks without it.
      expect(held.bodies.map((body) => [body.kind, body.seq])).toEqual([
        ["run", 1],
        ["run-todos", 3],
        ["run", 2],
        ["run", 3],
      ]);
      expect(held.bodies[2]?.todos).toBeUndefined();
      expect(held.bodies[3]?.todos).toBeUndefined();
    } finally {
      held.restore();
    }
  });

  test("a list sent ahead that fails still comes with its callback", async () => {
    const object = fakeObject();
    seedSession(object, { status: "running" });
    const held = holdFetch({ todosStatus: 500 });
    try {
      const session = new RunSession(object.ctx, ENV);
      const state = object.kv.get("session");
      const post = postOf(session);
      post(state, { event: "started" });
      post(state, { event: "items", items: [], todos });
      await tickMicrotasks();
      await held.release();
      expect(held.bodies.map((body) => [body.kind, body.seq])).toEqual([
        ["run", 1],
        ["run-todos", 2],
        ["run", 2],
      ]);
      expect(held.bodies[2]?.todos).toEqual(todos);
    } finally {
      held.restore();
    }
  });

  test("nothing ahead: the list rides on its callback only", async () => {
    const object = fakeObject();
    seedSession(object, { status: "running" });
    const held = holdFetch();
    try {
      const session = new RunSession(object.ctx, ENV);
      postOf(session)(object.kv.get("session"), {
        event: "items",
        items: [],
        todos,
      });
      await tickMicrotasks();
      await held.release();
      expect(held.bodies.map((body) => body.kind)).toEqual(["run"]);
    } finally {
      held.restore();
    }
  });
});

describe("run session heartbeat", () => {
  const T0 = 1_800_000_000_000;

  const markActive = (session: RunSession, beatAt: number): void => {
    const inner = session as unknown as {
      active?: { controller: AbortController; promise: Promise<void> };
      beatAt: number;
    };
    inner.active = {
      controller: new AbortController(),
      promise: Promise.resolve(),
    };
    inner.beatAt = beatAt;
  };

  afterEach(() => {
    setSystemTime();
  });

  test("an empty items batch every fifth tick while a turn runs", async () => {
    const object = fakeObject();
    seedSession(object, {
      status: "running",
      inFlight: { prompt: "p", recorded: true },
    });
    const capture = captureFetch();
    try {
      const session = new RunSession(object.ctx, ENV);
      markActive(session, T0);
      const beats: number[] = [];
      for (let tick = 1; tick <= 10; tick += 1) {
        setSystemTime(new Date(T0 + tick * 60_000));
        const before = capture.bodies.length;
        // biome-ignore lint/performance/noAwaitInLoops: alarms fire one by one
        await session.alarm();
        await tickMicrotasks();
        if (capture.bodies.length > before) {
          beats.push(tick);
        }
      }
      expect(beats).toEqual([5, 10]);
      expect(capture.bodies.map((body) => [body.event, body.items])).toEqual([
        ["items", []],
        ["items", []],
      ]);
      expect(capture.bodies.map((body) => body.seq)).toEqual([1, 2]);
    } finally {
      capture.restore();
    }
  });

  test("no heartbeat when no turn runs", async () => {
    const object = fakeObject();
    seedSession(object, { status: "idle", lastActivityAt: T0 });
    const capture = captureFetch();
    try {
      const session = new RunSession(object.ctx, ENV);
      markActive(session, T0); // A warm-up drain, not a turn.
      for (let tick = 1; tick <= 6; tick += 1) {
        setSystemTime(new Date(T0 + tick * 60_000));
        // biome-ignore lint/performance/noAwaitInLoops: alarms fire one by one
        await session.alarm();
      }
      await tickMicrotasks();
      expect(capture.bodies).toEqual([]);
    } finally {
      capture.restore();
    }
  });
});

describe("run session message ids", () => {
  test("the same messageId twice is queued once", async () => {
    const object = fakeObject();
    // Suspending: the message is queued without starting a turn.
    seedSession(object, { status: "suspending", queue: [] });
    const session = new RunSession(object.ctx, ENV);
    const input = { ...SESSION_REF, text: "do it", messageId: "m-1" };
    const first = await session.message(input);
    const second = await session.message(input);
    expect(first).toEqual({ ok: true, value: { queued: 1 } });
    expect(second).toEqual({
      ok: true,
      value: { queued: 1, duplicate: true },
    });
    const other = await session.message({ ...input, messageId: "m-2" });
    expect(other).toEqual({ ok: true, value: { queued: 2 } });
    const state = object.kv.get("session") as {
      queue: string[];
      seenMessageIds: string[];
    };
    expect(state.queue).toEqual(["do it", "do it"]);
    expect(state.seenMessageIds).toEqual(["m-1", "m-2"]);
  });

  test("only the last 20 ids are kept", async () => {
    const object = fakeObject();
    seedSession(object, { status: "suspending", queue: [] });
    const session = new RunSession(object.ctx, ENV);
    for (let n = 0; n < 25; n += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: queued in order
      await session.message({ ...SESSION_REF, text: "t", messageId: `m-${n}` });
    }
    const state = object.kv.get("session") as { seenMessageIds: string[] };
    expect(state.seenMessageIds).toHaveLength(20);
    expect(state.seenMessageIds[0]).toBe("m-5");
  });

  test("advertises the outbox, status and message ids", () => {
    expect(RUN_CAPABILITIES.features).toEqual(
      expect.arrayContaining(["sync", "outbox", "status", "message-id"])
    );
  });
});

describe("turns lost to a runtime restart", () => {
  test("a prompt the CLI took continues; one it never got runs again", () => {
    expect(
      queueAfterInterruption({ prompt: "fix it", recorded: true }, ["next"])
    ).toEqual([RECOVERY_PROMPT, "next"]);
    expect(
      queueAfterInterruption({ prompt: "fix it", recorded: false }, ["next"])
    ).toEqual(["fix it", "next"]);
    expect(queueAfterInterruption(undefined, [])).toEqual([RECOVERY_PROMPT]);
  });

  test("a turn a person's yes started keeps the yes when it continues", () => {
    const yes = `Dana said yes to: "post it". Go ahead. ${PERSON_APPROVED_MARK}`;
    const [next] = queueAfterInterruption({ prompt: yes, recorded: true }, []);
    expect(next?.startsWith(RECOVERY_PROMPT)).toBe(true);
    expect(browserAccessOf({ lookOnly: false, prompt: next ?? "" })).toBe(
      "approved"
    );
    // Not started yet: the yes itself runs again, mark and all.
    expect(
      queueAfterInterruption({ prompt: yes, recorded: false }, [])
    ).toEqual([yes]);
    // A continued turn nobody approved still asks.
    const [plain] = queueAfterInterruption(
      { prompt: "fix it", recorded: true },
      []
    );
    expect(browserAccessOf({ lookOnly: false, prompt: plain ?? "" })).toBe(
      "act"
    );
  });

  const waitFor = async (check: () => boolean): Promise<void> => {
    for (let n = 0; n < 100 && !check(); n += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: polling a background drain
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };

  test("the alarm continues a lost turn instead of failing the session", async () => {
    const object = fakeObject();
    seedSession(object, {
      status: "running",
      ready: false,
      inFlight: { prompt: "fix it", recorded: true },
    });
    const capture = captureFetch();
    try {
      const session = new RunSession(object.ctx, ENV);
      await session.alarm();
      // A new turn started from the recovery prompt (it then fails here:
      // there is no container in this test).
      await waitFor(() => capture.bodies.some((b) => b.event === "failed"));
      const state = object.kv.get("session") as { turns: number };
      expect(state.turns).toBe(3);
      const errors = capture.bodies
        .filter((body) => body.event === "failed")
        .map((body) => body.error);
      expect(errors).not.toContain("The turn was interrupted.");
    } finally {
      capture.restore();
    }
  });

  test("after two recoveries in a row the session fails", async () => {
    const object = fakeObject();
    seedSession(object, {
      status: "running",
      ready: false,
      recoveries: MAX_TURN_RECOVERIES,
      inFlight: { prompt: "fix it", recorded: true },
    });
    const capture = captureFetch();
    try {
      const session = new RunSession(object.ctx, ENV);
      await session.alarm();
      await waitFor(() => capture.bodies.length > 0);
      expect(capture.bodies.map((body) => [body.event, body.error])).toEqual([
        ["failed", "The turn was interrupted."],
      ]);
      const state = object.kv.get("session") as { status: string };
      expect(state.status).toBe("stopped");
    } finally {
      capture.restore();
    }
  });
});

describe("read-only role turn end", () => {
  const encoder = new TextEncoder();

  /** A container that answers every exec with `stdout` and records commands. */
  const fakeContainer = (stdout: string) => {
    const commands: string[][] = [];
    const container = {
      running: true,
      exec: (cmd: string[]) => {
        commands.push(cmd);
        return Promise.resolve({
          output: () =>
            Promise.resolve({
              exitCode: 0,
              stdout: encoder.encode(stdout),
              stderr: encoder.encode(""),
            }),
          kill: () => undefined,
        });
      },
    };
    return { commands, container };
  };

  interface GitTurnEnd {
    discardReadOnly: (
      turnStart: string | undefined,
      secretList: string[]
    ) => Promise<{ error?: string; result: Record<string, unknown> }>;
    turnEndGit: (
      input: { prompt: string; turn: number; turnStart?: string },
      secrets: { env: Record<string, string>; gitToken: string },
      secretList: string[]
    ) => Promise<{ error?: string; result: Record<string, unknown> }>;
  }

  const TURN = { prompt: "Review it", turn: 1, turnStart: "e".repeat(40) };
  const SECRETS = { env: {}, gitToken: GIT_TOKEN };

  test("changes are discarded and reported, never committed or pushed", async () => {
    const object = fakeObject();
    seedSession(object, { readOnly: true });
    const { commands, container } = fakeContainer("dirty=yes\ncommits=1\n");
    Object.assign(object.ctx, { container });
    const session = new RunSession(object.ctx, ENV) as unknown as GitTurnEnd;
    const git = await session.turnEndGit(TURN, SECRETS, []);
    expect(git.error).toBeUndefined();
    expect(git.result).toEqual({
      pushed: false,
      pushState: "nothing",
      discardedChanges: true,
    });
    expect(commands.map((cmd) => cmd.at(-2))).toEqual(["discard"]);
    expect(commands.flat().join(" ")).not.toContain("git push");
  });

  test("an edit role's turn still commits (and pushes when needed)", async () => {
    const object = fakeObject();
    seedSession(object);
    const { commands, container } = fakeContainer(
      `remote=yes\nhead=${"a".repeat(40)}\npush=no\nstat=\n`
    );
    Object.assign(object.ctx, { container });
    const session = new RunSession(object.ctx, ENV) as unknown as GitTurnEnd;
    const git = await session.turnEndGit(TURN, SECRETS, []);
    expect(commands.map((cmd) => cmd.at(-5))).toEqual(["commit"]);
    expect(git.result.pushState).toBe("nothing");
    expect("discardedChanges" in git.result).toBe(false);
  });

  test("a clean read-only turn reports nothing", async () => {
    const object = fakeObject();
    seedSession(object, { readOnly: true });
    const { container } = fakeContainer("dirty=no\ncommits=0\n");
    Object.assign(object.ctx, { container });
    const session = new RunSession(object.ctx, ENV) as unknown as GitTurnEnd;
    const git = await session.discardReadOnly(undefined, []);
    expect(git).toEqual({ result: { pushed: false, pushState: "nothing" } });
  });
});
