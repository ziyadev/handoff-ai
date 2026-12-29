import { describe, expect, test } from "bun:test";
import {
  ACCOUNT_HARNESS_IDS,
  AI_ACCOUNTS,
  accountState,
} from "../src/lib/ai-accounts.ts";

// Settings > AI accounts: one sign-in per account, one status, one button.

describe("one status per AI account", () => {
  test("signed in: agents and Handoff use it", () => {
    expect(
      accountState({ signedIn: true, kind: "oauth" }, "sam@example.com")
    ).toEqual({
      status: "signed-in",
      label: "Signed in",
      tone: "green",
      action: "sign-out",
      actionLabel: "Sign out",
      handoffReady: true,
      account: "sam@example.com",
    });
  });

  test("not signed in: Sign in", () => {
    expect(accountState({ signedIn: false, kind: null })).toMatchObject({
      status: "signed-out",
      action: "sign-in",
      actionLabel: "Sign in",
      handoffReady: false,
    });
  });

  test("expired, or a Google CLI agents can't use: Sign in again", () => {
    for (const side of [
      { signedIn: false, expired: true },
      { signedIn: false, problem: "Sign in again here." },
    ]) {
      expect(accountState(side, "sam@example.com")).toMatchObject({
        status: "expired",
        label: "Needs sign-in",
        action: "sign-in",
        actionLabel: "Sign in again",
        handoffReady: false,
      });
    }
  });

  test("while the local runtime hasn't answered: checking, nothing to press yet", () => {
    expect(accountState(undefined)).toMatchObject({
      status: "checking",
      handoffReady: false,
    });
  });
});

describe("the accounts", () => {
  test("each account once, each with its agents' harness", () => {
    const ids = AI_ACCOUNTS.map((account) => account.providerId);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ACCOUNT_HARNESS_IDS].sort()).toEqual(
      [
        "antigravity",
        "claude-code",
        "codex",
        "gemini-cli",
        "github-copilot",
      ].sort()
    );
  });
});
