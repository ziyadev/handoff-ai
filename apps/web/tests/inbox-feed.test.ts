import { expect, test } from "bun:test";
import { isWholeView } from "#/lib/inbox.ts";

test("the to-do views come whole (kept warm), the history pages", () => {
  for (const filter of [
    "open",
    "approvals",
    "requests",
    "mentions",
    "reviews",
    "failures",
  ] as const) {
    expect(isWholeView(filter)).toBe(true);
  }
  for (const filter of ["read", "archived", "all", "unread"] as const) {
    expect(isWholeView(filter)).toBe(false);
  }
});
