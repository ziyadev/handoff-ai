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
  containerSizeValidator,
  largerContainerSize,
  resolveContainerSize,
} from "./containerSizes";
import {
  createPullRequest,
  getPullRequest,
  installationToken,
  markPullRequestReady as markReadyOnGithub,
  requireGithubAppConfig,
} from "./github";
import { resolveRunModel } from "./harnessDefaultModel";
import { cliModelFor } from "./harnessModels";
import { liveHarnessIdValidator } from "./harnessProtocol";
import type { PrepInstance } from "./harnessWorker";
import {
  attemptErrorOf,
  isDefiniteRefusal,
  messageRunRequest,
  requirePlanModeSupport,
  resumeRunRequest,
  startRemoteControlRequest,
  startRunRequest,
  stopRemoteControlRequest,
  stopRunRequest,
  suspendRunRequest,
  WorkerError,
  workerConfigured,
} from "./harnessWorker";
import type { SeedItem } from "./historySeed";
import { buildHistorySeed } from "./historySeed";
import { notifyPrReady, resolveConnectionRows } from "./inboxNotify";
import { decryptSecret } from "./integrationCrypto";
import {
  blockSession,
  loadSessionRunAs,
  runAsUsable,
  runAsUserIdOf,
} from "./runAs";
import { endRemoteControl, failSession } from "./sessions";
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
  threadPermissionOf,
} from "./threadCore";
import {
  buildHarnessPrompt,
  clipLine,
  isTerminalSession,
  threadKey,
  workerPermissionModeValidator,
} from "./threadModel";
import { workerPermissionMode } from "./threadPermissions";
import { mcpPromptLine, workerMcpForSession } from "./workerMcp";

// Harness runs for worker sessions (docs/threads-runtime-design.md, "Runtime
// Worker: run sessions"): start a session's container + first turn, send
// follow-up turns, stop, and open the session branch's pull request through
// the GitHub App. Actions only fetch; state changes go through the internal
// mutations here and in sessions.ts (the runtime callback).

const MAX_SECRETS = 100;
/** Fresh git token for the runtime while Remote Control runs (they last 1 h). */
const RC_TOKEN_REFRESH_MS = 40 * 60_000;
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

// ---- startSessionRun ------------------------------------------------------------------

const runTargetValidator = v.object({
  organizationId: v.string(),
  /** A member's user id, or `workspace` (the workspace key). */
  runAsUserId: v.string(),
  harnessId: liveHarnessIdValidator,
  modelId: v.string(),
  agentKey: v.string(),
  branch: v.string(),
  prompt: v.string(),
  workerPermissionMode: workerPermissionModeValidator,
  /** Container size: the role's, at least the repo's sandbox size. */
  instance: containerSizeValidator,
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
    snapshotKey: v.optional(v.string()),
    secrets: v.array(v.object({ name: v.string(), valueEnc: v.string() })),
  }),
});
type RunTarget = typeof runTargetValidator.type;

const loadTarget = async (
  ctx: QueryCtx,
  sessionId: Id<"sessions">
): Promise<RunTarget | string | { blocked: true }> => {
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
  // Run-as (runAs.ts): the requester's own connection, else the workspace
  // key, else blocked. Never another member's connection.
  const resolution = await loadSessionRunAs(ctx, session);
  if (!resolution.ok) {
    return { blocked: true };
  }
  const runAsUserId = runAsUserIdOf(resolution.runAs);
  const connection = runAsUserId
    ? await ctx.db
        .query("harnessConnections")
        .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
          q
            .eq("organizationId", session.organizationId)
            .eq("userId", runAsUserId)
            .eq("harnessId", harnessId)
        )
        .first()
    : null;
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
    runAsUserId,
    harnessId,
    modelId: resolveRunModel(
      harnessId,
      session.modelId,
      connection?.defaultModelId
    ),
    agentKey: session.agentKey,
    branch,
    permission: role.permission,
    instance: largerContainerSize(
      resolveContainerSize(role.containerSize),
      INSTANCE_BY_SIZE[repository.sandboxSize]
    ),
    workerPermissionMode: workerPermissionMode(
      await threadPermissionOf(ctx, thread)
    ),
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
      snapshotKey: repository.snapshot?.snapshotKey,
      secrets: secrets.map(({ name, valueEnc }) => ({ name, valueEnc })),
    },
  };
};

