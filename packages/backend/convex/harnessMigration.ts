import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { accountValidator, harnessIdValidator } from "./harnessProtocol";
import type { AdoptResult } from "./harnessWorker";
import {
  adoptRequest,
  attemptErrorOf,
  disconnectRequest,
  WorkerError,
  workerConfigured,
} from "./harnessWorker";
import { isTerminalSession, WORKSPACE_RUN_AS } from "./threadModel";

// One-off move from per-member harness connections to ONE workspace
// connection per harness (D9 in the harness plan). Credentials live in the
// runtime vault, so this can't be a per-document @convex-dev/migrations
// migration: a Convex action per workspace calls the runtime's
// POST /connection/adopt, which re-seals a member's credential under the
// workspace identity `${orgId}:workspace` and deletes the source.
//
// Run once after deploying the runtime (adopt endpoint, session re-homing)
// and then the backend:
//   bunx convex run harnessMigration:start
// Progress: `bunx convex run harnessMigration:pending` lists workspaces that
// still have per-member rows. One workspace by hand:
//   bunx convex run harnessMigration:adoptOrg '{"organizationId":"<id>"}'
// Safe to re-run: a workspace without member rows (or an old API-key row)
// is skipped, adopt is idempotent, and a harness whose adopt call fails is
// left untouched for the next run.
//
// Per workspace and harness:
// 1. An old workspace API key (D6) is deleted in the runtime, then its row.
// 2. A workspace connection someone already made (after the deploy) is
//    kept. Otherwise the member rows that are usable (connected, not
//    needing a reconnect) are tried in order: a Claude full login before a
//    legacy token, then the newest `connectedAt`, then the newest
//    `lastCheckedAt`. The first the runtime adopts becomes the workspace
//    row (account, plan, kind, health, default model, `addedByUserId`).
// 3. Every member row for the harness is deleted, losers' credentials are
//    deleted in the runtime (best effort), open member sign-ins from before
//    the run are cancelled, and live sessions are re-pointed to the
//    workspace identity.

type Connection = Doc<"harnessConnections">;
type HarnessId = Connection["harnessId"];

const PAGE_SIZE = 200;
const SESSIONS_PAGE = 100;
const MAX_ORG_ROWS = 500;
const MAX_ORG_ATTEMPTS = 200;

// ---- Pure selection -------------------------------------------------------------

/** An old Anthropic API key workspace row (refused now, D6). */
export const isLegacyWorkspaceKey = (
  row: Pick<
    Connection,
    "credentialKind" | "harnessId" | "preferred" | "scope" | "userId"
  >
): boolean =>
  row.userId === WORKSPACE_RUN_AS &&
  (row.preferred !== undefined ||
    (row.harnessId === "claude-code" && row.credentialKind === undefined));

/** A row the migration still has to handle (a member's, or an old API key). */
export const needsMigration = (
  row: Pick<
    Connection,
    "credentialKind" | "harnessId" | "preferred" | "scope" | "userId"
  >
): boolean => row.userId !== WORKSPACE_RUN_AS || isLegacyWorkspaceKey(row);

const isUsable = (row: Pick<Connection, "needsReconnect" | "status">) =>
  row.status === "connected" && row.needsReconnect !== true;

type Candidate = Pick<
  Connection,
  | "connectedAt"
  | "credentialKind"
  | "lastCheckedAt"
  | "needsReconnect"
  | "status"
  | "userId"
>;

/** Best candidate first (see adoptionOrder). */
const byPreference = (a: Candidate, b: Candidate): number =>
  Number(b.credentialKind === "full") - Number(a.credentialKind === "full") ||
  b.connectedAt - a.connectedAt ||
  b.lastCheckedAt - a.lastCheckedAt;

/**
 * Member user ids to try, best first: usable rows only; a Claude full
 * login before a legacy token; then the newest `connectedAt`; then the
 * newest `lastCheckedAt`.
 */
export const adoptionOrder = (rows: readonly Candidate[]): string[] => {
  const usable: Candidate[] = rows.filter(
    (row) => row.userId !== WORKSPACE_RUN_AS && isUsable(row)
  );
  // `filter` returned a fresh array, so sorting it in place is safe.
  usable.sort(byPreference);
  return usable.map((row) => row.userId);
};

