/**
 * Local repositories on the user's computer (desktop app only, served by
 * `startRuntime`; the Cloudflare Worker has no such routes):
 *
 * - `POST /local-repo/inspect` `{ path, initGit? }`: checks that `path` is an
 *   absolute folder and answers, for a git work tree, its top level, the
 *   checked-out branch, the folder name and the `file://` URL runs clone
 *   from. A plain folder (no git, or no commit yet) is a `direct` folder:
 *   agents work in it in place, and nothing is set up in it. Only an
 *   explicit `initGit` runs `git init` and a first commit instead.
 * - `POST /local-repo/find` `{ query, extraPaths? }`: folders on the
 *   computer matching a name or a well-known folder ("my desktop"), best
 *   first (find-folders.ts).
 * - `POST /local-repo/merge` `{ path, branch, base }`: merges a pushed
 *   Handoff work branch into `base` in the user's folder: in place when
 *   `base` is checked out (refused while that work tree has uncommitted
 *   changes), else in a temporary `git worktree`.
 *
 * - `POST /local-repo/compare` `{ path, base, branch }` and
 *   `POST /local-repo/file` `{ path, ref, file }`: read-only views of a
 *   pushed branch, shaped like GitHub's compare / contents answers (the
 *   orchestrator's read_diff and read_file on a local folder).
 *
 * - `POST /local-repo/open` `{ path }`: shows the folder in the computer's
 *   file manager (open-folder.ts).
 *
 * All need the `SERVICE_SECRET` bearer like every other runtime route.
 * Expected refusals answer 200 `{ ok: false, code, message }`.
 */

import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { badRequest, errorResponse, isAuthorized, readJson } from "../http.ts";
import {
  fileUrlOf,
  folderNameOf,
  normalizeLocalPath,
} from "../local-repo-spec.ts";
import { isSafeBranch } from "../repo-prep-spec.ts";
import { findFolders } from "./find-folders.ts";
import { pickFolder } from "./folder-picker.ts";
import { openFolder } from "./open-folder.ts";

const GIT_TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const MAX_MESSAGE_LENGTH = 500;
const MAX_CONFLICTS = 20;
const HANDOFF_BRANCH_PREFIX = "handoff/";
/** Commits made here when the user has no git identity configured. */
const FALLBACK_NAME = "Handoff";
const FALLBACK_EMAIL = "handoff@localhost";
const NEWLINES = /\r?\n/u;

interface GitResult {
  code: number;
  stderr: string;
  stdout: string;
}

export type LocalRepoInspection =
  | {
      branch: string;
      cloneUrl: string;
      /**
       * Not a git repository (or one without commits): agents work in the
       * folder itself, like a person would, with no branch or clone.
       * `branch` is then only a placeholder.
       */
      direct: boolean;
      name: string;
      ok: true;
      path: string;
    }
  | {
      code: "invalid_path" | "not_found" | "not_a_repo" | "unsupported";
      message: string;
      ok: false;
    };

export type LocalMergeResult =
  | {
      alreadyMerged: boolean;
      commitSha: string;
      ok: true;
      where: "checked-out" | "worktree";
    }
  | LocalMergeFailure;

export interface LocalMergeFailure {
  code:
    | "invalid_path"
    | "not_a_repo"
    | "no_branch"
    | "dirty"
    | "conflict"
    | "failed";
  conflicts?: string[];
  message: string;
  ok: false;
}

const exitCodeOf = (error: { code?: unknown } | null): number => {
  if (!error) {
    return 0;
  }
  return typeof error.code === "number" ? error.code : 1;
};

/** Runs git without a shell (paths go through as argv, Windows included). */
export const runGit = (args: string[], cwd?: string): Promise<GitResult> =>
  new Promise((resolve) => {
    execFile(
      "git",
      args,
      {
        cwd,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
      },
      (error, stdout, stderr) => {
        resolve({
          code: exitCodeOf(error),
          stdout: String(stdout),
          stderr: String(stderr),
        });
      }
    );
  });