type LoadedRunTarget =
  | { blocked?: boolean; error: string; ok: false }
  | { ok: true; target: RunTarget };

/**
 * Everything `startSessionRun` needs, or why it can't start (`blocked`:
 * nobody's connection may run it, see runAs.ts).
 */
export const loadRunTarget = internalQuery({
  args: { sessionId: v.id("sessions") },
  returns: v.union(
    v.object({ ok: v.literal(true), target: runTargetValidator }),
    v.object({
      ok: v.literal(false),
      error: v.string(),
      blocked: v.optional(v.boolean()),
    })
  ),
  handler: async (ctx, { sessionId }): Promise<LoadedRunTarget> => {
    const target = await loadTarget(ctx, sessionId);
    if (typeof target === "string") {
      return { ok: false, error: target };
    }
    if ("blocked" in target) {
      return { ok: false, error: "needs_connection", blocked: true };
    }
    return { ok: true, target };
  },
});

/**
 * A session nobody's connection may run (runAs.ts): checked again here, in
 * one transaction, then blocked (`needs_connection`: failed, connect card,
 * `connection` inbox item, `worker-blocked` wake). If a connection appeared
 * meanwhile the start is simply tried again.
 */
export const recordBlocked = internalMutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (session?.state !== "starting" || session.runnerName) {
      return null;
    }
    const resolution = await loadSessionRunAs(ctx, session);
    if (resolution.ok) {
      await ctx.scheduler.runAfter(0, internal.threadRuns.startSessionRun, {
        sessionId,
      });
      return null;
    }
    await blockSession(ctx, session, resolution);
    return null;
  },
});

/**
 * Records who runs the session before the Worker is called (callback
 * check). The run-as is resolved again here, in the same transaction as the
 * write: if it changed since `loadRunTarget` (a connection or membership
 * changed) nothing is claimed and the start is tried again, so a session
 * can only ever be claimed for the identity the rule picks now.
 */
export const claimRun = internalMutation({
  args: { sessionId: v.id("sessions"), runAsUserId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { sessionId, runAsUserId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (session?.state !== "starting" || session.runnerName) {
      return false;
    }
    const resolution = await loadSessionRunAs(ctx, session);
    if (!resolution.ok || runAsUserIdOf(resolution.runAs) !== runAsUserId) {
      await ctx.scheduler.runAfter(0, internal.threadRuns.startSessionRun, {
        sessionId,
      });
      return false;
    }
    await ctx.db.patch("sessions", sessionId, {
      runAsUserId,
      updatedAt: Date.now(),
    });
    // This run was blocked before (restarted): its connection row is done.
    await resolveConnectionRows(ctx, session.threadId, sessionId);
    return true;
  },
});

/**
 * A started session whose run-as account can't be used any more (the
 * member left, their connection or the workspace key went away): blocked
 * with `needs_connection` (container stopped on its own account, connect
 * card, inbox item, `worker-blocked` wake). It never moves to another
 * account; "Run on my connection" restarts it as a new session.
 */
export const blockLostRunAs = internalMutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (!session || isTerminalSession(session.state)) {
      return null;
    }
    if (await runAsUsable(ctx, session)) {
      return null;
    }
    await blockSession(ctx, session, {
      ok: false,
      reason: "run_as_lost",
      workspaceKeyFailing: false,
    });
    return null;
  },
});

const MEMBER_SESSIONS_PAGE = 100;

/**
 * A member left the workspace (workspaces.memberRemoved): every open
 * session that runs on their account is blocked (`run_as_lost`) so nothing
 * runs on it any more. Pages through the workspace's sessions.
 */
