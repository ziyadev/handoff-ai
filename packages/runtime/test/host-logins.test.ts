import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunHostCommand } from "../src/local/host-logins.ts";
import {
  CLAUDE_REFRESH_BELOW_MS,
  codexGatewayCredential,
  createHostLogins,
  detectAntigravity,
  detectClaude,
  detectCodex,
  detectCopilot,
  detectGemini,
  installerCommand,
  parseCodexAuth,
  saveCodexTokens,
} from "../src/local/host-logins.ts";
import { startRuntime } from "../src/local/index.ts";
import { readStoredApiKey } from "../src/local/llm-credentials.ts";

const ACCESS = "sk-ant-oat01-host-access-token-AbCdEfGhIjKlMnOpQrStUv";
const REFRESH = "sk-ant-ort01-host-refresh-token-AbCdEfGhIjKlMnOpQrStUv";
const GH_TOKEN = "gho_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const HOUR_MS = 60 * 60 * 1000;

const homes: string[] = [];

const tempHome = (): string => {
  const home = mkdtempSync(join(tmpdir(), "handoff-host-"));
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

const writeClaude = (home: string, expiresAt: number): void => {
  writeJson(join(home, ".claude", ".credentials.json"), {
    claudeAiOauth: {
      accessToken: ACCESS,
      refreshToken: REFRESH,
      expiresAt,
      subscriptionType: "max",
    },
  });
  writeJson(join(home, ".claude.json"), {
    oauthAccount: { emailAddress: "dev@example.com" },
  });
};

const base64Url = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

const idToken = (claims: Record<string, unknown>): string =>
  `${base64Url({ alg: "none" })}.${base64Url(claims)}.sig`;

const writeCodex = (home: string): void => {
  writeJson(join(home, ".codex", "auth.json"), {
    OPENAI_API_KEY: null,
    tokens: {
      id_token: idToken({
        email: "codex@example.com",
        "https://api.openai.com/auth": { chatgpt_plan_type: "plus" },
      }),
      access_token: "eyJ.access.token",
      refresh_token: "rt_refresh",
    },
  });
};

/** A host command runner that fails everything (no gh, no keychain). */
const noCommands: RunHostCommand = () =>
  Promise.resolve({ code: 1, stdout: "" });

describe("host login detection", () => {
  test("finds nothing in an empty home", async () => {
    const home = tempHome();
    const options = {
      home,
      env: {},
      run: noCommands,
      platform: "linux" as const,
    };
    expect(await detectClaude(options)).toBeUndefined();
    expect(await detectCodex(options)).toBeUndefined();
    expect(await detectCopilot(options)).toBeUndefined();
  });

  test("Claude: the login in ~/.claude with the account email and plan", async () => {
    const home = tempHome();
    const expiresAt = Date.now() + 5 * HOUR_MS;
    writeClaude(home, expiresAt);
    const login = await detectClaude({ home, env: {}, run: noCommands });
    expect(login).toEqual({
      accessToken: ACCESS,
      expiresAt,
      source: "file",
      account: { email: "dev@example.com", plan: "max" },
    });
  });

  test("Claude: $CLAUDE_CONFIG_DIR wins over ~/.claude", async () => {
    const home = tempHome();
    const config = join(home, "elsewhere");
    writeJson(join(config, ".credentials.json"), {
      claudeAiOauth: { accessToken: "sk-ant-oat01-from-config-dir" },
    });
    const login = await detectClaude({
      home,
      env: { CLAUDE_CONFIG_DIR: config },
      run: noCommands,
    });
    expect(login?.accessToken).toBe("sk-ant-oat01-from-config-dir");
  });

  test("Claude on macOS: the keychain item", async () => {
    const home = tempHome();
    const calls: string[][] = [];
    const run: RunHostCommand = (program, args) => {
      calls.push([program, ...args]);
      return Promise.resolve({
        code: 0,
        stdout: JSON.stringify({ claudeAiOauth: { accessToken: ACCESS } }),
      });
    };
    const login = await detectClaude({
      home,
      env: { USER: "dev" },
      platform: "darwin",
      run,
    });
    expect(login?.source).toBe("keychain");
    expect(calls[0]).toEqual([
      "/usr/bin/security",
      "find-generic-password",
      "-a",
      "dev",
      "-s",
      "Claude Code-credentials",
      "-w",
    ]);
  });

  test("Codex: auth.json with the ChatGPT account", async () => {
    const home = tempHome();
    writeCodex(home);
    const login = await detectCodex({ home, env: {}, run: noCommands });
    expect(login).toEqual({
      codexHome: join(home, ".codex"),
      account: { email: "codex@example.com", plan: "plus" },
    });
    expect(parseCodexAuth({ OPENAI_API_KEY: "sk-x" })).toEqual({});
    expect(parseCodexAuth({ tokens: {} })).toBeUndefined();
  });

  test("Copilot: env token, then gh, never a classic PAT", async () => {
    const home = tempHome();
    expect(
      await detectCopilot({ home, env: { GH_TOKEN }, run: noCommands })
    ).toEqual({ token: GH_TOKEN });
    const gh: RunHostCommand = (_program, args) =>
      Promise.resolve(
        args.join(" ") === "auth token"
          ? { code: 0, stdout: `${GH_TOKEN}\n` }
          : { code: 1, stdout: "" }
      );
    expect(
      await detectCopilot({
        home,
        env: { GITHUB_TOKEN: "ghp_classic" },
        run: gh,
      })
    ).toEqual({ token: GH_TOKEN });
    writeJson(join(home, ".copilot", "config.json"), {
      copilot_tokens: { "https://github.com:dev": GH_TOKEN },
    });
    expect(await detectCopilot({ home, env: {}, run: noCommands })).toEqual({
      token: GH_TOKEN,
    });
  });
});

describe("host login runs", () => {
  test("Claude: the access token only, never the refresh token", async () => {
    const home = tempHome();
    writeClaude(home, Date.now() + 5 * HOUR_MS);
    const logins = createHostLogins({ home, env: {}, run: noCommands });
    const credential = await logins.runCredential("claude-code");
    expect(credential).toEqual({ token: ACCESS, env: {} });
    expect(JSON.stringify(credential)).not.toContain(REFRESH);
  });

  test("Claude near expiry: the user's own CLI refreshes with the real home", async () => {
    const home = tempHome();
    writeClaude(home, Date.now() + CLAUDE_REFRESH_BELOW_MS / 2);
    const calls: { args: string[]; env: Record<string, string> }[] = [];
    const run: RunHostCommand = (_program, args, { env }) => {
      calls.push({ args, env });
      // The CLI rotates the login in place.
      writeClaude(home, Date.now() + 8 * HOUR_MS);
      return Promise.resolve({ code: 0, stdout: "OK" });
    };
    const logins = createHostLogins({
      home,
      env: {
        PATH: "/usr/bin",
        CLAUDE_CODE_OAUTH_TOKEN: "junk",
        ANTHROPIC_API_KEY: "k",
      },
      run,
    });
    // The junk env token isn't a setup-token, so the file login is used.
    const credential = await logins.runCredential("claude-code");
    expect(credential.token).toBe(ACCESS);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toEqual(["-p", "Reply with OK", "--max-turns", "1"]);
    expect(calls[0]?.env.HOME).toBe(home);
    expect(calls[0]?.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(calls[0]?.env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  test("Claude expired and not refreshed: a sign-in message", async () => {
    const home = tempHome();
    writeClaude(home, Date.now() - HOUR_MS);
    const logins = createHostLogins({ home, env: {}, run: noCommands });
    await expect(logins.runCredential("claude-code")).rejects.toThrow(
      "Run `claude` in a terminal"
    );
  });

  test("Codex: CODEX_HOME points at the real ~/.codex; missing = sign-in hint", async () => {
    const home = tempHome();
    const logins = createHostLogins({ home, env: {}, run: noCommands });
    await expect(logins.runCredential("codex")).rejects.toThrow("codex login");
    writeCodex(home);
    expect(await logins.runCredential("codex")).toEqual({
      token: "",
      env: { CODEX_HOME: join(home, ".codex") },
    });
  });

  test("status: connected with the account, Copilot with its GitHub login", async () => {
    const home = tempHome();
    writeClaude(home, Date.now() + HOUR_MS);
    const logins = createHostLogins({
      home,
      env: { COPILOT_GITHUB_TOKEN: GH_TOKEN },
      run: noCommands,
      githubAccount: () => Promise.resolve({ label: "octocat" }),
    });
    expect(await logins.status("claude-code")).toEqual({
      connected: true,
      account: { email: "dev@example.com", plan: "max" },
    });
    expect(await logins.status("codex")).toEqual({ connected: false });
    expect(await logins.status("github-copilot")).toEqual({
      connected: true,
      account: { label: "octocat" },
    });
    expect(await logins.status("cursor")).toEqual({ connected: false });
  });
});

describe("local runtime with host logins", () => {
  test("/connection/status answers from this computer's logins", async () => {
    const home = tempHome();
    writeClaude(home, Date.now() + 5 * HOUR_MS);
    writeCodex(home);
    const secret = "service-secret-for-tests";
    const runtime = await startRuntime({
      port: 0,
      dataDir: join(home, "data"),
      serviceSecret: secret,
      credKey: Buffer.alloc(32, 7).toString("base64"),
      convexSiteUrl: "http://127.0.0.1:9",
      skipToolInstall: true,
      llmGateway: { handle: () => Promise.resolve(undefined) },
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
      expect(claude.status).toBe(200);
      expect(claude.json).toEqual({
        connected: true,
        account: { email: "dev@example.com", plan: "max" },
        source: "host",
        kind: "full",
        needsReconnect: false,
      });
      expect(JSON.stringify(claude.json)).not.toContain(ACCESS);
      const codex = await call("/connection/status", {
        ...workspace,
        harnessId: "codex",
      });
      expect(codex.json).toMatchObject({ connected: true, source: "host" });
      const copilot = await call("/connection/status", {
        ...workspace,
        harnessId: "github-copilot",
      });
      expect(copilot.json).toMatchObject({ connected: false, source: "host" });
      const login = await call("/login/start", {
        ...workspace,
        harnessId: "claude-code",
        attemptId: "a1",
      });
      expect(login.status).toBe(400);
      expect(login.json.error.message).toContain("logins on this computer");
    } finally {
      await runtime.stop();
    }
  });
});

describe("Codex login for the orchestrator", () => {
  test("reads the ChatGPT tokens and writes a refresh back", () => {
    const home = mkdtempSync(join(tmpdir(), "codex-gw-"));
    const exp = 2_000_000_000;
    const payload = Buffer.from(JSON.stringify({ exp })).toString("base64url");
    const access = `h.${payload}.s`;
    writeFileSync(
      join(home, "auth.json"),
      JSON.stringify({
        OPENAI_API_KEY: null,
        tokens: {
          access_token: access,
          refresh_token: "r1",
          account_id: "acc",
        },
      })
    );
    const credential = codexGatewayCredential(home);
    expect(credential).toMatchObject({
      type: "oauth",
      access,
      refresh: "r1",
      expires: exp * 1000,
      accountId: "acc",
    });
    if (!credential) {
      throw new Error("no Codex credential");
    }
    saveCodexTokens(home, { ...credential, access: "a2", refresh: "r2" });
    const saved = JSON.parse(readFileSync(join(home, "auth.json"), "utf8"));
    expect(saved.tokens).toMatchObject({
      access_token: "a2",
      refresh_token: "r2",
      account_id: "acc",
    });
    expect(codexGatewayCredential(join(home, "missing"))).toBeUndefined();
  });
});

describe("Google logins", () => {
  const OAUTH = {
    access_token: "ya29.access-AbCdEfGhIjKlMnOp",
    refresh_token: "1//refresh-AbCdEfGhIjKlMnOp",
    expiry_date: Date.now() + HOUR_MS,
    token_type: "Bearer",
  };

  test("Gemini CLI: its OAuth file goes to the run, with the account", async () => {
    const home = tempHome();
    writeJson(join(home, ".gemini", "oauth_creds.json"), OAUTH);
    writeJson(join(home, ".gemini", "google_accounts.json"), {
      active: "dev@example.com",
    });
    expect(detectGemini({ home, env: {} })?.account?.email).toBe(
      "dev@example.com"
    );
    const logins = createHostLogins({ home, env: {}, run: noCommands });
    expect(await logins.status("gemini-cli")).toEqual({
      connected: true,
      account: { email: "dev@example.com" },
    });
    const credential = await logins.runCredential("gemini-cli");
    expect(credential.env).toEqual({ GOOGLE_GENAI_USE_GCA: "true" });
    expect(credential.files).toEqual([
      { path: ".gemini/oauth_creds.json", content: JSON.stringify(OAUTH) },
    ]);
  });

  test("Gemini CLI: an API key it was set up for, else not signed in", async () => {
    const home = tempHome();
    writeJson(join(home, ".gemini", "settings.json"), {
      security: { auth: { selectedType: "gemini-api-key" } },
    });
    writeJson(join(home, ".gemini", "oauth_creds.json"), OAUTH);
    const credential = await createHostLogins({
      home,
      env: { GEMINI_API_KEY: "AIza-key" },
      run: noCommands,
    }).runCredential("gemini-cli");
    expect(credential).toEqual({
      token: "",
      env: { GEMINI_API_KEY: "AIza-key" },
      files: [],
    });
    const empty = createHostLogins({
      home: tempHome(),
      env: {},
      run: noCommands,
    });
    expect(await empty.status("gemini-cli")).toEqual({ connected: false });
    await expect(empty.runCredential("gemini-cli")).rejects.toThrow(
      "Gemini CLI"
    );
  });

  /** `agy` where its official installer puts it (not on PATH). */
  const installAgy = (home: string): string => {
    const path = join(home, ".local", "bin", "agy");
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, "#!/bin/sh\n");
    chmodSync(path, 0o755);
    return path;
  };

  test("Antigravity: `agy login --status`, the keyring reachable from the run", async () => {
    const home = tempHome();
    const agy = installAgy(home);
    const calls: string[][] = [];
    const run: RunHostCommand = (program, args) => {
      calls.push([program, ...args]);
      return Promise.resolve({ code: 0, stdout: "Signed in" });
    };
    expect(
      await detectAntigravity({ home, env: {}, run, platform: "linux" })
    ).toEqual({});
    expect(calls).toEqual([[agy, "login", "--status"]]);
    const logins = createHostLogins({
      home,
      env: { DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/bus", PATH: "/bin" },
      platform: "linux",
      run,
    });
    expect((await logins.status("antigravity")).connected).toBe(true);
    expect(await logins.runCredential("antigravity")).toEqual({
      token: "",
      env: { DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/bus" },
    });
    const signedOut = createHostLogins({
      home,
      env: {},
      platform: "linux",
      run: () =>
        Promise.resolve({ code: 1, stdout: "authentication required" }),
    });
    expect(await signedOut.status("antigravity")).toEqual({ connected: false });
    expect(await signedOut.googleCli.signedIn("antigravity")).toBe(false);
  });

  test("Antigravity: not installed means not signed in, and nothing runs", async () => {
    const home = tempHome();
    const calls: string[][] = [];
    const run: RunHostCommand = (program, args) => {
      calls.push([program, ...args]);
      return Promise.resolve({ code: 0, stdout: "" });
    };
    const logins = createHostLogins({
      home,
      env: { PATH: "" },
      platform: "linux",
      run,
    });
    expect(await logins.googleCli.state?.("antigravity")).toEqual({
      installed: false,
      signedIn: false,
      appInstalled: false,
    });
    expect(calls).toEqual([]);
  });

  test("Antigravity: a sign-in made elsewhere shows at once (no stale cache)", async () => {
    const home = tempHome();
    installAgy(home);
    const answers = [1, 0];
    const run: RunHostCommand = () =>
      Promise.resolve({ code: answers.shift() ?? 0, stdout: "" });
    const logins = createHostLogins({
      home,
      env: { PATH: "" },
      platform: "linux",
      run,
    });
    expect((await logins.googleCli.state?.("antigravity"))?.signedIn).toBe(
      false
    );
    expect(await logins.googleCli.state?.("antigravity")).toEqual({
      installed: true,
      signedIn: true,
      appInstalled: false,
      method: "google",
    });
  });

  test("Antigravity: Install runs the installer named by HANDOFF_AGY_INSTALLER", async () => {
    const home = tempHome();
    const installer = join(home, "stub-install.sh");
    // Google's install.sh puts agy in ~/.local/bin; this one does the same.
    writeFileSync(
      installer,
      'echo "Downloading agy..."\nmkdir -p "$HOME/.local/bin"\nprintf "#!/bin/sh\\n" > "$HOME/.local/bin/agy"\nchmod +x "$HOME/.local/bin/agy"\necho "Installed"\n'
    );
    const logins = createHostLogins({
      home,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: home,
        HANDOFF_AGY_INSTALLER: installer,
      },
      platform: "linux",
      run: () => Promise.resolve({ code: 1, stdout: "" }),
    });
    expect((await logins.googleCli.state?.("antigravity"))?.installed).toBe(
      false
    );
    const install = logins.googleCli.install?.("antigravity");
    await install?.finished;
    expect(install?.view()).toMatchObject({ status: "done" });
    expect(existsSync(join(home, ".local", "bin", "agy"))).toBe(true);
    expect(await logins.googleCli.state?.("antigravity")).toMatchObject({
      installed: true,
      signedIn: false,
    });
    expect(() => logins.googleCli.install?.("gemini-cli")).toThrow();
  });

  test("Gemini CLI: an API key saved in Settings wins, and goes to its runs", async () => {
    const home = tempHome();
    writeJson(join(home, ".gemini", "oauth_creds.json"), OAUTH);
    const logins = createHostLogins({
      home,
      env: { PATH: "" },
      platform: "linux",
      run: noCommands,
      storedApiKey: (providerId) =>
        providerId === "google-gemini-cli" ? "AIza-saved" : undefined,
    });
    expect(await logins.googleCli.state?.("gemini-cli")).toEqual({
      installed: false,
      signedIn: true,
      keySaved: true,
      method: "api_key",
    });
    expect(await logins.runCredential("gemini-cli")).toEqual({
      token: "",
      env: { GEMINI_API_KEY: "AIza-saved" },
      files: [],
    });
  });

  test("Gemini CLI for the orchestrator: the saved key, selected over its own settings", async () => {
    const home = tempHome();
    const bin = join(home, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, "gemini"),
      '#!/bin/sh\necho "key=$GEMINI_API_KEY"\ncat "$GEMINI_CLI_SYSTEM_SETTINGS_PATH"\n'
    );
    chmodSync(join(bin, "gemini"), 0o755);
    writeJson(join(home, ".gemini", "settings.json"), {
      security: { auth: { selectedType: "oauth-personal" } },
    });
    const logins = createHostLogins({
      home,
      env: { PATH: `${bin}:/usr/bin:/bin` },
      platform: "linux",
      run: noCommands,
      storedApiKey: () => "AIza-saved",
    });
    const result = await logins.googleCli.run("gemini", [], { stdin: "" });
    expect(result.stdout).toBe(
      'key=AIza-saved\n{"security":{"auth":{"selectedType":"gemini-api-key"}}}'
    );
  });

  test("the installer runs in PowerShell on Windows, bash elsewhere", () => {
    expect(installerCommand("win32", "C:\\t\\install.ps1", undefined)).toEqual({
      program: "powershell.exe",
      args: [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        "C:\\t\\install.ps1",
      ],
    });
    expect(installerCommand("darwin", "/t/install.sh", "/bin/bash")).toEqual({
      program: "/bin/bash",
      args: ["/t/install.sh"],
    });
    expect(installerCommand("linux", "/t/install.sh", undefined).program).toBe(
      "/bin/sh"
    );
  });

  test("a saved API key is read from the gateway's auth.json", () => {
    const home = tempHome();
    const file = join(home, "auth.json");
    expect(readStoredApiKey(file, "google-gemini-cli")).toBeUndefined();
    writeJson(file, {
      "google-gemini-cli": { type: "api_key", key: "AIza-saved" },
      anthropic: { type: "oauth", access: "x", refresh: "y", expires: 1 },
    });
    expect(readStoredApiKey(file, "google-gemini-cli")).toBe("AIza-saved");
    expect(readStoredApiKey(file, "anthropic")).toBeUndefined();
  });

  test("Gemini CLI: state says how it is signed in; sign-out drops the OAuth file", async () => {
    const home = tempHome();
    writeJson(join(home, ".gemini", "oauth_creds.json"), OAUTH);
    writeJson(join(home, ".gemini", "google_accounts.json"), {
      active: "dev@example.com",
      old: [],
    });
    const logins = createHostLogins({
      home,
      env: { PATH: "" },
      platform: "linux",
      run: noCommands,
    });
    expect(await logins.googleCli.state?.("gemini-cli")).toEqual({
      installed: false,
      signedIn: true,
      method: "google",
      account: "dev@example.com",
    });
    await logins.googleCli.logout?.("gemini-cli");
    expect(existsSync(join(home, ".gemini", "oauth_creds.json"))).toBe(false);
    expect(
      JSON.parse(
        readFileSync(join(home, ".gemini", "google_accounts.json"), "utf8")
      )
    ).toEqual({ active: null, old: ["dev@example.com"] });
    expect((await logins.googleCli.state?.("gemini-cli"))?.signedIn).toBe(
      false
    );
    const keyed = createHostLogins({
      home,
      env: { PATH: "", GEMINI_API_KEY: "AIza-key" },
      platform: "linux",
      run: noCommands,
    });
    expect((await keyed.googleCli.state?.("gemini-cli"))?.method).toBe(
      "api_key"
    );
  });
});

describe("Windows: npm .cmd shims on a computer without Node", () => {
  const NPM = "C:\\npm";
  const AGY_JS = `${NPM}\\node_modules\\agy\\bin\\agy.js`;
  const GEMINI_JS = `${NPM}\\node_modules\\@google\\gemini-cli\\dist\\index.js`;
  const npmShim = (script: string): string =>
    [
      "@ECHO off",
      'IF EXIST "%dp0%\\node.exe" (SET "_prog=%dp0%\\node.exe") ELSE (SET "_prog=node")',
      `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${script.slice(NPM.length + 1)}" %*`,
    ].join("\r\n");
  const shims: Record<string, string> = {
    [`${NPM}\\agy.cmd`]: npmShim(AGY_JS),
    [`${NPM}\\gemini.cmd`]: npmShim(GEMINI_JS),
    [`${NPM}\\tool.cmd`]: "@echo hi %*",
  };
  // No node.exe anywhere: `node` is the runtime itself (the bundled Bun).
  const files = {
    isProgram: (file: string) => file in shims,
    read: (file: string) => {
      const text = shims[file];
      if (text === undefined) {
        throw new Error(`no ${file}`);
      }
      return text;
    },
  };
  const windowsLogins = (run: RunHostCommand, spawned: string[][]) =>
    createHostLogins({
      home: tempHome(),
      env: { PATH: NPM },
      platform: "win32",
      files,
      run,
      spawn: (program, args) => {
        spawned.push([program, ...args]);
        return spawn(process.execPath, ["-e", ""]);
      },
    });

  test("agy: status, sign-in and sign-out run its script with the bundled Bun", async () => {
    const calls: string[][] = [];
    const verbatim: boolean[] = [];
    const run: RunHostCommand = (program, args, options) => {
      calls.push([program, ...args]);
      verbatim.push(options.verbatim ?? false);
      return Promise.resolve({ code: 0, stdout: "" });
    };
    const spawned: string[][] = [];
    const logins = windowsLogins(run, spawned);
    expect((await logins.googleCli.state?.("antigravity"))?.signedIn).toBe(
      true
    );
    const login = logins.googleCli.login?.("antigravity");
    await login?.finished;
    await logins.googleCli.logout?.("antigravity");
    expect(spawned).toEqual([[process.execPath, AGY_JS, "login"]]);
    expect(calls).toContainEqual([
      process.execPath,
      AGY_JS,
      "login",
      "--status",
    ]);
    expect(calls).toContainEqual([process.execPath, AGY_JS, "logout"]);
    expect(verbatim.every((value) => !value)).toBe(true);
  });

  test("Gemini CLI: sign-in and runs start its script with the bundled Bun", async () => {
    const spawned: string[][] = [];
    const logins = windowsLogins(noCommands, spawned);
    const login = logins.googleCli.login?.("gemini-cli");
    login?.cancel();
    await login?.finished;
    await logins.googleCli.run("gemini", ["-p", "hi"], { stdin: "" });
    expect(spawned).toEqual([
      [process.execPath, GEMINI_JS, "--acp"],
      [process.execPath, GEMINI_JS, "-p", "hi"],
    ]);
  });

  test("a .cmd that isn't an npm shim goes through cmd.exe, verbatim", async () => {
    const spawned: string[][] = [];
    const logins = windowsLogins(noCommands, spawned);
    await logins.googleCli.run("tool", ["a b"], { stdin: "" });
    expect(spawned[0]?.[0]).toBe("cmd.exe");
    expect(spawned[0]?.slice(1, 4)).toEqual(["/d", "/s", "/c"]);
    expect(spawned[0]?.[4]).toContain("tool.cmd");
  });
});
