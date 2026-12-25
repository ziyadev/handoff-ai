import { describe, expect, test } from "bun:test";
import { win32 } from "node:path";
import type { McpServer } from "../src/mcp.ts";
import {
  ANTIGRAVITY_MCP_FILE,
  CLAUDE_MCP_FILE,
  COPILOT_MCP_FILE,
  CURSOR_MCP_FILE,
  GEMINI_SETTINGS_FILE,
  HANDOFF_SERVER_NAME,
  LOGIN_FILES,
  MAX_MCP_SERVERS,
  mcpCleanupCommand,
  mcpSecrets,
  mcpTurnSetup,
  mcpWriteCommand,
  mcpWriteInput,
  parseMcpServers,
  planModeAllowedTools,
} from "../src/mcp.ts";
import { redact } from "../src/redact.ts";
import { WORKDIR } from "../src/repo-prep-spec.ts";
import {
  cleanItem,
  parseRunMessage,
  parseRunStart,
  scrub,
} from "../src/run-spec.ts";
import { turnCommand } from "../src/run-stream.ts";

const MCP_TOKEN = "pha_mcpAccessToken0123456789abcdef";
const AUTH = `Bearer ${MCP_TOKEN}`;

const server = (patch: Partial<McpServer> = {}): McpServer => ({
  name: "posthog",
  url: "https://mcp.posthog.com/mcp",
  headers: { Authorization: AUTH },
  ...patch,
});

const startBody = (mcpServers: unknown): Record<string, unknown> => ({
  organizationId: "org_1",
  userId: "user-1",
  sessionId: "sess1",
  harnessId: "claude-code",
  repo: {
    fullName: "octocat/Hello-World",
    cloneUrl: "https://github.com/octocat/Hello-World.git",
    branch: "master",
    workBranch: "handoff/hnd-1-fixer",
  },
  gitToken: "",
  env: {},
  prompt: "Fix the bug",
  mcpServers,
});

describe("mcpServers validation", () => {
  test("absent means none; a valid list passes through", () => {
    expect(parseMcpServers(undefined)).toEqual({ ok: true, value: [] });
    const parsed = parseMcpServers([
      server({ allowedTools: ["a", "a", "b"], deniedTools: ["c"] }),
    ]);
    expect(parsed).toEqual({
      ok: true,
      value: [server({ allowedTools: ["a", "b"], deniedTools: ["c"] })],
    });
  });

  test.each([
    ["http URL", [server({ url: "http://mcp.posthog.com/mcp" })]],
    ["credentials in URL", [server({ url: "https://u:p@mcp.posthog.com/" })]],
    ["not a URL", [server({ url: "mcp.posthog.com" })]],
    ["bad name", [server({ name: "Post Hog" })]],
    ["bad header name", [server({ headers: { "X Bad": "1" } })]],
    ["header newline", [server({ headers: { Authorization: "a\nb" } })]],
    ["empty allow list", [server({ allowedTools: [] })]],
    ["bad tool name", [server({ deniedTools: ["mcp__x;rm"] })]],
    ["duplicate", [server(), server()]],
    [
      "too many",
      Array.from({ length: MAX_MCP_SERVERS + 1 }, (_, index) =>
        server({ name: `s${index}` })
      ),
    ],
    ["not a list", { posthog: server() }],
  ])("rejects %s", (_label, value) => {
    const parsed = parseMcpServers(value);
    expect(parsed.ok).toBe(false);
    // Errors never echo header values.
    expect(JSON.stringify(parsed)).not.toContain(MCP_TOKEN);
  });

  test("only the handoff server may use plain http (local dev)", () => {
    const handoff = server({
      name: HANDOFF_SERVER_NAME,
      url: "http://host.docker.internal:3211/mcp",
    });
    expect(parseMcpServers([handoff])).toEqual({ ok: true, value: [handoff] });
    expect(
      parseMcpServers([
        server({
          name: "posthog",
          url: "http://host.docker.internal:3211/mcp",
        }),
      ]).ok
    ).toBe(false);
    expect(
      parseMcpServers([
        server({ name: HANDOFF_SERVER_NAME, url: "ftp://x/mcp" }),
      ]).ok
    ).toBe(false);
  });

  test("/run/start defaults to none, /run/message keeps or replaces", () => {
    const start = parseRunStart(startBody(undefined));
    expect(start.ok && start.value.mcpServers).toEqual([]);
    const withServers = parseRunStart(startBody([server()]));
    expect(withServers.ok && withServers.value.mcpServers).toEqual([server()]);
    expect(parseRunStart(startBody([server({ url: "ftp://x" })])).ok).toBe(
      false
    );
    const message = {
      organizationId: "org_1",
      userId: "user-1",
      sessionId: "sess1",
      runnerName: "session:sess1",
      text: "more",
    };
    const keep = parseRunMessage(message);
    expect(keep.ok && "mcpServers" in keep.value).toBe(false);
    const replace = parseRunMessage({ ...message, mcpServers: [server()] });
    expect(replace.ok && replace.value.mcpServers).toEqual([server()]);
    expect(
      parseRunMessage({ ...message, mcpServers: [server({ name: "" })] }).ok
    ).toBe(false);
  });
});

