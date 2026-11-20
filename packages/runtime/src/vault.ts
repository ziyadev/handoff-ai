/**
 * `UserVault` Durable Object, one per `${organizationId}:${userId}`.
 * Holds the encrypted Codex `auth.json` (+ account metadata) and the
 * "one active login per user + harness" lock. Never returns plaintext over
 * HTTP; it is decrypted only inside the runtime to restore a run (the Codex
 * connection test, later agent runs).
 */
import { DurableObject } from "cloudflare:workers";
import type { EncryptedRecord } from "./crypto.ts";
import {
  decryptRecord,
  encryptRecord,
  fingerprint,
  importKek,
} from "./crypto.ts";
import type { Env } from "./env.ts";
import type { Account, HarnessId, Owner } from "./types.ts";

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

  /** Takes the per-user + harness login lock; false = another attempt holds it. */
  acquireLogin(harnessId: HarnessId, attemptId: string, expiresAt: number) {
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

  releaseLogin(harnessId: HarnessId, attemptId: string): void {
    this.ctx.storage.sql.exec(
      "DELETE FROM logins WHERE harness_id = ? AND attempt_id = ?",
      harnessId,
      attemptId
    );
  }

  /** Encrypts and stores a credential blob (Codex `auth.json`). */
  async storeCredential(
    owner: Owner,
    provider: HarnessId,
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
    provider: HarnessId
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
    provider: HarnessId,
    expectedCredId: string,
    plaintext: string,
    identity: Identity
  ): Promise<boolean> {
    const sealed = await this.seal(owner, provider, plaintext, identity);
    if (this.currentCredId(provider) !== expectedCredId) {
      return false;
    }
    this.write(provider, sealed);
    return true;
  }

  connection(provider: HarnessId): Connection {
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

  deleteCredential(provider: HarnessId): void {
    this.ctx.storage.sql.exec(
      "DELETE FROM credentials WHERE provider = ?",
      provider
    );
  }

  private currentCredId(provider: HarnessId): string | undefined {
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
    provider: HarnessId,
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
  private write(provider: HarnessId, sealed: Sealed): void {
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
