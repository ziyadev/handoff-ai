import { describe, expect, test } from "bun:test";
import {
  classifyRunFailure,
  GOOGLE_SIGN_IN_NEEDED,
  isSignInPrompt,
  parseResetTime,
  plainLines,
} from "../src/run-failure.ts";
import { createTurnParser } from "../src/run-stream.ts";

// Message strings are the ones Claude Code prints (2.1.331 binary strings;
// the epoch form from github.com/anthropics/claude-code/issues/2087), see
// src/run-failure.ts.

const NOW = Date.UTC(2026, 10, 24, 10, 0); // 2026-11-24 10:00 UTC
const HOUR = 60 * 60 * 1000;

describe("auth failures -> auth", () => {
  const texts = [
    "Not logged in · Please run /login",
    "OAuth token revoked · Please run /login",
    "Login expired · Please run /login",
    "Login reached its time limit · Please run /login",
    'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired. Please obtain a new token or refresh your existing token."}}',
    "Failed to authenticate: OAuth session expired and could not be refreshed",
    "Failed to authenticate: OAuth token revoked. Please log in again or contact your administrator.",
    "Session expired. Please run /login to sign in again.",
    "API Error: 401 Invalid API key · Please run /login",
    "Invalid bearer token",
    // Copilot / Cursor CLIs
    "The CLI exited with code 1: Error: Authentication token found but could not be validated (401)",
    "The provided API key is invalid.",
  ];
  for (const text of texts) {
    test(text.slice(0, 60), () => {
      expect(classifyRunFailure(text, {}, NOW)).toEqual({ errorCode: "auth" });
    });
  }

  test("the CLI's structured error wins", () => {
    expect(
      classifyRunFailure(
        "Something went wrong",
        { cliError: "authentication_failed" },
        NOW
      )
    ).toEqual({ errorCode: "auth" });
  });
});

describe("usage limits -> usage_limit", () => {
  test("the older epoch form", () => {
    const epoch = Math.floor((NOW + 3 * HOUR) / 1000);
    expect(
      classifyRunFailure(`Claude AI usage limit reached|${epoch}`, {}, NOW)
    ).toEqual({ errorCode: "usage_limit", resetsAt: epoch * 1000 });
  });

  test("the current form, later today", () => {
    expect(
      classifyRunFailure(
        "You've hit your 5-hour limit · resets 3pm (Etc/UTC)",
        {},
        NOW
      )
    ).toEqual({
      errorCode: "usage_limit",
      resetsAt: Date.UTC(2026, 10, 24, 15, 0),
    });
  });

  test("a time already past today means tomorrow", () => {
    const evening = Date.UTC(2026, 10, 24, 16, 0);
    expect(
      parseResetTime("You've hit your 5-hour limit · resets 3pm (UTC)", evening)
    ).toBe(Date.UTC(2026, 10, 25, 15, 0));
  });

  test("minutes and the time zone the CLI printed", () => {
    expect(
      parseResetTime("You've hit your limit · resets 3:30pm (UTC)", NOW)
    ).toBe(Date.UTC(2026, 10, 24, 15, 30));
    // New York is UTC-5 in November.
    expect(
      parseResetTime(
        "You've hit your Opus limit · resets 3pm (America/New_York)",
        NOW
      )
    ).toBe(Date.UTC(2026, 10, 24, 20, 0));
    // Santiago is UTC-3 (summer time) in November.
    expect(
      parseResetTime(
        "Claude usage limit reached. Your limit will reset at 3pm (America/Santiago).",
        NOW
      )
    ).toBe(Date.UTC(2026, 10, 24, 18, 0));
  });

  test("the weekly limit's date form", () => {
    // Paris is UTC+1 in November.
    expect(
      classifyRunFailure(
        "You've hit your weekly limit · resets Nov 27, 9am (Europe/Paris) · progress saved",
        {},
        NOW
      )
    ).toEqual({
      errorCode: "usage_limit",
      resetsAt: Date.UTC(2026, 10, 27, 8, 0),
    });
    expect(
      parseResetTime(
        "You've hit your weekly limit · resets Jan 2, 2027, 9am (UTC)",
        Date.UTC(2026, 11, 28, 12, 0)
      )
    ).toBe(Date.UTC(2027, 0, 2, 9, 0));
  });

  test("no reset time printed: no resetsAt", () => {
    for (const text of [
      "You're out of usage credits",
      "Your org is out of usage · contact your admin",
      "You've hit your monthly spend limit · ask your admin to raise it",
      "5-hour limit reached",
    ]) {
      expect(classifyRunFailure(text, {}, NOW)).toEqual({
        errorCode: "usage_limit",
      });
    }
  });

  test("an implausible reset time is dropped, the code stays", () => {
    expect(
      classifyRunFailure("Claude AI usage limit reached|1000000000", {}, NOW)
    ).toEqual({ errorCode: "usage_limit" });
    expect(parseResetTime("resets 13pm (UTC)", NOW)).toBeUndefined();
    expect(parseResetTime("resets 3pm (Not/AZone)", NOW)).toBe(
      Date.UTC(2026, 10, 24, 15, 0)
    );
  });

  test("structured signals: usage_limit_reached with its reset", () => {
    const resetsAtSeconds = Math.floor((NOW + 2 * HOUR) / 1000);
    expect(
      classifyRunFailure(
        "API Error",
        {
          cliError: "rate_limit",
          apiError: "usage_limit_reached",
          resetsAtSeconds,
        },
        NOW
      )
    ).toEqual({ errorCode: "usage_limit", resetsAt: resetsAtSeconds * 1000 });
  });

  test("structured signals: a rejecting rate_limit_event", () => {
    expect(
      classifyRunFailure(
        "Request failed",
        { cliError: "rate_limit", limitRejected: true },
        NOW
      )
    ).toEqual({ errorCode: "usage_limit" });
  });
});

