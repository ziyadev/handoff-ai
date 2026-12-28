import { describe, expect, test } from "bun:test";
import {
  findingsEntryId,
  isClosedStatus,
  isFolderless,
  statusLabelFor,
} from "../src/lib/thread-kind.ts";

describe("which threads are folderless", () => {
  test("the backend's hasFolder flag decides", () => {
    expect(isFolderless({ hasFolder: false })).toBe(true);
    expect(isFolderless({ hasFolder: true })).toBe(false);
  });
});

describe("closed statuses", () => {
  test("done, failed and cancelled are closed", () => {
    expect(isClosedStatus("done")).toBe(true);
    expect(isClosedStatus("failed")).toBe(true);
    expect(isClosedStatus("cancelled")).toBe(true);
    expect(isClosedStatus("review")).toBe(false);
    expect(isClosedStatus("progress")).toBe(false);
  });
});

describe("status labels", () => {
  test("a folderless task in review has findings, not a PR, to look at", () => {
    expect(statusLabelFor("review", "Ready for review", true)).toBe(
      "Result ready"
    );
  });

  test("repo tasks and other statuses keep their label", () => {
    expect(statusLabelFor("review", "Ready for review", false)).toBe(
      "Ready for review"
    );
    expect(statusLabelFor("done", "Done", true)).toBe("Done");
  });
});

describe("the findings entry", () => {
  const agents = new Set(["lead", "researcher"]);
  const isAgent = (id: string) => agents.has(id);

  test("is the last message or report an agent posted", () => {
    const activities = [
      { id: "a1", type: "message", authorId: "you" },
      { id: "a2", type: "report", authorId: "researcher" },
      { id: "a3", type: "message", authorId: "lead" },
      { id: "a4", type: "event" },
      { id: "a5", type: "message", authorId: "you" },
    ];
    expect(findingsEntryId(activities, isAgent)).toBe("a3");
  });

  test("skips a reply still being sent", () => {
    const activities = [
      { id: "a1", type: "message", authorId: "lead" },
      { id: "a2", type: "message", authorId: "lead", pending: true },
    ];
    expect(findingsEntryId(activities, isAgent)).toBe("a1");
  });

  test("is undefined when no agent has said anything", () => {
    expect(
      findingsEntryId([{ id: "a1", type: "message", authorId: "you" }], isAgent)
    ).toBeUndefined();
    expect(findingsEntryId([], isAgent)).toBeUndefined();
  });
});
