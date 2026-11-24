import { describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import type { ActionCtx } from "../convex/_generated/server";
import type { HandoffAccess } from "../convex/orchestratorHandoff";
import { runHandoffCall } from "../convex/orchestratorHandoff";
import {
  lastRequester,
  PARKED_BLOCKED_TOOL_NAMES,
  PARKED_HANDOFF_REFUSAL,
  PARKED_TOOL_NAMES,
  parkedHandoff,
  parkedRules,
  parkedToolset,
  readOnlyGrant,
} from "../convex/orchestratorParked";
import { buildPlanningTools } from "../convex/orchestratorPlanning";
import type { ToolScope } from "../convex/orchestratorTools";
import {
  buildOrchestratorTools,
  newTurnState,
  toolNamesFor,
} from "../convex/orchestratorTools";

// The parked turn's server-side allowlist (orchestratorParked.ts): which
// tools a lead gets on a thread parked in Backlog, handoff_call limited to
// registry reads, the narrowed Handoff grant, and the per-turn rules.

const THREAD_ID = "threads:1" as ToolScope["threadId"];
const PLANNING = [
  "update_thread",
  "schedule_start",
  "cancel_scheduled_start",
  "set_priority",
  "start_thread",
];
const NOW = Date.UTC(2026, 10, 24, 12, 0); // a Tuesday

/** A ctx that fails the test if anything reaches the backend. */
const noBackend = {
  runMutation: (ref: unknown) => {
    throw new Error(`unexpected call ${getFunctionName(ref as never)}`);
  },
  runQuery: (ref: unknown) => {
    throw new Error(`unexpected call ${getFunctionName(ref as never)}`);
  },
} as unknown as ActionCtx;

const scopeWith = (handoff?: HandoffAccess): ToolScope => ({
  threadId: THREAD_ID,
  turn: newTurnState(),
  describeState: () => Promise.resolve(""),
  ...(handoff ? { handoff } : {}),
});

const writeAccess: HandoffAccess = {
  grant: { mode: "write", tools: [] },
  autonomous: true,
  organizationId: "org_1",
  threadKey: "HND-1",
};

type Tools = Record<string, { execute?: (...args: unknown[]) => unknown }>;
const exec = async (tools: Tools, name: string, input: unknown) =>
  (await tools[name]?.execute?.(input, {})) as Record<string, unknown>;

/** A fake tool that records its calls. */
const fakeTool = (calls: unknown[], result: unknown = { ok: true }) => ({
  description: "fake",
  inputSchema: {},
  execute: (input: unknown) => {
    calls.push(input);
    return Promise.resolve(result);
  },
});

describe("the parked allowlist", () => {
  test("every lead tool is classified: allowed or blocked, never both", () => {
    const leadTools = [
      ...toolNamesFor(false),
      ...PLANNING,
      "merge_pull_request",
    ];
    for (const name of leadTools) {
      const allowed = PARKED_TOOL_NAMES.has(name);
      const blocked = PARKED_BLOCKED_TOOL_NAMES.has(name);
      expect({ name, classified: allowed !== blocked }).toEqual({
        name,
        classified: true,
      });
    }
    for (const name of [
      "delegate",
      "message_worker",
      "open_pull_request",
      "mark_pr_ready",
      "hand_off",
      "merge_pull_request",
      "request_approval",
      "update_role",
    ]) {
      expect(PARKED_TOOL_NAMES.has(name)).toBe(false);
    }
  });

  test("parkedToolset drops everything off the list, integration MCP tools included", () => {
    const calls: unknown[] = [];
    const all: Tools = {};
    for (const name of [
      ...toolNamesFor(false),
      ...PLANNING,
      "merge_pull_request",
      "sentry__search_issues",
      "github__create_issue",
    ]) {
      all[name] = fakeTool(calls);
    }
    const kept = parkedToolset(noBackend, scopeWith(), all as never);
    expect(Object.keys(kept).sort()).toEqual(
      [...toolNamesFor(false), ...PLANNING]
        .filter((name) => PARKED_TOOL_NAMES.has(name))
        .sort()
    );
    expect(kept.delegate).toBeUndefined();
    expect(kept.sentry__search_issues).toBeUndefined();
    expect(kept.merge_pull_request).toBeUndefined();
  });

  test("the real lead toolset loses delegate, workers, PRs and hand-offs", () => {
    const scope = scopeWith(parkedHandoff(writeAccess));
    const kept = parkedToolset(
      noBackend,
      scope,
      buildOrchestratorTools(noBackend, scope)
    );
    for (const name of PARKED_BLOCKED_TOOL_NAMES) {
      expect(kept[name]).toBeUndefined();
    }
    expect(kept.post_message).toBeDefined();
    expect(kept.handoff_call).toBeDefined();
  });
});

describe("handoff_call while parked", () => {
  test("registry writes are refused before anything runs; reads pass", async () => {
    const calls: unknown[] = [];
    const turn = newTurnState();
    const kept = parkedToolset(noBackend, { ...scopeWith(), turn }, {
      handoff_call: fakeTool(calls, { ok: true, result: "rows" }),
    } as never) as Tools;
    for (const tool of [
      "threads_create",
      "threads_set_status",
      "threads_schedule_start",
      "roles_update",
      "no_such_tool",
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: sequential refusals.
      expect(await exec(kept, "handoff_call", { tool, input: {} })).toEqual({
        ok: false,
        error: PARKED_HANDOFF_REFUSAL,
      });
    }
    expect(calls).toEqual([]);
    expect(turn.toolCalls).toHaveLength(5);
    expect(
      await exec(kept, "handoff_call", { tool: "threads_list", input: {} })
    ).toEqual({ ok: true, result: "rows" });
    expect(calls).toHaveLength(1);
  });

  test("the real handoff_call refuses creating a thread even in Bypass", async () => {
    const scope = scopeWith(parkedHandoff(writeAccess));
    const kept = parkedToolset(
      noBackend,
      scope,
      buildOrchestratorTools(noBackend, scope)
    ) as Tools;
    expect(
      await exec(kept, "handoff_call", {
        tool: "threads_create",
        input: { title: "Split it", brief: "x" },
      })
    ).toEqual({ ok: false, error: PARKED_HANDOFF_REFUSAL });
  });

  test("the narrowed grant refuses writes inside runHandoffCall too", async () => {
    const access = parkedHandoff(writeAccess);
    expect(access).toMatchObject({
      grant: { mode: "read" },
      autonomous: false,
      planMode: true,
    });
    if (!access) {
      throw new Error("expected access");
    }
    const handoffScope = {
      threadId: THREAD_ID,
      actorKey: "handoff",
      handoff: access,
      turn: { actions: [] },
    };
    for (const tool of ["threads_create", "roles_update", "threads_assign"]) {
      // biome-ignore lint/performance/noAwaitInLoops: sequential refusals.
      await expect(
        runHandoffCall(noBackend, handoffScope, { tool, input: {} })
      ).rejects.toThrow("read-only");
    }
  });

  test("readOnlyGrant keeps only read tools", () => {
    expect(readOnlyGrant({ mode: "off", tools: [] })).toEqual({
      mode: "off",
      tools: [],
    });
    expect(readOnlyGrant({ mode: "write", tools: [] })).toEqual({
      mode: "read",
      tools: [],
    });
    expect(
      readOnlyGrant({
        mode: "custom",
        tools: ["threads_list", "threads_create", "roles_update"],
      })
    ).toEqual({ mode: "custom", tools: ["threads_list"] });
    expect(parkedHandoff(undefined)).toBeUndefined();
  });
});

describe("parked replies and set_status", () => {
  test("a set_status note is posted as a parked reply after the status changed", async () => {
    const posted: string[] = [];
    const ctx = {
      runMutation: (ref: unknown, args: { text: string }) => {
        expect(getFunctionName(ref as never)).toBe(
          "orchestratorParked:postReply"
        );
        posted.push(args.text);
        return Promise.resolve("threadActivities:1");
      },
    } as unknown as ActionCtx;
    const statusCalls: unknown[] = [];
    const turn = newTurnState();
    const kept = parkedToolset(ctx, { ...scopeWith(), turn }, {
      set_status: fakeTool(statusCalls, { ok: true, status: "cancelled" }),
    } as never) as Tools;
    expect(
      await exec(kept, "set_status", {
        status: "cancelled",
        note: "@dana, closing it as you asked.",
      })
    ).toEqual({ ok: true, status: "cancelled" });
    expect(statusCalls).toEqual([{ status: "cancelled" }]);
    expect(posted).toEqual(["@dana, closing it as you asked."]);
    expect(turn.posted).toBe(1);
  });
});

describe("rules and requester", () => {
  test("parkedRules carry now, the weekday and the requester's zone", () => {
    const rules = parkedRules({
      now: NOW,
      requester: { name: "Dana Lee", timezone: "Europe/Paris" },
    });
    expect(rules).toContain("2026-11-24T12:00:00.000Z (Tuesday, UTC)");
    expect(rules).toContain("Dana Lee's time zone: Europe/Paris.");
    expect(rules).toContain("start_thread ONLY");
    expect(parkedRules({ now: NOW })).toContain(
      "time zone is unknown: use UTC and say so"
    );
  });

  test("lastRequester is the latest human message's sender", () => {
    expect(
      lastRequester([
        { kind: "human-message", payload: { userId: "user_a" } },
        { kind: "ci" },
        { kind: "human-message", payload: { userId: "user_b" } },
        { kind: "worker-finished", payload: { userId: "user_c" } },
      ])
    ).toBe("user_b");
    expect(lastRequester([{ kind: "ci" }])).toBeUndefined();
  });

  test("planning tools: update_thread only outside Backlog, none for specialists", () => {
    const base = {
      threadId: THREAD_ID,
      turn: newTurnState(),
      report: () => Promise.resolve(),
    };
    expect(
      Object.keys(buildPlanningTools(noBackend, { ...base, parked: false }))
    ).toEqual(["update_thread"]);
    expect(
      Object.keys(
        buildPlanningTools(noBackend, { ...base, parked: true, agentKey: "qa" })
      )
    ).toEqual([]);
  });
});
