import { describe, expect, test } from "bun:test";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { FileChange } from "../src/lib/agent-files";
import { changeTitle } from "../src/lib/agent-files";
import {
  draftSkillMessage,
  isCustomSkill,
  parseSkillFor,
  skillFile,
  skillForParam,
  skillSlug,
} from "../src/lib/skills";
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

describe("skills in place", () => {
  test("the for param names one agent and reads back", () => {
    expect(skillForParam({ roleId: "r1" })).toBe("role:r1");
    expect(parseSkillFor("orchestrator:o1")).toEqual({ orchestratorId: "o1" });
    expect(parseSkillFor(skillForParam({ roleId: "r1" }))).toEqual({
      roleId: "r1",
    });
    expect(parseSkillFor("team:x")).toBeNull();
    expect(parseSkillFor(undefined)).toBeNull();
  });

  test("a written skill becomes a SKILL.md with front matter", () => {
    expect(skillSlug("  Refund reply!! (EU) ")).toBe("refund-reply-eu");
    expect(skillSlug("!!!")).toBe("");
    expect(
      skillFile("refund-reply", "A customer\nasks for a refund", " 1. Check. ")
    ).toBe(
      "---\nname: refund-reply\ndescription: A customer asks for a refund\n---\n\n1. Check.\n"
    );
    expect(isCustomSkill("custom/support/refund-reply")).toBe(true);
    expect(isCustomSkill("anthropics/skills/pdf")).toBe(false);
  });

  test("a draft request names the agent, the file and the tool", () => {
    const text = draftSkillMessage("Video Editor", "Vertical cut");
    expect(text).toContain("skills/vertical-cut/SKILL.md");
    expect(text).toContain('write_agent_file (agent: "Video Editor")');
    expect(text).toContain("2-4 lines");
  });
});
