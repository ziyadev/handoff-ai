import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import { installationToken, requireGithubAppConfig } from "./github";
import {
  installationOf,
  isDirectFolder,
  isLocalRepository,
  prepStatusValidator,
  prepStepValidator,
  setupFingerprint,
} from "./githubModel";
import type { PrepInstance } from "./harnessWorker";
import {
  attemptErrorOf,
  cancelRepoPrep,
  deleteRepoPrep,
  startRepoPrep,
  workerConfigured,
} from "./harnessWorker";
import { decryptSecret } from "./integrationCrypto";
import { resolveActive } from "./workspaces";

// Repository sandbox prep. `prepare` hands the runtime Worker everything a run
// needs: a 1-hour GitHub token narrowed to this repository with read-only
// contents, the install command and the decrypted secrets. The Worker clones,
// installs and snapshots to R2, and reports each step through
// POST /harness/callback (`applyEvent`). Nothing secret is stored here beyond
// the already-encrypted secrets; the token is never persisted.

const HISTORY_LIMIT = 10;
const MAX_SECRETS = 100;
// A run the Worker never finished (crash, lost callback) is failed after this.
const PREP_DEADLINE_MS = 50 * 60 * 1000;

const INSTANCE_BY_SIZE: Record<
  Doc<"repositories">["sandboxSize"],
  PrepInstance
> = {
  small: "basic",
  medium: "standard-1",
  large: "standard-2",
};

const prepView = v.object({
  prepId: v.string(),
  status: prepStatusValidator,
  step: v.union(prepStepValidator, v.null()),
  commitSha: v.union(v.string(), v.null()),
  sizeBytes: v.union(v.number(), v.null()),
  durationMs: v.union(v.number(), v.null()),
  error: v.union(v.string(), v.null()),
  logTail: v.union(v.string(), v.null()),
  startedAt: v.number(),
  finishedAt: v.union(v.number(), v.null()),
});

/** The repository's last prep runs, newest first (any workspace member). */
export const history = query({
  args: { repositoryId: v.id("repositories") },
  returns: v.array(prepView),
  handler: async (ctx, { repositoryId }) => {
    const current = await resolveActive(ctx);
    const repository = await ctx.db.get("repositories", repositoryId);
    if (
      !(current?.access && repository) ||
      repository.organizationId !== current.access.organization.id
    ) {
      return [];
    }
    const rows = await ctx.db
      .query("repositoryPreps")
      .withIndex("by_repositoryId", (q) => q.eq("repositoryId", repositoryId))
      .order("desc")
      .take(HISTORY_LIMIT);
    return rows.map((row) => ({
      prepId: row.prepId,
      status: row.status,
      step: row.step ?? null,
      commitSha: row.commitSha ?? null,
      sizeBytes: row.sizeBytes ?? null,
      durationMs: row.durationMs ?? null,
      error: row.error ?? null,
      logTail: row.logTail ?? null,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt ?? null,
    }));
  },
});

interface PrepTarget {
  branch: string;
  cloneUrl: string;
  fingerprint: string;
  fullName: string;
  /** GitHub ids a read token is minted for; null for a local folder. */
  git: { githubRepoId: number; installationId: number } | null;
  installCommand: string | null;
  sandboxSize: Doc<"repositories">["sandboxSize"];
  secrets: Array<{ name: string; valueEnc: string }>;
}

