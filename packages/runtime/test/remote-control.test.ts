import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyAuthLoginOutput, loginCommand } from "../src/claude.ts";
import {
  bridgeProbeCommand,
  checkClaudeAiOauth,
  credentialSecrets,
  credentialsDigest,
  credentialsFileContent,
  gitExcludeCommand,
  isBridgeUrl,
  killStrayCommand,
  launchCommand,
  loginLostAfterRun,
  newTranscriptIdCommand,
  parseBridgeUrl,
  parseClaudeCredentials,
  parseRemoteControlStart,
  parseRemoteControlStop,
  parseSize,
  parseTranscriptId,
  RC_TMUX_SESSION,
  REMOTE_CONTROL_SCOPE,
  redactEmails,
  refreshedCredentials,
  remoteControlEnv,
  remoteControlName,
  scrubInput,
  scrubTokensCommand,
  seedClaudeJson,
  seedSettingsJson,
  TOKENS_STILL_STAGED,
  writeFileCommand,
} from "../src/remote-control-spec.ts";
import { CONFLICTING_ENV } from "../src/tokens.ts";

const ACCESS = "sk-ant-oat01-access-AAAAAAAAAAAAAAAAAAAAAAAA";
const REFRESH = "sk-ant-ort01-refresh-BBBBBBBBBBBBBBBBBBBBBBBB";
const FULL_SCOPES = [
  "user:profile",
  "user:inference",
  REMOTE_CONTROL_SCOPE,
  "user:mcp_servers",
  "user:file_upload",
  "user:plugins",
];

const oauth = (overrides: Record<string, unknown> = {}) => ({
  accessToken: ACCESS,
  refreshToken: REFRESH,
  expiresAt: 1_800_000_000_000,
  refreshTokenExpiresAt: 1_900_000_000_000,
  scopes: FULL_SCOPES,
  subscriptionType: "max",
  rateLimitTier: "default_claude_max_20x",
  ...overrides,
});

const SHA256_HEX = /^[0-9a-f]{64}$/u;

const credentialsFile = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ claudeAiOauth: oauth(overrides) });

describe("remote control login credentials", () => {
  test("a full-scope login is kept whole, with plan and refresh expiry", () => {
    const check = parseClaudeCredentials(credentialsFile());
    expect(check.ok).toBe(true);
    if (!check.ok) {
      return;
    }
    expect(JSON.parse(check.plaintext)).toEqual(oauth());
    expect(check.meta).toEqual({
      subscriptionType: "max",
      expiresAt: 1_900_000_000_000,
    });
    // Round trip into the file the CLI reads.
    expect(JSON.parse(credentialsFileContent(check.plaintext))).toEqual({
      claudeAiOauth: oauth(),
    });
    expect(credentialSecrets(check.plaintext)).toEqual([ACCESS, REFRESH]);
  });

  test("missing tokens, wrong scope and junk are refused without echoing tokens", () => {
    const noRefresh = parseClaudeCredentials(
      credentialsFile({ refreshToken: "" })
    );
    expect(noRefresh).toEqual({
      ok: false,
      reason: "The claude.ai login has no tokens.",
    });
    const inferenceOnly = checkClaudeAiOauth(
      oauth({ scopes: ["user:inference"] })
    );
    expect(inferenceOnly.ok).toBe(false);
    expect(JSON.stringify(inferenceOnly)).not.toContain(ACCESS);
    expect(parseClaudeCredentials("not json").ok).toBe(false);
    expect(parseClaudeCredentials("{}").ok).toBe(false);
    // No scopes recorded: accepted (older CLIs), no expiry when unknown.
    const bare = checkClaudeAiOauth(
      oauth({ scopes: undefined, refreshTokenExpiresAt: undefined })
    );
    expect(bare.ok && bare.meta).toEqual({ subscriptionType: "max" });
  });

  test("only rotated credentials are written back", () => {
    const original = JSON.stringify(oauth());
    expect(refreshedCredentials(original, credentialsFile())).toBeUndefined();
    expect(refreshedCredentials(original, "")).toBeUndefined();
    expect(refreshedCredentials(original, "garbage")).toBeUndefined();
    const rotated = refreshedCredentials(
      original,
      credentialsFile({ refreshToken: "sk-ant-ort01-new", expiresAt: 2 })
    );
    expect(rotated && JSON.parse(rotated.plaintext).refreshToken).toBe(
      "sk-ant-ort01-new"
    );
  });

  test("the login is lost only when a rotation never reached the vault", () => {
    // The container went away (idle, restart): the vault keeps the copy
    // synced on the last tick, so no new sign-in is asked for.
    expect(loginLostAfterRun({ kind: "unread" })).toBe(false);
    expect(loginLostAfterRun({ kind: "unchanged" })).toBe(false);
    expect(loginLostAfterRun({ kind: "rotated", saved: true })).toBe(false);
    expect(loginLostAfterRun({ kind: "rotated", saved: false })).toBe(true);
  });
});

