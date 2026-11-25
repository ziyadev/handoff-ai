import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GitRun, GitRunResult } from "../src/git-sync.ts";
import {
  classifyPushError,
  noticeAfterPush,
  parseReconcileOutput,
  parseSyncOutput,
  pushWithRecovery,
  reconcileCommand,
  syncCommand,
} from "../src/git-sync.ts";
import { WORKDIR } from "../src/repo-prep-spec.ts";
import type { RunRepo } from "../src/run-spec.ts";
import {
  checkoutCommand,
  commitCommand,
  parseCommitOutput,
  pushCommand,
} from "../src/run-spec.ts";

const repo: RunRepo = {
  fullName: "acme/shop",
  cloneUrl: "https://github.com/acme/shop.git",
  branch: "main",
  workBranch: "handoff/hnd-12-fixer",
};

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const FORCED_REFSPEC = /push[^\n]*\+HEAD/u;
const TOKEN = "ghs_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";

describe("sync and reconcile scripts", () => {
  test("sync passes the branches and extra refs as args, never in the script", () => {
    const cmd = syncCommand(repo, [
      "refs/heads/handoff/hnd-12-*",
      "refs/pull/84/head",
      "feature/x",
      "refs/tags/v1",
    ]);
    expect(cmd.slice(0, 2)).toEqual(["sh", "-c"]);
    expect(cmd.slice(3)).toEqual([
      "sync",
      "main",
      "handoff/hnd-12-fixer",
      "refs/heads/handoff/hnd-12-*",
      "refs/remotes/origin/handoff/hnd-12-*",
      "refs/pull/84/head",
      "refs/remotes/origin/pr/84",
      "refs/heads/feature/x",
      "refs/remotes/origin/feature/x",
      // No tracking ref for tags: reported as a miss, never fetched.
      "refs/tags/v1",
      "",
    ]);
    const script = cmd[2] ?? "";
    for (const ref of ["main", "hnd-12", "pull/84", "feature/x", "v1"]) {
      expect(script).not.toContain(ref);
    }
    expect(script).toContain("--depth=200");
    expect(script).toContain("--deepen=500");
    expect(script).toContain("--unshallow");
  });

  test("sync defaults to the repo's fetchRefs", () => {
    const cmd = syncCommand({ ...repo, fetchRefs: ["refs/pull/*/head"] });
    expect(cmd.slice(-2)).toEqual([
      "refs/pull/*/head",
      "refs/remotes/origin/pr/*",
    ]);
    expect(syncCommand(repo).slice(3)).toEqual([
      "sync",
      "main",
      "handoff/hnd-12-fixer",
    ]);
  });

  test("reconcile takes the work branch and fallback message as args", () => {
    const cmd = reconcileCommand(repo, "Uncommitted changes from turn 3");
    expect(cmd.slice(3)).toEqual([
      "reconcile",
      "handoff/hnd-12-fixer",
      "Uncommitted changes from turn 3",
    ]);
    expect(cmd[2]).not.toContain("hnd-12");
    expect(cmd[2]).not.toContain("--force");
  });

  test("no script ever force-pushes", () => {
    for (const cmd of [
      pushCommand(repo),
      syncCommand(repo, ["refs/pull/1/head"]),
      reconcileCommand(repo, "m"),
      checkoutCommand(repo),
    ]) {
      const script = cmd[2] ?? "";
      expect(script).not.toContain("--force");
      expect(script).not.toContain("push -f");
      expect(script).not.toMatch(FORCED_REFSPEC);
    }
  });
});