export const blockMemberSessions = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, userId, cursor }) => {
    const page = await ctx.db
      .query("sessions")
      .withIndex("by_organizationId_and_updatedAt", (q) =>
        q.eq("organizationId", organizationId)
      )
      .paginate({ numItems: MEMBER_SESSIONS_PAGE, cursor: cursor ?? null });
    for (const session of page.page) {
      if (session.runAsUserId !== userId || isTerminalSession(session.state)) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: one block per session, in order.
      await blockSession(ctx, session, {
        ok: false,
        reason: "run_as_lost",
        workspaceKeyFailing: false,
      });
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.threadRuns.blockMemberSessions, {
        organizationId,
        userId,
        cursor: page.continueCursor,
      });
    }
    return null;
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
    const loaded: LoadedRunTarget = await ctx.runQuery(
      internal.threadRuns.loadRunTarget,
      { sessionId }
    );
    if (!loaded.ok) {
      if (loaded.blocked) {
        await ctx.runMutation(internal.threadRuns.recordBlocked, {
          sessionId,
        });
        return null;
      }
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
    const identity = {
      organizationId: target.organizationId,
      userId: target.runAsUserId,
    };
    const plan = target.workerPermissionMode === "plan";
    if (plan) {
      try {
        await requirePlanModeSupport(identity);
      } catch (error) {
        await fail(attemptErrorOf(error).message);
        return null;
      }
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
      const mcp = await workerMcpForSession(ctx, sessionId, { plan });
      const mcpLine = mcpPromptLine(mcp.names);
      const prompt = mcpLine ? `${target.prompt}\n\n${mcpLine}` : target.prompt;
      // ---- end workerMcp ----
      const { runnerName } = await startRunRequest(identity, {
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
        permissionMode: target.workerPermissionMode,
        instance: target.instance,
      });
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
    /**
     * The run-as account may still be used (runAs.runAsUsable). False: a
     * new turn, resume or Remote Control start blocks the session instead
     * (blockLostRunAs); stop and suspend still go out.
     */
    runAsUsable: v.boolean(),
    runnerName: v.string(),
    /** The thread's mode as the worker CLI runs it (every turn reads it fresh). */
    workerPermissionMode: workerPermissionModeValidator,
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
    const thread = await ctx.db.get("threads", session.threadId);
    return {
      organizationId: session.organizationId,
      runAsUserId: session.runAsUserId,
      runAsUsable: await runAsUsable(ctx, session),
      runnerName: session.runnerName,
      // A removed thread can't loosen anything: run read-only.
      workerPermissionMode: thread
        ? workerPermissionMode(await threadPermissionOf(ctx, thread))
        : "plan",
      git: await gitTargetOf(ctx, session),
    };
  },
});

/** Transcript items a history seed looks at (newest). */
const SEED_ITEMS = 200;

/**
 * The session's history summary (historySeed.ts), sent with every start
 * of an existing session: the runtime uses it only when the worker's CLI
 * conversation can't be restored and a new one starts.
 */
export const historySeedFor = internalQuery({
  args: { sessionId: v.id("sessions") },
  returns: v.string(),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    const thread = session
      ? await ctx.db.get("threads", session.threadId)
      : null;
    if (!(session && thread)) {
      return "";
    }
    const items = await ctx.db
      .query("sessionItems")
      .withIndex("by_sessionId_and_seq", (q) => q.eq("sessionId", sessionId))
      .order("desc")
      .take(SEED_ITEMS);
    const lastDriven = session.driverCommits?.at(-1)?.sha;
    const lastCommit = session.ci?.headSha ?? lastDriven;
    return buildHistorySeed({
      agentKey: session.agentKey,
      task: session.task,
      threadKey: threadKey(thread.number),
      threadTitle: thread.title,
      items: items.reverse().map(toSeedItem),
      ...(session.branch ? { branch: session.branch } : {}),
      ...(session.prUrl ? { prUrl: session.prUrl } : {}),
      ...(lastCommit ? { lastCommit } : {}),
    });
  },
});

