/**
 * Envelope encryption for `UserVault` records (AES-256-GCM, WebCrypto).
 * Each record gets a random data key (DEK); the DEK is wrapped by the
 * key-encryption key (KEK, the `CRED_KEY` secret). Both layers bind the AAD
 * `{ v, orgId, userId, provider, credId }` so a record can't be moved.
 */

export const KEK_VERSION = 1;
const AAD_VERSION = 1;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const ALGORITHM = "AES-GCM";

export interface RecordContext {
  credId: string;
  orgId: string;
  provider: string;
  userId: string;
}

export interface EncryptedRecord {
  ciphertext: string;
  createdAt: number;
  iv: string;
  kekVersion: number;
  /** base64(iv || AES-GCM(KEK, DEK)) */
  wrappedDek: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const toBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
};

export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

/** Canonical JSON: fixed key order, so the AAD bytes are stable. */
export const recordAad = (context: RecordContext): Uint8Array =>
  encoder.encode(
    JSON.stringify({
      v: AAD_VERSION,
      orgId: context.orgId,
      userId: context.userId,
      provider: context.provider,
      credId: context.credId,
    })
  );

/** Imports the base64 `CRED_KEY` secret as a non-extractable AES-256 key. */
export const importKek = (secret: string): Promise<CryptoKey> => {
  const raw = fromBase64(secret.trim());
  if (raw.byteLength !== KEY_BYTES) {
    throw new Error("CRED_KEY must be 32 bytes, base64 encoded.");
  }
  return crypto.subtle.importKey("raw", raw, ALGORITHM, false, [
    "encrypt",
    "decrypt",
  ]);
};

const importDek = (raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> =>
  crypto.subtle.importKey("raw", raw, ALGORITHM, false, ["encrypt", "decrypt"]);

const seal = async (
  key: CryptoKey,
  plaintext: Uint8Array<ArrayBuffer>,
  aad: Uint8Array
): Promise<{
  iv: Uint8Array<ArrayBuffer>;
  sealed: Uint8Array<ArrayBuffer>;
}> => {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: ALGORITHM, iv, additionalData: aad },
    key,
    plaintext
  );
  return { iv, sealed: new Uint8Array(sealed) };
};

const open = async (
  key: CryptoKey,
  iv: Uint8Array<ArrayBuffer>,
  sealed: Uint8Array<ArrayBuffer>,
  aad: Uint8Array
): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(
    await crypto.subtle.decrypt(
      { name: ALGORITHM, iv, additionalData: aad },
      key,
      sealed
    )
  );

/** Seals raw bytes (e.g. a home archive) under a fresh DEK. */
export const encryptBytes = async (
  kek: CryptoKey,
  plaintext: Uint8Array<ArrayBuffer>,
  context: RecordContext
): Promise<EncryptedRecord> => {
  const aad = recordAad(context);
  const dekBytes = crypto.getRandomValues(new Uint8Array(KEY_BYTES));
  const dek = await importDek(dekBytes);
  const body = await seal(dek, plaintext, aad);
  const wrap = await seal(kek, dekBytes, aad);
  dekBytes.fill(0);
  const wrapped = new Uint8Array(IV_BYTES + wrap.sealed.byteLength);
  wrapped.set(wrap.iv);
  wrapped.set(wrap.sealed, IV_BYTES);
  return {
    kekVersion: KEK_VERSION,
    iv: toBase64(body.iv),
    wrappedDek: toBase64(wrapped),
    ciphertext: toBase64(body.sealed),
    createdAt: Date.now(),
  };
};

export const encryptRecord = (
  kek: CryptoKey,
  plaintext: string,
  context: RecordContext
): Promise<EncryptedRecord> =>
  encryptBytes(kek, new Uint8Array(encoder.encode(plaintext)), context);

export const decryptBytes = async (
  kek: CryptoKey,
  record: EncryptedRecord,
  context: RecordContext
): Promise<Uint8Array<ArrayBuffer>> => {
  if (record.kekVersion !== KEK_VERSION) {
    throw new Error(`Unknown KEK version ${record.kekVersion}.`);
  }
  const aad = recordAad(context);
  const wrapped = fromBase64(record.wrappedDek);
  const dekBytes = await open(
    kek,
    wrapped.slice(0, IV_BYTES),
    wrapped.slice(IV_BYTES),
    aad
  );
  const dek = await importDek(dekBytes);
  dekBytes.fill(0);
  return await open(
    dek,
    fromBase64(record.iv),
    fromBase64(record.ciphertext),
    aad
  );
};

export const decryptRecord = async (
  kek: CryptoKey,
  record: EncryptedRecord,
  context: RecordContext
): Promise<string> => decoder.decode(await decryptBytes(kek, record, context));

/** Short, non-reversible id for logs/metadata (SHA-256, first 16 hex chars). */
export const fingerprint = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest).slice(0, 8), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
};
