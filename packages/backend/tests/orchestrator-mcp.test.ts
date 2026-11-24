import { beforeEach, describe, expect, mock, test } from "bun:test";
import { ConvexError } from "convex/values";
import type { Id } from "../convex/_generated/dataModel";
import type { ActionCtx } from "../convex/_generated/server";
import { checksHash, SETTLE_MS } from "../convex/ciRules";
import type {
  GrantableTool,
  GrantConnection,
  McpGrant,
} from "../convex/mcpGrants";
import { FakeDb } from "./fake-db";

// Orchestrator MCP tools (mcpGrants.ts, orchestratorMcp.ts) and the merge
// tool (orchestratorMerge.ts): effective tools per grant (the workspace's
// disabled tools are a ceiling), tool name sanitizing, the write-approval
// gate and the merge gate. Pure rules run directly; gate queries run on the
// in-memory db.

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(null),
  requireActive: () => Promise.reject(new Error("no workspace")),
  requirePermission: () => Promise.reject(new Error("no workspace")),
}));

const grants = await import("../convex/mcpGrants");
const schemas = await import("../convex/mcpToolSchemas");
const bridge = await import("../convex/orchestratorMcp");
const merge = await import("../convex/orchestratorMerge");
const { newTurnState } = await import("../convex/orchestratorTools");

const {
  checkMcpGrants,
  effectiveMcpTools,
  grantedTools,
  grantsFor,
  isWriteTool,
  MAX_MCP_TOOLS_PER_TURN,
  MCP_TOOL_NAME_MAX,
  mcpToolName,
  toolPriority,
} = grants;

const tools = (
  ...list: [name: string, readOnly?: boolean][]
): GrantableTool[] =>
  list.map(([name, readOnly]) =>
    readOnly === undefined ? { name } : { name, readOnly }
  );

const sentry: GrantConnection = {
  integrationId: "sentry",
  disabledTools: ["update_issue", "search_logs"],
  tools: tools(
    ["search_issues", true],
    ["search_logs", true],
    ["get_issue_details", true],
    ["update_issue", false],
    ["create_project", false],
    ["analyze_issue"]
  ),
};

const grant = (
  mode: McpGrant["mode"],
  extra: Partial<McpGrant> = {}
): McpGrant => ({
  integrationId: "sentry",
  connectionScope: "workspace",
  mode,
  ...extra,
});

const names = (list: readonly { name: string }[]) =>
  list.map((item) => item.name);

