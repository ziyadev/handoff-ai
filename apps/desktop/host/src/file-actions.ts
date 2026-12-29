/**
 * An agent's changes to the person's files, each with the way back
 * (packages/backend/convex/localFileTools.ts asks for them; the Activity
 * page's Undo sends the way back here):
 *
 * - `POST /local/file-actions/apply` `{ op, path, roots, ... }`: write
 *   (create or overwrite), edit (replace one exact passage), move/rename or
 *   delete one file inside `roots` (the folders the person added). Before
 *   it changes anything it keeps what Undo needs: the old content (a copy
 *   in the SnapshotStore) or the old path. Returns the `undo` to store with
 *   the activity entry, or `undo: null` and `noUndo` (why) when there is
 *   none.
 * - `POST /local/file-actions/undo` `{ undo, roots, force? }`: puts it
 *   back, unless the file changed since (another edit, a new file at the
 *   old path, gone): that is a `conflict` that says what changed. `force`
 *   restores anyway for a content conflict, after keeping a copy of what's
 *   there now; a move never replaces a file.
 *
 * Every path is checked on its real location (links resolved) and every
 * touched path goes into agent-writes.ts, so folder routines don't fire on
 * an agent's own change or on its Undo.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  lstat,
  mkdir,
  readFile,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { AgentWrites } from "./agent-writes.ts";
import { agentWrites } from "./agent-writes.ts";
import {
  authorized,
  checkName,
  isInside,
  moveRoutineFile,
  realRoots,
  realTarget,
} from "./routine-files.ts";
import type { SnapshotStore } from "./snapshot-store.ts";

export const APPLY_PATH = "/local/file-actions/apply";
export const UNDO_PATH = "/local/file-actions/undo";

/** What an agent may write in one call (text). */
export const MAX_WRITE_BYTES = 5 * 1024 * 1024;
/** Files hashed in full; bigger ones are told apart by size and time. */
const MAX_HASH_BYTES = 200 * 1024 * 1024;
/** Bytes looked at to tell a text file from a binary one. */
const SNIFF_BYTES = 8000;

/** How to put a change back (stored with its activity entry). */
export type FileUndo =
  | {
      /** The file now at `from` (still `fingerprint`) goes back to `to`. */
      fingerprint: string;
      from: string;
      op: "move_back";
      to: string;
    }
  | {
      /** What must be at `path` now (null: nothing). */
      expect: string | null;
      op: "restore";
      path: string;
      /** The copy to put back (null: the file didn't exist, take it away). */
      snapshot: string | null;
    };

export type FileOp = "delete" | "edit" | "move" | "write";

export type ApplyResult =
  | {
      created?: boolean;
      noUndo?: string;
      ok: true;
      path: string;
      to?: string;
      undo: FileUndo | null;
    }
  | Refusal;

export type UndoResult =
  | { ok: true; path: string }
  | (Refusal & { forceable?: boolean });

interface Refusal {
  code: string;
  message: string;
  ok: false;
}

const refuse = (code: string, message: string): Refusal => ({
  ok: false,
  code,
  message,
});

const conflict = (message: string, forceable: boolean) => ({
  ...refuse("conflict", message),
  forceable,
});

export interface FileActionDeps {
  registry?: AgentWrites;
  snapshots: SnapshotStore;
}

/** A file's content fingerprint: sha256, or size + time for huge files. */
export const fingerprintOf = async (path: string): Promise<string> => {
  const stats = await stat(path);
  if (stats.size > MAX_HASH_BYTES) {
    return `size:${stats.size}:mtime:${Math.trunc(stats.mtimeMs)}`;
  }
  const hash = createHash("sha256");
  await new Promise<void>((done, fail) => {
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", done)
      .on("error", fail);
  });
  return `sha256:${hash.digest("hex")}`;
};