const clip = (text: string): string => {
  const trimmed = text.trim();
  return trimmed.length > MAX_MESSAGE_LENGTH
    ? `${trimmed.slice(0, MAX_MESSAGE_LENGTH)}…`
    : trimmed;
};

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** `-c user.name/-c user.email` when the repository has no identity of its own. */
const identityArgs = async (path: string): Promise<string[]> => {
  const [name, email] = await Promise.all([
    runGit(["-C", path, "config", "user.name"]),
    runGit(["-C", path, "config", "user.email"]),
  ]);
  return [
    ...(name.stdout.trim() ? [] : ["-c", `user.name=${FALLBACK_NAME}`]),
    ...(email.stdout.trim() ? [] : ["-c", `user.email=${FALLBACK_EMAIL}`]),
  ];
};

/** The checked-out branch, else `main`/`master` when one exists (detached HEAD). */
const currentBranch = async (path: string): Promise<string | null> => {
  const head = await runGit([
    "-C",
    path,
    "symbolic-ref",
    "-q",
    "--short",
    "HEAD",
  ]);
  const branch = head.stdout.trim();
  if (head.code === 0 && branch) {
    return branch;
  }
  const candidates = ["main", "master"];
  const found = await Promise.all(
    candidates.map((candidate) =>
      runGit([
        "-C",
        path,
        "rev-parse",
        "-q",
        "--verify",
        `refs/heads/${candidate}`,
      ])
    )
  );
  const index = found.findIndex((result) => result.code === 0);
  if (index >= 0) {
    return candidates[index] ?? null;
  }
  return null;
};

const hasCommit = async (path: string): Promise<boolean> =>
  (await runGit(["-C", path, "rev-parse", "-q", "--verify", "HEAD^{commit}"]))
    .code === 0;

/** `git init` (if needed) + a first commit of whatever the folder holds. */
const initialCommit = async (path: string): Promise<GitResult> => {
  const identity = await identityArgs(path);
  const add = await runGit(["-C", path, "add", "-A"]);
  if (add.code !== 0) {
    return add;
  }
  return await runGit([
    "-C",
    path,
    ...identity,
    "commit",
    "-q",
    "--no-verify",
    "--allow-empty",
    "-m",
    "Initial commit",
  ]);
};

/** Branch name a direct (non-git) folder is recorded with. */
export const DIRECT_FOLDER_BRANCH = "main";

/** A folder agents work in directly (no git). */
const directFolder = (path: string): LocalRepoInspection => ({
  ok: true,
  path,
  branch: DIRECT_FOLDER_BRANCH,
  name: folderNameOf(path),
  cloneUrl: fileUrlOf(path),
  direct: true,
});

const samePath = (a: string, b: string): boolean =>
  a.replaceAll("\\", "/").toLowerCase() ===
  b.replaceAll("\\", "/").toLowerCase();

/**
 * Whether git's top level is the home folder while the person named a
 * folder inside it (a dotfiles repository in the home folder): their
 * Desktop or Documents is then not that repository.
 */
const isHomeRepository = (toplevel: string, path: string): boolean =>
  samePath(toplevel, homedir()) && !samePath(toplevel, path);

/**
 * `git rev-parse --show-toplevel` for a folder; a folder outside any work
 * tree is a direct folder (or, with `initGit`, gets `git init` first).
 */
const workTreeTop = async (
  path: string,
  initGit: boolean
): Promise<GitResult | LocalRepoInspection> => {
  const top = await runGit(["-C", path, "rev-parse", "--show-toplevel"]);
  if (top.code === 0) {
    return top;
  }
  const bare = await runGit(["-C", path, "rev-parse", "--is-bare-repository"]);
  if (bare.code === 0 && bare.stdout.trim() === "true") {
    return {
      ok: false,
      code: "unsupported",
      message: "That's a bare repository: pick the folder you work in.",
    };
  }
  if (!initGit) {
    return directFolder(path);
  }
  const init = await runGit(["-C", path, "init", "-q", "-b", "main"]);
  if (init.code !== 0) {
    return {
      ok: false,
      code: "unsupported",
      message: `git init failed: ${clip(init.stderr)}`,
    };
  }
  return await runGit(["-C", path, "rev-parse", "--show-toplevel"]);
};

