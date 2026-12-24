import { describe, expect, test } from "bun:test";
import type { Id } from "../convex/_generated/dataModel";
import { resolveWorkerMcpUrl } from "../convex/apiTokenModel";
import { WORKER_TOOL_NAMES, WORKER_TOOLS } from "../convex/handoffTools/worker";
import { authExpiredError } from "../convex/integrationTokens";
import type { McpTarget } from "../convex/workerMcp";
import { buildWorkerMcp, mcpPromptLine, toolAccess } from "../convex/workerMcp";

// Workspace MCP servers for worker harness runs (convex/workerMcp.ts): which
// tools a role may call, and which connections become servers.

const TOOLS = [
  { name: "query-run", readOnly: true },
  { name: "insights-get-all", readOnly: true },
  { name: "dashboard-delete", readOnly: false },
  { name: "feature-flag-update" },
];

const connectionId = (id: string) => id as Id<"integrationConnections">;

const target = (
  integrationId: string,
  connection: Partial<NonNullable<McpTarget["connection"]>> | null = {}
): McpTarget => ({
  integrationId,
  connection:
    connection === null
      ? null
      : {
          id: connectionId(`conn_${integrationId}`),
          health: "healthy",
          disabledTools: [],
          tools: TOOLS,
          ...connection,
        },
});

describe("toolAccess", () => {
  test("edit roles get every enabled tool; disabled ones are denied", () => {
    expect(
      toolAccess({
        permission: "edit-code",
        disabledTools: ["dashboard-delete"],
        tools: TOOLS,
      })
    ).toEqual({
      ok: true,
      allowedTools: ["query-run", "insights-get-all", "feature-flag-update"],
      deniedTools: ["dashboard-delete"],
    });
  });

  test("read-only roles get only tools marked read-only", () => {
    expect(
      toolAccess({
        permission: "read-only",
        disabledTools: ["insights-get-all"],
        tools: TOOLS,
      })
    ).toEqual({
      ok: true,
      allowedTools: ["query-run"],
      deniedTools: [
        "insights-get-all",
        "dashboard-delete",
        "feature-flag-update",
      ],
    });
  });

  test("nothing usable skips the server", () => {
    expect(
      toolAccess({
        permission: "read-only",
        disabledTools: [],
        tools: [{ name: "write-it", readOnly: false }],
      })
    ).toEqual({ ok: false, reason: "none of its enabled tools are read-only" });
    expect(
      toolAccess({
        permission: "open-prs",
        disabledTools: ["write-it"],
        tools: [{ name: "write-it" }],
      })
    ).toEqual({ ok: false, reason: "all of its tools are turned off" });
  });

  test("no cached tool list: all tools minus disabled, never for read-only", () => {
    expect(
      toolAccess({ permission: "edit-code", disabledTools: [], tools: null })
    ).toEqual({ ok: true });
    expect(
      toolAccess({
        permission: "edit-code",
        disabledTools: ["dashboard-delete"],
        tools: null,
      })
    ).toEqual({ ok: true, deniedTools: ["dashboard-delete"] });
    expect(
      toolAccess({ permission: "read-only", disabledTools: [], tools: null }).ok
    ).toBe(false);
  });

  test("fails closed on tool names a CLI deny rule can't express", () => {
    expect(
      toolAccess({
        permission: "edit-code",
        disabledTools: ["weird.tool"],
        tools: [{ name: "ok" }, { name: "weird.tool" }],
      }).ok
    ).toBe(false);
    // An allowed name that can't be expressed is dropped, not widened.
    expect(
      toolAccess({
        permission: "edit-code",
        disabledTools: [],
        tools: [{ name: "ok" }, { name: "odd tool" }],
      })
    ).toEqual({ ok: true, allowedTools: ["ok"] });
  });
});

