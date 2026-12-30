import { describe, expect, test } from "bun:test";
import {
  archivedToast,
  chatCount,
  deletedToast,
  keepListed,
  NO_SELECTION,
  removalLines,
  selectionAfterClick,
} from "../src/lib/chat-manage.ts";

const ORDER = ["a", "b", "c", "d", "e"];
const PLAIN = { toggle: false, range: false };
const TOGGLE = { toggle: true, range: false };
const RANGE = { toggle: false, range: true };

describe("picking chats in the sidebar", () => {
  test("a plain click opens the chat (no selection)", () => {
    expect(selectionAfterClick(NO_SELECTION, ORDER, "b", PLAIN)).toBeNull();
  });

  test("⌘/Ctrl-click adds and removes one chat, in list order", () => {
    const one = selectionAfterClick(NO_SELECTION, ORDER, "d", TOGGLE);
    expect(one).toEqual({ anchor: "d", ids: ["d"] });
    const two = selectionAfterClick(one ?? NO_SELECTION, ORDER, "b", TOGGLE);
    expect(two).toEqual({ anchor: "b", ids: ["b", "d"] });
    const back = selectionAfterClick(two ?? NO_SELECTION, ORDER, "d", TOGGLE);
    expect(back).toEqual({ anchor: "d", ids: ["b"] });
  });

  test("the first ⌘-click while a chat is open picks the open one too", () => {
    expect(selectionAfterClick(NO_SELECTION, ORDER, "c", TOGGLE, "a")).toEqual({
      anchor: "c",
      ids: ["a", "c"],
    });
    // Not when the open chat is the one clicked, or isn't listed.
    expect(selectionAfterClick(NO_SELECTION, ORDER, "c", TOGGLE, "c")).toEqual({
      anchor: "c",
      ids: ["c"],
    });
    expect(selectionAfterClick(NO_SELECTION, ORDER, "c", TOGGLE, "z")).toEqual({
      anchor: "c",
      ids: ["c"],
    });
  });

  test("Shift-click picks the range from the anchor, either way", () => {
    const start = { anchor: "b", ids: ["b"] };
    expect(selectionAfterClick(start, ORDER, "d", RANGE)).toEqual({
      anchor: "b",
      ids: ["b", "c", "d"],
    });
    expect(
      selectionAfterClick({ anchor: "d", ids: ["d"] }, ORDER, "a", RANGE)
    ).toEqual({ anchor: "d", ids: ["a", "b", "c", "d"] });
  });

  test("Shift-click with nothing picked counts from the open chat", () => {
    expect(selectionAfterClick(NO_SELECTION, ORDER, "c", RANGE, "a")).toEqual({
      anchor: "a",
      ids: ["a", "b", "c"],
    });
    expect(selectionAfterClick(NO_SELECTION, ORDER, "c", RANGE)).toEqual({
      anchor: "c",
      ids: ["c"],
    });
  });

  test("Shift-click keeps what ⌘-click picked outside the range", () => {
    const picked = { anchor: "c", ids: ["a", "c"] };
    expect(selectionAfterClick(picked, ORDER, "e", RANGE)).toEqual({
      anchor: "c",
      ids: ["a", "c", "d", "e"],
    });
  });

  test("an anchor that left the list starts over at the click", () => {
    expect(
      selectionAfterClick({ anchor: "gone", ids: [] }, ORDER, "b", RANGE)
    ).toEqual({ anchor: "b", ids: ["b"] });
  });

  test("chats that left the list (archived, deleted) leave the selection", () => {
    const picked = { anchor: "b", ids: ["a", "b", "c"] };
    expect(keepListed(picked, ORDER)).toBe(picked);
    expect(keepListed(picked, ["a", "c"])).toEqual({
      anchor: null,
      ids: ["a", "c"],
    });
  });
});

const PREVIEW = {
  apps: 0,
  chats: 1,
  files: 0,
  messages: 0,
  results: 0,
  tasks: 0,
  working: 0,
};

describe("what the delete dialog says", () => {
  test("one chat: its name, everything that goes, what stays", () => {
    const lines = removalLines(
      { ...PREVIEW, messages: 12, apps: 1, files: 2, tasks: 3 },
      { count: 1, title: "Quarterly plan" }
    );
    expect(lines.goes).toBe(
      "“Quarterly plan” will be deleted for good: 12 messages, 1 app, 2 attached files and every run's history and live state. This can't be undone."
    );
    expect(lines.stops).toBeNull();
    expect(lines.stays).toBe(
      "3 tasks started here stay under Tasks, and routines keep running. To keep the chat out of the way instead, archive it."
    );
  });

  test("several chats, one running, capped counts", () => {
    const lines = removalLines(
      { ...PREVIEW, chats: 2, messages: 200, results: 1, working: 1 },
      { count: 2 }
    );
    expect(lines.goes).toStartWith(
      "These 2 chats will be deleted for good: 200+ messages, 1 result and"
    );
    expect(lines.stops).toBe(
      "Handoff is replying in 1 of them right now. Deleting stops it first."
    );
  });

  test("a running single chat says it stops first", () => {
    expect(
      removalLines({ ...PREVIEW, working: 1 }, { count: 1, title: "X" }).stops
    ).toBe(
      "Handoff is replying in this chat right now. Deleting stops it first."
    );
  });

  test("before the counts load it still says what goes", () => {
    const lines = removalLines(undefined, { count: 1, title: "Plan" });
    expect(lines.goes).toBe(
      "“Plan” will be deleted for good: the conversation and every run's history and live state. This can't be undone."
    );
    expect(lines.stays).toStartWith("Tasks started here stay under Tasks");
  });
});

test("counts and toasts read naturally", () => {
  expect(chatCount(1)).toBe("1 chat");
  expect(chatCount(3)).toBe("3 chats");
  expect(archivedToast(1, "Plan")).toBe("Archived “Plan”");
  expect(archivedToast(4)).toBe("Archived 4 chats");
  expect(deletedToast(1, "Plan")).toBe("Deleted “Plan”");
  expect(deletedToast(2)).toBe("Deleted 2 chats");
});
