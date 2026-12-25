import { describe, expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import type { InstalledSkill } from "../src/lib/skills.ts";
import {
  formatInstalls,
  isOfflineError,
  savedSummary,
  skillErrorMessage,
  skillErrorTitle,
  skillsOn,
  targetKey,
  targetsFromKeys,
} from "../src/lib/skills.ts";

const skill = (
  skillId: string,
  targets: { id: string; kind: "orchestrator" | "role" }[]
) =>
  ({
    _id: skillId,
    skillId,
    name: skillId.split("/").at(-1),
    targets: targets.map((target, index) => ({
      installId: `install-${skillId}-${index}`,
      ...target,
    })),
  }) as unknown as InstalledSkill;

describe("skills marketplace helpers", () => {
  test("formatInstalls shortens big counts", () => {
    expect(formatInstalls(0)).toBe("0");
    expect(formatInstalls(812)).toBe("812");
    expect(formatInstalls(1000)).toBe("1K");
    expect(formatInstalls(52_440)).toBe("52.4K");
    expect(formatInstalls(1_300_000)).toBe("1.3M");
    expect(formatInstalls(2_000_000)).toBe("2M");
  });

  test("picker keys round-trip to targets, unknown kinds dropped", () => {
    const keys = new Set([
      targetKey({ kind: "role", id: "r1" }),
      targetKey({ kind: "orchestrator", id: "o1" }),
      "bogus:x",
      "role:",
    ]);
    expect(targetsFromKeys(keys)).toEqual([
      { kind: "orchestrator", id: "o1" },
      { kind: "role", id: "r1" },
    ]);
  });

  test("skillsOn lists one target's skills with its install id", () => {
    const installed = [
      skill("a/b/one", [{ kind: "role", id: "r1" }]),
      skill("a/b/two", [
        { kind: "orchestrator", id: "r1" },
        { kind: "role", id: "r2" },
      ]),
    ];
    const onRole = skillsOn(installed, { kind: "role", id: "r1" });
    expect(onRole.map((row) => row.skill.skillId)).toEqual(["a/b/one"]);
    expect(onRole[0]?.installId).toBe("install-a/b/one-0");
    expect(skillsOn(installed, { kind: "role", id: "r3" })).toEqual([]);
  });

  test("savedSummary says what changed", () => {
    expect(savedSummary([], 0)).toBe("No changes");
    expect(savedSummary(["Fixer"], 0)).toBe("Added to Fixer");
    expect(savedSummary(["Fixer", "Lead", "QA"], 1)).toBe(
      "Added to Fixer and 2 more, removed from 1"
    );
    expect(savedSummary([], 2)).toBe("Removed from 2");
  });

  test("errors: backend message and offline code", () => {
    const offline = new ConvexError({
      code: "offline",
      message: "skills.sh is unreachable.",
    });
    expect(isOfflineError(offline)).toBe(true);
    expect(skillErrorMessage(offline, "x")).toBe("skills.sh is unreachable.");
    expect(isOfflineError(new Error("nope"))).toBe(false);
    expect(skillErrorMessage(new Error("nope"), "fallback")).toBe("fallback");
  });

  test("errors: offline only without a network, an outage says so", () => {
    const offline = new ConvexError({ code: "offline", message: "x" });
    const outage = new ConvexError({ code: "unavailable", message: "x" });
    expect(skillErrorTitle(offline, "Couldn't")).toBe("You're offline");
    expect(isOfflineError(outage)).toBe(false);
    expect(skillErrorTitle(outage, "Couldn't")).toBe(
      "skills.sh isn't answering"
    );
    expect(skillErrorTitle(new Error("nope"), "Couldn't")).toBe("Couldn't");
  });
});
