import { expect, test } from "bun:test";
import {
  DEFAULT_TRIGGER,
  draftFromTrigger,
  sameTrigger,
  toTrigger,
  triggerDraftError,
} from "../src/lib/routine-triggers";

const folderDraft = {
  ...DEFAULT_TRIGGER,
  kind: "folder" as const,
  folder: {
    ...DEFAULT_TRIGGER.folder,
    path: " /Users/dana/Downloads ",
    fileTypes: "pdf" as const,
    glob: "ignored",
  },
};

test("a folder draft saves trimmed, without unused fields", () => {
  expect(toTrigger(folderDraft)).toEqual({
    kind: "folder",
    path: "/Users/dana/Downloads",
    fileTypes: "pdf",
    changes: ["added"],
    subfolders: false,
    settleSeconds: 3,
    catchUp: true,
    maxPerMinute: 10,
  });
});

test("a saved trigger round-trips through the draft, key order aside", () => {
  const saved = toTrigger(folderDraft);
  const again = toTrigger(draftFromTrigger(saved));
  expect(sameTrigger(saved, again)).toBe(true);
  const reordered = Object.fromEntries(Object.entries(saved).reverse());
  expect(sameTrigger(reordered as typeof saved, again)).toBe(true);
  expect(sameTrigger(undefined, { kind: "schedule" })).toBe(true);
  expect(sameTrigger(saved, { kind: "manual" })).toBe(false);
});

test("other kinds", () => {
  expect(
    toTrigger({ ...DEFAULT_TRIGGER, kind: "form_entry", formTitle: " Sales " })
  ).toEqual({
    kind: "form_entry",
    artifactTitle: "Sales",
  });
  expect(
    toTrigger({ ...DEFAULT_TRIGGER, kind: "task_finished", outcome: "failed" })
  ).toEqual({
    kind: "task_finished",
    outcome: "failed",
  });
  expect(draftFromTrigger(undefined).kind).toBe("schedule");
});

test("a folder draft needs a folder, a change, and a pattern for custom", () => {
  expect(
    triggerDraftError({
      ...folderDraft,
      folder: { ...folderDraft.folder, path: "" },
    })
  ).toBe("Choose the folder to watch.");
  expect(
    triggerDraftError({
      ...folderDraft,
      folder: { ...folderDraft.folder, changes: [] },
    })
  ).toBe("Pick at least one kind of change.");
  expect(
    triggerDraftError({
      ...folderDraft,
      folder: { ...folderDraft.folder, fileTypes: "custom", glob: " " },
    })
  ).toContain("pattern");
  expect(triggerDraftError(folderDraft)).toBeNull();
  expect(triggerDraftError(DEFAULT_TRIGGER)).toBeNull();
});