const fingerprintOfText = (text: string): string =>
  `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;

/** What's at `path` now: a file's fingerprint, "other" (a folder…) or null. */
const stateAt = async (path: string): Promise<string | null> => {
  let stats: Awaited<ReturnType<typeof lstat>>;
  try {
    stats = await lstat(path);
  } catch {
    return null;
  }
  return stats.isFile() ? await fingerprintOf(path) : "other";
};

const isFile = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};

/**
 * Where `path` really is (its folder's links resolved, the file itself
 * may be missing), when that's inside one of `allowed`; else null.
 */
const placeInside = async (
  path: string,
  allowed: readonly string[]
): Promise<string | null> => {
  if (!isAbsolute(path)) {
    return null;
  }
  let real: string;
  try {
    const found = await realTarget(dirname(resolve(path)));
    real = join(found.real, ...found.missing, basename(path));
  } catch {
    return null;
  }
  return allowed.some((root) => isInside(root, real) && real !== root)
    ? real
    : null;
};

const outside = (path: string, roots: readonly string[]): Refusal =>
  refuse(
    "forbidden",
    `${path} is outside the folders you can change: ${roots.join(", ") || "none added yet"}.`
  );

const isText = (bytes: Buffer): boolean =>
  !bytes.subarray(0, SNIFF_BYTES).includes(0);

/** Keeps a copy of `path` for Undo; null + why when it can't. */
const keepCopy = async (
  snapshots: SnapshotStore,
  path: string
): Promise<{ id: string } | { why: string }> => {
  const { size } = await stat(path);
  if (!snapshots.fits(size)) {
    return {
      why: `${basename(path)} is too big to keep a copy of, so this can't be undone.`,
    };
  }
  return { id: await snapshots.save(path, size) };
};

const countOf = (text: string, find: string): number =>
  text.split(find).length - 1;

interface OpInput {
  content?: unknown;
  find?: unknown;
  path: string;
  replace?: unknown;
}

const writeOp = async (
  deps: FileActionDeps,
  input: OpInput,
  target: string
): Promise<ApplyResult> => {
  if (typeof input.content !== "string") {
    return refuse("bad_request", "content is required to write a file.");
  }
  const nameProblem = checkName(target);
  if (nameProblem) {
    return refuse("invalid", nameProblem);
  }
  if (Buffer.byteLength(input.content, "utf8") > MAX_WRITE_BYTES) {
    return refuse("invalid", "That's too much to write in one go (5 MB).");
  }
  const before = await stateAt(target);
  if (before === "other") {
    return refuse("invalid", `${input.path} is a folder, not a file.`);
  }
  let snapshot: string | null = null;
  if (before !== null) {
    const kept = await keepCopy(deps.snapshots, target);
    if ("why" in kept) {
      return refuse("too_big", kept.why);
    }
    snapshot = kept.id;
  }
  (deps.registry ?? agentWrites).add([target]);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, input.content, "utf8");
  return {
    ok: true,
    path: target,
    ...(before === null ? { created: true } : {}),
    undo: {
      op: "restore",
      path: target,
      snapshot,
      expect: fingerprintOfText(input.content),
    },
  };
};

const editOp = async (
  deps: FileActionDeps,
  input: OpInput,
  target: string
): Promise<ApplyResult> => {
  const { find, replace } = input;
  if (typeof find !== "string" || find === "" || typeof replace !== "string") {
    return refuse("bad_request", "find and replace are required to edit.");
  }
  if (!(await isFile(target))) {
    return refuse("not_found", `There's no file at ${input.path}.`);
  }
  const bytes = await readFile(target);
  if (!isText(bytes)) {
    return refuse("invalid", `${basename(target)} isn't a text file.`);
  }
  const text = bytes.toString("utf8");
  const count = countOf(text, find);
  if (count !== 1) {
    return refuse(
      "invalid",
      count === 0
        ? `That passage isn't in ${basename(target)}: read it again and copy it exactly.`
        : `That passage is in ${basename(target)} ${count} times: include more around it so it's there once.`
    );
  }
  const next = text.replace(find, () => replace);
  if (Buffer.byteLength(next, "utf8") > MAX_WRITE_BYTES) {
    return refuse("invalid", "The file would get too big (5 MB).");
  }
  const kept = await keepCopy(deps.snapshots, target);
  if ("why" in kept) {
    return refuse("too_big", kept.why);
  }
  (deps.registry ?? agentWrites).add([target]);
  await writeFile(target, next, "utf8");
  return {
    ok: true,
    path: target,
    undo: {
      op: "restore",
      path: target,
      snapshot: kept.id,
      expect: fingerprintOfText(next),
    },
  };
};

