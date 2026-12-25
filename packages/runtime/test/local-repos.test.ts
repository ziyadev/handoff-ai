import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runWithTimeout } from "../src/container.ts";
import { pushWithRecovery } from "../src/git-sync.ts";
import {
  compareLocalBranch,
  handleLocalRepoRoute,
  inspectLocalRepo,
  mergeLocalBranch,
  readLocalFile,
} from "../src/local/local-repos.ts";
import { HostContainer } from "../src/local/platform/host-container.ts";
import { installPolyfills } from "../src/local/platform/polyfills.ts";
import {
  fileUrlOf,
  folderNameOf,
  isFileCloneUrl,
  isLocalCloneUrl,
  LOCAL_REPOS_ENV,
  normalizeLocalPath,
  pathOfFileUrl,
  repoSlugOf,
} from "../src/local-repo-spec.ts";
import {
  cloneCommand,
  gitAuthEnv,
  parseStartBody,
  resetCommand,
} from "../src/repo-prep-spec.ts";
import {
  checkoutCommand,
  commitCommand,
  parseCommitOutput,
  parseRunStart,
} from "../src/run-spec.ts";

const root = mkdtempSync(join(tmpdir(), "handoff-local-repos-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => {
  delete process.env[LOCAL_REPOS_ENV];
});

const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
    { cwd, encoding: "utf8" }
  ).trim();

/** A repository with one commit on `main` (checked out). */
const makeRepo = (name: string): string => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "README.md"), "hello\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
  return dir;
};

/** A handoff/ branch with one commit changing `file` (main stays checked out). */
const addWorkBranch = (dir: string, branch: string, file: string) => {
  git(dir, "checkout", "-q", "-b", branch);
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), `${branch}\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", `work on ${file}`);
  git(dir, "checkout", "-q", "main");
};

describe("local paths and file URLs", () => {
  test.each([
    ["/home/me/app", "/home/me/app", "file:///home/me/app"],
    ["/home/me/app/", "/home/me/app", "file:///home/me/app"],
    ["/srv//my app#1", "/srv/my app#1", "file:///srv/my%20app%231"],
    [
      "C:\\Users\\me\\My Project",
      "C:/Users/me/My Project",
      "file:///C:/Users/me/My%20Project",
    ],
    ["c:/Users/me/app", "C:/Users/me/app", "file:///C:/Users/me/app"],
    ["D:\\", "D:/", "file:///D:/"],
    ["/", "/", "file:///"],
  ])("%s", (input, path, url) => {
    const normalized = normalizeLocalPath(input);
    expect(normalized).toMatchObject({ ok: true, path });
    expect(fileUrlOf(input)).toBe(url);
    expect(isFileCloneUrl(url)).toBe(true);
    expect(pathOfFileUrl(url)).toBe(path);
  });

  test.each([
    "",
    "relative/path",
    "~/project",
    "\\\\server\\share\\repo",
    "//server/share",
    "/home/me/../etc",
    "C:relative",
    "/home/me/app\nrm",
    42,
  ])("refuses %p", (input) => {
    expect(normalizeLocalPath(input).ok).toBe(false);
  });

  test("file clone URLs must be canonical", () => {
    for (const url of [
      "file://server/share/repo",
      "file:///home/me/app?x=1",
      "file:///home/me/app#frag",
      "file:///home/me/my app",
      "file:///home/me/../etc",
      "https://github.com/a/b.git",
      "file:///C:/Users/me/a%0Ab",
    ]) {
      expect(isFileCloneUrl(url)).toBe(false);
    }
  });

  test("folder names and repository slugs", () => {
    expect(folderNameOf("C:\\Users\\me\\My App (v2)")).toBe("My App (v2)");
    expect(folderNameOf("/home/me/app/")).toBe("app");
    expect(folderNameOf("D:\\")).toBe("D");
    expect(repoSlugOf("My App (v2)")).toBe("My-App-v2");
    expect(repoSlugOf("..hidden")).toBe("hidden");
    expect(repoSlugOf("日本")).toBe("repository");
  });
});

describe("file:// clone URLs only in local mode", () => {
  const body = (cloneUrl: string): Record<string, unknown> => ({
    organizationId: "org_1",
    userId: "user-1",
    sessionId: "sess1",
    harnessId: "claude-code",
    repo: {
      fullName: "local/app",
      cloneUrl,
      branch: "main",
      workBranch: "handoff/hnd-1-fixer",
    },
    gitToken: "",
    prompt: "Fix the bug",
  });
  const prep = (cloneUrl: string): Record<string, unknown> => ({
    organizationId: "org_1",
    userId: "user-1",
    repositoryId: "repo1",
    prepId: "prep1",
    repo: { fullName: "local/app", cloneUrl, branch: "main" },
    installCommand: null,
    env: {},
    token: "",
    instance: "basic",
  });

  test("the cloud runtime refuses them", () => {
    expect(isLocalCloneUrl("file:///home/me/app")).toBe(false);
    expect(parseRunStart(body("file:///home/me/app")).ok).toBe(false);
    expect(parseStartBody(prep("file:///home/me/app")).ok).toBe(false);
  });

  test("the local runtime accepts them (GitHub URLs still work)", () => {
    process.env[LOCAL_REPOS_ENV] = "1";
    expect(parseRunStart(body("file:///home/me/app")).ok).toBe(true);
    expect(parseRunStart(body("file:///C:/Users/me/My%20App")).ok).toBe(true);
    expect(parseStartBody(prep("file:///home/me/app")).ok).toBe(true);
    expect(parseRunStart(body("https://github.com/a/b.git")).ok).toBe(true);
    expect(parseRunStart(body("file://evil/share")).ok).toBe(false);
    expect(parseRunStart(body("http://example.com/a/b.git")).ok).toBe(false);
  });
});

test("the host container never rewrites file:// URLs", () => {
  const container = new HostContainer({
    root: join(root, "box-map"),
    pathBefore: [],
    pathAfter: [],
  });
  const sandboxTmp = container.hostPath("/tmp");
  expect(container.mapText("file:///tmp/repo", false)).toBe("file:///tmp/repo");
  expect(container.mapText("file:///C:/tmp/repo", false)).toBe(
    "file:///C:/tmp/repo"
  );
  expect(container.mapText("git clone -- file:///C:/tmp/a /tmp/b", false)).toBe(
    `git clone -- file:///C:/tmp/a ${sandboxTmp}/b`
  );
  expect(container.mapText("x=/tmp/a", false)).toBe(`x=${sandboxTmp}/a`);
});