describe("effective MCP tools", () => {
  test("read = enabled read-only tools; the workspace ceiling applies", () => {
    expect(names(grantedTools(grant("read"), sentry))).toEqual([
      "search_issues",
      "get_issue_details",
    ]);
  });

  test("write = every enabled tool, never a disabled one", () => {
    expect(names(grantedTools(grant("write"), sentry))).toEqual([
      "search_issues",
      "get_issue_details",
      "create_project",
      "analyze_issue",
    ]);
  });

  test("custom = listed ∩ enabled", () => {
    const custom = grant("custom", {
      tools: ["update_issue", "analyze_issue", "missing_tool"],
    });
    expect(names(grantedTools(custom, sentry))).toEqual(["analyze_issue"]);
  });

  test("tools without readOnlyHint count as writes", () => {
    expect(isWriteTool({})).toBe(true);
    expect(isWriteTool({ readOnly: false })).toBe(true);
    expect(isWriteTool({ readOnly: true })).toBe(false);
  });

  test("defaults: the lead reads every connection, specialists get none", () => {
    const connections = [sentry, { ...sentry, integrationId: "posthog" }];
    expect(grantsFor({ isLead: true }, connections)).toEqual([
      grant("read"),
      { ...grant("read"), integrationId: "posthog" },
    ]);
    expect(grantsFor({ isLead: false }, connections)).toEqual([]);
    expect(grantsFor({ isLead: true, mcpGrants: [] }, connections)).toEqual([]);
  });

  test("marks writes, skips missing connections, follows grant order", () => {
    const linear: GrantConnection = {
      integrationId: "linear",
      disabledTools: [],
      tools: tools(["list_issues", true], ["save_issue", false]),
    };
    const result = effectiveMcpTools(
      [
        { ...grant("write"), integrationId: "linear" },
        { ...grant("read"), integrationId: "notion" },
        grant("read"),
      ],
      [sentry, linear]
    );
    expect(result.tools.map((item) => [item.bridgedName, item.write])).toEqual([
      ["mcp__linear__list_issues", false],
      ["mcp__linear__save_issue", true],
      ["mcp__sentry__search_issues", false],
      ["mcp__sentry__get_issue_details", false],
    ]);
    expect(result.dropped).toBe(0);
  });

  test("caps the tools per turn, searches first", () => {
    const many: GrantConnection = {
      integrationId: "sentry",
      disabledTools: [],
      tools: [
        ...Array.from({ length: 30 }, (_, i) => ({
          name: `get_thing_${i}`,
          readOnly: true,
        })),
        { name: "search_issues", readOnly: true },
      ],
    };
    const result = effectiveMcpTools([grant("read")], [many]);
    expect(result.tools).toHaveLength(MAX_MCP_TOOLS_PER_TURN);
    expect(result.dropped).toBe(31 - MAX_MCP_TOOLS_PER_TURN);
    expect(result.tools[0]?.name).toBe("search_issues");
    expect(toolPriority("find_projects")).toBe(0);
    expect(toolPriority("get_issue")).toBe(1);
    expect(toolPriority("whoami")).toBe(2);
  });

  test("custom grants keep their listed order", () => {
    const result = effectiveMcpTools(
      [grant("custom", { tools: ["get_issue_details", "search_issues"] })],
      [sentry]
    );
    expect(names(result.tools)).toEqual(["get_issue_details", "search_issues"]);
  });
});

describe("grant validation", () => {
  test("normalizes, drops tools off custom, rejects bad input", () => {
    expect(
      checkMcpGrants([
        { ...grant("read"), tools: ["x"] },
        {
          ...grant("custom", { tools: [" a ", "a", ""] }),
          integrationId: " github ",
        },
      ])
    ).toEqual([
      grant("read"),
      {
        integrationId: "github",
        connectionScope: "workspace",
        mode: "custom",
        tools: ["a"],
      },
    ]);
    expect(() => checkMcpGrants([grant("read"), grant("write")])).toThrow(
      ConvexError
    );
    expect(() =>
      checkMcpGrants([{ ...grant("read"), integrationId: "nope" }])
    ).toThrow(ConvexError);
    expect(() =>
      checkMcpGrants([
        grant("custom", {
          tools: Array.from({ length: 201 }, (_, i) => `t${i}`),
        }),
      ])
    ).toThrow(ConvexError);
  });
});

const VALID_TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/u;

describe("tool names", () => {
  test("prefixes and sanitizes", () => {
    expect(mcpToolName("github", "create_issue")).toBe(
      "mcp__github__create_issue"
    );
    expect(mcpToolName("notion", "notion-search.v2 (beta)")).toBe(
      "mcp__notion__notion-search_v2_beta"
    );
    expect(mcpToolName("posthog", "!!!")).toBe("mcp__posthog__tool");
  });

  test("long names stay <= 64 chars, valid and distinct", () => {
    const a = mcpToolName("clickhouse", `${"very_long_tool_name_".repeat(5)}a`);
    const b = mcpToolName("clickhouse", `${"very_long_tool_name_".repeat(5)}b`);
    for (const name of [a, b]) {
      expect(name.length).toBeLessThanOrEqual(MCP_TOOL_NAME_MAX);
      expect(VALID_TOOL_NAME.test(name)).toBe(true);
    }
    expect(a).not.toBe(b);
    expect(mcpToolName("clickhouse", `${"x".repeat(80)}a`)).toBe(
      mcpToolName("clickhouse", `${"x".repeat(80)}a`)
    );
  });
});

