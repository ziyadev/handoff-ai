import { timingSafeEqual as harnessTimingSafeEqual } from "../harnessProtocol";
import type { VerifyResult } from "./types";

// Helpers shared by vendor adapters: Web Crypto HMAC/SHA, constant-time
// compare, bearer parsing, a sync string hash for fingerprints and safe
// accessors for untyped JSON.

const encoder = new TextEncoder();

const toHex = (buffer: ArrayBuffer): string =>
  [...new Uint8Array(buffer)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

/** Hex HMAC of `message` with `secret`. */
export const hmacHex = async (
  algorithm: "SHA-1" | "SHA-256",
  secret: string,
  message: string
): Promise<string> => {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: algorithm },
    false,
    ["sign"]
  );
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
};

export const sha256Hex = async (message: string): Promise<string> =>
  toHex(await crypto.subtle.digest("SHA-256", encoder.encode(message)));

/** Constant-time compare over SHA-256 digests (leaks neither content nor length). */
export const timingSafeEqual = harnessTimingSafeEqual;

const BEARER = /^Bearer\s+(?<token>.+)$/iu;

/** The token of an `Authorization: Bearer <token>` header, or null. */
export const bearerToken = (headers: Headers): string | null => {
  const match = BEARER.exec(headers.get("authorization") ?? "");
  return match?.groups?.token?.trim() ?? null;
};

/** Verifies `Authorization: Bearer <secret>`. */
export const verifyBearer = async (
  headers: Headers,
  secret: string
): Promise<VerifyResult> => {
  const token = bearerToken(headers);
  if (token === null) {
    return { ok: false, reason: "Missing Authorization header." };
  }
  return (await timingSafeEqual(token, secret))
    ? { ok: true }
    : { ok: false, reason: "Invalid token." };
};

/** Verifies a hex HMAC of the raw body (Sentry, Vercel, Linear style). */
export const verifyBodyHmac = async (
  algorithm: "SHA-1" | "SHA-256",
  secret: string,
  body: string,
  signature: string | null,
  prefix = ""
): Promise<VerifyResult> => {
  if (!signature) {
    return { ok: false, reason: "Missing signature." };
  }
  const expected = `${prefix}${await hmacHex(algorithm, secret, body)}`;
  return (await timingSafeEqual(signature.trim().toLowerCase(), expected))
    ? { ok: true }
    : { ok: false, reason: "Invalid signature." };
};

const HASH_PRIME_A = 4_294_967_291;
const HASH_PRIME_B = 4_294_967_279;

/**
 * Sync, non-cryptographic string hash (two polynomial hashes mod 32-bit
 * primes, ~64 bits) as hex, for fingerprints. Stable across runtimes.
 */
export const stableHash = (value: string): string => {
  let a = 7;
  let b = 11;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    a = (a * 131 + code) % HASH_PRIME_A;
    b = (b * 137 + code) % HASH_PRIME_B;
  }
  return `${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`;
};

// ---- Untyped JSON accessors --------------------------------------------------

export type JsonRecord = Record<string, unknown>;

export const asRecord = (value: unknown): JsonRecord | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;

export const asString = (value: unknown): string | undefined => {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
};

export const asNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** Epoch ms from epoch seconds/ms numbers or ISO strings. */
export const asTimestamp = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) {
    // Seconds until year 33658; anything larger is already ms.
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
};

/** `a.b.c` lookup in nested JSON. */
export const pick = (value: unknown, path: string): unknown => {
  let current: unknown = value;
  for (const part of path.split(".")) {
    const record = asRecord(current);
    if (!record) {
      return;
    }
    current = record[part];
  }
  return current;
};
