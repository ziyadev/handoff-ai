import { ConvexError } from "convex/values";
import { env } from "./_generated/server";

// GitHub App client for the default (V8) runtime: app JWT (RS256 via Web
// Crypto), installation tokens, user-token exchange and the few REST calls the
// repositories feature needs. Plain helpers, no registered functions. Use only
// from actions and HTTP actions (they fetch).

const API = "https://api.github.com";
const API_VERSION = "2022-11-28";
const USER_AGENT = "handoff-ai";
const JWT_BACKDATE_SECONDS = 60;
const JWT_TTL_SECONDS = 9 * 60;
const PER_PAGE = 100;
// Upper bound on repositories read per installation (5 pages).
const MAX_REPO_PAGES = 5;
const MAX_INSTALLATION_PAGES = 5;

export interface GithubAppConfig {
  appId: string;
  clientId: string;
  clientSecret: string;
  privateKey: string;
  slug: string;
}

/** The App's env, or null when repositories aren't configured on this deployment. */
export const githubAppConfig = (): GithubAppConfig | null => {
  const appId = env.GITHUB_APP_ID;
  const slug = env.GITHUB_APP_SLUG;
  const clientId = env.GITHUB_APP_CLIENT_ID;
  const clientSecret = env.GITHUB_APP_CLIENT_SECRET;
  const privateKey = env.GITHUB_APP_PRIVATE_KEY;
  if (!(appId && slug && clientId && clientSecret && privateKey)) {
    return null;
  }
  return { appId, slug, clientId, clientSecret, privateKey };
};

export const requireGithubAppConfig = (): GithubAppConfig => {
  const config = githubAppConfig();
  if (!config) {
    throw new ConvexError(
      "GitHub isn't configured on this deployment. Run `bun run setup:github-app`."
    );
  }
  return config;
};

export const installUrl = (config: GithubAppConfig, state: string) =>
  `https://github.com/apps/${encodeURIComponent(config.slug)}/installations/new?state=${encodeURIComponent(state)}`;

/** GitHub page where the account owner changes which repositories the App can reach. */
export const installationManageUrl = (installation: {
  accountLogin: string;
  accountType: "User" | "Organization";
  installationId: number;
}) =>
  installation.accountType === "Organization"
    ? `https://github.com/organizations/${encodeURIComponent(installation.accountLogin)}/settings/installations/${installation.installationId}`
    : `https://github.com/settings/installations/${installation.installationId}`;

// ---------------------------------------------------------------------------
// App JWT

const PEM_HEADER = /-----BEGIN (?<kind>[A-Z ]+)-----/u;
const PEM_BODY = /-----[A-Z ]+-----|\s/gu;
const ESCAPED_NEWLINE = /\\n/gu;

const base64ToBytes = (value: string) =>
  Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

const derLength = (length: number): number[] => {
  if (length < 0x80) {
    return [length];
  }
  const bytes: number[] = [];
  let rest = length;
  while (rest > 0) {
    bytes.unshift(rest % 256);
    rest = Math.floor(rest / 256);
  }
  return [0x80 + bytes.length, ...bytes];
};

const derNode = (tag: number, content: Uint8Array) =>
  Uint8Array.from([tag, ...derLength(content.length), ...content]);

// AlgorithmIdentifier { rsaEncryption, NULL } and INTEGER 0.
const RSA_ALGORITHM = Uint8Array.from([
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
  0x05, 0x00,
]);
const VERSION_ZERO = Uint8Array.from([0x02, 0x01, 0x00]);

/** Wraps a PKCS#1 RSAPrivateKey (what GitHub hands out) in a PKCS#8 envelope for Web Crypto. */
const pkcs1ToPkcs8 = (pkcs1: Uint8Array) =>
  derNode(
    0x30,
    Uint8Array.from([
      ...VERSION_ZERO,
      ...RSA_ALGORITHM,
      ...derNode(0x04, pkcs1),
    ])
  );

const normalizePem = (raw: string) => {
  const trimmed = raw.trim().replace(ESCAPED_NEWLINE, "\n");
  return trimmed.startsWith("-----") ? trimmed : atob(trimmed).trim();
};

