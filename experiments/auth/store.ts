/**
 * Auth experiments: read/write the user's stored logins with the Worker's own
 * crypto (`packages/runtime/src/crypto.ts`), straight from the local
 * `alchemy dev` state (UserVault DO SQLite + local R2). Never prints secrets.
 *
 *   bun experiments/auth/store.ts codex-get <out-file>
 *   bun experiments/auth/store.ts codex-put <auth.json> [expectedCredId]
 *   bun experiments/auth/store.ts claude-get <out-dir>      (unpacks .claude/)
 *   bun experiments/auth/store.ts claude-put <home-dir>     (packs <dir>/.claude)
 *   bun experiments/auth/store.ts info
 *
 * Owner = ORG_ID / USER_ID env (defaults: the dev user on the local stack).
 * Writes only touch rows/objects of that owner, and only while no run of
 * that harness is in flight (the Worker owns these files).
 */
import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  decryptBytes,
  decryptRecord,
  encryptBytes,
  encryptRecord,
  fingerprint,
  importKek,
} from "../../packages/runtime/src/crypto.ts";

const ROOT = join(import.meta.dirname, "../..");
const LOCAL = join(ROOT, "packages/runtime/.alchemy/local");
const ORG_ID = process.env.ORG_ID ?? "jh77cgdmqb93879av0ggx85zzd8jjbwj";
const USER_ID = process.env.USER_ID ?? "k17f8jbfzbm8rrh0q871x95wns8jkw70";

const sha8 = (data: string | Uint8Array): string =>
  createHash("sha256").update(data).digest("hex").slice(0, 8);

const credKey = (): string => {
  const env = readFileSync(join(ROOT, "packages/runtime/.env"), "utf8");
  const line = env.split("\n").find((l) => l.startsWith("CRED_KEY="));
  if (!line) {
    throw new Error("CRED_KEY missing in packages/runtime/.env");
  }
  return line.slice("CRED_KEY=".length).trim();
};

const dirEndingWith = (suffix: string): string => {
  const name = readdirSync(LOCAL).find((d) => d.endsWith(suffix));
  if (!name) {
    throw new Error(`No local state dir *${suffix}`);
  }
  return join(LOCAL, name);
};

interface SealedRow {
  account: string;
  ciphertext: string;
  created_at: number;
  cred_id: string;
  iv: string;
  kek_version: number;
  wrapped_dek: string;
}

const readCodexRow = (file: string): SealedRow | undefined => {
  const db = new Database(file, { readonly: true });
  try {
    return (
      (db
        .query(
          "SELECT cred_id, kek_version, iv, wrapped_dek, ciphertext, created_at, account FROM credentials WHERE provider = 'codex'"
        )
        .get() as SealedRow | null) ?? undefined
    );
  } catch {
    return undefined; // Not a vault DB (no credentials table).
  } finally {
    db.close();
  }
};

const openCodexRow = (kek: CryptoKey, row: SealedRow) =>
  decryptRecord(
    kek,
    {
      kekVersion: row.kek_version,
      iv: row.iv,
      wrappedDek: row.wrapped_dek,
      ciphertext: row.ciphertext,
      createdAt: row.created_at,
    },
    { orgId: ORG_ID, userId: USER_ID, provider: "codex", credId: row.cred_id }
  ).catch(() => undefined);

/** The UserVault SQLite file whose codex row decrypts for this owner. */
const findVault = async (
  kek: CryptoKey
): Promise<{ file: string; row: SealedRow; plaintext: string }> => {
  const dir = dirEndingWith("-UserVault");
  const candidates = readdirSync(dir)
    .filter((name) => name.endsWith(".sqlite") && !name.startsWith("metadata"))
    .map((name) => ({
      file: join(dir, name),
      row: readCodexRow(join(dir, name)),
    }));
  const opened = await Promise.all(
    candidates.map(async ({ file, row }) => ({
      file,
      row,
      plaintext: row ? await openCodexRow(kek, row) : undefined,
    }))
  );
  const match = opened.find((entry) => entry.plaintext !== undefined);
  if (!(match?.row && match.plaintext)) {
    throw new Error("No codex vault record decrypts for this owner.");
  }
  return { file: match.file, row: match.row, plaintext: match.plaintext };
};

const codexGet = async (out: string): Promise<void> => {
  const kek = await importKek(credKey());
  const { row, plaintext } = await findVault(kek);
  writeFileSync(out, plaintext, { mode: 0o600 });
  chmodSync(out, 0o600);
  console.log(
    JSON.stringify({
      credId: row.cred_id,
      createdAt: row.created_at,
      sha: sha8(plaintext),
    })
  );
};