export const inspectLocalRepo = async (input: {
  initGit?: boolean;
  path: unknown;
}): Promise<LocalRepoInspection> => {
  const normalized = normalizeLocalPath(input.path);
  if (!normalized.ok) {
    return { ok: false, code: "invalid_path", message: normalized.message };
  }
  const { path } = normalized;
  if (!isDirectory(path)) {
    return {
      ok: false,
      code: "not_found",
      message: `There is no folder at ${path} on this computer.`,
    };
  }
  const top = await workTreeTop(path, input.initGit === true);
  if ("ok" in top) {
    return top;
  }
  const toplevel = normalizeLocalPath(top.stdout.trim());
  if (top.code !== 0 || !toplevel.ok) {
    return {
      ok: false,
      code: "unsupported",
      message: `Couldn't read the repository at ${path}: ${clip(top.stderr)}`,
    };
  }
  if (!input.initGit && isHomeRepository(toplevel.path, path)) {
    return directFolder(path);
  }
  if (!(await hasCommit(toplevel.path))) {
    if (!input.initGit) {
      return directFolder(path);
    }
    const commit = await initialCommit(toplevel.path);
    if (commit.code !== 0) {
      return {
        ok: false,
        code: "unsupported",
        message: `The first commit failed: ${clip(commit.stderr || commit.stdout)}`,
      };
    }
  }
  const branch = await currentBranch(toplevel.path);
  if (!(branch && isSafeBranch(branch))) {
    return {
      ok: false,
      code: "unsupported",
      message: `${toplevel.path} has no branch checked out: check out the branch agents should start from.`,
    };
  }
  return {
    ok: true,
    path: toplevel.path,
    branch,
    name: folderNameOf(toplevel.path),
    cloneUrl: fileUrlOf(toplevel.path),
    direct: false,
  };
};

/** Files with conflicts in a work tree (after a failed merge). */
const conflictsIn = async (dir: string): Promise<string[]> => {
  const result = await runGit([
    "-C",
    dir,
    "diff",
    "--name-only",
    "--diff-filter=U",
  ]);
  return result.stdout
    .split(NEWLINES)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, MAX_CONFLICTS);
};

/** The work tree that has `branch` checked out (main or a linked worktree), if any. */
const worktreeOf = async (
  path: string,
  branch: string
): Promise<string | null> => {
  const list = await runGit(["-C", path, "worktree", "list", "--porcelain"]);
  let dir: string | null = null;
  for (const line of list.stdout.split(NEWLINES)) {
    if (line.startsWith("worktree ")) {
      dir = line.slice("worktree ".length);
    } else if (line === `branch refs/heads/${branch}` && dir) {
      return dir;
    }
  }
  return null;
};

const mergeIn = async (
  dir: string,
  input: { branch: string; message: string }
): Promise<LocalMergeFailure | { commitSha: string; ok: true }> => {
  const identity = await identityArgs(dir);
  const merge = await runGit([
    "-C",
    dir,
    ...identity,
    "merge",
    "--no-ff",
    "--no-edit",
    "-m",
    input.message,
    `refs/heads/${input.branch}`,
  ]);
  if (merge.code !== 0) {
    const conflicts = await conflictsIn(dir);
    await runGit(["-C", dir, "merge", "--abort"]);
    return conflicts.length > 0
      ? {
          ok: false,
          code: "conflict",
          conflicts,
          message: `Merging ${input.branch} has conflicts in ${conflicts.join(", ")}. Nothing was changed.`,
        }
      : {
          ok: false,
          code: "failed",
          message: `git merge failed: ${clip(merge.stderr || merge.stdout)}`,
        };
  }
  const head = await runGit(["-C", dir, "rev-parse", "HEAD"]);
  return { ok: true, commitSha: head.stdout.trim() };
};