describe("remote control config seeding", () => {
  test("trust is merged into .claude.json, keeping everything else", () => {
    const existing = JSON.stringify({
      userID: "abc",
      projects: {
        "/home/agent/work": { allowedTools: ["Bash"] },
        "/other": { hasTrustDialogAccepted: false },
      },
    });
    expect(JSON.parse(seedClaudeJson(existing))).toEqual({
      userID: "abc",
      hasCompletedOnboarding: true,
      projects: {
        "/home/agent/work": {
          allowedTools: ["Bash"],
          hasTrustDialogAccepted: true,
        },
        "/other": { hasTrustDialogAccepted: false },
      },
    });
  });

  test("a missing or broken .claude.json starts over", () => {
    for (const input of [undefined, "", "{nope", "[1,2]"]) {
      expect(JSON.parse(seedClaudeJson(input))).toEqual({
        hasCompletedOnboarding: true,
        projects: { "/home/agent/work": { hasTrustDialogAccepted: true } },
      });
    }
  });

  test("settings.json gets the bypass disclaimer accepted", () => {
    expect(
      JSON.parse(seedSettingsJson(JSON.stringify({ model: "opus" })))
    ).toEqual({ model: "opus", skipDangerousModePermissionPrompt: true });
    expect(JSON.parse(seedSettingsJson(undefined))).toEqual({
      skipDangerousModePermissionPrompt: true,
    });
  });

  test("files are written mode 600 through a temp file", () => {
    const [, , script, , path] = writeFileCommand("/home/agent/.claude/x.json");
    expect(script).toContain("umask 077");
    expect(script).toContain("chmod 600");
    expect(path).toBe("/home/agent/.claude/x.json");
  });
});

