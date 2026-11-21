import { describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import type { Id } from "../convex/_generated/dataModel";
import type { ActionCtx } from "../convex/_generated/server";
import type { GrantConnection, McpGrant } from "../convex/mcpGrants";

// Command-runner MCP tools (mcpCommandTools.ts, PostHog `exec`): which
// commands count as reads, how grants expose the tool, and the bridge gate
// (a read grant never runs a write command; read commands skip the approval
// gate under a write grant). Also the per-turn schema compaction
// (mcpToolSchemas.ts compactSchema).

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(null),
  requireActive: () => Promise.reject(new Error("no workspace")),
  requirePermission: () => Promise.reject(new Error("no workspace")),
}));

const { commandToolFor, isPosthogReadCommand } = await import(
  "../convex/mcpCommandTools"
);
const { effectiveMcpTools, grantedTools } = await import("../convex/mcpGrants");
const bridge = await import("../convex/orchestratorMcp");
const schemas = await import("../convex/mcpToolSchemas");
const { newTurnState } = await import("../convex/orchestratorTools");

const posthog: GrantConnection = {
  integrationId: "posthog",
  disabledTools: [],
  tools: [{ name: "exec", readOnly: false }],
};

const grant = (mode: McpGrant["mode"]): McpGrant => ({
  integrationId: "posthog",
  connectionScope: "workspace",
  mode,
});

describe("PostHog exec commands", () => {
  test("discovery, docs and read calls are reads", () => {
    for (const command of [
      "help",
      "learn analytics visualizations",
      'learn -s "checkout conversion"',
      "tools",
      "search create dashboard",
      "info insights-list",
      "info --json execute-sql",
      "schema query-trends series.properties",
      'call execute-sql {"query": "SELECT count() FROM events"}',
      "call --json insights-list {}",
      'call read-data-schema {"query":{"kind":"events"}}',
      "call feature-flag-get-all {}",
      'call dashboard-get {"id": 3}',
      'call query-trends {"series": []}',
      "call docs-search {}",
    ]) {
      expect([command, isPosthogReadCommand(command)]).toEqual([command, true]);
    }
  });

  test("writes, flags, stacked and unknown commands are not reads", () => {
    for (const command of [
      "",
      "call dashboard-create {}",
      "call feature-flag-update {}",
      "call insight-delete {}",
      "call switch-project {}",
      "call --confirm insights-list {}",
      "call --json --confirm dashboard-get {}",
      "call experiment-get-and-update {}",
      "call dashboards-bulk-get {}",
      "call some-tool {}",
      "call",
      "call Insights-List {}",
      "info insights-list\ncall dashboard-create {}",
      "rm -rf /",
      "callx insights-list",
    ]) {
      expect([command, isPosthogReadCommand(command)]).toEqual([
        command,
        false,
      ]);
    }
  });

  test("only exec of PostHog is a command runner; input must be a command", () => {
    const exec = commandToolFor("posthog", "exec");
    expect(exec).toBeDefined();
    expect(commandToolFor("sentry", "exec")).toBeUndefined();
    expect(exec?.isRead({ command: "tools", context: "x" })).toBe(true);
    expect(exec?.isRead({ command: 1 })).toBe(false);
    expect(exec?.isRead("tools")).toBe(false);
  });
});

describe("grants", () => {
  test("a read grant includes exec as a non-write command tool", () => {
    expect(grantedTools(grant("read"), posthog).map((t) => t.name)).toEqual([
      "exec",
    ]);
    const [read] = effectiveMcpTools([grant("read")], [posthog]).tools;
    expect(read).toMatchObject({ write: false, commands: true });
    const [write] = effectiveMcpTools([grant("write")], [posthog]).tools;
    expect(write).toMatchObject({ write: true, commands: true });
  });
});

const spec = (write: boolean) => ({
  bridgedName: "mcp__posthog__exec",
  commands: true,
  connectionId: "c" as Id<"integrationConnections">,
  description: "",
  inputSchema: schemas.PERMISSIVE_SCHEMA,
  integrationId: "posthog",
  name: "exec",
  providerName: "PostHog",
  write,
});