describe("schemas and results", () => {
  test("clips schemas and adds type: object", () => {
    expect(schemas.clipSchema({ properties: { q: { type: "string" } } })).toBe(
      '{"type":"object","properties":{"q":{"type":"string"}}}'
    );
    expect(schemas.clipSchema(undefined)).toBe(schemas.PERMISSIVE_SCHEMA);
    expect(
      schemas.clipSchema({ type: "object", description: "x".repeat(20_000) })
    ).toBe(schemas.PERMISSIVE_SCHEMA);
  });

  test("result text, scrubbing and clipping", () => {
    expect(
      bridge.resultText({
        content: [
          { type: "text", text: "12 events" },
          { type: "image", data: "..." },
        ],
      })
    ).toBe("12 events\n[image omitted]");
    expect(
      bridge.resultText({ content: [], structuredContent: { n: 1 } })
    ).toBe('{"n":1}');
    expect(
      bridge.scrubSecrets("token tok_secret_123 / Bearer abc.def", [
        "tok_secret_123",
      ])
    ).toBe("token [redacted] / Bearer [redacted]");
    expect(bridge.clipText("abcdef", 4)).toBe("abc…");
  });

  test("turn budget drops tools past it and flattens big schemas", () => {
    const spec = (name: string, size: number) => ({
      bridgedName: name,
      connectionId: "c" as Id<"integrationConnections">,
      description: "d",
      integrationId: "sentry",
      inputSchema: `{"type":"object","description":"${"x".repeat(size)}"}`,
      name,
      providerName: "Sentry",
      write: false,
    });
    const fitted = bridge.fitTurnBudget([
      spec("a", 5000),
      ...Array.from({ length: 20 }, (_, i) => spec(`b${i}`, 3000)),
    ]);
    expect(fitted.specs[0]?.inputSchema).toBe(schemas.PERMISSIVE_SCHEMA);
    expect(fitted.dropped).toBeGreaterThan(0);
  });

  test("instructions list providers and the merge rule for the lead", () => {
    const text = bridge.mcpInstructions(
      [{ integrationId: "sentry", providerName: "Sentry", read: 3, write: 1 }],
      2,
      true
    );
    expect(text).toContain("- Sentry: 4 tools (3 read, 1 write)");
    expect(text).toContain("2 more granted tools");
    expect(text).toContain("merge_pull_request");
    expect(bridge.mcpInstructions([], 0, false)).toBe("");
  });
});

// ---- Gates (in-memory db) -------------------------------------------------------------

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const run = async <T>(fn: unknown, args: unknown) =>
  (await (fn as { _handler: Handler })._handler({ db }, args)) as T;

let db: FakeDb;
const ORG = "org_1";

const seedThread = async (
  autonomy: "ask" | "autonomous" | "suggest" = "ask",
  permissionMode?: "acceptEdits" | "bypassPermissions" | "default" | "plan"
) => {
  const orchestratorId = await db.insert("orchestrators", {
    organizationId: ORG,
    isLead: true,
    autonomy,
    slug: "handoff",
  });
  const threadId = await db.insert("threads", {
    organizationId: ORG,
    leadOrchestratorId: orchestratorId,
    ...(permissionMode ? { permissionMode } : {}),
  });
  return { threadId, orchestratorId };
};

const approval = async (
  threadId: string,
  fields: Record<string, unknown>
): Promise<string> =>
  await db.insert("threadActivities", {
    threadId,
    organizationId: ORG,
    type: "approval",
    at: 10,
    authorId: "handoff",
    question: "ok?",
    detail: "",
    state: "approved",
    resolvedAt: 20,
    ...fields,
  });

beforeEach(() => {
  db = new FakeDb();
});

