// Merge-gate refusals the merge tool (orchestratorMerge.ts) checks before
// merging, in every permission mode including Bypass:
// - reviews: a maintainer's latest review requesting changes, or review
//   feedback the lead hasn't read yet (`reviewRefusal`);
// - risk: lockfiles, dependency manifests, migrations, CI config, root
//   config or a large diff need a person's merge approval (`riskRefusal`);
// - waivers: which failing checks a `ci_scope` decision names exactly
//   (`waivedCheckNames`, `waiverAllowed`).
// Plus the GitHub reads they need. A read that fails refuses the merge; it
// never allows it.

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import type { BaseHealth } from "./baseHealth";
import { needsBaseRefresh } from "./baseHealth";
import type { GithubCheck } from "./github";
import { githubFetch, listCommitChecks, repoPath } from "./github";

/** A merge approval, for the overrides below (resolved by a person). */
export interface ApprovalTime {
  resolvedAt: number;
}

// ---- Merge approvals -------------------------------------------------------------------

const LEADING_AT = /^@+/u;
/** Approval rows read per thread when looking for a merge approval. */
const MAX_APPROVALS = 20;

type ApprovalRow = Extract<Doc<"threadActivities">, { type: "approval" }>;

const handleOf = (value: string) => value.trim().replace(LEADING_AT, "");

/** Whether an approval purpose is a merge approval for this worker. */
export const isMergeApproval = (purpose: unknown, agentKey: string) => {
  if (typeof purpose !== "object" || purpose === null) {
    return false;
  }
  const { kind, agent } = purpose as { agent?: unknown; kind?: unknown };
  return (
    kind === "merge" &&
    typeof agent === "string" &&
    handleOf(agent) === handleOf(agentKey)
  );
};

export interface MergeApprovals {
  /** The newest approved, unused merge approval for the worker. */
  approved: { id: Id<"threadActivities">; resolvedAt: number } | null;
  /** A merge approval for the worker is still waiting for an answer. */
  pending: boolean;
}

/**
 * A person's merge approvals for a worker on a thread (any permission
 * mode): the merge gate and mark_pr_ready both honour the approved one
 * when it came after the PR's latest push.
 */
