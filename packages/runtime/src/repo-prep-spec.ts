/**
 * Pure pieces of repository sandbox prep (`repo-prep.ts`): request
 * validation, the commands run in the container, git auth through env vars,
 * log tails and the callback payload. No Workers APIs, so tests import it.
 *
 * Snapshot format (a later TaskRunner restores it with
 * `zstd -d -c | tar -C /home/agent -x`): a zstd-compressed tar whose entries
 * are relative to /home/agent: `work/` (the clone, after install) plus the
 * package caches that exist (`.cache .bun .npm .pnpm-store .yarn
 * .local/share/pnpm`).
 */
import { isLocalCloneUrl } from "./local-repo-spec.ts";
import { redact } from "./redact.ts";
import { CONFLICTING_ENV, MAX_TOKEN_LENGTH } from "./tokens.ts";

export const AGENT_HOME = "/home/agent";
export const WORKDIR = `${AGENT_HOME}/work`;
export const SNAPSHOT_PREFIX = "repo-snapshots/v1";

export const PREP_INSTANCES = ["basic", "standard-1", "standard-2"] as const;
export type PrepInstance = (typeof PREP_INSTANCES)[number];

export type PrepStatus = "building" | "ready" | "failed" | "cancelled";
export type PrepStep = "starting" | "cloning" | "installing" | "snapshotting";

export interface RepoRef {
  organizationId: string;
  repositoryId: string;
  userId: string;
}

export interface PrepInput extends RepoRef {
  env: Record<string, string>;
  installCommand: string | null;
  instance: PrepInstance;
  prepId: string;
  repo: { branch: string; cloneUrl: string; fullName: string };
  /** GitHub installation token; "" = clone without auth (public repos). */
  token: string;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

const MAX_ID_LENGTH = 128;
const MAX_USER_ID_LENGTH = 256;
const MAX_FULL_NAME_LENGTH = 200;
const MAX_BRANCH_LENGTH = 255;
const MAX_INSTALL_COMMAND_LENGTH = 4000;
const MAX_ENV_ENTRIES = 100;
const MAX_ENV_NAME_LENGTH = 128;
const MAX_ENV_VALUE_LENGTH = 32 * 1024;
const MAX_ENV_TOTAL_LENGTH = 256 * 1024;

/** Ids end up in the Durable Object name and the R2 key. */
const SAFE_ID = /^[A-Za-z0-9_-]+$/u;
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/u;
const FULL_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const CLONE_PATH = /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\.git$/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/u;
const WHITESPACE = /\s/u;
const NUL = "\u0000";

const fail = <T>(message: string): Parsed<T> => ({ ok: false, message });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSafeId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_ID_LENGTH &&
  SAFE_ID.test(value);

const isUserId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_USER_ID_LENGTH &&
  !CONTROL_CHARS.test(value);

/** `{ organizationId, userId, repositoryId }` (cancel / delete / status). */
export const parseRepoRef = (body: unknown): Parsed<RepoRef> => {
  if (!isRecord(body)) {
    return fail("Body must be a JSON object.");
  }
  const { organizationId, userId, repositoryId } = body;
  if (!isSafeId(organizationId)) {
    return fail("Invalid organizationId.");
  }
  if (!isUserId(userId)) {
    return fail("Invalid userId.");
  }
  if (!isSafeId(repositoryId)) {
    return fail("Invalid repositoryId.");
  }
  return { ok: true, value: { organizationId, userId, repositoryId } };
};

/** A branch git accepts as one argv item and never reads as an option. */
export const isSafeBranch = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_BRANCH_LENGTH &&
  !value.startsWith("-") &&
  !WHITESPACE.test(value) &&
  !CONTROL_CHARS.test(value);

/** Only `https://github.com/<owner>/<repo>.git`, nothing else in the URL. */
export const isGitHubCloneUrl = (value: unknown): value is string => {
  if (typeof value !== "string" || value.length > 300) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.hostname === "github.com" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === "" &&
    CLONE_PATH.test(url.pathname) &&
    value === `https://github.com${url.pathname}`
  );
};

