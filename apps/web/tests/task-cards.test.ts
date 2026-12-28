import { describe, expect, test } from "bun:test";
import { asksWhereWeAre, taskCardId } from "#/lib/task-cards.ts";

describe("Where are we?", () => {
  test("opens when the person asks what's going on", () => {
    for (const text of [
      "What's happening?",
      "where are we with the shop",
      "I don't understand, what should I do",
      "what did he do?",
      "Any update?",
    ]) {
      expect([text, asksWhereWeAre(text)]).toEqual([text, true]);
    }
  });

  test("stays shut for ordinary asks", () => {
    for (const text of [
      "Make me a logo",
      "Post in Arabic and French",
      undefined,
    ]) {
      expect([text, asksWhereWeAre(text)]).toEqual([text, false]);
    }
  });

  test("a card's anchor is stable", () => {
    expect(taskCardId("HND-14")).toBe("task-card-HND-14");
  });
});
