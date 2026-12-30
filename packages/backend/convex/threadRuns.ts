import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { workerInstructions } from "./agentFileModel";
import { roleNoteFiles } from "./agentFiles";
import { workspaceAskFirst } from "./askFirstLists";
import { baseHealthFor } from "./baseHealth";
import { BROWSER_PROMPT_LINE, withoutApprovalMark } from "./browserModel";
import {
  containerSizeValidator,
  largerContainerSize,
  resolveContainerSize,
} from "./containerSizes";
import { DESKTOP_PROMPT_LINE, roleUsesDesktopApps } from "./desktopModel";
import {
  createPullRequest,
  getBranchHead,
  getPullRequest,
  githubAppConfig,
  installationToken,
  markPullRequestReady as markReadyOnGithub,
  requireGithubAppConfig,
} from "./github";
import {
  githubIdsOf,
  installationOf,
  isDirectFolder,
  isLocalRepository,
} from "./githubModel";
import { resolveRunModel } from "./harnessDefaultModel";
import { markRemoteControlReconnect, refreshHostLogins } from "./harnesses";
import { isDesktop, isRunnableHarnessId } from "./harnessFallback";
import { cliModelFor, harnessLabel } from "./harnessModels";
import { liveHarnessIdValidator } from "./harnessProtocol";
import type { PrepInstance, RunStart } from "./harnessWorker";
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
import { resolveConnectionRows } from "./inboxNotify";
import { decryptSecret } from "./integrationCrypto";
import { baseFailingNames, mergeApprovalsFor } from "./mergeSafety";
import { wakeOwner } from "./orchestratorWake";
import { watchPr } from "./prFeedback";
import {
  SECRETS_WITHHELD_NOTE,
  secretsForRole,
  secretsWithheld,
} from "./repoSecretScope";
import {
  blockSession,
  findHarnessConnection,
  loadSessionRunAs,
  runAsUsable,
} from "./runAs";
import { originalRequestFor } from "./sessionBrief";
import { admit } from "./sessionCapacity";
import { runRepoFor } from "./sessionGit";
import { endRemoteControl, failSession } from "./sessions";
import { skillsPromptLine } from "./skillModel";
import { runSkillValidator, skillsForRole } from "./skillTables";
import {
  markReady,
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
  buildScratchHarnessPrompt,
  clipLine,
  isTerminalSession,
  threadBrowserGroup,
  threadKey,
  WORKSPACE_RUN_AS,
  workerPermissionModeValidator,
} from "./threadModel";
import { roleGateApplies, workerPermissionMode } from "./threadPermissions";
import { mcpPromptLine, workerMcpForSession } from "./workerMcp";

// Harness runs for worker sessions (docs/threads-runtime-design.md, "Runtime
// Worker: run sessions"): start a session's container + first turn, send
// follow-up turns, stop, and open the session branch's pull request through
// the GitHub App. Actions only fetch; state changes go through the internal
// mutations here and in sessions.ts (the runtime callback).

const MAX_SECRETS = 100;
/** Recent thread events searched for an earlier secrets-withheld note. */
const WITHHELD_NOTE_SCAN = 200;
/** Fresh git token for the runtime while Remote Control runs (they last 1 h). */
const RC_TOKEN_REFRESH_MS = 40 * 60_000;
const ERROR_MAX = 500;
const PR_TITLE_MAX = 256;
const PR_BODY_MAX = 60_000;
const MAX_PR_CARDS = 20;
const MAX_CHECK_ROWS = 200;
const DRAFTS_UNSUPPORTED_NOTE =
  "Opened as a normal PR: this repository's plan does not support drafts.";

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
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Local dev only: a deployment vendors and other people can't reach. */
const isLocalDeployment = (): boolean =>
  URL.canParse(env.CONVEX_SITE_URL) &&
  LOOPBACK_HOSTS.has(new URL(env.CONVEX_SITE_URL).hostname);

const mintGitToken = async (git: {
  githubRepoId: number;
  installationId: number;
  permission: RolePermission;
}): Promise<string> => {
  const config = githubAppConfig();
  if (!config && isLocalDeployment()) {
    // No GitHub App in local dev: the runtime treats "" as a public clone
    // without push (devSeed:demoRepository, scripts/fake-worker.ts).
    return "";
  }
  return await installationToken(
    config ?? requireGithubAppConfig(),
    git.installationId,
    {
      repositoryIds: [git.githubRepoId],
      permissions: GIT_PERMISSIONS[git.permission],
    }
  );
};

// ---- startSessionRun ------------------------------------------------------------------