const toSeedItem = (item: Doc<"sessionItems">): SeedItem => {
  switch (item.type) {
    case "message":
      return { type: "message", authorId: item.authorId, text: item.text };
    case "tool-call":
      return { type: "tool-call", tool: item.tool, command: item.command };
    case "tool-result":
      return {
        type: "tool-result",
        output: item.output,
        ...(item.exitCode === undefined ? {} : { exitCode: item.exitCode }),
      };
    case "thought":
      return { type: "thought", text: item.text };
    default:
      return { type: "review" };
  }
};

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
    if (!handle.runAsUsable) {
      await ctx.runMutation(internal.threadRuns.blockLostRunAs, { sessionId });
      return null;
    }
    const identity = {
      organizationId: handle.organizationId,
      userId: handle.runAsUserId,
    };
    const plan = handle.workerPermissionMode === "plan";
    try {
      if (plan) {
        await requirePlanModeSupport(identity);
      }
      // workerMcp: fresh MCP tokens per follow-up (OAuth tokens expire).
      const [{ servers: mcpServers }, gitToken] = await Promise.all([
        workerMcpForSession(ctx, sessionId, { plan }),
        freshGitToken(sessionId, handle.git),
      ]);
      const historySeed: string = await ctx.runQuery(
        internal.threadRuns.historySeedFor,
        { sessionId }
      );
      await messageRunRequest(identity, {
        runnerName: handle.runnerName,
        sessionId,
        text,
        mcpServers,
        permissionMode: handle.workerPermissionMode,
        ...(gitToken ? { gitToken } : {}),
        ...(historySeed ? { historySeed } : {}),
      });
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

/**
 * POST /run/suspend (best effort: the session already reads `suspended`; a
 * runtime that missed it still suspends after 30 min idle).
 */
export const suspendRun = internalAction({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const handle: RunHandle = await ctx.runQuery(
      internal.threadRuns.runHandle,
      { sessionId }
    );
    if (!handle) {
      return null;
    }
    try {
      await suspendRunRequest(
        { organizationId: handle.organizationId, userId: handle.runAsUserId },
        { runnerName: handle.runnerName, sessionId }
      );
    } catch (error) {
      console.warn("suspendRun failed", sessionId, error);
    }
    return null;
  },
});

/** The runtime refused a resume: back to `suspended`, the thread is told. */
export const noteResumeFailure = internalMutation({
  args: { sessionId: v.id("sessions"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, { sessionId, error }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (session?.state !== "waiting") {
      return null;
    }
    const thread = await ctx.db.get("threads", session.threadId);
    if (!thread) {
      return null;
    }
    const now = Date.now();
    await ctx.db.patch("sessions", sessionId, {
      state: "suspended",
      suspendedAt: now,
      suspendReason: session.suspendReason ?? "manual",
      reopenPending: undefined,
      updatedAt: now,
    });
    await postEvent(ctx, thread, {
      actorId: session.agentKey,
      kind: "status",
      text: `couldn't resume: ${clipLine(error, ERROR_MAX)}`,
    });
    return null;
  },
});

/** POST /run/resume with a fresh git token (a fallback clone may need it). */
export const resumeRun = internalAction({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const handle: RunHandle = await ctx.runQuery(
      internal.threadRuns.runHandle,
      { sessionId }
    );
    if (!handle) {
      return null;
    }
    if (!handle.runAsUsable) {
      await ctx.runMutation(internal.threadRuns.blockLostRunAs, { sessionId });
      return null;
    }
    try {
      const gitToken = await freshGitToken(sessionId, handle.git);
      const historySeed: string = await ctx.runQuery(
        internal.threadRuns.historySeedFor,
        { sessionId }
      );
      await resumeRunRequest(
        { organizationId: handle.organizationId, userId: handle.runAsUserId },
        {
          runnerName: handle.runnerName,
          sessionId,
          ...(gitToken ? { gitToken } : {}),
          ...(historySeed ? { historySeed } : {}),
        }
      );
    } catch (error) {
      await ctx.runMutation(internal.threadRuns.noteResumeFailure, {
        sessionId,
        error: attemptErrorOf(error).message,
      });
    }
    return null;
  },
});

// ---- Continue in Claude (Remote Control) ------------------------------------------------------

/**
 * The runtime refused (or never got) a Remote Control start/stop: the
 * session's `remoteControl` ends with the error. `not_logged_in` means the
 * vault has no claude.ai login for the driver: their login row is marked
 * disconnected and the code reads `REMOTE_CONTROL_LOGIN_REQUIRED`.
 */
export const noteRemoteControlFailure = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    code: v.string(),
    error: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { sessionId, code, error }) => {
    const session = await ctx.db.get("sessions", sessionId);
    const rc = session?.remoteControl;
    if (!(session && rc)) {
      return null;
    }
    const loginMissing = code === "not_logged_in";
    if (loginMissing) {
      const login = await ctx.db
        .query("remoteControlLogins")
        .withIndex("by_organizationId_and_userId", (q) =>
          q.eq("organizationId", session.organizationId).eq("userId", rc.userId)
        )
        .first();
      if (login?.status === "connected") {
        await ctx.db.patch("remoteControlLogins", login._id, {
          status: "disconnected",
          updatedAt: Date.now(),
        });
      }
    }
    await endRemoteControl(ctx, session, {
      reason: "error",
      error,
      errorCode: loginMissing ? "REMOTE_CONTROL_LOGIN_REQUIRED" : code,
    });
    return null;
  },
});