describe("buildWorkerMcp", () => {
  test("healthy connections become servers with a fresh bearer token", async () => {
    const minted: string[] = [];
    const mcp = await buildWorkerMcp(
      "read-only",
      [
        target("posthog"),
        target("sentry", { tools: [{ name: "find_issues", readOnly: true }] }),
      ],
      (id) => {
        minted.push(id);
        return Promise.resolve(`token-for-${id}`);
      }
    );
    expect(minted.sort()).toEqual(["conn_posthog", "conn_sentry"]);
    expect(mcp.names).toEqual(["PostHog", "Sentry"]);
    expect(mcp.warnings).toEqual([]);
    expect(mcp.servers).toEqual([
      {
        name: "posthog",
        url: "https://mcp.posthog.com/mcp",
        headers: { Authorization: "Bearer token-for-conn_posthog" },
        allowedTools: ["query-run", "insights-get-all"],
        deniedTools: ["dashboard-delete", "feature-flag-update"],
      },
      {
        name: "sentry",
        url: "https://mcp.sentry.dev/mcp",
        headers: { Authorization: "Bearer token-for-conn_sentry" },
        allowedTools: ["find_issues"],
      },
    ]);
  });

  test("skips unusable connections with warnings, never with tokens", async () => {
    const mcp = await buildWorkerMcp(
      "edit-code",
      [
        target("posthog", null),
        target("sentry", { health: "auth-expired" }),
        target("linear"),
        target("notion"),
        target("nope"),
      ],
      (id) => {
        if (id === "conn_linear") {
          return Promise.reject(authExpiredError("Linear"));
        }
        return Promise.reject(new Error("network down secret-xyz"));
      }
    );
    expect(mcp.servers).toEqual([]);
    expect(mcp.names).toEqual([]);
    expect(mcp.warnings).toEqual([
      "PostHog isn't connected in this workspace, so this run can't use it.",
      "Sentry was skipped: its authorization expired. Reconnect it in MCPs.",
      "Linear was skipped: its authorization expired. Reconnect it in MCPs.",
      "Notion was skipped: its access token couldn't be refreshed.",
      "nope isn't a known MCP server, so it was skipped.",
    ]);
    expect(JSON.stringify(mcp.warnings)).not.toContain("secret-xyz");
  });
});

describe("mcpPromptLine", () => {
  test("tells the agent what it lacks, quietly", () => {
    const line = mcpPromptLine(
      [],
      ["PostHog isn't connected in this workspace, so this run can't use it."]
    );
    expect(line).toStartWith("Not available in this run: PostHog");
    expect(line).toContain("only if the task actually needs");
    expect(mcpPromptLine(["Sentry"], ["x."]).split("\n")).toHaveLength(2);
  });

  test("names the servers, empty without any", () => {
    expect(mcpPromptLine([])).toBe("");
    expect(mcpPromptLine(["PostHog", "Sentry"])).toStartWith(
      "You can use these tools via MCP: PostHog, Sentry."
    );
  });
});

describe("worker /mcp URL", () => {
  const local = "http://127.0.0.1:3211";
  test("a public https URL wins", () => {
    expect(
      resolveWorkerMcpUrl({
        publicEndpoint: "https://x.trycloudflare.com/mcp",
        siteUrl: local,
        internalUrl: "http://10.0.0.1:3211",
      })
    ).toBe("https://x.trycloudflare.com/mcp");
  });

  test("local dev derives the docker host; an internal URL overrides", () => {
    expect(
      resolveWorkerMcpUrl({ publicEndpoint: `${local}/mcp`, siteUrl: local })
    ).toBe("http://host.docker.internal:3211/mcp");
    expect(
      resolveWorkerMcpUrl({
        publicEndpoint: `${local}/mcp`,
        siteUrl: local,
        internalUrl: "http://172.17.0.1:3211/",
      })
    ).toBe("http://172.17.0.1:3211/mcp");
    expect(
      resolveWorkerMcpUrl({
        publicEndpoint: `${local}/mcp`,
        siteUrl: local,
        internalUrl: "off",
      })
    ).toBeNull();
  });

  test("a non-local http site gets no server", () => {
    expect(
      resolveWorkerMcpUrl({
        publicEndpoint: "http://convex.internal:3211/mcp",
        siteUrl: "http://convex.internal:3211",
      })
    ).toBeNull();
  });
});

describe("PR feedback worker tools", () => {
  test("are listed for the handoff server, read tools are read-only", () => {
    expect(WORKER_TOOL_NAMES).toEqual(
      expect.arrayContaining([
        "get_pr_feedback",
        "get_ci_failures",
        "submit_review",
      ])
    );
    const kinds = Object.fromEntries(
      WORKER_TOOLS.map((tool) => [tool.name, tool.kind])
    );
    expect(kinds.get_pr_feedback).toBe("read");
    expect(kinds.get_ci_failures).toBe("read");
    expect(kinds.submit_review).toBe("write");
  });

  test("take no session id as input", () => {
    for (const name of ["get_pr_feedback", "get_ci_failures"]) {
      const tool = WORKER_TOOLS.find((item) => item.name === name);
      expect(Object.keys(tool?.input.shape ?? {})).toEqual([]);
    }
  });
});
