import { describe, expect, test } from "bun:test";
import {
  classifyFailure,
  PROBE_TOKEN,
  parseClaudeOutput,
  parseCodexOutput,
  parseCopilotOutput,
  parseCursorOutput,
  probeResult,
} from "../src/probe.ts";
import { parseCursorStatus } from "../src/token-probe.ts";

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
    expect(classifyFailure(outcome.failure ?? "")).toBe("invalid_token");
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
    expect(classifyFailure(outcome.failure ?? "")).toBe("invalid_token");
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
      "invalid_token",
    ],
    ["refresh_token_reused", "invalid_token"],
    [
      "Failed to authenticate. API Error: 401 OAuth access token is invalid. (HTTP 401)",
      "invalid_token",
    ],
    [
      "Error: Authentication token found but could not be validated. Failed to fetch PAT user login (401): GitHub returned: Bad credentials",
      "invalid_token",
    ],
    [
      "Warning: The provided API key is invalid. The API key was loaded from the CURSOR_API_KEY environment variable.",
      "invalid_token",
    ],
    ["API Error: 403 permission_error (HTTP 403)", "forbidden"],
    [
      "You are not authorized to use Copilot. Ask your admin for a seat.",
      "forbidden",
    ],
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
    expect(result.error?.code).toBe("invalid_token");
    expect(result.error?.message).not.toContain("sk-ant-oat01");
  });
});

describe("parseCopilotOutput", () => {
  test("stdout is the reply with --silent", () => {
    expect(parseCopilotOutput(`${PROBE_TOKEN}\n`, "", 0)).toEqual({
      reply: PROBE_TOKEN,
    });
  });

  test("a failed run reports stderr", () => {
    const stderr =
      "Error: Authentication token found but could not be validated.\n  Failed to fetch PAT user login (401): GitHub returned: Bad credentials";
    const outcome = parseCopilotOutput("", stderr, 1);
    expect(outcome.reply).toBeUndefined();
    expect(classifyFailure(outcome.failure ?? "")).toBe("invalid_token");
  });

  test("an empty answer is a failure", () => {
    expect(parseCopilotOutput("", "", 0).failure).toBe("copilot exited 0.");
  });
});

describe("parseCursorOutput", () => {
  test("reads the result object", () => {
    const stdout = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: PROBE_TOKEN,
    });
    expect(parseCursorOutput(stdout, "", 0)).toEqual({ reply: PROBE_TOKEN });
  });

  test("an is_error result is a failure", () => {
    const stdout = JSON.stringify({ is_error: true, result: "Rate limited" });
    expect(parseCursorOutput(stdout, "", 1)).toEqual({
      failure: "Rate limited",
    });
  });

  test("plain text errors are failures", () => {
    const outcome = parseCursorOutput(
      "\u001b[33m⚠ Warning: The provided API key is invalid.\u001b[0m",
      "",
      1
    );
    expect(classifyFailure(outcome.failure ?? "")).toBe("invalid_token");
  });

  test("reads the email from status --format json", () => {
    expect(
      parseCursorStatus(
        JSON.stringify({ isAuthenticated: true, email: "dev@example.com" })
      )
    ).toEqual({ email: "dev@example.com" });
    expect(
      parseCursorStatus(JSON.stringify({ isAuthenticated: false }))
    ).toBeUndefined();
    expect(parseCursorStatus("nope")).toBeUndefined();
  });
});

describe("probeResult secrets", () => {
  test("scrubs the exact token a run used, whatever its shape", () => {
    const secret = "opaque-secret-value-123456";
    const result = probeResult(
      { failure: `echoed ${secret} back`, reply: `x ${secret}` },
      5,
      undefined,
      secret
    );
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  test("strips ANSI colours from messages", () => {
    const result = probeResult({ failure: "\u001b[33mbad key\u001b[0m" }, 5);
    expect(result.error?.message).not.toContain("\u001b");
  });
});
