/**
 * `/connection/*` for token harnesses (Claude, GitHub Copilot, Cursor): the
 * user's one static token lives encrypted in their `UserVault` (provider =
 * harness id) and is handed to a fresh `TaskRunner` container per run.
 */
import { parseStoredClaude } from "./claude-credential.ts";
import type { Env } from "./env.ts";
import { deleteLegacyClaudeHome } from "./legacy-home.ts";
import { notLoggedIn, probeError, probeResult, timedOut } from "./probe.ts";
import { logWarning } from "./redact.ts";
import type { ProbeRun } from "./runner.ts";
import { runnerName } from "./runner.ts";
import { checkGitHubToken } from "./token-probe.ts";
import { normalizeToken } from "./tokens.ts";
import type {
  Account,
  ConnectionTest,
  Owner,
  Result,
  TokenConnect,
  TokenHarnessId,
} from "./types.ts";
import { errorMessage, fail, ok, userKey } from "./types.ts";

const vaultOf = (env: Env, owner: Owner) => env.VAULT.getByName(userKey(owner));

const mergeAccounts = (
  ...accounts: (Account | undefined)[]
): Account | undefined => {
  const merged: Account = {};
  for (const account of accounts) {
    merged.email ??= account?.email;
    merged.label ??= account?.label;
    merged.plan ??= account?.plan;
  }
  const hasAny = Boolean(merged.email ?? merged.label ?? merged.plan);
  return hasAny ? merged : undefined;
};

/** One run in a fresh container; failures to even start are `internal`. */
const runProbe = async (
  env: Env,
  harnessId: TokenHarnessId,
  token: string,
  known?: Account
): Promise<{ test: ConnectionTest; account?: Account }> => {
  const started = Date.now();
  const elapsed = (): number => Date.now() - started;
  let run: ProbeRun;
  try {
    run = await env.RUNNER.getByName(runnerName(harnessId)).probe(
      harnessId,
      token
    );
  } catch (error) {
    logWarning(`${harnessId} probe failed:`, errorMessage(error));
    return {
      test: {
        ok: false,
        durationMs: elapsed(),
        error: probeError("internal"),
      },
    };
  }
  const account = mergeAccounts(known, run.account);
  const test =
    run.outcome === "timeout"
      ? timedOut(elapsed(), account)
      : probeResult(run.outcome, elapsed(), account, token);
  return { test, account };
};

/** `POST /connection/test`: the stored token, a fresh container, one prompt. */
export const testConnection = async (
  env: Env,
  owner: Owner,
  harnessId: TokenHarnessId
): Promise<ConnectionTest> => {
  const vault = vaultOf(env, owner);
  const stored = await vault.readCredential(owner, harnessId);
  if (!stored) {
    return notLoggedIn(0);
  }
  const { account } = await vault.connection(harnessId);
  // A full Claude login: probe with its access token (never the refresh
  // token; an expired one shows up as a failing test).
  const parsed =
    harnessId === "claude-code"
      ? parseStoredClaude(stored.plaintext)
      : undefined;
  if (harnessId === "claude-code" && !parsed) {
    // An API key (refused since subscriptions-only) or junk: never sent.
    return {
      ok: false,
      durationMs: 0,
      account,
      error: probeError(
        "invalid_token",
        "The stored Claude credential isn't a subscription login."
      ),
    };
  }
  const token = parsed?.kind === "full" ? parsed.accessToken : stored.plaintext;
  const { test } = await runProbe(env, harnessId, token, account);
  return test;
};

/** Stores a validated token (and drops what an older login left behind). */
export const storeToken = async (
  env: Env,
  owner: Owner,
  harnessId: TokenHarnessId,
  token: string,
  account?: Account
): Promise<void> => {
  await vaultOf(env, owner).storeCredential(owner, harnessId, token, {
    account: account ?? {},
  });
  if (harnessId === "claude-code") {
    await deleteLegacyClaudeHome(env, owner);
  }
};

/** The plan's limit proves the token itself works: keep it. */
const isUsable = (test: ConnectionTest): boolean =>
  test.ok || test.error?.code === "rate_limited";

/**
 * `POST /connection/token`: checks the token's shape, validates it with a
 * real prompt, stores it only if that works. A rejected token is a result
 * (`connected: false` + the test's error), not an HTTP error.
 */
export const connectWithToken = async (
  env: Env,
  owner: Owner,
  harnessId: TokenHarnessId,
  rawToken: string
): Promise<Result<TokenConnect>> => {
  // Same rules for every identity: subscription tokens only (tokens.ts).
  const checked = normalizeToken(harnessId, rawToken);
  if (!checked.ok) {
    return fail(400, "invalid_token", checked.message);
  }
  const { token } = checked;
  let known: Account | undefined;
  if (harnessId === "github-copilot") {
    const github = await checkGitHubToken(token);
    if (github.kind === "invalid") {
      return ok({
        connected: false,
        test: {
          ok: false,
          durationMs: 0,
          error: probeError("invalid_token", "GitHub: Bad credentials"),
        },
      });
    }
    known = github.kind === "ok" ? github.account : undefined;
  }
  const { test, account } = await runProbe(env, harnessId, token, known);
  if (!isUsable(test)) {
    return ok({ connected: false, test });
  }
  await storeToken(env, owner, harnessId, token, account);
  return ok({ connected: true, account, test });
};