describe("sync and reconcile output", () => {
  test("parses a full sync", () => {
    expect(
      parseSyncOutput(
        [
          "base=ok",
          `remote=${SHA_A}`,
          "miss=refs/pull/9/head",
          "miss=refs/tags/v1",
          "mergebase=ok",
          "behind=12",
          `basehead=${SHA_B}`,
          "fetched=,origin/handoff/hnd-12-reviewer,origin/pr/84",
        ].join("\n")
      )
    ).toEqual({
      baseFetched: true,
      workFetchFailed: false,
      remoteHead: SHA_A,
      baseHead: SHA_B,
      mergeBase: "ok",
      behind: 12,
      fetched: ["origin/handoff/hnd-12-reviewer", "origin/pr/84"],
      missing: ["refs/pull/9/head", "refs/tags/v1"],
    });
  });

  test("parses a failed sync", () => {
    expect(
      parseSyncOutput(
        "base=failed\nwork=failed\nremote=none\nmergebase=missing\nfetched=\n"
      )
    ).toEqual({
      baseFetched: false,
      workFetchFailed: true,
      mergeBase: "missing",
      fetched: [],
      missing: [],
    });
  });

  test("parses reconcile states", () => {
    expect(
      parseReconcileOutput(`state=merged\nrewritten=yes\nhead=${SHA_A}\n`)
    ).toEqual({
      state: "merged",
      rewritten: true,
      conflicts: [],
      head: SHA_A,
    });
    expect(
      parseReconcileOutput(
        "conflict=src/a.ts\nconflict=src/b.ts\nstate=diverged\nrewritten=no\n"
      )
    ).toEqual({
      state: "diverged",
      rewritten: false,
      conflicts: ["src/a.ts", "src/b.ts"],
    });
    for (const state of ["ahead", "equal", "new", "fast-forwarded", "busy"]) {
      expect(parseReconcileOutput(`state=${state}`).state).toBe(state);
    }
    expect(parseReconcileOutput("fatal: nope").state).toBe("unknown");
  });
});

describe("push errors", () => {
  test.each([
    [
      "rejected",
      ` ! [rejected]        HEAD -> handoff/hnd-74-fixer (non-fast-forward)
error: failed to push some refs to 'https://github.com/ziyadev/feedbackr.git'
hint: Updates were rejected because the tip of your current branch is behind`,
    ],
    [
      "rejected",
      ` ! [rejected]        HEAD -> handoff/hnd-74-fixer (fetch first)
error: failed to push some refs to 'https://github.com/ziyadev/feedbackr.git'
hint: Updates were rejected because the remote contains work that you do not`,
    ],
    [
      "protected",
      `remote: error: GH006: Protected branch update failed for refs/heads/main.
remote: error: Changes must be made through a pull request.
To https://github.com/acme/shop.git
 ! [remote rejected] HEAD -> main (protected branch hook declined)
error: failed to push some refs to 'https://github.com/acme/shop.git'`,
    ],
    [
      "protected",
      ` ! [remote rejected] HEAD -> x (pre-receive hook declined)
error: failed to push some refs to 'https://github.com/acme/shop.git'`,
    ],
    [
      "auth",
      `remote: Permission to acme/shop.git denied to handoff-ai[bot].
fatal: unable to access 'https://github.com/acme/shop.git/': The requested URL returned error: 403`,
    ],
    [
      "auth",
      "remote: Invalid username or token.\nfatal: Authentication failed for 'https://github.com/acme/shop.git/'",
    ],
    [
      "timeout",
      "fatal: unable to access 'https://github.com/acme/shop.git/': Failed to connect to github.com port 443 after 133005 ms: Connection timed out",
    ],
    ["unknown", "fatal: the remote end hung up unexpectedly"],
  ])("%s", (code, stderr) => {
    expect(classifyPushError(stderr)).toBe(
      code as ReturnType<typeof classifyPushError>
    );
  });
});

const ok = (stdout = ""): GitRunResult => ({
  exitCode: 0,
  stdout,
  stderr: "",
  timedOut: false,
});

const failed = (stderr: string, exitCode = 91): GitRunResult => ({
  exitCode,
  stdout: "",
  stderr,
  timedOut: false,
});