let cachedKey: { pem: string; key: CryptoKey } | null = null;

const signingKey = async (rawKey: string) => {
  if (cachedKey?.pem === rawKey) {
    return cachedKey.key;
  }
  const pem = normalizePem(rawKey);
  const kind = PEM_HEADER.exec(pem)?.groups?.kind;
  const der = base64ToBytes(pem.replace(PEM_BODY, ""));
  const pkcs8 = kind === "RSA PRIVATE KEY" ? pkcs1ToPkcs8(der) : der;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pkcs8,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  cachedKey = { pem: rawKey, key };
  return key;
};

const appJwt = async (config: GithubAppConfig) => {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) =>
    base64Url(new TextEncoder().encode(JSON.stringify(value)));
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iat: now - JWT_BACKDATE_SECONDS,
    exp: now + JWT_TTL_SECONDS,
    iss: config.clientId || config.appId,
  })}`;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    await signingKey(config.privateKey),
    new TextEncoder().encode(unsigned)
  );
  return `${unsigned}.${base64Url(new Uint8Array(signature))}`;
};

// ---------------------------------------------------------------------------
// REST

export class GithubApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "GithubApiError";
    this.status = status;
  }
}

/** Per-request timeout for GitHub REST calls. */
export const GITHUB_TIMEOUT_MS = 20_000;
/** Backoff between retries when GitHub doesn't say how long to wait. */
const RETRY_DELAYS_MS = [1000, 3000, 8000] as const;
const RETRY_AFTER_MAX_MS = 20_000;
const RETRY_STATUSES = new Set([429, 502, 503, 504]);
/** Methods GitHub treats as idempotent here: retried on a retryable status. */
const IDEMPOTENT_METHODS = new Set(["GET", "PUT"]);

/** Waits between retries; tests replace `wait` to run without delays. */
export const githubRetry = {
  wait: (ms: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
};

/** Seconds from `retry-after` (capped), or null without one. */
const retryAfterMs = (response: Response): number | null => {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(RETRY_AFTER_MAX_MS, seconds * 1000)
    : null;
};

/** GitHub said "slow down": 429, 5xx gateway errors, or a rate-limited 403. */
const isRetryableResponse = (response: Response): boolean => {
  if (RETRY_STATUSES.has(response.status)) {
    return true;
  }
  return (
    response.status === 403 &&
    (response.headers.get("retry-after") !== null ||
      response.headers.get("x-ratelimit-remaining") === "0")
  );
};

/** A fetch that timed out may have reached GitHub: not safe to repeat a write. */
const isTimeout = (error: unknown): boolean =>
  error instanceof Error &&
  (error.name === "TimeoutError" || error.name === "AbortError");

/**
 * One GitHub REST request with a 20 s timeout. GET and PUT are retried up
 * to 3 times on 429 / 502 / 503 / 504, a rate-limited 403, or a network
 * error; POST, PATCH and DELETE only when `fetch` failed before reaching
 * GitHub. Waits `retry-after` (capped at 20 s) or 1 s, 3 s, 8 s.
 */
const githubRequest = async (
  path: string,
  token: string,
  init: { accept?: string; body?: unknown; method?: string }
): Promise<Response> => {
  const method = (init.method ?? "GET").toUpperCase();
  const idempotent = IDEMPOTENT_METHODS.has(method);
  const url = path.startsWith("https://") ? path : `${API}${path}`;
  for (let attempt = 0; ; attempt += 1) {
    const last = attempt >= RETRY_DELAYS_MS.length;
    const backoff =
      RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
    let response: Response;
    try {
      // biome-ignore lint/performance/noAwaitInLoops: retries are sequential.
      response = await fetch(url, {
        method,
        headers: {
          Accept: init.accept ?? "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "User-Agent": USER_AGENT,
          "X-GitHub-Api-Version": API_VERSION,
          ...(init.body === undefined
            ? {}
            : { "Content-Type": "application/json" }),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
      });
    } catch (error) {
      const retryable = idempotent || !isTimeout(error);
      if (last || !retryable) {
        throw error;
      }
      await githubRetry.wait(backoff);
      continue;
    }
    if (last || !idempotent || !isRetryableResponse(response)) {
      return response;
    }
    await response.body?.cancel().catch(() => undefined);
    await githubRetry.wait(retryAfterMs(response) ?? backoff);
  }
};

const errorFrom = (response: Response, body: unknown): GithubApiError => {
  const message =
    body && typeof body === "object" && "message" in body
      ? String(body.message)
      : response.statusText;
  return new GithubApiError(
    response.status,
    `GitHub ${response.status}: ${message}`
  );
};

export const githubFetch = async (
  path: string,
  token: string,
  init: { method?: string; body?: unknown } = {}
): Promise<unknown> => {
  const response = await githubRequest(path, token, init);
  if (response.status === 204) {
    return null;
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw errorFrom(response, body);
  }
  return body;
};

/** A GET whose response is text (job logs; redirects are followed). */
export const githubFetchText = async (
  path: string,
  token: string
): Promise<string> => {
  const response = await githubRequest(path, token, {});
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    throw errorFrom(response, body);
  }
  return await response.text();
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const str = (value: unknown) => (typeof value === "string" ? value : undefined);
const num = (value: unknown) => (typeof value === "number" ? value : undefined);
const time = (value: unknown) => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? undefined : parsed;
};

export interface GithubInstallation {
  accountAvatarUrl: string | undefined;
  accountLogin: string;
  accountType: "User" | "Organization";
  installationId: number;
  repositorySelection: "all" | "selected";
  suspendedAt: number | undefined;
}

const parseInstallation = (raw: unknown): GithubInstallation | null => {
  if (!(isRecord(raw) && isRecord(raw.account))) {
    return null;
  }
  const installationId = num(raw.id);
  const accountLogin = str(raw.account.login) ?? str(raw.account.slug);
  if (installationId === undefined || !accountLogin) {
    return null;
  }
  return {
    installationId,
    accountLogin,
    accountType: raw.account.type === "Organization" ? "Organization" : "User",
    accountAvatarUrl: str(raw.account.avatar_url),
    repositorySelection:
      raw.repository_selection === "selected" ? "selected" : "all",
    suspendedAt: time(raw.suspended_at),
  };
};

export interface GithubRepo {
  cloneUrl: string;
  defaultBranch: string;
  description: string | undefined;
  fullName: string;
  githubRepoId: number;
  htmlUrl: string;
  language: string | undefined;
  name: string;
  owner: string;
  private: boolean;
  pushedAt: number | undefined;
}

const parseRepo = (raw: unknown): GithubRepo | null => {
  if (!(isRecord(raw) && isRecord(raw.owner))) {
    return null;
  }
  const githubRepoId = num(raw.id);
  const name = str(raw.name);
  const owner = str(raw.owner.login);
  if (githubRepoId === undefined || !name || !owner) {
    return null;
  }
  const fullName = str(raw.full_name) ?? `${owner}/${name}`;
  return {
    githubRepoId,
    name,
    owner,
    fullName,
    description: str(raw.description) || undefined,
    defaultBranch: str(raw.default_branch) ?? "main",
    private: raw.private === true,
    language: str(raw.language) || undefined,
    htmlUrl: str(raw.html_url) ?? `https://github.com/${fullName}`,
    cloneUrl: str(raw.clone_url) ?? `https://github.com/${fullName}.git`,
    pushedAt: time(raw.pushed_at),
  };
};

