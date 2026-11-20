/**
 * Codex `POST /connection/test`: restore the user's `auth.json` from
 * `UserVault` into a fresh container, run `codex exec` with a tiny prompt,
 * ALWAYS write the (possibly refreshed) `auth.json` back, destroy the
 * container. Refresh tokens rotate: losing the new one logs the user out.
 *
 * Runs in a `LoginSession` instance named `codexProbeName(owner)`, so there is
 * one probe container per user and probes are serialized there.
 */
import {
  AUTH_FILE,
  CODEX_ENV,
  CODEX_HOME,
  parseCodexAuth,
  readAuthJson,
} from "./codex.ts";
import { ensureStarted, runWithTimeout } from "./container.ts";
import {
  notLoggedIn,
  PROBE_PROMPT,
  PROBE_TIMEOUT_MS,
  parseCodexOutput,
  probeResult,
  timedOut,
} from "./probe.ts";
import { logWarning } from "./redact.ts";
import type { ConnectionTest, Owner } from "./types.ts";
import { errorMessage, userKey } from "./types.ts";
import type { UserVault } from "./vault.ts";

const RESTORE_TIMEOUT_MS = 15_000;
const WORKDIR = "/tmp";

/** `LoginSession` name of a user's Codex probe (never a Convex attempt id). */
export const codexProbeName = (owner: Owner): string =>
  `probe:codex:${userKey(owner)}`;

/**
 * Non-interactive, read-only, outside a git repo, nothing saved to disk.
 * The CLI keeps its default model for the plan; low reasoning keeps it fast.
 */
const PROBE_CMD = [
  "codex",
  "-c",
  'cli_auth_credentials_store="file"',
  "-c",
  'model_reasoning_effort="low"',
  "exec",
  "--skip-git-repo-check",
  "--ephemeral",
  "--sandbox",
  "read-only",
  "--json",
  "--color",
  "never",
  PROBE_PROMPT,
];

const textStream = (text: string): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });

/** Writes `auth.json` (mode 0600) into the container's `CODEX_HOME`. */
const restoreAuth = async (
  container: Container,
  authJson: string
): Promise<void> => {
  const result = await runWithTimeout(
    container,
    ["sh", "-c", `umask 077 && mkdir -p ${CODEX_HOME} && cat > ${AUTH_FILE}`],
    {
      env: CODEX_ENV,
      stdin: textStream(authJson),
      timeoutMs: RESTORE_TIMEOUT_MS,
    }
  );
  if (result.timedOut || result.exitCode !== 0) {
    throw new Error("Could not restore auth.json.");
  }
};

type VaultStub = DurableObjectStub<UserVault>;

/** Saves the container's current `auth.json` back into the vault. */
const writeBack = async (
  container: Container,
  vault: VaultStub,
  owner: Owner,
  credId: string
): Promise<void> => {
  let authJson: string;
  let identity: ReturnType<typeof parseCodexAuth>;
  try {
    authJson = await readAuthJson(container);
    identity = parseCodexAuth(authJson);
  } catch (error) {
    // Gone or unreadable (e.g. the CLI logged out): keep the vault as is.
    logWarning("codex probe: no auth.json to write back:", errorMessage(error));
    return;
  }
  const current = await vault.connection("codex");
  const written = await vault.replaceCredential(
    owner,
    "codex",
    credId,
    authJson,
    {
      account: {
        email: identity.email ?? current.account?.email,
        plan: identity.plan ?? current.account?.plan,
      },
      accountId: identity.accountId,
    }
  );
  if (!written) {
    logWarning("codex probe: a newer login replaced auth.json; kept it.");
  }
};

export const probeCodex = async (
  container: Container,
  vault: VaultStub,
  owner: Owner
): Promise<ConnectionTest> => {
  const started = Date.now();
  const elapsed = (): number => Date.now() - started;
  const stored = await vault.readCredential(owner, "codex");
  if (!stored) {
    return notLoggedIn(elapsed());
  }
  const { account } = await vault.connection("codex");
  if (container.running) {
    await container.destroy(); // Always start from a clean container.
  }
  try {
    await ensureStarted(container);
    await restoreAuth(container, stored.plaintext);
    let run: Awaited<ReturnType<typeof runWithTimeout>>;
    try {
      run = await runWithTimeout(container, PROBE_CMD, {
        env: CODEX_ENV,
        cwd: WORKDIR,
        timeoutMs: PROBE_TIMEOUT_MS,
      });
    } finally {
      // Even after a failure or timeout: the CLI may have rotated tokens.
      await writeBack(container, vault, owner, stored.credId);
    }
    if (run.timedOut) {
      return timedOut(elapsed(), account);
    }
    return probeResult(
      parseCodexOutput(run.stdout, run.stderr, run.exitCode),
      elapsed(),
      account
    );
  } finally {
    await container
      .destroy()
      .catch((error: unknown) =>
        logWarning("codex probe teardown failed:", errorMessage(error))
      );
  }
};