/** Retries of an unanswered stop, then the person can stop again. */
const RC_STOP_ATTEMPTS = 6;
const RC_STOP_RETRY_MS = 30_000;
/** A stop the runtime took: check again if no callback came by then. */
const RC_STOP_CONFIRM_MS = 3 * 60_000;
const RC_CONFIRM_CHECKS = 20;

/**
 * Start (or stop) didn't get a definite answer (timeout, unreachable,
 * 5xx): Remote Control may be running, so it is not marked ended. It
 * goes to `ending` and a stop reconciles with the runtime.
 */
export const noteRemoteControlUncertain = internalMutation({
  args: { sessionId: v.id("sessions"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, { sessionId, error }) => {
    const session = await ctx.db.get("sessions", sessionId);
    const rc = session?.remoteControl;
    if (!(session && rc) || rc.status === "ended" || rc.status === "error") {
      return null;
    }
    await ctx.db.patch("sessions", sessionId, {
      remoteControl: {
        ...rc,
        status: "ending",
        error: clipLine(error, ERROR_MAX),
      },
      updatedAt: Date.now(),
    });
    await ctx.scheduler.runAfter(
      RC_STOP_RETRY_MS,
      internal.threadRuns.stopRemoteControlRun,
      { sessionId, startedAt: rc.startedAt, attempt: 0 }
    );
    return null;
  },
});

/** The runtime confirmed nothing runs: Remote Control is over here too. */
export const confirmRemoteControlEnded = internalMutation({
  args: { sessionId: v.id("sessions"), startedAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { sessionId, startedAt }) => {
    const session = await ctx.db.get("sessions", sessionId);
    const rc = session?.remoteControl;
    if (!(session && rc) || rc.startedAt !== startedAt) {
      return null;
    }
    await endRemoteControl(ctx, session, {
      reason: rc.error ? "error" : "stopped",
      ...(rc.error ? { error: rc.error } : {}),
    });
    return null;
  },
});

/** Still `ending` for this run (no callback yet)? */
export const remoteControlPending = internalQuery({
  args: { sessionId: v.id("sessions"), startedAt: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { sessionId, startedAt }) => {
    const rc = (await ctx.db.get("sessions", sessionId))?.remoteControl;
    return rc?.status === "ending" && rc.startedAt === startedAt;
  },
});

/**
 * POST /run/remote-control/start with a fresh git token. A definite
 * refusal (4xx) ends `remoteControl` with it; no answer reconciles.
 */
export const startRemoteControlRun = internalAction({
  args: {
    sessionId: v.id("sessions"),
    driverUserId: v.string(),
    name: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { sessionId, driverUserId, name }) => {
    const handle: RunHandle = await ctx.runQuery(
      internal.threadRuns.runHandle,
      { sessionId }
    );
    if (!handle) {
      await ctx.runMutation(internal.threadRuns.noteRemoteControlFailure, {
        sessionId,
        code: "unavailable",
        error: "The session isn't running.",
      });
      return null;
    }
    if (!handle.runAsUsable) {
      await ctx.runMutation(internal.threadRuns.blockLostRunAs, { sessionId });
      return null;
    }
    try {
      const gitToken = await freshGitToken(sessionId, handle.git);
      const historySeed: string = await ctx.runQuery(
        internal.threadRuns.historySeedFor,
        { sessionId }
      );
      await startRemoteControlRequest(
        { organizationId: handle.organizationId, userId: handle.runAsUserId },
        {
          runnerName: handle.runnerName,
          sessionId,
          driverUserId,
          name,
          ...(gitToken ? { gitToken } : {}),
          ...(historySeed ? { historySeed } : {}),
        }
      );
    } catch (error) {
      if (isDefiniteRefusal(error)) {
        await ctx.runMutation(internal.threadRuns.noteRemoteControlFailure, {
          sessionId,
          code: error instanceof WorkerError ? error.code : "internal",
          error: attemptErrorOf(error).message,
        });
      } else {
        await ctx.runMutation(internal.threadRuns.noteRemoteControlUncertain, {
          sessionId,
          error: `Couldn't confirm Remote Control started: ${attemptErrorOf(error).message}`,
        });
      }
    }
    return null;
  },
});

/**
 * POST /run/remote-control/stop (fresh git token for the push after it),
 * and the reconciliation behind it: Remote Control is only marked ended
 * here when the runtime says nothing runs (or the runner is gone);
 * otherwise its `remote-control-ended` callback ends it. No answer: retry
 * with backoff; a stop it took but never reported is checked again.
 */
export const stopRemoteControlRun = internalAction({
  args: {
    sessionId: v.id("sessions"),
    startedAt: v.number(),
    attempt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { sessionId, startedAt, attempt }) => {
    const pending: boolean = await ctx.runQuery(
      internal.threadRuns.remoteControlPending,
      { sessionId, startedAt }
    );
    if (!pending) {
      return null;
    }
    const handle: RunHandle = await ctx.runQuery(
      internal.threadRuns.runHandle,
      { sessionId }
    );
    if (!handle) {
      // No runner left: nothing can be running.
      await ctx.runMutation(internal.threadRuns.confirmRemoteControlEnded, {
        sessionId,
        startedAt,
      });
      return null;
    }
    try {
      const gitToken = await freshGitToken(sessionId, handle.git);
      const { stopping } = await stopRemoteControlRequest(
        { organizationId: handle.organizationId, userId: handle.runAsUserId },
        {
          runnerName: handle.runnerName,
          sessionId,
          ...(gitToken ? { gitToken } : {}),
        }
      );
      if (stopping && attempt + 1 < RC_CONFIRM_CHECKS) {
        await ctx.scheduler.runAfter(
          RC_STOP_CONFIRM_MS,
          internal.threadRuns.stopRemoteControlRun,
          { sessionId, startedAt, attempt: attempt + 1 }
        );
      } else if (!stopping) {
        await ctx.runMutation(internal.threadRuns.confirmRemoteControlEnded, {
          sessionId,
          startedAt,
        });
      }
    } catch (error) {
      if (isDefiniteRefusal(error)) {
        // 404: the runtime has no such session (nothing runs there).
        await ctx.runMutation(internal.threadRuns.confirmRemoteControlEnded, {
          sessionId,
          startedAt,
        });
        return null;
      }
      console.warn("stopRemoteControlRun failed", sessionId, error);
      if (attempt + 1 < RC_STOP_ATTEMPTS) {
        await ctx.scheduler.runAfter(
          RC_STOP_RETRY_MS * 2 ** attempt,
          internal.threadRuns.stopRemoteControlRun,
          { sessionId, startedAt, attempt: attempt + 1 }
        );
      }
      // Out of retries: it stays `ending`; stopping again retries.
    }
    return null;
  },
});

/** Every 40 min while Remote Control runs: a fresh git token (via resume). */
export const refreshRemoteControlToken = internalAction({
  args: { sessionId: v.id("sessions"), startedAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { sessionId, startedAt }) => {
    const live: boolean = await ctx.runQuery(
      internal.threadRuns.remoteControlActive,
      { sessionId, startedAt }
    );
    const handle: RunHandle = live
      ? await ctx.runQuery(internal.threadRuns.runHandle, { sessionId })
      : null;
    if (!handle) {
      return null;
    }
    try {
      const gitToken = await freshGitToken(sessionId, handle.git);
      if (gitToken) {
        // Resume of a session that isn't suspended only stores the token.
        await resumeRunRequest(
          { organizationId: handle.organizationId, userId: handle.runAsUserId },
          { runnerName: handle.runnerName, sessionId, gitToken }
        );
      }
    } catch (error) {
      console.warn("refreshRemoteControlToken failed", sessionId, error);
    }
    await ctx.scheduler.runAfter(
      RC_TOKEN_REFRESH_MS,
      internal.threadRuns.refreshRemoteControlToken,
      { sessionId, startedAt }
    );
    return null;
  },
});

export const remoteControlActive = internalQuery({
  args: { sessionId: v.id("sessions"), startedAt: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { sessionId, startedAt }) => {
    const rc = (await ctx.db.get("sessions", sessionId))?.remoteControl;
    return rc?.status === "active" && rc.startedAt === startedAt;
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
      defaultBranch: v.optional(v.string()),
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
      defaultBranch: repository.defaultBranch,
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