const harnessPlanValidator = v.object({
  harnessId: harnessIdValidator,
  /** An old API-key workspace row to delete first. */
  legacyKey: v.boolean(),
  /** A workspace connection made since the deploy: kept as is. */
  workspaceLive: v.boolean(),
  /** Usable member rows, best first (adoptionOrder). */
  candidates: v.array(v.string()),
  /** Every member with a row for the harness. */
  memberUserIds: v.array(v.string()),
});
type HarnessPlan = typeof harnessPlanValidator.type;

/** What the migration does per harness in a workspace, from its rows. */
export const planOrg = (rows: readonly Connection[]): HarnessPlan[] => {
  const harnessIds = [...new Set(rows.map((row) => row.harnessId))];
  return harnessIds.flatMap((harnessId): HarnessPlan[] => {
    const forHarness = rows.filter((row) => row.harnessId === harnessId);
    const members = forHarness.filter((row) => row.userId !== WORKSPACE_RUN_AS);
    const workspace = forHarness.find((row) => row.userId === WORKSPACE_RUN_AS);
    const legacyKey = workspace ? isLegacyWorkspaceKey(workspace) : false;
    if (members.length === 0 && !legacyKey) {
      return [];
    }
    return [
      {
        harnessId,
        legacyKey,
        workspaceLive:
          workspace !== undefined && !legacyKey && isUsable(workspace),
        candidates: adoptionOrder(members),
        memberUserIds: [...new Set(members.map((row) => row.userId))],
      },
    ];
  });
};

// ---- Entry point ----------------------------------------------------------------

/**
 * Schedules `adoptOrg` for every workspace that still has member rows (or
 * an old API-key row), a page of connections at a time.
 */
export const start = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    /** The last workspace scheduled (its rows may continue on this page). */
    lastOrganizationId: v.optional(v.string()),
    /** Member sign-ins started before this are cancelled (default: now). */
    cutoff: v.optional(v.number()),
  },
  returns: v.object({ scheduled: v.number(), done: v.boolean() }),
  handler: async (ctx, args) => {
    const cutoff = args.cutoff ?? Date.now();
    const page = await ctx.db
      .query("harnessConnections")
      .withIndex("by_organizationId_and_userId_and_harnessId")
      .paginate({ numItems: PAGE_SIZE, cursor: args.cursor ?? null });
    const orgs = [
      ...new Set(
        page.page
          .filter((row) => needsMigration(row))
          .map((row) => row.organizationId)
      ),
    ].filter((organizationId) => organizationId !== args.lastOrganizationId);
    for (const organizationId of orgs) {
      // biome-ignore lint/performance/noAwaitInLoops: one job per workspace.
      await ctx.scheduler.runAfter(0, internal.harnessMigration.adoptOrg, {
        organizationId,
        cutoff,
      });
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.harnessMigration.start, {
        cursor: page.continueCursor,
        lastOrganizationId: orgs.at(-1) ?? args.lastOrganizationId,
        cutoff,
      });
    }
    return { scheduled: orgs.length, done: page.isDone };
  },
});

/** Workspaces that still have rows to migrate (bounded; for checking progress). */
export const pending = internalQuery({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("harnessConnections")
      .withIndex("by_organizationId_and_userId_and_harnessId")
      .take(MAX_ORG_ROWS * 2);
    return [
      ...new Set(
        rows
          .filter((row) => needsMigration(row))
          .map((row) => row.organizationId)
      ),
    ];
  },
});

export const orgPlan = internalQuery({
  args: { organizationId: v.string() },
  returns: v.array(harnessPlanValidator),
  handler: async (ctx, { organizationId }) =>
    planOrg(
      await ctx.db
        .query("harnessConnections")
        .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
          q.eq("organizationId", organizationId)
        )
        .take(MAX_ORG_ROWS)
    ),
});

const outcomeValidator = v.object({
  harnessId: harnessIdValidator,
  outcome: v.union(
    /** A member's credential became the workspace connection. */
    v.literal("adopted"),
    /** A workspace connection already existed; member rows removed. */
    v.literal("kept"),
    /** No usable credential: member rows removed, "Not connected". */
    v.literal("none"),
    /** A runtime call failed: nothing changed for this harness. */
    v.literal("failed")
  ),
  winnerUserId: v.optional(v.string()),
  error: v.optional(v.string()),
});
type Outcome = typeof outcomeValidator.type;