const REJECTED = ` ! [rejected]        HEAD -> handoff/hnd-12-fixer (fetch first)
error: failed to push some refs to 'https://github.com/acme/shop.git'`;

/** A `run` that answers each script (by its `$0` name) from a list. */
const scripted = (
  answers: Record<string, GitRunResult[]>
): { calls: string[][]; envs: Record<string, string>[]; run: GitRun } => {
  const calls: string[][] = [];
  const envs: Record<string, string>[] = [];
  const run: GitRun = (cmd, options) => {
    calls.push(cmd);
    envs.push(options.env);
    const name = cmd[3] ?? "";
    const next = answers[name]?.shift();
    if (!next) {
      throw new Error(`unexpected ${name}`);
    }
    return Promise.resolve(next);
  };
  return { calls, envs, run };
};

const names = (calls: string[][]): string[] => calls.map((cmd) => cmd[3] ?? "");

const noForce = (calls: string[][]): void => {
  for (const cmd of calls) {
    for (const part of cmd) {
      expect(part).not.toContain("--force");
    }
  }
};

describe("pushWithRecovery", () => {
  test("a push that goes through", async () => {
    const { calls, envs, run } = scripted({ push: [ok()] });
    expect(await pushWithRecovery(run, repo, TOKEN)).toEqual({
      pushState: "pushed",
      historyRewritten: false,
    });
    expect(names(calls)).toEqual(["push"]);
    expect(envs[0]?.GIT_CONFIG_VALUE_0).toContain("AUTHORIZATION: basic");
  });

  test("rejected, then merged (a rewritten history), then pushed", async () => {
    const { calls, run } = scripted({
      push: [failed(REJECTED), ok()],
      sync: [ok(`base=ok\nremote=${SHA_B}\nfetched=\n`)],
      reconcile: [ok(`state=merged\nrewritten=yes\nhead=${SHA_A}\n`)],
    });
    expect(await pushWithRecovery(run, repo, TOKEN)).toEqual({
      pushState: "pushed",
      historyRewritten: true,
      tookRemote: true,
      head: SHA_A,
    });
    expect(names(calls)).toEqual(["push", "sync", "reconcile", "push"]);
    noForce(calls);
  });

  test("rejected, then a merge of someone else's commits, then pushed", async () => {
    const { run } = scripted({
      push: [failed(REJECTED), ok()],
      sync: [ok("base=ok\n")],
      reconcile: [ok(`state=merged\nrewritten=no\nhead=${SHA_A}\n`)],
    });
    const outcome = await pushWithRecovery(run, repo, TOKEN);
    expect(outcome.pushState).toBe("pushed");
    expect(outcome.historyRewritten).toBe(false);
    expect(noticeAfterPush(outcome)).toBeUndefined();
  });

  test("rejected, then fast-forwarded, then pushed", async () => {
    const { calls, run } = scripted({
      push: [failed(REJECTED), ok()],
      sync: [ok("base=ok\n")],
      reconcile: [ok(`state=fast-forwarded\nrewritten=no\nhead=${SHA_A}\n`)],
    });
    const outcome = await pushWithRecovery(run, repo, TOKEN);
    expect(outcome).toMatchObject({
      pushState: "pushed",
      historyRewritten: false,
      tookRemote: true,
    });
    expect(names(calls)).toEqual(["push", "sync", "reconcile", "push"]);
  });

  test("rejected, then diverged: stops, keeps the commits, says why", async () => {
    const { calls, run } = scripted({
      push: [failed(REJECTED)],
      sync: [ok("base=ok\n")],
      reconcile: [
        ok("conflict=src/pluralize.ts\nstate=diverged\nrewritten=no\n"),
      ],
    });
    const outcome = await pushWithRecovery(run, repo, TOKEN);
    expect(outcome.pushState).toBe("failed");
    expect(outcome.code).toBe("diverged");
    expect(outcome.message).toContain("merging them conflicted");
    expect(outcome.message).toContain("src/pluralize.ts");
    expect(outcome.message).toContain("still in the sandbox");
    expect(names(calls).filter((name) => name === "push")).toHaveLength(1);
    expect(noticeAfterPush(outcome)).toEqual({ pushFailed: "diverged" });
    noForce(calls);
  });

  test("rejected twice: at most two push attempts", async () => {
    const { calls, run } = scripted({
      push: [failed(REJECTED), failed(REJECTED)],
      sync: [ok("base=ok\n")],
      reconcile: [ok("state=merged\nrewritten=no\n")],
    });
    const outcome = await pushWithRecovery(run, repo, TOKEN);
    expect(outcome).toMatchObject({ pushState: "failed", code: "rejected" });
    expect(names(calls).filter((name) => name === "push")).toHaveLength(2);
  });

  test("a protected branch: one attempt, no recovery", async () => {
    const { calls, run } = scripted({
      push: [
        failed(
          "remote: error: GH006: Protected branch update failed for refs/heads/x."
        ),
      ],
    });
    const outcome = await pushWithRecovery(run, repo, TOKEN);
    expect(outcome).toMatchObject({ pushState: "failed", code: "protected" });
    expect(outcome.message).toContain("protected");
    expect(names(calls)).toEqual(["push"]);
  });

  test("a timed-out push", async () => {
    const { run } = scripted({
      push: [{ exitCode: -1, stdout: "", stderr: "", timedOut: true }],
    });
    expect(await pushWithRecovery(run, repo, TOKEN)).toMatchObject({
      pushState: "failed",
      code: "timeout",
    });
  });

  test("a failed fetch after a rejection reports the rejection", async () => {
    const { run } = scripted({
      push: [failed(REJECTED)],
      sync: [failed("cd failed", 90)],
    });
    expect(await pushWithRecovery(run, repo, TOKEN)).toMatchObject({
      pushState: "failed",
      code: "rejected",
    });
  });
});

