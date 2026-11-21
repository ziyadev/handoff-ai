import { describe, expect, test } from "bun:test";
import type { SeedItem } from "../convex/historySeed";
import { buildHistorySeed, MAX_HISTORY_SEED } from "../convex/historySeed";

const base = {
  agentKey: "fixer",
  task: "Fix the saved-card checkout bug.",
  threadKey: "HND-7",
  threadTitle: "Checkout fails",
};

describe("history seed for a restarted conversation", () => {
  test("task, branch, commit, PR and the conversation, oldest first", () => {
    const seed = buildHistorySeed({
      ...base,
      branch: "handoff/hnd-7-fixer",
      lastCommit: "c4e5728",
      prUrl: "https://github.com/acme/shop/pull/12",
      items: [
        {
          type: "message",
          authorId: "handoff",
          text: "Fix   checkout\nplease",
        },
        { type: "thought", text: "thinking" },
        { type: "tool-call", tool: "Bash", command: "bun test" },
        { type: "tool-result", exitCode: 1, output: "1 failing" },
        { type: "tool-result", exitCode: 0, output: "ok" },
        { type: "message", authorId: "fixer", text: "Fixed formatAmount." },
      ],
    });
    expect(seed).toBe(
      [
        "Thread HND-7: Checkout fails",
        "Your task (@fixer): Fix the saved-card checkout bug.",
        "Work branch: handoff/hnd-7-fixer",
        "Last commit: c4e5728",
        "Pull request: https://github.com/acme/shop/pull/12",
        "",
        "What happened so far (oldest first):",
        "- handoff: Fix checkout please",
        "- you ran Bash: bun test",
        "  (failed, exit 1: 1 failing)",
        "- you: Fixed formatAmount.",
      ].join("\n")
    );
  });

  test("capped at ~4k tokens, keeping the newest items", () => {
    const items: SeedItem[] = Array.from({ length: 400 }, (_, index) => ({
      type: "message",
      authorId: "fixer",
      text: `step ${index} ${"x".repeat(500)}`,
    }));
    const seed = buildHistorySeed({ ...base, items });
    expect(seed.length).toBeLessThanOrEqual(MAX_HISTORY_SEED);
    expect(seed).toContain("step 399");
    expect(seed).not.toContain("step 0 ");
    expect(buildHistorySeed({ ...base, items: [] })).toBe(
      "Thread HND-7: Checkout fails\nYour task (@fixer): Fix the saved-card checkout bug."
    );
  });
});