test("a mounted work folder: /home/agent/work is the user's folder", async () => {
  const folder = join(root, "direct-mount");
  mkdirSync(folder);
  const container = new HostContainer({
    root: join(root, "box-direct"),
    pathBefore: [],
    pathAfter: [],
  });
  const sandboxWork = container.hostPath("/home/agent/work");
  container.mountWorkFolder(folder);
  expect(container.hostPath("/home/agent/work")).toBe(folder);
  expect(container.mapText("cat /home/agent/work/a.txt", false)).toBe(
    `cat ${folder}/a.txt`
  );
  // Only the work tree: the rest of the home and look-alikes stay in the box.
  expect(container.hostPath("/home/agent/workspace")).not.toContain(folder);
  expect(container.hostPath("/home/agent/.claude")).not.toContain(folder);
  container.start();
  const exec = await runWithTimeout(
    container,
    ["sh", "-c", "printf hi > note.txt"],
    { cwd: "/home/agent/work", timeoutMs: 10_000 }
  );
  expect(exec.exitCode).toBe(0);
  expect(readFileSync(join(folder, "note.txt"), "utf8")).toBe("hi");
  await container.destroy();
  // Destroying the sandbox never touches the folder, and unmounts it.
  expect(readFileSync(join(folder, "note.txt"), "utf8")).toBe("hi");
  expect(container.hostPath("/home/agent/work")).toBe(sandboxWork);
});

test("repo.direct: only for a local folder", () => {
  const body = (cloneUrl: string) => ({
    organizationId: "org_1",
    userId: "user-1",
    sessionId: "sess1",
    harnessId: "claude-code",
    repo: {
      fullName: "local/notes",
      cloneUrl,
      branch: "main",
      workBranch: "handoff/hnd-1-fixer",
      direct: true,
    },
    gitToken: "",
    prompt: "Tidy up",
  });
  process.env[LOCAL_REPOS_ENV] = "1";
  const local = parseRunStart(body("file:///home/me/notes"));
  expect(local.ok && local.value.repo.direct).toBe(true);
  expect(parseRunStart(body("https://github.com/a/b.git")).ok).toBe(false);
});