// --- Against real git ----------------------------------------------------------

interface Spawned {
  exitCode: number;
  stderr: string;
  stdout: string;
}

const spawn = (
  cmd: string[],
  options: { cwd?: string; env: Record<string, string> }
): Spawned => {
  const [file = "", ...args] = cmd;
  const result = spawnSync(file, args, { ...options, encoding: "utf8" });
  return {
    exitCode: result.status ?? -1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
};

const gitAvailable =
  spawn(["git", "--version"], { env: { PATH: process.env.PATH ?? "" } })
    .exitCode === 0;

interface Sandbox {
  clone: string;
  dir: string;
  env: Record<string, string>;
  /** `git` in a directory; throws on failure. */
  git: (cwd: string, ...args: string[]) => string;
  remoteUrl: string;
  /** Runs one of the runtime's scripts against the sandbox clone. */
  run: GitRun;
}

const makeSandbox = (): Sandbox => {
  const dir = mkdtempSync(join(tmpdir(), "handoff-git-sync-"));
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: dir,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Someone",
    GIT_AUTHOR_EMAIL: "someone@example.com",
    GIT_COMMITTER_NAME: "Someone",
    GIT_COMMITTER_EMAIL: "someone@example.com",
    GIT_TERMINAL_PROMPT: "0",
  };
  const git = (cwd: string, ...args: string[]): string => {
    const result = spawn(["git", ...args], { cwd, env });
    if (result.exitCode !== 0) {
      throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
    }
    return result.stdout.trim();
  };
  const clone = join(dir, "work");
  const run: GitRun = (cmd, options) => {
    const [shell, flag, script = "", ...args] = cmd;
    const local = [
      shell ?? "sh",
      flag ?? "-c",
      script.replaceAll(WORKDIR, clone),
      ...args,
    ];
    // The test's own env: no token header, a temp HOME.
    const result = spawn(local, {
      env: { ...env, ...options.env, HOME: dir },
    });
    return Promise.resolve({
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      timedOut: false,
    });
  };
  return {
    dir,
    clone,
    env,
    git,
    run,
    remoteUrl: `file://${join(dir, "remote.git")}`,
  };
};

