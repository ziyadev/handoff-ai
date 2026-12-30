import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import {
  accessOf,
  BROWSER_INSTRUCTIONS,
  browserLiveLabel,
  browserTokenFor,
  forOrchestrator,
  ORCHESTRATOR_BROWSER_TOOLS,
  rpcOf,
} from "../convex/orchestratorBrowser";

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