describe("MCP write gate", () => {
  const target = {
    bridgedName: "mcp__github__create_issue",
    integrationId: "github",
    name: "create_issue",
  };

  test("needs an unused mcp_write approval naming this tool", async () => {
    const { threadId } = await seedThread("ask");
    const args = { threadId, ...target };
    expect(await run(bridge.writeGate, args)).toEqual({
      autonomous: false,
      planMode: false,
      approvalId: null,
      pending: false,
    });
    await approval(threadId, {
      purpose: { kind: "mcp_write", tool: "mcp__github__delete_repo" },
    });
    await approval(threadId, { purpose: { kind: "merge", agent: "fixer" } });
    await approval(threadId, {
      state: "pending",
      purpose: { kind: "mcp_write", tool: "create_issue" },
    });
    const pending = await run<{ approvalId: unknown; pending: boolean }>(
      bridge.writeGate,
      args
    );
    expect(pending.approvalId).toBeNull();
    expect(pending.pending).toBe(true);
    const id = await approval(threadId, {
      purpose: { kind: "mcp_write", tool: "mcp__github__create_issue" },
    });
    expect(
      (await run<{ approvalId: unknown }>(bridge.writeGate, args)).approvalId
    ).toBe(id);
    await db.patch("threadActivities", id, { consumedAt: 30 });
    expect(
      (await run<{ approvalId: unknown }>(bridge.writeGate, args)).approvalId
    ).toBeNull();
  });

  test("autonomous orchestrators write without approval", async () => {
    const { threadId } = await seedThread("autonomous");
    expect(
      (
        await run<{ autonomous: boolean }>(bridge.writeGate, {
          threadId,
          ...target,
        })
      ).autonomous
    ).toBe(true);
  });

  test("the thread's permission mode beats the orchestrator's autonomy", async () => {
    const plan = await seedThread("autonomous", "plan");
    expect(
      await run(bridge.writeGate, { threadId: plan.threadId, ...target })
    ).toMatchObject({ autonomous: false, planMode: true });
    const bypass = await seedThread("suggest", "bypassPermissions");
    expect(
      await run(bridge.writeGate, { threadId: bypass.threadId, ...target })
    ).toMatchObject({ autonomous: true, planMode: false });
  });

  test("runMcpTool refuses a write without approval and never calls out", async () => {
    const calls: string[] = [];
    const ctx = {
      runQuery: () =>
        Promise.resolve({
          autonomous: false,
          approvalId: null,
          pending: false,
        }),
      runMutation: (ref: unknown) => {
        calls.push(String(ref));
        return Promise.resolve(null);
      },
    } as unknown as ActionCtx;
    const turn = newTurnState();
    const labels: string[] = [];
    const result = await bridge.runMcpTool(
      ctx,
      {
        threadId: "t" as Id<"threads">,
        turn,
        report: (label) => {
          labels.push(label);
          return Promise.resolve();
        },
      },
      {
        ...target,
        connectionId: "c" as Id<"integrationConnections">,
        description: "",
        inputSchema: schemas.PERMISSIVE_SCHEMA,
        providerName: "GitHub",
        write: true,
      },
      { title: "x" }
    );
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error).toContain(
      'purpose {kind: "mcp_write", tool: "mcp__github__create_issue"}'
    );
    expect(calls).toEqual([]);
    expect(turn.toolCalls).toEqual(["mcp__github__create_issue"]);
    expect(labels).toEqual(["Using GitHub · create issue"]);
  });
});

