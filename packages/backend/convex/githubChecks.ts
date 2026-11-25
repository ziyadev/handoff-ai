import type { Infer } from "convex/values";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import type { ProfileCheck } from "./ciRules";
import { expectedPrCheckNames } from "./ciRules";
import type { GithubCheckDetail } from "./github";
import {
  GithubApiError,
  githubFetch,
  githubFetchText,
  installationToken,
  listCommitChecksDetailed,
  recentBranchChecks,
  repoPath,
  requireGithubAppConfig,
  STATUSES_UNREADABLE_KEY,
} from "./github";
import { findAgent } from "./threadCore";
import { fenceUntrusted } from "./untrusted";

// What a repository's CI looks like (`learnProfile`: repositories.ciProfile,
// read by the CI verdict in ciRules.ts) and why a session's head commit
// failed CI (`collectFailures`: annotations, Actions job log excerpts and
// commit status descriptions cached in `ciFailures`, read by the worker's
// get_ci_failures and the lead's read_ci_failures).

/** A learned profile older than this is re-learned when a poll starts. */
export const PROFILE_MAX_AGE_MS = 60 * 60_000;
/** Failed checks whose details are read per head commit. */
const MAX_FAILURES = 5;
const MAX_FAILURE_ROWS = 20;
const MAX_ANNOTATIONS = 20;
const ANNOTATION_MAX = 500;
const SUMMARY_MAX = 1500;
/** Lines kept from a job log. */
export const LOG_LINES = 150;
/** Lines kept before the first `##[error]` line. */
const LOG_LINES_BEFORE_ERROR = 120;
/** Characters kept from a job log. */
export const LOG_CHARS_MAX = 6000;
/** Characters kept after the error line when the excerpt is capped. */
const LOG_CHARS_AFTER_ERROR = 1500;
const HEADLINE_MAX = 160;
const ERROR_MARKER = "##[error]";
const LOG_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z /u;
const NEWLINE = /\r?\n/u;
const LEADING_AT = /^@/u;

const CI_READ_PERMISSIONS: Record<string, "read"> = {
  actions: "read",
  checks: "read",
  contents: "read",
  statuses: "read",
};
/** Profile learning also lists recent pull requests. */
const PROFILE_READ_PERMISSIONS: Record<string, "read"> = {
  ...CI_READ_PERMISSIONS,
  pull_requests: "read",
};

// ---- Pure helpers -------------------------------------------------------------------

/**
 * The part of a job log worth reading: 150 lines around the first line
 * containing `##[error]` (most of them before it), else the last 150
 * lines; timestamps stripped; at most 6,000 characters, keeping the error
 * line.
 */
export const logExcerpt = (log: string): string => {
  const lines = log
    .split(NEWLINE)
    .map((line) => line.replace(LOG_TIMESTAMP, ""));
  while (lines.length > 0 && lines.at(-1) === "") {
    lines.pop();
  }
  const errorAt = lines.findIndex((line) => line.includes(ERROR_MARKER));
  if (errorAt < 0) {
    const tail = lines.slice(-LOG_LINES).join("\n");
    return tail.length > LOG_CHARS_MAX ? tail.slice(-LOG_CHARS_MAX) : tail;
  }
  const start = Math.max(0, errorAt - LOG_LINES_BEFORE_ERROR);
  const kept = lines.slice(start, start + LOG_LINES);
  const text = kept.join("\n");
  if (text.length <= LOG_CHARS_MAX) {
    return text;
  }
  const errorOffset = kept.slice(0, errorAt - start).join("\n").length;
  const end = Math.min(
    text.length,
    Math.max(errorOffset + LOG_CHARS_AFTER_ERROR, LOG_CHARS_MAX)
  );
  return text.slice(Math.max(0, end - LOG_CHARS_MAX), end);
};

interface FailureRowLike {
  annotations: readonly { message: string }[];
  logTail: string;
  summary: string;
}

const firstLine = (text: string): string =>
  (
    text
      .split(NEWLINE)
      .map((line) => line.trim())
      .find(Boolean) ?? ""
  ).slice(0, HEADLINE_MAX);

