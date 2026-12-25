import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SECRET_BYTES = 32;
const PRIVATE_FILE_MODE = 0o600;

/**
 * Generated once per install into `<dataDir>/secrets.json` (0600) and reused on
 * every launch: rotating any of them would lock the user out of their data.
 */
export interface HostSecrets {
  /** Better Auth signing/encryption secret (base64, 32 bytes). */
  BETTER_AUTH_SECRET: string;
  /** Convex local backend instance secret (hex, 32 bytes, like the convex CLI). */
  CONVEX_INSTANCE_SECRET: string;
  /** Runtime vault key-encryption key (base64, 32 bytes; packages/runtime/src/crypto.ts). */
  CRED_KEY: string;
  /** Password of this computer's account (local-account.ts; base64, 32 bytes). */
  DESKTOP_ACCOUNT_PASSWORD: string;
  /** Proves the app window to the web app's sign-in route (hex, 32 bytes). */
  DESKTOP_SIGN_IN_KEY: string;
  /** AES-256-GCM key for integration credentials (base64, 32 bytes; convex/integrationCrypto.ts). */
  INTEGRATIONS_ENC_KEY: string;
  /** Bearer secret between Convex and the local runtime (base64, 32 bytes). */
  SERVICE_SECRET: string;
}

const base64Secret = (): string => randomBytes(SECRET_BYTES).toString("base64");
const hexSecret = (): string => randomBytes(SECRET_BYTES).toString("hex");

const GENERATORS: Record<keyof HostSecrets, () => string> = {
  BETTER_AUTH_SECRET: base64Secret,
  CONVEX_INSTANCE_SECRET: hexSecret,
  CRED_KEY: base64Secret,
  DESKTOP_ACCOUNT_PASSWORD: base64Secret,
  DESKTOP_SIGN_IN_KEY: hexSecret,
  INTEGRATIONS_ENC_KEY: base64Secret,
  SERVICE_SECRET: base64Secret,
};

const readExisting = (file: string): Partial<HostSecrets> => {
  if (!existsSync(file)) {
    return {};
  }
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error(`${file} is not a JSON object.`);
  }
  return parsed as Partial<HostSecrets>;
};

/** Loads `<dataDir>/secrets.json`, adding any missing secret (never replacing one). */
export const loadSecrets = (dataDir: string): HostSecrets => {
  const file = join(dataDir, "secrets.json");
  const existing = readExisting(file);
  const secrets = { ...existing } as HostSecrets;
  let changed = false;
  for (const [name, generate] of Object.entries(GENERATORS) as [
    keyof HostSecrets,
    () => string,
  ][]) {
    if (!secrets[name]) {
      secrets[name] = generate();
      changed = true;
    }
  }
  if (changed) {
    writeFileSync(file, `${JSON.stringify(secrets, null, 2)}\n`, {
      mode: PRIVATE_FILE_MODE,
    });
  }
  // writeFileSync's mode only applies on create; tighten an older file too.
  // (A no-op on Windows, where the per-user app data dir is already private.)
  chmodSync(file, PRIVATE_FILE_MODE);
  return secrets;
};