describe("permissionMode validation", () => {
  const message = {
    organizationId: "org_1",
    userId: "user-1",
    sessionId: "sess1",
    runnerName: "session:sess1",
    text: "more",
  };

  test("/run/start: absent, valid and invalid", () => {
    const absent = parseRunStart(startBody(undefined));
    expect(absent.ok && "permissionMode" in absent.value).toBe(false);
    const plan = parseRunStart({
      ...startBody(undefined),
      permissionMode: "plan",
    });
    expect(plan.ok && plan.value.permissionMode).toBe("plan");
    const bypass = parseRunStart({
      ...startBody(undefined),
      permissionMode: "bypassPermissions",
    });
    expect(bypass.ok && bypass.value.permissionMode).toBe("bypassPermissions");
    expect(
      parseRunStart({ ...startBody(undefined), permissionMode: "yolo" }).ok
    ).toBe(false);
  });

  test("/run/message: absent, valid and invalid", () => {
    const absent = parseRunMessage(message);
    expect(absent.ok && "permissionMode" in absent.value).toBe(false);
    const plan = parseRunMessage({ ...message, permissionMode: "plan" });
    expect(plan.ok && plan.value.permissionMode).toBe("plan");
    expect(parseRunMessage({ ...message, permissionMode: 1 }).ok).toBe(false);
  });
});

describe("mcp config per harness", () => {
  const servers = [
    server({ allowedTools: ["query-run"], deniedTools: ["dashboard-delete"] }),
    server({
      name: "sentry",
      url: "https://mcp.sentry.dev/mcp",
      headers: { Authorization: "Bearer sntrys_other_token_123456" },
    }),
  ];

  test("no servers, no setup", () => {
    expect(mcpTurnSetup("claude-code", [])).toBeNull();
  });

  test("claude: http config file, strict, deny rules", () => {
    const setup = mcpTurnSetup("claude-code", servers);
    expect(setup?.args).toEqual([
      `--mcp-config=${CLAUDE_MCP_FILE}`,
      "--strict-mcp-config",
      "--disallowedTools=mcp__posthog__dashboard-delete",
    ]);
    expect(setup?.files.map((file) => file.path)).toEqual([CLAUDE_MCP_FILE]);
    expect(JSON.parse(setup?.files[0]?.content ?? "")).toEqual({
      mcpServers: {
        posthog: {
          type: "http",
          url: "https://mcp.posthog.com/mcp",
          headers: { Authorization: AUTH },
        },
        sentry: {
          type: "http",
          url: "https://mcp.sentry.dev/mcp",
          headers: { Authorization: "Bearer sntrys_other_token_123456" },
        },
      },
    });
  });

  test("copilot: additional config with tool allow lists and deny rules", () => {
    const setup = mcpTurnSetup("github-copilot", servers);
    expect(setup?.args).toEqual([
      `--additional-mcp-config=@${COPILOT_MCP_FILE}`,
      "--deny-tool=posthog(dashboard-delete)",
    ]);
    const config = JSON.parse(setup?.files[0]?.content ?? "");
    expect(config.mcpServers.posthog.tools).toEqual(["query-run"]);
    expect(config.mcpServers.sentry.tools).toEqual(["*"]);
    expect(config.mcpServers.sentry.type).toBe("http");
  });

  test("cursor: ~/.cursor/mcp.json, approve flag, Mcp() deny rules", () => {
    const setup = mcpTurnSetup("cursor", servers);
    expect(setup?.args).toEqual(["--approve-mcps"]);
    expect(setup?.files.map((file) => file.path)).toEqual([CURSOR_MCP_FILE]);
    expect(JSON.parse(setup?.files[0]?.content ?? "")).toEqual({
      mcpServers: {
        posthog: {
          url: "https://mcp.posthog.com/mcp",
          headers: { Authorization: AUTH },
        },
        sentry: {
          url: "https://mcp.sentry.dev/mcp",
          headers: { Authorization: "Bearer sntrys_other_token_123456" },
        },
      },
    });
    expect(setup?.cursorDeny).toEqual(["Mcp(posthog:dashboard-delete)"]);
    expect(JSON.parse(mcpWriteInput(setup ?? { args: [], files: [] }))).toEqual(
      {
        files: [
          { path: ".cursor/mcp.json", content: setup?.files[0]?.content },
        ],
        cursorDeny: ["Mcp(posthog:dashboard-delete)"],
      }
    );
  });

  test("config files live outside the git work tree; tokens never in argv", () => {
    for (const harness of [
      "claude-code",
      "github-copilot",
      "cursor",
    ] as const) {
      const setup = mcpTurnSetup(harness, servers);
      for (const file of setup?.files ?? []) {
        expect(file.path.startsWith(`${WORKDIR}/`)).toBe(false);
      }
      const command = turnCommand({
        harnessId: harness,
        prompt: "hi",
        token: "tok_harness_1234567890",
        repoEnv: {},
        extraArgs: setup?.args ?? [],
      });
      expect(JSON.stringify(command.cmd)).not.toContain(MCP_TOKEN);
      expect(JSON.stringify(command.env)).not.toContain(MCP_TOKEN);
    }
    expect(JSON.stringify(mcpWriteCommand())).not.toContain(MCP_TOKEN);
    expect(mcpCleanupCommand()).toEqual([
      "rm",
      "-f",
      CLAUDE_MCP_FILE,
      COPILOT_MCP_FILE,
      CURSOR_MCP_FILE,
      ANTIGRAVITY_MCP_FILE,
      GEMINI_SETTINGS_FILE,
      ...LOGIN_FILES,
    ]);
  });

  test("extra args sit before cursor's prompt and after claude's flags", () => {
    const cursor = turnCommand({
      harnessId: "cursor",
      prompt: "hi",
      token: "tok_harness_1234567890",
      repoEnv: {},
      extraArgs: ["--approve-mcps"],
    });
    const dashes = cursor.cmd.indexOf("--");
    expect(cursor.cmd.indexOf("--approve-mcps")).toBeLessThan(dashes);
    expect(cursor.cmd.at(-1)).toBe("hi");
  });
});