const recordingCtx = (called: string[]) =>
  ({
    runQuery: (ref: never) => {
      called.push(getFunctionName(ref));
      return Promise.resolve({
        autonomous: false,
        approvalId: null,
        pending: false,
      });
    },
    runMutation: (ref: never) => {
      called.push(getFunctionName(ref));
      return Promise.resolve(null);
    },
    runAction: (ref: never) => {
      called.push(getFunctionName(ref));
      return Promise.reject(new Error("no network in tests"));
    },
  }) as unknown as ActionCtx;

const options = () => ({
  threadId: "t" as Id<"threads">,
  turn: newTurnState(),
  report: () => Promise.resolve(),
});

describe("bridge gate for command tools", () => {
  test("a read grant refuses a write command before anything runs", async () => {
    const called: string[] = [];
    const result = await bridge.runMcpTool(
      recordingCtx(called),
      options(),
      spec(false),
      { command: "call dashboard-create {}", context: "x" }
    );
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error).toContain("read only");
    expect(called).toEqual([]);
  });

  test("a write grant gates write commands with an mcp_write approval", async () => {
    const called: string[] = [];
    const result = await bridge.runMcpTool(
      recordingCtx(called),
      options(),
      spec(true),
      { command: "call dashboard-create {}", context: "x" }
    );
    expect(result.ok ? "" : result.error).toContain(
      'purpose {kind: "mcp_write", tool: "mcp__posthog__exec"}'
    );
    expect(called).toEqual(["orchestratorMcp:writeGate"]);
  });

  test("read commands skip the write gate under either grant", async () => {
    for (const write of [false, true]) {
      const called: string[] = [];
      // biome-ignore lint/performance/noAwaitInLoops: two cases, in order.
      const result = await bridge.runMcpTool(
        recordingCtx(called),
        options(),
        spec(write),
        { command: "call insights-list {}", context: "x" }
      );
      // It went on to the provider call (which fails in tests), unasked.
      expect(called).not.toContain("orchestratorMcp:writeGate");
      expect(result.ok ? "" : result.error).not.toContain("mcp_write");
    }
  });
});

describe("schema compaction", () => {
  test("drops doc-only keys and nulls, keeps types, required and limits", () => {
    const longEnum = Array.from({ length: 80 }, (_, i) => `platform-${i}`);
    const compact = schemas.compactSchema({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      title: "Search",
      properties: {
        title: { type: "string", description: "A property named title." },
        region: {
          default: null,
          anyOf: [
            { type: "string", description: "Region URL." },
            { type: "null" },
          ],
        },
        project: { type: ["string", "null"], default: null },
        start: {
          type: "string",
          format: "date-time",
          pattern: "^\\d{4}-.*$",
        },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 10 },
        bucket: { type: "integer", maximum: Number.MAX_SAFE_INTEGER },
        guide: { type: "string", enum: longEnum, description: "Platform." },
        sort: { type: "string", enum: ["date", "freq"] },
        long: { type: "string", description: "x".repeat(500) },
      },
      required: ["title"],
    }) as {
      properties: Record<string, Record<string, unknown>>;
      required: string[];
    };
    expect(compact).not.toHaveProperty("$schema");
    expect(compact).not.toHaveProperty("title");
    expect(compact.required).toEqual(["title"]);
    expect(compact.properties.title).toEqual({
      type: "string",
      description: "A property named title.",
    });
    expect(compact.properties.region).toEqual({
      type: "string",
      description: "Region URL.",
    });
    expect(compact.properties.project).toEqual({ type: "string" });
    expect(compact.properties.start).toEqual({
      type: "string",
      format: "date-time",
    });
    expect(compact.properties.limit).toEqual({
      type: "integer",
      minimum: 1,
      maximum: 100,
      default: 10,
    });
    expect(compact.properties.bucket).toEqual({ type: "integer" });
    expect(compact.properties.guide.enum).toBeUndefined();
    expect(String(compact.properties.guide.description)).toContain(
      'Platform. One of 80 values, e.g. "platform-0"'
    );
    expect(compact.properties.sort.enum).toEqual(["date", "freq"]);
    expect(String(compact.properties.long.description).length).toBe(
      schemas.SCHEMA_DESCRIPTION_MAX
    );
  });
});
