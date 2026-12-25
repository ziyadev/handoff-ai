import { afterAll, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createFileAllowlist,
  FILE_ROOTS_FILE,
  filesToken,
  handleFileRoute,
  MAX_KEPT_BYTES,
  PRESENTED_DIR,
  parseRange,
  presentFiles,
  signFilePath,
} from "../src/local/files.ts";
import {
  extractFileRefs,
  fileKindOf,
  mimeOf,
  normalizePresentedPath,
} from "../src/presented-files.ts";

const SECRET = "test-service-secret";

describe("extractFileRefs", () => {
  test("markdown links to absolute paths and file:// URLs", () => {
    expect(
      extractFileRefs(
        "Done: [the chart](/home/me/out/chart.png) and [clip](file:///home/me/out/clip.mp4)."
      )
    ).toEqual(["/home/me/out/chart.png", "/home/me/out/clip.mp4"]);
  });

  test("bare paths, without the sentence's punctuation", () => {
    expect(
      extractFileRefs(
        "I wrote /tmp/work/report.md, see also (/tmp/work/notes.txt). And/or 1/2 aren't paths."
      )
    ).toEqual(["/tmp/work/report.md", "/tmp/work/notes.txt"]);
  });

  test("web URLs and relative paths are not files", () => {
    expect(
      extractFileRefs(
        "See https://example.com/a/b.png and [x](docs/readme.md) and ./src/a.ts"
      )
    ).toEqual([]);
  });

  test("Windows paths and file:///C:/ URLs", () => {
    expect(
      extractFileRefs(
        "Saved C:\\Users\\me\\Desktop\\shot.png and [video](file:///C:/Users/me/clip.mp4) and [doc](C:/Users/me/a.md)"
      )
    ).toEqual([
      "C:/Users/me/clip.mp4",
      "C:/Users/me/a.md",
      "C:/Users/me/Desktop/shot.png",
    ]);
  });

  test("paths with spaces and unicode", () => {
    expect(
      extractFileRefs(
        "[plan](</home/me/My Files/plan v2.md>), [b](file:///home/me/My%20Files/b%C3%A9b%C3%A9.png), `/home/me/My Files/c d.txt` and /home/me/日本/写真.jpg"
      )
    ).toEqual([
      "/home/me/My Files/plan v2.md",
      "/home/me/My Files/bébé.png",
      "/home/me/My Files/c d.txt",
      "/home/me/日本/写真.jpg",
    ]);
  });

  test("a link target with spaces and no angle brackets, and a title", () => {
    expect(
      extractFileRefs('[a](/home/me/a b.png) [c](/home/me/c.png "the c")')
    ).toEqual(["/home/me/a b.png", "/home/me/c.png"]);
  });

  test("duplicates once; `..`, network shares and other hosts never", () => {
    expect(
      extractFileRefs(
        "/tmp/x/a.png /tmp/x/a.png [b](/tmp/../etc/passwd) [c](//server/share/c.png) [d](file://server/d.png)"
      )
    ).toEqual(["/tmp/x/a.png"]);
    expect(normalizePresentedPath("/")).toBeUndefined();
    expect(normalizePresentedPath("c:\\x\\y.png")).toBe("C:/x/y.png");
  });
});

describe("kind and mime", () => {
  test.each([
    ["a.png", "image", "image/png"],
    ["a.JPG", "image", "image/jpeg"],
    ["a.svg", "image", "image/svg+xml"],
    ["a.mp4", "video", "video/mp4"],
    ["a.webm", "video", "video/webm"],
    ["a.mov", "video", "video/quicktime"],
    ["a.mp3", "audio", "audio/mpeg"],
    ["a.wav", "audio", "audio/wav"],
    ["a.pdf", "pdf", "application/pdf"],
    ["a.md", "markdown", "text/markdown"],
    ["a.html", "html", "text/html"],
    ["a.ts", "code", "text/plain"],
    ["a.py", "code", "text/plain"],
    ["a.json", "code", "application/json"],
    ["a.txt", "text", "text/plain"],
    ["a.csv", "text", "text/csv"],
    ["a.zip", "other", "application/octet-stream"],
    ["Makefile", "other", "application/octet-stream"],
  ] as const)("%s is %s (%s)", (name, kind, mime) => {
    expect(fileKindOf(name)).toBe(kind);
    expect(mimeOf(name)).toBe(mime);
  });

  test("a folder", () => {
    expect(fileKindOf("out", true)).toBe("folder");
    expect(mimeOf("out", true)).toBe("inode/directory");
  });
});

