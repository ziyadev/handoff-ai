import { beforeEach, describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import type { GitHubOps, PullState } from "../convex/orchestratorGitTools";
import { runUpdateBranch } from "../convex/orchestratorGitTools";

// update_branch: the GitHub calls are injected, the Convex reads and writes
// are recorded.

const RUN_REBASE = /run `git rebase/u;

interface Call {
  args: Record<string, unknown>;
  name: string;
}

let calls: Call[];
let target: Record<string, unknown>;
let forwardResult: string;
let pulls: PullState[];
let updates: (string | undefined)[];
let updateAccepted: boolean;
let waits: number[];

const baseTarget = {
  ok: true,
  planMode: false,
  sessionId: "sessions:1",
  branch: "handoff/hnd-1-fixer",
  prNumber: 84,
  pushRefused: false,
  baseBranch: "main",
  fullName: "acme/shop",
  githubRepoId: 2,
  installationId: 3,
};

const ctx = {
  runQuery: (ref: unknown, args: Record<string, unknown>) => {
    calls.push({ name: getFunctionName(ref as never), args });
    return Promise.resolve(target);
  },
  runMutation: (ref: unknown, args: Record<string, unknown>) => {
    const name = getFunctionName(ref as never);
    calls.push({ name, args });
    return Promise.resolve(
      name.endsWith("sendMergeInstruction") ? forwardResult : null
    );
  },
};

const ops: GitHubOps = {
  token: () => Promise.resolve("tok"),
  getPull: () => Promise.resolve(pulls.shift() ?? {}),
  updateBranch: (_token, _name, _number, sha) => {
    updates.push(sha);
    return Promise.resolve(updateAccepted);
  },
  wait: (ms) => {
    waits.push(ms);
    return Promise.resolve();
  },
};

const options = {
  threadId: "threads:1",
  turn: { toolCalls: [] as string[], actions: [] as string[] },
  report: () => Promise.resolve(),
  agentKey: undefined,
};

const update = (agent = "fixer") =>
  runUpdateBranch(ctx as never, options as never, { agent }, ops);
const named = (suffix: string) =>
  calls.filter((call) => call.name.endsWith(suffix));

beforeEach(() => {
  calls = [];
  target = { ...baseTarget };
  forwardResult = "sent";
  pulls = [];
  updates = [];
  updateAccepted = true;
  waits = [];
});

describe("update_branch", () => {
  test("behind: updates on GitHub with the expected sha and schedules the poll", async () => {
    pulls = [{ mergeableState: "behind", headSha: "abc", baseRef: "main" }];
    const result = await update("@fixer");
    expect(result.ok).toBe(true);
    expect(updates).toEqual(["abc"]);
    expect(named("recordBranchUpdated")[0]?.args).toMatchObject({
      sessionId: "sessions:1",
      headSha: "abc",
    });
    expect(named("sendMergeInstruction")).toHaveLength(0);
    expect(JSON.stringify(result)).toContain("call wait with on ci");
  });

  test("unknown is re-read after a wait", async () => {
    pulls = [
      { mergeableState: "unknown" },
      { mergeableState: "unknown" },
      { mergeableState: "clean", baseRef: "main" },
    ];
    const result = await update();
    expect(waits).toEqual([2000, 2000]);
    expect(result.ok).toBe(true);
    expect(updates).toEqual([]);
  });

  test("dirty: sends the worker a merge instruction, never a rebase", async () => {
    pulls = [{ mergeableState: "dirty", baseRef: "main", headSha: "abc" }];
    const result = await update();
    const sent = named("sendMergeInstruction")[0]?.args.text as string;
    expect(sent).toContain("git merge origin/main");
    expect(sent).toContain("do not rebase");
    expect(sent).not.toMatch(RUN_REBASE);
    expect(updates).toEqual([]);
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).toContain("on worker");
  });

  test("a 422 from update-branch falls through to the worker", async () => {
    pulls = [{ mergeableState: "behind", baseRef: "main", headSha: "abc" }];
    updateAccepted = false;
    const result = await update();
    expect(named("sendMergeInstruction")).toHaveLength(1);
    expect(named("recordBranchUpdated")).toHaveLength(0);
    expect(result.ok).toBe(true);
  });

  test("clean does nothing", async () => {
    pulls = [{ mergeableState: "clean", baseRef: "main" }];
    const result = await update();
    expect(result).toMatchObject({ ok: true, state: "clean" });
    expect(updates).toEqual([]);
    expect(named("sendMergeInstruction")).toHaveLength(0);
  });

  test("no pull request is refused", async () => {
    target = { ...baseTarget, prNumber: undefined };
    const result = await update();
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).toContain("open a pull request first");
  });

  test("a refused push without a PR goes to the worker", async () => {
    target = { ...baseTarget, prNumber: undefined, pushRefused: true };
    const result = await update();
    expect(result.ok).toBe(true);
    expect(named("sendMergeInstruction")).toHaveLength(1);
  });

  test("a diverged push with a PR sends the worker to merge its own remote branch", async () => {
    // GitHub says the PR is clean against the base: only the work branch's remote moved.
    pulls = [{ mergeableState: "clean", baseRef: "main" }];
    target = { ...baseTarget, pushRefused: true };
    const result = await update();
    expect(result.ok).toBe(true);
    expect(updates).toEqual([]);
    const sent = named("sendMergeInstruction");
    expect(sent).toHaveLength(1);
    expect(String(sent[0]?.args.text)).toContain(
      "git merge origin/handoff/hnd-1-fixer"
    );
    expect(String(sent[0]?.args.text)).not.toMatch(RUN_REBASE);
  });

  test("Plan only mode is refused", async () => {
    target = { ...baseTarget, planMode: true };
    const result = await update();
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).toContain("Plan only mode");
    expect(updates).toEqual([]);
  });

  test("an ended session says to delegate again", async () => {
    pulls = [{ mergeableState: "dirty", baseRef: "main" }];
    forwardResult = "ended";
    const result = await update();
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).toContain(
      "Delegate to the role again; it continues on the same branch"
    );
  });
});
