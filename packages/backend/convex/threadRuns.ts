import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import {
  createPullRequest,
  getPullRequest,
  installationToken,
  markPullRequestReady as markReadyOnGithub,
  requireGithubAppConfig,
} from "./github";
import { cliModelFor, harnessLabel } from "./harnessModels";
import { liveHarnessIdValidator } from "./harnessProtocol";
import type { PrepInstance } from "./harnessWorker";
import {
  attemptErrorOf,
  messageRunRequest,
  startRunRequest,
  stopRunRequest,
  workerConfigured,
} from "./harnessWorker";
import { notifyPrReady } from "./inboxNotify";
import { decryptSecret } from "./integrationCrypto";
import { failSession } from "./sessions";
import {
  patchPrActivity,
  patchPrLinkState,
  sessionChecksSummary,
} from "./threadCi";
import { scheduleCiPoll } from "./threadCiPoll";
import {
  attachLink,
  insertActivity,
  leadKey,
  postEvent,
  sessionAgent,
  setAgentStatus,
} from "./threadCore";
import {
  buildHarnessPrompt,
  clipLine,
  isTerminalSession,
  threadKey,
} from "./threadModel";
import { mcpPromptLine, workerMcpForSession } from "./workerMcp";

// Harness runs for worker sessions (docs/threads-runtime-design.md, "Runtime
// Worker: run sessions"): start a session's container + first turn, send
// follow-up turns, stop, and open the session branch's pull request through
// the GitHub App. Actions only fetch; state changes go through the internal
// mutations here and in sessions.ts (the runtime callback).

const MAX_SECRETS = 100;
const MAX_CONNECTIONS = 200;
const ERROR_MAX = 500;
const PR_TITLE_MAX = 256;
const PR_BODY_MAX = 60_000;
const MAX_PR_CARDS = 20;

const INSTANCE_BY_SIZE: Record<
  Doc<"repositories">["sandboxSize"],
  PrepInstance
> = {
  small: "basic",
  medium: "standard-1",
  large: "standard-2",
};

/** GitHub token permissions per role permission (least privilege). */
const GIT_PERMISSIONS: Record<
  Doc<"agentRoles">["permission"],
  Record<string, "read" | "write">
> = {
  "read-only": { contents: "read" },
  "edit-code": { contents: "write" },
  "open-prs": { contents: "write", pull_requests: "write" },
};

type RolePermission = Doc<"agentRoles">["permission"];

/**
 * A repository-scoped installation token with the role's git permissions
 * (GIT_PERMISSIONS). Minted for the first turn and again for every
 * follow-up: installation tokens expire after an hour.
 */
const mintGitToken = async (git: {
  githubRepoId: number;
  installationId: number;
  permission: RolePermission;
}): Promise<string> =>
  await installationToken(requireGithubAppConfig(), git.installationId, {
    repositoryIds: [git.githubRepoId],
    permissions: GIT_PERMISSIONS[git.permission],
  });

// ---- Who runs it ----------------------------------------------------------------

/**
 * Whose harness login runs the session: the thread's creator when their
 * connection for the harness works, else the first member with one.
 */
const pickRunAsUser = async (
  ctx: QueryCtx,
  organizationId: string,
  harnessId: Doc<"sessions">["harnessId"],
  preferredUserId: string | undefined
): Promise<string | null> => {
  if (preferredUserId) {
    const own = await ctx.db
      .query("harnessConnections")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("userId", preferredUserId)
          .eq("harnessId", harnessId)
      )
      .first();
    if (own?.status === "connected") {
      return own.userId;
    }
  }
  const rows = await ctx.db
    .query("harnessConnections")
    .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_CONNECTIONS);
  return (
    rows.find(
      (row) => row.harnessId === harnessId && row.status === "connected"
    )?.userId ?? null
  );
};

// ---- startSessionRun ------------------------------------------------------------------