/** Everything `prepare` needs, checked against the caller's workspace. */
export const loadTarget = internalQuery({
  args: { repositoryId: v.id("repositories"), organizationId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      branch: v.string(),
      cloneUrl: v.string(),
      fingerprint: v.string(),
      fullName: v.string(),
      git: v.union(
        v.null(),
        v.object({ githubRepoId: v.number(), installationId: v.number() })
      ),
      installCommand: v.union(v.string(), v.null()),
      sandboxSize: v.union(
        v.literal("small"),
        v.literal("medium"),
        v.literal("large")
      ),
      secrets: v.array(v.object({ name: v.string(), valueEnc: v.string() })),
    })
  ),
  handler: async (ctx, { repositoryId, organizationId }) => {
    const repository = await ctx.db.get("repositories", repositoryId);
    if (!repository || repository.organizationId !== organizationId) {
      return null;
    }
    const installation = await installationOf(ctx.db, repository);
    if (!(installation || isLocalRepository(repository))) {
      return null;
    }
    // A direct folder has no clone to prepare: agents work in it in place.
    if (isDirectFolder(repository)) {
      return null;
    }
    const secrets = await ctx.db
      .query("repositorySecrets")
      .withIndex("by_repositoryId_and_name", (q) =>
        q.eq("repositoryId", repositoryId)
      )
      .take(MAX_SECRETS);
    return {
      branch: repository.defaultBranch,
      cloneUrl: repository.cloneUrl,
      fingerprint: setupFingerprint({ ...repository, secrets }),
      fullName: repository.fullName,
      git: installation
        ? {
            githubRepoId: installation.githubRepoId,
            installationId: installation.installationId,
          }
        : null,
      installCommand: repository.installCommand ?? null,
      sandboxSize: repository.sandboxSize,
      secrets: secrets.map((secret) => ({
        name: secret.name,
        valueEnc: secret.valueEnc,
      })),
    };
  },
});

interface Viewer {
  canManage: boolean;
  organizationId: string;
  userId: string;
}

const requireManager = async (ctx: ActionCtx): Promise<Viewer> => {
  const viewer: Viewer | null = await ctx.runQuery(
    internal.repositories.viewer,
    {}
  );
  if (!viewer) {
    throw new ConvexError("No active workspace.");
  }
  if (!viewer.canManage) {
    throw new ConvexError("You don't have permission to manage repositories.");
  }
  return viewer;
};

const workerFailure = (error: unknown) => {
  const failure = new ConvexError(attemptErrorOf(error).message);
  failure.cause = error;
  return failure;
};

/** Who starts or stops a prep (checked by the caller). */
export interface PrepActor {
  organizationId: string;
  userId: string;
}

/**
 * Builds (or rebuilds) the repository's sandbox snapshot. Shared by
 * `prepare` and the Handoff tools; the caller checked `integration:manage`.
 */
export const startPrep = async (
  ctx: ActionCtx,
  viewer: PrepActor,
  repositoryId: Id<"repositories">
): Promise<{ prepId: string }> => {
  if (!workerConfigured()) {
    throw new ConvexError(
      "The sandbox runtime isn't configured on this deployment (HARNESS_WORKER_URL)."
    );
  }
  const target: PrepTarget | null = await ctx.runQuery(
    internal.repoPrep.loadTarget,
    { repositoryId, organizationId: viewer.organizationId }
  );
  if (!target) {
    throw new ConvexError("Repository not found.");
  }
  // GitHub repositories need the App; a local folder needs nothing.
  const config = target.git ? requireGithubAppConfig() : null;
  const prepId = crypto.randomUUID();
  await ctx.runMutation(internal.repoPrep.begin, {
    repositoryId,
    prepId,
    fingerprint: target.fingerprint,
    userId: viewer.userId,
  });
  try {
    const secretEntries = await Promise.all(
      target.secrets.map(
        async (secret) =>
          [secret.name, await decryptSecret(secret.valueEnc)] as const
      )
    );
    // A local folder is cloned through its file:// URL: no token.
    const token =
      target.git && config
        ? await installationToken(config, target.git.installationId, {
            repositoryIds: [target.git.githubRepoId],
            permissions: { contents: "read" },
          })
        : "";
    await startRepoPrep(
      { organizationId: viewer.organizationId, userId: viewer.userId },
      {
        repositoryId,
        prepId,
        repo: {
          fullName: target.fullName,
          cloneUrl: target.cloneUrl,
          branch: target.branch,
        },
        installCommand: target.installCommand,
        env: Object.fromEntries(secretEntries),
        token,
        instance: INSTANCE_BY_SIZE[target.sandboxSize],
      }
    );
  } catch (error) {
    const failure = workerFailure(error);
    await ctx.runMutation(internal.repoPrep.applyEvent, {
      organizationId: viewer.organizationId,
      userId: viewer.userId,
      repositoryId,
      prepId,
      status: "failed",
      error: String(failure.data),
    });
    throw failure;
  }
  return { prepId };
};

