import { describe, expect, test } from "bun:test";
import {
  addAskFirstItem,
  DEFAULT_ASK_FIRST,
  MAX_ASK_FIRST,
  removeAskFirstItem,
  tidyAskFirstItem,
} from "../src/lib/ask-first.ts";
import { emptyRoleInput } from "../src/lib/team-types.ts";

/** Words that tie a default to software work. */
const DEV_WORDS =
  /\b(?:migrations?|production|prod|pull request|PR|GitHub|deploy|repo|database)\b/iu;

describe("ask-first list", () => {
  test("a new role starts on the general defaults", () => {
    const input = emptyRoleInput("orch" as never);
    expect(input.askFirst).toEqual([...DEFAULT_ASK_FIRST]);
    expect(input).not.toHaveProperty("approvals");
    expect(DEFAULT_ASK_FIRST.length).toBeGreaterThan(0);
    expect(DEFAULT_ASK_FIRST.join(" ")).not.toMatch(DEV_WORDS);
  });

  test("an item is tidied: one space, no ending full stop", () => {
    expect(tidyAskFirstItem("  publishing   the\nvideo. ")).toBe(
      "publishing the video"
    );
  });

  test("adds to the end, refusing blanks, repeats and too many", () => {
    expect(addAskFirstItem(["spending money"], " Buying footage ")).toEqual({
      ok: true,
      list: ["spending money", "Buying footage"],
    });
    expect(addAskFirstItem([], "   ")).toMatchObject({ ok: false });
    expect(addAskFirstItem(["Spending money"], "spending MONEY")).toEqual({
      ok: false,
      problem: "That's already on the list",
    });
    const full = Array.from({ length: MAX_ASK_FIRST }, (_, i) => `item ${i}`);
    expect(addAskFirstItem(full, "one more")).toEqual({
      ok: false,
      problem: `Up to ${MAX_ASK_FIRST} items`,
    });
    expect(addAskFirstItem([], "x".repeat(200))).toMatchObject({ ok: false });
  });

  test("removes the one item", () => {
    expect(
      removeAskFirstItem(
        ["spending money", "deleting things"],
        "spending money"
      )
    ).toEqual(["deleting things"]);
  });
});