const runTargetValidator = v.object({
  organizationId: v.string(),
  runAsUserId: v.union(v.string(), v.null()),
  harnessId: liveHarnessIdValidator,
  modelId: v.string(),
  agentKey: v.string(),
  branch: v.string(),
  prompt: v.string(),
  permission: v.union(
    v.literal("read-only"),
    v.literal("edit-code"),
    v.literal("open-prs")
  ),
  repo: v.object({
    fullName: v.string(),
    cloneUrl: v.string(),
    defaultBranch: v.string(),
    githubRepoId: v.number(),
    installationId: v.number(),
    instance: v.union(
      v.literal("basic"),
      v.literal("standard-1"),
      v.literal("standard-2")
    ),
    snapshotKey: v.optional(v.string()),
    secrets: v.array(v.object({ name: v.string(), valueEnc: v.string() })),
  }),
});
type RunTarget = typeof runTargetValidator.type;

const loadTarget = async (
  ctx: QueryCtx,
  sessionId: Id<"sessions">
): Promise<RunTarget | string> => {
  const session = await ctx.db.get("sessions", sessionId);
  if (session?.state !== "starting" || session.runnerName) {
    return "The session isn't waiting to start.";
  }
  const [thread, role, repository] = await Promise.all([
    ctx.db.get("threads", session.threadId),
    ctx.db.get("agentRoles", session.roleId),
    session.repositoryId
      ? ctx.db.get("repositories", session.repositoryId)
      : null,
  ]);
  if (!(thread && role)) {
    return "The thread or agent role was removed.";
  }
  if (!repository) {
    return "The session has no repository.";
  }
  const installation = await ctx.db.get(
    "githubInstallations",
    repository.installationId
  );
  if (!installation) {
    return `GitHub access to ${repository.fullName} was removed.`;
  }
  const { harnessId } = session;
  if (harnessId === "codex") {
    return "Codex can't run sessions yet.";
  }
  const secrets = await ctx.db
    .query("repositorySecrets")
    .withIndex("by_repositoryId_and_name", (q) =>
      q.eq("repositoryId", repository._id)
    )
    .take(MAX_SECRETS);
  const branch =
    session.branch ?? `handoff/hnd-${thread.number}-${session.agentKey}`;
  return {
    organizationId: session.organizationId,
    runAsUserId: await pickRunAsUser(
      ctx,
      session.organizationId,
      harnessId,
      thread.createdBy
    ),
    harnessId,
    modelId: session.modelId,
    agentKey: session.agentKey,
    branch,
    permission: role.permission,
    prompt: buildHarnessPrompt({
      instructions: role.instructions,
      key: session.agentKey,
      threadKey: threadKey(thread.number),
      threadTitle: thread.title,
      repoFullName: repository.fullName,
      branch,
      task: session.task,
    }),
    repo: {
      fullName: repository.fullName,
      cloneUrl: repository.cloneUrl,
      defaultBranch: repository.defaultBranch,
      githubRepoId: repository.githubRepoId,
      installationId: installation.installationId,
      instance: INSTANCE_BY_SIZE[repository.sandboxSize],
      snapshotKey: repository.snapshot?.snapshotKey,
      secrets: secrets.map(({ name, valueEnc }) => ({ name, valueEnc })),
    },
  };
};

/** Everything `startSessionRun` needs, or why it can't start. */
export const loadRunTarget = internalQuery({
  args: { sessionId: v.id("sessions") },
  returns: v.union(
    v.object({ ok: v.literal(true), target: runTargetValidator }),
    v.object({ ok: v.literal(false), error: v.string() })
  ),
  handler: async (ctx, { sessionId }) => {
    const target = await loadTarget(ctx, sessionId);
    return typeof target === "string"
      ? { ok: false as const, error: target }
      : { ok: true as const, target };
  },
});

