import { describe, expect, test } from "bun:test";
import { updateFacts } from "../convex/sessions";

// The facts on a turn's `update` card (sessions.ts updateFacts).

const base = {
  text: "",
  pushed: true,
  branch: "handoff/hnd-1-fixer",
  filesChanged: 0,
  additions: 0,
  deletions: 0,
  turnFilesChanged: 0,
  turnAdditions: 0,
  turnDeletions: 0,
};

describe("updateFacts", () => {
  test("a turn that only merged main says so instead of an empty diff", () => {
    const facts = updateFacts(
      {
        ...base,
        newCommits: [
          { sha: "a".repeat(40), subject: "Merge branch 'main' into x" },
        ],
      },
      undefined
    );
    expect(facts).toContainEqual({
      label: "Merge",
      value: "Merged main into the branch",
    });
    expect(facts.map((fact) => fact.label)).not.toContain("Diff");
    expect(facts.map((fact) => fact.label)).not.toContain("Files changed");
  });

  test("a remote-tracking merge subject names the base branch", () => {
    const facts = updateFacts(
      {
        ...base,
        newCommits: [
          {
            sha: "b".repeat(40),
            subject: "Merge remote-tracking branch 'origin/develop' into x",
          },
        ],
      },
      undefined
    );
    expect(facts).toContainEqual({
      label: "Merge",
      value: "Merged develop into the branch",
    });
  });

  test("a merge with a real diff, or a normal commit, keeps the diff facts", () => {
    const merge = updateFacts(
      {
        ...base,
        turnFilesChanged: 3,
        turnAdditions: 10,
        turnDeletions: 2,
        newCommits: [
          { sha: "c".repeat(40), subject: "Merge branch 'main' into x" },
        ],
      },
      undefined
    );
    expect(merge).toContainEqual({ label: "Files changed", value: "3" });
    const plain = updateFacts(
      {
        ...base,
        newCommits: [{ sha: "d".repeat(40), subject: "Fix the redirect" }],
      },
      undefined
    );
    expect(plain.map((fact) => fact.label)).toContain("Diff");
  });
});
