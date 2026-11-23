import { describe, expect, test } from "bun:test";
import {
  decideTurnCredential,
  parseStoredClaude,
} from "../src/claude-credential.ts";
import { turnCommand } from "../src/run-stream.ts";
import { probeCommand, probeEnv } from "../src/token-probe.ts";
import { normalizeToken, tokenEnvFor } from "../src/tokens.ts";
import { isWorkspaceOwner, WORKSPACE_USER_ID } from "../src/types.ts";

// The workspace key (docs/plans/team-launch.md 1.3): an Anthropic Console
// API key stored under the reserved `workspace` identity, injected as
// ANTHROPIC_API_KEY with every other credential variable unset. Subscription
// tokens are refused for that identity.

const API_KEY =
  "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdEfGhIjKlMnOpQrStUvWxYz01-AA";
const OAUTH_TOKEN =
  "sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-AA";

/** The variables `env -u` unsets in a command. */
const unset = (cmd: readonly string[]): string[] =>
  cmd.flatMap((part, index) => (cmd[index - 1] === "-u" ? [part] : []));

describe("workspace key shape", () => {
  test("the workspace identity takes only a Claude API key", () => {
    expect(
      normalizeToken("claude-code", ` ${API_KEY}\n`, { workspace: true })
    ).toEqual({ ok: true, token: API_KEY });
    const oauth = normalizeToken("claude-code", OAUTH_TOKEN, {
      workspace: true,
    });
    expect(oauth.ok).toBe(false);
    expect(JSON.stringify(oauth)).not.toContain(OAUTH_TOKEN);
    expect(
      normalizeToken("cursor", "key_abcdefghijklmnopqrstuvwxyz", {
        workspace: true,
      }).ok
    ).toBe(false);
  });

  test("a member's Claude connection still takes subscription tokens only", () => {
    expect(normalizeToken("claude-code", OAUTH_TOKEN).ok).toBe(true);
    expect(normalizeToken("claude-code", API_KEY).ok).toBe(false);
  });

  test("the reserved identity", () => {
    expect(
      isWorkspaceOwner({ organizationId: "org", userId: WORKSPACE_USER_ID })
    ).toBe(true);
    expect(isWorkspaceOwner({ organizationId: "org", userId: "user_1" })).toBe(
      false
    );
  });
});

describe("workspace key injection", () => {
  test("stored as an api-key credential, handed to every turn as is", () => {
    const stored = parseStoredClaude(API_KEY);
    expect(stored).toEqual({ kind: "api-key", token: API_KEY });
    expect(
      stored &&
        decideTurnCredential({
          stored,
          now: 0,
          refreshing: true,
          remoteControlActive: true,
        })
    ).toEqual({ action: "use", token: API_KEY });
    // A setup-token still reads as legacy.
    expect(parseStoredClaude(OAUTH_TOKEN)?.kind).toBe("legacy");
  });

  test("a turn gets ANTHROPIC_API_KEY and CLAUDE_CODE_OAUTH_TOKEN is unset", () => {
    expect(tokenEnvFor("claude-code", API_KEY)).toBe("ANTHROPIC_API_KEY");
    expect(tokenEnvFor("claude-code", OAUTH_TOKEN)).toBe(
      "CLAUDE_CODE_OAUTH_TOKEN"
    );
    const spec = turnCommand({
      harnessId: "claude-code",
      prompt: "Fix it",
      token: API_KEY,
      repoEnv: { ANTHROPIC_API_KEY: "repo-secret", FOO: "bar" },
    });
    expect(spec.env.ANTHROPIC_API_KEY).toBe(API_KEY);
    expect(spec.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(spec.env.FOO).toBe("bar");
    const cleared = unset(spec.cmd);
    expect(cleared).toContain("CLAUDE_CODE_OAUTH_TOKEN");
    expect(cleared).toContain("ANTHROPIC_AUTH_TOKEN");
    expect(cleared).not.toContain("ANTHROPIC_API_KEY");
  });

  test("a subscription turn keeps today's behaviour", () => {
    const spec = turnCommand({
      harnessId: "claude-code",
      prompt: "Fix it",
      token: OAUTH_TOKEN,
      repoEnv: {},
    });
    expect(spec.env.CLAUDE_CODE_OAUTH_TOKEN).toBe(OAUTH_TOKEN);
    expect(spec.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(unset(spec.cmd)).toContain("ANTHROPIC_API_KEY");
  });

  test("the connection probe uses the same variable", () => {
    expect(probeEnv("claude-code", API_KEY).ANTHROPIC_API_KEY).toBe(API_KEY);
    expect(
      probeEnv("claude-code", API_KEY).CLAUDE_CODE_OAUTH_TOKEN
    ).toBeUndefined();
    expect(unset(probeCommand("claude-code", API_KEY))).not.toContain(
      "ANTHROPIC_API_KEY"
    );
    expect(unset(probeCommand("claude-code", API_KEY))).toContain(
      "CLAUDE_CODE_OAUTH_TOKEN"
    );
  });
});