const runTargetValidator = v.object({
  organizationId: v.string(),
  /** Files the agent presents from its sandbox are kept for this thread. */
  threadId: v.id("threads"),
  /** The role's skills from the marketplace (skillTables.ts). */
  skills: v.array(runSkillValidator),
  /** Always `workspace` (WORKSPACE_RUN_AS): the workspace connection. */
  runAsUserId: v.string(),
  harnessId: liveHarnessIdValidator,
  modelId: v.string(),
  agentKey: v.string(),
  /** The work branch; absent without a repository (scratch workspace). */
  branch: v.optional(v.string()),
  prompt: v.string(),
  workerPermissionMode: workerPermissionModeValidator,
  /** Container size: the role's, at least the repo's sandbox size. */
  instance: containerSizeValidator,
  /** Repository secrets are withheld (repoSecretScope.secretsWithheld). */
  secretsWithheld: v.boolean(),
  /** The agent gets the web browser (desktop app: every agent). */
  browser: v.boolean(),
  /** Its tab group's title in the person's own browser (browserGroupTitle). */
  browserGroup: v.optional(v.string()),
  /** A person let this agent use apps on their computer (desktopModel.ts). */
  desktop: v.optional(v.boolean()),
  permission: v.union(
    v.literal("read-only"),
    v.literal("edit-code"),
    v.literal("open-prs")
  ),
  /** Null: no repository (a research task), an empty scratch workspace. */
  repo: v.union(
    v.null(),
    v.object({
      fullName: v.string(),
      cloneUrl: v.string(),
      defaultBranch: v.string(),
      /** GitHub ids a git token is minted for; null for a local folder (no token). */
      git: v.union(
        v.null(),
        v.object({ githubRepoId: v.number(), installationId: v.number() })
      ),
      snapshotKey: v.optional(v.string()),
      secrets: v.array(v.object({ name: v.string(), valueEnc: v.string() })),
      /** Ref a new work branch starts from (sessionGit.runRepoFor). */
      startRef: v.optional(v.string()),
      /** Extra refs the runtime fetches before the turn. */
      fetchRefs: v.optional(v.array(v.string())),
      /** A local folder without git: the agent works in the folder itself. */
      direct: v.optional(v.literal(true)),
    })
  ),
});
type RunTarget = typeof runTargetValidator.type;

type TargetLoad =
  | RunTarget
  | string
  | { blocked: true; organizationId: string };

/**
 * Every agent gets the web browser on the desktop app; Handoff picks which
 * browser (docs/browser.md), and "Ask me first" guards what it does there.
 */
const agentsHaveBrowser = (): boolean => isDesktop();

/**
 * What a worker asks a person about first on this thread: the workspace's
 * Ask me first lines, then its role's own. Never ask mode lifts both.
 */
const askFirstFor = async (
  ctx: QueryCtx,
  role: Doc<"agentRoles">,
  permission: Parameters<typeof roleGateApplies>[0]
): Promise<readonly string[]> => {
  if (!roleGateApplies(permission)) {
    return [];
  }
  const lines = await workspaceAskFirst(ctx, role.organizationId);
  const seen = new Set(lines.map((line) => line.trim().toLowerCase()));
  const own = (role.askFirst ?? []).filter(
    (line) => !seen.has(line.trim().toLowerCase())
  );
  return [...lines, ...own];
};

/** The run target of a session without a repository: a scratch workspace. */
const scratchTarget = async (
  ctx: QueryCtx,
  input: {
    askFirst: readonly string[];
    base: Omit<RunTarget, "branch" | "prompt" | "repo" | "instance">;
    role: Doc<"agentRoles">;
    session: Doc<"sessions">;
    thread: Doc<"threads">;
  }
): Promise<RunTarget> => {
  const { role, session, thread } = input;
  const harnessPrompt = buildScratchHarnessPrompt({
    askFirst: input.askFirst,
    instructions: workerInstructions(
      role.instructions,
      await roleNoteFiles(ctx, role)
    ),
    key: session.agentKey,
    threadKey: threadKey(thread.number),
    threadTitle: thread.title,
    task: session.task,
  });
  const originalRequest = await originalRequestFor(ctx, thread);
  return {
    ...input.base,
    secretsWithheld: false,
    instance: resolveContainerSize(role.containerSize),
    prompt: originalRequest
      ? `${harnessPrompt}\n\n${originalRequest}`
      : harnessPrompt,
    repo: null,
  };
};