/** One line on why a check failed: first annotation, error line or summary. */
export const failureHeadline = (row: FailureRowLike): string => {
  const [annotation] = row.annotations;
  if (annotation) {
    return firstLine(annotation.message);
  }
  const errorLine = row.logTail
    .split(NEWLINE)
    .find((line) => line.includes(ERROR_MARKER));
  if (errorLine) {
    return firstLine(errorLine.slice(errorLine.indexOf(ERROR_MARKER) + 9));
  }
  return firstLine(row.summary);
};

/** A failure row as the agents read it (log fenced as untrusted). */
export const failureForAgent = (row: {
  annotations: readonly { line?: number; message: string; path: string }[];
  checkName: string;
  logTail: string;
  summary: string;
}) => {
  const annotations = row.annotations.map(
    (item) =>
      `${item.path}${item.line === undefined ? "" : `:${item.line}`}: ${item.message}`
  );
  const summary = [row.summary, ...annotations].filter(Boolean).join("\n");
  return {
    checkName: row.checkName,
    summary: summary ? fenceUntrusted("ci-summary", summary) : "",
    logTail: row.logTail ? fenceUntrusted("ci-log", row.logTail) : "",
  };
};

// ---- Repository CI profile -------------------------------------------------------------

const repoTargetValidator = v.union(
  v.null(),
  v.object({
    fullName: v.string(),
    githubRepoId: v.number(),
    installationId: v.number(),
    defaultBranch: v.string(),
    baseCheckedAt: v.optional(v.number()),
    baseState: v.optional(
      v.union(v.literal("green"), v.literal("red"), v.literal("unknown"))
    ),
  })
);

/** What a CI read of a repository needs (null without an installation). */
export const repoCiTarget = internalQuery({
  args: { repositoryId: v.id("repositories") },
  returns: repoTargetValidator,
  handler: async (ctx, { repositoryId }) => {
    const repository = await ctx.db.get("repositories", repositoryId);
    const installation = repository
      ? await ctx.db.get("githubInstallations", repository.installationId)
      : null;
    if (!(repository && installation)) {
      return null;
    }
    return {
      fullName: repository.fullName,
      githubRepoId: repository.githubRepoId,
      installationId: installation.installationId,
      defaultBranch: repository.defaultBranch,
      baseCheckedAt: repository.baseHealth?.checkedAt,
      baseState: repository.baseHealth?.state,
    };
  },
});

/** Whether `.github/workflows` exists on the default branch. */
const hasWorkflows = async (
  token: string,
  fullName: string,
  branch: string
): Promise<boolean> => {
  try {
    const body = await githubFetch(
      `/repos/${repoPath(fullName)}/contents/.github/workflows?ref=${encodeURIComponent(branch)}`,
      token
    );
    return Array.isArray(body) ? body.length > 0 : body !== null;
  } catch (error) {
    if (error instanceof GithubApiError && error.status === 404) {
      return false;
    }
    throw error;
  }
};

/** Required status check names of the branch's rulesets ([] when unreadable). */
const requiredChecks = async (
  token: string,
  fullName: string,
  branch: string
): Promise<string[]> => {
  try {
    const body = await githubFetch(
      `/repos/${repoPath(fullName)}/rules/branches/${encodeURIComponent(branch)}`,
      token
    );
    const names: string[] = [];
    for (const rule of Array.isArray(body) ? body : []) {
      const record = rule as {
        parameters?: { required_status_checks?: { context?: unknown }[] };
        type?: unknown;
      } | null;
      if (record?.type !== "required_status_checks") {
        continue;
      }
      for (const check of record.parameters?.required_status_checks ?? []) {
        if (typeof check.context === "string" && check.context) {
          names.push(check.context);
        }
      }
    }
    return [...new Set(names)];
  } catch {
    return [];
  }
};

/** Recent PRs whose head checks teach the profile which checks run on PRs. */
const PROFILE_PR_HEADS = 3;
/** PRs listed to find them (some may have no head sha). */
const PROFILE_PRS_LISTED = 10;

