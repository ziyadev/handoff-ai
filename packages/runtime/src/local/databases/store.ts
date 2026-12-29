/**
 * Where database connections live: on this computer only, in
 * `<dataDir>/databases/connections.json` (0600), each one sealed with the
 * runtime's CRED_KEY (crypto.ts envelope encryption, bound to its workspace
 * and id so a record can't be moved to another). Convex keeps only a label,
 * the kind and the host for the card; passwords never leave this computer
 * and no agent ever sees them.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { EncryptedRecord, RecordContext } from "../../crypto.ts";
import { decryptRecord, encryptRecord, importKek } from "../../crypto.ts";
import type { DatabaseConfig } from "./model.ts";
import { isDatabaseKind } from "./model.ts";

interface StoredEntry {
  orgId: string;
  record: EncryptedRecord;
}

const contextOf = (id: string, orgId: string): RecordContext => ({
  credId: id,
  orgId,
  provider: "database",
  userId: "database",
});

export interface ConnectionStore {
  get: (id: string, orgId: string) => Promise<DatabaseConfig | null>;
  put: (id: string, orgId: string, config: DatabaseConfig) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

const parseConfig = (text: string): DatabaseConfig | null => {
  try {
    const value = JSON.parse(text) as Partial<DatabaseConfig>;
    return isDatabaseKind(value.kind) ? (value as DatabaseConfig) : null;
  } catch {
    return null;
  }
};

export const createConnectionStore = (
  dataDir: string,
  credKey: string
): ConnectionStore => {
  const dir = join(dataDir, "databases");
  const file = join(dir, "connections.json");
  let kek: Promise<CryptoKey> | null = null;
  const key = (): Promise<CryptoKey> => {
    kek ??= importKek(credKey);
    return kek;
  };
  const read = (): Record<string, StoredEntry> => {
    if (!existsSync(file)) {
      return {};
    }
    try {
      return JSON.parse(readFileSync(file, "utf8")) as Record<
        string,
        StoredEntry
      >;
    } catch {
      return {};
    }
  };
  let writing: Promise<void> = Promise.resolve();
  const write = (entries: Record<string, StoredEntry>): Promise<void> => {
    writing = writing.then(async () => {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      await writeFile(file, JSON.stringify(entries, null, 2), { mode: 0o600 });
      try {
        chmodSync(file, 0o600);
      } catch {
        // Windows: the data folder is already the user's own.
      }
    });
    return writing;
  };
  return {
    get: async (id, orgId) => {
      const entry = read()[id];
      if (!entry || entry.orgId !== orgId) {
        return null;
      }
      try {
        return parseConfig(
          await decryptRecord(await key(), entry.record, contextOf(id, orgId))
        );
      } catch {
        return null;
      }
    },
    put: async (id, orgId, config) => {
      const record = await encryptRecord(
        await key(),
        JSON.stringify(config),
        contextOf(id, orgId)
      );
      await writing;
      await write({ ...read(), [id]: { orgId, record } });
    },
    remove: async (id) => {
      await writing;
      const entries = read();
      if (id in entries) {
        delete entries[id];
        await write(entries);
      }
    },
  };
};
