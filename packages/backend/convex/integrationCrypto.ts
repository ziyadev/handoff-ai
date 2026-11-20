import { env } from "./_generated/server";

// AES-256-GCM for integration secrets (tokens, PKCE verifiers, DCR client
// secrets) via Web Crypto. Key: INTEGRATIONS_ENC_KEY (base64, 32 bytes).
// Stored format: "v1:<iv base64>:<ciphertext+tag base64>". Use only in actions
// (and HTTP actions): encryption needs real randomness for the IV.

export const INTEGRATION_KEY_VERSION = 1;
const PREFIX = `v${INTEGRATION_KEY_VERSION}`;
const KEY_BYTES = 32;
const IV_BYTES = 12;

const toBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
};

const fromBase64 = (value: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
};

let cachedKey: { raw: string; key: Promise<CryptoKey> } | null = null;

const encryptionKey = (): Promise<CryptoKey> => {
  const raw = env.INTEGRATIONS_ENC_KEY;
  if (!raw) {
    throw new Error(
      "INTEGRATIONS_ENC_KEY is not set on this deployment (base64 of 32 random bytes)."
    );
  }
  if (cachedKey?.raw === raw) {
    return cachedKey.key;
  }
  const bytes = fromBase64(raw);
  if (bytes.length !== KEY_BYTES) {
    throw new Error("INTEGRATIONS_ENC_KEY must decode to exactly 32 bytes.");
  }
  const key = crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
  cachedKey = { raw, key };
  return key;
};

export const encryptSecret = async (plaintext: string): Promise<string> => {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await encryptionKey(),
    new TextEncoder().encode(plaintext)
  );
  return `${PREFIX}:${toBase64(iv)}:${toBase64(new Uint8Array(ciphertext))}`;
};

export const decryptSecret = async (stored: string): Promise<string> => {
  const [version, iv, ciphertext] = stored.split(":");
  if (version !== PREFIX || !iv || !ciphertext) {
    throw new Error("Unsupported encrypted secret format.");
  }
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(iv) },
    await encryptionKey(),
    fromBase64(ciphertext)
  );
  return new TextDecoder().decode(plaintext);
};

/** URL-safe random token (OAuth `state`). */
export const randomToken = (bytes = 32): string =>
  toBase64(crypto.getRandomValues(new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
