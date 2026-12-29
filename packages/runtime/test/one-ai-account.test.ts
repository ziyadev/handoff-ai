// One AI account for agents and the orchestrator (Settings > AI accounts):
// the computer's Copilot login serves the gateway, Sign out stops Handoff
// using the computer's login (agents too) until Sign in, and a sign-in made
// in Handoff serves agents when the computer has none.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunHostCommand } from "../src/local/host-logins.ts";
import { createHostLogins } from "../src/local/host-logins.ts";

const ACCESS = "sk-ant-oat01-host-access-token-AbCdEfGhIjKlMnOpQrStUv";
const HANDOFF_ACCESS = "sk-ant-oat01-handoff-access-token-AbCdEfGhIjKlMn";
const GH_TOKEN = "gho_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const HOUR_MS = 60 * 60 * 1000;

const homes: string[] = [];
const tempHome = (): string => {
  const home = mkdtempSync(join(tmpdir(), "handoff-one-account-"));
  homes.push(home);
  return home;
};
afterEach(() => {
  for (const home of homes.splice(0)) {
    rmSync(home, { recursive: true, force: true });
  }
});

const writeClaude = (home: string): void => {
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(
    join(home, ".claude", ".credentials.json"),
    JSON.stringify({
      claudeAiOauth: { accessToken: ACCESS, expiresAt: Date.now() + HOUR_MS },
    })
  );
};

const noCommands: RunHostCommand = () =>
  Promise.resolve({ code: 1, stdout: "" });
const noAccount = () => Promise.resolve(undefined);

describe("the computer's Copilot login for the orchestrator", () => {
  test("serves the gateway once GitHub gives it a Copilot token, and is cached", async () => {
    const exchanged: string[] = [];
    const logins = createHostLogins({
      home: tempHome(),
      env: { COPILOT_GITHUB_TOKEN: GH_TOKEN },
      run: noCommands,
      githubAccount: noAccount,
      copilotExchange: (token) => {
        exchanged.push(token);
        return Promise.resolve({
          token: "tid=1;proxy-ep=proxy.individual.githubcopilot.com",
          expires: Date.now() + HOUR_MS,
        });
      },
    });
    const credential = await logins.gatewayCredential("github-copilot");
    expect(credential).toMatchObject({
      type: "oauth",
      refresh: GH_TOKEN,
      access: "tid=1;proxy-ep=proxy.individual.githubcopilot.com",
    });
    await logins.gatewayCredential("github-copilot");
    expect(exchanged).toEqual([GH_TOKEN]);
  });

  test("a token GitHub refuses for Copilot leaves the orchestrator signed out", async () => {
    let calls = 0;
    const logins = createHostLogins({
      home: tempHome(),
      env: { COPILOT_GITHUB_TOKEN: GH_TOKEN },
      run: noCommands,
      githubAccount: noAccount,
      copilotExchange: () => {
        calls += 1;
        return Promise.resolve(undefined);
      },
    });
    expect(await logins.gatewayCredential("github-copilot")).toBeUndefined();
    expect(await logins.gatewayCredential("github-copilot")).toBeUndefined();
    // Not asked again right away; agents still use the login.
    expect(calls).toBe(1);
    expect((await logins.status("github-copilot")).connected).toBe(true);
  });
});

describe("Sign out of the computer's login", () => {
  test("Handoff stops using it for agents and the orchestrator, until Sign in", async () => {
    const home = tempHome();
    writeClaude(home);
    const offFile = join(home, "data", "llm", "computer-logins-off.json");
    const logins = createHostLogins({
      home,
      env: {},
      run: noCommands,
      offFile,
    });
    expect(await logins.hasComputerLogin("anthropic")).toBe(true);
    logins.setOff("anthropic", true);
    expect(logins.isOff("anthropic")).toBe(true);
    expect(await logins.status("claude-code")).toEqual({ connected: false });
    expect(await logins.gatewayCredential("anthropic")).toBeUndefined();
    await expect(logins.runCredential("claude-code")).rejects.toThrow();
    // Remembered across restarts.
    const again = createHostLogins({ home, env: {}, run: noCommands, offFile });
    expect(again.isOff("anthropic")).toBe(true);
    again.setOff("anthropic", false);
    expect((await again.status("claude-code")).connected).toBe(true);
    expect((await again.runCredential("claude-code")).token).toBe(ACCESS);
  });
});

describe("a sign-in made in Handoff serves agents", () => {
  test("Claude and Copilot run on it when the computer has no login", async () => {
    const logins = createHostLogins({
      home: tempHome(),
      env: {},
      run: noCommands,
      githubAccount: noAccount,
      handoffLogin: (providerId) =>
        Promise.resolve(
          { anthropic: HANDOFF_ACCESS, "github-copilot": GH_TOKEN }[providerId]
        ),
    });
    expect(await logins.status("claude-code")).toEqual({ connected: true });
    expect((await logins.runCredential("claude-code")).token).toBe(
      HANDOFF_ACCESS
    );
    expect(await logins.status("github-copilot")).toEqual({ connected: true });
    expect((await logins.runCredential("github-copilot")).token).toBe(GH_TOKEN);
    // Codex needs its own CLI login.
    expect(await logins.status("codex")).toEqual({ connected: false });
  });

  test("the computer's own login wins over it", async () => {
    const home = tempHome();
    writeClaude(home);
    const logins = createHostLogins({
      home,
      env: {},
      run: noCommands,
      handoffLogin: () => Promise.resolve(HANDOFF_ACCESS),
    });
    expect((await logins.runCredential("claude-code")).token).toBe(ACCESS);
  });
});