/** Records who runs the session before the Worker is called (callback check). */
export const claimRun = internalMutation({
  args: { sessionId: v.id("sessions"), runAsUserId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { sessionId, runAsUserId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (session?.state !== "starting" || session.runnerName) {
      return false;
    }
    await ctx.db.patch("sessions", sessionId, {
      runAsUserId,
      updatedAt: Date.now(),
    });
    return true;
  },
});

export const markStarted = internalMutation({
  args: { sessionId: v.id("sessions"), runnerName: v.string() },
  returns: v.null(),
  handler: async (ctx, { sessionId, runnerName }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (!session || isTerminalSession(session.state)) {
      return null;
    }
    await ctx.db.patch("sessions", sessionId, {
      runnerName,
      updatedAt: Date.now(),
    });
    return null;
  },
});

/** Fails a session that never reached the runtime. */
export const recordStartFailure = internalMutation({
  args: { sessionId: v.id("sessions"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, { sessionId, error }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (!session || isTerminalSession(session.state)) {
      return null;
    }
    await failSession(ctx, session, error);
    return null;
  },
});

/**
 * Starts a delegated session: mints a repository-scoped GitHub token (write
 * access per the role's permission), builds the harness prompt and calls the
 * Worker's POST /run/start. Failures fail the session (and wake the
 * orchestrator, see sessions.failSession).
 */
export const startSessionRun = internalAction({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const fail = async (error: string) => {
      await ctx.runMutation(internal.threadRuns.recordStartFailure, {
        sessionId,
        error,
      });
    };
    const loaded:
      | { error: string; ok: false }
      | { ok: true; target: RunTarget } = await ctx.runQuery(
      internal.threadRuns.loadRunTarget,
      {
        sessionId,
      }
    );
    if (!loaded.ok) {
      await fail(loaded.error);
      return null;
    }
    const { target } = loaded;
    if (!workerConfigured()) {
      await fail(
        "The harness runtime isn't configured on this deployment (HARNESS_WORKER_URL)."
      );
      return null;
    }
    if (!target.runAsUserId) {
      await fail(
        `Nobody in this workspace has connected ${harnessLabel(target.harnessId)} yet.`
      );
      return null;
    }
    const claimed = await ctx.runMutation(internal.threadRuns.claimRun, {
      sessionId,
      runAsUserId: target.runAsUserId,
    });
    if (!claimed) {
      return null;
    }
    try {
      const [gitToken, env] = await Promise.all([
        mintGitToken({
          installationId: target.repo.installationId,
          githubRepoId: target.repo.githubRepoId,
          permission: target.permission,
        }),
        Promise.all(
          target.repo.secrets.map(
            async (secret) =>
              [secret.name, await decryptSecret(secret.valueEnc)] as const
          )
        ),
      ]);
      // ---- workerMcp: workspace MCP servers (fresh tokens) + prompt line ----
      const mcp = await workerMcpForSession(ctx, sessionId);
      const mcpLine = mcpPromptLine(mcp.names);
      const prompt = mcpLine ? `${target.prompt}\n\n${mcpLine}` : target.prompt;
      // ---- end workerMcp ----
      const { runnerName } = await startRunRequest(
        { organizationId: target.organizationId, userId: target.runAsUserId },
        {
          sessionId,
          harnessId: target.harnessId,
          // Catalog id -> the CLI's name; none = the harness default model.
          model: cliModelFor(target.harnessId, target.modelId),
          repo: {
            fullName: target.repo.fullName,
            cloneUrl: target.repo.cloneUrl,
            branch: target.repo.defaultBranch,
            workBranch: target.branch,
          },
          snapshotKey: target.repo.snapshotKey,
          gitToken,
          env: Object.fromEntries(env),
          prompt, // workerMcp: target.prompt + MCP line
          mcpServers: mcp.servers, // workerMcp
          instance: target.repo.instance,
        }
      );
      await ctx.runMutation(internal.threadRuns.markStarted, {
        sessionId,
        runnerName,
      });
    } catch (error) {
      const message =
        error instanceof ConvexError
          ? String(error.data)
          : attemptErrorOf(error).message;
      console.warn("startSessionRun failed", sessionId, error);
      await fail(message);
    }
    return null;
  },
});

// ---- Follow-ups and stop ------------------------------------------------------------------

const runHandleValidator = v.union(
  v.null(),
  v.object({
    organizationId: v.string(),
    runAsUserId: v.string(),
    runnerName: v.string(),
    /** What a fresh git token is minted for (null: no repo access left). */
    git: v.union(
      v.null(),
      v.object({
        installationId: v.number(),
        githubRepoId: v.number(),
        permission: v.union(
          v.literal("read-only"),
          v.literal("edit-code"),
          v.literal("open-prs")
        ),
      })
    ),
  })
);
type RunHandle = typeof runHandleValidator.type;

/** The session's repository + installation + role permission, if all exist. */
const gitTargetOf = async (
  ctx: QueryCtx,
  session: Doc<"sessions">
): Promise<NonNullable<RunHandle>["git"]> => {
  const [role, repository] = await Promise.all([
    ctx.db.get("agentRoles", session.roleId),
    session.repositoryId
      ? ctx.db.get("repositories", session.repositoryId)
      : null,
  ]);
  const installation = repository
    ? await ctx.db.get("githubInstallations", repository.installationId)
    : null;
  if (!(role && repository && installation)) {
    return null;
  }
  return {
    installationId: installation.installationId,
    githubRepoId: repository.githubRepoId,
    permission: role.permission,
  };
};

export const runHandle = internalQuery({
  args: { sessionId: v.id("sessions") },
  returns: runHandleValidator,
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (!(session?.runnerName && session.runAsUserId)) {
      return null;
    }
    return {
      organizationId: session.organizationId,
      runAsUserId: session.runAsUserId,
      runnerName: session.runnerName,
      git: await gitTargetOf(ctx, session),
    };
  },
});