/**
 * Permissions a token asks for that an older installation may not have
 * accepted yet (GitHub then refuses the whole token with 422): asked for
 * when granted, dropped otherwise. Reads that need them report what they
 * couldn't see (`listCommitChecksDetailed`).
 */
const OPTIONAL_PERMISSIONS = ["statuses"] as const;

/**
 * `permissions` without the optional ones, or null when it asks for none
 * (nothing to drop when GitHub refuses the token).
 */
export const withoutOptionalPermissions = (
  permissions: Record<string, "read" | "write">
): Record<string, "read" | "write"> | null => {
  const optional: readonly string[] = OPTIONAL_PERMISSIONS;
  const entries = Object.entries(permissions);
  const kept = entries.filter(([name]) => !optional.includes(name));
  return kept.length === entries.length ? null : Object.fromEntries(kept);
};

const requestToken = async (
  config: GithubAppConfig,
  installationId: number,
  options: {
    permissions?: Record<string, "read" | "write">;
    repositoryIds?: number[];
  }
) =>
  await githubFetch(
    `/app/installations/${installationId}/access_tokens`,
    await appJwt(config),
    {
      method: "POST",
      body: {
        ...(options.repositoryIds
          ? { repository_ids: options.repositoryIds }
          : {}),
        ...(options.permissions ? { permissions: options.permissions } : {}),
      },
    }
  );

