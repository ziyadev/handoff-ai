import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { ORCHESTRATOR_BROWSER_TOOLS } from "../convex/browserToolNames";
import {
  accessOf,
  BROWSER_CALL_MAX_MS,
  BROWSER_CALL_MIN_MS,
  BROWSER_CALL_RESERVE_MS,
  BROWSER_INSTRUCTIONS,
  browserCallTimeoutMs,
  browserLiveLabel,
  browserTimeoutText,
  browserTokenFor,
  eitherSignal,
  forOrchestrator,
  NO_TIME_TEXT,
  rpcOf,
} from "../convex/orchestratorBrowser";
import { MODEL_SILENCE_MS, TURN_BUDGET_MS } from "../convex/orchestratorLive";

// Handoff's own agents in Convex (the lead of a chat or a task) get the
// browser through the runtime's same proxy as helper agents
// (orchestratorBrowser.ts): the token, the access, what they may call.

/** The runtime's browserToken (packages/runtime/src/local/browser.ts). */
const runtimeToken = (secret: string, label: string): string =>
  createHmac("sha256", secret).update(label).digest("base64url");

describe("the runtime's own token", () => {
  test("each access signs the runtime's label", async () => {
    const secret = "s3cret-for-tests";
    expect(await browserTokenFor(secret, "act")).toBe(
      runtimeToken(secret, "handoff-browser")
    );
    expect(await browserTokenFor(secret, "look")).toBe(
      runtimeToken(secret, "handoff-browser:look")
    );
    expect(await browserTokenFor(secret, "approved")).toBe(
      runtimeToken(secret, "handoff-browser:approved")
    );
  });
});

describe("access", () => {
  test("Plan only looks; a person's unused yes is approved; else act", () => {
    expect(accessOf({ approvalId: null, lookOnly: true })).toBe("look");
    expect(accessOf({ approvalId: null, lookOnly: false })).toBe("act");
    expect(
      accessOf({
        // biome-ignore lint/suspicious/noExplicitAny: an id stand-in.
        approvalId: "approval1" as any,
        lookOnly: false,
      })
    ).toBe("approved");
  });
});

describe("tools and words", () => {
  test("opening tabs, going to pages, clicking, typing and reading", () => {
    for (const name of [
      "browser_tabs",
      "browser_navigate",
      "browser_click",
      "browser_type",
      "browser_fill_form",
      "browser_snapshot",
    ]) {
      expect(ORCHESTRATOR_BROWSER_TOOLS).toContain(name);
    }
    // Code on the page is never an orchestrator's.
    expect(ORCHESTRATOR_BROWSER_TOOLS).not.toContain("browser_evaluate");
    expect(ORCHESTRATOR_BROWSER_TOOLS).not.toContain("browser_run_code_unsafe");
  });

  test("the instructions say to use it, never that it can't", () => {
    expect(BROWSER_INSTRUCTIONS).toContain("browser_");
    expect(BROWSER_INSTRUCTIONS).toContain("password");
    expect(BROWSER_INSTRUCTIONS).toContain("Never tell the person you can't");
  });

  test("live labels say what the step does", () => {
    expect(
      browserLiveLabel("browser_navigate", { url: "https://x.com/home" })
    ).toBe("Opening x.com");
    expect(
      browserLiveLabel("browser_click", { element: "Post", ref: "e4" })
    ).toBe("Browser · click “Post”");
  });

  test("an Ask me first refusal names the approval purpose to ask for", () => {
    expect(
      forOrchestrator("Ask me first: call request_approval, then try again.")
    ).toContain('{kind: "mcp_write", tool: "browser"}');
    expect(forOrchestrator("Page didn't load.")).toBe("Page didn't load.");
  });

  test("answers parse as JSON or server-sent events", () => {
    const json = '{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}';
    expect(rpcOf(json).result?.tools).toEqual([]);
    expect(rpcOf(`event: message\ndata: ${json}\n\n`).result?.tools).toEqual(
      []
    );
  });
});

describe("a browser call is bounded", () => {
  test("each call has at most BROWSER_CALL_MAX_MS, under the model's silence clock", () => {
    expect(browserCallTimeoutMs(undefined)).toBe(BROWSER_CALL_MAX_MS);
    expect(browserCallTimeoutMs(10 * 60_000)).toBe(BROWSER_CALL_MAX_MS);
    // A call that runs long ends as a tool error, never as a "stalled model".
    expect(BROWSER_CALL_MAX_MS).toBeLessThan(MODEL_SILENCE_MS);
  });

  test("near the end of a turn a call gets only what leaves time to answer", () => {
    expect(browserCallTimeoutMs(60_000)).toBe(60_000 - BROWSER_CALL_RESERVE_MS);
    expect(
      browserCallTimeoutMs(BROWSER_CALL_RESERVE_MS + BROWSER_CALL_MIN_MS)
    ).toBe(BROWSER_CALL_MIN_MS);
    // No time left: the call isn't started (it couldn't finish in the turn).
    expect(browserCallTimeoutMs(BROWSER_CALL_RESERVE_MS)).toBeUndefined();
    expect(browserCallTimeoutMs(0)).toBeUndefined();
  });

  test("a bounded call always ends before the turn's own clock cuts it off", () => {
    for (let left = 0; left <= TURN_BUDGET_MS; left += 1000) {
      const bound = browserCallTimeoutMs(left);
      if (bound !== undefined) {
        expect(bound).toBeLessThanOrEqual(left - BROWSER_CALL_RESERVE_MS);
      }
    }
  });

  test("a timeout says which action and what to do next", () => {
    const text = browserTimeoutText("Opening shop.example", 75_000);
    expect(text).toContain("75 s");
    expect(text).toContain("Opening shop.example");
    expect(text).toContain("take a snapshot");
    expect(NO_TIME_TEXT).toContain("next turn");
  });

  test("the call ends with whichever comes first: its time or the turn's abort", () => {
    const time = new AbortController();
    const turn = new AbortController();
    const both = eitherSignal(time.signal, turn.signal);
    expect(both.aborted).toBe(false);
    turn.abort(new Error("orchestrator turn stopped"));
    expect(both.aborted).toBe(true);
    expect((both.reason as Error).message).toBe("orchestrator turn stopped");
    const done = new AbortController();
    done.abort(new Error("already"));
    expect(
      eitherSignal(new AbortController().signal, done.signal).aborted
    ).toBe(true);
  });
});
