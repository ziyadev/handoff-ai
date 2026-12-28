import { describe, expect, test } from "bun:test";
import type { PeekTarget } from "../src/lib/peek.ts";
import {
  formatPeek,
  parsePeek,
  peekParam,
  samePeek,
  stepPeek,
  withoutPeek,
  withPeek,
} from "../src/lib/peek.ts";

const fixer: PeekTarget = { kind: "role", slug: "fixer" };
const support: PeekTarget = { kind: "team", slug: "customer-support" };
const writer: PeekTarget = { kind: "role", slug: "reply-writer" };

describe("the ?peek= param", () => {
  test("reads an agent and a team", () => {
    expect(parsePeek("role:fixer")).toEqual(fixer);
    expect(parsePeek("team:customer-support")).toEqual(support);
  });

  test("round-trips through the URL value", () => {
    for (const target of [fixer, support, writer]) {
      expect(parsePeek(formatPeek(target))).toEqual(target);
    }
  });

  test("a mangled link reads as no peek, never as a crash", () => {
    for (const value of [
      undefined,
      null,
      42,
      "",
      "fixer",
      ":fixer",
      "role:",
      "agent:fixer",
      "role:fix er",
      "role:../settings",
      "role:a:b",
      `role:${"x".repeat(200)}`,
    ]) {
      expect(parsePeek(value)).toBeNull();
      expect(peekParam(value)).toBeUndefined();
    }
  });

  test("normalises the slug's case", () => {
    expect(peekParam("role:Fixer")).toBe("role:fixer");
  });

  test("opening keeps the page's own params", () => {
    expect(withPeek(fixer)({ tab: "board", q: "refund" })).toEqual({
      tab: "board",
      q: "refund",
      peek: "role:fixer",
    });
  });

  test("switching agents replaces the peek, closing drops only it", () => {
    const open = withPeek(writer)({ tab: "list", peek: "role:fixer" });
    expect(open).toEqual({ tab: "list", peek: "role:reply-writer" });
    expect(withoutPeek(open)).toEqual({ tab: "list" });
    expect(withoutPeek({})).toEqual({});
  });

  test("same agent, same team, never across kinds", () => {
    expect(samePeek(fixer, { kind: "role", slug: "fixer" })).toBe(true);
    expect(samePeek(fixer, { kind: "team", slug: "fixer" })).toBe(false);
    expect(samePeek(fixer, null)).toBe(false);
  });
});

describe("J / K through the team while a peek is open", () => {
  const order = [support, fixer, writer];

  test("steps forward and back, wrapping at the ends", () => {
    expect(stepPeek(order, support, 1)).toEqual(fixer);
    expect(stepPeek(order, writer, 1)).toEqual(support);
    expect(stepPeek(order, support, -1)).toEqual(writer);
  });

  test("starts at an end when the open one isn't in the list", () => {
    expect(stepPeek(order, { kind: "role", slug: "gone" }, 1)).toEqual(support);
    expect(stepPeek(order, null, -1)).toEqual(writer);
    expect(stepPeek([], fixer, 1)).toBeNull();
  });
});
