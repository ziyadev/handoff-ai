import { afterEach, expect, test } from "bun:test";
import type { RunFailureNote } from "../src/run-failure-listener.ts";
import { noteRunFailure, onRunFailure } from "../src/run-failure-listener.ts";

afterEach(() => {
  onRunFailure(undefined);
});

test("the listener hears the class and harness only", () => {
  const notes: RunFailureNote[] = [];
  onRunFailure((note) => notes.push(note));
  noteRunFailure("claude-code", "auth");
  noteRunFailure("codex", undefined);
  expect(notes).toEqual([
    { errorClass: "auth", harness: "claude-code" },
    { errorClass: "uncoded", harness: "codex" },
  ]);
  for (const note of notes) {
    expect(Object.keys(note).sort()).toEqual(["errorClass", "harness"]);
  }
});

test("no listener, or one that throws, never breaks the run", () => {
  expect(() => noteRunFailure("cursor", "usage_limit")).not.toThrow();
  onRunFailure(() => {
    throw new Error("listener failed");
  });
  expect(() => noteRunFailure("cursor", "usage_limit")).not.toThrow();
});