describe("remote control launch", () => {
  test("the CLI runs in tmux with every credential variable unset", () => {
    const cmd = launchCommand("3f2a-cli_1", "HND-7 @fixer: Checkout fails");
    expect(cmd.slice(0, 5)).toEqual([
      "tmux",
      "new-session",
      "-d",
      "-s",
      RC_TMUX_SESSION,
    ]);
    expect(cmd).toContain("/home/agent/work");
    for (const name of [
      "CLAUDE_CODE_OAUTH_TOKEN",
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_AUTH_TOKEN",
    ]) {
      expect(cmd[cmd.indexOf(name) - 1]).toBe("-u");
    }
    expect(cmd.slice(-6)).toEqual([
      "claude",
      "--resume",
      "3f2a-cli_1",
      "--remote-control",
      "HND-7 @fixer: Checkout fails",
      "--dangerously-skip-permissions",
    ]);
    expect(() => launchCommand("bad id; rm -rf /", "x")).toThrow();
  });

  test("the env keeps repo vars but never a token", () => {
    const env = remoteControlEnv(
      {
        DATABASE_URL: "postgres://x",
        CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-nope",
        ANTHROPIC_API_KEY: "sk-ant-api-nope",
      },
      CONFLICTING_ENV
    );
    expect(env).toMatchObject({
      DATABASE_URL: "postgres://x",
      HOME: "/home/agent",
      CLAUDE_CONFIG_DIR: "/home/agent/.claude",
      IS_SANDBOX: "1",
    });
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  test("names are one clamped line", () => {
    expect(remoteControlName("  HND-7\n@fixer\t fix\u0007 it ")).toBe(
      "HND-7 @fixer fix it"
    );
    expect(remoteControlName("")).toBe("Handoff worker");
    expect(remoteControlName(42)).toBe("Handoff worker");
    expect(remoteControlName("x".repeat(200))).toHaveLength(80);
  });

  test("start bodies need a matching runner and a driver", () => {
    const base = {
      organizationId: "org_1",
      userId: "user_a",
      sessionId: "s1",
      runnerName: "session:s1",
    };
    expect(
      parseRemoteControlStart({ ...base, driverUserId: "user_b", name: "W" })
    ).toEqual({
      ok: true,
      value: { ...base, driverUserId: "user_b", name: "W" },
    });
    expect(parseRemoteControlStart({ ...base, name: "W" }).ok).toBe(false);
    expect(
      parseRemoteControlStart({
        ...base,
        driverUserId: "a\u0000b",
      }).ok
    ).toBe(false);
    expect(
      parseRemoteControlStart({
        ...base,
        runnerName: "session:other",
        driverUserId: "user_b",
      }).ok
    ).toBe(false);
  });
});

describe("remote control session URL", () => {
  const line = (value: object) => JSON.stringify(value);

  test("the newest bridge_status URL wins; other lines are ignored", () => {
    const output = [
      line({
        type: "system",
        subtype: "bridge_status",
        url: "https://claude.ai/code/session_old",
      }),
      "not json",
      line({ type: "user", subtype: "bridge_status", url: "https://x.y/" }),
      line({
        type: "system",
        subtype: "bridge_status",
        url: "https://claude.ai/code/session_01ABC",
      }),
      line({ type: "system", subtype: "bridge_status", status: "connected" }),
      "",
    ].join("\n");
    expect(parseBridgeUrl(output)).toBe("https://claude.ai/code/session_01ABC");
  });

  test("only https claude.ai/code URLs count", () => {
    expect(isBridgeUrl("https://claude.ai/code/session_1")).toBe(true);
    expect(isBridgeUrl("http://claude.ai/code/session_1")).toBe(false);
    expect(isBridgeUrl("https://claude.ai.evil.com/code/x")).toBe(false);
    expect(isBridgeUrl("https://claude.ai/code/")).toBe(false);
    expect(isBridgeUrl("https://claude.ai/settings")).toBe(false);
    expect(parseBridgeUrl("")).toBeUndefined();
  });

  test("the probe reads the resumed transcript past the launch offset", () => {
    const cmd = bridgeProbeCommand("cli-1", 1234.7);
    expect(cmd.slice(-2)).toEqual(["cli-1", "1234"]);
    expect(cmd[2]).toContain("bridge_status");
    expect(parseSize(" 42\n")).toBe(42);
    expect(parseSize("nope")).toBe(0);
  });
});

describe("claude auth login driver", () => {
  test("remote control uses the full claude.ai login", () => {
    expect(loginCommand("remote-control")).toEqual([
      "claude",
      "auth",
      "login",
      "--claudeai",
    ]);
    expect(loginCommand("setup-token")).toEqual(["claude", "setup-token"]);
  });

  test("the CLI's verdicts after a paste (2.1.330 wording)", () => {
    expect(
      classifyAuthLoginOutput(
        "Paste code here if prompted > abc\r\r\nThat doesn't look like the full code. Copy all of it, including the # in the middle.\r\n",
        false
      )
    ).toEqual({ kind: "incomplete" });
    expect(
      classifyAuthLoginOutput(
        "Signing in…\r\nCouldn't log in: That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt. Sign in again to get a new code.\r\n",
        true
      )
    ).toEqual({
      kind: "rejected",
      reason:
        "That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt. Sign in again to get a new code.",
    });
    expect(classifyAuthLoginOutput("Signing in…\r\n", false)).toBeUndefined();
    expect(classifyAuthLoginOutput("Login successful.\r\n", false)).toEqual({
      kind: "done",
    });
    expect(classifyAuthLoginOutput("Signing in…\r\n", true)).toEqual({
      kind: "done",
    });
  });
});

describe("remote control hygiene", () => {
  test("start and stop take an optional fresh git token", () => {
    const base = {
      organizationId: "org_1",
      userId: "user_a",
      sessionId: "s1",
      runnerName: "session:s1",
    };
    expect(
      parseRemoteControlStart({
        ...base,
        driverUserId: "user_a",
        gitToken: "ghs_abc",
      })
    ).toMatchObject({ ok: true, value: { gitToken: "ghs_abc" } });
    expect(parseRemoteControlStop({ ...base, gitToken: "ghs_new" })).toEqual({
      ok: true,
      value: { ...base, gitToken: "ghs_new" },
    });
    expect(parseRemoteControlStop(base)).toEqual({ ok: true, value: base });
    expect(parseRemoteControlStop({ ...base, gitToken: "a b" }).ok).toBe(false);
  });

  test("stray processes go, except pid 1 and the exec's own ancestors", () => {
    const script = killStrayCommand()[2] ?? "";
    expect(script).toContain('keep=" 1 $$ "');
    expect(script).toContain("PPid");
    expect(script).toContain('kill -9 "$pid"');
  });

  test("the work tree excludes credentials and config dirs", () => {
    expect(gitExcludeCommand().slice(-2)).toEqual([
      ".credentials.json",
      ".claude/",
    ]);
  });

  test("the scrub input keeps only token-shaped, sed-safe values", () => {
    expect(
      scrubInput([
        ACCESS,
        REFRESH,
        ACCESS,
        "short",
        "has/slash-AAAAAAAAAAAAAAAAAAAA",
      ])
    ).toBe(`${ACCESS}\n${REFRESH}\n`);
  });

  test("emails in the pane tail are redacted", () => {
    expect(redactEmails("Logged in as dana.lee+x@example.co.uk (Max)")).toBe(
      "Logged in as [email] (Max)"
    );
  });

  test("the credentials digest changes with the login", async () => {
    const a = await credentialsDigest(JSON.stringify(oauth()));
    expect(a).toMatch(SHA256_HEX);
    expect(await credentialsDigest(JSON.stringify(oauth()))).toBe(a);
    expect(
      await credentialsDigest(JSON.stringify(oauth({ refreshToken: "x" })))
    ).not.toBe(a);
  });

  test("tokens are scrubbed before a commit; a binary with one refuses it", () => {
    const dir = mkdtempSync(join(tmpdir(), "rc-scrub-"));
    const git = (...gitArgs: string[]) =>
      spawnSync("git", ["-C", dir, ...gitArgs], { encoding: "utf8" });
    git("init", "-q");
    git(
      "-c",
      "user.email=a@b",
      "-c",
      "user.name=a",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "init"
    );
    writeFileSync(join(dir, "leak.txt"), `token ${REFRESH} here\n`);
    const cmd = scrubTokensCommand().map((part) =>
      part.replaceAll("/home/agent/work", dir)
    );
    const [bin = "sh", ...args] = cmd;
    const run = () =>
      spawnSync(bin, args, {
        encoding: "utf8",
        input: scrubInput([ACCESS, REFRESH]),
      });
    const clean = run();
    expect(clean.status).toBe(0);
    expect(clean.stdout.trim()).toBe("1");
    expect(readFileSync(join(dir, "leak.txt"), "utf8")).toBe(
      "token [REDACTED] here\n"
    );
    expect(clean.stdout).not.toContain(REFRESH);
    writeFileSync(join(dir, "blob.bin"), `bin\u0000${ACCESS}`);
    const blocked = run();
    expect(blocked.status).toBe(TOKENS_STILL_STAGED);
    expect(`${blocked.stdout}${blocked.stderr}`).not.toContain(ACCESS);
    // Nothing stays staged after a refusal.
    expect(git("diff", "--cached", "--name-only").stdout.trim()).toBe("");
  });
});

describe("remote control on a fresh conversation", () => {
  test("without a conversation to resume, the CLI starts a new one", () => {
    const cmd = launchCommand(undefined, "W");
    expect(cmd).not.toContain("--resume");
    expect(cmd.slice(-3)).toEqual([
      "--remote-control",
      "W",
      "--dangerously-skip-permissions",
    ]);
  });

  test("the new conversation's id comes from its transcript file", () => {
    expect(newTranscriptIdCommand()[2]).toContain("-maxdepth 2");
    expect(parseTranscriptId("1732200000.123 3f2a1b-c4d5_e6.jsonl\n")).toBe(
      "3f2a1b-c4d5_e6"
    );
    expect(parseTranscriptId("")).toBeUndefined();
    expect(parseTranscriptId("1 ../../x.jsonl")).toBeUndefined();
    expect(parseTranscriptId("1 notes.txt")).toBeUndefined();
  });
});