const loadTarget = async (
  ctx: QueryCtx,
  sessionId: Id<"sessions">
): Promise<TargetLoad> => {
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
  if (session.repositoryId && !repository) {
    return "The session's repository was removed.";
  }
  const ids = repository ? githubIdsOf(repository) : null;
  const installation = await installationOf(ctx.db, ids);
  if (repository && ids && !installation) {
    return `GitHub access to ${repository.fullName} was removed.`;
  }
  const { harnessId } = session;
  if (!isRunnableHarnessId(harnessId)) {
    return `${harnessLabel(harnessId)} runs only on the Handoff desktop app.`;
  }
  // Run-as (runAs.ts): the workspace's connection for the harness, else
  // blocked.
  const resolution = await loadSessionRunAs(ctx, session);
  if (!resolution.ok) {
    return { blocked: true, organizationId: session.organizationId };
  }
  const runAsUserId = WORKSPACE_RUN_AS;
  const connection = await findHarnessConnection(ctx, {
    organizationId: session.organizationId,
    harnessId,
  });
  const threadPermission = await threadPermissionOf(ctx, thread);
  const base = {
    organizationId: session.organizationId,
    threadId: session.threadId,
    skills: await skillsForRole(ctx, session.roleId),
    runAsUserId,
    harnessId,
    modelId: resolveRunModel(
      harnessId,
      session.modelId,
      connection?.defaultModelId
    ),
    agentKey: session.agentKey,
    permission: role.permission,
    secretsWithheld: false,
    workerPermissionMode: workerPermissionMode(threadPermission),
    browser: agentsHaveBrowser(),
    browserGroup: threadBrowserGroup(thread),
    desktop: roleUsesDesktopApps(role, isDesktop()),
  };
  const askFirst = await askFirstFor(ctx, role, threadPermission);
  if (!repository) {
    return await scratchTarget(ctx, {
      askFirst,
      base,
      role,
      session,
      thread,
    });
  }
  const allSecrets = await ctx.db
    .query("repositorySecrets")
    .withIndex("by_repositoryId_and_name", (q) =>
      q.eq("repositoryId", repository._id)
    )
    .take(MAX_SECRETS);
  const withheld = await secretsWithheld(ctx, thread);
  const secrets = secretsForRole(allSecrets, role.permission, { withheld });
  const runRepo = await runRepoFor(ctx, { session, thread, repository });
  const branch = runRepo.workBranch;
  const harnessPrompt = buildHarnessPrompt({
    askFirst,
    instructions: workerInstructions(
      role.instructions,
      await roleNoteFiles(ctx, role)
    ),
    key: session.agentKey,
    permission: role.permission,
    threadKey: threadKey(thread.number),
    threadTitle: thread.title,
    repoFullName: repository.fullName,
    branch,
    task: session.task,
    local: isLocalRepository(repository),
    direct: isDirectFolder(repository),
  });
  const originalRequest = await originalRequestFor(ctx, thread);
  return {
    ...base,
    branch,
    secretsWithheld: withheld,
    instance: largerContainerSize(
      resolveContainerSize(role.containerSize),
      INSTANCE_BY_SIZE[repository.sandboxSize]
    ),
    prompt: originalRequest
      ? `${harnessPrompt}\n\n${originalRequest}`
      : harnessPrompt,
    repo: {
      fullName: repository.fullName,
      cloneUrl: repository.cloneUrl,
      defaultBranch: runRepo.branch,
      git:
        ids && installation
          ? {
              githubRepoId: ids.githubRepoId,
              installationId: installation.installationId,
            }
          : null,
      snapshotKey: isDirectFolder(repository)
        ? undefined
        : repository.snapshot?.snapshotKey,
      secrets: secrets.map(({ name, valueEnc }) => ({ name, valueEnc })),
      ...(isDirectFolder(repository) ? { direct: true as const } : {}),
      ...(runRepo.startRef === undefined ? {} : { startRef: runRepo.startRef }),
      ...(runRepo.fetchRefs === undefined
        ? {}
        : { fetchRefs: runRepo.fetchRefs }),
    },
  };
};

type LoadedRunTarget =
  | { blocked?: boolean; error: string; ok: false; organizationId?: string }
  | { ok: true; target: RunTarget };

/**
 * Everything `startSessionRun` needs, or why it can't start (`blocked`: the
 * workspace has no usable connection for the harness, see runAs.ts).
 */
export const loadRunTarget = internalQuery({
  args: { sessionId: v.id("sessions") },
  returns: v.union(
    v.object({ ok: v.literal(true), target: runTargetValidator }),
    v.object({
      ok: v.literal(false),
      error: v.string(),
      blocked: v.optional(v.boolean()),
      /** With `blocked`: the session's workspace. */
      organizationId: v.optional(v.string()),
    })
  ),
  handler: async (ctx, { sessionId }): Promise<LoadedRunTarget> => {
    const target = await loadTarget(ctx, sessionId);
    if (typeof target === "string") {
      return { ok: false, error: target };
    }
    if ("blocked" in target) {
      return {
        ok: false,
        error: "needs_connection",
        blocked: true,
        organizationId: target.organizationId,
      };
    }
    return { ok: true, target };
  },
});

/**
 * A session the workspace connection can't run (runAs.ts): checked again
 * here, in one transaction, then blocked (`needs_connection`: failed,
 * connect card, `connection` inbox item, `worker-blocked` wake). If a
 * connection appeared meanwhile the start is simply tried again.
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
 * Records the run-as identity (always the workspace) before the Worker is
 * called (callback check). The workspace connection is checked again here,
 * in the same transaction as the write: if it went away since
 * `loadRunTarget` nothing is claimed and the start is tried again (which
 * then blocks).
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
    if (!resolution.ok || runAsUserId !== WORKSPACE_RUN_AS) {
      await ctx.scheduler.runAfter(0, internal.threadRuns.startSessionRun, {
        sessionId,
      });
      return false;
    }
    if ((await admit(ctx, session)) === "queued") {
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
 * A started session whose workspace connection can't be used any more (it
 * was disconnected, its connector left, or the login died): blocked with
 * `needs_connection` (container stopped, connect card, inbox item,
 * `worker-blocked` wake). Restart it once someone reconnects.
 */
export const blockLostRunAs = internalMutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (!session || isTerminalSession(session.state)) {
      return null;
    }
    const resolution = await loadSessionRunAs(ctx, session);
    if (resolution.ok) {
      return null;
    }
    await blockSession(ctx, session, resolution);
    return null;
  },
});

/**
 * Tells the thread, once, that its runs start without repository secrets
 * (repoSecretScope.secretsWithheld).
 */
const noteSecretsWithheld = async (
  ctx: MutationCtx,
  threadId: Id<"threads">
) => {
  const thread = await ctx.db.get("threads", threadId);
  if (!thread) {
    return;
  }
  const events = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", "event")
    )
    .order("desc")
    .take(WITHHELD_NOTE_SCAN);
  const noted = events.some(
    (row) => row.type === "event" && row.text === SECRETS_WITHHELD_NOTE
  );
  if (!noted) {
    await postEvent(ctx, thread, {
      kind: "status",
      text: SECRETS_WITHHELD_NOTE,
    });
  }
};