describe("mcp redaction", () => {
  test("header values and bare bearer tokens join the secret list", () => {
    expect(mcpSecrets([server()])).toEqual([AUTH, MCP_TOKEN]);
    expect(
      mcpSecrets([server({ headers: { "X-Api-Key": "plainkey123" } })])
    ).toEqual(["plainkey123"]);
  });

  test("items and logs never carry the token", () => {
    const secrets = mcpSecrets([server()]);
    const item = cleanItem(
      {
        id: "t1-1",
        type: "tool-result",
        output: `curl -H 'Authorization: ${AUTH}' failed; token=${MCP_TOKEN}`,
      },
      secrets
    );
    expect(JSON.stringify(item)).not.toContain(MCP_TOKEN);
    expect(scrub(`echo ${MCP_TOKEN}`, secrets)).toBe("echo [redacted]");
    // Shape-based fallback (logs go through `redact` only).
    expect(redact(`Authorization: Bearer ${MCP_TOKEN}`)).toBe(
      "Authorization: Bearer [redacted]"
    );
    expect(redact("bearer abcdefgh.ijk-LMN_opq")).toBe("bearer [redacted]");
  });
});

describe("handoff worker server", () => {
  const HANDOFF_TOKEN = "hnds_AbCdEfGhIjKlMnOpQrStUvWxYz012345";
  const handoff: McpServer = {
    name: "handoff",
    url: "https://handoff.example.convex.site/mcp",
    headers: { Authorization: `Bearer ${HANDOFF_TOKEN}` },
    allowedTools: ["report_result", "post_progress", "ask_orchestrator"],
  };

  test("is accepted next to workspace servers and its token is redacted", () => {
    const parsed = parseMcpServers([handoff, server()]);
    expect(parsed.ok).toBe(true);
    const servers = parsed.ok ? parsed.value : [];
    expect(servers.map((item) => item.name)).toEqual(["handoff", "posthog"]);
    expect(mcpSecrets(servers)).toContain(HANDOFF_TOKEN);
    expect(scrub(`token ${HANDOFF_TOKEN} leaked`, mcpSecrets(servers))).toBe(
      "token [redacted] leaked"
    );
  });

  test.each(["claude-code", "github-copilot", "cursor"] as const)(
    "%s gets the handoff server in its MCP config",
    (harnessId) => {
      const setup = mcpTurnSetup(harnessId, [handoff]);
      const config = JSON.parse(setup?.files[0]?.content ?? "{}") as {
        mcpServers: Record<string, { url: string }>;
      };
      expect(config.mcpServers.handoff.url).toBe(handoff.url);
    }
  );
});

