import { describe, expect, test } from "bun:test";
import { copyLimitHeaders } from "../src/local/llm-gateway.ts";
import { claudeUsage, createTurnParser } from "../src/run-stream.ts";

// The usage meter's runtime side: the tokens a CLI reports per turn
// (Claude's result line, Codex's turn.completed) and the provider's plan
// limit headers the LLM gateway passes through to the orchestrator.

const lines = (...events: unknown[]) =>
  `${events.map((event) => JSON.stringify(event)).join("\n")}\n`;

describe("turn tokens", () => {
  test("Claude: the whole prompt (cache reads and writes added)", () => {
    expect(
      claudeUsage({
        input_tokens: 10,
        cache_creation_input_tokens: 200,
        cache_read_input_tokens: 3000,
        output_tokens: 45,
      })
    ).toEqual({ inputTokens: 3210, outputTokens: 45 });
    expect(claudeUsage({ input_tokens: 5 })).toBeUndefined();
    expect(claudeUsage("nope")).toBeUndefined();
  });

  test("Claude's result line lands in the turn summary", () => {
    const parser = createTurnParser("claude-code", "t-");
    parser.feed(
      lines({
        type: "result",
        subtype: "success",
        result: "Done.",
        total_cost_usd: 0.01,
        usage: { input_tokens: 7, output_tokens: 3 },
      })
    );
    parser.finish();
    expect(parser.summary().usage).toEqual({ inputTokens: 7, outputTokens: 3 });
  });

  test("Codex's turn.completed usage lands in the turn summary", () => {
    const parser = createTurnParser("codex", "t-");
    parser.feed(
      lines(
        { type: "thread.started", thread_id: "th_1" },
        {
          type: "turn.completed",
          usage: {
            input_tokens: 900,
            cached_input_tokens: 800,
            output_tokens: 12,
          },
        }
      )
    );
    parser.finish();
    expect(parser.summary().usage).toEqual({
      inputTokens: 900,
      outputTokens: 12,
    });
  });
});

describe("gateway limit headers", () => {
  test("only the plan-limit headers pass through", () => {
    const to = new Headers();
    copyLimitHeaders(
      {
        "anthropic-ratelimit-unified-5h-utilization": "0.5",
        "anthropic-ratelimit-unified-status": "allowed",
        "x-codex-primary-used-percent": "12",
        "retry-after": "30",
        "set-cookie": "secret=1",
        authorization: "Bearer x",
      },
      to
    );
    expect(Object.fromEntries(to.entries())).toEqual({
      "anthropic-ratelimit-unified-5h-utilization": "0.5",
      "anthropic-ratelimit-unified-status": "allowed",
      "x-codex-primary-used-percent": "12",
      "retry-after": "30",
    });
  });
});
