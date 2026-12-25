import { describe, expect, test } from "bun:test";
import type { PresentedFile } from "@handoff/backend/convex/presentedFileModel";
import { fileUrl, folderListUrl } from "../src/lib/local-files.ts";
import {
  formatFileSize,
  isTooLargeForPreview,
  keepsArrowKeys,
  localPathOf,
  presentedFileAt,
  presentedFilesOf,
  TEXT_PREVIEW_LIMIT,
  viewerStep,
} from "../src/lib/presented-files.ts";

const shot: PresentedFile = {
  kind: "image",
  mime: "image/png",
  name: "shot.png",
  path: "/tmp/shot.png",
  size: 2048,
};
const kept: PresentedFile = {
  kind: "video",
  mime: "video/mp4",
  name: "clip.mp4",
  path: "/data/presented/t1/ab12/clip.mp4",
  size: 4096,
  source: "/data/sandboxes/s1/home/agent/work/clip.mp4",
};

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

describe("presentedFilesOf", () => {
  test("a row's attachments, or none", () => {
    expect(presentedFilesOf({ attachments: [shot] })).toEqual([shot]);
    expect(presentedFilesOf({})).toBeUndefined();
    expect(presentedFilesOf({ attachments: [] })).toBeUndefined();
  });
});

describe("presentedFileAt", () => {
  test("by path, as the text spells it", () => {
    expect(presentedFileAt([shot, kept], "/tmp//shot.png")).toBe(shot);
    expect(presentedFileAt([shot], "/tmp/other.png")).toBeUndefined();
  });

  test("a kept copy by the sandbox path the reply named", () => {
    expect(
      presentedFileAt(
        [shot, kept],
        "/data/sandboxes/s1/home/agent/work/clip.mp4"
      )
    ).toBe(kept);
    expect(presentedFileAt([kept], kept.path)).toBe(kept);
  });

  test("Windows paths with either slash and drive case", () => {
    const win = { ...shot, path: "C:/Users/ana/shot.png" };
    expect(presentedFileAt([win], "c:\\Users\\ana\\shot.png")).toBe(win);
  });
});

describe("runtime URLs", () => {
  test("carry the path and the files token", () => {
    expect(fileUrl("/a b/c.png", "tok")).toBe(
      "http://127.0.0.1:14337/files?path=%2Fa+b%2Fc.png&token=tok"
    );
    expect(folderListUrl("/out", "tok")).toBe(
      "http://127.0.0.1:14337/files/list?path=%2Fout&token=tok"
    );
  });
});

describe("sizes and limits", () => {
  test("formatFileSize", () => {
    expect(formatFileSize(312)).toBe("312 B");
    expect(formatFileSize(18 * 1024)).toBe("18 KB");
    expect(formatFileSize(2.4 * 1024 * 1024)).toBe("2.4 MB");
  });

  test("text over the limit opens in its app", () => {
    const big: PresentedFile = {
      kind: "text",
      mime: "text/plain",
      name: "big.log",
      path: "/a/big.log",
      size: TEXT_PREVIEW_LIMIT + 1,
    };
    expect(isTooLargeForPreview(big)).toBe(true);
    expect(isTooLargeForPreview({ ...big, kind: "video" })).toBe(false);
    expect(isTooLargeForPreview({ ...big, size: 10 })).toBe(false);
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
