/**
 * Encrypted per-user archives of the Claude CLI home, in R2 (`CLAUDE_HOMES`).
 *
 * The archive is a gzipped tar of `/home/claude/.claude` produced and
 * unpacked inside the user's container. Here it is opaque bytes: never
 * parsed, inspected or logged, never sent to Convex. It is sealed with the
 * same envelope scheme as `UserVault` (per-object DEK wrapped by `CRED_KEY`,
 * AAD = `{ v, orgId, userId, provider: "claude-home", credId }`), so an
 * object can't be swapped to another user.
 */
import type { EncryptedRecord } from "./crypto.ts";
import { decryptBytes, encryptBytes, importKek } from "./crypto.ts";
import type { Owner } from "./types.ts";

const PROVIDER = "claude-home";
const FORMAT_VERSION = 1;

interface StoredHome extends EncryptedRecord {
  credId: string;
  v: number;
}

const isStoredHome = (value: unknown): value is StoredHome => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const home = value as Record<string, unknown>;
  return (
    home.v === FORMAT_VERSION &&
    typeof home.credId === "string" &&
    typeof home.kekVersion === "number" &&
    typeof home.iv === "string" &&
    typeof home.wrappedDek === "string" &&
    typeof home.ciphertext === "string" &&
    typeof home.createdAt === "number"
  );
};

/** R2 key of a user's archive. */
export const homeKey = ({ organizationId, userId }: Owner): string =>
  `claude-home/v${FORMAT_VERSION}/${encodeURIComponent(organizationId)}/${encodeURIComponent(userId)}.json`;

const context = (owner: Owner, credId: string) => ({
  orgId: owner.organizationId,
  userId: owner.userId,
  provider: PROVIDER,
  credId,
});

export class HomeStore {
  private readonly bucket: R2Bucket;
  private readonly credKey: string;

  constructor(bucket: R2Bucket, credKey: string) {
    this.bucket = bucket;
    this.credKey = credKey;
  }

  async has(owner: Owner): Promise<boolean> {
    return (await this.bucket.head(homeKey(owner))) !== null;
  }

  async save(owner: Owner, archive: Uint8Array<ArrayBuffer>): Promise<void> {
    const credId = crypto.randomUUID();
    const kek = await importKek(this.credKey);
    const record = await encryptBytes(kek, archive, context(owner, credId));
    const stored: StoredHome = { v: FORMAT_VERSION, credId, ...record };
    await this.bucket.put(homeKey(owner), JSON.stringify(stored), {
      httpMetadata: { contentType: "application/json" },
    });
  }

  /** The decrypted archive, or undefined if none is stored. */
  async load(owner: Owner): Promise<Uint8Array<ArrayBuffer> | undefined> {
    const object = await this.bucket.get(homeKey(owner));
    if (!object) {
      return;
    }
    const stored: unknown = await object.json();
    if (!isStoredHome(stored)) {
      throw new Error("Stored Claude home has an unknown format.");
    }
    const kek = await importKek(this.credKey);
    return await decryptBytes(kek, stored, context(owner, stored.credId));
  }

  async delete(owner: Owner): Promise<void> {
    await this.bucket.delete(homeKey(owner));
  }
}
