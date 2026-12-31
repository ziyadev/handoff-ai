import { describe, expect, test } from "bun:test";
import {
  CALL_DEADLINE_MS,
  callDeadlineMs,
  PROXY_SLACK_MS,
  proxyDeadlineMs,
  unansweredSentence,
  withinDeadline,
} from "../src/browser-notes.ts";

// Every browser call the proxy answers has a bounded time (docs/browser.md
// "Pages that hang"): its own deadline for Playwright, and a bound on the
// whole call (getting the window, the server and the tab ready, the checks
// after it), in the Handoff window and in the person's own browser alike.

/** Convex's own bound on a call (orchestratorBrowser.ts BROWSER_CALL_MAX_MS). */
const CONVEX_CALL_MAX_MS = 75_000;

describe("a whole proxied call is bounded", () => {
  test("a plain call is answered before Convex stops waiting for it", () => {
    const bound = proxyDeadlineMs(callDeadlineMs("browser_click", {}));
    expect(bound).toBe(CALL_DEADLINE_MS + PROXY_SLACK_MS);
    expect(bound).toBeLessThan(CONVEX_CALL_MAX_MS);
  });

  test("work that answers in time is answered as is", async () => {
    const answer = await withinDeadline(Promise.resolve("done"), 1000, () => {
      throw new Error("not late");
    });
    expect(answer).toBe("done");
  });

  test("work that never answers is answered with the late words in time", async () => {
    const started = Date.now();
    const never = new Promise<string>(() => undefined);
    const answer = await withinDeadline(never, 50, () => "late");
    expect(answer).toBe("late");
    expect(Date.now() - started).toBeLessThan(1000);
  });

  test("work that fails after the bound doesn't throw unseen", async () => {
    const failsLate = new Promise<string>((_, reject) => {
      setTimeout(() => reject(new Error("too late")), 80);
    });
    expect(await withinDeadline(failsLate, 20, () => "late")).toBe("late");
    await new Promise((done) => setTimeout(done, 120));
  });

  test("the agent is told the call may or may not have happened", () => {
    const words = unansweredSentence(70_000);
    expect(words).toContain("70 s");
    expect(words).toContain("take a snapshot");
  });
});