/** Head shas of the repository's most recently updated PRs (any state). */
const recentPrHeadShas = async (
  token: string,
  fullName: string
): Promise<string[]> => {
  const body = await githubFetch(
    `/repos/${repoPath(fullName)}/pulls?state=all&sort=updated&direction=desc&per_page=${PROFILE_PRS_LISTED}`,
    token
  );
  const shas: string[] = [];
  for (const raw of Array.isArray(body) ? body : []) {
    const head = (raw as { head?: { sha?: unknown } } | null)?.head;
    if (typeof head?.sha === "string" && !shas.includes(head.sha)) {
      shas.push(head.sha);
    }
  }
  return shas.slice(0, PROFILE_PR_HEADS);
};

/** The checks of recent PR heads, as profile learning reads them. */
const recentPrHeadChecks = async (
  token: string,
  fullName: string
): Promise<ProfileCheck[][]> => {
  const shas = await recentPrHeadShas(token, fullName);
  return await Promise.all(
    shas.map(async (sha) =>
      (await listCommitChecksDetailed(token, fullName, sha))
        .filter((check) => check.key !== STATUSES_UNREADABLE_KEY)
        .map(({ app, name, status }) => ({
          name,
          status,
          ...(app ? { app } : {}),
        }))
    )
  );
};

/**
 * Learns the repository's CI profile: the check names recent PR heads ran
 * (`expectedPrCheckNames`; checks seen only on default-branch pushes, like
 * Dependabot's, are never expected on a PR), the default branch's required
 * checks, and whether it has CI at all (a check on one of the newest
 * default-branch commits, or a `.github/workflows` directory).
 */
