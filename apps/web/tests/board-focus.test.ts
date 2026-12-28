import { describe, expect, test } from "bun:test";
import { boardFocusStatus } from "#/components/threads/board/board-model.ts";

describe("boardFocusStatus", () => {
  test("all done: the board opens on Done", () => {
    expect(boardFocusStatus(["done", "done", "failed"])).toBe("done");
  });

  test("work in Backlog: no scrolling", () => {
    expect(boardFocusStatus(["backlog", "done"])).toBeUndefined();
  });

  test("the first busy column wins", () => {
    expect(boardFocusStatus(["done", "review", "progress"])).toBe("progress");
  });

  test("no tasks: no scrolling", () => {
    expect(boardFocusStatus([])).toBeUndefined();
  });
});
