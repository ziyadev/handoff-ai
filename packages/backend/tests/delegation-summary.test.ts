import { describe, expect, test } from "bun:test";
import {
  DELEGATION_SUMMARY_MAX,
  delegationSummary,
} from "../convex/threadModel";

describe("delegationSummary", () => {
  test("uses the orchestrator's summary and drops a label", () => {
    expect(
      delegationSummary("Summary: Trace the checkout 500s, read-only", "long")
    ).toBe("Trace the checkout 500s, read-only");
  });

  test("falls back to the brief's leading sentence", () => {
    const task = `Find where feedback is submitted. ${"Context. ".repeat(40)}`;
    expect(delegationSummary(undefined, task)).toBe(
      "Find where feedback is submitted."
    );
  });

  test("clamps a long summary", () => {
    const summary = delegationSummary("word ".repeat(80), "x");
    expect(summary.length).toBeLessThanOrEqual(DELEGATION_SUMMARY_MAX);
  });
});
