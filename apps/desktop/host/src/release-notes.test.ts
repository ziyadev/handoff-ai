import { expect, test } from "bun:test";
import {
  cleanTitle,
  FALLBACK_NOTES,
  releaseNotes,
  titleOf,
} from "../../scripts/release-notes.ts";

// The release's "What's new" (apps/desktop/scripts/release-notes.ts, run by
// .github/workflows/desktop-release.yml into latest.json `notes`).

test("a squash-merged PR title becomes a plain line", () => {
  expect(
    cleanTitle(
      "Fix the Google sign-in loop: agents use your login, one Reconnect button (#48)"
    )
  ).toBe(
    "Fix the Google sign-in loop: agents use your login, one Reconnect button"
  );
  expect(cleanTitle("feat(web): faster chat list.")).toBe("Faster chat list");
  expect(cleanTitle("fix: sidebar flicker (#12, #13)")).toBe("Sidebar flicker");
});

test("housekeeping is left out", () => {
  expect(cleanTitle("chore: bump deps (#50)")).toBeNull();
  expect(cleanTitle("ci(release): cache bun")).toBeNull();
  expect(cleanTitle("docs: README")).toBeNull();
  expect(cleanTitle("Bump convex from 1.2 to 1.3")).toBeNull();
  expect(cleanTitle("   ")).toBeNull();
});

test("long titles are cut at a word", () => {
  const long = `Add ${"very ".repeat(40)}long things`;
  const clean = cleanTitle(long) ?? "";
  expect(clean.length).toBeLessThanOrEqual(110);
  expect(clean.endsWith("…")).toBe(true);
  expect(clean).not.toContain("  ");
});

test("merge commits give their PR title; branch merges are skipped", () => {
  expect(
    titleOf("Merge pull request #7 from a/b\n\nNew Apps page for daily forms")
  ).toBe("New Apps page for daily forms");
  expect(titleOf("Merge branch 'main' into x")).toBeNull();
  expect(titleOf("Faster chat (#3)\n\n* details\n* more")).toBe(
    "Faster chat (#3)"
  );
});

test("up to three lines, newest first, without repeats", () => {
  expect(
    releaseNotes([
      "Oldest thing (#1)",
      "chore: tidy (#2)",
      "Second thing (#3)",
      "Third thing (#4)",
      "Third thing (#5)",
      "Newest thing (#6)",
    ])
  ).toBe("- Newest thing\n- Third thing\n- Second thing");
});

test("nothing worth telling: a plain fallback", () => {
  expect(releaseNotes([])).toBe(FALLBACK_NOTES);
  expect(releaseNotes(["chore: x", "ci: y"])).toBe(FALLBACK_NOTES);
});
