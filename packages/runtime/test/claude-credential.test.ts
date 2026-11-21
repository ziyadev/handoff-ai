import { describe, expect, test } from "bun:test";
import {
  ACCESS_FLOOR_MS,
  ACCESS_MIN_VALIDITY_MS,
  claudeRefreshCommand,
  claudeRefreshEnv,
  decideTurnCredential,
  forcedRefreshFile,
  parseStoredClaude,
  refreshedLogin,
} from "../src/claude-credential.ts";

const NOW = 1_800_000_000_000;
const SETUP_TOKEN = "sk-ant-oat01-legacyAAAAAAAAAAAAAAAAAAAAAAAA";
const ACCESS = "sk-ant-oat01-accessBBBBBBBBBBBBBBBBBBBBBBB";
const REFRESH = "sk-ant-ort01-refreshCCCCCCCCCCCCCCCCCCCCCC";

const login = (expiresIn: number, overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    accessToken: ACCESS,
    refreshToken: REFRESH,
    expiresAt: NOW + expiresIn,
    scopes: ["user:inference", "user:sessions:claude_code"],
    subscriptionType: "max",
    ...overrides,
  });

const full = (expiresIn: number) => {
  const stored = parseStoredClaude(login(expiresIn));
  if (!stored) {
    throw new Error("unparsed");
  }
  return stored;
};

const decide = (
  expiresIn: number,
  flags: { refreshing?: boolean; remoteControlActive?: boolean } = {}
) =>
  decideTurnCredential({
    stored: full(expiresIn),
    now: NOW,
    refreshing: flags.refreshing ?? false,
    remoteControlActive: flags.remoteControlActive ?? false,
  });

const HOUR = 60 * 60 * 1000;

describe("the one Claude credential", () => {
  test("legacy setup-tokens and full logins are told apart", () => {
    expect(parseStoredClaude(SETUP_TOKEN)).toEqual({
      kind: "legacy",
      token: SETUP_TOKEN,
    });
    expect(parseStoredClaude(login(HOUR))).toEqual({
      kind: "full",
      accessToken: ACCESS,
      hasRefreshToken: true,
      expiresAt: NOW + HOUR,
    });
    expect(parseStoredClaude("garbage")).toBeUndefined();
    expect(parseStoredClaude("{}")).toBeUndefined();
  });

  test("a turn gets the access token while it lasts a whole turn", () => {
    expect(decide(8 * HOUR)).toEqual({ action: "use", token: ACCESS });
    expect(decide(ACCESS_MIN_VALIDITY_MS)).toEqual({
      action: "use",
      token: ACCESS,
    });
    expect(
      decideTurnCredential({
        stored: { kind: "legacy", token: SETUP_TOKEN },
        now: NOW,
        refreshing: false,
        remoteControlActive: false,
      })
    ).toEqual({ action: "use", token: SETUP_TOKEN });
  });

  test("near expiry exactly one caller refreshes; the others keep or wait", () => {
    // Nobody refreshing: this caller becomes the refresher.
    expect(decide(30 * 60 * 1000)).toEqual({ action: "refresh" });
    // Someone already is: the current token while it has a few minutes.
    expect(decide(30 * 60 * 1000, { refreshing: true })).toEqual({
      action: "use",
      token: ACCESS,
    });
    expect(decide(ACCESS_FLOOR_MS - 1, { refreshing: true })).toEqual({
      action: "wait",
    });
    // Even an expired token is refreshed (the refresh token still works).
    expect(decide(-HOUR)).toEqual({ action: "refresh" });
  });

  test("while Remote Control runs, its CLI refreshes and nobody else does", () => {
    expect(decide(20 * 60 * 1000, { remoteControlActive: true })).toEqual({
      action: "use",
      token: ACCESS,
    });
    expect(decide(60 * 1000, { remoteControlActive: true })).toEqual({
      action: "wait",
    });
  });

  test("a login without a refresh token can only expire", () => {
    const stored = parseStoredClaude(login(60 * 1000, { refreshToken: "" }));
    if (!stored) {
      throw new Error("unparsed");
    }
    expect(
      decideTurnCredential({
        stored,
        now: NOW,
        refreshing: false,
        remoteControlActive: false,
      })
    ).toEqual({ action: "expired" });
  });

  test("the refresher's file forces a refresh and only a rotation counts", () => {
    const forced = JSON.parse(forcedRefreshFile(login(HOUR)));
    expect(forced.claudeAiOauth).toMatchObject({
      accessToken: ACCESS,
      refreshToken: REFRESH,
      expiresAt: 1,
    });
    const rotated = JSON.stringify({
      claudeAiOauth: {
        ...JSON.parse(login(8 * HOUR)),
        accessToken: "sk-ant-oat01-newDDDDDDDDDDDDDDDDDDDDDDDD",
        refreshToken: "sk-ant-ort01-newEEEEEEEEEEEEEEEEEEEEEEEE",
      },
    });
    expect(refreshedLogin(login(HOUR), rotated, NOW)?.accessToken).toBe(
      "sk-ant-oat01-newDDDDDDDDDDDDDDDDDDDDDDDD"
    );
    // The CLI didn't refresh (same token, or still the forced expiry).
    expect(
      refreshedLogin(login(HOUR), JSON.stringify(forced), NOW)
    ).toBeUndefined();
    expect(
      refreshedLogin(
        login(HOUR),
        JSON.stringify({ claudeAiOauth: JSON.parse(login(8 * HOUR)) }),
        NOW
      )
    ).toBeUndefined();
    expect(refreshedLogin(login(HOUR), "", NOW)).toBeUndefined();
  });

  test("the refresh runs the CLI with no token variables, in its own dir", () => {
    const cmd = claudeRefreshCommand();
    expect(cmd[cmd.indexOf("CLAUDE_CODE_OAUTH_TOKEN") - 1]).toBe("-u");
    expect(cmd).toContain("-p");
    expect(claudeRefreshEnv("/tmp/x")).toMatchObject({
      HOME: "/tmp/x",
      CLAUDE_CONFIG_DIR: "/tmp/x",
    });
    expect(claudeRefreshEnv("/tmp/x").CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
  });
});
