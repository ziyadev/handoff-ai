import { describe, expect, test } from "bun:test";
import type { AdoptVault } from "../src/adopt.ts";
import {
  adoptConnection,
  parseAdoptBody,
  pickAdoptSource,
} from "../src/adopt.ts";
import { parseStoredClaude } from "../src/claude-credential.ts";
import type { EncryptedRecord } from "../src/crypto.ts";
import {
  decryptRecord,
  encryptRecord,
  importKek,
  toBase64,
} from "../src/crypto.ts";
import { sessionOwnership } from "../src/run-spec.ts";
import { turnCommand } from "../src/run-stream.ts";
import { probeCommand, probeEnv } from "../src/token-probe.ts";
import { API_KEY_REFUSED, normalizeToken } from "../src/tokens.ts";
import type { Account, Owner, VaultProvider } from "../src/types.ts";
import { REMOTE_CONTROL_PROVIDER, WORKSPACE_USER_ID } from "../src/types.ts";

// One connection per (workspace, harness): the workspace identity
// (vault `${org}:workspace`) holds an ordinary subscription login, API keys
// are refused everywhere, and a member's stored credential can be adopted.

const API_KEY =
  "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdEfGhIjKlMnOpQrStUvWxYz01-AA";
const OAUTH_TOKEN =
  "sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-AA";
const FULL_LOGIN = JSON.stringify({
  accessToken: "sk-ant-oat01-access-AbCdEfGhIjKlMnOpQrStUvWxYz",
  refreshToken: "sk-ant-ort01-refresh-AbCdEfGhIjKlMnOpQrStUvWxYz",
  expiresAt: 4_102_444_800_000,
  scopes: ["user:inference", "user:sessions:claude_code"],
});
const ROTATED_LOGIN = JSON.stringify({
  accessToken: "sk-ant-oat01-rotated-AbCdEfGhIjKlMnOpQrStUvWxYz",
  refreshToken: "sk-ant-ort01-rotated-AbCdEfGhIjKlMnOpQrStUvWxYz",
  expiresAt: 4_102_444_900_000,
});
const COPILOT_TOKEN = "github_pat_11AAAAAAA0AbCdEfGhIjKlMnOpQrStUvWxYz";

const ORG = "org_1";
const MEMBER: Owner = { organizationId: ORG, userId: "user_a" };
const WORKSPACE: Owner = { organizationId: ORG, userId: WORKSPACE_USER_ID };

/** The variables `env -u` unsets in a command. */
const unset = (cmd: readonly string[]): string[] =>
  cmd.flatMap((part, index) => (cmd[index - 1] === "-u" ? [part] : []));

