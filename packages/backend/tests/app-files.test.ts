import { describe, expect, test } from "bun:test";
import type { FileEdit } from "../convex/appFiles";
import {
  appFilesOf,
  applyFileEdits,
  CUSTOM_FILE_MAX,
  CUSTOM_FILES_MAX,
  CUSTOM_FILES_TOTAL_MAX,
  fileErrors,
  pathError,
  resolveAppPath,
} from "../convex/appFiles";
import { checkApp } from "../convex/appModel";
import { kioskApp, studioApp, studioEdits } from "./fixtures/apps";

// Multi-file custom apps (appFiles.ts): path rules and resolution, the
// file map's limits as checkApp reports them, and update_app's file edits.

const errorOf = (raw: unknown): string => {
  const result = checkApp(raw);
  return result.ok ? "" : result.error;
};

describe("paths", () => {
  test("relative, plain and of a known type", () => {
    expect(pathError("index.html")).toBeNull();
    expect(pathError("pages/about.html")).toBeNull();
    expect(pathError("img/logo.svg")).toBeNull();
    expect(pathError("/index.html")).toContain("leading");
    expect(pathError("../secret.html")).toContain('"."');
    expect(pathError("a//b.js")).toContain("letters");
    expect(pathError("run.exe")).toContain(".exe");
    expect(pathError("noext")).toContain("aren't allowed");
    expect(pathError(`${"a/".repeat(7)}x.js`)).toContain("deep");
    expect(pathError(`${"a".repeat(130)}.js`)).toContain("longer");
  });

  test("references resolve against the file they're in", () => {
    expect(resolveAppPath("index.html", "classes.html")).toEqual({
      path: "classes.html",
      search: "",
      hash: "",
    });
    expect(resolveAppPath("pages/about.html", "../css/app.css")?.path).toBe(
      "css/app.css"
    );
    expect(resolveAppPath("pages/about.html", "./team.html")?.path).toBe(
      "pages/team.html"
    );
    expect(resolveAppPath("pages/about.html", "/js/nav.js")?.path).toBe(
      "js/nav.js"
    );
    expect(resolveAppPath("index.html", "member.html?id=3#notes")).toEqual({
      path: "member.html",
      search: "?id=3",
      hash: "#notes",
    });
    expect(resolveAppPath("classes.html", "#top")).toEqual({
      path: "classes.html",
      search: "",
      hash: "#top",
    });
    expect(resolveAppPath("pages/a.html", "../")?.path).toBe("index.html");
    expect(resolveAppPath("a%20b.html", "my%20page.html")?.path).toBe(
      "my page.html"
    );
  });

  test("anything outside the app resolves to nothing", () => {
    expect(resolveAppPath("index.html", "https://example.com/x.js")).toBeNull();
    expect(resolveAppPath("index.html", "//cdn.example.com/x.js")).toBeNull();
    expect(resolveAppPath("index.html", "data:text/plain,hi")).toBeNull();
    expect(resolveAppPath("index.html", "javascript:alert(1)")).toBeNull();
    expect(resolveAppPath("index.html", "../up.html")).toBeNull();
    expect(resolveAppPath("index.html", "")).toBeNull();
  });
});

