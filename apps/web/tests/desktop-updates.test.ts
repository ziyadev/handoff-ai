import { expect, test } from "bun:test";
import { describeUpdate, formatBytes } from "../src/lib/desktop-updates.ts";

test("before any check it offers a check", () => {
  const view = describeUpdate({ state: "idle" });
  expect(view.canCheck).toBe(true);
  expect(view.canDownload).toBe(false);
  expect(view.percent).toBeNull();
});

test("up to date says so", () => {
  const view = describeUpdate({ state: "upToDate" });
  expect(view.summary).toBe("You're on the latest version.");
  expect(view.tone).toBe("success");
});

test("a found update offers the download with its notes", () => {
  const view = describeUpdate({
    state: "available",
    version: "0.1.18",
    notes: "Bigger text",
    date: null,
  });
  expect(view.canDownload).toBe(true);
  expect(view.summary).toContain("0.1.18");
  expect(view.notes).toBe("Bigger text");
});

test("a download shows its progress and blocks another check", () => {
  const view = describeUpdate({
    state: "downloading",
    version: "0.1.18",
    downloaded: 42 * 1024 * 1024,
    total: 84 * 1024 * 1024,
  });
  expect(view.percent).toBe(50);
  expect(view.busy).toBe(true);
  expect(view.canCheck).toBe(false);
  expect(view.summary).toBe("Downloading 0.1.18… 50% (42.0 MB of 84.0 MB)");
});

test("a download of unknown size still shows what arrived", () => {
  const view = describeUpdate({
    state: "downloading",
    version: "0.1.18",
    downloaded: 2048,
    total: null,
  });
  expect(view.percent).toBe(0);
  expect(view.summary).toBe("Downloading 0.1.18… 2 KB");
});

test("a downloaded update offers the restart only", () => {
  const view = describeUpdate({
    state: "ready",
    version: "0.1.18",
    notes: null,
  });
  expect(view.canRestart).toBe(true);
  expect(view.canCheck).toBe(false);
  expect(view.canDownload).toBe(false);
  expect(view.percent).toBe(100);
});

test("an error shows its message", () => {
  const view = describeUpdate({
    state: "error",
    message: "Couldn't download the update: signature mismatch",
  });
  expect(view.tone).toBe("error");
  expect(view.summary).toContain("signature mismatch");
  expect(view.canCheck).toBe(true);
});

test("sizes read in KB and MB", () => {
  expect(formatBytes(0)).toBe("0 KB");
  expect(formatBytes(1536)).toBe("2 KB");
  expect(formatBytes(84 * 1024 * 1024)).toBe("84.0 MB");
});
