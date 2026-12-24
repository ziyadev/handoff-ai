import { describe, expect, test } from "bun:test";
import type { MarkId } from "@handoff/backend/convex/marks/stored";
import { libraryMark, specOf } from "@handoff/backend/convex/marks/stored";
import { validate } from "@handoff/backend/convex/marks/validate";
import type { MarkSource } from "../src/lib/agent-marks.ts";
import {
  GENERIC_MARK,
  LEAD_MARK,
  markSpecFor,
  markStateOf,
  resolveMark,
  specialistIcon,
} from "../src/lib/agent-marks.ts";

const idOf = (source: MarkSource) => markSpecFor(source).id;

describe("which mark an agent wears", () => {
  test("a picked mark wins over the name", () => {
    expect(
      idOf({ mark: { kind: "library", id: "billing" }, name: "Fixer" })
    ).toBe("billing");
  });

  test("the name gives the job's mark, numbered copies included", () => {
    expect(idOf({ name: "Fixer" })).toBe("fixer");
    expect(idOf({ name: "Fixer 2" })).toBe("fixer");
    expect(idOf({ name: "Secret scanner" })).toBe("security");
    expect(idOf({ name: "Code reviewer" })).toBe("reviewer");
    expect(idOf({ name: "Smoke tester" })).toBe("tests");
  });

  test("a face stored before marks still hints at the job", () => {
    expect(idOf({ icon: "rocket", name: "Wendy" })).toBe("release");
    expect(specialistIcon("shield")).toBeUndefined();
    expect(specialistIcon("radar")).toBe("radar");
  });

  test("agents seeded before marks, by name or by icon", () => {
    const seeded = {
      Analyst: "analytics",
      Fixer: "fixer",
      Investigator: "investigator",
      QA: "qa",
      Release: "release",
      Reviewer: "reviewer",
      Security: "security",
      "Test writer": "tests",
    };
    for (const [name, id] of Object.entries(seeded)) {
      expect(markSpecFor({ icon: "shield", name })).toBe(
        libraryMark(id as MarkId)
      );
    }
  });

  test("any other name gets its own stable, valid mark", () => {
    const wendy = markSpecFor({ name: "Wendy" });
    expect(markSpecFor({ name: "wendy 3" })).toBe(wendy);
    expect(markSpecFor({ name: "Bartholomew" }).parts).not.toEqual(wendy.parts);
    expect(validate(wendy).issues).toEqual([]);
    expect(specOf(resolveMark({ name: "Wendy" })).parts).toEqual(wendy.parts);
  });

  test("nobody but the lead gets the lead's mark", () => {
    for (const name of ["Handoff", "Lead", "Orchestrator", ""]) {
      expect(markSpecFor({ name }).parts).not.toEqual(LEAD_MARK.parts);
    }
    expect(markSpecFor({ name: "  " })).toBe(GENERIC_MARK);
  });
});

describe("which state a mark shows", () => {
  const live = { at: 0, step: 1 };

  test("statuses map one to one", () => {
    expect(markStateOf({ status: "needs-you" })).toBe("question");
    expect(markStateOf({ status: "error" })).toBe("error");
    expect(markStateOf({ status: "done" })).toBe("done");
    expect(markStateOf({ status: "paused" })).toBe("paused");
  });

  test("the lead waits while its workers run", () => {
    expect(markStateOf({ status: "done", activity: "Waiting on @fixer" })).toBe(
      "waiting"
    );
  });

  test("a working agent shows its step", () => {
    const status = "working";
    expect(markStateOf({ status, activity: "Editing auth.ts" })).toBe(
      "working"
    );
    expect(markStateOf({ status, activity: "Thinking" })).toBe("thinking");
    expect(markStateOf({ status, activity: "Waiting on @fixer" })).toBe(
      "waiting"
    );
    expect(
      markStateOf({
        activity: "Thinking",
        live: { ...live, label: "Delegating to @fixer", phase: "tool" },
        status,
      })
    ).toBe("working");
    expect(
      markStateOf({
        live: { ...live, draft: "Hi", label: "Thinking", phase: "thinking" },
        status,
      })
    ).toBe("working");
    expect(
      markStateOf({
        live: { ...live, label: "Waiting on the model…", phase: "thinking" },
        status,
      })
    ).toBe("waiting");
  });
});