/**
 * Adopt answers that mean "this member has nothing usable to move" (404:
 * nothing at either end; 409 invalid_token: an API key or junk): try the
 * next candidate. Anything else (409 busy, 5xx, unreachable) aborts the
 * harness so it is retried on the next run.
 */
const SKIP_CANDIDATE: ReadonlySet<string> = new Set([
  "not_found",
  "invalid_token",
]);

interface Adopted {
  result: AdoptResult;
  userId: string;
}

/**
 * One adopt answer: `adopted: true` lands this candidate. `adopted: false`
 * (a repeat: this member's vault is empty and the workspace already holds a
 * credential) lands it only when the runtime says the workspace holds THIS
 * member's credential (`sourceUserId`); otherwise it names whose it holds,
 * kept as a fallback while better candidates are tried.
 */
const judgeAdopt = (
  userId: string,
  result: AdoptResult
): { held?: Adopted; won?: Adopted } => {
  if (result.adopted || result.sourceUserId === userId) {
    return { won: { result, userId } };
  }
  return result.sourceUserId
    ? { held: { result, userId: result.sourceUserId } }
    : {};
};

/**
 * Adopts the best candidate that has a credential. The runtime overwrites
 * the workspace's credential, so candidates are tried one at a time, best
 * first, and the loop stops at the first that lands. When none lands but the
 * workspace already holds a credential an earlier, interrupted run moved,
 * that one wins, attributed to the member the runtime names. Null: nothing
 * to adopt (or nobody known to attribute it to).
 */
const adoptFirst = async (
  organizationId: string,
  plan: HarnessPlan
): Promise<Adopted | null> => {
  let held: Adopted | undefined;
  let unattributed = false;
  for (const userId of plan.candidates) {
    let result: AdoptResult;
    try {
      // biome-ignore lint/performance/noAwaitInLoops: stop at the first that works.
      result = await adoptRequest(
        { organizationId, userId: WORKSPACE_RUN_AS },
        { fromUserId: userId, harnessId: plan.harnessId }
      );
    } catch (error) {
      if (error instanceof WorkerError && SKIP_CANDIDATE.has(error.code)) {
        continue;
      }
      throw error;
    }
    const verdict = judgeAdopt(userId, result);
    if (verdict.won) {
      return verdict.won;
    }
    held ??= verdict.held;
    unattributed ||= !(result.adopted || verdict.held);
  }
  if (!held && unattributed) {
    // The workspace holds a credential but the runtime didn't say whose
    // (an older runtime): leave this harness for a re-run after updating.
    throw new Error(
      "The runtime holds a workspace credential without naming its member; update the runtime and run again."
    );
  }
  return held ?? null;
};

/** One harness of a workspace (a failed runtime call changes nothing). */
const migrateHarness = async (
  ctx: ActionCtx,
  input: { cutoff: number; organizationId: string; plan: HarnessPlan }
): Promise<Outcome> => {
  const { cutoff, organizationId, plan } = input;
  const { harnessId } = plan;
  try {
    if (plan.legacyKey) {
      await disconnectRequest(
        { organizationId, userId: WORKSPACE_RUN_AS },
        harnessId
      );
      await ctx.runMutation(internal.harnessMigration.removeLegacyKey, {
        organizationId,
        harnessId,
      });
    }
    const winner = plan.workspaceLive
      ? null
      : await adoptFirst(organizationId, plan);
    const { account, kind } = winner?.result ?? {};
    await ctx.runMutation(internal.harnessMigration.finishAdopt, {
      organizationId,
      harnessId,
      cutoff,
      ...(winner
        ? {
            winner: {
              userId: winner.userId,
              ...(account ? { account } : {}),
              ...(kind ? { kind } : {}),
            },
          }
        : {}),
    });
    if (winner) {
      return { harnessId, outcome: "adopted", winnerUserId: winner.userId };
    }
    return { harnessId, outcome: plan.workspaceLive ? "kept" : "none" };
  } catch (error) {
    return {
      harnessId,
      outcome: "failed",
      error:
        error instanceof Error && !(error instanceof WorkerError)
          ? error.message
          : attemptErrorOf(error).message,
    };
  }
};