/** Builds (or rebuilds) the repository's sandbox snapshot. */
export const prepare = action({
  args: { repositoryId: v.id("repositories") },
  returns: v.object({ prepId: v.string() }),
  handler: async (ctx, { repositoryId }) => {
    if (!workerConfigured()) {
      throw new ConvexError(
        "The sandbox runtime isn't configured on this deployment (HARNESS_WORKER_URL)."
      );
    }
    return await startPrep(ctx, await requireManager(ctx), repositoryId);
  },
});

/**
 * Stops the repository's running prep (false = none was running). Shared
 * by `cancel` and the Handoff tools; the caller checked access.
 */
export const cancelPrep = async (
  ctx: ActionCtx,
  viewer: PrepActor,
  repositoryId: Id<"repositories">
): Promise<boolean> => {
  const prepId: string | null = await ctx.runQuery(
    internal.repoPrep.runningPrepId,
    { repositoryId, organizationId: viewer.organizationId }
  );
  if (!prepId) {
    return false;
  }
  try {
    await cancelRepoPrep(
      { organizationId: viewer.organizationId, userId: viewer.userId },
      repositoryId
    );
  } catch (error) {
    throw workerFailure(error);
  }
  // The Worker also reports "cancelled"; this covers a lost callback.
  await ctx.runMutation(internal.repoPrep.applyEvent, {
    organizationId: viewer.organizationId,
    userId: viewer.userId,
    repositoryId,
    prepId,
    status: "cancelled",
  });
  return true;
};

/** Stops the repository's running prep. */
export const cancel = action({
  args: { repositoryId: v.id("repositories") },
  returns: v.null(),
  handler: async (ctx, { repositoryId }) => {
    await cancelPrep(ctx, await requireManager(ctx), repositoryId);
    return null;
  },
});

export const runningPrepId = internalQuery({
  args: { repositoryId: v.id("repositories"), organizationId: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { repositoryId, organizationId }) => {
    const repository = await ctx.db.get("repositories", repositoryId);
    if (
      repository?.organizationId !== organizationId ||
      repository.prep?.status !== "building"
    ) {
      return null;
    }
    return repository.prep.prepId;
  },
});

/** Records a new run; refuses while another one is still building. */
export const begin = internalMutation({
  args: {
    repositoryId: v.id("repositories"),
    prepId: v.string(),
    fingerprint: v.string(),
    userId: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const repository = await ctx.db.get("repositories", args.repositoryId);
    if (!repository) {
      throw new ConvexError("Repository not found.");
    }
    const now = Date.now();
    if (repository.prep?.status === "building") {
      throw new ConvexError("This repository is already being prepared.");
    }
    await ctx.db.insert("repositoryPreps", {
      organizationId: repository.organizationId,
      repositoryId: repository._id,
      prepId: args.prepId,
      status: "building",
      step: "starting",
      fingerprint: args.fingerprint,
      requestedBy: args.userId,
      startedAt: now,
      updatedAt: now,
    });
    await ctx.db.patch("repositories", repository._id, {
      prep: {
        prepId: args.prepId,
        status: "building",
        step: "starting",
        startedAt: now,
      },
    });
    await ctx.scheduler.runAfter(PREP_DEADLINE_MS, internal.repoPrep.expire, {
      prepId: args.prepId,
    });
    return null;
  },
});

const eventArgs = {
  organizationId: v.string(),
  userId: v.string(),
  repositoryId: v.string(),
  prepId: v.string(),
  status: prepStatusValidator,
  step: v.optional(prepStepValidator),
  commitSha: v.optional(v.string()),
  snapshotKey: v.optional(v.string()),
  sizeBytes: v.optional(v.number()),
  durationMs: v.optional(v.number()),
  error: v.optional(v.string()),
  logTail: v.optional(v.string()),
};

const isTerminal = (status: Doc<"repositoryPreps">["status"]) =>
  status !== "building";

