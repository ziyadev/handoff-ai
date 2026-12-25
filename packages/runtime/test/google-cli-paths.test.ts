import { describe, expect, test } from "bun:test";
import {
  antigravityAppPaths,
  antigravityCliDirs,
  hasAntigravityApp,
} from "../src/local/google-cli-paths.ts";

describe("where the Antigravity CLI is installed", () => {
  test("Windows: the official installer, winget, then ~/.local/bin", () => {
    expect(
      antigravityCliDirs({
        platform: "win32",
        home: "C:\\Users\\dana",
        env: { LOCALAPPDATA: "C:\\Users\\dana\\AppData\\Local" },
      })
    ).toEqual([
      "C:\\Users\\dana\\AppData\\Local\\agy\\bin",
      "C:\\Users\\dana\\AppData\\Local\\Microsoft\\WinGet\\Links",
      "C:\\Users\\dana\\.local\\bin",
    ]);
  });

  test("Windows without LOCALAPPDATA: its default under the profile", () => {
    expect(
      antigravityCliDirs({
        platform: "win32",
        home: "C:\\Users\\dana",
        env: {},
      })[0]
    ).toBe("C:\\Users\\dana\\AppData\\Local\\agy\\bin");
  });

  test("macOS: ~/.local/bin (install.sh), then Homebrew", () => {
    expect(
      antigravityCliDirs({ platform: "darwin", home: "/Users/dana", env: {} })
    ).toEqual([
      "/Users/dana/.local/bin",
      "/opt/homebrew/bin",
      "/usr/local/bin",
    ]);
  });

  test("Linux: ~/.local/bin, $XDG_BIN_HOME, /usr/local/bin, Linuxbrew", () => {
    expect(
      antigravityCliDirs({
        platform: "linux",
        home: "/home/dana",
        env: { XDG_BIN_HOME: "/home/dana/bin" },
      })
    ).toEqual([
      "/home/dana/.local/bin",
      "/home/dana/bin",
      "/usr/local/bin",
      "/home/linuxbrew/.linuxbrew/bin",
    ]);
  });
});

describe("the Antigravity desktop app", () => {
  test("Windows: per-user install first, then Program Files", () => {
    expect(
      antigravityAppPaths({
        platform: "win32",
        home: "C:\\Users\\dana",
        env: {
          LOCALAPPDATA: "C:\\Users\\dana\\AppData\\Local",
          ProgramFiles: "D:\\Apps",
        },
      })
    ).toEqual([
      "C:\\Users\\dana\\AppData\\Local\\Programs\\Antigravity",
      "D:\\Apps\\Antigravity",
    ]);
  });

  test("found when any of its places exists", () => {
    const places = {
      platform: "darwin" as const,
      home: "/Users/dana",
      env: {},
    };
    expect(
      hasAntigravityApp(
        places,
        (path) => path === "/Applications/Antigravity.app"
      )
    ).toBe(true);
    expect(hasAntigravityApp(places, () => false)).toBe(false);
  });
});