describe("the file map", () => {
  test("a three-page app with shared CSS and JS is valid", () => {
    expect(errorOf(studioApp)).toBe("");
    expect(appFilesOf(studioApp).entry).toBe("index.html");
  });

  test("a one-page app reads as its index.html", () => {
    const kiosk = kioskApp("artifacts:1");
    expect(errorOf(kiosk)).toBe("");
    expect(appFilesOf(kiosk)).toEqual({
      entry: "index.html",
      files: { "index.html": kiosk.html },
    });
  });

  test("html or files, one of them", () => {
    const { files: _files, ...bare } = studioApp;
    expect(errorOf(bare)).toContain("give the page as html");
    expect(errorOf({ ...studioApp, html: "<p>x</p>" })).toContain("not both");
    expect(errorOf({ ...kioskApp("a:1"), entry: "home.html" })).toContain(
      "only an app with files"
    );
  });

  test("the entry must be a page in the files", () => {
    expect(errorOf({ ...studioApp, entry: "start.html" })).toContain(
      'there\'s no "start.html"'
    );
    expect(errorOf({ ...studioApp, entry: "js/nav.js" })).toContain(
      "isn't an .html page"
    );
    expect(errorOf({ ...studioApp, entry: "classes.html" })).toBe("");
  });

  test("limits on count, size and total are enforced with clear errors", () => {
    const many = Object.fromEntries(
      Array.from({ length: CUSTOM_FILES_MAX + 1 }, (_, index) => [
        `p${index}.html`,
        "<p>x</p>",
      ])
    );
    expect(
      fileErrors({ files: { ...many, "index.html": "<p>home</p>" } })
    ).toContain(
      `files: at most ${CUSTOM_FILES_MAX} (has ${CUSTOM_FILES_MAX + 2})`
    );
    const big = "x".repeat(CUSTOM_FILE_MAX + 1);
    expect(
      fileErrors({ files: { "index.html": "<p>x</p>", "js/big.js": big } })[0]
    ).toBe(
      "files.js/big.js: 200,001 characters; at most 200,000 in one file (split it)"
    );
    const half = "y".repeat(CUSTOM_FILE_MAX);
    const total = fileErrors({
      files: { "index.html": half, "a.js": half, "b.js": half },
    });
    expect(total).toContain(
      `files: 600,000 characters in all; at most ${CUSTOM_FILES_TOTAL_MAX.toLocaleString("en-US")}`
    );
    expect(
      fileErrors({
        files: { "index.html": "<p/>", "img/a.png": "not base64!" },
      })
    ).toEqual(["files.img/a.png: a .png file is base64"]);
    expect(
      fileErrors({
        files: { "index.html": "<p/>", "img/a.png": "iVBORw0KGgo=" },
      })
    ).toEqual([]);
    expect(errorOf({ ...studioApp, files: { "../x.html": "<p/>" } })).toContain(
      "files.../x.html"
    );
  });
});

describe("file edits", () => {
  test("write, edit, delete and rename one file at a time", () => {
    const edited = applyFileEdits(studioApp, [
      ...(studioEdits as readonly FileEdit[]),
      { op: "write", path: "pages/team.html", content: "<h1>Team</h1>" },
      { op: "delete", path: "pages/team.html" },
      { op: "rename", path: "img/logo.svg", to: "img/mark.svg" },
    ]);
    expect(edited.files["js/nav.js"]).toContain('"Pulse Studio Nine"');
    expect(edited.files["css/tokens.css"]).toBe(
      ":root{--studio-accent: #db2777}"
    );
    expect(edited.files["pages/team.html"]).toBeUndefined();
    expect(edited.files["img/mark.svg"]).toBe(studioApp.files["img/logo.svg"]);
    expect(edited.files["index.html"]).toBe(studioApp.files["index.html"]);
    // The original is untouched.
    expect(studioApp.files["js/nav.js"]).toContain('"Pulse Studio"');
    expect(errorOf(edited)).toBe("");
  });

  test("a one-page app becomes files with its page as index.html", () => {
    const kiosk = kioskApp("artifacts:1");
    const edited = applyFileEdits(kiosk, [
      { op: "write", path: "css/extra.css", content: "body{color:red}" },
    ]);
    expect("html" in edited).toBe(false);
    expect(edited.files?.["index.html"]).toBe(kiosk.html);
    expect(errorOf(edited)).toBe("");
  });

  test("renaming the entry moves it", () => {
    const edited = applyFileEdits(studioApp, [
      { op: "rename", path: "index.html", to: "home.html" },
    ]);
    expect(edited.entry).toBe("home.html");
    expect(errorOf(edited)).toBe("");
  });

  test("mistakes say what to fix", () => {
    expect(() =>
      applyFileEdits(studioApp, [
        { op: "edit", path: "js/nav.js", find: "nowhere", replace: "x" },
      ])
    ).toThrow("files[0] (edit js/nav.js): the text to find isn't in js/nav.js");
    expect(() =>
      applyFileEdits(studioApp, [
        { op: "edit", path: "js/nav.js", find: "page", replace: "x" },
      ])
    ).toThrow("times; give more of it");
    expect(() =>
      applyFileEdits(studioApp, [{ op: "delete", path: "js/gone.js" }])
    ).toThrow('there\'s no "js/gone.js"');
    expect(() =>
      applyFileEdits(studioApp, [{ op: "write", path: "../x.js", content: "" }])
    ).toThrow("files[0] (write ../x.js)");
    expect(() =>
      applyFileEdits(studioApp, [
        { op: "rename", path: "js/nav.js", to: "js/data.js" },
      ])
    ).toThrow("already there");
    expect(
      errorOf(applyFileEdits(studioApp, [{ op: "delete", path: "index.html" }]))
    ).toContain("entry");
  });
});