export const learnProfile = internalAction({
  args: { repositoryId: v.id("repositories") },
  returns: v.null(),
  handler: async (ctx, { repositoryId }) => {
    const target = await ctx.runQuery(internal.githubChecks.repoCiTarget, {
      repositoryId,
    });
    if (!target) {
      return null;
    }
    try {
      const token = await installationToken(
        requireGithubAppConfig(),
        target.installationId,
        {
          repositoryIds: [target.githubRepoId],
          permissions: PROFILE_READ_PERMISSIONS,
        }
      );
      const { fullName, defaultBranch } = target;
      const [{ commits }, prHeads] = await Promise.all([
        recentBranchChecks(token, fullName, defaultBranch),
        recentPrHeadChecks(token, fullName),
      ]);
      const seen =
        commits.some((commit) =>
          commit.checks.some((check) => check.status !== "skipped")
        ) ||
        prHeads.some((checks) =>
          checks.some((check) => check.status !== "skipped")
        );
      const [required, workflows] = await Promise.all([
        requiredChecks(token, fullName, defaultBranch),
        seen ? true : hasWorkflows(token, fullName, defaultBranch),
      ]);
      await ctx.runMutation(internal.githubChecks.storeProfile, {
        repositoryId,
        checkNames: expectedPrCheckNames(prHeads),
        required,
        hasCi: seen || workflows || required.length > 0,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn("CI profile: couldn't learn", repositoryId, message);
    }
    return null;
  },
});

export const storeProfile = internalMutation({
  args: {
    repositoryId: v.id("repositories"),
    checkNames: v.array(v.string()),
    required: v.array(v.string()),
    hasCi: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { repositoryId, checkNames, required, hasCi }) => {
    const repository = await ctx.db.get("repositories", repositoryId);
    if (repository) {
      await ctx.db.patch("repositories", repositoryId, {
        ciProfile: { checkNames, required, hasCi, learnedAt: Date.now() },
      });
    }
    return null;
  },
});

/** Schedules `learnProfile` when the profile is missing or over an hour old. */
export const scheduleProfileRefresh = async (
  ctx: MutationCtx,
  repository: Doc<"repositories">,
  now: number
) => {
  const learnedAt = repository.ciProfile?.learnedAt;
  if (learnedAt !== undefined && now - learnedAt < PROFILE_MAX_AGE_MS) {
    return;
  }
  await ctx.scheduler.runAfter(0, internal.githubChecks.learnProfile, {
    repositoryId: repository._id,
  });
};

// ---- Failure details ---------------------------------------------------------------------

const annotationValidator = v.object({
  path: v.string(),
  line: v.optional(v.number()),
  message: v.string(),
});

const failureRowValidator = v.object({
  checkKey: v.string(),
  checkName: v.string(),
  summary: v.string(),
  annotations: v.array(annotationValidator),
  logTail: v.string(),
});

type FailureRow = Infer<typeof failureRowValidator>;

export const failureTarget = internalQuery({
  args: { sessionId: v.id("sessions") },
  returns: v.union(
    v.null(),
    v.object({
      fullName: v.string(),
      githubRepoId: v.number(),
      installationId: v.number(),
      headSha: v.optional(v.string()),
    })
  ),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    const repository = session?.repositoryId
      ? await ctx.db.get("repositories", session.repositoryId)
      : null;
    const installation = repository
      ? await ctx.db.get("githubInstallations", repository.installationId)
      : null;
    if (!(session && repository && installation)) {
      return null;
    }
    return {
      fullName: repository.fullName,
      githubRepoId: repository.githubRepoId,
      installationId: installation.installationId,
      headSha: session.ci?.headSha,
    };
  },
});

const readAnnotations = async (
  token: string,
  fullName: string,
  checkRunId: number
): Promise<FailureRow["annotations"]> => {
  try {
    const body = await githubFetch(
      `/repos/${repoPath(fullName)}/check-runs/${checkRunId}/annotations?per_page=${MAX_ANNOTATIONS}`,
      token
    );
    const rows: FailureRow["annotations"] = [];
    for (const raw of Array.isArray(body) ? body : []) {
      const item = raw as {
        message?: unknown;
        path?: unknown;
        start_line?: unknown;
      } | null;
      if (typeof item?.message !== "string") {
        continue;
      }
      rows.push({
        path: typeof item.path === "string" ? item.path : "",
        ...(typeof item.start_line === "number"
          ? { line: item.start_line }
          : {}),
        message: item.message.slice(0, ANNOTATION_MAX),
      });
    }
    return rows.slice(0, MAX_ANNOTATIONS);
  } catch {
    return [];
  }
};

const readJobLog = async (
  token: string,
  fullName: string,
  jobId: number
): Promise<string> => {
  try {
    return logExcerpt(
      await githubFetchText(
        `/repos/${repoPath(fullName)}/actions/jobs/${jobId}/logs`,
        token
      )
    );
  } catch {
    return "";
  }
};

/** Details of one failed check: annotations + log excerpt, or its status. */
const failureDetail = async (
  token: string,
  fullName: string,
  check: GithubCheckDetail
): Promise<FailureRow> => {
  const summary = [check.description, check.summary, check.url]
    .filter(Boolean)
    .join("\n")
    .slice(0, SUMMARY_MAX);
  const base = {
    checkKey: check.key,
    checkName: check.name,
    summary,
  };
  if (check.checkRunId === undefined) {
    return { ...base, annotations: [], logTail: "" };
  }
  const [annotations, logTail] = await Promise.all([
    readAnnotations(token, fullName, check.checkRunId),
    check.app === "github-actions"
      ? readJobLog(token, fullName, check.checkRunId)
      : "",
  ]);
  return { ...base, annotations, logTail };
};

/**
 * Reads why up to five checks failed on the session's head commit and
 * caches it in `ciFailures` (replacing that head's rows). Scheduled when
 * the CI verdict turns failing; a moved head makes it a no-op. With
 * `wakeFailed` (the base health was fresh), it then sends the failing
 * wake (threadCi.notifyFailing), so the woken lead's read_ci_failures has
 * the details; also when the read failed, since waiting adds nothing.
 */
export const collectFailures = internalAction({
  args: {
    sessionId: v.id("sessions"),
    headSha: v.string(),
    wakeFailed: v.optional(v.array(v.string())),
  },
  returns: v.null(),
  handler: async (ctx, { sessionId, headSha, wakeFailed }) => {
    const target = await ctx.runQuery(internal.githubChecks.failureTarget, {
      sessionId,
    });
    if (!target || (target.headSha && target.headSha !== headSha)) {
      return null;
    }
    try {
      const token = await installationToken(
        requireGithubAppConfig(),
        target.installationId,
        {
          repositoryIds: [target.githubRepoId],
          permissions: CI_READ_PERMISSIONS,
        }
      );
      const checks = await listCommitChecksDetailed(
        token,
        target.fullName,
        headSha
      );
      const failed = checks
        .filter((check) => check.status === "failed")
        .slice(0, MAX_FAILURES);
      const rows = await Promise.all(
        failed.map((check) => failureDetail(token, target.fullName, check))
      );
      await ctx.runMutation(internal.githubChecks.storeFailures, {
        sessionId,
        headSha,
        rows,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn("CI failures: couldn't read", sessionId, message);
    }
    if (wakeFailed) {
      await ctx.runMutation(internal.threadCi.notifyFailing, {
        sessionId,
        headSha,
        failed: wakeFailed,
      });
    }
    return null;
  },
});

const failureRows = async (
  ctx: QueryCtx | MutationCtx,
  sessionId: Id<"sessions">,
  headSha: string
) =>
  await ctx.db
    .query("ciFailures")
    .withIndex("by_sessionId_and_headSha", (q) =>
      q.eq("sessionId", sessionId).eq("headSha", headSha)
    )
    .take(MAX_FAILURE_ROWS);

export const storeFailures = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    headSha: v.string(),
    rows: v.array(failureRowValidator),
  },
  returns: v.null(),
  handler: async (ctx, { sessionId, headSha, rows }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (!session) {
      return null;
    }
    const old = await failureRows(ctx, sessionId, headSha);
    await Promise.all(old.map((row) => ctx.db.delete("ciFailures", row._id)));
    const now = Date.now();
    await Promise.all(
      rows.map((row) =>
        ctx.db.insert("ciFailures", {
          ...row,
          sessionId,
          organizationId: session.organizationId,
          headSha,
          fetchedAt: now,
        })
      )
    );
    return null;
  },
});