describe("inspect", () => {
  test("a git repository: top level, branch, name, file URL", async () => {
    const dir = makeRepo("inspect-me");
    mkdirSync(join(dir, "sub"));
    const result = await inspectLocalRepo({ path: join(dir, "sub") });
    expect(result).toEqual({
      ok: true,
      path: dir,
      branch: "main",
      name: "inspect-me",
      cloneUrl: fileUrlOf(dir),
      direct: false,
    });
  });

  test("a plain folder: direct (no git set up); git init only when asked", async () => {
    const dir = join(root, "plain folder");
    mkdirSync(dir);
    writeFileSync(join(dir, "notes.txt"), "x\n");
    const first = await inspectLocalRepo({ path: dir });
    expect(first).toEqual({
      ok: true,
      direct: true,
      path: dir,
      branch: "main",
      name: "plain folder",
      cloneUrl: fileUrlOf(dir),
    });
    expect(existsSync(join(dir, ".git"))).toBe(false);
    const second = await inspectLocalRepo({ path: dir, initGit: true });
    expect(second).toMatchObject({ ok: true, branch: "main", path: dir });
    expect(git(dir, "log", "--format=%s")).toBe("Initial commit");
    expect(git(dir, "ls-files")).toBe("notes.txt");
  });

  test("missing folders and relative paths", async () => {
    expect(await inspectLocalRepo({ path: join(root, "nope") })).toMatchObject({
      ok: false,
      code: "not_found",
    });
    expect(await inspectLocalRepo({ path: "nope" })).toMatchObject({
      ok: false,
      code: "invalid_path",
    });
  });
});

describe("merge", () => {
  test("into the checked-out base when clean; refused when dirty", async () => {
    const dir = makeRepo("merge-checked-out");
    addWorkBranch(dir, "handoff/hnd-1-fixer", "fix.txt");
    writeFileSync(join(dir, "README.md"), "local edit\n");
    const dirty = await mergeLocalBranch({
      path: dir,
      branch: "handoff/hnd-1-fixer",
      base: "main",
    });
    expect(dirty).toMatchObject({ ok: false, code: "dirty" });
    git(dir, "checkout", "--", "README.md");
    const merged = await mergeLocalBranch({
      path: dir,
      branch: "handoff/hnd-1-fixer",
      base: "main",
      message: "Merge HND-1",
    });
    expect(merged).toMatchObject({
      ok: true,
      where: "checked-out",
      alreadyMerged: false,
    });
    expect(git(dir, "log", "-1", "--format=%s")).toBe("Merge HND-1");
    expect(git(dir, "show", "HEAD:fix.txt")).toBe("handoff/hnd-1-fixer");
    expect(git(dir, "status", "--porcelain")).toBe("");
    const again = await mergeLocalBranch({
      path: dir,
      branch: "handoff/hnd-1-fixer",
      base: "main",
    });
    expect(again).toMatchObject({ ok: true, alreadyMerged: true });
  });

  test("in a temporary worktree when the base isn't checked out", async () => {
    const dir = makeRepo("merge-worktree");
    addWorkBranch(dir, "handoff/hnd-2-fixer", "feature.txt");
    git(dir, "checkout", "-q", "-b", "other");
    writeFileSync(join(dir, "scratch.txt"), "uncommitted\n");
    const merged = await mergeLocalBranch({
      path: dir,
      branch: "handoff/hnd-2-fixer",
      base: "main",
    });
    expect(merged).toMatchObject({ ok: true, where: "worktree" });
    expect(git(dir, "show", "main:feature.txt")).toBe("handoff/hnd-2-fixer");
    expect(git(dir, "branch", "--show-current")).toBe("other");
    expect(git(dir, "worktree", "list").split("\n").length).toBe(1);
  });

  test("conflicts abort cleanly", async () => {
    const dir = makeRepo("merge-conflict");
    addWorkBranch(dir, "handoff/hnd-3-fixer", "README.md");
    writeFileSync(join(dir, "README.md"), "main changed it\n");
    git(dir, "commit", "-q", "-am", "main edit");
    const result = await mergeLocalBranch({
      path: dir,
      branch: "handoff/hnd-3-fixer",
      base: "main",
    });
    expect(result).toMatchObject({
      ok: false,
      code: "conflict",
      conflicts: ["README.md"],
    });
    expect(git(dir, "status", "--porcelain")).toBe("");
  });

  test("only handoff/ branches that exist", async () => {
    const dir = makeRepo("merge-refusals");
    expect(
      await mergeLocalBranch({ path: dir, branch: "main", base: "main" })
    ).toMatchObject({ ok: false, code: "failed" });
    expect(
      await mergeLocalBranch({
        path: dir,
        branch: "handoff/hnd-9-x",
        base: "main",
      })
    ).toMatchObject({ ok: false, code: "no_branch" });
  });
});

