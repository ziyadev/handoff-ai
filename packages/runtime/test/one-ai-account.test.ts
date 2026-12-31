// One sign-in per AI account (Settings > AI accounts): agents run on the
// credential Handoff signed in with (the orchestrator's too), the CLIs'
// own logins don't count, and an existing CLI login is carried over once.
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importCliLogins } from "../src/local/cli-login-import.ts";
import type {
  RunHostCommand,
  SignedInCredential,
} from "../src/local/host-logins.ts";
import {
  createHostLogins,
  RUN_MIN_VALID_MS,
  writeCodexHome,
} from "../src/local/host-logins.ts";
import { startRuntime } from "../src/local/index.ts";

const ACCESS = "sk-ant-oat01-handoff-access-token-AbCdEfGhIjKlMn";
const CLI_ACCESS = "sk-ant-oat01-cli-access-token-AbCdEfGhIjKlMnOpQr";
const CLI_REFRESH = "sk-ant-ort01-cli-refresh-token-AbCdEfGhIjKlMnOp";
const GH_TOKEN = "gho_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const HOUR_MS = 60 * 60 * 1000;

const homes: string[] = [];
const tempHome = (): string => {
  const home = mkdtempSync(join(tmpdir(), "handoff-one-signin-"));
  homes.push(home);
  return home;
};
afterEach(() => {
  for (const home of homes.splice(0)) {
    rmSync(home, { recursive: true, force: true });
  }
});

const writeJson = (path: string, value: unknown): void => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
};

const base64Url = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** A ChatGPT access token (a JWT; only its claims matter here). */
const codexAccess = (exp: number): string =>
  `${base64Url({ alg: "none" })}.${base64Url({
    exp,
    "https://api.openai.com/auth": { chatgpt_account_id: "acc_1" },
    "https://api.openai.com/profile": { email: "codex@example.com" },
  })}.sig`;

const writeCliLogins = (home: string): void => {
  writeJson(join(home, ".claude", ".credentials.json"), {
    claudeAiOauth: {
      accessToken: CLI_ACCESS,
      refreshToken: CLI_REFRESH,
      expiresAt: Date.now() + 5 * HOUR_MS,
      subscriptionType: "max",
    },
  });
  writeJson(join(home, ".claude.json"), {
    oauthAccount: { emailAddress: "dev@example.com" },
  });
  writeJson(join(home, ".codex", "auth.json"), {
    tokens: {
      access_token: codexAccess(Math.floor(Date.now() / 1000) + 86_400),
      refresh_token: "rt_cli",
    },
  });
};

const noCommands: RunHostCommand = () =>
  Promise.resolve({ code: 1, stdout: "" });

/** The sign-ins made in Handoff, per pi-ai provider. */
const signedInWith =
  (credentials: Record<string, SignedInCredential>) => (providerId: string) =>
    Promise.resolve(credentials[providerId]);

