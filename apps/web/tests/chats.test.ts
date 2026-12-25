import { describe, expect, test } from "bun:test";
import {
  chatGroupOf,
  chatLabel,
  chatPreview,
  greetingFor,
  groupChats,
  plainLine,
} from "../src/lib/chats.ts";

const NOW = new Date(2026, 11, 24, 15, 0).getTime();
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

describe("chat list helpers", () => {
  test("plainLine drops markdown marks and line breaks", () => {
    expect(plainLine("## Fix the **login**\n\n`bug` now")).toBe(
      "Fix the login bug now"
    );
  });

  test("chatPreview clips at a word with an ellipsis", () => {
    const long = `${"word ".repeat(40)}end`;
    const preview = chatPreview(long);
    expect(preview.length).toBeLessThanOrEqual(90);
    expect(preview.endsWith("…")).toBe(true);
    expect(chatPreview(null)).toBe("");
  });

  test("chatLabel names untitled chats", () => {
    expect(chatLabel("  ")).toBe("New chat");
    expect(chatLabel("Release notes")).toBe("Release notes");
  });

  test("chatGroupOf sorts by calendar day", () => {
    expect(chatGroupOf(NOW - HOUR_MS, NOW)).toBe("Today");
    expect(chatGroupOf(NOW - DAY_MS, NOW)).toBe("Yesterday");
    expect(chatGroupOf(NOW - 3 * DAY_MS, NOW)).toBe("Previous 7 days");
    expect(chatGroupOf(NOW - 20 * DAY_MS, NOW)).toBe("Previous 30 days");
    expect(chatGroupOf(NOW - 90 * DAY_MS, NOW)).toBe("Older");
  });

  test("groupChats keeps newest first and leaves out empty groups", () => {
    const groups = groupChats(
      [
        { id: "old", updatedAt: NOW - 90 * DAY_MS },
        { id: "a", updatedAt: NOW - 2 * HOUR_MS },
        { id: "b", updatedAt: NOW - HOUR_MS },
      ],
      NOW
    );
    expect(groups.map((group) => group.group)).toEqual(["Today", "Older"]);
    expect(groups[0]?.items.map((item) => item.id)).toEqual(["b", "a"]);
  });

  test("greetingFor follows the hour and uses the first name", () => {
    expect(greetingFor(8, "Sam Rivera")).toBe("Good morning, Sam");
    expect(greetingFor(14)).toBe("Good afternoon");
    expect(greetingFor(22, "")).toBe("Good evening");
    expect(greetingFor(2, "Ada")).toBe("Good evening, Ada");
  });
});