const parseRepo = (value: unknown): Parsed<PrepInput["repo"]> => {
  if (!isRecord(value)) {
    return fail("Missing repo.");
  }
  const { fullName, cloneUrl, branch } = value;
  if (
    typeof fullName !== "string" ||
    fullName.length > MAX_FULL_NAME_LENGTH ||
    !FULL_NAME.test(fullName)
  ) {
    return fail("Invalid repo.fullName.");
  }
  if (!(isGitHubCloneUrl(cloneUrl) || isLocalCloneUrl(cloneUrl))) {
    return fail("repo.cloneUrl must be https://github.com/<owner>/<repo>.git.");
  }
  if (!isSafeBranch(branch)) {
    return fail("Invalid repo.branch.");
  }
  return { ok: true, value: { fullName, cloneUrl, branch } };
};

export const parseEnv = (value: unknown): Parsed<Record<string, string>> => {
  if (!isRecord(value)) {
    return fail("env must be an object of strings.");
  }
  const entries = Object.entries(value);
  if (entries.length > MAX_ENV_ENTRIES) {
    return fail(`env has more than ${MAX_ENV_ENTRIES} entries.`);
  }
  const env: Record<string, string> = {};
  let total = 0;
  for (const [name, raw] of entries) {
    if (name.length > MAX_ENV_NAME_LENGTH || !ENV_NAME.test(name)) {
      return fail(`Invalid env name "${name.slice(0, MAX_ENV_NAME_LENGTH)}".`);
    }
    if (typeof raw !== "string") {
      return fail(`env ${name} must be a string.`);
    }
    if (raw.length > MAX_ENV_VALUE_LENGTH || raw.includes(NUL)) {
      return fail(`env ${name} is too long or contains NUL.`);
    }
    total += name.length + raw.length;
    env[name] = raw;
  }
  if (total > MAX_ENV_TOTAL_LENGTH) {
    return fail("env is too large.");
  }
  return { ok: true, value: env };
};

const parseInstallCommand = (value: unknown): Parsed<string | null> => {
  if (value === null || value === undefined) {
    return { ok: true, value: null };
  }
  if (
    typeof value !== "string" ||
    value.length > MAX_INSTALL_COMMAND_LENGTH ||
    value.includes(NUL)
  ) {
    return fail("Invalid installCommand.");
  }
  return { ok: true, value: value.trim() === "" ? null : value };
};

const isToken = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= MAX_TOKEN_LENGTH &&
  !WHITESPACE.test(value) &&
  !CONTROL_CHARS.test(value);

const isInstance = (value: unknown): value is PrepInstance =>
  (PREP_INSTANCES as readonly unknown[]).includes(value);

/** Validates a `POST /repo-prep/start` body. */
export const parseStartBody = (body: unknown): Parsed<PrepInput> => {
  const ref = parseRepoRef(body);
  if (!ref.ok) {
    return ref;
  }
  const record = body as Record<string, unknown>;
  if (!isSafeId(record.prepId)) {
    return fail("Invalid prepId.");
  }
  const repo = parseRepo(record.repo);
  if (!repo.ok) {
    return repo;
  }
  const installCommand = parseInstallCommand(record.installCommand);
  if (!installCommand.ok) {
    return installCommand;
  }
  const env = parseEnv(record.env);
  if (!env.ok) {
    return env;
  }
  if (!isToken(record.token)) {
    return fail("Invalid token.");
  }
  if (!isInstance(record.instance)) {
    return fail(`instance must be one of ${PREP_INSTANCES.join(", ")}.`);
  }
  return {
    ok: true,
    value: {
      ...ref.value,
      prepId: record.prepId,
      repo: repo.value,
      installCommand: installCommand.value,
      env: env.value,
      token: record.token,
      instance: record.instance,
    },
  };
};

