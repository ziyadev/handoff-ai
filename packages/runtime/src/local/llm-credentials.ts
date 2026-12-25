import { readFileSync } from "node:fs";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  Credential,
  CredentialInfo,
  CredentialStore,
} from "@earendil-works/pi-ai";

// pi-ai CredentialStore backed by one JSON file (`<dataDir>/llm/auth.json`,
// mode 0600), the same shape as pi's own auth.json: `{ [providerId]: credential }`.
// Every write is a read-modify-write on one promise chain, so OAuth refreshes
// and logins never interleave. One runtime process owns the file.

const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

type CredentialMap = Record<string, Credential>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCredential = (value: unknown): value is Credential =>
  isRecord(value) && (value.type === "api_key" || value.type === "oauth");

const parseFile = (text: string): CredentialMap => {
  const parsed: unknown = JSON.parse(text);
  const out: CredentialMap = {};
  if (!isRecord(parsed)) {
    return out;
  }
  for (const [providerId, credential] of Object.entries(parsed)) {
    if (isCredential(credential)) {
      out[providerId] = credential;
    }
  }
  return out;
};

const isMissingFile = (error: unknown): boolean =>
  isRecord(error) && error.code === "ENOENT";

/**
 * The API key saved for `providerId` in the store's file (Settings > AI
 * subscription), read synchronously for the runs that pass it on.
 */
export const readStoredApiKey = (
  path: string,
  providerId: string
): string | undefined => {
  try {
    const credential = parseFile(readFileSync(path, "utf8"))[providerId];
    return credential?.type === "api_key" && credential.key
      ? credential.key
      : undefined;
  } catch {
    // Missing or unreadable: no key.
  }
};

export const createFileCredentialStore = (path: string): CredentialStore => {
  let chain: Promise<unknown> = Promise.resolve();

  /** Runs `task` after every earlier write settled (success or not). */
  const serialized = <T>(task: () => Promise<T>): Promise<T> => {
    const next = chain.then(task, task);
    chain = next.catch(() => undefined);
    return next;
  };

  const load = async (): Promise<CredentialMap> => {
    try {
      return parseFile(await readFile(path, "utf8"));
    } catch (error) {
      if (isMissingFile(error)) {
        return {};
      }
      throw error;
    }
  };

  const save = async (credentials: CredentialMap): Promise<void> => {
    await mkdir(dirname(path), { recursive: true, mode: DIR_MODE });
    const temp = `${path}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify(credentials, null, 2)}\n`, {
      mode: FILE_MODE,
    });
    // writeFile's mode only applies to new files.
    await chmod(temp, FILE_MODE);
    await rename(temp, path);
  };

  return {
    read: async (providerId) => (await load())[providerId],
    list: async (): Promise<readonly CredentialInfo[]> =>
      Object.entries(await load()).map(([providerId, credential]) => ({
        providerId,
        type: credential.type,
      })),
    modify: (providerId, fn) =>
      serialized(async () => {
        const credentials = await load();
        const next = await fn(credentials[providerId]);
        if (next === undefined) {
          return credentials[providerId];
        }
        credentials[providerId] = next;
        await save(credentials);
        return next;
      }),
    delete: (providerId) =>
      serialized(async () => {
        const credentials = await load();
        if (!(providerId in credentials)) {
          return;
        }
        delete credentials[providerId];
        await save(credentials);
      }),
  };
};