describe("agents run on the sign-in made in Handoff", () => {
  test("Claude, Copilot and Codex get the one credential", async () => {
    const home = tempHome();
    const asked: { minValidMs?: number; providerId: string }[] = [];
    const credentials: Record<string, SignedInCredential> = {
      anthropic: {
        access: ACCESS,
        refresh: "r",
        expires: Date.now() + HOUR_MS,
      },
      "github-copilot": { access: "tid=1", refresh: GH_TOKEN, expires: 0 },
      "openai-codex": {
        access: codexAccess(2_000_000_000),
        refresh: "rt_handoff",
        expires: Date.now() + HOUR_MS,
        accountId: "acc_1",
      },
    };
    const codexHome = join(home, "codex-home");
    // A Codex conversation from before: it still resumes.
    mkdirSync(join(home, ".codex", "sessions", "2026"), { recursive: true });
    const logins = createHostLogins({
      home,
      env: {},
      run: noCommands,
      githubAccount: () => Promise.resolve({ label: "octocat" }),
      codexHome,
      signedIn: (providerId, minValidMs) => {
        asked.push({ providerId, minValidMs });
        return Promise.resolve(credentials[providerId]);
      },
    });
    expect(await logins.runCredential("claude-code")).toEqual({
      token: ACCESS,
      env: {},
    });
    expect(asked.at(-1)).toEqual({
      providerId: "anthropic",
      minValidMs: RUN_MIN_VALID_MS,
    });
    expect((await logins.runCredential("github-copilot")).token).toBe(GH_TOKEN);
    expect(await logins.runCredential("codex")).toEqual({
      token: "",
      env: { CODEX_HOME: codexHome },
    });
    expect(existsSync(join(codexHome, "sessions", "2026"))).toBe(true);
    const auth = JSON.parse(readFileSync(join(codexHome, "auth.json"), "utf8"));
    expect(auth.tokens).toMatchObject({
      access_token: credentials["openai-codex"].access,
      account_id: "acc_1",
      // Only pi-ai renews it: the CLI never rotates the refresh token.
      refresh_token: "",
    });
    expect(await logins.status("github-copilot")).toEqual({
      connected: true,
      account: { label: "octocat" },
    });
    expect(await logins.status("codex")).toEqual({
      connected: true,
      account: { email: "codex@example.com" },
    });
    expect(await logins.status("claude-code")).toEqual({ connected: true });
  });

  test("the CLIs' own logins don't count: not signed in until Handoff is", async () => {
    const home = tempHome();
    writeCliLogins(home);
    const logins = createHostLogins({
      home,
      env: { COPILOT_GITHUB_TOKEN: GH_TOKEN },
      run: noCommands,
      signedIn: signedInWith({}),
    });
    for (const harnessId of [
      "claude-code",
      "codex",
      "github-copilot",
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: three harnesses.
      expect(await logins.status(harnessId)).toEqual({ connected: false });
      await expect(logins.runCredential(harnessId)).rejects.toThrow(
        "Settings > AI accounts"
      );
    }
  });

  test("an expired sign-in says so; one never made doesn't", async () => {
    // Settings' dot follows this: "Sign in again" is something to act on,
    // "Not signed in" (never, or signed out on purpose) is not.
    const logins = createHostLogins({
      home: tempHome(),
      env: {},
      run: noCommands,
      signedIn: signedInWith({}),
      signInExpired: (providerId) =>
        Promise.resolve(providerId === "anthropic"),
    });
    expect(await logins.status("claude-code")).toEqual({
      connected: false,
      expired: true,
    });
    expect(await logins.status("codex")).toEqual({ connected: false });
  });

  test("the Codex home's auth.json is rewritten from the sign-in each turn", () => {
    const codexHome = join(tempHome(), "codex");
    writeCodexHome(codexHome, {
      access: "a1",
      refresh: "r1",
      expires: Date.now() + HOUR_MS,
    });
    writeCodexHome(codexHome, {
      access: "a2",
      refresh: "r2",
      expires: Date.now() + HOUR_MS,
    });
    const auth = JSON.parse(readFileSync(join(codexHome, "auth.json"), "utf8"));
    expect(auth.tokens.access_token).toBe("a2");
    expect(JSON.stringify(auth)).not.toContain("r2");
  });
});

describe("existing CLI logins carry over once", () => {
  test("Claude and Codex: the access token only (their refresh tokens rotate)", async () => {
    const home = tempHome();
    writeCliLogins(home);
    const found = await importCliLogins({
      home,
      env: { COPILOT_GITHUB_TOKEN: GH_TOKEN },
      run: noCommands,
    });
    expect(found.anthropic).toMatchObject({
      type: "oauth",
      access: CLI_ACCESS,
      refresh: "",
      email: "dev@example.com",
      plan: "max",
    });
    expect(JSON.stringify(found)).not.toContain(CLI_REFRESH);
    expect(found["openai-codex"]).toMatchObject({
      refresh: "",
      accountId: "acc_1",
    });
    expect(JSON.stringify(found)).not.toContain("rt_cli");
    // A GitHub token doesn't rotate: Copilot's is carried over whole.
    expect(found["github-copilot"]).toMatchObject({ refresh: GH_TOKEN });
  });

  test("a login about to expire isn't carried over", async () => {
    const home = tempHome();
    writeJson(join(home, ".claude", ".credentials.json"), {
      claudeAiOauth: { accessToken: CLI_ACCESS, expiresAt: Date.now() + 1000 },
    });
    expect(await importCliLogins({ home, env: {}, run: noCommands })).toEqual(
      {}
    );
  });

  test("the local runtime: after the update, agents keep the Claude login", async () => {
    const home = tempHome();
    writeCliLogins(home);
    const secret = "service-secret-for-tests";
    const dataDir = join(home, "data");
    const runtime = await startRuntime({
      port: 0,
      dataDir,
      serviceSecret: secret,
      credKey: Buffer.alloc(32, 7).toString("base64"),
      convexSiteUrl: "http://127.0.0.1:9",
      skipToolInstall: true,
      log: () => undefined,
      hostLoginOptions: { home, env: {} },
    });
    const call = async (path: string, body: Record<string, unknown>) => {
      const response = await fetch(`${runtime.url}${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${secret}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, json: await response.json() };
    };
    const workspace = { organizationId: "org_1", userId: "workspace" };
    try {
      const claude = await call("/connection/status", {
        ...workspace,
        harnessId: "claude-code",
      });
      expect(claude.json).toMatchObject({
        connected: true,
        source: "host",
        account: { email: "dev@example.com", plan: "max" },
      });
      expect(JSON.stringify(claude.json)).not.toContain(CLI_ACCESS);
      // Now it's Handoff's: one store, one marker so it happens once.
      const stored = JSON.parse(
        readFileSync(join(dataDir, "llm", "auth.json"), "utf8")
      );
      expect(stored.anthropic).toMatchObject({ access: CLI_ACCESS });
      expect(existsSync(join(dataDir, "llm", "cli-logins-imported"))).toBe(
        true
      );
      const login = await call("/login/start", {
        ...workspace,
        harnessId: "claude-code",
        attemptId: "a1",
      });
      expect(login.status).toBe(400);
      expect(login.json.error.message).toContain("Settings > AI accounts");
    } finally {
      await runtime.stop();
    }
  });
});