/** Durable Object name: one `RepoPrep` per repository. */
export const repoPrepName = ({
  organizationId,
  repositoryId,
}: Pick<RepoRef, "organizationId" | "repositoryId">): string =>
  `repo:${organizationId}:${repositoryId}`;

export const snapshotPrefix = ({
  organizationId,
  repositoryId,
}: Pick<RepoRef, "organizationId" | "repositoryId">): string =>
  `${SNAPSHOT_PREFIX}/${organizationId}/${repositoryId}/`;

export const snapshotKey = (
  ref: Pick<RepoRef, "organizationId" | "repositoryId">,
  prepId: string
): string => `${snapshotPrefix(ref)}${prepId}.tar.zst`;

/** `AUTHORIZATION` header value git sends to github.com for the token. */
export const gitAuthHeader = (token: string): string =>
  `AUTHORIZATION: basic ${btoa(`x-access-token:${token}`)}`;

/**
 * Env for `git clone`: the token rides in an `http.extraheader` set through
 * `GIT_CONFIG_*` vars, so it is never in argv or `.git/config`. An empty
 * token clones without auth.
 */
export const gitAuthEnv = (token: string): Record<string, string> => {
  const base = { HOME: AGENT_HOME, GIT_TERMINAL_PROMPT: "0" };
  if (token === "") {
    return base;
  }
  return {
    ...base,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
    GIT_CONFIG_VALUE_0: gitAuthHeader(token),
  };
};

/** `env -u` for every harness credential var the caller didn't set itself. */
const cleanEnvPrefix = (keep: Record<string, string>): string[] => [
  "env",
  ...CONFLICTING_ENV.filter((name) => !(name in keep)).flatMap((name) => [
    "-u",
    name,
  ]),
];

export const resetCommand = (): string[] => [
  "sh",
  "-c",
  `rm -rf ${WORKDIR} && mkdir -p ${AGENT_HOME}`,
];

/** An empty work tree (a session without a repository). */
export const scratchCommand = (): string[] => [
  "sh",
  "-c",
  `rm -rf ${WORKDIR} && mkdir -p ${WORKDIR} ${AGENT_HOME}`,
];

export const cloneCommand = ({ branch, cloneUrl }: PrepInput["repo"]) => [
  ...cleanEnvPrefix({}),
  "git",
  "clone",
  "--depth",
  "50",
  "--single-branch",
  "--branch",
  branch,
  "--no-tags",
  "--",
  cloneUrl,
  WORKDIR,
];

export const revParseCommand = (): string[] => [
  "git",
  "-C",
  WORKDIR,
  "rev-parse",
  "HEAD",
];

/**
 * The install step: repo secrets plus fixed vars (which win), never the
 * GitHub token. Harness credential vars are unset unless a secret sets them.
 */
export const installCommandSpec = (
  installCommand: string,
  secrets: Record<string, string>
): { cmd: string[]; env: Record<string, string> } => ({
  cmd: [...cleanEnvPrefix(secrets), "sh", "-lc", installCommand],
  env: { ...secrets, HOME: AGENT_HOME, CI: "1", TERM: "dumb", NO_COLOR: "1" },
});

export const SNAPSHOT_DIRS = [
  ".cache",
  ".bun",
  ".npm",
  ".pnpm-store",
  ".yarn",
  ".local/share/pnpm",
] as const;

/**
 * Writes the zstd tar to stdout. `sh` has no pipefail, so tar's status goes
 * through a file; tar exit 1 ("file changed as we read it") is a warning.
 */