describe("subscription tokens only, for every identity", () => {
  test("Claude takes a setup-token and refuses an Anthropic API key", () => {
    expect(normalizeToken("claude-code", ` ${OAUTH_TOKEN}\n`)).toEqual({
      ok: true,
      token: OAUTH_TOKEN,
    });
    const refused = normalizeToken("claude-code", API_KEY);
    expect(refused).toEqual({ ok: false, message: API_KEY_REFUSED });
    expect(JSON.stringify(refused)).not.toContain(API_KEY);
  });

  test("a stored API key is no usable Claude credential", () => {
    expect(parseStoredClaude(API_KEY)).toBeUndefined();
    expect(parseStoredClaude(OAUTH_TOKEN)?.kind).toBe("legacy");
    expect(parseStoredClaude(FULL_LOGIN)?.kind).toBe("full");
  });

  test("a turn always gets CLAUDE_CODE_OAUTH_TOKEN, never ANTHROPIC_API_KEY", () => {
    const spec = turnCommand({
      harnessId: "claude-code",
      prompt: "Fix it",
      token: OAUTH_TOKEN,
      repoEnv: { ANTHROPIC_API_KEY: "repo-secret", FOO: "bar" },
    });
    expect(spec.env.CLAUDE_CODE_OAUTH_TOKEN).toBe(OAUTH_TOKEN);
    expect(spec.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(spec.env.FOO).toBe("bar");
    const cleared = unset(spec.cmd);
    expect(cleared).toContain("ANTHROPIC_API_KEY");
    expect(cleared).not.toContain("CLAUDE_CODE_OAUTH_TOKEN");
  });

  test("the connection probe uses the same variable", () => {
    const env = probeEnv("claude-code", OAUTH_TOKEN);
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe(OAUTH_TOKEN);
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(unset(probeCommand("claude-code"))).toContain("ANTHROPIC_API_KEY");
    expect(unset(probeCommand("claude-code"))).not.toContain(
      "CLAUDE_CODE_OAUTH_TOKEN"
    );
  });
});

describe("session ownership (re-homing to the workspace identity)", () => {
  const session = { ...MEMBER, sessionId: "sess1" };

  test("the owner itself", () => {
    expect(sessionOwnership(session, { ...session })).toBe("same");
  });

  test("the workspace identity takes over a member's session", () => {
    expect(
      sessionOwnership(session, { ...WORKSPACE, sessionId: "sess1" })
    ).toBe("rehome");
  });

  test("a re-homed session is the workspace's only", () => {
    const rehomed = { ...WORKSPACE, sessionId: "sess1" };
    expect(sessionOwnership(rehomed, { ...rehomed })).toBe("same");
    expect(sessionOwnership(rehomed, { ...MEMBER, sessionId: "sess1" })).toBe(
      "other"
    );
  });

  test("never across workspaces, sessions or members", () => {
    expect(
      sessionOwnership(session, {
        organizationId: "org_2",
        userId: WORKSPACE_USER_ID,
        sessionId: "sess1",
      })
    ).toBe("other");
    expect(
      sessionOwnership(session, { ...WORKSPACE, sessionId: "sess2" })
    ).toBe("other");
    expect(
      sessionOwnership(session, {
        organizationId: ORG,
        userId: "user_b",
        sessionId: "sess1",
      })
    ).toBe("other");
  });
});

describe("POST /connection/adopt body", () => {
  const body = {
    organizationId: ORG,
    userId: WORKSPACE_USER_ID,
    fromUserId: "user_a",
    harnessId: "claude-code",
  };

  test("accepts the workspace identity adopting from a member", () => {
    expect(parseAdoptBody(body)).toEqual({
      ok: true,
      value: {
        organizationId: ORG,
        fromUserId: "user_a",
        harnessId: "claude-code",
      },
    });
  });

  test("refuses anything else", () => {
    const refused = [
      null,
      [],
      "x",
      { ...body, organizationId: "" },
      { ...body, userId: "user_b" },
      { ...body, userId: undefined },
      { ...body, fromUserId: undefined },
      { ...body, fromUserId: "" },
      { ...body, fromUserId: WORKSPACE_USER_ID },
      { ...body, fromUserId: "user\u0000a" },
      { ...body, harnessId: "codex" },
      { ...body, harnessId: "nope" },
      { ...body, harnessId: undefined },
    ];
    for (const json of refused) {
      expect(parseAdoptBody(json).ok).toBe(false);
    }
  });
});

const KEK = toBase64(new Uint8Array(32).fill(7));

interface Row {
  account: Account;
  credId: string;
  record: EncryptedRecord;
}

/**
 * In-memory `UserVault` with the real envelope encryption: records are
 * bound to the owner that sealed them, like the Durable Object's.
 */
class FakeVault implements AdoptVault {
  busy = false;
  readonly rows = new Map<VaultProvider, Row>();
  /** Runs once before the next store (e.g. a refresh racing the move). */
  beforeStore?: () => Promise<void>;
  private readonly kek = importKek(KEK);

  async put(
    owner: Owner,
    provider: VaultProvider,
    plaintext: string,
    account: Account = {}
  ): Promise<void> {
    const credId = crypto.randomUUID();
    const record = await encryptRecord(await this.kek, plaintext, {
      orgId: owner.organizationId,
      userId: owner.userId,
      provider,
      credId,
    });
    this.rows.set(provider, { credId, record, account });
  }

  async open(owner: Owner, provider: VaultProvider): Promise<string> {
    const row = this.rows.get(provider);
    if (!row) {
      throw new Error(`no ${provider}`);
    }
    return decryptRecord(await this.kek, row.record, {
      orgId: owner.organizationId,
      userId: owner.userId,
      provider,
      credId: row.credId,
    });
  }

  claudeLoginBusy = (): Promise<boolean> => Promise.resolve(this.busy);

  connection = (
    provider: VaultProvider
  ): Promise<{ account?: Account; connected: boolean }> => {
    const row = this.rows.get(provider);
    return Promise.resolve(
      row ? { connected: true, account: row.account } : { connected: false }
    );
  };

  deleteCredential = (provider: VaultProvider): Promise<void> => {
    this.rows.delete(provider);
    return Promise.resolve();
  };

  deleteCredentialIf = (
    provider: VaultProvider,
    credId: string
  ): Promise<boolean> => {
    if (this.rows.get(provider)?.credId !== credId) {
      return Promise.resolve(false);
    }
    this.rows.delete(provider);
    return Promise.resolve(true);
  };

  readCredential = async (
    owner: Owner,
    provider: VaultProvider
  ): Promise<{ credId: string; plaintext: string } | undefined> => {
    const row = this.rows.get(provider);
    return row
      ? { credId: row.credId, plaintext: await this.open(owner, provider) }
      : undefined;
  };

  storeCredential = async (
    owner: Owner,
    provider: VaultProvider,
    plaintext: string,
    identity: { account: Account }
  ): Promise<void> => {
    const hook = this.beforeStore;
    this.beforeStore = undefined;
    await hook?.();
    await this.put(owner, provider, plaintext, identity.account);
  };
}

const adopt = (
  source: FakeVault,
  target: FakeVault,
  harnessId: "claude-code" | "github-copilot" | "cursor" = "claude-code"
) =>
  adoptConnection(source, target, {
    organizationId: ORG,
    fromUserId: MEMBER.userId,
    harnessId,
  });

describe("adopting a member's connection for the workspace", () => {
  test("a full Claude login is re-sealed under the workspace and leaves the member", async () => {
    const member = new FakeVault();
    const workspace = new FakeVault();
    const account = {
      credentialKind: "full" as const,
      email: "sara@example.com",
      plan: "max",
    };
    await member.put(MEMBER, "claude-code", FULL_LOGIN, account);
    await member.put(MEMBER, REMOTE_CONTROL_PROVIDER, FULL_LOGIN);

    const result = await adopt(member, workspace);

    expect(result).toEqual({
      ok: true,
      value: { adopted: true, sourceUserId: "user_a", account, kind: "full" },
    });
    expect(await workspace.open(WORKSPACE, "claude-code")).toBe(FULL_LOGIN);
    // Bound to the new owner: the member's AAD no longer opens it.
    expect(workspace.open(MEMBER, "claude-code")).rejects.toThrow();
    expect(workspace.rows.get("claude-code")?.account).toEqual({
      ...account,
      sourceUserId: "user_a",
    });
    // Both of the member's Claude entries are gone (refresh tokens rotate).
    expect(member.rows.size).toBe(0);
  });

  test("the older Remote Control login wins over a setup-token", async () => {
    const member = new FakeVault();
    const workspace = new FakeVault();
    await member.put(MEMBER, "claude-code", OAUTH_TOKEN, { email: "a@x.io" });
    await member.put(MEMBER, REMOTE_CONTROL_PROVIDER, FULL_LOGIN, {
      plan: "pro",
    });

    const result = await adopt(member, workspace);

    expect(result.ok && result.value.kind).toBe("full");
    expect(await workspace.open(WORKSPACE, "claude-code")).toBe(FULL_LOGIN);
    expect(workspace.rows.get("claude-code")?.account).toEqual({
      email: "a@x.io",
      plan: "pro",
      credentialKind: "full",
      sourceUserId: "user_a",
    });
    expect(workspace.rows.has(REMOTE_CONTROL_PROVIDER)).toBe(false);
    expect(member.rows.size).toBe(0);
  });

  test("a setup-token alone moves as legacy", async () => {
    const member = new FakeVault();
    const workspace = new FakeVault();
    await member.put(MEMBER, "claude-code", OAUTH_TOKEN, { email: "a@x.io" });

    const result = await adopt(member, workspace);

    expect(result).toEqual({
      ok: true,
      value: {
        adopted: true,
        sourceUserId: "user_a",
        account: { email: "a@x.io" },
        kind: "legacy",
      },
    });
    expect(await workspace.open(WORKSPACE, "claude-code")).toBe(OAUTH_TOKEN);
  });

  test("token harnesses move as is", async () => {
    const member = new FakeVault();
    const workspace = new FakeVault();
    await member.put(MEMBER, "github-copilot", COPILOT_TOKEN, {
      label: "octocat",
    });

    const result = await adopt(member, workspace, "github-copilot");

    expect(result).toEqual({
      ok: true,
      value: {
        adopted: true,
        sourceUserId: "user_a",
        account: { label: "octocat" },
        kind: "token",
      },
    });
    expect(await workspace.open(WORKSPACE, "github-copilot")).toBe(
      COPILOT_TOKEN
    );
    expect(member.rows.size).toBe(0);
  });

  test("a repeat is a no-op that reports the workspace's credential", async () => {
    const member = new FakeVault();
    const workspace = new FakeVault();
    await member.put(MEMBER, "claude-code", FULL_LOGIN, {
      credentialKind: "full",
    });
    await adopt(member, workspace);

    const again = await adopt(member, workspace);

    expect(again).toEqual({
      ok: true,
      value: {
        adopted: false,
        sourceUserId: "user_a",
        account: { credentialKind: "full" },
        kind: "full",
      },
    });
    expect(await workspace.open(WORKSPACE, "claude-code")).toBe(FULL_LOGIN);
  });

  test("a workspace connection that wasn't adopted reports no source", async () => {
    const workspace = new FakeVault();
    await workspace.put(WORKSPACE, "claude-code", FULL_LOGIN, {
      credentialKind: "full",
      email: "admin@x.io",
    });

    const result = await adopt(new FakeVault(), workspace);

    expect(result).toEqual({
      ok: true,
      value: {
        adopted: false,
        account: { credentialKind: "full", email: "admin@x.io" },
        kind: "full",
      },
    });
  });

  test("a stale sourceUserId at the member never leaks into the response account", async () => {
    const member = new FakeVault();
    const workspace = new FakeVault();
    await member.put(MEMBER, "cursor", "key_abcdefghijklmnopqrstuvwxyz", {
      sourceUserId: "someone_else",
    });

    const result = await adopt(member, workspace, "cursor");

    expect(result.ok && result.value.sourceUserId).toBe("user_a");
    expect(result.ok && result.value.account).toEqual({});
    expect(workspace.rows.get("cursor")?.account).toEqual({
      sourceUserId: "user_a",
    });
  });

  test("nothing at the source or the workspace: not_found", async () => {
    const result = await adopt(new FakeVault(), new FakeVault());
    expect(result.ok).toBe(false);
    expect(!result.ok && result.status).toBe(404);
    expect(!result.ok && result.error.code).toBe("not_found");
  });

  test("an API key (or junk) never moves and nothing is deleted", async () => {
    const member = new FakeVault();
    const workspace = new FakeVault();
    await member.put(MEMBER, "claude-code", API_KEY);

    const result = await adopt(member, workspace);

    expect(!result.ok && result.error.code).toBe("invalid_token");
    expect(JSON.stringify(result)).not.toContain(API_KEY);
    expect(workspace.rows.size).toBe(0);
    expect(member.rows.size).toBe(1);
  });

  test("refused while the member's Claude login may rotate", async () => {
    const member = new FakeVault();
    const workspace = new FakeVault();
    await member.put(MEMBER, "claude-code", FULL_LOGIN);
    member.busy = true;

    const result = await adopt(member, workspace);

    expect(!result.ok && result.error.code).toBe("busy");
    expect(workspace.rows.size).toBe(0);
    expect(member.rows.size).toBe(1);
  });

  test("a refresh during the move: the rotated login is the one kept", async () => {
    const member = new FakeVault();
    const workspace = new FakeVault();
    await member.put(MEMBER, "claude-code", FULL_LOGIN);
    workspace.beforeStore = () =>
      member.put(MEMBER, "claude-code", ROTATED_LOGIN);

    const result = await adopt(member, workspace);

    expect(result.ok && result.value.adopted).toBe(true);
    expect(await workspace.open(WORKSPACE, "claude-code")).toBe(ROTATED_LOGIN);
    expect(member.rows.size).toBe(0);
  });

  test("source selection is pure and refuses unusable Claude credentials", () => {
    expect(
      pickAdoptSource("claude-code", undefined, undefined)
    ).toBeUndefined();
    const junk = pickAdoptSource(
      "claude-code",
      { credId: "c1", plaintext: "not a token" },
      undefined
    );
    expect(junk && "code" in junk ? junk.code : undefined).toBe(
      "invalid_token"
    );
  });
});