describe("merge gate", () => {
  const seedPr = async (
    state: "draft" | "open",
    autonomy: "ask" | "autonomous" = "ask",
    permissionMode?: "bypassPermissions" | "default" | "plan"
  ) => {
    const { threadId } = await seedThread(autonomy, permissionMode);
    const sessionId = await db.insert("sessions", {
      threadId,
      organizationId: ORG,
      agentKey: "fixer",
      prNumber: 20,
      branch: "handoff/hnd-1-fixer",
    });
    await db.insert("threadAgents", {
      threadId,
      key: "fixer",
      kind: "worker",
      sessionId,
    });
    await db.insert("threadActivities", {
      threadId,
      organizationId: ORG,
      type: "pr",
      at: 5,
      number: 20,
      state,
    });
    return { threadId, sessionId };
  };

  test("drafts are refused before anything else", async () => {
    const { threadId } = await seedPr("draft");
    const gate = await run<merge.MergeGate>(merge.mergeGate, {
      threadId,
      agentKey: "@fixer",
    });
    expect(merge.preMergeRefusal(gate)).toContain("mark_pr_ready first");
  });

  test("an explicit Bypass permissions merges without an approval; Plan mode refuses", async () => {
    const bypass = await seedPr("open", "ask", "bypassPermissions");
    const bypassGate = await run<merge.MergeGate>(merge.mergeGate, {
      threadId: bypass.threadId,
      agentKey: "fixer",
    });
    expect(bypassGate.policy).toBe("allow");
    expect(bypassGate.approval).toBeNull();
    expect(merge.preMergeRefusal(bypassGate)).toBeNull();
    const plan = await seedPr("open", "autonomous", "plan");
    const planGate = await run<merge.MergeGate>(merge.mergeGate, {
      threadId: plan.threadId,
      agentKey: "fixer",
    });
    expect(merge.preMergeRefusal(planGate)).toContain("Plan mode");
  });

  test("Bypass derived from an autonomous lead merges without an approval", async () => {
    const { threadId } = await seedPr("open", "autonomous");
    const gate = await run<merge.MergeGate>(merge.mergeGate, {
      threadId,
      agentKey: "fixer",
    });
    expect(gate.policy).toBe("allow");
    expect(gate.approval).toBeNull();
    expect(merge.preMergeRefusal(gate)).toBeNull();
    // Bypass keeps the non-human checks: drafts are still refused.
    const draft = await seedPr("draft", "ask", "bypassPermissions");
    const draftGate = await run<merge.MergeGate>(merge.mergeGate, {
      threadId: draft.threadId,
      agentKey: "fixer",
    });
    expect(merge.preMergeRefusal(draftGate)).toContain("mark_pr_ready first");
  });

  test("Ask before edits (default) still asks for a merge approval", async () => {
    const { threadId } = await seedPr("open", "autonomous", "default");
    const gate = await run<merge.MergeGate>(merge.mergeGate, {
      threadId,
      agentKey: "fixer",
    });
    expect(gate.policy).toBe("approval");
    expect(merge.preMergeRefusal(gate)).toContain("request_approval");
  });

  test("outside Bypass, needs a merge approval for that worker", async () => {
    const { threadId } = await seedPr("open", "ask");
    const args = { threadId, agentKey: "fixer" };
    await approval(threadId, {
      purpose: { kind: "mark_ready", agent: "fixer" },
    });
    await approval(threadId, { purpose: { kind: "merge", agent: "fixer-2" } });
    let gate = await run<merge.MergeGate>(merge.mergeGate, args);
    expect(gate.approval).toBeNull();
    expect(merge.preMergeRefusal(gate)).toContain(
      'purpose {kind: "merge", agent: "fixer"}'
    );
    const id = await approval(threadId, {
      purpose: { kind: "merge", agent: "@fixer", overrideCi: true },
      resolvedAt: 50,
    });
    gate = await run<merge.MergeGate>(merge.mergeGate, args);
    expect(gate.approval).toEqual({ id, resolvedAt: 50, overrideCi: true });
    expect(merge.preMergeRefusal(gate)).toBeNull();
  });

  const NOW = 10_000;
  const PASSED = [{ key: "check:1", name: "test", status: "passed" as const }];
  /** A PR whose CI the poll saw passing and settled, no reviews, small diff. */
  const ghState = (
    overrides: Partial<Parameters<typeof merge.githubMergeRefusal>[0]> = {}
  ): Parameters<typeof merge.githubMergeRefusal>[0] => {
    const checks = overrides.checks ?? PASSED;
    return {
      number: 20,
      now: NOW,
      pr: { draft: false, merged: false, state: "open" },
      checks,
      ci: {
        checksHash: checksHash(merge.toCiChecks(checks)),
        settledAt: NOW - SETTLE_MS,
      },
      headCommittedAt: 100,
      approval: null,
      readReviews: () => Promise.resolve([]),
      readFiles: () =>
        Promise.resolve([
          {
            filename: "src/a.ts",
            status: "modified",
            additions: 3,
            deletions: 1,
          },
        ]),
      ...overrides,
    };
  };

  test("GitHub checks: stale approval, failing and running CI, override", async () => {
    const approved = {
      id: "a" as Id<"threadActivities">,
      resolvedAt: 200,
      overrideCi: false,
    };
    const base = ghState({ approval: approved });
    expect(await merge.githubMergeRefusal(base)).toBeNull();
    // No approval (Bypass permissions): no push check, CI still gates.
    expect(
      await merge.githubMergeRefusal({
        ...base,
        approval: null,
        bypass: true,
        headCommittedAt: 300,
      })
    ).toBeNull();
    expect(
      await merge.githubMergeRefusal({
        ...base,
        pr: { ...base.pr, draft: true },
      })
    ).toContain("mark_pr_ready first");
    expect(
      await merge.githubMergeRefusal({ ...base, headCommittedAt: 300 })
    ).toContain("before the latest push");
    const failing = ghState({
      approval: approved,
      checks: [{ key: "check:2", name: "lint", status: "failed" }],
    });
    expect(await merge.githubMergeRefusal(failing)).toContain("CI is failing");
    expect(
      await merge.githubMergeRefusal({ ...failing, approval: null })
    ).toContain("CI is failing");
    expect(
      await merge.githubMergeRefusal({
        ...failing,
        approval: { ...approved, overrideCi: true },
      })
    ).toBeNull();
    expect(
      await merge.githubMergeRefusal(
        ghState({
          checks: [{ key: "check:3", name: "e2e", status: "running" }],
        })
      )
    ).toContain("CI has not finished reporting on PR #20 (waiting on: e2e)");
    expect(
      await merge.githubMergeRefusal({
        ...base,
        pr: { ...base.pr, merged: true },
      })
    ).toContain("already merged");
  });

  test("Bypass: never points at a CI override; only exactly named, pre-existing failures stop blocking", async () => {
    const lint = {
      key: "check:4",
      name: "web:lint",
      status: "failed" as const,
    };
    const failing = ghState({
      number: 21,
      checks: [lint, ...PASSED],
      bypass: true,
      mergeWhenBaseRed: "allow_unrelated",
    });
    const refusal = (await merge.githubMergeRefusal(failing)) ?? "";
    expect(refusal).toContain("CI is failing on PR #21 (web:lint)");
    expect(refusal).not.toContain("overrideCi");
    expect(refusal).toContain("delegate a fix");
    const redOnMain = () => Promise.resolve(["web:lint"]);
    // Named exactly and red on the base branch: merges.
    expect(
      await merge.githubMergeRefusal({
        ...failing,
        waived: ["web:lint"],
        baseFailing: redOnMain,
      })
    ).toBeNull();
    // Mentioned in free text only: not waived.
    expect(
      await merge.githubMergeRefusal({
        ...failing,
        waived: [],
        baseFailing: redOnMain,
      })
    ).toContain("Do not retry the merge");
    // Named, but green on the base branch: still blocks.
    expect(
      await merge.githubMergeRefusal({
        ...failing,
        waived: ["web:lint"],
        baseFailing: () => Promise.resolve([]),
      })
    ).toContain("CI is failing on PR #21 (web:lint)");
    // A new failing check that ci_scope doesn't name blocks.
    const typecheck = {
      key: "check:5",
      name: "typecheck",
      status: "failed" as const,
    };
    const mixed =
      (await merge.githubMergeRefusal({
        ...failing,
        checks: [lint, typecheck, ...PASSED],
        waived: ["web:lint"],
        baseFailing: redOnMain,
      })) ?? "";
    expect(mixed).toContain("CI is failing on PR #21 (web:lint, typecheck)");
    // Still waits for running checks.
    expect(
      await merge.githubMergeRefusal({
        ...failing,
        waived: ["web:lint"],
        baseFailing: redOnMain,
        checks: [lint, { key: "check:6", name: "e2e", status: "running" }],
      })
    ).toContain("waiting on: e2e");
  });

  test("Bypass: an approval from before the latest push never blocks the merge", async () => {
    // The approval was given before the thread went to Bypass permissions
    // (approved, unused); then the worker pushed again. Bypass needs none,
    // so the merge goes through.
    const { threadId } = await seedPr("open", "ask", "bypassPermissions");
    const id = await approval(threadId, {
      purpose: { kind: "merge", agent: "fixer" },
      resolvedAt: 50,
    });
    const gate = await run<merge.MergeGate>(merge.mergeGate, {
      threadId,
      agentKey: "fixer",
    });
    expect(gate.policy).toBe("allow");
    expect(gate.approval?.id).toBe(id);
    expect(merge.preMergeRefusal(gate)).toBeNull();
    const pushedAfter = ghState({
      headCommittedAt: 300,
      approval: gate.approval,
      bypass: gate.policy === "allow",
    });
    expect(await merge.githubMergeRefusal(pushedAfter)).toBeNull();
    // The stale approval's CI override doesn't carry over the push: CI gates.
    const failing = ghState({
      headCommittedAt: 300,
      bypass: true,
      approval: gate.approval ? { ...gate.approval, overrideCi: true } : null,
      checks: [{ key: "check:2", name: "lint", status: "failed" }],
    });
    const refusal = (await merge.githubMergeRefusal(failing)) ?? "";
    expect(refusal).toContain("CI is failing");
    expect(refusal).not.toContain("before the latest push");
    expect(refusal).not.toContain("overrideCi");
    // A fresh (after the push) override from a person still counts.
    expect(
      await merge.githubMergeRefusal({
        ...failing,
        approval: {
          id: id as Id<"threadActivities">,
          resolvedAt: 400,
          overrideCi: true,
        },
      })
    ).toBeNull();
  });

  test("outside Bypass, a push after the approval still needs a fresh one", async () => {
    const { threadId } = await seedPr("open", "ask", "default");
    await approval(threadId, {
      purpose: { kind: "merge", agent: "fixer" },
      resolvedAt: 50,
    });
    const gate = await run<merge.MergeGate>(merge.mergeGate, {
      threadId,
      agentKey: "fixer",
    });
    expect(gate.policy).toBe("approval");
    expect(merge.preMergeRefusal(gate)).toBeNull();
    const state = ghState({
      headCommittedAt: 300,
      approval: gate.approval,
      bypass: gate.policy === "allow",
    });
    expect(await merge.githubMergeRefusal(state)).toContain(
      "before the latest push"
    );
    expect(
      await merge.githubMergeRefusal({ ...state, headCommittedAt: 40 })
    ).toBeNull();
  });

  test("the merge gate reads exact waived names from the ci_scope decision", async () => {
    const { threadId } = await seedPr("open", "ask", "bypassPermissions");
    const args = { threadId, agentKey: "fixer" };
    const before = await run<merge.MergeGate>(merge.mergeGate, args);
    expect(before.waived).toEqual([]);
    expect(before.mergeWhenBaseRed).toBe("ask");
    expect(before.undeliveredFeedback).toBe(false);
    await db.patch("threads", threadId, {
      decisions: [
        {
          key: "ci_scope",
          text: "Pre-existing `web:lint` failures (also red on main) are out of scope.",
          checks: ["typecheck"],
          byKey: "handoff",
          at: 1,
        },
      ],
    });
    expect(
      (await run<merge.MergeGate>(merge.mergeGate, args)).waived.sort()
    ).toEqual(["typecheck", "web:lint"]);
  });
});