export const mergeLocalBranch = async (input: {
  base: unknown;
  branch: unknown;
  message?: unknown;
  path: unknown;
}): Promise<LocalMergeResult> => {
  const normalized = normalizeLocalPath(input.path);
  if (!normalized.ok) {
    return { ok: false, code: "invalid_path", message: normalized.message };
  }
  const { path } = normalized;
  const { base, branch } = input;
  if (
    !(
      isSafeBranch(branch) &&
      branch.startsWith(HANDOFF_BRANCH_PREFIX) &&
      isSafeBranch(base)
    )
  ) {
    return { ok: false, code: "failed", message: "Invalid branch names." };
  }
  const message =
    typeof input.message === "string" && input.message.trim()
      ? clip(input.message)
      : `Merge ${branch} (Handoff)`;
  if (!isDirectory(path)) {
    return {
      ok: false,
      code: "invalid_path",
      message: `The folder ${path} isn't there anymore.`,
    };
  }
  const [work, target] = await Promise.all([
    runGit([
      "-C",
      path,
      "rev-parse",
      "-q",
      "--verify",
      `refs/heads/${branch}^{commit}`,
    ]),
    runGit([
      "-C",
      path,
      "rev-parse",
      "-q",
      "--verify",
      `refs/heads/${base}^{commit}`,
    ]),
  ]);
  if (work.code !== 0) {
    return {
      ok: false,
      code: "no_branch",
      message: `${branch} isn't in ${path}: the worker's commits haven't been pushed there yet.`,
    };
  }
  if (target.code !== 0) {
    return {
      ok: false,
      code: "no_branch",
      message: `The base branch ${base} isn't in ${path}.`,
    };
  }
  const ancestor = await runGit([
    "-C",
    path,
    "merge-base",
    "--is-ancestor",
    work.stdout.trim(),
    target.stdout.trim(),
  ]);
  if (ancestor.code === 0) {
    return {
      ok: true,
      alreadyMerged: true,
      commitSha: target.stdout.trim(),
      where: "checked-out",
    };
  }
  const checkedOut = await worktreeOf(path, base);
  if (checkedOut) {
    const status = await runGit([
      "-C",
      checkedOut,
      "status",
      "--porcelain",
      "--untracked-files=no",
    ]);
    if (status.code !== 0 || status.stdout.trim() !== "") {
      return {
        ok: false,
        code: "dirty",
        message: `${base} is checked out in ${checkedOut} with uncommitted changes. Commit or stash them, then merge again (or merge ${branch} yourself).`,
      };
    }
    const merged = await mergeIn(checkedOut, { branch, message });
    return merged.ok
      ? { ...merged, alreadyMerged: false, where: "checked-out" }
      : merged;
  }
  // `base` isn't checked out anywhere: merge in a throwaway worktree.
  const scratch = mkdtempSync(join(tmpdir(), "handoff-merge-"));
  const dir = join(scratch, "tree");
  try {
    const add = await runGit(["-C", path, "worktree", "add", "-q", dir, base]);
    if (add.code !== 0) {
      return {
        ok: false,
        code: "failed",
        message: `Couldn't check out ${base} to merge into: ${clip(add.stderr)}`,
      };
    }
    const merged = await mergeIn(dir, { branch, message });
    return merged.ok
      ? { ...merged, alreadyMerged: false, where: "worktree" }
      : merged;
  } finally {
    await runGit(["-C", path, "worktree", "remove", "--force", dir]);
    rmSync(scratch, { recursive: true, force: true });
    await runGit(["-C", path, "worktree", "prune"]);
  }
};

// ---- Read-only inspection (the orchestrator's read_diff / read_file) ----

const MAX_DIFF_BYTES = 400_000;
const MAX_FILE_BYTES = 200_000;
const MAX_TREE_ENTRIES = 500;
const DIFF_HEADER = /^diff --git a\/(?<from>.*) b\/(?<to>.*)$/u;
const TAB = "\t";
const WHITESPACE = /\s+/u;
const STATUS_NAMES: Record<string, string> = {
  A: "added",
  D: "removed",
  M: "modified",
  R: "renamed",
  C: "copied",
  T: "changed",
};

interface ReadFailure {
  code: "invalid_path" | "not_found" | "failed";
  message: string;
  ok: false;
}

const readTarget = (input: {
  path: unknown;
}): { ok: true; path: string } | ReadFailure => {
  const normalized = normalizeLocalPath(input.path);
  if (!normalized.ok) {
    return { ok: false, code: "invalid_path", message: normalized.message };
  }
  if (!isDirectory(normalized.path)) {
    return {
      ok: false,
      code: "invalid_path",
      message: `The folder ${normalized.path} isn't there anymore.`,
    };
  }
  return { ok: true, path: normalized.path };
};

const refExists = async (path: string, ref: string): Promise<boolean> =>
  (
    await runGit([
      "-C",
      path,
      "rev-parse",
      "-q",
      "--verify",
      `refs/heads/${ref}^{commit}`,
    ])
  ).code === 0;