/** A bare remote with `main` (f.txt = 3 lines) and a second clone, `other`. */
const seed = (box: Sandbox): string => {
  const { dir, git } = box;
  git(dir, "init", "-q", "--bare", "-b", "main", "remote.git");
  git(dir, "clone", "-q", box.remoteUrl, "other");
  const other = join(dir, "other");
  writeFileSync(join(other, "f.txt"), "one\ntwo\nthree\n");
  git(other, "add", "-A");
  git(other, "commit", "-q", "-m", "base");
  git(other, "push", "-q", "origin", "HEAD:refs/heads/main");
  return other;
};

const cloneSandbox = async (box: Sandbox, target: RunRepo): Promise<void> => {
  box.git(
    box.dir,
    "clone",
    "-q",
    "--depth",
    "50",
    "--single-branch",
    "--branch",
    "main",
    "--no-tags",
    box.remoteUrl,
    "work"
  );
  const checkout = await box.run(checkoutCommand(target), {
    env: {},
    timeoutMs: 60_000,
  });
  expect(checkout.exitCode).toBe(0);
};

const commitIn = (
  box: Sandbox,
  cwd: string,
  content: string,
  message: string
): string => {
  writeFileSync(join(cwd, "f.txt"), content);
  box.git(cwd, "add", "-A");
  box.git(cwd, "commit", "-q", "-m", message);
  return box.git(cwd, "rev-parse", "HEAD");
};

const local: RunRepo = {
  fullName: "acme/shop",
  cloneUrl: "https://github.com/acme/shop.git",
  branch: "main",
  workBranch: "handoff/hnd-1-fixer",
};

const reconcileIn = async (box: Sandbox) =>
  parseReconcileOutput(
    (
      await box.run(reconcileCommand(local, "Uncommitted changes"), {
        env: {},
        timeoutMs: 60_000,
      })
    ).stdout
  );

const isAncestor = (box: Sandbox, cwd: string, a: string, b: string) =>
  spawn(["git", "merge-base", "--is-ancestor", a, b], {
    cwd,
    env: box.env,
  }).exitCode === 0;

