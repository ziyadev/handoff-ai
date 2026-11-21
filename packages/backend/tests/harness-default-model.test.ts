import { describe, expect, test } from "bun:test";
import { resolveRunModel } from "../convex/harnessDefaultModel";

describe("resolveRunModel precedence", () => {
  test("an explicit role or delegation model beats the harness default", () => {
    expect(
      resolveRunModel("claude-code", "claude-opus-5-5", "claude-haiku-5-5")
    ).toBe("claude-opus-5-5");
  });

  test("Harness default falls back to the connection's default model", () => {
    expect(resolveRunModel("claude-code", "default", "claude-haiku-5-5")).toBe(
      "claude-haiku-5-5"
    );
  });

  test("without a connection default the built-in default applies", () => {
    expect(resolveRunModel("claude-code", "default", undefined)).toBe(
      "default"
    );
  });

  test("a default the harness no longer lists is ignored", () => {
    expect(resolveRunModel("cursor", "default", "claude-haiku-5-5")).toBe(
      "default"
    );
  });
});