test("routes need the service secret", async () => {
  installPolyfills();
  const dir = makeRepo("route-repo");
  const request = (secret: string, path: string, body: unknown) =>
    new Request(`http://127.0.0.1${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const denied = await handleLocalRepoRoute(
    request("wrong", "/local-repo/inspect", { path: dir }),
    "secret"
  );
  expect(denied?.status).toBe(401);
  const ok = await handleLocalRepoRoute(
    request("secret", "/local-repo/inspect", { path: dir }),
    "secret"
  );
  expect(await ok?.json()).toMatchObject({ ok: true, branch: "main" });
  expect(
    await handleLocalRepoRoute(request("secret", "/run/start", {}), "secret")
  ).toBeUndefined();
});

test("a session's git sequence lands a branch in the user's repo and merges", async () => {
  process.env[LOCAL_REPOS_ENV] = "1";
  const userRepo = makeRepo("user project");
  const inspected = await inspectLocalRepo({ path: userRepo });
  if (!inspected.ok) {
    throw new Error(inspected.message);
  }
  const start = parseRunStart({
    organizationId: "org_1",
    userId: "user-1",
    sessionId: "sess1",
    harnessId: "claude-code",
    repo: {
      fullName: "local/user-project",
      cloneUrl: inspected.cloneUrl,
      branch: inspected.branch,
      workBranch: "handoff/hnd-7-fixer",
    },
    gitToken: "",
    prompt: "Add a file",
  });
  if (!start.ok) {
    throw new Error(start.message);
  }
  const { repo } = start.value;
  const container = new HostContainer({
    root: join(root, "sandboxes", "TaskRunner-sess1"),
    pathBefore: [],
    pathAfter: [],
  });
  container.start();
  const run = (cmd: string[], env: Record<string, string> = {}) =>
    runWithTimeout(container, cmd, { env, timeoutMs: 60_000 });
  const authEnv = gitAuthEnv("");
  expect((await run(resetCommand())).exitCode).toBe(0);
  const clone = await run(cloneCommand(repo), authEnv);
  expect(clone.exitCode).toBe(0);
  const checkout = await run(checkoutCommand(repo), authEnv);
  expect(checkout.exitCode).toBe(0);
  // The "agent" edits the clone (inside the sandbox, never the user's folder).
  const work = container.hostPath("/home/agent/work");
  writeFileSync(join(work, "agent.txt"), "written by the agent\n");
  const commit = await run(commitCommand(repo, "Handoff turn 1"), {
    HOME: "/home/agent",
  });
  expect(commit.exitCode).toBe(0);
  expect(parseCommitOutput(commit.stdout).needsPush).toBe(true);
  const pushed = await pushWithRecovery(
    (cmd, options) => runWithTimeout(container, cmd, options),
    repo,
    ""
  );
  expect(pushed.pushState).toBe("pushed");
  // The branch is in the user's repository; their checkout is untouched.
  expect(git(userRepo, "show", "handoff/hnd-7-fixer:agent.txt")).toBe(
    "written by the agent"
  );
  expect(git(userRepo, "branch", "--show-current")).toBe("main");
  expect(git(userRepo, "status", "--porcelain")).toBe("");
  const merged = await mergeLocalBranch({
    path: userRepo,
    branch: repo.workBranch,
    base: repo.branch,
  });
  expect(merged).toMatchObject({ ok: true, where: "checked-out" });
  expect(git(userRepo, "show", "HEAD:agent.txt")).toBe("written by the agent");
  await container.destroy();
});

test("compare and file reads of a pushed branch (GitHub-shaped)", async () => {
  const dir = makeRepo("inspect-branch");
  addWorkBranch(dir, "handoff/hnd-4-fixer", "src/new file.ts");
  const compare = await compareLocalBranch({
    path: dir,
    base: "main",
    branch: "handoff/hnd-4-fixer",
  });
  expect(compare).toMatchObject({
    ahead_by: 1,
    behind_by: 0,
    total_commits: 1,
    files: [
      {
        filename: "src/new file.ts",
        status: "added",
        additions: 1,
        deletions: 0,
        patch: "@@ -0,0 +1 @@\n+handoff/hnd-4-fixer",
      },
    ],
  });
  expect(
    await compareLocalBranch({ path: dir, base: "main", branch: "handoff/x" })
  ).toMatchObject({ ok: false, code: "not_found" });
  const file = (await readLocalFile({
    path: dir,
    ref: "handoff/hnd-4-fixer",
    file: "src/new file.ts",
  })) as { content: string };
  expect(Buffer.from(file.content, "base64").toString()).toBe(
    "handoff/hnd-4-fixer\n"
  );
  expect(
    await readLocalFile({ path: dir, ref: "handoff/hnd-4-fixer", file: "src" })
  ).toEqual([{ name: "new file.ts", type: "file" }]);
  expect(
    await readLocalFile({ path: dir, ref: "main", file: "src/new file.ts" })
  ).toMatchObject({ ok: false, code: "not_found" });
  expect(
    await readLocalFile({ path: dir, ref: "main", file: "../etc/passwd" })
  ).toMatchObject({ ok: false });
});