/** A follow-up the runtime refused: tell the thread, flag the agent. */
export const noteDeliveryFailure = internalMutation({
  args: { sessionId: v.id("sessions"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, { sessionId, error }) => {
    const session = await ctx.db.get("sessions", sessionId);
    const thread = session
      ? await ctx.db.get("threads", session.threadId)
      : null;
    if (!(session && thread)) {
      return null;
    }
    const agent = await sessionAgent(ctx, session);
    if (agent) {
      await setAgentStatus(ctx, agent, "error", clipLine(error, ERROR_MAX));
    }
    await ctx.db.patch("sessions", sessionId, {
      state: "waiting",
      updatedAt: Date.now(),
    });
    await postEvent(ctx, thread, {
      actorId: session.agentKey,
      kind: "status",
      text: `couldn't take the message: ${clipLine(error, ERROR_MAX)}`,
    });
    return null;
  },
});

/**
 * A fresh git token for a follow-up, or undefined (no repository access
 * left, or GitHub failed): the runtime then keeps the session's last token.
 */
const freshGitToken = async (
  sessionId: Id<"sessions">,
  git: NonNullable<RunHandle>["git"]
): Promise<string | undefined> => {
  if (!git) {
    return;
  }
  try {
    return await mintGitToken(git);
  } catch (error) {
    console.warn("messageRun: no fresh git token", sessionId, error);
  }
};

/**
 * POST /run/message for a session's follow-up turn, with a fresh git token
 * (same scoping as the first turn) so a worker resumed after the first
 * token expired can still push.
 */
export const messageRun = internalAction({
  args: { sessionId: v.id("sessions"), text: v.string() },
  returns: v.null(),
  handler: async (ctx, { sessionId, text }) => {
    const handle: RunHandle = await ctx.runQuery(
      internal.threadRuns.runHandle,
      {
        sessionId,
      }
    );
    if (!handle) {
      await ctx.runMutation(internal.threadRuns.noteDeliveryFailure, {
        sessionId,
        error: "the session isn't running.",
      });
      return null;
    }
    try {
      // workerMcp: fresh MCP tokens per follow-up (OAuth tokens expire).
      const [{ servers: mcpServers }, gitToken] = await Promise.all([
        workerMcpForSession(ctx, sessionId),
        freshGitToken(sessionId, handle.git),
      ]);
      await messageRunRequest(
        { organizationId: handle.organizationId, userId: handle.runAsUserId },
        {
          runnerName: handle.runnerName,
          sessionId,
          text,
          mcpServers,
          ...(gitToken ? { gitToken } : {}),
        }
      );
    } catch (error) {
      await ctx.runMutation(internal.threadRuns.noteDeliveryFailure, {
        sessionId,
        error: attemptErrorOf(error).message,
      });
    }
    return null;
  },
});

/** POST /run/stop (best effort; the session is already marked finished). */
export const stopRun = internalAction({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const handle = await ctx.runQuery(internal.threadRuns.runHandle, {
      sessionId,
    });
    if (!handle) {
      return null;
    }
    try {
      await stopRunRequest(
        { organizationId: handle.organizationId, userId: handle.runAsUserId },
        { runnerName: handle.runnerName, sessionId }
      );
    } catch (error) {
      console.warn("stopRun failed", sessionId, error);
    }
    return null;
  },
});

