import { describe, expect, test } from "bun:test";
import { parseFolderListing } from "../src/lib/local-files.ts";
import {
  baseName,
  detectKind,
  fileFromPath,
  findLocalPaths,
  formatFileSize,
  isLikelyLocalPath,
  isTooLargeForPreview,
  keepsArrowKeys,
  localPathOf,
  presentedFilesOf,
  TEXT_PREVIEW_LIMIT,
  UNKNOWN_SIZE,
  viewerStep,
} from "../src/lib/presented-files.ts";

describe("localPathOf", () => {
  test("POSIX absolute paths pass through", () => {
    expect(localPathOf("/Users/ana/Desktop/report.md")).toBe(
      "/Users/ana/Desktop/report.md"
    );
    expect(localPathOf("  /tmp/out.png  ")).toBe("/tmp/out.png");
  });

  test("Windows drive paths, either slash", () => {
    expect(localPathOf("C:\\Users\\ana\\out.png")).toBe(
      "C:\\Users\\ana\\out.png"
    );
    expect(localPathOf("d:/work/notes.txt")).toBe("d:/work/notes.txt");
  });

  test("file:// URLs decode, and drive letters lose the leading slash", () => {
    expect(localPathOf("file:///Users/ana/My%20Report.pdf")).toBe(
      "/Users/ana/My Report.pdf"
    );
    expect(localPathOf("file:///C:/Temp/x.html")).toBe("C:/Temp/x.html");
    expect(localPathOf("file://localhost/tmp/a.txt")).toBe("/tmp/a.txt");
    expect(localPathOf("file:///home/ana/%C3%A9t%C3%A9.md")).toBe(
      "/home/ana/été.md"
    );
  });

  test("relative paths, URLs and remote file hosts are not local", () => {
    expect(localPathOf("src/lib/a.ts")).toBeUndefined();
    expect(localPathOf("https://example.com/a.png")).toBeUndefined();
    expect(localPathOf("//cdn.example.com/a.png")).toBeUndefined();
    expect(localPathOf("file://server/share/a.txt")).toBeUndefined();
    expect(localPathOf("file:///")).toBeUndefined();
  });
});

describe("isLikelyLocalPath", () => {
  test("files and known roots read as paths", () => {
    expect(isLikelyLocalPath("/Users/ana/report.md")).toBe(true);
    expect(isLikelyLocalPath("/home/ana/out")).toBe(true);
    expect(isLikelyLocalPath("/src/Makefile")).toBe(true);
    expect(isLikelyLocalPath("C:\\Users\\ana")).toBe(true);
  });

  test("routes and single segments don't", () => {
    expect(isLikelyLocalPath("/api/users")).toBe(false);
    expect(isLikelyLocalPath("/settings")).toBe(false);
    expect(isLikelyLocalPath("/report.md")).toBe(false);
    expect(isLikelyLocalPath("C:\\")).toBe(false);
  });
});

describe("findLocalPaths", () => {
  test("links, file URLs, code spans and bare paths, once each, in order", () => {
    const text = [
      "Saved to /Users/ana/Desktop/report.md.",
      "Also `/Users/ana/My Docs/plan v2.pdf` and [the clip](file:///home/ana/clip%20one.mp4).",
      "On Windows: C:\\Users\\ana\\out.png, and [spaces](</tmp/a b/été.txt>).",
      "Again /Users/ana/Desktop/report.md",
    ].join("\n");
    expect(findLocalPaths(text)).toEqual([
      "/Users/ana/Desktop/report.md",
      "/Users/ana/My Docs/plan v2.pdf",
      "/home/ana/clip one.mp4",
      "C:\\Users\\ana\\out.png",
      "/tmp/a b/été.txt",
    ]);
  });

  test("skips URLs, routes, words with slashes and fenced code", () => {
    const text = [
      "See https://github.com/acme/app/blob/main/src/a.ts and and/or /api/users.",
      "```",
      "/Users/ana/inside-fence.md",
      "```",
    ].join("\n");
    expect(findLocalPaths(text)).toEqual([]);
  });

  test("unicode and trailing punctuation", () => {
    expect(findLocalPaths("Done: /home/ana/résumé-ü.pdf!")).toEqual([
      "/home/ana/résumé-ü.pdf",
    ]);
  });
});

