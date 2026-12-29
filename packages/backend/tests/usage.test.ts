import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FakeDb } from "./fake-db";

// The usage meter (usageModel.ts, usage.ts, usageTurn.ts): plan limits read
// only from what the provider's headers say, per-agent day rows summed into
// today and this week, and the overview Settings > Usage reads.

const ORG = "org_1";
const active = () => ({
  userId: "user_dana",
  access: { organization: { id: ORG } },
  permissions: { team: ["manage"], thread: ["create"] },
  isFallback: false,
});

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

const {
  dayKey,
  lastDays,
  loginOfModel,
  parsePlanLimits,
  summarizeUsage,
  WARN_PERCENT,
} = await import("../convex/usageModel");
const usage = await import("../convex/usage");
const { errorResponse, stepHeaders, turnLogin } = await import(
  "../convex/usageTurn"
);

const NOW = Date.parse("2026-12-29T12:00:00Z");
const S = 1000;

describe("parsePlanLimits", () => {
  test("Claude's unified 5-hour and weekly windows, as fractions", () => {
    const report = parsePlanLimits(
      {
        "anthropic-ratelimit-unified-status": "allowed",
        "anthropic-ratelimit-unified-5h-utilization": "0.42",
        "anthropic-ratelimit-unified-5h-reset": String(NOW / S + 3600),
        "anthropic-ratelimit-unified-7d-utilization": "0.1",
        "anthropic-ratelimit-unified-7d-reset": String(NOW / S + 86_400),
      },
      { now: NOW }
    );
    expect(report).toEqual({
      status: "ok",
      windows: [
        {
          id: "5h",
          label: "5-hour",
          usedPercent: 42,
          resetsAt: NOW + 3_600_000,
        },
        {
          id: "7d",
          label: "Weekly",
          usedPercent: 10,
          resetsAt: NOW + 86_400_000,
        },
      ],
    });
  });

  test("a window at the warning level warns; allowed_warning does too", () => {
    const high = parsePlanLimits(
      { "Anthropic-RateLimit-Unified-5h-Utilization": "0.86" },
      { now: NOW }
    );
    expect(high?.status).toBe("warning");
    expect(high?.windows[0]?.usedPercent).toBeGreaterThanOrEqual(WARN_PERCENT);
    const said = parsePlanLimits(
      {
        "anthropic-ratelimit-unified-status": "allowed_warning",
        "anthropic-ratelimit-unified-5h-utilization": "0.5",
      },
      { now: NOW }
    );
    expect(said?.status).toBe("warning");
  });

  test("rejected: limited, with the window and when it resets", () => {
    const report = parsePlanLimits(
      {
        "anthropic-ratelimit-unified-status": "rejected",
        "anthropic-ratelimit-unified-5h-status": "rejected",
        "anthropic-ratelimit-unified-5h-utilization": "1",
        "anthropic-ratelimit-unified-5h-reset": String(NOW / S + 1800),
        "anthropic-ratelimit-unified-reset": String(NOW / S + 1800),
      },
      { now: NOW, status: 429 }
    );
    expect(report?.status).toBe("limited");
    expect(report?.limitedWindow).toBe("5h");
    expect(report?.resetsAt).toBe(NOW + 1_800_000);
  });

  test("Codex primary and secondary windows by their length", () => {
    const report = parsePlanLimits(
      {
        "x-codex-primary-used-percent": "35",
        "x-codex-primary-window-minutes": "300",
        "x-codex-primary-reset-after-seconds": "600",
        "x-codex-secondary-used-percent": "81.5",
        "x-codex-secondary-window-minutes": "10080",
        "x-codex-secondary-reset-at": String(NOW / S + 7200),
      },
      { now: NOW }
    );
    expect(report).toEqual({
      status: "warning",
      windows: [
        {
          id: "primary",
          label: "5-hour",
          usedPercent: 35,
          resetsAt: NOW + 600_000,
        },
        {
          id: "secondary",
          label: "Weekly",
          usedPercent: 81.5,
          resetsAt: NOW + 7_200_000,
        },
      ],
    });
  });

  test("no limit headers: nothing (never a guess)", () => {
    expect(
      parsePlanLimits({ "content-type": "text/event-stream" }, { now: NOW })
    ).toBeUndefined();
  });

  test("a bare 429 is limited, resetting when retry-after says", () => {
    expect(
      parsePlanLimits({ "retry-after": "120" }, { now: NOW, status: 429 })
    ).toEqual({ status: "limited", windows: [], resetsAt: NOW + 120_000 });
  });

  test("out-of-range numbers are clamped, garbage ignored", () => {
    const report = parsePlanLimits(
      {
        "anthropic-ratelimit-unified-5h-utilization": "1.7",
        "anthropic-ratelimit-unified-7d-utilization": "lots",
      },
      { now: NOW }
    );
    expect(report?.windows).toEqual([
      { id: "5h", label: "5-hour", usedPercent: 100 },
    ]);
    expect(report?.status).toBe("limited");
  });
});

