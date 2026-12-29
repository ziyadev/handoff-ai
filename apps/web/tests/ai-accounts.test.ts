import { describe, expect, test } from "bun:test";
import {
  ACCOUNT_HARNESS_IDS,
  AI_ACCOUNTS,
  mergeAccountState,
} from "../src/lib/ai-accounts.ts";

// Settings > AI accounts: one status per account, from the computer's own
// login (agents) and Handoff's sign-in (the orchestrator).

const signedIn = { signedIn: true, kind: "oauth" as const };
const signedOut = { signedIn: false, kind: null };

describe("one status per AI account", () => {
  test("both: signed in, with the account, ready for Handoff", () => {
    const state = mergeAccountState(
      "anthropic",
      { account: "sam@example.com", broken: false },
      { ...signedIn, fromComputer: true }
    );
    expect(state).toMatchObject({
      status: "signed-in",
      label: "Signed in",
      account: "sam@example.com",
      action: "sign-out",
      handoffReady: true,
    });
    expect(state.note).toBeUndefined();
  });

  test("the computer's login only: agents use it, Sign in for Handoff", () => {
    const state = mergeAccountState(
      "github-copilot",
      { account: "octocat", broken: false },
      signedOut
    );
    expect(state).toMatchObject({
      status: "agents-only",
      action: "sign-in",
      handoffReady: false,
    });
    expect(state.note).toContain("GitHub sign-in");
  });

  test("Handoff's sign-in only: Handoff thinks with it, one line for agents", () => {
    const state = mergeAccountState("openai-codex", null, signedIn);
    expect(state).toMatchObject({
      status: "handoff-only",
      action: "sign-out",
      handoffReady: true,
    });
    expect(state.note).toContain("codex login");
  });

  test("neither: not signed in, Sign in", () => {
    expect(mergeAccountState("anthropic", null, signedOut)).toMatchObject({
      status: "signed-out",
      label: "Not signed in",
      action: "sign-in",
      handoffReady: false,
    });
  });

  test("a login that stopped working asks to sign in again", () => {
    expect(
      mergeAccountState("anthropic", { broken: true }, signedOut)
    ).toMatchObject({ status: "expired", action: "sign-in" });
    expect(
      mergeAccountState("google-antigravity", null, {
        signedIn: false,
        problem: "Sign in again",
      })
    ).toMatchObject({ status: "expired" });
  });

  test("signed out of the computer's login here: not signed in, not expired", () => {
    expect(
      mergeAccountState(
        "anthropic",
        { account: "sam@example.com", broken: true },
        { signedIn: false, computerOff: true }
      )
    ).toMatchObject({ status: "signed-out", action: "sign-in" });
  });

  test("the runtime not answering: the computer's login decides", () => {
    expect(
      mergeAccountState("anthropic", { broken: false }, undefined).status
    ).toBe("signed-in");
    expect(mergeAccountState("anthropic", null, undefined).status).toBe(
      "signed-out"
    );
  });

  test("each provider and harness is listed once", () => {
    const providers = AI_ACCOUNTS.map((account) => account.providerId);
    expect(new Set(providers).size).toBe(providers.length);
    expect(ACCOUNT_HARNESS_IDS.size).toBe(AI_ACCOUNTS.length);
  });
});
