import { describe, expect, test } from "bun:test";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { FileChange } from "../src/lib/agent-files";
import { changeTitle } from "../src/lib/agent-files";
import type { Activity } from "../src/lib/thread-types";
import { foldQuiet, isQuiet } from "../src/lib/timeline-rows";

// An agent's own files in the web app: the thread's "updated itself" line
// keeps its own row (it is how people see an agent changed its brain, and
// where they undo it), and each change names whose file it was.

const change = (more: Partial<FileChange> = {}): FileChange => ({
  _creationTime: 1,
  _id: "c1" as Id<"agentFileChanges">,
  actorName: "Video Studio",
  after: "New.",
  before: "Old.",
  label: "updated AGENT.md",
  ownerName: "Video Studio",
  path: "AGENT.md",
  reason: "Dana liked the Fern video",
  self: true,
  undone: false,
  ...more,
});

const event = (id: string, kind: "status" | "self-update"): Activity => ({
  actorId: "video-studio",
  at: "",
  id,
  kind,
  text: kind === "self-update" ? "updated AGENT.md · added skill fern" : id,
  time: 0,
  type: "event",
});

describe("agent file changes", () => {
  test("a change names its agent when it isn't the actor's own", () => {
    expect(changeTitle(change(), false)).toBe("updated AGENT.md");
    expect(
      changeTitle(change({ self: false, ownerName: "Video Researcher" }), false)
    ).toBe("Video Researcher · updated AGENT.md");
    expect(changeTitle(change(), true)).toBe("Video Studio · updated AGENT.md");
  });

  test("the updated-itself line never folds into a quiet run", () => {
    const update = event("u", "self-update");
    expect(isQuiet(update)).toBe(false);
    const rows = foldQuiet(
      [
        event("1", "status"),
        event("2", "status"),
        update,
        event("3", "status"),
      ],
      () => false
    );
    expect(rows.map((row) => (Array.isArray(row) ? "run" : row.id))).toEqual([
      "1",
      "2",
      "u",
      "3",
    ]);
  });
});