describe("aggregation", () => {
  test("days and logins", () => {
    expect(dayKey(NOW)).toBe("2026-12-29");
    expect(lastDays("2026-12-29", 3)).toEqual([
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
    ]);
    expect(lastDays("2027-01-01", 2)).toEqual(["2026-12-31", "2027-01-01"]);
    expect(loginOfModel("anthropic/claude-sonnet-5-6")).toBe("anthropic");
    expect(loginOfModel("glm")).toBeUndefined();
  });

  test("today and the week per agent, busiest first, old days ignored", () => {
    const row = (agentKey: string, day: string, tokens: number, runs = 1) => ({
      agentKey,
      day,
      inputTokens: tokens,
      outputTokens: 10,
      runs,
    });
    const summary = summarizeUsage(
      [
        row("role:a", "2026-12-29", 100),
        row("role:a", "2026-12-27", 50, 2),
        row("role:a", "2026-12-01", 9999),
        row("orchestrator:b", "2026-12-29", 1000),
      ],
      "2026-12-29"
    );
    expect(summary.map((agent) => agent.agentKey)).toEqual([
      "orchestrator:b",
      "role:a",
    ]);
    const [, a] = summary;
    expect(a?.today).toEqual({
      inputTokens: 100,
      outputTokens: 10,
      runs: 1,
      tokens: 110,
    });
    expect(a?.week.tokens).toBe(170);
    expect(a?.week.runs).toBe(3);
    expect(a?.days).toHaveLength(7);
    expect(a?.days.at(-3)).toEqual({ day: "2026-12-27", runs: 2, tokens: 60 });
    expect(a?.days.at(-2)).toEqual({ day: "2026-12-28", runs: 0, tokens: 0 });
  });
});

describe("turn headers", () => {
  test("the last step's headers and the answering login", () => {
    const headers = stepHeaders([
      { response: { headers: { a: "1" } } },
      {
        response: {
          headers: { "x-handoff-model": "openai-codex/gpt-6.2-sol" },
        },
      },
      { response: {} },
    ] as never);
    expect(headers).toEqual({ "x-handoff-model": "openai-codex/gpt-6.2-sol" });
    expect(turnLogin(headers, "anthropic/claude-sonnet-5-6")).toBe(
      "openai-codex"
    );
    expect(turnLogin(undefined, "anthropic/claude-sonnet-5-6")).toBe(
      "anthropic"
    );
  });

  test("a failed call's headers through a retry error", () => {
    const apiError = Object.assign(new Error("429"), {
      statusCode: 429,
      responseHeaders: { "retry-after": "5" },
    });
    const retry = Object.assign(new Error("retries"), { lastError: apiError });
    expect(errorResponse(retry)).toEqual({
      headers: { "retry-after": "5" },
      status: 429,
    });
    expect(errorResponse(new Error("plain"))).toBeUndefined();
  });
});

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const run = async <T>(fn: unknown, args: unknown) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

let db: FakeDb;
let ctx: Record<string, unknown>;

beforeEach(() => {
  db = new FakeDb();
  ctx = { db };
});

describe("recording and the overview", () => {
  test("turns add up on the agent's day; the overview names the agent", async () => {
    const orchestratorId = await db.insert("orchestrators", {
      organizationId: ORG,
      name: "Handoff",
      slug: "handoff",
      modelId: "anthropic/claude-sonnet-5-6",
      revision: 1,
      archivedAt: undefined,
      position: 0,
    });
    const turn = {
      organizationId: ORG,
      agentKey: `orchestrator:${orchestratorId}`,
      inputTokens: 100,
      outputTokens: 20,
      cachedInputTokens: 0,
      costUsd: 0,
    };
    await run(usage.recordTurn, turn);
    await run(usage.recordTurn, {
      ...turn,
      limits: {
        login: "anthropic",
        report: {
          status: "warning",
          windows: [{ id: "5h", label: "5-hour", usedPercent: 86 }],
        },
      },
    });
    const rows = db.rows("agentUsageDays");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      inputTokens: 200,
      outputTokens: 40,
      runs: 2,
    });

    const today = dayKey(Date.now());
    const overview = await run<{
      agents: { name: string; today: { tokens: number; runs: number } }[];
      logins: { login: string; label: string; status: string }[];
    }>(usage.overview, { today });
    expect(overview.agents).toEqual([
      expect.objectContaining({
        name: "Handoff",
        kind: "orchestrator",
        login: "anthropic",
        today: { inputTokens: 200, outputTokens: 40, runs: 2, tokens: 240 },
      }),
    ]);
    expect(overview.logins).toEqual([
      expect.objectContaining({
        login: "anthropic",
        label: "Claude",
        status: "warning",
        kind: "orchestrator",
      }),
    ]);
  });

  test("a bare 429 keeps the last numbers and marks when it was hit", async () => {
    await run(usage.reportLimits, {
      organizationId: ORG,
      login: "anthropic",
      report: {
        status: "warning",
        windows: [{ id: "5h", label: "5-hour", usedPercent: 90 }],
      },
    });
    await run(usage.reportLimits, {
      organizationId: ORG,
      login: "anthropic",
      report: { status: "limited", windows: [], resetsAt: NOW },
    });
    const [row] = db.rows("planLimits");
    expect(row).toMatchObject({
      status: "limited",
      resetsAt: NOW,
      windows: [{ id: "5h", label: "5-hour", usedPercent: 90 }],
    });
    expect(typeof row?.limitedAt).toBe("number");
  });

  test("a worker harness past its limit shows as the agents' login", async () => {
    await db.insert("harnessCapacity", {
      organizationId: ORG,
      harnessId: "claude-code",
      limitedUntil: NOW,
      limitHitAt: NOW - 60_000,
    });
    const overview = await run<{ logins: unknown[] }>(usage.overview, {
      today: "2026-12-29",
    });
    expect(overview.logins).toEqual([
      expect.objectContaining({
        login: "claude-code",
        label: "Claude Code",
        status: "limited",
        resetsAt: NOW,
        kind: "agents",
      }),
    ]);
  });
});
