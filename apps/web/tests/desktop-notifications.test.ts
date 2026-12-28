import { describe, expect, test } from "bun:test";
import {
  isInAppPath,
  openNotification,
  shellShowsNotifications,
} from "../src/lib/desktop-notifications.ts";

// A click on a desktop notification (src/lib/desktop-notifications.ts):
// Handoff comes to the front, then the thread or chat it came from opens.
// Paths come from the backend (desktopNotifyModel.notificationPath).

const clickOn = (path: string) => {
  const calls: string[] = [];
  const opened = openNotification(path, {
    focus: () => calls.push("focus"),
    navigate: (to) => calls.push(`navigate ${to}`),
  });
  return { calls, opened };
};

describe("notification click", () => {
  test("opens the thread it came from", () => {
    expect(clickOn("/threads/hnd-12")).toEqual({
      calls: ["focus", "navigate /threads/hnd-12"],
      opened: true,
    });
  });

  test("opens the Home chat it came from", () => {
    expect(clickOn("/chat/k17abc").calls).toEqual([
      "focus",
      "navigate /chat/k17abc",
    ]);
  });

  test("never leaves the app: other origins and schemes only focus", () => {
    for (const path of [
      "https://evil.test/x",
      "//evil.test/x",
      "javascript:alert(1)",
      "/a\\b",
      "",
    ]) {
      expect(isInAppPath(path)).toBe(false);
      expect(clickOn(path)).toEqual({ calls: ["focus"], opened: false });
    }
  });

  test("a plain browser shows them itself (no desktop shell)", () => {
    expect(shellShowsNotifications()).toBe(false);
  });
});