/** Cached failure rows for the session's current head commit. */
export const currentFailures = async (
  ctx: QueryCtx | MutationCtx,
  session: Doc<"sessions">
): Promise<Doc<"ciFailures">[]> => {
  const headSha = session.ci?.headSha;
  return headSha ? await failureRows(ctx, session._id, headSha) : [];
};

const agentFailureValidator = v.object({
  checkName: v.string(),
  summary: v.string(),
  logTail: v.string(),
});

export const sessionFailures = internalQuery({
  args: { sessionId: v.id("sessions") },
  returns: v.array(agentFailureValidator),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    return session
      ? (await currentFailures(ctx, session)).map(failureForAgent)
      : [];
  },
});

/** The worker's view (`get_ci_failures`): its head commit's failed checks. */
export const failuresForSession = internalAction({
  args: { sessionId: v.id("sessions") },
  returns: v.array(agentFailureValidator),
  handler: async (
    ctx,
    { sessionId }
  ): Promise<{ checkName: string; logTail: string; summary: string }[]> =>
    await ctx.runQuery(internal.githubChecks.sessionFailures, { sessionId }),
});

/** The lead's view (`read_ci_failures`) of a worker's failed checks. */
export const leadFailures = internalQuery({
  args: {
    threadId: v.id("threads"),
    agentKey: v.string(),
    check: v.optional(v.string()),
  },
  returns: v.union(
    v.object({ error: v.string() }),
    v.object({
      branch: v.optional(v.string()),
      headSha: v.optional(v.string()),
      failures: v.array(agentFailureValidator),
      failing: v.boolean(),
      detailsPending: v.boolean(),
    })
  ),
  handler: async (ctx, { threadId, agentKey, check }) => {
    const key = agentKey.trim().replace(LEADING_AT, "");
    const agent = await findAgent(ctx, threadId, key);
    const session = agent?.sessionId
      ? await ctx.db.get("sessions", agent.sessionId)
      : null;
    if (!session || session.threadId !== threadId) {
      return { error: `No worker @${key} with a session on this thread.` };
    }
    const wanted = check?.trim().toLowerCase();
    const rows = (await currentFailures(ctx, session)).filter(
      (row) => !wanted || row.checkName.toLowerCase().includes(wanted)
    );
    return {
      branch: session.branch,
      headSha: session.ci?.headSha,
      failures: rows.map(failureForAgent),
      failing: session.ci?.verdict === "failing",
      // The failing wake waits for the details (threadCi.notifyFailing).
      detailsPending:
        session.ci?.verdict === "failing" &&
        session.ci.notified !== `${session.ci.headSha}:failing`,
    };
  },
});