describe("parseRange", () => {
  test("start-end, open end, suffix, unsatisfiable", () => {
    expect(parseRange("bytes=0-9", 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange("bytes=90-", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=50-500", 100)).toEqual({ start: 50, end: 99 });
    expect(parseRange("bytes=100-", 100)).toBeNull();
    expect(parseRange("bytes=9-3", 100)).toBeNull();
    expect(parseRange("bytes=0-1,4-5", 100)).toBeUndefined();
    expect(parseRange(null, 100)).toBeUndefined();
  });
});

const root = mkdtempSync(join(tmpdir(), "handoff-files-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const dataDir = join(root, "data");
const sandboxesDir = join(dataDir, "sandboxes");
const workspace = join(sandboxesDir, "TaskRunner-1", "home", "agent", "work");
const folder = join(root, "My Folder");
const outside = join(root, "outside");
for (const dir of [workspace, folder, outside]) {
  mkdirSync(dir, { recursive: true });
}
const VIDEO_BYTES = Buffer.from(
  Array.from({ length: 1000 }, (_, index) => index % 256)
);
writeFileSync(join(workspace, "clip.mp4"), VIDEO_BYTES);
writeFileSync(join(workspace, "notes.md"), "# Notes\n");
mkdirSync(join(workspace, "out"));
writeFileSync(join(workspace, "out", "a.png"), "png");
mkdirSync(join(workspace, ".claude"));
writeFileSync(join(workspace, ".claude", ".credentials.json"), "{}");
writeFileSync(join(folder, "plan v2.md"), "plan");
writeFileSync(join(outside, "secret.txt"), "secret");
symlinkSync(join(outside, "secret.txt"), join(workspace, "escape.txt"));
symlinkSync(outside, join(workspace, "escape-dir"));

const allowlist = createFileAllowlist({ dataDir, sandboxesDir });

const get = async (
  path: string,
  init: { headers?: Record<string, string>; route?: string; sig?: string } = {}
): Promise<Response> => {
  const url = new URL(`http://127.0.0.1:14337${init.route ?? "/files"}`);
  url.searchParams.set("path", path);
  if (init.sig !== undefined) {
    url.searchParams.set("sig", init.sig);
  }
  const response = await handleFileRoute(
    new Request(url, { headers: init.headers }),
    { allowlist, serviceSecret: SECRET }
  );
  if (!response) {
    throw new Error("not a /files route");
  }
  return response;
};
const bearer = { authorization: `Bearer ${SECRET}` };

describe("presentFiles", () => {
  test("keeps existing files inside a root, drops the rest", () => {
    const files = presentFiles(
      allowlist,
      `Made [clip](${workspace}/clip.mp4), ${workspace}/notes.md, [out](${workspace}/out), [gone](${workspace}/gone.png), [escape](${workspace}/escape.txt), ${outside}/secret.txt and ${workspace}/.claude/.credentials.json`
    );
    expect(files).toEqual([
      {
        path: `${workspace}/clip.mp4`,
        name: "clip.mp4",
        kind: "video",
        size: 1000,
        mime: "video/mp4",
        ephemeral: true,
      },
      {
        path: `${workspace}/out`,
        name: "out",
        kind: "folder",
        size: 0,
        mime: "inode/directory",
        ephemeral: true,
      },
      {
        path: `${workspace}/notes.md`,
        name: "notes.md",
        kind: "markdown",
        size: 8,
        mime: "text/markdown",
        ephemeral: true,
      },
    ]);
  });

  test("a registered folder (and its roots file) once Convex names it", () => {
    const text = `[plan](${folder}/plan v2.md)`;
    expect(presentFiles(allowlist, text)).toEqual([]);
    allowlist.setRegistered([folder]);
    expect(presentFiles(allowlist, text).map((file) => file.name)).toEqual([
      "plan v2.md",
    ]);
    const saved = JSON.parse(
      readFileSync(join(dataDir, FILE_ROOTS_FILE), "utf8")
    ) as { roots: string[] };
    expect(saved.roots).toEqual([
      sandboxesDir,
      join(dataDir, PRESENTED_DIR),
      folder,
    ]);
    allowlist.setRegistered([]);
    expect(presentFiles(allowlist, text)).toEqual([]);
  });

  test("container paths map to the sandbox", () => {
    const files = presentFiles(allowlist, "/home/agent/work/notes.md", {
      mapPath: (path) => path.replace("/home/agent/work", workspace),
    });
    expect(files.map((file) => file.path)).toEqual([`${workspace}/notes.md`]);
  });

  test("a real path that a container root prefixes is taken as written", () => {
    const real = `${workspace}/notes.md`;
    const files = presentFiles(allowlist, `See ${real}`, {
      mapPath: (path) => `/elsewhere${path}`,
    });
    expect(files.map((file) => file.path)).toEqual([real]);
  });
});

describe("files presented from a sandbox are kept for the thread", () => {
  test("copied to <dataDir>/presented/<threadId>, still served once the sandbox is gone", async () => {
    const scratch = join(sandboxesDir, "scratch-session");
    mkdirSync(join(scratch, "report"), { recursive: true });
    writeFileSync(join(scratch, "chart.png"), "png-bytes");
    writeFileSync(join(scratch, "report", "a.md"), "# A\n");
    const files = presentFiles(
      allowlist,
      `See ${scratch}/chart.png and [report](${scratch}/report)`,
      { threadId: "thread_1" }
    );
    const kept = join(dataDir, PRESENTED_DIR, "thread_1");
    expect(files.map((file) => file.name)).toEqual(["report", "chart.png"]);
    for (const file of files) {
      expect(file.path.startsWith(`${kept}/`)).toBe(true);
      expect(file.ephemeral).toBeUndefined();
    }
    const [report, png] = files;
    // The text still names the sandbox path: the chip finds the copy by it.
    expect(png?.source).toBe(`${scratch}/chart.png`);
    rmSync(scratch, { recursive: true, force: true });
    const image = await get(png?.path ?? "", { headers: bearer });
    expect(image.status).toBe(200);
    expect(await image.text()).toBe("png-bytes");
    const listing = await get(report?.path ?? "", {
      headers: bearer,
      route: "/files/list",
    });
    expect(
      ((await listing.json()) as { entries: { name: string }[] }).entries.map(
        (entry) => entry.name
      )
    ).toEqual(["a.md"]);
  });

  test("presented again: one copy, refreshed", () => {
    const scratch = join(sandboxesDir, "again");
    mkdirSync(scratch, { recursive: true });
    writeFileSync(join(scratch, "x.txt"), "one");
    const [first] = presentFiles(allowlist, `${scratch}/x.txt`, {
      threadId: "thread_2",
    });
    writeFileSync(join(scratch, "x.txt"), "two");
    const [second] = presentFiles(allowlist, `${scratch}/x.txt`, {
      threadId: "thread_2",
    });
    expect(second?.path).toBe(first?.path ?? "");
    expect(readFileSync(second?.path ?? "", "utf8")).toBe("two");
  });

  test("a registered folder's file and a file past the cap stay put", () => {
    writeFileSync(join(folder, "keep.md"), "mine");
    allowlist.setRegistered([folder]);
    const [own] = presentFiles(allowlist, `[keep](${folder}/keep.md)`, {
      threadId: "thread_3",
    });
    expect(own?.path).toBe(`${folder}/keep.md`);
    expect(own?.ephemeral).toBeUndefined();
    allowlist.setRegistered([]);
    const scratch = join(sandboxesDir, "big");
    mkdirSync(scratch, { recursive: true });
    const big = join(scratch, "big.bin");
    writeFileSync(big, "");
    truncateSync(big, MAX_KEPT_BYTES + 1);
    const [huge] = presentFiles(allowlist, big, { threadId: "thread_3" });
    expect(huge?.path).toBe(big);
    expect(huge?.ephemeral).toBe(true);
    // An id that isn't one never becomes a path.
    const [odd] = presentFiles(allowlist, `${workspace}/notes.md`, {
      threadId: "../x",
    });
    expect(odd?.path).toBe(`${workspace}/notes.md`);
    expect(odd?.ephemeral).toBe(true);
  });
});

describe("GET /files", () => {
  test("needs the bearer or a valid sig", async () => {
    const path = `${workspace}/notes.md`;
    expect((await get(path)).status).toBe(401);
    expect((await get(path, { sig: "nope" })).status).toBe(401);
    expect(
      (await get(path, { sig: signFilePath(SECRET, `${path}x`) })).status
    ).toBe(401);
    const signed = await get(path, { sig: signFilePath(SECRET, path) });
    expect(signed.status).toBe(200);
    expect(await signed.text()).toBe("# Notes\n");
    expect(signed.headers.get("content-type")).toBe(
      "text/markdown; charset=utf-8"
    );
    expect(signed.headers.get("content-security-policy")).toBe("sandbox");
    expect((await get(path, { headers: bearer })).status).toBe(200);
  });

  test("or the install's files token", async () => {
    const path = `${workspace}/notes.md`;
    const url = (token: string) =>
      `http://127.0.0.1:14337/files?${new URLSearchParams({ path, token })}`;
    const answer = async (token: string) =>
      await handleFileRoute(new Request(url(token)), {
        allowlist,
        serviceSecret: SECRET,
      });
    expect((await answer(filesToken(SECRET)))?.status).toBe(200);
    expect((await answer(filesToken("other")))?.status).toBe(401);
    const outsideToken = await handleFileRoute(
      new Request(
        `http://127.0.0.1:14337/files?${new URLSearchParams({ path: `${outside}/secret.txt`, token: filesToken(SECRET) })}`
      ),
      { allowlist, serviceSecret: SECRET }
    );
    expect(outsideToken?.status).toBe(404);
  });

  test("streams a video whole, and a Range as 206", async () => {
    const path = `${workspace}/clip.mp4`;
    const whole = await get(path, { headers: bearer });
    expect(whole.status).toBe(200);
    expect(whole.headers.get("accept-ranges")).toBe("bytes");
    expect(whole.headers.get("content-type")).toBe("video/mp4");
    expect(Buffer.from(await whole.arrayBuffer())).toEqual(VIDEO_BYTES);

    const part = await get(path, {
      headers: { ...bearer, range: "bytes=100-199" },
    });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 100-199/1000");
    expect(part.headers.get("content-length")).toBe("100");
    expect(Buffer.from(await part.arrayBuffer())).toEqual(
      VIDEO_BYTES.subarray(100, 200)
    );

    const tail = await get(path, { headers: { ...bearer, range: "bytes=-5" } });
    expect(Buffer.from(await tail.arrayBuffer())).toEqual(
      VIDEO_BYTES.subarray(995)
    );

    const beyond = await get(path, {
      headers: { ...bearer, range: "bytes=5000-" },
    });
    expect(beyond.status).toBe(416);
    expect(beyond.headers.get("content-range")).toBe("bytes */1000");
  });

  test("outside the roots, symlink escapes and credentials: 404", async () => {
    const paths = [
      `${outside}/secret.txt`,
      `${workspace}/escape.txt`,
      `${workspace}/escape-dir/secret.txt`,
      `${workspace}/.claude/.credentials.json`,
      `${workspace}/missing.png`,
      `${workspace}/../../../../../outside/secret.txt`,
    ];
    const statuses = await Promise.all(
      paths.map(async (path) => ({
        path,
        status: (await get(path, { headers: bearer })).status,
      }))
    );
    expect(statuses).toEqual(paths.map((path) => ({ path, status: 404 })));
  });

  test("a folder is listed, with a sig per entry", async () => {
    const path = workspace;
    expect((await get(path, { headers: bearer })).status).toBe(400);
    const listing = await get(path, {
      route: "/files/list",
      sig: signFilePath(SECRET, path),
      headers: { origin: "http://127.0.0.1:14000" },
    });
    expect(listing.status).toBe(200);
    expect(listing.headers.get("access-control-allow-origin")).toBe(
      "http://127.0.0.1:14000"
    );
    expect(listing.headers.get("access-control-expose-headers")).toContain(
      "Content-Range"
    );
    const body = (await listing.json()) as {
      entries: { kind: string; name: string; path: string; sig: string }[];
    };
    const names = body.entries.map((entry) => entry.name);
    expect(names[0]).toBe("escape-dir");
    expect(names).toContain("clip.mp4");
    expect(names).not.toContain(".claude");
    const notes = body.entries.find((entry) => entry.name === "notes.md");
    expect(notes?.kind).toBe("markdown");
    const fetched = await get(notes?.path ?? "", { sig: notes?.sig ?? "" });
    expect(fetched.status).toBe(200);
  });

  test("POST /files/resolve answers the files a text presents", async () => {
    const response = await handleFileRoute(
      new Request("http://127.0.0.1:14337/files/resolve", {
        method: "POST",
        headers: { ...bearer, "content-type": "application/json" },
        body: JSON.stringify({
          text: `See [plan](file://${encodeURI(`${folder}/plan v2.md`)}) and ${workspace}/notes.md`,
          roots: [folder],
        }),
      }),
      { allowlist, serviceSecret: SECRET }
    );
    const body = (await response?.json()) as {
      attachments: { name: string }[];
    };
    expect(body.attachments.map((file) => file.name)).toEqual([
      "plan v2.md",
      "notes.md",
    ]);
    allowlist.setRegistered([]);
  });

  test("other paths fall through", async () => {
    expect(
      await handleFileRoute(new Request("http://127.0.0.1:14337/health"), {
        allowlist,
        serviceSecret: SECRET,
      })
    ).toBeUndefined();
  });
});