const codexPut = async (path: string, expected?: string): Promise<void> => {
  const kek = await importKek(credKey());
  const { file, row } = await findVault(kek);
  if (expected && row.cred_id !== expected) {
    throw new Error(`CAS failed: vault credId is ${row.cred_id}`);
  }
  const plaintext = readFileSync(path, "utf8");
  const auth = JSON.parse(plaintext) as { tokens?: { account_id?: string } };
  // Same as UserVault.seal + write.
  const credId = randomUUID();
  const record = await encryptRecord(kek, plaintext, {
    orgId: ORG_ID,
    userId: USER_ID,
    provider: "codex",
    credId,
  });
  const print = await fingerprint(auth.tokens?.account_id ?? credId);
  const db = new Database(file);
  try {
    db.exec("BEGIN IMMEDIATE");
    db.query(
      `INSERT OR REPLACE INTO credentials
        (provider, cred_id, kek_version, iv, wrapped_dek, ciphertext, created_at, fingerprint, account)
        VALUES ('codex', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      credId,
      record.kekVersion,
      record.iv,
      record.wrappedDek,
      record.ciphertext,
      record.createdAt,
      print,
      row.account
    );
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  console.log(
    JSON.stringify({ credId, previous: row.cred_id, sha: sha8(plaintext) })
  );
};

const r2Db = (): { db: Database; blobs: string } => {
  const objects = join(LOCAL, "r2/cloudflare-runtime-R2BucketObject");
  const file = readdirSync(objects).find(
    (n) => n.endsWith(".sqlite") && !n.startsWith("metadata")
  );
  const bucket = readdirSync(join(LOCAL, "r2")).find((n) =>
    n.startsWith("dev_")
  );
  if (!(file && bucket)) {
    throw new Error("Local R2 state not found.");
  }
  return {
    db: new Database(join(objects, file)),
    blobs: join(LOCAL, "r2", bucket, "blobs"),
  };
};

const homeKey = `claude-home/v1/${ORG_ID}/${USER_ID}.json`;
const homeContext = (credId: string) => ({
  orgId: ORG_ID,
  userId: USER_ID,
  provider: "claude-home",
  credId,
});

const claudeGet = async (outDir: string): Promise<void> => {
  const kek = await importKek(credKey());
  const { db, blobs } = r2Db();
  const row = db
    .query("SELECT blob_id, uploaded FROM _mf_objects WHERE key = ?")
    .get(homeKey) as { blob_id: string; uploaded: number } | null;
  db.close();
  if (!row) {
    throw new Error("No Claude home in R2 for this owner.");
  }
  const stored = JSON.parse(readFileSync(join(blobs, row.blob_id), "utf8"));
  const archive = await decryptBytes(kek, stored, homeContext(stored.credId));
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const proc = spawnSync("tar", ["-xzf", "-", "-C", outDir], {
    input: archive,
  });
  if (proc.status !== 0) {
    throw new Error("tar failed");
  }
  console.log(
    JSON.stringify({
      uploaded: row.uploaded,
      archiveBytes: archive.byteLength,
      sha: sha8(archive),
    })
  );
};

const claudePut = async (homeDir: string): Promise<void> => {
  const kek = await importKek(credKey());
  const tar = spawnSync("tar", ["-czf", "-", ".claude"], {
    cwd: homeDir,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (tar.status !== 0) {
    throw new Error("tar failed");
  }
  const archive = new Uint8Array(tar.stdout);
  const credId = randomUUID();
  const record = await encryptBytes(kek, archive, homeContext(credId));
  const body = JSON.stringify({ v: 1, credId, ...record });
  const { db, blobs } = r2Db();
  // Same id shape as the local R2 store: 32 random bytes + ms timestamp.
  const blobId = `${randomBytes(32).toString("hex")}${Date.now().toString(16).padStart(16, "0")}`;
  writeFileSync(join(blobs, blobId), body);
  const etag = createHash("md5").update(body).digest("hex");
  try {
    db.exec("BEGIN IMMEDIATE");
    db.query(
      `UPDATE _mf_objects SET blob_id = ?, version = ?, size = ?, etag = ?, uploaded = ?, checksums = '{}' WHERE key = ?`
    ).run(
      blobId,
      randomBytes(16).toString("hex"),
      body.length,
      etag,
      Date.now(),
      homeKey
    );
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  console.log(
    JSON.stringify({
      blobId: blobId.slice(0, 8),
      archiveBytes: archive.byteLength,
    })
  );
};

const info = async (): Promise<void> => {
  const kek = await importKek(credKey());
  const { row, plaintext } = await findVault(kek);
  const { db } = r2Db();
  const home = db
    .query("SELECT uploaded, size FROM _mf_objects WHERE key = ?")
    .get(homeKey);
  db.close();
  console.log(
    JSON.stringify({
      codex: {
        credId: row.cred_id,
        createdAt: new Date(row.created_at).toISOString(),
        sha: sha8(plaintext),
      },
      claudeHome: home,
    })
  );
};

const [command, a, b] = process.argv.slice(2);
const commands: Record<string, () => Promise<void>> = {
  "codex-get": () => codexGet(a ?? ""),
  "codex-put": () => codexPut(a ?? "", b),
  "claude-get": () => claudeGet(a ?? ""),
  "claude-put": () => claudePut(a ?? ""),
  info,
};
const run = commands[command ?? ""];
if (!run) {
  throw new Error(`Unknown command ${command}`);
}
await run();