describe("plan-mode MCP allow list", () => {
  const handoff: McpServer = {
    name: "handoff",
    url: "https://handoff.example.convex.site/mcp",
    headers: { Authorization: "Bearer hnds_AbCdEfGhIjKlMnOpQrStUvWxYz012345" },
    allowedTools: ["report_result", "post_progress", "ask_orchestrator"],
  };
  // Convex sends only read-only tools for integrations in plan mode.
  const posthog = server({
    allowedTools: ["query-run"],
    deniedTools: ["dashboard-delete"],
  });
  // No list: its tools are unknown, so plan mode pre-approves none of them.
  const unlisted = server({
    name: "sentry",
    url: "https://mcp.sentry.dev/mcp",
    headers: { Authorization: "Bearer sntrys_other_token_123456" },
  });
  const servers = [handoff, posthog, unlisted];

  test("lists every Handoff worker tool and the listed integration tools", () => {
    expect(planModeAllowedTools(servers)).toEqual([
      "mcp__handoff__report_result",
      "mcp__handoff__post_progress",
      "mcp__handoff__ask_orchestrator",
      "mcp__posthog__query-run",
    ]);
  });

  test("claude: plan pre-approves them; bypass adds no allow list", () => {
    const plan = mcpTurnSetup("claude-code", servers, true);
    expect(plan?.args).toContain(
      "--allowedTools=mcp__handoff__report_result,mcp__handoff__post_progress,mcp__handoff__ask_orchestrator,mcp__posthog__query-run"
    );
    expect(plan?.args).toContain(
      "--disallowedTools=mcp__posthog__dashboard-delete"
    );
    const bypass = mcpTurnSetup("claude-code", servers);
    expect(bypass?.args.some((arg) => arg.startsWith("--allowedTools"))).toBe(
      false
    );
  });

  test("copilot: plan never opens a server's whole tool list", () => {
    const plan = JSON.parse(
      mcpTurnSetup("github-copilot", servers, true)?.files[0]?.content ?? "{}"
    );
    expect(plan.mcpServers.handoff.tools).toEqual([
      "report_result",
      "post_progress",
      "ask_orchestrator",
    ]);
    expect(plan.mcpServers.posthog.tools).toEqual(["query-run"]);
    expect(plan.mcpServers.sentry.tools).toEqual([]);
    const bypass = JSON.parse(
      mcpTurnSetup("github-copilot", servers)?.files[0]?.content ?? "{}"
    );
    expect(bypass.mcpServers.sentry.tools).toEqual(["*"]);
  });
});

/**
 * Runs the MCP write script as the desktop app's host container would on
 * Windows: argv's `/home/agent` rewritten to a forward-slash sandbox path,
 * stdin untouched, Node's `path` being `path.win32`.
 */
const runWriteScriptOnWindows = (
  stdin: string
): { error?: string; written: Map<string, string> } => {
  const sandbox = "D:/a/_temp/sandboxes/TaskRunner-s1";
  const script = (mcpWriteCommand()[2] ?? "").replaceAll(
    '"/home/agent',
    `"${sandbox}/home/agent`
  );
  const written = new Map<string, string>();
  const fakeFs = {
    readFileSync: (file: unknown) => {
      if (file === 0) {
        return stdin;
      }
      throw new Error("ENOENT");
    },
    mkdirSync: () => undefined,
    writeFileSync: (file: string, content: string) => {
      written.set(file, content);
    },
    chmodSync: () => undefined,
  };
  const modules: Record<string, unknown> = {
    "node:fs": fakeFs,
    "node:path": win32,
  };
  try {
    new Function("require", script)((name: string) => modules[name]);
    return { written };
  } catch (error) {
    return { error: (error as Error).message, written };
  }
};

describe("mcp config write on a Windows host", () => {
  test("writes into the sandbox's home, not the drive root", () => {
    const setup = mcpTurnSetup("claude-code", [server()]);
    const run = runWriteScriptOnWindows(
      mcpWriteInput(setup ?? { args: [], files: [] })
    );
    expect(run.error).toBeUndefined();
    expect([...run.written.keys()]).toEqual([
      "D:\\a\\_temp\\sandboxes\\TaskRunner-s1\\home\\agent\\.handoff-mcp\\claude.json",
    ]);
  });

  test("still refuses paths outside the home or inside the work tree", () => {
    for (const path of ["../escape.json", "work/.mcp.json", "C:/x.json"]) {
      const run = runWriteScriptOnWindows(
        JSON.stringify({ files: [{ path, content: "{}" }] })
      );
      expect(run.error).toStartWith("refusing to write");
      expect(run.written.size).toBe(0);
    }
  });
});
