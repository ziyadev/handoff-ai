import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostContainer } from "../src/local/platform/host-container.ts";
import { scratchCommand } from "../src/repo-prep-spec.ts";
import { isGitlessRepo, parseRunStart, SCRATCH_REPO } from "../src/run-spec.ts";
import {
  googleContextFiles,
  RUN_FOLDER_SYSTEM_PROMPT,
  RUN_SCRATCH_SYSTEM_PROMPT,
  RUN_SYSTEM_PROMPT,
  turnCommand,
} from "../src/run-stream.ts";

const DEV_WORDS = /pull request|\bPRs?\b|\bCI\b|branch|rebase|merge/iu;

// A session without a repository (a research task): `repo: { scratch: true }`
// runs in an empty scratch work tree, with no clone, branch, commit or push,
// and a system prompt without git rules.

const root = mkdtempSync(join(tmpdir(), "handoff-scratch-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const startBody = (repo: unknown): Record<string, unknown> => ({
  organizationId: "org_1",
  userId: "user-1",
  sessionId: "sess1",
  harnessId: "claude-code",
  repo,
  gitToken: "",
  env: {},
  prompt: "Research how orchestrators delegate.",
  instance: "basic",
});

describe("scratch repo", () => {
  test("a start body with repo.scratch needs no clone URL or branch", () => {
    const parsed = parseRunStart(startBody({ scratch: true }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.repo).toEqual(SCRATCH_REPO);
      expect(isGitlessRepo(parsed.value.repo)).toBe(true);
    }
  });

  test("a normal repo is still a git work tree", () => {
    const parsed = parseRunStart(
      startBody({
        fullName: "octocat/Hello-World",
        cloneUrl: "https://github.com/octocat/Hello-World.git",
        branch: "master",
        workBranch: "handoff/hnd-1-fixer",
      })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(isGitlessRepo(parsed.value.repo)).toBe(false);
    }
  });

  test("the turn runs with the no-git system prompt", () => {
    const base = {
      harnessId: "claude-code" as const,
      prompt: "Research it.",
      repoEnv: {},
      token: "sk-ant-oat01-x",
    };
    const scratch = turnCommand({ ...base, scratch: true });
    expect(scratch.cmd).toContain(RUN_SCRATCH_SYSTEM_PROMPT);
    expect(scratch.cmd).not.toContain(RUN_SYSTEM_PROMPT);
    expect(RUN_SCRATCH_SYSTEM_PROMPT).not.toContain("git merge");
    const plain = turnCommand(base);
    expect(plain.cmd).toContain(RUN_SYSTEM_PROMPT);
    const codex = turnCommand({ ...base, harnessId: "codex", scratch: true });
    expect(codex.cmd.join(" ")).toContain("has no project folder");
  });

  test("work without git never hears about branches, pull requests or CI", () => {
    expect(RUN_SCRATCH_SYSTEM_PROMPT).not.toMatch(DEV_WORDS);
    expect(RUN_FOLDER_SYSTEM_PROMPT).not.toMatch(DEV_WORDS);
    // Files it makes are deliverables (a video, a document), linked by path.
    expect(RUN_SCRATCH_SYSTEM_PROMPT).toContain("[name](/absolute/path)");
    expect(RUN_SCRATCH_SYSTEM_PROMPT).not.toContain(
      "nothing in it is delivered"
    );
  });

  test("a plain folder turn runs with the folder prompt, not the git one", () => {
    const base = {
      harnessId: "claude-code" as const,
      prompt: "Tidy the invoices.",
      repoEnv: {},
      token: "sk-ant-oat01-x",
    };
    const folder = turnCommand({ ...base, folder: true });
    expect(folder.cmd).toContain(RUN_FOLDER_SYSTEM_PROMPT);
    expect(folder.cmd).not.toContain(RUN_SYSTEM_PROMPT);
    const codex = turnCommand({ ...base, harnessId: "codex", folder: true });
    expect(codex.cmd.join(" ")).toContain("working directly in a folder");
    const [gemini] = googleContextFiles({
      harnessId: "gemini-cli",
      plan: false,
      scratch: false,
      folder: true,
    });
    expect(gemini?.content).toContain(RUN_FOLDER_SYSTEM_PROMPT);
  });
});

describe("scratch work tree on the computer", () => {
  test("is an empty work folder inside the sandbox, never a mounted folder", async () => {
    const sandbox = join(root, "box");
    const container = new HostContainer({
      root: sandbox,
      pathBefore: [],
      pathAfter: [],
    });
    container.start();
    // Left over from an earlier run: wiped.
    mkdirSync(join(sandbox, "home/agent/work"), { recursive: true });
    writeFileSync(join(sandbox, "home/agent/work/old.txt"), "old");
    // A folder mounted by a previous direct run is not used.
    const userFolder = join(root, "users-folder");
    mkdirSync(userFolder, { recursive: true });
    writeFileSync(join(userFolder, "keep.txt"), "keep");
    container.mountWorkFolder(undefined);
    const made = await container.exec(scratchCommand());
    expect((await made.output()).exitCode).toBe(0);
    const work = join(sandbox, "home/agent/work");
    expect(existsSync(work)).toBe(true);
    expect(readdirSync(work)).toEqual([]);
    expect(readdirSync(userFolder)).toEqual(["keep.txt"]);
    const pwd = await container.exec(["pwd"], { cwd: "/home/agent/work" });
    expect(new TextDecoder().decode((await pwd.output()).stdout).trim()).toBe(
      work
    );
    await container.destroy();
  });
});
