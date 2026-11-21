import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchCommand } from "../src/remote-control-spec.ts";
import { parseRunMessage, parseRunResume } from "../src/run-spec.ts";
import {
  conversationPlan,
  MAX_HISTORY_SEED,
  parseHistorySeed,
  seededPrompt,
  transcriptArchiveCommand,
  transcriptKey,
  transcriptPresentCommand,
  transcriptRestoreCommand,
} from "../src/transcript-spec.ts";

const REF = { organizationId: "org_1", userId: "u", sessionId: "s1" };

/** Runs a command with /home/agent pointed at `home`. */
const run = (cmd: string[], home: string, input?: Uint8Array | string) => {
  const [bin = "sh", ...args] = cmd.map((part) =>
    part.replaceAll("/home/agent", home)
  );
  return spawnSync(bin, args, { input });
};

describe("worker transcripts in R2", () => {
  test("one key per session conversation, under the long-lived prefix", () => {
    expect(transcriptKey(REF, "cli-1")).toBe(
      "session-transcripts/v1/org_1/s1/cli-1.tar.zst"
    );
    expect(() => transcriptKey(REF, "../x")).toThrow();
  });

  test("a start resumes, restores, or starts over (seeded when it had one)", () => {
    expect(
      conversationPlan({
        cliSessionId: "c",
        hadConversation: true,
        inContainer: true,
        inStore: true,
      })
    ).toBe("resume");
    expect(
      conversationPlan({
        cliSessionId: "c",
        hadConversation: true,
        inContainer: false,
        inStore: true,
      })
    ).toBe("restore");
    expect(
      conversationPlan({
        cliSessionId: "c",
        hadConversation: true,
        inContainer: false,
        inStore: false,
      })
    ).toBe("new-seeded");
    expect(
      conversationPlan({
        hadConversation: false,
        inContainer: false,
        inStore: false,
      })
    ).toBe("new");
  });

  test("archive and restore round-trip only the conversation's files", () => {
    const home = mkdtempSync(join(tmpdir(), "rc-transcript-"));
    const project = join(home, ".claude/projects/-home-agent-work");
    mkdirSync(join(project, "cli-1/subagents"), { recursive: true });
    writeFileSync(join(project, "cli-1.jsonl"), '{"type":"user"}\n');
    writeFileSync(join(project, "cli-1/subagents/a.jsonl"), "{}\n");
    writeFileSync(join(home, ".claude/.credentials.json"), "secret");
    const archive = run(
      transcriptArchiveCommand("cli-1", [
        ".claude/projects/-home-agent-work/cli-1.jsonl",
        ".claude/projects/-home-agent-work/cli-1",
      ]),
      home
    );
    expect(archive.status).toBe(0);
    const fresh = mkdtempSync(join(tmpdir(), "rc-transcript-restored-"));
    expect(run(transcriptPresentCommand("cli-1"), fresh).status).toBe(1);
    expect(run(transcriptRestoreCommand(), fresh, archive.stdout).status).toBe(
      0
    );
    expect(run(transcriptPresentCommand("cli-1"), fresh).status).toBe(0);
    expect(
      readFileSync(
        join(fresh, ".claude/projects/-home-agent-work/cli-1.jsonl"),
        "utf8"
      )
    ).toBe('{"type":"user"}\n');
    expect(existsSync(join(fresh, ".claude/.credentials.json"))).toBe(false);
  });

  test("a restarted conversation's first prompt carries the history", () => {
    expect(seededPrompt("Task: fix it", "Carry on.")).toContain(
      "Task: fix it\n\n---\n\nCarry on."
    );
    expect(seededPrompt("  ", "Carry on.")).toBe("Carry on.");
    expect(
      seededPrompt("x".repeat(MAX_HISTORY_SEED * 2), "p").length
    ).toBeLessThan(MAX_HISTORY_SEED + 400);
  });

  test("requests carry an optional history seed", () => {
    const base = { ...REF, runnerName: "session:s1" };
    expect(
      parseRunMessage({ ...base, text: "hi", historySeed: "Task: x" })
    ).toMatchObject({ ok: true, value: { historySeed: "Task: x" } });
    expect(parseRunResume({ ...base, historySeed: "" })).toEqual({
      ok: true,
      value: base,
    });
    expect(parseHistorySeed(42)).toBeUndefined();
    expect(parseHistorySeed("y".repeat(MAX_HISTORY_SEED + 5))).toHaveLength(
      MAX_HISTORY_SEED
    );
  });

  test("a new Remote Control conversation starts with the seed prompt", () => {
    const cmd = launchCommand(undefined, "W", "Context: ...");
    expect(cmd.slice(-2)).toEqual(["--", "Context: ..."]);
    // Resuming: never a prompt.
    expect(launchCommand("cli-1", "W", "Context: ...")).not.toContain(
      "Context: ..."
    );
  });
});