/** Short-lived (1h) token for one installation, optionally narrowed to some repositories and permissions. */
export const installationToken = async (
  config: GithubAppConfig,
  installationId: number,
  options: {
    permissions?: Record<string, "read" | "write">;
    repositoryIds?: number[];
  } = {}
) => {
  let body: unknown;
  try {
    body = await requestToken(config, installationId, options);
  } catch (error) {
    const narrowed = options.permissions
      ? withoutOptionalPermissions(options.permissions)
      : null;
    const notGranted = error instanceof GithubApiError && error.status === 422;
    if (!(notGranted && narrowed)) {
      throw error;
    }
    // The installation hasn't accepted an optional permission yet.
    body = await requestToken(config, installationId, {
      ...options,
      permissions: narrowed,
    });
  }
  const token = isRecord(body) ? str(body.token) : undefined;
  if (!token) {
    throw new GithubApiError(502, "GitHub returned no installation token.");
  }
  return token;
};

/** The App's view of one installation (account, selection, suspension). */
export const fetchInstallation = async (
  config: GithubAppConfig,
  installationId: number
) => {
  const parsed = parseInstallation(
    await githubFetch(
      `/app/installations/${installationId}`,
      await appJwt(config)
    )
  );
  if (!parsed) {
    throw new GithubApiError(
      502,
      "GitHub returned an unreadable installation."
    );
  }
  return parsed;
};

/** Repositories an installation token can reach, most recently pushed first. */
export const listInstallationRepos = async (token: string) => {
  const repos: GithubRepo[] = [];
  for (let page = 1; page <= MAX_REPO_PAGES; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: pages are sequential (stop at the first short page).
    const body = await githubFetch(
      `/installation/repositories?per_page=${PER_PAGE}&page=${page}`,
      token
    );
    const items =
      isRecord(body) && Array.isArray(body.repositories)
        ? body.repositories
        : [];
    for (const item of items) {
      const repo = parseRepo(item);
      if (repo) {
        repos.push(repo);
      }
    }
    if (items.length < PER_PAGE) {
      break;
    }
  }
  return repos.sort((a, b) => (b.pushedAt ?? 0) - (a.pushedAt ?? 0));
};

/** Exchanges the install-time OAuth code for a user-to-server token. */
export const exchangeUserCode = async (
  config: GithubAppConfig,
  code: string
) => {
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": USER_AGENT,
    },
    body: JSON.stringify({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
    }),
  });
  const body: unknown = await response.json().catch(() => null);
  const token = isRecord(body) ? str(body.access_token) : undefined;
  if (!(response.ok && token)) {
    const reason = isRecord(body)
      ? (str(body.error_description) ?? str(body.error))
      : undefined;
    throw new GithubApiError(
      response.status,
      `GitHub code exchange failed: ${reason ?? response.statusText}`
    );
  }
  return token;
};

/** Installations of this App the user can access (proves they may bind one). */
export const findUserInstallation = async (
  userToken: string,
  installationId: number
) => {
  for (let page = 1; page <= MAX_INSTALLATION_PAGES; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: pages are sequential (stop at the first short page).
    const body = await githubFetch(
      `/user/installations?per_page=${PER_PAGE}&page=${page}`,
      userToken
    );
    const items =
      isRecord(body) && Array.isArray(body.installations)
        ? body.installations
        : [];
    for (const item of items) {
      const parsed = parseInstallation(item);
      if (parsed?.installationId === installationId) {
        return parsed;
      }
    }
    if (items.length < PER_PAGE) {
      break;
    }
  }
  return null;
};