/** Drops undefined fields so patches don't clear what the event didn't send. */
const defined = <T extends Record<string, unknown>>(fields: T) =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined)
  ) as Partial<T>;

interface PrepEvent {
  commitSha?: string;
  durationMs?: number;
  error?: string;
  logTail?: string;
  organizationId: string;
  prepId: string;
  repositoryId: string;
  sizeBytes?: number;
  snapshotKey?: string;
  status: Doc<"repositoryPreps">["status"];
  step?: Doc<"repositoryPreps">["step"];
  userId: string;
}

/** A "ready" without its snapshot is a broken report: it counts as failed. */
const resolveOutcome = (event: PrepEvent) => {
  const snapshot =
    event.status === "ready" && event.snapshotKey && event.commitSha
      ? { snapshotKey: event.snapshotKey, commitSha: event.commitSha }
      : null;
  if (event.status === "ready" && !snapshot) {
    return {
      status: "failed" as const,
      error: event.error ?? "The runtime reported success without a snapshot.",
      snapshot,
    };
  }
  return { status: event.status, error: event.error, snapshot };
};

/** Applies a Worker progress report (or our own failure/cancel/timeout). */
export const applyEvent = internalMutation({
  args: eventArgs,
  returns: v.union(
    v.literal("ok"),
    v.literal("ignored"),
    v.literal("not_found")
  ),
  handler: async (ctx, event) => {
    const row = await ctx.db
      .query("repositoryPreps")
      .withIndex("by_prepId", (q) => q.eq("prepId", event.prepId))
      .unique();
    if (
      !row ||
      row.organizationId !== event.organizationId ||
      row.repositoryId !== event.repositoryId
    ) {
      return "not_found";
    }
    if (isTerminal(row.status)) {
      return "ignored";
    }
    const now = Date.now();
    const { status, error, snapshot } = resolveOutcome(event);
    const finishedAt = status === "building" ? undefined : now;
    const step = event.step ?? row.step;
    await ctx.db.patch(
      "repositoryPreps",
      row._id,
      defined({
        status,
        step,
        error,
        finishedAt,
        commitSha: event.commitSha,
        snapshotKey: event.snapshotKey,
        sizeBytes: event.sizeBytes,
        durationMs: event.durationMs,
        logTail: event.logTail,
        updatedAt: now,
      })
    );
    const repository = await ctx.db.get("repositories", row.repositoryId);
    if (repository?.prep?.prepId !== row.prepId) {
      return "ok";
    }
    await ctx.db.patch("repositories", repository._id, {
      prep: {
        prepId: row.prepId,
        status,
        startedAt: row.startedAt,
        ...defined({ step, error, finishedAt }),
      },
      ...(snapshot
        ? {
            snapshot: {
              ...snapshot,
              prepId: row.prepId,
              fingerprint: row.fingerprint,
              sizeBytes: event.sizeBytes ?? 0,
              readyAt: now,
            },
          }
        : {}),
    });
    return "ok";
  },
});

/** Watchdog: fails a run the Worker never finished. */
export const expire = internalMutation({
  args: { prepId: v.string() },
  returns: v.null(),
  handler: async (ctx, { prepId }) => {
    const row = await ctx.db
      .query("repositoryPreps")
      .withIndex("by_prepId", (q) => q.eq("prepId", prepId))
      .unique();
    if (row?.status !== "building") {
      return null;
    }
    await ctx.runMutation(internal.repoPrep.applyEvent, {
      organizationId: row.organizationId,
      userId: row.requestedBy,
      repositoryId: row.repositoryId,
      prepId,
      status: "failed",
      error: "Prep timed out.",
    });
    return null;
  },
});

/** Best-effort: drops a removed repository's snapshots and running prep. */
export const deleteSnapshots = internalAction({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    repositoryId: v.string(),
  },
  returns: v.null(),
  handler: async (_ctx, { organizationId, userId, repositoryId }) => {
    if (!workerConfigured()) {
      return null;
    }
    try {
      await deleteRepoPrep({ organizationId, userId }, repositoryId);
    } catch (error) {
      console.warn("Couldn't delete repository snapshots", repositoryId, error);
    }
    return null;
  },
});
