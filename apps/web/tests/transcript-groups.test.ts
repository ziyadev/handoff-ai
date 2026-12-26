import { describe, expect, test } from "bun:test";
import type { SessionItem } from "../src/lib/thread-types.ts";
import {
  groupDuration,
  groupSummaryText,
  latestTool,
  summarizeGroup,
  toTranscriptBlocks,
} from "../src/lib/transcript-groups.ts";

let next = 0;
const id = () => {
  next += 1;
  return `i${next}`;
};
const call = (tool: string, command: string, at?: number): SessionItem => ({
  id: id(),
  type: "tool-call",
  tool,
  command,
  ...(at === undefined ? {} : { at }),
});
const result = (exitCode = 0, at?: number): SessionItem => ({
  id: id(),
  type: "tool-result",
  output: "ok",
  exitCode,
  ...(at === undefined ? {} : { at }),
});
const message = (text: string, authorId = "fixer"): SessionItem => ({
  id: id(),
  type: "message",
  authorId,
  text,
});
const thought = (text: string): SessionItem => ({
  id: id(),
  type: "thought",
  text,
});

describe("grouping a session transcript", () => {
  test("ten tool calls and a message are one group plus the message", () => {
    const items: SessionItem[] = [];
    for (let index = 0; index < 10; index += 1) {
      items.push(call("Bash", `step ${index}`), result());
    }
    items.push(message("All done."));
    const blocks = toTranscriptBlocks(items);
    expect(blocks.map((block) => block.type)).toEqual(["group", "message"]);
    const [group] = blocks;
    expect(group?.type === "group" ? group.steps.length : 0).toBe(10);
  });

  test("messages split the runs; thoughts stay inside their group", () => {
    const blocks = toTranscriptBlocks([
      message("Fix it.", "user:dana"),
      thought("Looking at the tests"),
      call("Read", "src/a.ts"),
      result(),
      call("Bash", "bun test"),
      result(),
      message("Found it."),
      call("Edit", "src/a.ts:12-18"),
      result(),
      call("Edit", "src/a.ts:30"),
      result(),
      call("Write", "src/b.ts"),
      result(),
      message("Fixed."),
    ]);
    expect(blocks.map((block) => block.type)).toEqual([
      "message",
      "group",
      "message",
      "group",
      "message",
    ]);
    const [, first] = blocks;
    expect(first?.type === "group" ? first.steps[0]?.type : "").toBe("thought");
  });

  test("a lone tool call or thought is not folded", () => {
    expect(
      toTranscriptBlocks([
        call("Bash", "ls"),
        result(),
        message("Listed."),
        thought("Hmm"),
        thought("   "),
      ]).map((block) => block.type)
    ).toEqual(["tool", "message", "thought"]);
  });

  test("the summary counts commands, distinct edited files, reads and other tools", () => {
    const blocks = toTranscriptBlocks([
      call("Bash", "bun test"),
      result(1),
      call("Bash", "git status"),
      result(),
      call("Edit", "src/a.ts:12-18"),
      result(),
      call("Edit", "src/a.ts:40"),
      result(),
      call("Write", "src/b.ts"),
      result(),
      call("Read", "README.md"),
      result(),
      call("mcp__handoff__report_result", "{}"),
      result(),
    ]);
    const [group] = blocks;
    if (group?.type !== "group") {
      throw new Error("expected a group");
    }
    const summary = summarizeGroup(group.steps);
    expect(summary).toEqual({
      commands: 2,
      edited: 2,
      failed: true,
      other: 1,
      reads: 1,
    });
    expect(groupSummaryText(summary)).toBe(
      "Ran 2 commands · edited 2 files · read 1 file · used 1 tool"
    );
  });

  test("duration spans the first call to the last result", () => {
    const blocks = toTranscriptBlocks([
      call("Bash", "a", 1000),
      result(0, 5000),
      call("Bash", "b", 20_000),
      result(0, 81_000),
    ]);
    const [group] = blocks;
    if (group?.type !== "group") {
      throw new Error("expected a group");
    }
    expect(groupDuration(group.steps)).toBe("1m 20s");
    expect(latestTool(group.steps)?.call?.command).toBe("b");
  });

  test("short or untimed groups show no duration", () => {
    const blocks = toTranscriptBlocks([
      call("Bash", "a"),
      result(),
      call("Bash", "b", 1000),
      result(0, 1200),
    ]);
    const [group] = blocks;
    expect(group?.type === "group" ? groupDuration(group.steps) : "x").toBe("");
    const timed = toTranscriptBlocks([
      call("Bash", "a", 0),
      result(0, 45_000),
      call("Bash", "b", 45_000),
    ]);
    const [second] = timed;
    expect(second?.type === "group" ? groupDuration(second.steps) : "").toBe(
      "45s"
    );
  });
});