export const mergeApprovalsFor = async (
  ctx: Pick<QueryCtx, "db">,
  threadId: Id<"threads">,
  agentKey: string
): Promise<MergeApprovals> => {
  const rows = (
    await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", threadId).eq("type", "approval")
      )
      .order("desc")
      .take(MAX_APPROVALS)
  ).filter(
    (row): row is ApprovalRow =>
      row.type === "approval" && isMergeApproval(row.purpose, agentKey)
  );
  const approved = rows.find(
    (row) => row.state === "approved" && row.consumedAt === undefined
  );
  return {
    approved: approved
      ? { id: approved._id, resolvedAt: approved.resolvedAt ?? approved.at }
      : null,
    pending: rows.some((row) => row.state === "pending"),
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const str = (value: unknown) => (typeof value === "string" ? value : undefined);
const num = (value: unknown) => (typeof value === "number" ? value : undefined);

const PER_PAGE = 100;
const MAX_REVIEW_PAGES = 3;
const MAX_FILE_PAGES = 5;

/** Up to `maxPages` pages of a GitHub list endpoint (an array body). */
const listPages = async (
  token: string,
  path: string,
  maxPages: number
): Promise<unknown[]> => {
  const items: unknown[] = [];
  for (let page = 1; page <= maxPages; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: pages in order, stops on the last.
    const body = await githubFetch(
      `${path}?per_page=${PER_PAGE}&page=${page}`,
      token
    );
    const batch = Array.isArray(body) ? body : [];
    items.push(...batch);
    if (batch.length < PER_PAGE) {
      break;
    }
  }
  return items;
};

// ---- Reviews -------------------------------------------------------------------------

export interface PrReview {
  /** GitHub author_association (OWNER, MEMBER, CONTRIBUTOR, NONE, ...). */
  association: string;
  isBot: boolean;
  login: string;
  /** APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED, PENDING. */
  state: string;
  submittedAt?: number;
}

const MAINTAINERS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const DECISIVE_STATES = new Set(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"]);
const BOT_SUFFIX = "[bot]";

const parseReview = (raw: unknown): PrReview | null => {
  if (!isRecord(raw)) {
    return null;
  }
  const user = isRecord(raw.user) ? raw.user : {};
  const login = str(user.login);
  if (!login) {
    return null;
  }
  const submitted = str(raw.submitted_at);
  const submittedAt = submitted ? Date.parse(submitted) : Number.NaN;
  return {
    login,
    isBot: user.type === "Bot" || login.endsWith(BOT_SUFFIX),
    association: str(raw.author_association) ?? "NONE",
    state: str(raw.state) ?? "",
    submittedAt: Number.isNaN(submittedAt) ? undefined : submittedAt,
  };
};

/** The PR's reviews (up to 300), oldest first; throws when unreadable. */
export const fetchPrReviews = async (
  token: string,
  fullName: string,
  number: number
): Promise<PrReview[]> => {
  const raw = await listPages(
    token,
    `/repos/${repoPath(fullName)}/pulls/${number}/reviews`,
    MAX_REVIEW_PAGES
  );
  return raw
    .map(parseReview)
    .filter((review): review is PrReview => review !== null);
};

/**
 * Each maintainer's latest decisive review (approved, changes requested or
 * dismissed). Outsiders, bots, comments and pending reviews don't count.
 */
export const latestMaintainerReviews = (
  reviews: readonly PrReview[]
): PrReview[] => {
  const latest = new Map<string, PrReview>();
  for (const review of reviews) {
    const counts =
      MAINTAINERS.has(review.association) &&
      !review.isBot &&
      DECISIVE_STATES.has(review.state);
    if (!counts) {
      continue;
    }
    const previous = latest.get(review.login);
    const newer =
      !previous || (review.submittedAt ?? 0) >= (previous.submittedAt ?? 0);
    if (newer) {
      latest.set(review.login, review);
    }
  }
  return [...latest.values()];
};

/** Why the PR can't merge because of its reviews; null = no objection. */
export const reviewRefusal = async (input: {
  /** A person's merge approval, if any. */
  approval: ApprovalTime | null;
  number: number;
  readReviews: () => Promise<PrReview[]>;
  /** The session has review feedback not yet delivered to the lead. */
  undeliveredFeedback: boolean;
}): Promise<string | null> => {
  const pr = `PR #${input.number}`;
  if (input.undeliveredFeedback) {
    return `New review comments on ${pr} have not been read yet. Wait for them (they arrive as an event), read them (read_pr_feedback), then decide.`;
  }
  let reviews: PrReview[];
  try {
    reviews = await input.readReviews();
  } catch {
    return `Couldn't read the reviews on ${pr}; try again.`;
  }
  const blocking = latestMaintainerReviews(reviews).filter(
    (review) =>
      review.state === "CHANGES_REQUESTED" &&
      !(
        input.approval &&
        review.submittedAt !== undefined &&
        input.approval.resolvedAt > review.submittedAt
      )
  );
  const [first] = blocking;
  if (!first) {
    return null;
  }
  return `@${first.login} requested changes on ${pr}. Read the review (read_pr_feedback), have the worker address it, and merge only after they approve or a person approves the merge.`;
};

// ---- Risk ------------------------------------------------------------------------------

export interface PrFile {
  additions: number;
  deletions: number;
  filename: string;
  status: string;
}

export type RiskFlag =
  | "ci-config"
  | "dependencies"
  | "large"
  | "lockfile"
  | "migration"
  | "root-config";

export interface RiskFinding {
  /** One example path (or the size, for `large`). */
  example: string;
  flag: RiskFlag;
}

const MAX_FILES = 15;
const MAX_CHANGED_LINES = 600;

const LOCKFILES = new Set([
  "bun.lockb",
  "bun.lock",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "Cargo.lock",
  "poetry.lock",
  "uv.lock",
  "Gemfile.lock",
  "go.sum",
]);
const MANIFESTS = new Set([
  "package.json",
  "pyproject.toml",
  "Cargo.toml",
  "go.mod",
  "Gemfile",
]);
const REQUIREMENTS = /^requirements.*\.txt$/u;
const MIGRATION_SEGMENTS = new Set(["migrations", "migrate"]);
const SQL = /\.sql$/u;
const ROOT_CONFIGS = [
  /\.config\./u,
  /^\.eslintrc/u,
  /^tsconfig.*\.json$/u,
  /^biome\.json/u,
  /^turbo\.json$/u,
  /^nx\.json$/u,
];

const segmentsOf = (path: string) => path.split("/");

const fileFlag = (path: string): RiskFlag | null => {
  const segments = segmentsOf(path);
  const name = segments.at(-1) ?? path;
  if (LOCKFILES.has(name)) {
    return "lockfile";
  }
  if (MANIFESTS.has(name) || REQUIREMENTS.test(name)) {
    return "dependencies";
  }
  const migration =
    segments.some((segment) => MIGRATION_SEGMENTS.has(segment)) ||
    SQL.test(name) ||
    name === "schema.prisma";
  if (migration) {
    return "migration";
  }
  const ciConfig =
    path.startsWith(".github/workflows/") ||
    path === ".gitlab-ci.yml" ||
    path.startsWith(".circleci/");
  if (ciConfig) {
    return "ci-config";
  }
  if (segments.length === 1 && ROOT_CONFIGS.some((rule) => rule.test(name))) {
    return "root-config";
  }
  return null;
};

/** Each risk flag the PR's files raise, with one example path. */
export const riskFindings = (files: readonly PrFile[]): RiskFinding[] => {
  const found = new Map<RiskFlag, string>();
  for (const file of files) {
    const flag = fileFlag(file.filename);
    if (flag && !found.has(flag)) {
      found.set(flag, file.filename);
    }
  }
  const lines = files.reduce(
    (sum, file) => sum + file.additions + file.deletions,
    0
  );
  if (files.length > MAX_FILES || lines > MAX_CHANGED_LINES) {
    found.set("large", `${files.length} files, ${lines} changed lines`);
  }
  return [...found].map(([flag, example]) => ({ flag, example }));
};

/** The risk flags a PR's files raise (empty = a small, ordinary change). */
export const riskFlags = (files: readonly PrFile[]): RiskFlag[] =>
  riskFindings(files).map((finding) => finding.flag);

const parseFile = (raw: unknown): PrFile | null => {
  const filename = isRecord(raw) ? str(raw.filename) : undefined;
  if (!(isRecord(raw) && filename)) {
    return null;
  }
  return {
    filename,
    status: str(raw.status) ?? "modified",
    additions: num(raw.additions) ?? 0,
    deletions: num(raw.deletions) ?? 0,
  };
};

/** The PR's changed files (up to 500); throws when unreadable. */
export const fetchPrFiles = async (
  token: string,
  fullName: string,
  number: number
): Promise<PrFile[]> => {
  const raw = await listPages(
    token,
    `/repos/${repoPath(fullName)}/pulls/${number}/files`,
    MAX_FILE_PAGES
  );
  return raw.map(parseFile).filter((file): file is PrFile => file !== null);
};

/**
 * Why the PR can't merge because of what it touches; null = no objection.
 * `approval` is a person's merge approval given after the latest push (any
 * merge approval counts, with or without a CI override).
 */
export const riskRefusal = async (input: {
  approval: ApprovalTime | null;
  number: number;
  readFiles: () => Promise<PrFile[]>;
}): Promise<string | null> => {
  const pr = `PR #${input.number}`;
  let files: PrFile[];
  try {
    files = await input.readFiles();
  } catch {
    return `Couldn't read the files changed in ${pr}; try again.`;
  }
  const findings = riskFindings(files);
  if (findings.length === 0 || input.approval) {
    return null;
  }
  const touched = findings
    .map((finding) => `${finding.flag} (${finding.example})`)
    .join(", ");
  return `${pr} touches ${touched}. A person has to approve this merge: request_approval with purpose {kind: "merge", agent} and name these in the question.`;
};

// ---- CI waivers --------------------------------------------------------------------------

const BACKTICKED = /`(?<name>[^`\n]+)`/gu;

/**
 * Check names a `ci_scope` decision waives: its `checks` list plus every
 * backtick-quoted token in its text. Free text never waives.
 */
export const waivedCheckNames = (
  decision: { checks?: readonly string[]; text: string } | undefined
): string[] => {
  if (!decision) {
    return [];
  }
  const quoted = [...decision.text.matchAll(BACKTICKED)]
    .map((match) => match.groups?.name?.trim() ?? "")
    .filter((name) => name.length > 0);
  return [...new Set([...(decision.checks ?? []), ...quoted])];
};

/** Whether a failing check may be waived: exact, case-sensitive name. */
export const waiverAllowed = (input: {
  checkName: string;
  waived: readonly string[];
}): boolean => input.waived.includes(input.checkName);

// ---- Base branch -------------------------------------------------------------------------

const MAX_BASE_COMMITS = 5;

/**
 * Checks of the newest commit on `branch` whose checks are all done (up to
 * five commits back), so a merge that just landed and is still running CI
 * doesn't hide what was already red. Empty when none qualifies or GitHub
 * can't be read: unverified, so failures keep blocking.
 */
export const settledBaseChecks = async (
  token: string,
  fullName: string,
  branch: string
): Promise<GithubCheck[]> => {
  try {
    const body = await githubFetch(
      `/repos/${repoPath(fullName)}/commits?sha=${encodeURIComponent(branch)}&per_page=${MAX_BASE_COMMITS}`,
      token
    );
    const shas = (Array.isArray(body) ? body : [])
      .map((commit) => (isRecord(commit) ? str(commit.sha) : undefined))
      .filter((sha): sha is string => sha !== undefined)
      .slice(0, MAX_BASE_COMMITS);
    for (const sha of shas) {
      // biome-ignore lint/performance/noAwaitInLoops: newest first, stops at the first settled commit.
      const checks = await listCommitChecks(token, fullName, sha);
      const done =
        checks.length > 0 &&
        checks.every((check) => String(check.status) !== "running");
      if (done) {
        return checks;
      }
    }
    return [];
  } catch {
    return [];
  }
};

/**
 * Names failing on the base branch, to tell pre-existing failures from the
 * ones a branch caused (merge gate, mark_pr_ready): the stored base health
 * (baseHealth.ts) while it is fresh, else a live read of the newest settled
 * base commit, falling back to the stored state when that read finds
 * nothing.
 */
export const baseFailingNames = async (input: {
  branch?: string;
  fullName: string;
  health?: Pick<BaseHealth, "checkedAt" | "failingChecks" | "state">;
  now: number;
  token: string;
}): Promise<string[]> => {
  const { health } = input;
  const stored = health?.state === "red" ? health.failingChecks : [];
  const fresh =
    health !== undefined &&
    health.state !== "unknown" &&
    !needsBaseRefresh(health, input.now);
  if (fresh || !input.branch) {
    return stored;
  }
  const checks = await settledBaseChecks(
    input.token,
    input.fullName,
    input.branch
  );
  if (checks.length === 0) {
    return stored;
  }
  return checks
    .filter((check) => check.status === "failed")
    .map((check) => check.name);
};

/** The PR's mergeable state and base branch, read after GitHub refused a merge. */
export const fetchMergeableState = async (
  token: string,
  fullName: string,
  number: number
): Promise<{ base?: string; mergeableState?: string }> => {
  try {
    const raw = await githubFetch(
      `/repos/${repoPath(fullName)}/pulls/${number}`,
      token
    );
    if (!isRecord(raw)) {
      return {};
    }
    const base = isRecord(raw.base) ? str(raw.base.ref) : undefined;
    return { base, mergeableState: str(raw.mergeable_state) };
  } catch {
    return {};
  }
};