const deleteOp = async (
  deps: FileActionDeps,
  input: OpInput,
  target: string
): Promise<ApplyResult> => {
  if (!(await isFile(target))) {
    return refuse("not_found", `There's no file at ${input.path}.`);
  }
  const kept = await keepCopy(deps.snapshots, target);
  if ("why" in kept) {
    // Nothing is deleted without a way back.
    return refuse("too_big", kept.why.replace("this", "deleting it"));
  }
  (deps.registry ?? agentWrites).add([target]);
  await unlink(target);
  return {
    ok: true,
    path: target,
    undo: { op: "restore", path: target, snapshot: kept.id, expect: null },
  };
};

const moveOp = async (
  deps: FileActionDeps,
  input: OpInput & { to?: unknown },
  roots: string[]
): Promise<ApplyResult> => {
  if (typeof input.to !== "string") {
    return refuse("bad_request", "to is required to move a file.");
  }
  const moved = await moveRoutineFile(
    { from: input.path, to: input.to, roots },
    deps.registry ?? agentWrites
  );
  if (!moved.ok) {
    return moved;
  }
  return {
    ok: true,
    path: moved.from,
    to: moved.to,
    undo: {
      op: "move_back",
      from: moved.to,
      to: moved.from,
      fingerprint: await fingerprintOf(moved.to),
    },
  };
};

/** One change, with every rule above. */
export const applyFileAction = async (
  deps: FileActionDeps,
  input: {
    content?: unknown;
    find?: unknown;
    op: unknown;
    path: unknown;
    replace?: unknown;
    roots: unknown;
    to?: unknown;
  }
): Promise<ApplyResult> => {
  const { op, path, roots } = input;
  if (typeof path !== "string" || !Array.isArray(roots)) {
    return refuse("bad_request", "op, path and roots are required.");
  }
  if (!isAbsolute(path)) {
    return refuse("invalid", "Use the file's full path.");
  }
  const given = roots.filter(
    (root): root is string => typeof root === "string"
  );
  const allowed = await realRoots(given);
  if (op === "move") {
    return await moveOp(deps, { ...input, path }, given);
  }
  const target = await placeInside(path, allowed);
  if (!target) {
    return outside(path, given);
  }
  const opInput = { ...input, path };
  try {
    if (op === "write") {
      return await writeOp(deps, opInput, target);
    }
    if (op === "edit") {
      return await editOp(deps, opInput, target);
    }
    if (op === "delete") {
      return await deleteOp(deps, opInput, target);
    }
  } catch (error) {
    return refuse(
      "failed",
      `Couldn't change the file: ${(error as Error).message}`
    );
  }
  return refuse("bad_request", "op must be write, edit, move or delete.");
};

const isUndo = (value: unknown): value is FileUndo => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const undo = value as Record<string, unknown>;
  if (undo.op === "move_back") {
    return (
      typeof undo.from === "string" &&
      typeof undo.to === "string" &&
      typeof undo.fingerprint === "string"
    );
  }
  return (
    undo.op === "restore" &&
    typeof undo.path === "string" &&
    (undo.snapshot === null || typeof undo.snapshot === "string") &&
    (undo.expect === null || typeof undo.expect === "string")
  );
};

const undoMove = async (
  deps: FileActionDeps,
  undo: Extract<FileUndo, { op: "move_back" }>,
  roots: string[]
): Promise<UndoResult> => {
  const now = await stateAt(undo.from);
  if (now === null) {
    return conflict(
      `${basename(undo.from)} isn't at ${undo.from} any more: it was moved or deleted since.`,
      false
    );
  }
  if (await stateAt(undo.to)) {
    return conflict(
      `There's a file at ${undo.to} now, and Undo never replaces a file.`,
      false
    );
  }
  if (now !== undo.fingerprint) {
    return conflict(
      `${basename(undo.from)} changed after it was moved. Move it back anyway? It keeps the newer changes.`,
      true
    );
  }
  return await moveBack(deps, undo, roots);
};

const moveBack = async (
  deps: FileActionDeps,
  undo: Extract<FileUndo, { op: "move_back" }>,
  roots: string[]
): Promise<UndoResult> => {
  const moved = await moveRoutineFile(
    { from: undo.from, to: undo.to, roots: [...roots, dirname(undo.to)] },
    deps.registry ?? agentWrites
  );
  return moved.ok ? { ok: true, path: moved.to } : moved;
};

