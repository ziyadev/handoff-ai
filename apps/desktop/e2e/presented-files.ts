/**
 * Files an agent presents in its reply (run.ts, the direct-folder step): the
 * stub agent made a PNG, an MP4 and a Markdown file in the folder and linked
 * them (stub-claude.mjs PRESENT-FILES). Checks that the stored final message
 * and update card carry the three as `attachments`, and that the runtime's
 * `GET /files` serves their bytes, with the bearer and with the `sig` the
 * web app gets from `presentedFiles.urls`, including a 206 for a Range.
 */
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tableRows } from "./lib/host.ts";

const RUNTIME = "http://127.0.0.1:14337";
const NAMES = ["preview.png", "clip.mp4", "notes.md"];
const KINDS: Record<string, string> = {
  "preview.png": "image",
  "clip.mp4": "video",
  "notes.md": "markdown",
};
const PARTIAL = 206;
const RANGE_END = 99;
const WAIT_MS = 30_000;
const POLL_MS = 500;

interface Attachment {
  kind: string;
  mime: string;
  name: string;
  path: string;
  size: number;
}

const attachmentsOf = (row: Record<string, unknown>): Attachment[] =>
  Array.isArray(row.attachments) ? (row.attachments as Attachment[]) : [];

const sortedNames = (files: Attachment[]): string[] =>
  files.map((file) => file.name).sort();

const expectThree = (label: string, files: Attachment[], folder: string) => {
  if (sortedNames(files).join() !== [...NAMES].sort().join()) {
    throw new Error(
      `${label}: expected ${NAMES}, got ${JSON.stringify(files)}`
    );
  }
  for (const file of files) {
    if (file.kind !== KINDS[file.name]) {
      throw new Error(`${label}: ${file.name} is ${file.kind}`);
    }
    if (file.path.replaceAll("\\", "/") !== `${folder}/${file.name}`) {
      throw new Error(`${label}: ${file.name} at ${file.path}`);
    }
  }
};

/** The newest stored row of `table` matching, waited for. */
const waitForRow = async (
  adminKey: string,
  table: string,
  matches: (row: Record<string, unknown>) => boolean
): Promise<Record<string, unknown>> => {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling until it's there.
    const row = (await tableRows(adminKey, table)).find(matches);
    if (row) {
      return row;
    }
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
  throw new Error(`no ${table} row with the presented files`);
};

const fetchFile = async (
  path: string,
  init: { headers?: Record<string, string>; sig?: string }
): Promise<Response> => {
  const search = new URLSearchParams({
    path,
    ...(init.sig ? { sig: init.sig } : {}),
  });
  return await fetch(`${RUNTIME}/files?${search.toString()}`, {
    headers: init.headers,
  });
};

export const expectPresentedFiles = async (input: {
  adminKey: string;
  dataDir: string;
  folder: string;
}): Promise<void> => {
  const folder = input.folder.replaceAll("\\", "/");
  const message = await waitForRow(
    input.adminKey,
    "sessionItems",
    (row) => row.type === "message" && attachmentsOf(row).length > 0
  );
  expectThree("final message", attachmentsOf(message), folder);
  const card = await waitForRow(
    input.adminKey,
    "threadActivities",
    (row) =>
      (row.type === "update" || row.type === "report") &&
      attachmentsOf(row).length > 0
  );
  expectThree("update card", attachmentsOf(card), folder);
  process.stdout.write(
    `  presented: ${attachmentsOf(message)
      .map((file) => `${file.name} (${file.kind}, ${file.size} B)`)
      .join(", ")}\n`
  );

  const { SERVICE_SECRET: secret } = JSON.parse(
    readFileSync(join(input.dataDir, "secrets.json"), "utf8")
  ) as { SERVICE_SECRET: string };
  const bearer = { authorization: `Bearer ${secret}` };
  const byName = new Map(
    attachmentsOf(message).map((file) => [file.name, file])
  );
  const png = byName.get("preview.png");
  const mp4 = byName.get("clip.mp4");
  const md = byName.get("notes.md");
  if (!(png && mp4 && md)) {
    throw new Error("a presented file is missing");
  }

  const unsigned = await fetchFile(md.path, {});
  if (unsigned.status !== 401) {
    throw new Error(`GET /files without auth answered ${unsigned.status}`);
  }
  const sig = createHmac("sha256", secret)
    .update(`handoff-file:${png.path}`)
    .digest("base64url");
  const image = await fetchFile(png.path, { sig });
  const imageBytes = Buffer.from(await image.arrayBuffer());
  if (
    image.status !== 200 ||
    image.headers.get("content-type") !== "image/png" ||
    imageBytes.byteLength !== png.size ||
    !imageBytes.equals(readFileSync(join(input.folder, "preview.png")))
  ) {
    throw new Error(
      `GET /files (signed) for the PNG: ${image.status} ${image.headers.get("content-type")} ${imageBytes.byteLength} B`
    );
  }
  // The web app's URLs carry the install's files token (presentedFiles.token).
  const token = createHmac("sha256", secret)
    .update("handoff-files")
    .digest("base64url");
  const viaToken = await fetch(
    `${RUNTIME}/files/list?${new URLSearchParams({ path: folder, token }).toString()}`,
    { headers: { origin: "http://127.0.0.1:14000" } }
  );
  const listing = (await viaToken.json()) as { entries?: { name: string }[] };
  if (
    viaToken.headers.get("access-control-allow-origin") !==
      "http://127.0.0.1:14000" ||
    !listing.entries?.some((entry) => entry.name === "clip.mp4")
  ) {
    throw new Error(`GET /files/list with the token: ${viaToken.status}`);
  }
  const notes = await fetchFile(md.path, { headers: bearer });
  if (notes.status !== 200 || !(await notes.text()).startsWith("# Notes")) {
    throw new Error(`GET /files for the Markdown: ${notes.status}`);
  }
  const part = await fetchFile(mp4.path, {
    headers: { ...bearer, range: `bytes=0-${RANGE_END}` },
  });
  const partBytes = Buffer.from(await part.arrayBuffer());
  const video = readFileSync(join(input.folder, "clip.mp4"));
  if (
    part.status !== PARTIAL ||
    part.headers.get("content-range") !== `bytes 0-${RANGE_END}/${mp4.size}` ||
    part.headers.get("content-type") !== "video/mp4" ||
    !partBytes.equals(video.subarray(0, RANGE_END + 1))
  ) {
    throw new Error(
      `GET /files Range for the MP4: ${part.status} ${part.headers.get("content-range")} ${partBytes.byteLength} B`
    );
  }
  const outside = await fetchFile(join(input.dataDir, "secrets.json"), {
    headers: bearer,
  });
  if (outside.status !== 404) {
    throw new Error(`GET /files outside the roots answered ${outside.status}`);
  }
  process.stdout.write(
    `  GET /files: PNG ${imageBytes.byteLength} B (signed), MP4 206 ${part.headers.get("content-range")}\n`
  );
};
