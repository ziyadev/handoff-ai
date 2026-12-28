import { afterAll, describe, expect, mock, test } from "bun:test";
import { createHmac } from "node:crypto";
import {
  mayPresentFiles,
  parsePresentedFiles,
} from "../convex/presentedFileModel";
import { parseRunEvent } from "../convex/runProtocol";
import { FakeDb } from "./fake-db";

const ORG = "org_1";
let signedIn = true;
const active = () =>
  Promise.resolve(
    signedIn
      ? { userId: "user_dana", access: { organization: { id: ORG } } }
      : null
  );
mock.module("../convex/workspaces", () => ({
  resolveActive: active,
  requireActive: active,
  requirePermission: active,
}));

const {
  FILES_TOKEN_SUBJECT,
  hmacBase64Url,
  presentedFileUrl,
  signFilePath,
  results,
  token,
  urls,
} = await import("../convex/presentedFiles");
const { notePresentedPaths } = await import("../convex/threadCore");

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

  test("a sandbox file keeps its ephemeral mark or source, nothing else", () => {
    expect(
      parsePresentedFiles([
        { ...clip, ephemeral: true },
        { ...clip, ephemeral: "yes", source: "relative/x" },
        { ...clip, source: "/data/sandboxes/s1/clip.mp4" },
      ])
    ).toEqual([
      { ...clip, ephemeral: true },
      clip,
      { ...clip, source: "/data/sandboxes/s1/clip.mp4" },
    ]);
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

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const run = (fn: unknown, ctx: unknown, args: unknown) =>
  (fn as { _handler: Handler })._handler(ctx, args);

describe("urls and token: members, and only what a thread presented", () => {
  const saved = { ...process.env };
  process.env.HANDOFF_DESKTOP = "1";
  process.env.HARNESS_WORKER_URL = "http://127.0.0.1:14337";
  process.env.SERVICE_SECRET = "secret";
  afterAll(() => {
    process.env = saved;
  });

  test("signs presented paths and what's inside a presented folder", async () => {
    const db = new FakeDb();
    const ctx = { db };
    const threadId = await db.insert("threads", { organizationId: ORG });
    await notePresentedPaths(
      ctx as never,
      { _id: threadId as never, organizationId: ORG },
      [
        clip,
        {
          ...clip,
          path: "/home/dana/out/report",
          name: "report",
          kind: "folder",
          size: 0,
          mime: "inode/directory",
        },
      ]
    );
    // Noted once, however often it is presented.
    await notePresentedPaths(
      ctx as never,
      { _id: threadId as never, organizationId: ORG },
      [clip]
    );
    expect(db.rows("presentedPaths")).toHaveLength(2);
    const signed = (await run(urls, ctx, {
      paths: [
        clip.path,
        "/home/dana/out/report/a.md",
        "/home/dana/.ssh/id_ed25519",
        "/home/dana/out",
      ],
    })) as { path: string; url: string }[];
    expect(signed.map((entry) => entry.path)).toEqual([
      clip.path,
      "/home/dana/out/report/a.md",
    ]);
    expect(signed[0]?.url).toBe(
      presentedFileUrl(
        "http://127.0.0.1:14337",
        clip.path,
        await signFilePath("secret", clip.path)
      )
    );
  });

  test("another workspace's paths and signed-out callers get nothing", async () => {
    const db = new FakeDb();
    const ctx = { db };
    const threadId = await db.insert("threads", { organizationId: "org_2" });
    await notePresentedPaths(
      ctx as never,
      { _id: threadId as never, organizationId: "org_2" },
      [clip]
    );
    expect(await run(urls, ctx, { paths: [clip.path] })).toEqual([]);
    expect(await run(token, ctx, {})).toBe(
      await hmacBase64Url("secret", FILES_TOKEN_SUBJECT)
    );
    signedIn = false;
    try {
      expect(await run(token, ctx, {})).toBeNull();
      expect(await run(urls, ctx, { paths: [clip.path] })).toEqual([]);
    } finally {
      signedIn = true;
    }
  });
});

describe("results: everything agents presented, newest first", () => {
  test("file, task, who made it; chats and other workspaces left out", async () => {
    const db = new FakeDb();
    const ctx = { db };
    const task = await db.insert("threads", {
      organizationId: ORG,
      number: 7,
      title: "60-second launch video",
    });
    const chat = await db.insert("threads", {
      organizationId: ORG,
      number: 8,
      title: "My chat",
      kind: "chat",
    });
    const elsewhere = await db.insert("threads", {
      organizationId: "org_2",
      number: 1,
      title: "Other",
    });
    await db.insert("threadAgents", {
      organizationId: ORG,
      threadId: task,
      key: "video-editor",
      name: "Video Editor",
      kind: "worker",
      orchestratorId: "orch_video",
    });
    const pdf = {
      path: "/home/dana/out/script.pdf",
      name: "script.pdf",
      kind: "pdf",
      size: 20,
      mime: "application/pdf",
    };
    const update = await db.insert("threadActivities", {
      organizationId: ORG,
      threadId: task,
      type: "update",
      at: 50,
      authorKey: "video-editor",
      authorId: "video-editor",
      summary: "Cut the video",
      attachments: [clip],
    });
    // The session notes the turn's files first, then its update names them.
    await notePresentedPaths(
      ctx as never,
      { _id: task as never, organizationId: ORG },
      [clip]
    );
    await notePresentedPaths(
      ctx as never,
      { _id: task as never, organizationId: ORG },
      [clip],
      update as never
    );
    // An old row: only its path is known.
    await notePresentedPaths(
      ctx as never,
      { _id: task as never, organizationId: ORG },
      [pdf]
    );
    await notePresentedPaths(
      ctx as never,
      { _id: chat as never, organizationId: ORG },
      [{ ...clip, path: "/home/dana/chat.png", name: "chat.png" }]
    );
    await notePresentedPaths(
      ctx as never,
      { _id: elsewhere as never, organizationId: "org_2" },
      [{ ...clip, path: "/other/x.mp4" }]
    );
    const rows = (await run(results, ctx, {})) as {
      agent: { name: string; teamId?: string } | null;
      at: number;
      file: { kind: string; name: string };
      thread: { key: string; title: string };
    }[];
    expect(rows).toEqual([
      {
        file: {
          ...pdf,
          kind: "other",
          mime: "application/octet-stream",
          size: 0,
        },
        at: expect.any(Number),
        thread: { _id: task, key: "HND-7", title: "60-second launch video" },
        agent: null,
      },
      {
        file: clip,
        at: 50,
        thread: { _id: task, key: "HND-7", title: "60-second launch video" },
        agent: {
          key: "video-editor",
          name: "Video Editor",
          teamId: "orch_video",
        },
      },
    ]);
    signedIn = false;
    try {
      expect(await run(results, ctx, {})).toEqual([]);
    } finally {
      signedIn = true;
    }
  });
});
