import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalAction, internalMutation } from "./_generated/server";
import {
  installationToken,
  recentBranchChecks,
  requireGithubAppConfig,
} from "./github";

// CI health of a repository's default branch (repositories.baseHealth), read
// once per repository instead of once per thread: `refresh` reads the
// newest base commit whose checks are all done (at most every 10 minutes
// unless forced), `baseHealthFor` returns what is stored (`unknown` when
// absent or over 6 hours old). The CI wake text and the merge gate use it
// to tell pre-existing failures from the ones a branch caused.

export interface BaseHealth {
  /** When the base branch was last read. */
  checkedAt?: number;
  failingChecks: string[];
  /** The base commit the state was read from. */
  headSha?: string;
  /** When the base branch was first seen red (kept while it stays red). */
  since?: number;
  state: "green" | "red" | "unknown";
}

/** `refresh` reads GitHub at most this often per repository unless forced. */
export const REFRESH_THROTTLE_MS = 10 * 60_000;
/** A stored state older than this reads as `unknown`. */
export const BASE_HEALTH_STALE_MS = 6 * 60 * 60_000;

const UNKNOWN: BaseHealth = { state: "unknown", failingChecks: [] };

export const baseHealthFor = async (
  ctx: Pick<QueryCtx, "db">,
  repositoryId: Id<"repositories">,
  now: number = Date.now()
): Promise<BaseHealth> => {
  const stored = (await ctx.db.get("repositories", repositoryId))?.baseHealth;
  if (!stored || now - stored.checkedAt >= BASE_HEALTH_STALE_MS) {
    return UNKNOWN;
  }
  return {
    state: stored.state,
    failingChecks: stored.state === "red" ? stored.failingChecks : [],
    checkedAt: stored.checkedAt,
    ...(stored.headSha ? { headSha: stored.headSha } : {}),
    ...(stored.since === undefined ? {} : { since: stored.since }),
  };
};

/** Unknown, or read more than 10 minutes ago: worth a fresh read. */
export const needsBaseRefresh = (health: BaseHealth, now: number): boolean =>
  health.state === "unknown" ||
  health.checkedAt === undefined ||
  now - health.checkedAt >= REFRESH_THROTTLE_MS;

/**
 * Whether classifying `failed` needs a fresh base read first: the stored
 * state is old (`needsBaseRefresh`), or it is red with one of these names,
 * so it would call a failure pre-existing although the base may have gone
 * green since.
 */
export const needsBaseRefreshFor = (
  health: BaseHealth,
  failed: readonly string[],
  now: number
): boolean =>
  needsBaseRefresh(health, now) ||
  (health.state === "red" &&
    failed.some((name) => health.failingChecks.includes(name)));

export interface BaseObservation {
  failingChecks: string[];
  headSha?: string;
  state: "green" | "red" | "unknown";
}

/**
 * Stores one read of the base branch. `since` is kept while it stays red;
 * the first red observation is reported once (`notifiedAt`); green clears
 * both. A failed read (`unknown`) keeps `since` and `notifiedAt`, so red
 * after a failed read isn't reported again.
 */
export const recordBaseHealth = async (
  ctx: MutationCtx,
  repositoryId: Id<"repositories">,
  observation: BaseObservation,
  now: number
): Promise<{ notified: boolean }> => {
  const repository = await ctx.db.get("repositories", repositoryId);
  if (!repository) {
    return { notified: false };
  }
  const previous = repository.baseHealth;
  const headSha = observation.headSha ? { headSha: observation.headSha } : {};
  if (observation.state === "green") {
    await ctx.db.patch("repositories", repositoryId, {
      baseHealth: {
        state: "green",
        failingChecks: [],
        checkedAt: now,
        ...headSha,
      },
    });
    return { notified: false };
  }
  const since =
    previous?.since ?? (observation.state === "red" ? now : undefined);
  const notify =
    observation.state === "red" && previous?.notifiedAt === undefined;
  const notifiedAt = notify ? now : previous?.notifiedAt;
  await ctx.db.patch("repositories", repositoryId, {
    baseHealth: {
      state: observation.state,
      failingChecks:
        observation.state === "red" ? observation.failingChecks : [],
      checkedAt: now,
      ...headSha,
      ...(since === undefined ? {} : { since }),
      ...(notifiedAt === undefined ? {} : { notifiedAt }),
    },
  });
  if (notify) {
    // No inbox notification fits a failure outside a thread yet
    // (inboxNotify.ts is thread-scoped): logged once per red spell.
    console.warn(
      `CI is red on ${repository.fullName}@${repository.defaultBranch}: ${observation.failingChecks.join(", ")}`
    );
  }
  return { notified: notify };
};

export const record = internalMutation({
  args: {
    repositoryId: v.id("repositories"),
    state: v.union(v.literal("green"), v.literal("red"), v.literal("unknown")),
    headSha: v.optional(v.string()),
    failingChecks: v.array(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { repositoryId, ...observation }) => {
    await recordBaseHealth(ctx, repositoryId, observation, Date.now());
    return null;
  },
});

/** What a settled base commit's checks say about the branch. */
export const observeBase = (
  settled: {
    checks: readonly { name: string; status: string }[];
    sha: string;
  } | null
): BaseObservation => {
  if (!settled) {
    return { state: "unknown", failingChecks: [] };
  }
  const failing = [
    ...new Set(
      settled.checks
        .filter((check) => check.status === "failed")
        .map((check) => check.name)
    ),
  ];
  return {
    state: failing.length > 0 ? "red" : "green",
    headSha: settled.sha,
    failingChecks: failing,
  };
};

/**
 * Re-reads the default branch's CI from GitHub: the newest commit whose
 * checks are all done (up to five back). At most every 10 minutes per
 * repository unless `force` or the stored state is red (a red base that
 * went green must not keep new failures looking pre-existing).
 */
export const refresh = internalAction({
  args: { repositoryId: v.id("repositories"), force: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { repositoryId, force }) => {
    const target = await ctx.runQuery(internal.githubChecks.repoCiTarget, {
      repositoryId,
    });
    if (!target) {
      return null;
    }
    const throttled =
      !force &&
      target.baseState !== "red" &&
      target.baseCheckedAt !== undefined &&
      Date.now() - target.baseCheckedAt < REFRESH_THROTTLE_MS;
    if (throttled) {
      return null;
    }
    let observation: BaseObservation = { state: "unknown", failingChecks: [] };
    try {
      const token = await installationToken(
        requireGithubAppConfig(),
        target.installationId,
        {
          repositoryIds: [target.githubRepoId],
          permissions: { checks: "read", contents: "read", statuses: "read" },
        }
      );
      const { settled } = await recentBranchChecks(
        token,
        target.fullName,
        target.defaultBranch
      );
      observation = observeBase(settled);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn("Base health: couldn't read", repositoryId, message);
    }
    await ctx.runMutation(internal.baseHealth.record, {
      repositoryId,
      ...observation,
    });
    return null;
  },
});