export const markStarted = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    runnerName: v.string(),
    /** The run started without repository secrets: tell the thread once. */
    secretsWithheld: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { sessionId, runnerName, secretsWithheld: withheld }
  ) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (!session || isTerminalSession(session.state)) {
      return null;
    }
    await ctx.db.patch("sessions", sessionId, {
      runnerName,
      updatedAt: Date.now(),
    });
    if (withheld) {
      await noteSecretsWithheld(ctx, session.threadId);
    }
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

/** The repo part of POST /run/start: the repository, else a scratch workspace. */
const runRepoOf = (target: RunTarget): RunStart["repo"] => {
  const { repo } = target;
  if (!repo) {
    return { scratch: true };
  }
  return {
    fullName: repo.fullName,
    cloneUrl: repo.cloneUrl,
    branch: repo.defaultBranch,
    workBranch: target.branch ?? "",
    ...(repo.direct ? { direct: true as const } : {}),
    ...(repo.startRef === undefined ? {} : { startRef: repo.startRef }),
    ...(repo.fetchRefs === undefined ? {} : { fetchRefs: repo.fetchRefs }),
  };
};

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
    let loaded: LoadedRunTarget = await ctx.runQuery(
      internal.threadRuns.loadRunTarget,
      { sessionId }
    );
    if (!loaded.ok && loaded.blocked && loaded.organizationId && isDesktop()) {
      // Desktop: the user may have signed in in a terminal since the last
      // check. Look at the computer's logins once before blocking.
      await refreshHostLogins(ctx, loaded.organizationId);
      loaded = await ctx.runQuery(internal.threadRuns.loadRunTarget, {
        sessionId,
      });
    }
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
      const { repo } = target;
      const [gitToken, secretEnv] = await Promise.all([
        // A local folder is cloned and pushed through file://: no token.
        repo?.git
          ? mintGitToken({ ...repo.git, permission: target.permission })
          : Promise.resolve(""),
        Promise.all(
          (repo?.secrets ?? []).map(
            async (secret) =>
              [secret.name, await decryptSecret(secret.valueEnc)] as const
          )
        ),
      ]);
      // ---- workerMcp: workspace MCP servers (fresh tokens) + prompt line ----
      const mcp = await workerMcpForSession(ctx, sessionId, { plan });
      const mcpLine = mcpPromptLine(mcp.names, mcp.warnings);
      // Skills from the marketplace (skillTables.ts), written into the agent's home.
      const { skills } = target;
      const skillsLine = skillsPromptLine(target.harnessId, skills);
      const tools = computerTools(target);
      // A task never starts approved: only a person's yes to a step does.
      const prompt = [
        withoutApprovalMark(target.prompt),
        mcpLine,
        ...tools.lines,
        skillsLine,
      ]
        .filter(Boolean)
        .join("\n\n");
      // ---- end workerMcp ----
      const { runnerName } = await startRunRequest(identity, {
        sessionId,
        harnessId: target.harnessId,
        // Catalog id -> the CLI's name; none = the harness default model.
        model: cliModelFor(target.harnessId, target.modelId),
        repo: runRepoOf(target),
        threadId: target.threadId,
        snapshotKey: repo?.snapshotKey,
        gitToken,
        env: Object.fromEntries(secretEnv),
        prompt, // workerMcp: target.prompt + MCP line
        mcpServers: mcp.servers, // workerMcp
        ...(skills.length > 0
          ? {
              skills: skills.map(({ name, files }) => ({ name, files })),
            }
          : {}),
        permissionMode: target.workerPermissionMode,
        // A read-only role's turns are never committed or pushed.
        readOnly: target.permission === "read-only",
        ...tools.flags,
        instance: target.instance,
      });
      await ctx.runMutation(internal.threadRuns.markStarted, {
        sessionId,
        runnerName,
        ...(target.secretsWithheld ? { secretsWithheld: true } : {}),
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
    /**
     * The runner's name: the one the runtime answered with, else the name it
     * derives for the session (a start that timed out may still run).
     */
    runnerName: v.string(),
    /** The runtime confirmed the start (`sessions.runnerName` is set). */
    started: v.boolean(),
    /**
     * Refs a turn fetches first (sessionGit.runRepoFor: the thread's sibling
     * work branches and PR heads), so follow-ups see branches made since.
     */
    fetchRefs: v.optional(v.array(v.string())),
    /** The thread's mode as the worker CLI runs it (every turn reads it fresh). */
    workerPermissionMode: workerPermissionModeValidator,
    /** The role may use the web browser now (desktop, browserModel.ts). */
    browser: v.boolean(),
    /** A person lets the role use apps on the computer now (desktopModel.ts). */
    desktop: v.optional(v.boolean()),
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

/** The runner name the runtime derives for a session (run-spec.ts). */
const sessionRunnerName = (sessionId: Id<"sessions">) => `session:${sessionId}`;

/**
 * A handle for work that needs a session the runtime confirmed (a turn,
 * resume, Remote Control); null for one that never started.
 */
const startedHandle = (handle: RunHandle): RunHandle =>
  handle?.started ? handle : null;

/** The session's fetch refs (none without its thread or repository). */
const fetchRefsOf = async (
  ctx: QueryCtx,
  session: Doc<"sessions">,
  thread: Doc<"threads"> | null
): Promise<string[] | undefined> => {
  const repository = session.repositoryId
    ? await ctx.db.get("repositories", session.repositoryId)
    : null;
  if (!(thread && repository)) {
    return;
  }
  const { fetchRefs } = await runRepoFor(ctx, { session, thread, repository });
  return fetchRefs && fetchRefs.length > 0 ? fetchRefs : undefined;
};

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
  const ids = repository ? githubIdsOf(repository) : null;
  const installation = await installationOf(ctx.db, ids);
  if (!(role && ids && installation)) {
    return null;
  }
  return {
    installationId: installation.installationId,
    githubRepoId: ids.githubRepoId,
    permission: role.permission,
  };
};

/** The browser and the person's apps a start gets: run flags and prompt lines. */
const computerTools = (
  target: Pick<RunTarget, "browser" | "browserGroup" | "desktop">
): {
  flags: { browser?: true; browserGroup?: string; desktop?: true };
  lines: string[];
} => ({
  flags: {
    ...(target.browser ? { browser: true } : {}),
    ...(target.browser && target.browserGroup
      ? { browserGroup: target.browserGroup }
      : {}),
    ...(target.desktop ? { desktop: true } : {}),
  },
  lines: [
    target.browser ? BROWSER_PROMPT_LINE : "",
    target.desktop ? DESKTOP_PROMPT_LINE : "",
  ],
});

/** Whether the session's role may use apps on the computer now (read fresh each turn). */
const sessionUsesDesktopApps = async (
  ctx: QueryCtx,
  roleId: Id<"agentRoles"> | undefined
): Promise<boolean> => {
  const role = roleId ? await ctx.db.get("agentRoles", roleId) : null;
  return role ? roleUsesDesktopApps(role, isDesktop()) : false;
};

export const runHandle = internalQuery({
  args: { sessionId: v.id("sessions") },
  returns: runHandleValidator,
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get("sessions", sessionId);
    if (!session?.runAsUserId) {
      return null;
    }
    const thread = await ctx.db.get("threads", session.threadId);
    const fetchRefs = await fetchRefsOf(ctx, session, thread);
    return {
      organizationId: session.organizationId,
      // Always the workspace identity: the runtime re-homes a session
      // started under a member's login (before the workspace connection).
      runAsUserId: WORKSPACE_RUN_AS,
      runAsUsable: await runAsUsable(ctx, session),
      runnerName: session.runnerName ?? sessionRunnerName(session._id),
      started: session.runnerName !== undefined,
      // A removed thread can't loosen anything: run read-only.
      workerPermissionMode: thread
        ? workerPermissionMode(await threadPermissionOf(ctx, thread))
        : "plan",
      git: await gitTargetOf(ctx, session),
      browser: agentsHaveBrowser(),
      desktop: await sessionUsesDesktopApps(ctx, session.roleId),
      ...(fetchRefs ? { fetchRefs } : {}),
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

/** Why a follow-up didn't reach the worker. */
const deliveryFailureReasonValidator = v.union(
  v.literal("ended"),
  v.literal("unreachable")
);
type DeliveryFailureReason = typeof deliveryFailureReasonValidator.type;

/**
 * The reason of a failed /run/message: the runtime has no such run (404)
 * or refused it as ended (409), else it didn't answer (timeout, 5xx).
 */
const deliveryFailureReasonOf = (error: unknown): DeliveryFailureReason =>
  error instanceof WorkerError && (error.status === 404 || error.status === 409)
    ? "ended"
    : "unreachable";

const deliveryWakeText = (
  agentKey: string,
  reason: DeliveryFailureReason,
  error: string
) =>
  reason === "ended"
    ? `@${agentKey} did not get your message: its session has ended. Delegate to its role again to continue on the same branch.`
    : `@${agentKey} may not have received your message: the harness runtime did not answer (${clipLine(error, ERROR_MAX)}). Its session is idle now. Send the message again with message_worker; if it fails twice, use request_human.`;

/**
 * A follow-up the runtime refused or never answered: tell the thread, flag
 * the agent, and wake an agent-driven worker's orchestrator (nobody else
 * would notice the message was lost).
 */
export const noteDeliveryFailure = internalMutation({
  args: {
    sessionId: v.id("sessions"),
    error: v.string(),
    reason: v.optional(deliveryFailureReasonValidator),
  },
  returns: v.null(),
  handler: async (ctx, { sessionId, error, reason = "unreachable" }) => {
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
    if (!isTerminalSession(session.state)) {
      await ctx.db.patch("sessions", sessionId, {
        state: "waiting",
        updatedAt: Date.now(),
      });
    }
    await postEvent(ctx, thread, {
      actorId: session.agentKey,
      kind: "status",
      text: `couldn't take the message: ${clipLine(error, ERROR_MAX)}`,
    });
    if (session.driver.kind === "agent") {
      await wakeOwner(ctx, thread._id, session.agentKey, {
        kind: "worker-failed",
        text: deliveryWakeText(session.agentKey, reason, error),
        payload: { sessionId: session._id, agentKey: session.agentKey },
      });
    }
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

/** Session items searched for the follow-up being delivered. */
const FOLLOW_UP_SCAN = 50;

/**
 * The `/run/message` id of a follow-up: its transcript `message` item (the
 * newest one with this text; forwardToSession stores it before scheduling
 * messageRun), so a retried delivery of the same message is queued once by
 * the runtime. Null when the item isn't found (sent without an id).
 */
export const followUpMessageId = internalQuery({
  args: { sessionId: v.id("sessions"), text: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { sessionId, text }) => {
    const items = await ctx.db
      .query("sessionItems")
      .withIndex("by_sessionId_and_seq", (q) => q.eq("sessionId", sessionId))
      .order("desc")
      .take(FOLLOW_UP_SCAN);
    const item = items.find(
      (candidate) => candidate.type === "message" && candidate.text === text
    );
    return item ? `message:${item._id}` : null;
  },
});

/**
 * Whether a failed /run/message is worth one more try (same messageId): no
 * answer (timeout, network) or a 5xx, where the runtime may have queued it.
 */
const isRetryableDelivery = (error: unknown) =>
  error instanceof WorkerError &&
  (error.code === "unreachable" || error.status >= 500);

/**
 * POST /run/message for a session's follow-up turn, with a fresh git token
 * (same scoping as the first turn) so a worker resumed after the first
 * token expired can still push. Carries the follow-up's stable messageId
 * and is retried once when the runtime didn't answer: a message it queued
 * anyway is not queued twice.
 */
/** What POST /run/message needs, read from Convex (throws if a read fails). */
const prepareMessageRun = async (
  ctx: ActionCtx,
  {
    sessionId,
    text,
    given,
  }: { given: string | undefined; sessionId: Id<"sessions">; text: string }
) => {
  const handle = startedHandle(
    await ctx.runQuery(internal.threadRuns.runHandle, { sessionId })
  );
  if (!handle) {
    return { kind: "not-started" as const };
  }
  if (!handle.runAsUsable) {
    return { kind: "lost-run-as" as const };
  }
  const identity = {
    organizationId: handle.organizationId,
    userId: handle.runAsUserId,
  };
  const plan = handle.workerPermissionMode === "plan";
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
  const messageId: string | null =
    given ??
    (await ctx.runQuery(internal.threadRuns.followUpMessageId, {
      sessionId,
      text,
    }));
  const request = {
    runnerName: handle.runnerName,
    sessionId,
    text,
    mcpServers,
    permissionMode: handle.workerPermissionMode,
    browser: handle.browser,
    desktop: handle.desktop === true,
    ...(handle.git ? { readOnly: handle.git.permission === "read-only" } : {}),
    ...(messageId ? { messageId } : {}),
    ...(gitToken ? { gitToken } : {}),
    ...(historySeed ? { historySeed } : {}),
    ...(handle.fetchRefs ? { fetchRefs: handle.fetchRefs } : {}),
  };
  return { kind: "ready" as const, identity, request };
};

/** Tries of a follow-up whose preparation failed (a Convex call timed out). */
const MESSAGE_RUN_ATTEMPTS = 4;
/** Wait before try n+1: 2 s, 8 s, 32 s. */
const messageRunBackoffMs = (attempt: number): number => 2000 * 4 ** attempt;

export const messageRun = internalAction({
  args: {
    sessionId: v.id("sessions"),
    text: v.string(),
    /** Set for queued messages (sessionQueueCore.ts); else looked up by text. */
    messageId: v.optional(v.string()),
    /** Tries so far (0 = the first). */
    attempt: v.optional(v.number()),
    /**
     * The approval this message answers (a worker's own step): once the
     * runtime took it, or it can't, it is no longer delivered again on the
     * next start (approvalRestart.ts).
     */
    approvalId: v.optional(v.id("threadActivities")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { sessionId, text, messageId: given, attempt = 0, approvalId } = args;
    const settle = async (): Promise<void> => {
      if (approvalId) {
        await ctx.runMutation(internal.approvalRestart.answerSettled, {
          approvalId,
        });
      }
    };
    // Everything up to the request reads Convex: a call that failed (e.g. a
    // query timed out under load) is tried again, so the message (already in
    // the transcript, its session marked running) is never silently lost.
    // The runtime dedupes by messageId, so a retry is never a second turn.
    let prepared: Awaited<ReturnType<typeof prepareMessageRun>>;
    try {
      prepared = await prepareMessageRun(ctx, { sessionId, text, given });
    } catch (error) {
      // A deliberate refusal (ConvexError) or the runtime's answer is final.
      const transient = !(
        error instanceof ConvexError || error instanceof WorkerError
      );
      if (transient && attempt + 1 < MESSAGE_RUN_ATTEMPTS) {
        await ctx.scheduler.runAfter(
          messageRunBackoffMs(attempt),
          internal.threadRuns.messageRun,
          { ...args, attempt: attempt + 1 }
        );
        return null;
      }
      await ctx.runMutation(internal.threadRuns.noteDeliveryFailure, {
        sessionId,
        error: attemptErrorOf(error).message,
        reason: deliveryFailureReasonOf(error),
      });
      await settle();
      return null;
    }
    if (prepared.kind === "not-started") {
      // Never confirmed started (or no run at all): nothing to deliver to.
      await ctx.runMutation(internal.threadRuns.noteDeliveryFailure, {
        sessionId,
        error: "the session isn't running.",
        reason: "ended",
      });
      await settle();
      return null;
    }
    if (prepared.kind === "lost-run-as") {
      await ctx.runMutation(internal.threadRuns.blockLostRunAs, { sessionId });
      await settle();
      return null;
    }
    const { identity, request } = prepared;
    try {
      try {
        await messageRunRequest(identity, request);
      } catch (error) {
        if (!(request.messageId && isRetryableDelivery(error))) {
          throw error;
        }
        await messageRunRequest(identity, request);
      }
    } catch (error) {
      const unreachable = isRetryableDelivery(error);
      if (approvalId && unreachable && attempt + 1 < MESSAGE_RUN_ATTEMPTS) {
        // A person's answer is worth waiting for (the runtime may be on its
        // way down or up): tried again, same message id, still marked.
        await ctx.scheduler.runAfter(
          messageRunBackoffMs(attempt),
          internal.threadRuns.messageRun,
          { ...args, attempt: attempt + 1 }
        );
        return null;
      }
      await ctx.runMutation(internal.threadRuns.noteDeliveryFailure, {
        sessionId,
        error: attemptErrorOf(error).message,
        reason: deliveryFailureReasonOf(error),
      });
      if (unreachable) {
        // The runtime never answered (the app is likely closing): the
        // answer stays marked, and the next start delivers it.
        return null;
      }
    }
    await settle();
    return null;
  },
});

/**
 * POST /run/stop (best effort; the session is already marked finished).
 * Sent for any claimed run, started or not (a start that timed out may
 * still have a container); the runtime answering 404 means nothing runs.
 * Never throws.
 */
export const stopRun = internalAction({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    try {
      const handle: RunHandle = await ctx.runQuery(
        internal.threadRuns.runHandle,
        { sessionId }
      );
      if (!handle) {
        return null;
      }
      await stopRunRequest(
        { organizationId: handle.organizationId, userId: handle.runAsUserId },
        { runnerName: handle.runnerName, sessionId }
      );
    } catch (error) {
      if (!(error instanceof WorkerError && error.status === 404)) {
        console.warn("stopRun failed", sessionId, error);
      }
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
    const handle = startedHandle(
      await ctx.runQuery(internal.threadRuns.runHandle, { sessionId })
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
      // The vault had no Claude login: the workspace row says so too.
      await markRemoteControlReconnect(ctx, {
        organizationId: session.organizationId,
      });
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
    const handle = startedHandle(
      await ctx.runQuery(internal.threadRuns.runHandle, { sessionId })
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
    const handle = startedHandle(
      await ctx.runQuery(internal.threadRuns.runHandle, { sessionId })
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
    const handle = live
      ? startedHandle(
          await ctx.runQuery(internal.threadRuns.runHandle, { sessionId })
        )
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
    if (repository && isLocalRepository(repository)) {
      return {
        ok: false as const,
        error: `${repository.fullName} is a local folder: it has no pull requests. Merge the branch with merge_local_branch, or leave it for people to review.`,
      };
    }
    const installation = await installationOf(ctx.db, repository);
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
      githubRepoId: installation.githubRepoId,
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
    // Review feedback on the PR (prFeedback.ts).
    await watchPr(ctx, fresh);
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
    note: v.optional(v.string()),
  }),
  handler: async (
    ctx,
    { sessionId, title, body, draft, actorKey }
  ): Promise<{
    draft: boolean;
    note?: string;
    number: number;
    url: string;
  }> => {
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
    return {
      number: pr.number,
      url: pr.htmlUrl,
      draft: pr.draft,
      ...(pr.draftUnsupported ? { note: DRAFTS_UNSUPPORTED_NOTE } : {}),
    };
  },
});

// ---- mark_pr_ready -----------------------------------------------------------------------------

/** PR cards read to tell whether mark_pr_ready took the PR out of draft. */
const MAX_READY_CARDS = 20;

/** mark_pr_ready: flip the PR, and read the base's and head's CI to judge a failure. */
const READY_PERMISSIONS: Record<string, "read" | "write"> = {
  checks: "read",
  contents: "read",
  pull_requests: "write",
  statuses: "read",
};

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
      /** The CI verdict for the head (absent: not settled / no CI poll yet). */
      verdict: v.optional(v.string()),
      /** Checks failing on the head commit. */
      failingChecks: v.array(v.string()),
      /** Checks failing on the default branch itself (pre-existing). */
      baseFailingChecks: v.array(v.string()),
      /** The stored base health those came from (baseHealth.ts). */
      baseState: v.union(
        v.literal("green"),
        v.literal("red"),
        v.literal("unknown")
      ),
      baseCheckedAt: v.optional(v.number()),
      branch: v.optional(v.string()),
      /** A person's unused merge approval for this worker (resolved at). */
      mergeApprovedAt: v.optional(v.number()),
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
    const installation = await installationOf(ctx.db, repository);
    if (!(repository && installation)) {
      return {
        ok: false as const,
        error: "The session's repository isn't connected anymore.",
      };
    }
    const runs = await ctx.db
      .query("sessionChecks")
      .withIndex("by_sessionId_and_runKey", (q) => q.eq("sessionId", sessionId))
      .take(MAX_CHECK_ROWS);
    const headSha = session.ci?.headSha;
    const failingChecks = [
      ...new Set(
        runs
          .filter(
            (run) =>
              run.status === "failed" &&
              (headSha === undefined || run.headSha === headSha)
          )
          .map((run) => run.name)
      ),
    ];
    const baseHealth = await baseHealthFor(ctx, repository._id);
    const { approved } = await mergeApprovalsFor(
      ctx,
      session.threadId,
      session.agentKey
    );
    return {
      ok: true as const,
      number: session.prNumber,
      fullName: repository.fullName,
      githubRepoId: installation.githubRepoId,
      installationId: installation.installationId,
      defaultBranch: repository.defaultBranch,
      verdict: session.ci?.verdict,
      failingChecks,
      baseFailingChecks: baseHealth.failingChecks,
      baseState: baseHealth.state,
      ...(baseHealth.checkedAt === undefined
        ? {}
        : { baseCheckedAt: baseHealth.checkedAt }),
      ...(session.branch ? { branch: session.branch } : {}),
      ...(approved ? { mergeApprovedAt: approved.resolvedAt } : {}),
    };
  },
});

/**
 * The PR is ready for review: card + link state and a `status` event. No
 * inbox row: In review needs nobody by itself (request_human does). When
 * it left draft here (`wasDraft`, or a draft card), CI is watched again
 * for the ready PR (threadCi.markReady): flipping the card here means the
 * webhook and the poll no longer see a draft -> open change, so this is
 * the only place that restarts it.
 */
export const recordPullRequestReady = internalMutation({
  args: { sessionId: v.id("sessions"), wasDraft: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { sessionId, wasDraft }) => {
    const session = await ctx.db.get("sessions", sessionId);
    const thread = session
      ? await ctx.db.get("threads", session.threadId)
      : null;
    if (!(session && thread) || session.prNumber === undefined) {
      return null;
    }
    const cards = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_type_and_at", (q) =>
        q.eq("threadId", thread._id).eq("type", "pr")
      )
      .order("desc")
      .take(MAX_READY_CARDS);
    const draftCard = cards.some(
      (row) =>
        row.type === "pr" &&
        row.number === session.prNumber &&
        row.state === "draft"
    );
    await patchPrActivity(ctx, session, { state: "open" });
    await patchPrLinkState(ctx, thread._id, session.prNumber, "open");
    await postEvent(ctx, thread, {
      kind: "status",
      text: `marked PR #${session.prNumber} ready for review`,
    });
    if (wasDraft === true || draftCard) {
      await markReady(ctx, session._id);
    }
    return null;
  },
});

/** What mark_pr_ready's CI check reads (loadReadyTarget). */
interface ReadyTarget {
  defaultBranch?: string;
  failingChecks: string[];
  /** A person's unused merge approval for this worker (resolved at). */
  mergeApprovedAt?: number;
  number: number;
  verdict?: string;
}

/**
 * Why mark_pr_ready refuses a failing PR (null = go on). Pending, passing
 * and none always go on. A failing verdict goes on when every failing check
 * also fails on the default branch (pre-existing, by the base health or a
 * live read of the base), or when a person approved merging after the
 * latest push (as the merge gate honours it). Otherwise it names only the
 * failures this branch caused and calls the rest pre-existing.
 */
const readyCiRefusal = async (
  target: ReadyTarget,
  github: {
    baseFailing: () => Promise<readonly string[]>;
    headCommittedAt: () => Promise<number | undefined>;
  }
): Promise<string | null> => {
  if (target.verdict !== "failing") {
    return null;
  }
  const baseFailing = new Set(await github.baseFailing());
  const caused = target.failingChecks.filter((name) => !baseFailing.has(name));
  const preExisting = target.failingChecks.filter((name) =>
    baseFailing.has(name)
  );
  if (target.failingChecks.length > 0 && caused.length === 0) {
    return null;
  }
  if (target.mergeApprovedAt !== undefined) {
    const headAt = await github.headCommittedAt();
    if (headAt === undefined || target.mergeApprovedAt >= headAt) {
      return null;
    }
  }
  const base = target.defaultBranch ?? "the default branch";
  const own = (caused.length > 0 ? caused : ["unknown check"]).join(", ");
  const also =
    preExisting.length > 0
      ? ` ${preExisting.join(", ")} also ${preExisting.length === 1 ? "fails" : "fail"} on ${base} (pre-existing, not this branch's).`
      : "";
  return `mark_pr_ready: CI is failing on PR #${target.number} because of this branch (${own}).${also} Have the worker fix it first, or ask a person to approve merging anyway (request_approval with purpose {kind: "merge", agent}); one approval covers this and the merge.`;
};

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
        permissions: READY_PERMISSIONS,
      }
    );
    const refusal = await readyCiRefusal(target, {
      baseFailing: async () =>
        await baseFailingNames({
          token,
          fullName: target.fullName,
          branch: target.defaultBranch,
          health: {
            state: target.baseState,
            failingChecks: target.baseFailingChecks,
            checkedAt: target.baseCheckedAt,
          },
          now: Date.now(),
        }),
      headCommittedAt: async () =>
        target.branch
          ? (await getBranchHead(token, target.fullName, target.branch))
              ?.committedAt
          : undefined,
    });
    if (refusal) {
      throw new ConvexError(refusal);
    }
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
      wasDraft: pr.draft,
    });
    return { number: target.number };
  },
});
