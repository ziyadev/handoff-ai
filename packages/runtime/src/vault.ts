/**
 * `UserVault` Durable Object, one per `${organizationId}:${userId}`.
 * Holds the encrypted Codex `auth.json` (+ account metadata) and the
 * "one active login per user + harness" lock. Never returns plaintext over
 * HTTP; it is decrypted only inside the runtime to restore a run (the Codex
 * connection test, later agent runs).
 */
import { DurableObject } from "cloudflare:workers";
import type { StoredClaude } from "./claude-credential.ts";
import {
  decideTurnCredential,
  parseStoredClaude,
  REFRESH_LOCK_MS,
} from "./claude-credential.ts";
import type { EncryptedRecord } from "./crypto.ts";
import {
  decryptRecord,
  encryptRecord,
  fingerprint,
  importKek,
} from "./crypto.ts";
import type { Env } from "./env.ts";
import type { Account, Owner, VaultProvider } from "./types.ts";
import { RC_LEASE_KEY, REMOTE_CONTROL_PROVIDER } from "./types.ts";

const CLAUDE = "claude-code";

/** What a worker turn gets (`beginClaudeTurn`); never a refresh token. */
export type ClaudeTurnLease =
  | { action: "use"; token: string }
  | { action: "wait" }
  | { action: "expired" }
  | { action: "none" }
  | {
      action: "refresh";
      credId: string;
      lockId: string;
      /** The full login: only the refresher's container ever sees it. */
      plaintext: string;
    };

/** The full claude.ai login Remote Control runs under, and where it lives. */
export interface RemoteControlLogin {
  credId: string;
  plaintext: string;
  provider: VaultProvider;
}

interface CredentialRow extends Record<string, SqlStorageValue> {
  account: string;
  fingerprint: string;
}

interface SealedRow extends Record<string, SqlStorageValue> {
  ciphertext: string;
  created_at: number;
  cred_id: string;
  iv: string;
  kek_version: number;
  wrapped_dek: string;
}

export interface Identity {
  account: Account;
  accountId?: string;
}

export interface StoredCredential {
  credId: string;
  plaintext: string;
}

interface Sealed {
  account: Account;
  credId: string;
  fingerprint: string;
  record: EncryptedRecord;
}

export interface Connection {
  account?: Account;
  connected: boolean;
}