export const snapshotCommand = (): string[] => [
  "sh",
  "-c",
  [
    `cd ${AGENT_HOME} || exit 90`,
    "set -- work",
    `for d in ${SNAPSHOT_DIRS.join(" ")}; do if [ -e "$d" ]; then set -- "$@" "$d"; fi; done`,
    "status=/tmp/handoff-tar-status",
    'rm -f "$status"',
    `{ tar -C ${AGENT_HOME} -cf - "$@"; echo $? > "$status"; } | zstd -T0 -3 -q -c`,
    "z=$?",
    't=$(cat "$status" 2>/dev/null || echo 99)',
    'if [ "$t" -ge 2 ]; then echo "tar exited with code $t" >&2; exit 91; fi',
    'if [ "$z" -ne 0 ]; then echo "zstd exited with code $z" >&2; exit 92; fi',
  ].join("\n"),
];

export const MAX_LOG_TAIL = 8000;
export const MAX_ERROR = 500;
/** Only exact secrets this long are replaced (shorter ones match noise). */
const MIN_SECRET_LENGTH = 6;
const REDACTED = "[redacted]";
const ESCAPES =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escapes.
  /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[()][0-9A-Za-z]|[78=>])/gu;
// biome-ignore lint/suspicious/noControlCharactersInRegex: keeps \t and \n only.
const LOG_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/gu;
const CARRIAGE_RETURN_LINE = /[^\n]*\r(?=[^\n])/gu;

/** Exact strings to scrub from output: long-enough secrets, longest first. */
export const secretsOf = (values: Iterable<string>): string[] =>
  [...new Set(values)]
    .filter((value) => value.length >= MIN_SECRET_LENGTH)
    .sort((a, b) => b.length - a.length);

/** Redacts known secrets and token shapes, drops escapes, keeps the end. */
export const cleanLog = (
  text: string,
  secrets: readonly string[],
  max: number
): string => {
  let clean = text;
  for (const secret of secrets) {
    clean = clean.split(secret).join(REDACTED);
  }
  clean = redact(clean)
    .replace(ESCAPES, "")
    .replace(CARRIAGE_RETURN_LINE, "")
    .replaceAll("\r", "")
    .replace(LOG_CONTROL, "");
  return clean.length > max ? clean.slice(clean.length - max) : clean;
};

/**
 * A prep run ended early: `stopped` when it is no longer current (cancelled
 * or failed by the watchdog), otherwise a step failure that becomes the
 * terminal "failed" callback.
 */
export class PrepFailure extends Error {
  readonly logTail?: string;
  readonly stopped: boolean;

  constructor(message: string, logTail?: string, stopped = false) {
    super(message);
    this.logTail = logTail;
    this.stopped = stopped;
  }
}

export const prepStopped = (): PrepFailure =>
  new PrepFailure("The prep run is no longer current.", undefined, true);

export interface PrepCallback {
  commitSha?: string;
  durationMs?: number;
  error?: string;
  kind: "repo-prep";
  logTail?: string;
  organizationId: string;
  prepId: string;
  repositoryId: string;
  sizeBytes?: number;
  snapshotKey?: string;
  status: PrepStatus;
  step?: PrepStep;
  userId: string;
}

/** Convex caps HTTP action bodies at 16 KiB; stay well under it. */
export const MAX_CALLBACK_BYTES = 15 * 1024;
const encoder = new TextEncoder();

const byteLength = (value: unknown): number =>
  encoder.encode(JSON.stringify(value)).byteLength;

/** Trims `logTail` (from the start) until the JSON body fits. */
export const fitCallback = (payload: PrepCallback): PrepCallback => {
  let fitted = payload;
  while (byteLength(fitted) > MAX_CALLBACK_BYTES && fitted.logTail) {
    const over = byteLength(fitted) - MAX_CALLBACK_BYTES;
    const tail = fitted.logTail;
    // Escapes and multi-byte chars make a char cost more than one byte.
    const bytesPerChar = Math.max(1, byteLength(tail) / tail.length);
    const cut = Math.min(tail.length, Math.ceil(over / bytesPerChar) + 16);
    fitted = { ...fitted, logTail: tail.slice(cut) };
  }
  if (fitted.logTail === "") {
    const { logTail: _dropped, ...rest } = fitted;
    return rest;
  }
  return fitted;
};