const restoreConflict = (
  undo: Extract<FileUndo, { op: "restore" }>,
  now: string | null
): ReturnType<typeof conflict> | null => {
  const name = basename(undo.path);
  if (now === undo.expect) {
    return null;
  }
  if (now === "other") {
    return conflict(`${undo.path} is a folder now.`, false);
  }
  if (undo.expect === null) {
    return conflict(
      `A new ${name} was saved at ${undo.path} since. Put the old one back anyway? A copy of the new one is kept.`,
      true
    );
  }
  if (now === null) {
    return conflict(
      `${name} was deleted or moved since. Put it back anyway?`,
      true
    );
  }
  return conflict(
    `${name} was changed again since. Put the old version back anyway? A copy of the newer one is kept.`,
    true
  );
};

const undoRestore = async (
  deps: FileActionDeps,
  undo: Extract<FileUndo, { op: "restore" }>,
  allowed: readonly string[],
  force: boolean
): Promise<UndoResult> => {
  const target = await placeInside(undo.path, allowed);
  if (!target) {
    return refuse("forbidden", `${undo.path} is outside your folders now.`);
  }
  const copy = undo.snapshot
    ? await deps.snapshots.pathOf(undo.snapshot)
    : null;
  if (undo.snapshot && !copy) {
    return refuse(
      "gone",
      "The saved copy is gone (copies are kept for a while, then cleared), so this can't be undone."
    );
  }
  const now = await stateAt(target);
  const problem = restoreConflict(undo, now);
  if (problem && !(force && problem.forceable)) {
    return problem;
  }
  const registry = deps.registry ?? agentWrites;
  registry.add([target]);
  if (now !== null && now !== "other") {
    // What's there now stays recoverable (a forced Undo, or a file the
    // agent created, taken away).
    const kept = await keepCopy(deps.snapshots, target);
    if ("why" in kept && now !== undo.expect) {
      return refuse("too_big", kept.why);
    }
  }
  if (copy) {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, await readFile(copy));
  } else if (now !== null) {
    await unlink(target);
  }
  return { ok: true, path: target };
};

/** Puts one change back, or says what changed since. */
export const undoFileAction = async (
  deps: FileActionDeps,
  input: { force?: unknown; roots: unknown; undo: unknown }
): Promise<UndoResult> => {
  const { undo, roots } = input;
  if (!(isUndo(undo) && Array.isArray(roots))) {
    return refuse("bad_request", "undo and roots are required.");
  }
  const given = roots.filter(
    (root): root is string => typeof root === "string"
  );
  try {
    if (undo.op === "move_back") {
      if (input.force === true) {
        if (await stateAt(undo.to)) {
          return conflict(
            `There's a file at ${undo.to} now, and Undo never replaces a file.`,
            false
          );
        }
        return await moveBack(deps, undo, given);
      }
      return await undoMove(deps, undo, given);
    }
    return await undoRestore(
      deps,
      undo,
      await realRoots(given),
      input.force === true
    );
  } catch (error) {
    return refuse("failed", `Couldn't undo it: ${(error as Error).message}`);
  }
};

const json = (body: unknown, status = 200): Response =>
  Response.json(body, { status });

/** The host's routes for agents' file changes and their Undo. */
export const fileActionRoutes =
  (serviceSecret: string, deps: FileActionDeps) =>
  async (request: Request): Promise<Response | undefined> => {
    const { pathname } = new URL(request.url);
    if (pathname !== APPLY_PATH && pathname !== UNDO_PATH) {
      return;
    }
    if (request.method !== "POST") {
      return json(
        { ok: false, code: "bad_request", message: "Use POST." },
        405
      );
    }
    if (!authorized(request, serviceSecret)) {
      return json(
        {
          ok: false,
          code: "unauthorized",
          message: "Missing or invalid token.",
        },
        401
      );
    }
    const body: unknown = await request.json().catch(() => null);
    if (typeof body !== "object" || body === null) {
      return json(
        {
          ok: false,
          code: "bad_request",
          message: "Body must be a JSON object.",
        },
        400
      );
    }
    const record = body as Record<string, unknown>;
    if (pathname === APPLY_PATH) {
      return json(
        await applyFileAction(deps, {
          op: record.op,
          path: record.path,
          to: record.to,
          content: record.content,
          find: record.find,
          replace: record.replace,
          roots: record.roots,
        })
      );
    }
    return json(
      await undoFileAction(deps, {
        undo: record.undo,
        roots: record.roots,
        force: record.force,
      })
    );
  };