/** Migrates one workspace, harness by harness (see the file comment). */
export const adoptOrg = internalAction({
  args: { organizationId: v.string(), cutoff: v.optional(v.number()) },
  returns: v.array(outcomeValidator),
  handler: async (ctx, { organizationId, cutoff }) => {
    if (!workerConfigured()) {
      throw new Error("HARNESS_WORKER_URL / SERVICE_SECRET are not set.");
    }
    const plans: HarnessPlan[] = await ctx.runQuery(
      internal.harnessMigration.orgPlan,
      { organizationId }
    );
    const outcomes: Outcome[] = [];
    for (const plan of plans) {
      outcomes.push(
        // biome-ignore lint/performance/noAwaitInLoops: one harness at a time.
        await migrateHarness(ctx, {
          cutoff: cutoff ?? Date.now(),
          organizationId,
          plan,
        })
      );
    }
    return outcomes;
  },
});

/** Deletes an old API-key workspace row (its runtime key is already gone). */
export const removeLegacyKey = internalMutation({
  args: { organizationId: v.string(), harnessId: harnessIdValidator },
  returns: v.null(),
  handler: async (ctx, { organizationId, harnessId }) => {
    const row = await ctx.db
      .query("harnessConnections")
      .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("userId", WORKSPACE_RUN_AS)
          .eq("harnessId", harnessId)
      )
      .first();
    if (row && isLegacyWorkspaceKey(row)) {
      await ctx.db.delete("harnessConnections", row._id);
    }
    return null;
  },
});

const winnerValidator = v.object({
  userId: v.string(),
  account: v.optional(accountValidator),
  kind: v.optional(v.union(v.literal("full"), v.literal("legacy"))),
});

const accountFieldsOf = (account: typeof winnerValidator.type.account) => ({
  ...(account?.email ? { accountEmail: account.email } : {}),
  ...(account?.label ? { accountLabel: account.label } : {}),
  ...(account?.plan ? { plan: account.plan } : {}),
});

/** The workspace row's fields, copied from the adopted member row. */
const adoptedFields = (
  row: Connection,
  winner: typeof winnerValidator.type,
  now: number
) => {
  const { account } = winner;
  const accountEmail = account?.email ?? row.accountEmail;
  const accountLabel = account?.label ?? row.accountLabel;
  const plan = account?.plan ?? row.plan;
  const credentialKind = winner.kind ?? row.credentialKind;
  return {
    status: "connected" as const,
    ...(accountEmail ? { accountEmail } : {}),
    ...(accountLabel ? { accountLabel } : {}),
    ...(plan ? { plan } : {}),
    ...(credentialKind ? { credentialKind } : {}),
    ...(row.defaultModelId ? { defaultModelId: row.defaultModelId } : {}),
    health: row.health,
    connectedAt: row.connectedAt,
    lastCheckedAt: now,
    scope: "workspace" as const,
    addedByUserId: row.userId,
  };
};

/**
 * One transaction per harness: the winner's row becomes the workspace row
 * (unless one exists), every member row for the harness goes, open member
 * sign-ins from before `cutoff` are cancelled, live sessions are re-pointed
 * and the losers' runtime credentials are scheduled for deletion.
 */