describe.skipIf(!gitAvailable)("git sync against real repositories", () => {
  test("a rebase after a push is merged back in and pushed (L3)", async () => {
    const box = makeSandbox();
    try {
      const other = seed(box);
      await cloneSandbox(box, local);
      const first = commitIn(
        box,
        box.clone,
        "one (fixer)\ntwo\nthree\n",
        "fixer change"
      );
      expect(await pushWithRecovery(box.run, local, "")).toMatchObject({
        pushState: "pushed",
      });
      // Main moves with a conflicting change to the same line.
      const main = commitIn(
        box,
        other,
        "one (main)\ntwo\nthree\n",
        "main change"
      );
      box.git(other, "push", "-q", "origin", "HEAD:refs/heads/main");
      // Before the next turn: the sandbox sees main moved.
      const sync = parseSyncOutput(
        (await box.run(syncCommand(local), { env: {}, timeoutMs: 60_000 }))
          .stdout
      );
      expect(sync).toMatchObject({ baseFetched: true, behind: 1 });
      expect(sync.remoteHead).toBe(first);
      expect((await reconcileIn(box)).state).toBe("equal");
      // The worker rebases onto main and resolves the conflict.
      spawn(["git", "rebase", "-q", "origin/main"], {
        cwd: box.clone,
        env: box.env,
      });
      writeFileSync(
        join(box.clone, "f.txt"),
        "one (main + fixer)\ntwo\nthree\n"
      );
      box.git(box.clone, "add", "f.txt");
      box.git(box.clone, "-c", "core.editor=true", "rebase", "--continue");
      const rebased = box.git(box.clone, "rev-parse", "HEAD");
      expect(isAncestor(box, box.clone, first, rebased)).toBe(false);

      const outcome = await pushWithRecovery(box.run, local, "");
      expect(outcome).toMatchObject({
        pushState: "pushed",
        historyRewritten: true,
      });
      box.git(other, "fetch", "-q", "origin");
      const remote = box.git(other, "rev-parse", "origin/handoff/hnd-1-fixer");
      expect(remote).toBe(box.git(box.clone, "rev-parse", "HEAD"));
      for (const sha of [first, main, rebased]) {
        expect(isAncestor(box, other, sha, remote)).toBe(true);
      }
      // The pushed tree is the worker's rebased one.
      expect(box.git(other, "show", `${remote}:f.txt`)).toBe(
        "one (main + fixer)\ntwo\nthree"
      );
    } finally {
      rmSync(box.dir, { recursive: true, force: true });
    }
  });

  test("someone else's push is merged; a conflict keeps the local commits", async () => {
    const box = makeSandbox();
    try {
      const other = seed(box);
      await cloneSandbox(box, local);
      commitIn(box, box.clone, "one\ntwo\nthree\nfour\n", "fixer adds four");
      await pushWithRecovery(box.run, local, "");
      // A human adds a line at the top of the work branch.
      box.git(other, "fetch", "-q", "origin");
      box.git(
        other,
        "checkout",
        "-q",
        "-b",
        "fix",
        "origin/handoff/hnd-1-fixer"
      );
      const human = commitIn(
        box,
        other,
        "zero\none\ntwo\nthree\nfour\n",
        "human adds zero"
      );
      box.git(
        other,
        "push",
        "-q",
        "origin",
        "HEAD:refs/heads/handoff/hnd-1-fixer"
      );
      // The worker commits without having seen it.
      const mine = commitIn(
        box,
        box.clone,
        "one\ntwo\nthree\nfour\nfive\n",
        "fixer adds five"
      );
      const outcome = await pushWithRecovery(box.run, local, "");
      expect(outcome).toMatchObject({
        pushState: "pushed",
        historyRewritten: false,
        tookRemote: true,
      });
      expect(readFileSync(join(box.clone, "f.txt"), "utf8")).toBe(
        "zero\none\ntwo\nthree\nfour\nfive\n"
      );
      expect(isAncestor(box, box.clone, human, "HEAD")).toBe(true);
      expect(isAncestor(box, box.clone, mine, "HEAD")).toBe(true);

      // Now a conflicting human push: the merge is aborted, nothing lost.
      box.git(
        other,
        "pull",
        "-q",
        "--no-rebase",
        "origin",
        "handoff/hnd-1-fixer"
      );
      commitIn(box, other, "ZERO\none\ntwo\nthree\nfour\nfive\n", "human");
      box.git(
        other,
        "push",
        "-q",
        "origin",
        "HEAD:refs/heads/handoff/hnd-1-fixer"
      );
      const conflicting = commitIn(
        box,
        box.clone,
        "zero!\none\ntwo\nthree\nfour\nfive\n",
        "fixer"
      );
      const diverged = await pushWithRecovery(box.run, local, "");
      expect(diverged).toMatchObject({ pushState: "failed", code: "diverged" });
      expect(diverged.message).toContain("f.txt");
      expect(box.git(box.clone, "rev-parse", "HEAD")).toBe(conflicting);
      expect(box.git(box.clone, "status", "--porcelain")).toBe("");
    } finally {
      rmSync(box.dir, { recursive: true, force: true });
    }
  });

  test("a person's commit the sandbox once had survives a later rebase (H1)", async () => {
    const box = makeSandbox();
    try {
      const other = seed(box);
      await cloneSandbox(box, local);
      const mine = commitIn(
        box,
        box.clone,
        "one (fixer)\ntwo\nthree\n",
        "fixer change"
      );
      await pushWithRecovery(box.run, local, "");
      expect(
        box.git(
          box.clone,
          "rev-parse",
          "refs/handoff/last-pushed/handoff/hnd-1-fixer"
        )
      ).toBe(mine);
      // A person pushes a commit on top of the work branch.
      box.git(other, "fetch", "-q", "origin");
      box.git(
        other,
        "checkout",
        "-q",
        "-b",
        "fix",
        "origin/handoff/hnd-1-fixer"
      );
      writeFileSync(join(other, "human.txt"), "from a person\n");
      box.git(other, "add", "-A");
      box.git(other, "commit", "-q", "-m", "human change");
      const human = box.git(other, "rev-parse", "HEAD");
      box.git(
        other,
        "push",
        "-q",
        "origin",
        "HEAD:refs/heads/handoff/hnd-1-fixer"
      );
      // The pre-turn sync takes it in: the person's commit is now in the
      // sandbox's reflog.
      await box.run(syncCommand(local), { env: {}, timeoutMs: 60_000 });
      expect((await reconcileIn(box)).state).toBe("fast-forwarded");
      expect(box.git(box.clone, "rev-parse", "HEAD")).toBe(human);
      // Main moves; the worker rebases its own commit onto it, dropping the
      // person's, and commits again.
      box.git(other, "checkout", "-q", "main");
      writeFileSync(join(other, "main.txt"), "main\n");
      box.git(other, "add", "-A");
      box.git(other, "commit", "-q", "-m", "main change");
      box.git(other, "push", "-q", "origin", "HEAD:refs/heads/main");
      await box.run(syncCommand(local), { env: {}, timeoutMs: 60_000 });
      box.git(box.clone, "reset", "-q", "--hard", mine);
      box.git(box.clone, "rebase", "-q", "origin/main");
      commitIn(
        box,
        box.clone,
        "one (fixer)\ntwo\nthree (fixer)\n",
        "fixer again"
      );

      const outcome = await pushWithRecovery(box.run, local, "");
      expect(outcome).toMatchObject({
        pushState: "pushed",
        historyRewritten: false,
        tookRemote: true,
      });
      box.git(other, "fetch", "-q", "origin");
      const remote = box.git(other, "rev-parse", "origin/handoff/hnd-1-fixer");
      expect(isAncestor(box, other, human, remote)).toBe(true);
      expect(box.git(other, "show", `${remote}:human.txt`)).toBe(
        "from a person"
      );
      expect(box.git(other, "show", `${remote}:f.txt`)).toBe(
        "one (fixer)\ntwo\nthree (fixer)"
      );
    } finally {
      rmSync(box.dir, { recursive: true, force: true });
    }
  });

  test("checkout keeps unpushed local commits and honours startRef", async () => {
    const box = makeSandbox();
    try {
      const other = seed(box);
      // Another worker's branch to start from.
      const start = commitIn(box, other, "one\ntwo\nthree\nshared\n", "shared");
      box.git(
        other,
        "push",
        "-q",
        "origin",
        "HEAD:refs/heads/handoff/hnd-1-lead"
      );
      const fromStart = { ...local, startRef: "handoff/hnd-1-lead" };
      await cloneSandbox(box, fromStart);
      expect(box.git(box.clone, "rev-parse", "HEAD")).toBe(start);
      expect(box.git(box.clone, "branch", "--show-current")).toBe(
        "handoff/hnd-1-fixer"
      );
      const unpushed = commitIn(box, box.clone, "local\n", "unpushed");
      // A later checkout (no remote work branch yet) keeps the commit.
      const again = await box.run(checkoutCommand(fromStart), {
        env: {},
        timeoutMs: 60_000,
      });
      expect(again.exitCode).toBe(0);
      expect(box.git(box.clone, "rev-parse", "HEAD")).toBe(unpushed);
      // Pushed, then a local commit the remote lacks: kept too.
      await pushWithRecovery(box.run, local, "");
      const second = commitIn(box, box.clone, "local 2\n", "unpushed 2");
      await box.run(checkoutCommand(fromStart), { env: {}, timeoutMs: 60_000 });
      expect(box.git(box.clone, "rev-parse", "HEAD")).toBe(second);
    } finally {
      rmSync(box.dir, { recursive: true, force: true });
    }
  });

  test("the turn's commit leaves out large files only", async () => {
    const box = makeSandbox();
    try {
      seed(box);
      await cloneSandbox(box, local);
      writeFileSync(
        join(box.clone, "big file.bin"),
        "x".repeat(5 * 1024 * 1024 + 1)
      );
      writeFileSync(join(box.clone, "debug.log"), "fixture\n");
      writeFileSync(join(box.clone, "core"), "fixture\n");
      writeFileSync(join(box.clone, "state.dump"), "fixture\n");
      writeFileSync(join(box.clone, "notes.md"), "kept\n");
      const result = await box.run(commitCommand(local, "turn work"), {
        env: {},
        timeoutMs: 60_000,
      });
      expect(result.exitCode).toBe(0);
      const parsed = parseCommitOutput(result.stdout);
      expect(parsed.skippedFiles).toBe(1);
      expect(parsed.needsPush).toBe(true);
      expect(
        box
          .git(box.clone, "show", "--name-only", "--format=", "HEAD")
          .split("\n")
          .sort()
      ).toEqual(["core", "debug.log", "notes.md", "state.dump"]);
    } finally {
      rmSync(box.dir, { recursive: true, force: true });
    }
  });

  test("sync fetches extra refs and maps pull heads", async () => {
    const box = makeSandbox();
    try {
      const other = seed(box);
      commitIn(box, other, "reviewer\n", "reviewer");
      box.git(
        other,
        "push",
        "-q",
        "origin",
        "HEAD:refs/heads/handoff/hnd-1-reviewer"
      );
      box.git(other, "push", "-q", "origin", "HEAD:refs/pull/7/head");
      await cloneSandbox(box, local);
      await pushWithRecovery(box.run, local, "");
      const sync = parseSyncOutput(
        (
          await box.run(
            syncCommand(local, [
              "refs/heads/handoff/hnd-1-*",
              "refs/pull/7/head",
              "refs/heads/nope",
            ]),
            { env: {}, timeoutMs: 60_000 }
          )
        ).stdout
      );
      expect(sync.fetched).toEqual([
        "origin/handoff/hnd-1-reviewer",
        "origin/pr/7",
      ]);
      expect(sync.missing).toEqual(["refs/heads/nope"]);
      expect(sync.mergeBase).toBe("ok");
      expect(sync.behind).toBe(0);
    } finally {
      rmSync(box.dir, { recursive: true, force: true });
    }
  });

  test("a retry with nothing new commits nothing and only re-pushes", async () => {
    const box = makeSandbox();
    try {
      seed(box);
      await cloneSandbox(box, local);
      const unpushed = commitIn(box, box.clone, "work\n", "fixer change");
      const commit = async () =>
        parseCommitOutput(
          (
            await box.run(commitCommand(local, "Turn 2"), {
              env: {},
              timeoutMs: 60_000,
            })
          ).stdout
        );
      // Push failed earlier (nothing on the remote yet): the next turn's
      // commit step keeps HEAD and asks for a push.
      const first = await commit();
      expect(first.head).toBe(unpushed);
      expect(first.needsPush).toBe(true);
      expect(await pushWithRecovery(box.run, local, "")).toMatchObject({
        pushState: "pushed",
      });
      const second = await commit();
      expect(second.head).toBe(unpushed);
      expect(second.needsPush).toBe(false);
      expect(box.git(box.clone, "rev-parse", "HEAD")).toBe(unpushed);
    } finally {
      rmSync(box.dir, { recursive: true, force: true });
    }
  });
});
