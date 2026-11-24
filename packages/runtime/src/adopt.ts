/**
 * `POST /connection/adopt`: moves one member's stored harness credential
 * into the workspace identity (vault `${org}:workspace`), the one
 * connection every run in the workspace uses. Convex's one-off migration
 * calls it once per (workspace, harness) for the member whose connection
 * won.
 *
 * The vault's AAD binds the owner, so the credential is decrypted from the
 * member's vault and sealed again under the workspace identity; then the
 * source is deleted (Claude refresh tokens rotate: two copies of one login
 * would kill each other). Idempotent: nothing left at the source while the
 * workspace holds the credential = `adopted: false`. The workspace's
 * account metadata records `sourceUserId` (who it was adopted from), so a
 * re-run can tell its own adoption from an unrelated connection; a later
 * connect replaces the metadata and clears it. Overwrites whatever
 * the workspace held for that harness.
 */
import { parseStoredClaude } from "./claude-credential.ts";
import { probeError } from "./probe.ts";
import type {
  Account,
  Adopted,
  AdoptedKind,
  ApiError,
  Owner,
  Result,
  TokenHarnessId,
  VaultProvider,
} from "./types.ts";
import {
  fail,
  isTokenHarnessId,
  ok,
  REMOTE_CONTROL_PROVIDER,
  WORKSPACE_USER_ID,
} from "./types.ts";

const MAX_USER_ID_LENGTH = 256;
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/u;
/** A credential that changes while it moves is copied again, this often. */
const MAX_ATTEMPTS = 3;

/** The `UserVault` methods adopting needs (a DO stub, or a fake in tests). */
export interface AdoptVault {
  claudeLoginBusy: () => Promise<boolean>;
  connection: (
    provider: VaultProvider
  ) => Promise<{ account?: Account; connected: boolean }>;
  deleteCredential: (provider: VaultProvider) => Promise<void>;
  deleteCredentialIf: (
    provider: VaultProvider,
    credId: string
  ) => Promise<boolean>;
  readCredential: (
    owner: Owner,
    provider: VaultProvider
  ) => Promise<{ credId: string; plaintext: string } | undefined>;
  storeCredential: (
    owner: Owner,
    provider: VaultProvider,
    plaintext: string,
    identity: { account: Account }
  ) => Promise<void>;
}

export interface AdoptRequest {
  fromUserId: string;
  harnessId: TokenHarnessId;
  organizationId: string;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

const isId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_USER_ID_LENGTH &&
  !CONTROL_CHARS.test(value);

/**
 * `{ organizationId, userId: "workspace", fromUserId, harnessId }`. Only
 * the workspace identity adopts, never from itself; `codex` is parked.
 */
export const parseAdoptBody = (json: unknown): Parsed<AdoptRequest> => {
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return { ok: false, message: "Body must be a JSON object." };
  }
  const { organizationId, userId, fromUserId, harnessId } = json as Record<
    string,
    unknown
  >;
  if (!isId(organizationId)) {
    return { ok: false, message: "Invalid organizationId." };
  }
  if (userId !== WORKSPACE_USER_ID) {
    return {
      ok: false,
      message: `Only the workspace identity ("${WORKSPACE_USER_ID}") adopts a connection.`,
    };
  }
  if (!isId(fromUserId) || fromUserId === WORKSPACE_USER_ID) {
    return { ok: false, message: "Invalid fromUserId." };
  }
  if (typeof harnessId !== "string" || !isTokenHarnessId(harnessId)) {
    return { ok: false, message: "Unknown or parked harnessId." };
  }
  return { ok: true, value: { organizationId, fromUserId, harnessId } };
};

interface Stored {
  account?: Account;
  credId: string;
  plaintext: string;
}

export interface AdoptPick {
  account: Account;
  credId: string;
  kind: AdoptedKind;
  plaintext: string;
  provider: VaultProvider;
}

/**
 * Which source credential moves. Claude: the main entry when it is a full
 * login; else the older separate Remote Control login (a full login) over
 * a setup-token; else the setup-token. API keys and junk never move.
 */