export const finishAdopt = internalMutation({
  args: {
    organizationId: v.string(),
    harnessId: harnessIdValidator,
    winner: v.optional(winnerValidator),
    cutoff: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, harnessId, winner, cutoff }) => {
    const rows = (
      await ctx.db
        .query("harnessConnections")
        .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
          q.eq("organizationId", organizationId)
        )
        .take(MAX_ORG_ROWS)
    ).filter((row) => row.harnessId === harnessId);
    const members = rows.filter((row) => row.userId !== WORKSPACE_RUN_AS);
    const workspace = rows.find((row) => row.userId === WORKSPACE_RUN_AS);
    const now = Date.now();
    const winnerRow = winner
      ? members.find((row) => row.userId === winner.userId)
      : undefined;
    if (winner && !winnerRow && !workspace) {
      // The credential the workspace holds is attributed to a member with
      // no row left: the runtime's account details are all there is.
      await ctx.db.insert("harnessConnections", {
        organizationId,
        userId: WORKSPACE_RUN_AS,
        harnessId,
        status: "connected",
        ...accountFieldsOf(winner.account),
        ...(winner.kind ? { credentialKind: winner.kind } : {}),
        health: "ok",
        connectedAt: now,
        lastCheckedAt: now,
        scope: "workspace",
        addedByUserId: winner.userId,
      });
    }
    if (winner && winnerRow) {
      const fields = adoptedFields(winnerRow, winner, now);
      if (workspace) {
        // A disconnected (or dead) workspace row: the adopted login replaces it.
        await ctx.db.patch("harnessConnections", workspace._id, {
          accountEmail: undefined,
          accountLabel: undefined,
          plan: undefined,
          credentialKind: undefined,
          needsReconnect: undefined,
          preferred: undefined,
          ...fields,
        });
      } else {
        await ctx.db.insert("harnessConnections", {
          organizationId,
          userId: WORKSPACE_RUN_AS,
          harnessId,
          ...fields,
        });
      }
    }
    await Promise.all(
      members.map((row) => ctx.db.delete("harnessConnections", row._id))
    );
    await cancelOldAttempts(ctx, { organizationId, harnessId, cutoff });
    const losers = [
      ...new Set(
        members
          .map((row) => row.userId)
          .filter((userId) => userId !== winner?.userId)
      ),
    ];
    if (losers.length > 0) {
      await ctx.scheduler.runAfter(0, internal.harnessMigration.purgeMembers, {
        organizationId,
        harnessId,
        userIds: losers,
      });
    }
    await ctx.scheduler.runAfter(0, internal.harnessMigration.repointSessions, {
      organizationId,
      harnessId,
    });
    return null;
  },
});

const cancelOldAttempts = async (
  ctx: MutationCtx,
  key: { cutoff: number; harnessId: HarnessId; organizationId: string }
) => {
  const attempts = await ctx.db
    .query("harnessLoginAttempts")
    .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
      q.eq("organizationId", key.organizationId)
    )
    .take(MAX_ORG_ATTEMPTS);
  const open = attempts.filter(
    (row) =>
      row.harnessId === key.harnessId &&
      row.createdAt < key.cutoff &&
      !["connected", "error", "expired", "cancelled"].includes(row.status)
  );
  const now = Date.now();
  await Promise.all(
    open.map((row) =>
      ctx.db.patch("harnessLoginAttempts", row._id, {
        status: "cancelled",
        error: {
          code: "superseded",
          message: "Harness connections are now shared by the workspace.",
        },
        updatedAt: now,
      })
    )
  );
};

/**
 * Live sessions of the harness still claimed for a member identity now
 * name the workspace (the runtime re-homes them on their next request).
 * Pages through the workspace's sessions; `updatedAt` is left alone.
 */
export const repointSessions = internalMutation({
  args: {
    organizationId: v.string(),
    harnessId: harnessIdValidator,
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, harnessId, cursor }) => {
    const page = await ctx.db
      .query("sessions")
      .withIndex("by_organizationId_and_updatedAt", (q) =>
        q.eq("organizationId", organizationId)
      )
      .paginate({ numItems: SESSIONS_PAGE, cursor: cursor ?? null });
    const stale = page.page.filter(
      (session) =>
        session.harnessId === harnessId &&
        session.runAsUserId !== undefined &&
        session.runAsUserId !== WORKSPACE_RUN_AS &&
        !isTerminalSession(session.state)
    );
    await Promise.all(
      stale.map((session) =>
        ctx.db.patch("sessions", session._id, {
          runAsUserId: WORKSPACE_RUN_AS,
        })
      )
    );
    if (!page.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.harnessMigration.repointSessions,
        { organizationId, harnessId, cursor: page.continueCursor }
      );
    }
    return null;
  },
});

/** Best effort: deletes the losing members' credentials for the harness. */
export const purgeMembers = internalAction({
  args: {
    organizationId: v.string(),
    harnessId: harnessIdValidator,
    userIds: v.array(v.string()),
  },
  returns: v.object({ deleted: v.number(), failed: v.number() }),
  handler: async (_ctx, { organizationId, harnessId, userIds }) => {
    if (!workerConfigured()) {
      return { deleted: 0, failed: userIds.length };
    }
    const results = await Promise.allSettled(
      userIds.map((userId) =>
        disconnectRequest({ organizationId, userId }, harnessId)
      )
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    return { deleted: results.length - failed, failed };
  },
});