/** Avatar of the person behind a user token, or null when GitHub won't say. */
export const fetchTokenUserAvatar = async (
  userToken: string
): Promise<string | null> => {
  const body = await githubFetch("/user", userToken).catch(() => null);
  return (isRecord(body) ? str(body.avatar_url) : undefined) ?? null;
};

/** Best-effort revoke of the one-off user token (we only needed it to verify access). */
export const revokeUserToken = async (
  config: GithubAppConfig,
  userToken: string
) => {
  try {
    await fetch(
      `${API}/applications/${encodeURIComponent(config.clientId)}/token`,
      {
        method: "DELETE",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`,
          "User-Agent": USER_AGENT,
          "X-GitHub-Api-Version": API_VERSION,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ access_token: userToken }),
      }
    );
  } catch {
    // The token expires on its own (8h); nothing else depends on revoking it.
  }
};

// ---------------------------------------------------------------------------
// Pull requests (threads: `open_pull_request`)

export interface GithubPullRequest {
  additions: number;
  changedFiles: number;
  deletions: number;
  draft: boolean;
  htmlUrl: string;
  number: number;
  title: string;
}

const parsePullRequest = (raw: unknown): GithubPullRequest | null => {
  if (!isRecord(raw)) {
    return null;
  }
  const number = num(raw.number);
  const htmlUrl = str(raw.html_url);
  if (number === undefined || !htmlUrl) {
    return null;
  }
  return {
    number,
    htmlUrl,
    title: str(raw.title) ?? `#${number}`,
    draft: raw.draft === true,
    additions: num(raw.additions) ?? 0,
    deletions: num(raw.deletions) ?? 0,
    changedFiles: num(raw.changed_files) ?? 0,
  };
};

export const repoPath = (fullName: string) =>
  fullName
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");

/** The open pull request from `head` (a branch of the same repository), if any. */
export const findOpenPullRequest = async (
  token: string,
  fullName: string,
  head: string
): Promise<GithubPullRequest | null> => {
  const owner = fullName.split("/")[0] ?? "";
  const body = await githubFetch(
    `/repos/${repoPath(fullName)}/pulls?state=open&head=${encodeURIComponent(`${owner}:${head}`)}&per_page=1`,
    token
  );
  const first = Array.isArray(body) ? body[0] : undefined;
  if (!first) {
    return null;
  }
  // The list omits the diff stats; read the PR itself.
  const number = isRecord(first) ? num(first.number) : undefined;
  if (number === undefined) {
    return null;
  }
  return parsePullRequest(
    await githubFetch(`/repos/${repoPath(fullName)}/pulls/${number}`, token)
  );
};

const DRAFTS_UNSUPPORTED = /draft.*not supported|not supported.*draft/iu;

/**
 * Opens a pull request from `head` into `base`. When one is already open from
 * that branch (GitHub 422), returns that one instead.
 */
export const createPullRequest = async (
  token: string,
  fullName: string,
  input: {
    base: string;
    body: string;
    draft?: boolean;
    head: string;
    title: string;
  }
): Promise<GithubPullRequest & { draftUnsupported?: boolean }> => {
  const post = async (draft: boolean): Promise<GithubPullRequest> => {
    const parsed = parsePullRequest(
      await githubFetch(`/repos/${repoPath(fullName)}/pulls`, token, {
        method: "POST",
        body: {
          title: input.title,
          body: input.body,
          head: input.head,
          base: input.base,
          draft,
        },
      })
    );
    if (!parsed) {
      throw new GithubApiError(
        502,
        "GitHub returned an unreadable pull request."
      );
    }
    return parsed;
  };
  try {
    return await post(input.draft ?? false);
  } catch (error) {
    if (!(error instanceof GithubApiError && error.status === 422)) {
      throw error;
    }
    const existing = await findOpenPullRequest(token, fullName, input.head);
    if (existing) {
      return existing;
    }
    if ((input.draft ?? false) && DRAFTS_UNSUPPORTED.test(error.message)) {
      // A private repository on a plan without draft PRs: open a normal one.
      return { ...(await post(false)), draftUnsupported: true };
    }
    throw error;
  }
};

/** One pull request by number, with its state (open/closed/merged). */
export interface GithubPullRequestState extends GithubPullRequest {
  headSha?: string;
  merged: boolean;
  nodeId?: string;
  state: "closed" | "open";
}

export const getPullRequest = async (
  token: string,
  fullName: string,
  number: number
): Promise<GithubPullRequestState | null> => {
  const raw = await githubFetch(
    `/repos/${repoPath(fullName)}/pulls/${number}`,
    token
  );
  const parsed = parsePullRequest(raw);
  if (!(parsed && isRecord(raw))) {
    return null;
  }
  const head = isRecord(raw.head) ? raw.head : {};
  return {
    ...parsed,
    state: raw.state === "closed" ? "closed" : "open",
    merged: raw.merged === true || typeof raw.merged_at === "string",
    nodeId: str(raw.node_id),
    headSha: str(head.sha),
  };
};

/** Marks a draft pull request ready for review (GraphQL; REST can't). */
export const markPullRequestReady = async (
  token: string,
  nodeId: string
): Promise<void> => {
  const body = await githubFetch("https://api.github.com/graphql", token, {
    method: "POST",
    body: {
      query:
        "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }",
      variables: { id: nodeId },
    },
  });
  const errors =
    isRecord(body) && Array.isArray(body.errors) ? body.errors : [];
  const [first] = errors;
  if (first) {
    const message =
      isRecord(first) && typeof first.message === "string"
        ? first.message
        : "GitHub refused the change.";
    throw new GithubApiError(422, `GitHub: ${message}`);
  }
};

/** A branch's head commit (sha + committer date in ms), or null if missing. */
export const getBranchHead = async (
  token: string,
  fullName: string,
  branch: string
): Promise<{ committedAt?: number; sha: string } | null> => {
  try {
    const raw = await githubFetch(
      `/repos/${repoPath(fullName)}/branches/${encodeURIComponent(branch)}`,
      token
    );
    const commit = isRecord(raw) && isRecord(raw.commit) ? raw.commit : null;
    const sha = commit ? str(commit.sha) : undefined;
    if (!sha) {
      return null;
    }
    const inner = commit && isRecord(commit.commit) ? commit.commit : null;
    const committer =
      inner && isRecord(inner.committer) ? inner.committer : null;
    return { sha, committedAt: committer ? time(committer.date) : undefined };
  } catch (error) {
    if (error instanceof GithubApiError && error.status === 404) {
      return null;
    }
    throw error;
  }
};

export interface GithubCheck {
  /** `check:<id>` or `status:<context>`. */
  key: string;
  name: string;
  /** `skipped`: concluded skipped or neutral (neither passed nor failed). */
  status: "failed" | "passed" | "running" | "skipped";
}

/** A check with what CI-failure details need (githubChecks.ts). */
export interface GithubCheckDetail extends GithubCheck {
  /** Slug of the app that ran a check run (`github-actions`, ...). */
  app?: string;
  /** Check run id (also the Actions job id), absent for commit statuses. */
  checkRunId?: number;
  /** Commit status description, or the check run's output title. */
  description?: string;
  /** Check run output summary. */
  summary?: string;
  /** Where the check's details live (status target URL / details URL). */
  url?: string;
}

const CHECK_FAILED = new Set([
  "failure",
  "timed_out",
  "startup_failure",
  "cancelled",
  "action_required",
]);
const CHECK_SKIPPED = new Set(["skipped", "neutral"]);
const MAX_CHECK_RUNS = 100;
/** Check-run pages read per commit (up to 500 check runs). */
const MAX_CHECK_PAGES = 5;
const DETAIL_MAX = 2000;

/** One check run from the Checks API (null when malformed). */
export const parseCheckRun = (run: unknown): GithubCheckDetail | null => {
  const id = isRecord(run) ? num(run.id) : undefined;
  if (!isRecord(run) || id === undefined) {
    return null;
  }
  const conclusion = str(run.conclusion) ?? "";
  let status: GithubCheck["status"] = "running";
  if (str(run.status) === "completed") {
    if (CHECK_FAILED.has(conclusion)) {
      status = "failed";
    } else if (CHECK_SKIPPED.has(conclusion)) {
      status = "skipped";
    } else {
      status = "passed";
    }
  }
  const output = isRecord(run.output) ? run.output : null;
  const app = isRecord(run.app) ? str(run.app.slug) : undefined;
  const title = output ? str(output.title) : undefined;
  const summary = output ? str(output.summary) : undefined;
  const url = str(run.details_url) ?? str(run.html_url);
  return {
    key: `check:${id}`,
    name: str(run.name) ?? "check",
    status,
    checkRunId: id,
    ...(app ? { app } : {}),
    ...(title ? { description: title.slice(0, DETAIL_MAX) } : {}),
    ...(summary ? { summary: summary.slice(0, DETAIL_MAX) } : {}),
    ...(url ? { url } : {}),
  };
};

const STATUS_STATES: Record<string, GithubCheck["status"]> = {
  success: "passed",
  failure: "failed",
  error: "failed",
};

const parseCommitStatus = (entry: unknown): GithubCheckDetail | null => {
  const context = isRecord(entry) ? str(entry.context) : undefined;
  if (!(isRecord(entry) && context)) {
    return null;
  }
  const description = str(entry.description);
  const url = str(entry.target_url);
  return {
    key: `status:${context}`,
    name: context,
    status: STATUS_STATES[str(entry.state) ?? ""] ?? "running",
    ...(description ? { description: description.slice(0, DETAIL_MAX) } : {}),
    ...(url ? { url } : {}),
  };
};

/**
 * Stands in for the commit statuses when the token can't read them (the
 * GitHub App lacks "Commit statuses: read", or the installation hasn't
 * accepted it): a running check, so CI reads as pending rather than as
 * "no statuses". Its name says what a person has to grant.
 */
export const STATUSES_UNREADABLE_KEY = "statuses:unreadable";
export const STATUSES_UNREADABLE_NAME =
  'commit statuses (unreadable: the GitHub App needs the "Commit statuses: read" permission)';

const statusesUnreadable = (): GithubCheckDetail => ({
  key: STATUSES_UNREADABLE_KEY,
  name: STATUSES_UNREADABLE_NAME,
  status: "running",
  description:
    'GitHub refused to list this commit\'s statuses. Grant the GitHub App "Commit statuses: read" (and accept it on the installation) so status-based CI counts.',
});

const RATE_LIMITED = /rate limit/iu;

const listOf = (body: unknown, field: string): unknown[] => {
  const value = isRecord(body) ? body[field] : undefined;
  return Array.isArray(value) ? value : [];
};

/**
 * CI for one commit with details: its check runs (Checks API, up to five
 * pages of 100) plus commit statuses (legacy Status API). Statuses the
 * token can't read (403/404) become one running `STATUSES_UNREADABLE_KEY`
 * check, so a failing status is never mistaken for no status.
 */
export const listCommitChecksDetailed = async (
  token: string,
  fullName: string,
  sha: string
): Promise<GithubCheckDetail[]> => {
  const base = `/repos/${repoPath(fullName)}/commits/${encodeURIComponent(sha)}`;
  const checks: GithubCheckDetail[] = [];
  for (let page = 1; page <= MAX_CHECK_PAGES; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: pages are read in order until a short one.
    const body = await githubFetch(
      `${base}/check-runs?per_page=${MAX_CHECK_RUNS}&filter=latest&page=${page}`,
      token
    );
    const runs = listOf(body, "check_runs");
    for (const run of runs) {
      const check = parseCheckRun(run);
      if (check) {
        checks.push(check);
      }
    }
    if (runs.length < MAX_CHECK_RUNS) {
      break;
    }
  }
  try {
    const combined = await githubFetch(
      `${base}/status?per_page=${MAX_CHECK_RUNS}`,
      token
    );
    for (const entry of listOf(combined, "statuses")) {
      const check = parseCommitStatus(entry);
      if (check) {
        checks.push(check);
      }
    }
  } catch (error) {
    // Commit statuses need the "Commit statuses" permission. A rate limit
    // is transient: the read fails and is retried.
    const unreadable =
      error instanceof GithubApiError &&
      (error.status === 403 || error.status === 404) &&
      !RATE_LIMITED.test(error.message);
    if (!unreadable) {
      throw error;
    }
    checks.push(statusesUnreadable());
  }
  return checks;
};

/** CI for one commit: `{ key, name, status }` per check run and status. */
export const listCommitChecks = async (
  token: string,
  fullName: string,
  sha: string
): Promise<GithubCheck[]> =>
  (await listCommitChecksDetailed(token, fullName, sha)).map(
    ({ key, name, status }) => ({ key, name, status })
  );

/** Commits read back from a branch head looking for settled CI. */
const MAX_BASE_COMMITS = 5;

export interface CommitChecks {
  checks: GithubCheck[];
  sha: string;
}

/**
 * The newest `MAX_BASE_COMMITS` commits of `branch` with their checks,
 * newest first, stopping at the first one whose checks are all done
 * (`settled`). `settled` is null when none of them qualifies.
 */
export const recentBranchChecks = async (
  token: string,
  fullName: string,
  branch: string
): Promise<{ commits: CommitChecks[]; settled: CommitChecks | null }> => {
  const body = await githubFetch(
    `/repos/${repoPath(fullName)}/commits?sha=${encodeURIComponent(branch)}&per_page=${MAX_BASE_COMMITS}`,
    token
  );
  const shas = (Array.isArray(body) ? body : [])
    .map((commit) => (isRecord(commit) ? str(commit.sha) : undefined))
    .filter((sha): sha is string => sha !== undefined)
    .slice(0, MAX_BASE_COMMITS);
  const commits: CommitChecks[] = [];
  for (const sha of shas) {
    // Unreadable statuses would keep every base commit unsettled; the base
    // is read from its check runs alone then (a missed base failure only
    // makes a head failure look like the branch's own).
    // biome-ignore lint/performance/noAwaitInLoops: newest first, stops at the first settled commit.
    const checks = (await listCommitChecks(token, fullName, sha)).filter(
      (check) => check.key !== STATUSES_UNREADABLE_KEY
    );
    const entry = { sha, checks };
    commits.push(entry);
    const done =
      checks.length > 0 && checks.every((check) => check.status !== "running");
    if (done) {
      return { commits, settled: entry };
    }
  }
  return { commits, settled: null };
};

// ---------------------------------------------------------------------------
// Merging (threads: `merge_pull_request`, orchestratorMerge.ts)

/** Installation token scope for merging: write contents + PRs, read checks and statuses. */
export const MERGE_PERMISSIONS: Record<string, "read" | "write"> = {
  checks: "read",
  contents: "write",
  pull_requests: "write",
  statuses: "read",
};

export type MergeMethod = "merge" | "rebase" | "squash";

/**
 * Merges a pull request (REST PUT /pulls/{n}/merge). `sha` makes GitHub
 * refuse (409) when the head moved since it was checked.
 */
export const mergePullRequest = async (
  token: string,
  fullName: string,
  number: number,
  input: { method: MergeMethod; sha?: string }
): Promise<{ merged: boolean; sha?: string }> => {
  const body = await githubFetch(
    `/repos/${repoPath(fullName)}/pulls/${number}/merge`,
    token,
    {
      method: "PUT",
      body: {
        merge_method: input.method,
        ...(input.sha ? { sha: input.sha } : {}),
      },
    }
  );
  return {
    merged: isRecord(body) && body.merged === true,
    sha: isRecord(body) ? str(body.sha) : undefined,
  };
};