describe("ordinary failures stay unclassified", () => {
  const texts = [
    'API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"Number of requests has exceeded your rate limit"}}',
    "Server is temporarily limiting requests (not your usage limit) · Rate limited",
    'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}',
    "remote: Permission to octocat/Hello-World.git denied to handoff[bot].\nfatal: unable to access 'https://github.com/octocat/Hello-World.git/': The requested URL returned error: 403",
    "fatal: Authentication failed for 'https://github.com/octocat/Hello-World.git/'",
    "gh: HTTP 401: Bad credentials (https://api.github.com/graphql)",
    "The turn timed out after 60 minutes.",
    "The CLI exited with code 137.",
  ];
  for (const text of texts) {
    test(text.slice(0, 60), () => {
      expect(classifyRunFailure(text, {}, NOW)).toBeUndefined();
    });
  }

  test("a plain rate_limit without a rejecting event", () => {
    expect(
      classifyRunFailure("API Error: 429", { cliError: "rate_limit" }, NOW)
    ).toBeUndefined();
  });
});

describe("stream-json failure signals", () => {
  const lines = (...events: unknown[]): string =>
    `${events.map((event) => JSON.stringify(event)).join("\n")}\n`;

  test("a usage limit turn: signals and text agree", () => {
    const resetsAt = Math.floor((NOW + 5 * HOUR) / 1000);
    const text = "You've hit your 5-hour limit · resets 3pm (Etc/UTC)";
    const parser = createTurnParser("claude-code", "t1-");
    parser.feed(
      lines(
        { type: "system", subtype: "init", session_id: "s1" },
        {
          type: "rate_limit_event",
          rate_limit_info: {
            status: "rejected",
            resetsAt,
            rateLimitType: "five_hour",
          },
          session_id: "s1",
        },
        {
          type: "assistant",
          message: { content: [{ type: "text", text }] },
          error: "rate_limit",
          api_error: "usage_limit_reached",
          api_error_params: {
            rate_limit_info: { status: "rejected", resetsAt },
          },
          session_id: "s1",
        },
        { type: "result", subtype: "success", is_error: true, result: text }
      )
    );
    const summary = parser.summary();
    expect(summary.error).toBe(text);
    expect(summary.signals).toEqual({
      limitRejected: true,
      resetsAtSeconds: resetsAt,
      cliError: "rate_limit",
      apiError: "usage_limit_reached",
    });
    expect(
      classifyRunFailure(summary.error ?? "", summary.signals, NOW)
    ).toEqual({ errorCode: "usage_limit", resetsAt: resetsAt * 1000 });
  });

  test("an expired login", () => {
    const text =
      'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired."}}';
    const parser = createTurnParser("claude-code", "t1-");
    parser.feed(
      lines(
        {
          type: "assistant",
          message: { content: [{ type: "text", text }] },
          error: "authentication_failed",
        },
        { type: "result", subtype: "success", is_error: true, result: text }
      )
    );
    const summary = parser.summary();
    expect(summary.signals).toEqual({ cliError: "authentication_failed" });
    expect(
      classifyRunFailure(summary.error ?? "", summary.signals, NOW)
    ).toEqual({ errorCode: "auth" });
  });

  test("an allowed rate_limit_event leaves no signals", () => {
    const parser = createTurnParser("claude-code", "t1-");
    parser.feed(
      lines({
        type: "rate_limit_event",
        rate_limit_info: { status: "allowed_warning", resetsAt: 1 },
      })
    );
    expect(parser.summary().signals).toBeUndefined();
  });
});

describe("Google CLIs asking to sign in -> auth, never a retry", () => {
  const prompts = [
    // agy without a usable sign-in, like `agy login --no-browser` prints it
    "The CLI exited with code 1: Please visit https://accounts.google.com/o/oauth2/auth?client_id=x.apps.googleusercontent.com&response_type=code to sign in, then enter the authorization code:",
    "Enter the authorization code: ",
    "Waiting for authentication...",
    "Error: authentication required",
    "Request had invalid authentication credentials. Expected OAuth 2 access token",
    GOOGLE_SIGN_IN_NEEDED,
  ];
  for (const text of prompts) {
    test(text.slice(0, 60), () => {
      expect(classifyRunFailure(text, {}, NOW)).toEqual({ errorCode: "auth" });
    });
  }

  test("the CLI's own lines count, the agent's JSON events don't", () => {
    const agentText = `${JSON.stringify({
      event: "step_update",
      step_update: {
        text_delta:
          "Draft: Sign in with Google at https://accounts.google.com/o/oauth2/auth to enter the authorization code:",
      },
    })}\n`;
    expect(isSignInPrompt(plainLines(agentText))).toBe(false);
    expect(
      isSignInPrompt(
        plainLines(
          `${agentText}Open this URL in your browser to sign in:\nhttps://accounts.google.com/o/oauth2/v2/auth?x=1\n`
        )
      )
    ).toBe(true);
  });

  test("the message for a sign-in never asks to paste a code into the chat", () => {
    expect(GOOGLE_SIGN_IN_NEEDED).toContain("Reconnect Google");
    expect(GOOGLE_SIGN_IN_NEEDED).toContain(
      "Never paste sign-in codes into the chat"
    );
  });
});