/** Splits `git diff` output into per-file patches (hunks only, like GitHub's). */
const patchesOf = (diff: string): Map<string, string> => {
  const patches = new Map<string, string>();
  let file: string | null = null;
  let lines: string[] = [];
  let inHunks = false;
  const flush = () => {
    while (lines.at(-1) === "") {
      lines.pop();
    }
    if (file !== null && lines.length > 0) {
      patches.set(file, lines.join("\n"));
    }
  };
  for (const line of diff.split("\n")) {
    const header = DIFF_HEADER.exec(line);
    if (header?.groups) {
      flush();
      file = header.groups.to ?? null;
      lines = [];
      inHunks = false;
    } else if (line.startsWith("@@")) {
      inHunks = true;
      lines.push(line);
    } else if (inHunks) {
      lines.push(line);
    }
  }
  flush();
  return patches;
};

/**
 * What `branch` changes compared with `base` (merge base), in the shape of
 * GitHub's compare API (`ahead_by`, `behind_by`, `total_commits`, `files`
 * with `filename`, `status`, `additions`, `deletions`, `patch`).
 */
export const compareLocalBranch = async (input: {
  base: unknown;
  branch: unknown;
  path: unknown;
}): Promise<Record<string, unknown> | ReadFailure> => {
  const target = readTarget(input);
  if (!target.ok) {
    return target;
  }
  const { path } = target;
  const { base, branch } = input;
  if (!(isSafeBranch(base) && isSafeBranch(branch))) {
    return { ok: false, code: "failed", message: "Invalid branch names." };
  }
  if (!(await refExists(path, branch))) {
    return {
      ok: false,
      code: "not_found",
      message: `Nothing is pushed on \`${branch}\` yet.`,
    };
  }
  const range = `refs/heads/${base}...refs/heads/${branch}`;
  const [counts, numstat, names, diff] = await Promise.all([
    runGit(["-C", path, "rev-list", "--left-right", "--count", range]),
    runGit([
      "-C",
      path,
      "-c",
      "core.quotePath=false",
      "diff",
      "--numstat",
      "-M",
      range,
    ]),
    runGit([
      "-C",
      path,
      "-c",
      "core.quotePath=false",
      "diff",
      "--name-status",
      "-M",
      range,
    ]),
    runGit([
      "-C",
      path,
      "-c",
      "core.quotePath=false",
      "diff",
      "-M",
      "--no-color",
      "--no-ext-diff",
      range,
    ]),
  ]);
  if (counts.code !== 0 || numstat.code !== 0) {
    return {
      ok: false,
      code: "failed",
      message: `git diff failed: ${clip(counts.stderr || numstat.stderr)}`,
    };
  }
  const [behind = 0, ahead = 0] = counts.stdout
    .trim()
    .split(WHITESPACE)
    .map((value) => Number(value) || 0);
  const statuses = new Map<string, string>();
  for (const line of names.stdout.split("\n").filter(Boolean)) {
    const parts = line.split(TAB);
    const code = (parts[0] ?? "M").charAt(0);
    const file = parts.at(-1);
    if (file) {
      statuses.set(file, STATUS_NAMES[code] ?? "modified");
    }
  }
  const patches =
    diff.stdout.length <= MAX_DIFF_BYTES
      ? patchesOf(diff.stdout)
      : new Map<string, string>();
  const files = numstat.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [added = "0", removed = "0", ...rest] = line.split(TAB);
      const raw = rest.join(TAB);
      // Renames read `old => new` (or `dir/{old => new}`): keep the new name.
      const filename =
        [...statuses.keys()].find((name) => raw.endsWith(name)) ?? raw;
      return {
        filename,
        status: statuses.get(filename) ?? "modified",
        additions: Number(added) || 0,
        deletions: Number(removed) || 0,
        ...(patches.has(filename) ? { patch: patches.get(filename) } : {}),
      };
    });
  return {
    ahead_by: ahead,
    behind_by: behind,
    total_commits: ahead,
    files,
  };
};

/**
 * One file (or directory listing) at `ref`, in the shape of GitHub's
 * contents API: `{ content (base64), encoding }` for a file, an array of
 * `{ name, type: "file" | "dir" }` for a directory.
 */