// ---- open_pull_request ------------------------------------------------------------------------

const prTargetValidator = v.union(
  v.object({ ok: v.literal(false), error: v.string() }),
  v.object({
    ok: v.literal(true),
    existing: v.union(
      v.null(),
      v.object({ number: v.number(), url: v.string(), draft: v.boolean() })
    ),
    branch: v.string(),
    fullName: v.string(),
    defaultBranch: v.string(),
    githubRepoId: v.number(),
    installationId: v.number(),
  })
);

type PrTarget = typeof prTargetValidator.type;

export const loadPrTarget = internalQuery({
  args: { sessionId: v.id("sessions") },
  returns: prTargetValidator,
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (!session) {
      return { ok: false as const, error: "Session not found." };
    }
    if (session.prNumber !== undefined && session.prUrl) {
      const cards = await ctx.db
        .query("threadActivities")
        .withIndex("by_threadId_and_type_and_at", (q) =>
          q.eq("threadId", session.threadId).eq("type", "pr")
        )
        .order("desc")
        .take(MAX_PR_CARDS);
      const card = cards.find(
        (row) => row.type === "pr" && row.number === session.prNumber
      );
      return {
        ok: true as const,
        existing: {
          number: session.prNumber,
          url: session.prUrl,
          draft: card?.type === "pr" && card.state === "draft",
        },
        branch: session.branch ?? "",
        fullName: "",
        defaultBranch: "",
        githubRepoId: 0,
        installationId: 0,
      };
    }
    if (!session.branch) {
      return {
        ok: false as const,
        error: `@${session.agentKey} has no branch yet. Wait for its first turn to finish.`,
      };
    }
    const repository = session.repositoryId
      ? await ctx.db.get("repositories", session.repositoryId)
      : null;
    const installation = repository
      ? await ctx.db.get("githubInstallations", repository.installationId)
      : null;
    if (!(repository && installation)) {
      return {
        ok: false as const,
        error: "The session's repository isn't connected anymore.",
      };
    }
    return {
      ok: true as const,
      existing: null,
      branch: session.branch,
      fullName: repository.fullName,
      defaultBranch: repository.defaultBranch,
      githubRepoId: repository.githubRepoId,
      installationId: installation.installationId,
    };
  },
});

/**
 * Records a PR the orchestrator `actorKey` opened from the session's branch:
 * the `pr` card and link are the orchestrator's (workers never open PRs),
 * the worker is named in the link ("opened the PR from @fixer's branch").
 */
