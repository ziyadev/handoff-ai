import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import {
  mayPresentFiles,
  parsePresentedFiles,
} from "../convex/presentedFileModel";
import { parseRunEvent } from "../convex/runProtocol";

const { FILES_TOKEN_SUBJECT, hmacBase64Url, presentedFileUrl, signFilePath } =
  await import("../convex/presentedFiles");

// Files agents present in their replies (presentedFileModel.ts): what the
// run callback keeps of the runtime's `attachments`, and the `sig` the
// runtime checks on GET /files (packages/runtime local/files.ts).

const clip = {
  path: "/home/dana/out/clip.mp4",
  name: "clip.mp4",
  kind: "video",
  size: 1000,
  mime: "video/mp4",
};

describe("parsePresentedFiles", () => {
  test("keeps valid files, drops the rest", () => {
    expect(
      parsePresentedFiles([
        clip,
        { ...clip, path: "relative/clip.mp4" },
        { ...clip, kind: "spreadsheet" },
        { ...clip, size: -1 },
        { ...clip, path: "C:/Users/dana/a.png", name: "a.png", kind: "image" },
        "nope",
      ])
    ).toEqual([
      clip,
      {
        ...clip,
        path: "C:/Users/dana/a.png",
        name: "a.png",
        kind: "image",
      },
    ]);
    expect(parsePresentedFiles([])).toBeUndefined();
    expect(parsePresentedFiles("x")).toBeUndefined();
    expect(
      parsePresentedFiles(Array.from({ length: 30 }, () => clip))
    ).toHaveLength(20);
  });

  test("a run result carries them", () => {
    const event = parseRunEvent({
      kind: "run",
      organizationId: "org_1",
      userId: "user_1",
      sessionId: "session_1",
      event: "turn-finished",
      result: {
        text: "Made [clip](/home/dana/out/clip.mp4)",
        pushed: false,
        attachments: [clip, { bad: 1 }],
      },
    });
    expect(event?.result?.attachments).toEqual([clip]);
  });
});

describe("mayPresentFiles", () => {
  test.each([
    ["See [clip](/home/dana/clip.mp4)", true],
    ["Saved `C:\\Users\\dana\\a.png`", true],
    ["file:///tmp/a.png", true],
    ["Opened https://example.com/a/b", false],
    ["and/or 1/2", false],
  ] as const)("%s: %p", (text, expected) => {
    expect(mayPresentFiles(text)).toBe(expected);
  });
});

describe("signFilePath", () => {
  test("is the runtime's HMAC", async () => {
    const path = "/home/dana/My Files/bébé.png";
    const expected = createHmac("sha256", "secret")
      .update(`handoff-file:${path}`)
      .digest("base64url");
    expect(await signFilePath("secret", path)).toBe(expected);
  });

  test("the files token is the runtime's filesToken", async () => {
    expect(FILES_TOKEN_SUBJECT).toBe("handoff-files");
    expect(await hmacBase64Url("secret", FILES_TOKEN_SUBJECT)).toBe(
      createHmac("sha256", "secret").update("handoff-files").digest("base64url")
    );
  });

  test("urls carry the path and sig", () => {
    expect(
      presentedFileUrl("http://127.0.0.1:14337/", "/a b/c.png", "s-1")
    ).toBe("http://127.0.0.1:14337/files?path=%2Fa+b%2Fc.png&sig=s-1");
    expect(presentedFileUrl("http://127.0.0.1:14337", "/a", "s", true)).toBe(
      "http://127.0.0.1:14337/files/list?path=%2Fa&sig=s"
    );
  });
});
