import { describe, expect, test } from "bun:test";
import {
  classifyFailure,
  PROBE_TOKEN,
  parseClaudeOutput,
  parseCodexOutput,
  probeResult,
} from "../src/probe.ts";

const claudeJson = (fields: Record<string, unknown>): string =>
  JSON.stringify({ type: "result", subtype: "success", ...fields });

const jsonl = (...events: unknown[]): string =>
  events.map((event) => JSON.stringify(event)).join("\n");

describe("parseClaudeOutput", () => {
  test("reads the reply of a successful run", () => {
    const stdout = claudeJson({
      result: PROBE_TOKEN,
      is_error: false,
      api_error_status: null,
    });
    expect(parseClaudeOutput(stdout, "", 0)).toEqual({ reply: PROBE_TOKEN });
  });

  test("reports is_error results as failures", () => {
    const stdout = claudeJson({
      result: "Not logged in · Please run /login",
      is_error: true,
    });
    const outcome = parseClaudeOutput(stdout, "", 0);
    expect(outcome.reply).toBeUndefined();
    expect(classifyFailure(outcome.failure ?? "")).toBe("not_logged_in");
  });

  test("adds the API status to failures", () => {
    const stdout = claudeJson({
      result: "API Error",
      is_error: true,
      api_error_status: 429,
    });
    const outcome = parseClaudeOutput(stdout, "", 1);
    expect(outcome.failure).toBe("API Error (HTTP 429)");
    expect(classifyFailure(outcome.failure ?? "")).toBe("rate_limited");
  });

  test("falls back to stderr when stdout isn't JSON", () => {
    expect(parseClaudeOutput("", "boom", 1)).toEqual({ failure: "boom" });
  });
});

describe("parseCodexOutput", () => {
  test("takes the last agent message", () => {
    const stdout = jsonl(
      { type: "thread.started", thread_id: "t" },
      { type: "turn.started" },
      {
        type: "item.completed",
        item: { id: "item_0", type: "agent_message", text: PROBE_TOKEN },
      },
      { type: "turn.completed", usage: {} }
    );
    expect(parseCodexOutput(stdout, "", 0)).toEqual({ reply: PROBE_TOKEN });
  });

  test("prefers turn.failed over transient errors", () => {
    const stdout = jsonl(
      { type: "error", message: "Reconnecting... 1/5 (stream error)" },
      {
        type: "turn.failed",
        error: { message: "unexpected status 401 Unauthorized" },
      }
    );
    const outcome = parseCodexOutput(`${stdout}\nnot json`, "", 1);
    expect(outcome.failure).toBe("unexpected status 401 Unauthorized");
    expect(classifyFailure(outcome.failure ?? "")).toBe("not_logged_in");
  });

  test("uses stderr when there are no events", () => {
    expect(parseCodexOutput("", "crashed", 2)).toEqual({ failure: "crashed" });
  });
});

describe("classifyFailure", () => {
  test.each([
    ["You've hit your usage limit. Try again at 5pm.", "rate_limited"],
    ["429 Too Many Requests", "rate_limited"],
    [
      "Your access token could not be refreshed. Please log out and sign in again.",
      "not_logged_in",
    ],
    ["refresh_token_reused", "not_logged_in"],
    ["connection reset by peer", "internal"],
  ])("%s -> %s", (text, code) => {
    expect(classifyFailure(text)).toBe(code);
  });
});

describe("probeResult", () => {
  test("passes when the reply contains the token", () => {
    const result = probeResult({ reply: ` ${PROBE_TOKEN}\n` }, 1200, {
      email: "a@b.c",
    });
    expect(result).toEqual({
      ok: true,
      reply: PROBE_TOKEN,
      durationMs: 1200,
      account: { email: "a@b.c" },
    });
  });

  test("fails on another reply", () => {
    const result = probeResult({ reply: "Sure!" }, 10);
    expect(result.ok).toBe(false);
    expect(result.reply).toBe("Sure!");
    expect(result.error?.code).toBe("internal");
  });

  test("maps failures to error codes and redacts them", () => {
    const result = probeResult(
      {
        failure: "401 Unauthorized for sk-ant-oat01-abcdefghijklmnopqrstuvwxyz",
      },
      10
    );
    expect(result.error?.code).toBe("not_logged_in");
    expect(result.error?.message).not.toContain("sk-ant-oat01");
  });
});