const recordPr = async (
  ctx: MutationCtx,
  session: Doc<"sessions">,
  actorKey: string | undefined,
  pr: {
    additions: number;
    deletions: number;
    draft: boolean;
    files: number;
    number: number;
    title: string;
    url: string;
  }
) => {
  const thread = await ctx.db.get("threads", session.threadId);
  if (!thread) {
    return;
  }
  const author = actorKey ?? (await leadKey(ctx, thread));
  await ctx.db.patch("sessions", session._id, {
    prNumber: pr.number,
    prUrl: pr.url,
    updatedAt: Date.now(),
  });
  await insertActivity(ctx, thread, {
    type: "pr",
    authorKey: author,
    authorId: author,
    additions: pr.additions,
    deletions: pr.deletions,
    files: pr.files,
    branch: session.branch ?? "",
    checks: await sessionChecksSummary(ctx, session._id),
    number: pr.number,
    state: pr.draft ? "draft" : "open",
    title: pr.title,
    url: pr.url,
    sessionId: session._id,
  });
  try {
    await attachLink(
      ctx,
      thread,
      {
        kind: "pull-request",
        provider: "github",
        ref: `#${pr.number}`,
        title: pr.title,
        state: pr.draft ? "Draft" : "Open",
        detail: thread.repoFullName,
        url: pr.url,
      },
      {
        how: `opened the PR from @${session.agentKey}'s branch`,
        linkedByKey: author,
        prNumber: pr.number,
        silent: true,
      }
    );
  } catch (error) {
    // Already linked by hand: keep the existing row.
    if (!(error instanceof ConvexError)) {
      throw error;
    }
  }
  const agent = await sessionAgent(ctx, session);
  if (agent) {
    await setAgentStatus(
      ctx,
      agent,
      agent.status,
      `Opened ${pr.draft ? "draft " : ""}PR #${pr.number}`
    );
  }
  if (thread.status === "progress" || thread.status === "todo") {
    await ctx.db.patch("threads", thread._id, { status: "review" });
  }
  // Checks and diff stats come back by polling when webhooks can't reach us.
  const fresh = await ctx.db.get("sessions", session._id);
  if (fresh) {
    await scheduleCiPoll(ctx, fresh);
  }
};

export const recordPullRequest = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    actorKey: v.optional(v.string()),
    number: v.number(),
    url: v.string(),
    title: v.string(),
    additions: v.number(),
    deletions: v.number(),
    files: v.number(),
    draft: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { sessionId, actorKey, ...pr }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (!session || session.prNumber !== undefined) {
      return null;
    }
    await recordPr(ctx, session, actorKey, pr);
    return null;
  },
});

/**
 * Opens a pull request from the session's branch into the default branch
 * (GitHub App installation token, pull_requests:write) and records the `pr`
 * activity, the thread link and `sessions.prNumber`. Returns the existing PR
 * when the session already has one.
 */
export const openPullRequest = internalAction({
  args: {
    sessionId: v.id("sessions"),
    title: v.string(),
    body: v.string(),
    draft: v.optional(v.boolean()),
    /** The orchestrator opening it (default: the thread's lead). */
    actorKey: v.optional(v.string()),
  },
  returns: v.object({
    number: v.number(),
    url: v.string(),
    draft: v.boolean(),
  }),
  handler: async (
    ctx,
    { sessionId, title, body, draft, actorKey }
  ): Promise<{ draft: boolean; number: number; url: string }> => {
    const target: PrTarget = await ctx.runQuery(
      internal.threadRuns.loadPrTarget,
      {
        sessionId,
      }
    );
    if (!target.ok) {
      throw new ConvexError(`open_pull_request: ${target.error}`);
    }
    if (target.existing) {
      return target.existing;
    }
    const trimmedTitle = title.trim().slice(0, PR_TITLE_MAX);
    if (!trimmedTitle) {
      throw new ConvexError("open_pull_request: the title is empty.");
    }
    const config = requireGithubAppConfig();
    const token = await installationToken(config, target.installationId, {
      repositoryIds: [target.githubRepoId],
      permissions: { contents: "read", pull_requests: "write" },
    });
    let pr: Awaited<ReturnType<typeof createPullRequest>>;
    try {
      pr = await createPullRequest(token, target.fullName, {
        title: trimmedTitle,
        body: body.slice(0, PR_BODY_MAX),
        head: target.branch,
        base: target.defaultBranch,
        // Draft unless asked otherwise (mark_pr_ready flips it later).
        draft: draft ?? true,
      });
    } catch (error) {
      const failure = new ConvexError(
        `open_pull_request: ${error instanceof Error ? error.message : "GitHub refused the pull request."}`
      );
      failure.cause = error;
      throw failure;
    }
    await ctx.runMutation(internal.threadRuns.recordPullRequest, {
      sessionId,
      actorKey,
      number: pr.number,
      url: pr.htmlUrl,
      title: pr.title,
      additions: pr.additions,
      deletions: pr.deletions,
      files: pr.changedFiles,
      draft: pr.draft,
    });
    return { number: pr.number, url: pr.htmlUrl, draft: pr.draft };
  },
});