export const pickAdoptSource = (
  harnessId: TokenHarnessId,
  main: Stored | undefined,
  older: Stored | undefined
): AdoptPick | ApiError | undefined => {
  if (harnessId !== "claude-code") {
    return main
      ? {
          provider: harnessId,
          credId: main.credId,
          plaintext: main.plaintext,
          account: main.account ?? {},
          kind: "token",
        }
      : undefined;
  }
  const parsed = main ? parseStoredClaude(main.plaintext) : undefined;
  if (main && parsed?.kind === "full") {
    return {
      provider: harnessId,
      credId: main.credId,
      plaintext: main.plaintext,
      account: { ...main.account, credentialKind: "full" },
      kind: "full",
    };
  }
  if (older && parseStoredClaude(older.plaintext)?.kind === "full") {
    return {
      provider: REMOTE_CONTROL_PROVIDER,
      credId: older.credId,
      plaintext: older.plaintext,
      account: { ...main?.account, ...older.account, credentialKind: "full" },
      kind: "full",
    };
  }
  if (main && parsed?.kind === "legacy") {
    const { credentialKind: _kind, ...account } = main.account ?? {};
    return {
      provider: harnessId,
      credId: main.credId,
      plaintext: main.plaintext,
      account,
      kind: "legacy",
    };
  }
  if (main ?? older) {
    return probeError(
      "invalid_token",
      "The stored Claude credential isn't a subscription login."
    );
  }
};

const withoutSource = (account: Account): Account => {
  const { sourceUserId: _source, ...rest } = account;
  return rest;
};

/** A stored workspace account as `{ account?, sourceUserId? }` of a response. */
const withSource = (
  account: Account | undefined
): Pick<Adopted, "account" | "sourceUserId"> => {
  if (!account) {
    return {};
  }
  const { sourceUserId, ...rest } = account;
  return sourceUserId ? { account: rest, sourceUserId } : { account: rest };
};

const kindOf = (harnessId: TokenHarnessId, account?: Account): AdoptedKind => {
  if (harnessId !== "claude-code") {
    return "token";
  }
  return account?.credentialKind === "full" ? "full" : "legacy";
};

const readStored = async (
  vault: AdoptVault,
  owner: Owner,
  provider: VaultProvider
): Promise<Stored | undefined> => {
  const stored = await vault.readCredential(owner, provider);
  if (!stored) {
    return;
  }
  const { account } = await vault.connection(provider);
  return { ...stored, ...(account ? { account } : {}) };
};

/** One copy: read the source, seal it for the workspace, delete the source. */
const adoptOnce = async (
  source: AdoptVault,
  target: AdoptVault,
  request: AdoptRequest
): Promise<Result<Adopted> | "changed"> => {
  const { harnessId, organizationId } = request;
  const from: Owner = { organizationId, userId: request.fromUserId };
  const to: Owner = { organizationId, userId: WORKSPACE_USER_ID };
  const claude = harnessId === "claude-code";
  if (claude && (await source.claudeLoginBusy())) {
    return fail(
      409,
      "busy",
      "That Claude login is being refreshed or is in Remote Control. Try again in a few minutes."
    );
  }
  const main = await readStored(source, from, harnessId);
  const older = claude
    ? await readStored(source, from, REMOTE_CONTROL_PROVIDER)
    : undefined;
  const pick = pickAdoptSource(harnessId, main, older);
  if (pick === undefined) {
    const existing = await target.connection(harnessId);
    return existing.connected
      ? ok({
          adopted: false,
          kind: kindOf(harnessId, existing.account),
          ...withSource(existing.account),
        })
      : fail(
          404,
          "not_found",
          "Nothing to adopt: that member has no credential."
        );
  }
  if (!("provider" in pick)) {
    return { ok: false, status: 409, error: pick };
  }
  await target.storeCredential(to, harnessId, pick.plaintext, {
    account: {
      ...withoutSource(pick.account),
      sourceUserId: request.fromUserId,
    },
  });
  if (!(await source.deleteCredentialIf(pick.provider, pick.credId))) {
    return "changed"; // Refreshed or replaced meanwhile: copy the new one.
  }
  if (claude) {
    // One Claude login: the member's other Claude entry goes too.
    await source.deleteCredential(
      pick.provider === harnessId ? REMOTE_CONTROL_PROVIDER : harnessId
    );
  }
  return ok({
    adopted: true,
    sourceUserId: request.fromUserId,
    account: withoutSource(pick.account),
    kind: pick.kind,
  });
};

export const adoptConnection = async (
  source: AdoptVault,
  target: AdoptVault,
  request: AdoptRequest,
  attempt = 1
): Promise<Result<Adopted>> => {
  const result = await adoptOnce(source, target, request);
  if (result !== "changed") {
    return result;
  }
  if (attempt >= MAX_ATTEMPTS) {
    return fail(
      409,
      "busy",
      "The credential kept changing while it was moved. Try again."
    );
  }
  return adoptConnection(source, target, request, attempt + 1);
};