describe("detectKind", () => {
  test("by extension", () => {
    expect(detectKind("/a/b/photo.JPG")).toBe("image");
    expect(detectKind("/a/b/clip.mov")).toBe("video");
    expect(detectKind("/a/b/voice.m4a")).toBe("audio");
    expect(detectKind("/a/b/doc.pdf")).toBe("pdf");
    expect(detectKind("/a/b/notes.md")).toBe("markdown");
    expect(detectKind("/a/b/index.html")).toBe("html");
    expect(detectKind("/a/b/main.tsx")).toBe("code");
    expect(detectKind("/a/b/server.log")).toBe("text");
    expect(detectKind("C:\\a\\b.zip")).toBe("other");
  });

  test("falls back to known names, the content type, then folder", () => {
    expect(detectKind("/a/Dockerfile")).toBe("code");
    expect(detectKind("/a/LICENSE")).toBe("text");
    expect(detectKind("/a/blob", "image/png")).toBe("image");
    expect(detectKind("/a/blob.bin", "text/plain")).toBe("text");
    expect(detectKind("/a/out")).toBe("folder");
    expect(detectKind("/a/out.v2/")).toBe("folder");
    expect(detectKind("/a/.env")).toBe("folder");
  });
});

describe("presentedFilesOf", () => {
  test("reads the host's attachments and drops malformed ones", () => {
    const row = {
      attachments: [
        {
          kind: "image",
          mime: "image/png",
          name: "shot.png",
          path: "/tmp/shot.png",
          size: 2048,
        },
        { path: "/tmp/notes.md" },
        { kind: "image" },
        "nope",
      ],
    };
    expect(presentedFilesOf(row)).toEqual([
      {
        kind: "image",
        mime: "image/png",
        name: "shot.png",
        path: "/tmp/shot.png",
        size: 2048,
      },
      {
        kind: "markdown",
        mime: "",
        name: "notes.md",
        path: "/tmp/notes.md",
        size: UNKNOWN_SIZE,
      },
    ]);
  });

  test("rows from before the field have none", () => {
    expect(presentedFilesOf({ body: "hi" })).toBeUndefined();
    expect(presentedFilesOf({ attachments: [] })).toBeUndefined();
  });
});

describe("sizes and limits", () => {
  test("formatFileSize", () => {
    expect(formatFileSize(UNKNOWN_SIZE)).toBe("");
    expect(formatFileSize(312)).toBe("312 B");
    expect(formatFileSize(18 * 1024)).toBe("18 KB");
    expect(formatFileSize(2.4 * 1024 * 1024)).toBe("2.4 MB");
  });

  test("text over the limit opens in its app", () => {
    const big = { ...fileFromPath("/a/big.log"), size: TEXT_PREVIEW_LIMIT + 1 };
    expect(isTooLargeForPreview(big)).toBe(true);
    expect(isTooLargeForPreview({ ...big, kind: "video" })).toBe(false);
    expect(isTooLargeForPreview(fileFromPath("/a/small.md"))).toBe(false);
  });

  test("baseName", () => {
    expect(baseName("/a/b/c.txt")).toBe("c.txt");
    expect(baseName("C:\\a\\b\\")).toBe("b");
    expect(baseName("/")).toBe("");
  });
});

describe("viewer keyboard", () => {
  test("left and right step within bounds", () => {
    expect(viewerStep("ArrowRight", 0, 3)).toBe(1);
    expect(viewerStep("ArrowLeft", 2, 3)).toBe(1);
    expect(viewerStep("ArrowLeft", 0, 3)).toBeUndefined();
    expect(viewerStep("ArrowRight", 2, 3)).toBeUndefined();
  });

  test("other keys and single files don't move it", () => {
    expect(viewerStep("ArrowDown", 0, 3)).toBeUndefined();
    expect(viewerStep("Enter", 0, 3)).toBeUndefined();
    expect(viewerStep("ArrowRight", 0, 1)).toBeUndefined();
  });

  test("fields and media controls keep their arrow keys", () => {
    expect(keepsArrowKeys({ tagName: "VIDEO" })).toBe(true);
    expect(keepsArrowKeys({ tagName: "INPUT" })).toBe(true);
    expect(keepsArrowKeys({ isContentEditable: true, tagName: "DIV" })).toBe(
      true
    );
    expect(keepsArrowKeys({ tagName: "BUTTON" })).toBe(false);
  });
});

describe("parseFolderListing", () => {
  test("entries come folders first, by name, with kinds", () => {
    const entries = parseFolderListing("/Users/ana/out", {
      entries: [
        { name: "b.png", size: 10 },
        { name: "assets", type: "dir" },
        { name: "a.md", path: "/Users/ana/out/a.md", size: 5 },
        { name: "build", size: 1 },
      ],
    });
    expect(entries.map((entry) => [entry.name, entry.kind])).toEqual([
      ["assets", "folder"],
      ["a.md", "markdown"],
      ["b.png", "image"],
      ["build", "other"],
    ]);
    expect(entries[2]?.path).toBe("/Users/ana/out/b.png");
  });

  test("a bare array and Windows folders", () => {
    const entries = parseFolderListing("C:\\out", [{ name: "x.txt" }]);
    expect(entries[0]?.path).toBe("C:\\out\\x.txt");
    expect(parseFolderListing("/a", { nope: true })).toEqual([]);
  });
});