export const readLocalFile = async (input: {
  file: unknown;
  path: unknown;
  ref: unknown;
}): Promise<unknown> => {
  const target = readTarget(input);
  if (!target.ok) {
    return target;
  }
  const { path } = target;
  const { file, ref } = input;
  if (
    !isSafeBranch(ref) ||
    typeof file !== "string" ||
    file.startsWith("/") ||
    file.split("/").includes("..")
  ) {
    return { ok: false, code: "failed", message: "Invalid file or ref." };
  }
  const object = `refs/heads/${ref}:${file}`;
  const type = await runGit(["-C", path, "cat-file", "-t", object]);
  const kind = type.stdout.trim();
  if (type.code !== 0) {
    return {
      ok: false,
      code: "not_found",
      message: `${file} doesn't exist on ${ref}.`,
    };
  }
  if (kind === "tree") {
    const tree = await runGit(["-C", path, "ls-tree", object]);
    return tree.stdout
      .split("\n")
      .filter(Boolean)
      .slice(0, MAX_TREE_ENTRIES)
      .map((line) => {
        const [meta = "", name = ""] = line.split(TAB);
        return { name, type: meta.includes(" tree ") ? "dir" : "file" };
      });
  }
  const size = await runGit(["-C", path, "cat-file", "-s", object]);
  if (Number(size.stdout.trim()) > MAX_FILE_BYTES) {
    return {
      ok: false,
      code: "failed",
      message: `${file} is too large to read here.`,
    };
  }
  const blob = await new Promise<Buffer | null>((resolve) => {
    execFile(
      "git",
      ["-C", path, "cat-file", "blob", object],
      {
        encoding: "buffer",
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
        windowsHide: true,
      },
      (error, stdout) => resolve(error ? null : stdout)
    );
  });
  if (!blob) {
    return { ok: false, code: "failed", message: `Couldn't read ${file}.` };
  }
  return { content: blob.toString("base64"), encoding: "base64" };
};

const INSPECT_PATH = "/local-repo/inspect";
const MERGE_PATH = "/local-repo/merge";
const COMPARE_PATH = "/local-repo/compare";
const FILE_PATH = "/local-repo/file";
const PICK_PATH = "/local-repo/pick";
const FIND_PATH = "/local-repo/find";
const OPEN_PATH = "/local-repo/open";
const ROUTES = new Set([
  FIND_PATH,
  INSPECT_PATH,
  MERGE_PATH,
  COMPARE_PATH,
  FILE_PATH,
  PICK_PATH,
  OPEN_PATH,
]);

/**
 * The local-repository routes, or undefined for any other path (the
 * caller falls through to the runtime's own routes).
 */
export const handleLocalRepoRoute = async (
  request: Request,
  serviceSecret: string
): Promise<Response | undefined> => {
  const { pathname } = new URL(request.url);
  if (!ROUTES.has(pathname)) {
    return;
  }
  if (request.method !== "POST") {
    return errorResponse(405, "bad_request", "Use POST.");
  }
  if (!isAuthorized(request, serviceSecret)) {
    return errorResponse(401, "unauthorized", "Missing or invalid token.");
  }
  const body = await readJson(request);
  if (typeof body !== "object" || body === null) {
    return badRequest("Body must be a JSON object.");
  }
  const record = body as Record<string, unknown>;
  if (pathname === PICK_PATH) {
    return Response.json(
      await pickFolder(
        typeof record.title === "string" ? record.title : undefined
      )
    );
  }
  if (pathname === FIND_PATH) {
    const extraPaths = Array.isArray(record.extraPaths)
      ? record.extraPaths.filter(
          (path): path is string => typeof path === "string"
        )
      : [];
    return Response.json(await findFolders(record.query, { extraPaths }));
  }
  if (pathname === OPEN_PATH) {
    return Response.json(await openFolder(record.path));
  }
  if (pathname === INSPECT_PATH) {
    return Response.json(
      await inspectLocalRepo({
        path: record.path,
        initGit: record.initGit === true,
      })
    );
  }
  if (pathname === COMPARE_PATH) {
    return Response.json(
      await compareLocalBranch({
        path: record.path,
        base: record.base,
        branch: record.branch,
      })
    );
  }
  if (pathname === FILE_PATH) {
    return Response.json(
      await readLocalFile({
        path: record.path,
        ref: record.ref,
        file: record.file,
      })
    );
  }
  return Response.json(
    await mergeLocalBranch({
      path: record.path,
      branch: record.branch,
      base: record.base,
      message: record.message,
    })
  );
};
