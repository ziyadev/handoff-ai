import { expect, test } from "bun:test";
import { openerFor, openFolder } from "../src/local/open-folder.ts";

// "Open folder": the file manager per platform, and folders that aren't
// there are refused before anything starts.

test("Explorer on Windows, with backslashes", () => {
  expect(openerFor("win32", "C:/Users/me/app")).toEqual({
    program: "explorer.exe",
    args: ["C:\\Users\\me\\app"],
  });
});

test("Finder on macOS, xdg-open elsewhere", () => {
  expect(openerFor("darwin", "/Users/me/app").program).toBe("open");
  expect(openerFor("linux", "/home/me/app")).toEqual({
    program: "xdg-open",
    args: ["/home/me/app"],
  });
});

test("a relative path or a missing folder is refused", async () => {
  expect(await openFolder("code/app")).toMatchObject({
    ok: false,
    code: "not_found",
  });
  expect(
    await openFolder("/definitely/not/a/folder/handoff-e2e")
  ).toMatchObject({ ok: false, code: "not_found" });
});