// ---- mark_pr_ready -----------------------------------------------------------------------------

export const loadReadyTarget = internalQuery({
  args: { sessionId: v.id("sessions") },
  returns: v.union(
    v.object({ ok: v.literal(false), error: v.string() }),
    v.object({
      ok: v.literal(true),
      number: v.number(),
      fullName: v.string(),
      githubRepoId: v.number(),
      installationId: v.number(),
    })
  ),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (session?.prNumber === undefined) {
      return { ok: false as const, error: "This worker has no pull request." };
    }
    const repository = session.repositoryId
      ? await ctx.db.get("repositories", session.repositoryId)
      : null;
    const installation = repository
      ? await ctx.db.get("githubInstallations", repository.installationId)
      : null;
    if (!(repository && installation)) {
      return {
        ok: false as const,
        error: "The session's repository isn't connected anymore.",
      };
    }
    return {
      ok: true as const,
      number: session.prNumber,
      fullName: repository.fullName,
      githubRepoId: repository.githubRepoId,
      installationId: installation.installationId,
    };
  },
});

/** The PR is ready for review: card + link state and a `status` event. */
export const recordPullRequestReady = internalMutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    const thread = session
      ? await ctx.db.get("threads", session.threadId)
      : null;
    if (!(session && thread) || session.prNumber === undefined) {
      return null;
    }
    await patchPrActivity(ctx, session, { state: "open" });
    await patchPrLinkState(ctx, thread._id, session.prNumber, "open");
    await postEvent(ctx, thread, {
      kind: "status",
      text: `marked PR #${session.prNumber} ready for review`,
    });
    await notifyPrReady(ctx, session); // inbox: review rows
    return null;
  },
});

/**
 * Marks the session's draft PR ready for review (GitHub GraphQL
 * markPullRequestReadyForReview). Already-ready PRs only update the card.
 */
export const markPullRequestReady = internalAction({
  args: { sessionId: v.id("sessions") },
  returns: v.object({ number: v.number() }),
  handler: async (ctx, { sessionId }): Promise<{ number: number }> => {
    const target = await ctx.runQuery(internal.threadRuns.loadReadyTarget, {
      sessionId,
    });
    if (!target.ok) {
      throw new ConvexError(`mark_pr_ready: ${target.error}`);
    }
    const token = await installationToken(
      requireGithubAppConfig(),
      target.installationId,
      {
        repositoryIds: [target.githubRepoId],
        permissions: { contents: "read", pull_requests: "write" },
      }
    );
    const pr = await getPullRequest(token, target.fullName, target.number);
    if (!pr) {
      throw new ConvexError(
        `mark_pr_ready: PR #${target.number} wasn't found on GitHub.`
      );
    }
    if (pr.merged || pr.state === "closed") {
      throw new ConvexError(
        `mark_pr_ready: PR #${target.number} is already ${pr.merged ? "merged" : "closed"}.`
      );
    }
    if (pr.draft) {
      if (!pr.nodeId) {
        throw new ConvexError("mark_pr_ready: GitHub returned no PR node id.");
      }
      try {
        await markReadyOnGithub(token, pr.nodeId);
      } catch (error) {
        const failure = new ConvexError(
          `mark_pr_ready: ${error instanceof Error ? error.message : "GitHub refused the change."}`
        );
        failure.cause = error;
        throw failure;
      }
    }
    await ctx.runMutation(internal.threadRuns.recordPullRequestReady, {
      sessionId,
    });
    return { number: target.number };
  },
});