export class UserVault extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS logins (
        harness_id TEXT PRIMARY KEY,
        attempt_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS claude_refresh (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        lock_id TEXT NOT NULL,
        until INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS credentials (
        provider TEXT PRIMARY KEY,
        cred_id TEXT NOT NULL,
        kek_version INTEGER NOT NULL,
        iv TEXT NOT NULL,
        wrapped_dek TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        fingerprint TEXT NOT NULL,
        account TEXT NOT NULL
      );
    `);
  }

  /**
   * Takes a per-user lock (a harness login, the Remote Control login, or a
   * running Remote Control lease); false = another holder has it.
   */
  acquireLogin(harnessId: string, attemptId: string, expiresAt: number) {
    const [holder] = this.ctx.storage.sql
      .exec<{ attempt_id: string; expires_at: number }>(
        "SELECT attempt_id, expires_at FROM logins WHERE harness_id = ?",
        harnessId
      )
      .toArray();
    const busy =
      holder !== undefined &&
      holder.attempt_id !== attemptId &&
      holder.expires_at > Date.now();
    if (busy) {
      return false;
    }
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO logins (harness_id, attempt_id, expires_at) VALUES (?, ?, ?)",
      harnessId,
      attemptId,
      expiresAt
    );
    return true;
  }

  releaseLogin(harnessId: string, attemptId: string): void {
    this.ctx.storage.sql.exec(
      "DELETE FROM logins WHERE harness_id = ? AND attempt_id = ?",
      harnessId,
      attemptId
    );
  }

  /** Encrypts and stores a credential blob (Codex `auth.json`). */
  async storeCredential(
    owner: Owner,
    provider: VaultProvider,
    plaintext: string,
    identity: Identity
  ): Promise<void> {
    const sealed = await this.seal(owner, provider, plaintext, identity);
    this.write(provider, sealed);
  }

  /**
   * Decrypts a credential for a run inside the runtime (Codex probe). Only
   * Durable Object RPC reaches this; never return it over HTTP.
   */
  async readCredential(
    owner: Owner,
    provider: VaultProvider
  ): Promise<StoredCredential | undefined> {
    const [row] = this.ctx.storage.sql
      .exec<SealedRow>(
        `SELECT cred_id, kek_version, iv, wrapped_dek, ciphertext, created_at
          FROM credentials WHERE provider = ?`,
        provider
      )
      .toArray();
    if (!row) {
      return;
    }
    const kek = await importKek(this.env.CRED_KEY);
    const plaintext = await decryptRecord(
      kek,
      {
        kekVersion: row.kek_version,
        iv: row.iv,
        wrappedDek: row.wrapped_dek,
        ciphertext: row.ciphertext,
        createdAt: row.created_at,
      },
      {
        orgId: owner.organizationId,
        userId: owner.userId,
        provider,
        credId: row.cred_id,
      }
    );
    return { credId: row.cred_id, plaintext };
  }

  /**
   * Writes back a credential a run may have refreshed (refresh tokens
   * rotate). Compare-and-swap on `credId`: if a new login replaced the
   * record meanwhile, keep the new one. Returns whether it was written.
   */
  async replaceCredential(
    owner: Owner,
    provider: VaultProvider,
    expectedCredId: string,
    plaintext: string,
    identity: Identity
  ): Promise<boolean> {
    const sealed = await this.seal(owner, provider, plaintext, identity);
    if (this.currentCredId(provider) !== expectedCredId) {
      return false;
    }
    this.write(provider, this.keepSource(provider, sealed));
    return true;
  }

  /**
   * `replaceCredential` that returns the new record id (undefined when a
   * newer login or a disconnect replaced the expected one), so a caller
   * writing back repeatedly can keep its compare-and-swap going.
   */
  async swapCredential(
    owner: Owner,
    provider: VaultProvider,
    expectedCredId: string,
    plaintext: string,
    identity: Identity
  ): Promise<string | undefined> {
    const sealed = await this.seal(owner, provider, plaintext, identity);
    if (this.currentCredId(provider) !== expectedCredId) {
      return;
    }
    this.write(provider, this.keepSource(provider, sealed));
    return sealed.credId;
  }

  /**
   * The Claude credential for one worker turn (see claude-credential.ts):
   * the current access token, or (to exactly one caller at a time, and
   * never while Remote Control holds the user's lease) the full login to
   * refresh, under a lock finished by `finishClaudeRefresh`.
   */
  async beginClaudeTurn(owner: Owner): Promise<ClaudeTurnLease> {
    const stored = await this.readCredential(owner, CLAUDE);
    const parsed = stored ? parseStoredClaude(stored.plaintext) : undefined;
    if (!(stored && parsed)) {
      return { action: "none" };
    }
    // Synchronous from here: the lock check and take can't interleave.
    const now = Date.now();
    const decision = decideTurnCredential({
      stored: parsed,
      now,
      refreshing: this.refreshLockUntil() > now,
      remoteControlActive: this.remoteControlLeaseUntil() > now,
    });
    if (decision.action !== "refresh") {
      return decision;
    }
    const lockId = crypto.randomUUID();
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO claude_refresh (id, lock_id, until) VALUES (1, ?, ?)",
      lockId,
      now + REFRESH_LOCK_MS
    );
    return {
      action: "refresh",
      credId: stored.credId,
      lockId,
      plaintext: stored.plaintext,
    };
  }

  /**
   * Ends a refresh: the rotated login (if any) replaces the record it came
   * from (compare-and-swap: a new login or a disconnect meanwhile wins),
   * and the lock goes. Returns whether the login was written.
   */
  async finishClaudeRefresh(
    owner: Owner,
    refresh: { credId: string; lockId: string },
    rotated?: { account: Account; plaintext: string }
  ): Promise<boolean> {
    const sealed = rotated
      ? await this.seal(owner, CLAUDE, rotated.plaintext, {
          account: rotated.account,
        })
      : undefined;
    const holds = this.refreshLockId() === refresh.lockId;
    // Written even if the lock lapsed: the CLI already rotated the refresh
    // token, so the record it came from is dead without this write.
    const written =
      sealed !== undefined && this.currentCredId(CLAUDE) === refresh.credId;
    if (written) {
      this.write(CLAUDE, this.keepSource(CLAUDE, sealed));
    }
    if (holds) {
      this.ctx.storage.sql.exec("DELETE FROM claude_refresh WHERE id = 1");
    }
    return written;
  }

  /** The Claude login is dead: Settings shows "reconnect". */
  markClaudeNeedsReconnect(): void {
    const { account } = this.connection(CLAUDE);
    if (!account || account.needsReconnect) {
      return;
    }
    this.ctx.storage.sql.exec(
      "UPDATE credentials SET account = ? WHERE provider = ?",
      JSON.stringify({ ...account, needsReconnect: true }),
      CLAUDE
    );
  }

  /**
   * The full claude.ai login for Remote Control: the user's Claude
   * credential when it is one, else a login from the earlier separate
   * Remote Control sign-in. Undefined = only a setup-token (reconnect).
   */
  async remoteControlLogin(
    owner: Owner
  ): Promise<RemoteControlLogin | undefined> {
    const main = await this.readCredential(owner, CLAUDE);
    const parsed: StoredClaude | undefined = main
      ? parseStoredClaude(main.plaintext)
      : undefined;
    if (main && parsed?.kind === "full") {
      return { ...main, provider: CLAUDE };
    }
    const older = await this.readCredential(owner, REMOTE_CONTROL_PROVIDER);
    return older ? { ...older, provider: REMOTE_CONTROL_PROVIDER } : undefined;
  }

  /** Whether a full login exists (metadata only, no decryption). */
  hasRemoteControlLogin(): boolean {
    const main = this.connection(CLAUDE);
    return (
      (main.connected && main.account?.credentialKind === "full") ||
      this.connection(REMOTE_CONTROL_PROVIDER).connected
    );
  }

  /**
   * Takes the user's Remote Control lease (one run at a time), refused
   * while a central refresh is rotating the login (the run would start on
   * a refresh token about to die).
   */
  acquireRemoteControlLease(
    sessionId: string,
    until: number
  ): "ok" | "busy" | "refreshing" {
    if (this.refreshLockUntil() > Date.now()) {
      return "refreshing";
    }
    return this.acquireLogin(RC_LEASE_KEY, sessionId, until) ? "ok" : "busy";
  }

  private refreshLockUntil(): number {
    const [row] = this.ctx.storage.sql
      .exec<{ until: number }>("SELECT until FROM claude_refresh WHERE id = 1")
      .toArray();
    return row?.until ?? 0;
  }

  private refreshLockId(): string | undefined {
    const [row] = this.ctx.storage.sql
      .exec<{ lock_id: string }>(
        "SELECT lock_id FROM claude_refresh WHERE id = 1"
      )
      .toArray();
    return row?.lock_id;
  }

  private remoteControlLeaseUntil(): number {
    const [row] = this.ctx.storage.sql
      .exec<{ expires_at: number }>(
        "SELECT expires_at FROM logins WHERE harness_id = ?",
        RC_LEASE_KEY
      )
      .toArray();
    return row?.expires_at ?? 0;
  }

  connection(provider: VaultProvider): Connection {
    const [row] = this.ctx.storage.sql
      .exec<CredentialRow>(
        "SELECT account, fingerprint FROM credentials WHERE provider = ?",
        provider
      )
      .toArray();
    if (!row) {
      return { connected: false };
    }
    return { connected: true, account: JSON.parse(row.account) as Account };
  }

  deleteCredential(provider: VaultProvider): void {
    this.ctx.storage.sql.exec(
      "DELETE FROM credentials WHERE provider = ?",
      provider
    );
  }

  /**
   * Deletes a credential only while it is still record `credId` (a refresh
   * or a new login meanwhile keeps it). Returns whether it was deleted.
   * Synchronous, so the check and the delete can't interleave.
   */
  deleteCredentialIf(provider: VaultProvider, credId: string): boolean {
    if (this.currentCredId(provider) !== credId) {
      return false;
    }
    this.deleteCredential(provider);
    return true;
  }

  /**
   * Someone may rotate the Claude login right now: a central refresh holds
   * the lock, or a Remote Control run (its CLI refreshes) holds the lease.
   * `POST /connection/adopt` waits for neither; it refuses and is retried.
   */
  claudeLoginBusy(): boolean {
    const now = Date.now();
    return (
      this.refreshLockUntil() > now || this.remoteControlLeaseUntil() > now
    );
  }

  /**
   * A rotated copy of the same login keeps who it was adopted from
   * (`Account.sourceUserId`); only a new connect clears it.
   */
  private keepSource(provider: VaultProvider, sealed: Sealed): Sealed {
    const sourceUserId = this.connection(provider).account?.sourceUserId;
    return sourceUserId
      ? { ...sealed, account: { ...sealed.account, sourceUserId } }
      : sealed;
  }

  private currentCredId(provider: VaultProvider): string | undefined {
    const [row] = this.ctx.storage.sql
      .exec<{ cred_id: string }>(
        "SELECT cred_id FROM credentials WHERE provider = ?",
        provider
      )
      .toArray();
    return row?.cred_id;
  }

  private async seal(
    owner: Owner,
    provider: VaultProvider,
    plaintext: string,
    identity: Identity
  ): Promise<Sealed> {
    const credId = crypto.randomUUID();
    const kek = await importKek(this.env.CRED_KEY);
    const record = await encryptRecord(kek, plaintext, {
      orgId: owner.organizationId,
      userId: owner.userId,
      provider,
      credId,
    });
    const print = await fingerprint(identity.accountId ?? credId);
    return { credId, record, fingerprint: print, account: identity.account };
  }

  /** Synchronous (no await), so a compare-and-swap check stays atomic. */
  private write(provider: VaultProvider, sealed: Sealed): void {
    const { credId, record } = sealed;
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO credentials
        (provider, cred_id, kek_version, iv, wrapped_dek, ciphertext, created_at, fingerprint, account)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      provider,
      credId,
      record.kekVersion,
      record.iv,
      record.wrappedDek,
      record.ciphertext,
      record.createdAt,
      sealed.fingerprint,
      JSON.stringify(sealed.account)
    );
  }
}
