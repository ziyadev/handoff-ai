import { describe, expect, test } from "bun:test";
import type { PickerCommand, Ran } from "../src/local/folder-picker.ts";
import { cleanPickedPath, pickFolder } from "../src/local/folder-picker.ts";

// The native folder dialog: the path it prints is cleaned up, and on Linux
// zenity falls back to kdialog, then to "type the path".

const DISPLAY = { DISPLAY: ":0" };

/** A runner that answers per program and records what was tried. */
const runner = (answers: Record<string, Ran>) => {
  const tried: string[] = [];
  const run = (command: PickerCommand): Promise<Ran> => {
    tried.push(command.program);
    return Promise.resolve(
      answers[command.program] ?? { code: -1, missing: true, stdout: "" }
    );
  };
  return { run, tried };
};

describe("cleanPickedPath", () => {
  test("drops the trailing separator and newline", () => {
    expect(cleanPickedPath("/Users/me/code/app/\n")).toBe("/Users/me/code/app");
    expect(cleanPickedPath("C:\\Users\\me\\app\\\r\n")).toBe(
      "C:\\Users\\me\\app"
    );
  });

  test("keeps a bare root", () => {
    expect(cleanPickedPath("/")).toBe("/");
    expect(cleanPickedPath("C:\\")).toBe("C:\\");
  });

  test("an empty answer stays empty", () => {
    expect(cleanPickedPath("  \n")).toBe("");
  });
});

describe("pickFolder", () => {
  test("Linux: zenity's choice is returned", async () => {
    const { run, tried } = runner({
      zenity: { code: 0, missing: false, stdout: "/home/me/app\n" },
    });
    expect(
      await pickFolder("Pick", { platform: "linux", environment: DISPLAY, run })
    ).toEqual({ ok: true, path: "/home/me/app" });
    expect(tried).toEqual(["zenity"]);
  });

  test("Linux: no zenity falls back to kdialog", async () => {
    const { run, tried } = runner({
      kdialog: { code: 0, missing: false, stdout: "/home/me/kde\n" },
    });
    expect(
      await pickFolder("Pick", { platform: "linux", environment: DISPLAY, run })
    ).toEqual({ ok: true, path: "/home/me/kde" });
    expect(tried).toEqual(["zenity", "kdialog"]);
  });

  test("a crashed dialog falls back too", async () => {
    const { run, tried } = runner({
      zenity: { code: 255, missing: false, stdout: "" },
      kdialog: { code: 0, missing: false, stdout: "/srv/app" },
    });
    expect(
      await pickFolder("Pick", { platform: "linux", environment: DISPLAY, run })
    ).toEqual({ ok: true, path: "/srv/app" });
    expect(tried).toEqual(["zenity", "kdialog"]);
  });

  test("closing the dialog is a cancel, not a fallback", async () => {
    const { run, tried } = runner({
      zenity: { code: 1, missing: false, stdout: "" },
    });
    const result = await pickFolder("Pick", {
      platform: "linux",
      environment: DISPLAY,
      run,
    });
    expect(result).toMatchObject({ ok: false, code: "cancelled" });
    expect(tried).toEqual(["zenity"]);
  });

  test("Windows: an empty answer (Cancel) is a cancel", async () => {
    const { run } = runner({
      "powershell.exe": { code: 0, missing: false, stdout: "" },
    });
    expect(
      await pickFolder("Pick", { platform: "win32", environment: {}, run })
    ).toMatchObject({ ok: false, code: "cancelled" });
  });

  test("macOS: osascript's trailing slash is dropped", async () => {
    const { run } = runner({
      osascript: { code: 0, missing: false, stdout: "/Users/me/app/\n" },
    });
    expect(
      await pickFolder("Pick", { platform: "darwin", environment: {}, run })
    ).toEqual({ ok: true, path: "/Users/me/app" });
  });

  test("no dialog program: unavailable, type the path", async () => {
    const { run } = runner({});
    const result = await pickFolder("Pick", {
      platform: "linux",
      environment: DISPLAY,
      run,
    });
    expect(result).toMatchObject({ ok: false, code: "unavailable" });
    expect(result.ok ? "" : result.message).toContain("Type the folder's path");
  });

  test("Linux without a display doesn't try any dialog", async () => {
    const { run, tried } = runner({
      zenity: { code: 0, missing: false, stdout: "/home/me/app" },
    });
    expect(
      await pickFolder("Pick", { platform: "linux", environment: {}, run })
    ).toMatchObject({ ok: false, code: "unavailable" });
    expect(tried).toEqual([]);
  });
});

describe("pickFolder switched off", () => {
  test("HANDOFF_FOLDER_DIALOG=off answers unavailable without a dialog", async () => {
    let ran = false;
    const result = await pickFolder("Pick", {
      platform: "win32",
      environment: { HANDOFF_FOLDER_DIALOG: "off" },
      run: () => {
        ran = true;
        return Promise.resolve({ code: 0, missing: false, stdout: "C:\\x" });
      },
    });
    expect(result.ok).toBe(false);
    expect(ran).toBe(false);
  });
});
