import { components } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  clampLine,
  INBOX_BULK_MAX,
  INBOX_PREVIEW_MAX,
  INBOX_TITLE_MAX,
  wantsKind,
} from "./inboxModel";
import { effectivePermissions, hasCapability, OWNER_ROLE } from "./permissions";
import type { RoutinePauseReason } from "./routineModel";
import { FAILURE_LIMIT } from "./routineModel";

// Inbox rows for routines that stopped on their own (docs/plans/routines.md):
// kind `routine`, no thread, `routineId` set, linking to /routines/<id>.
// One open row per (recipient, routine), refreshed in place; resolved when
// the routine is resumed or taken over, deleted with the routine. Who hears:
//   failures / schedule_invalid / owner_lost_permission -> the owner
//   owner_removed -> members with `agent:manage` (who can take it over),
//                    workspace owners first, at most MAX_ROUTINE_MANAGERS
// Low noise by design: skipped runs never notify, and a run that fails to
// start counts toward `failures` instead of getting its own row. Governed by
// the `notifyRunFailures` toggle (muted = arrives read).

/** Managers told about one routine whose owner left. */
export const MAX_ROUTINE_MANAGERS = 10;

interface Member {
  createdAt: number;
  role: string;
  userId: string;
}

const isWorkspaceOwner = (member: Member) =>
  member.role
    .split(",")
    .map((name) => name.trim())
    .includes(OWNER_ROLE);

/** Members with `agent:manage`, workspace owners first, then oldest first. */
const managersOf = async (
  ctx: MutationCtx,
  organizationId: string,
  members: readonly Member[]
): Promise<string[]> => {
  const roles = await ctx.runQuery(components.betterAuth.workspace.listRoles, {
    organizationId,
  });
  return members
    .filter((member) =>
      hasCapability(effectivePermissions(member.role, roles), "agent:manage")
    )
    .sort(
      (a, b) =>
        Number(isWorkspaceOwner(b)) - Number(isWorkspaceOwner(a)) ||
        a.createdAt - b.createdAt
    )
    .map((member) => member.userId);
};

const recipientsOf = async (
  ctx: MutationCtx,
  routine: Doc<"routines">,
  reason: RoutinePauseReason
): Promise<string[]> => {
  const members: Member[] = await ctx.runQuery(
    components.betterAuth.workspace.listMembers,
    { organizationId: routine.organizationId }
  );
  if (reason !== "owner_removed") {
    return members.some((member) => member.userId === routine.ownerUserId)
      ? [routine.ownerUserId]
      : [];
  }
  const managers = await managersOf(ctx, routine.organizationId, members);
  return managers
    .filter((userId) => userId !== routine.ownerUserId)
    .slice(0, MAX_ROUTINE_MANAGERS);
};

const textOf = (
  routine: Doc<"routines">,
  reason: RoutinePauseReason,
  lastError: string | undefined
): { preview: string; title: string } => {
  const { name } = routine;
  switch (reason) {
    case "failures":
      return {
        title: `Routine ${name} stopped after ${FAILURE_LIMIT} failed runs`,
        preview: lastError
          ? `Last error: ${lastError}`
          : "Check its last runs, fix what failed, then resume it.",
      };
    case "schedule_invalid":
      return {
        title: `Routine ${name} can't compute its next run`,
        preview: "Edit its schedule, then resume it.",
      };
    case "owner_lost_permission":
      return {
        title: `Routine ${name} paused: you can no longer run it`,
        preview:
          "You lost permission to start tasks (or to run it in Don't ask mode). Ask an admin, or have someone with agent access take it over.",
      };
    case "owner_removed":
      return {
        title: `Routine ${name} paused: its owner left the workspace`,
        preview:
          "Take it over to keep it running on your Claude subscription, or remove it.",
      };
    case "awaiting_approval":
      return {
        title: `Turn on routine ${name}?`,
        preview: routine.when
          ? `${routine.when} → ${routine.prompt}`
          : "Handoff set it up for you. Nothing runs until you turn it on.",
      };
    case "app_deleted":
      return {
        title: `Routine ${name} paused: its app was deleted`,
        preview:
          "The app it works with is gone. Point it at another app, or delete it.",
      };
    default:
      return { title: `Routine ${name} paused`, preview: "" };
  }
};

/** The recipient's open (unresolved, unarchived) row for this routine. */
const openRowOf = async (
  ctx: MutationCtx,
  routineId: Id<"routines">,
  userId: string
) =>
  (
    await ctx.db
      .query("inboxItems")
      .withIndex("by_routineId_and_userId", (q) =>
        q.eq("routineId", routineId).eq("userId", userId)
      )
      .order("desc")
      .take(INBOX_BULK_MAX)
  ).find((row) => row.resolvedAt === undefined && row.archivedAt === undefined);

/**
 * Tells the right people a routine stopped on its own (`reason`). Returns
 * how many rows were inserted or refreshed.
 */
export const notifyRoutineStopped = async (
  ctx: MutationCtx,
  routine: Doc<"routines">,
  reason: RoutinePauseReason,
  lastError?: string
): Promise<number> => {
  if (reason === "manual") {
    return 0;
  }
  const recipients = await recipientsOf(ctx, routine, reason);
  const text = textOf(routine, reason, lastError);
  const title = clampLine(text.title, INBOX_TITLE_MAX);
  const preview = clampLine(text.preview, INBOX_PREVIEW_MAX);
  const now = Date.now();
  for (const userId of recipients) {
    // biome-ignore lint/performance/noAwaitInLoops: a few indexed reads per recipient (bounded).
    const prefs = await ctx.db
      .query("userPreferences")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .first();
    const muted = !wantsKind(prefs, "routine");
    const open = await openRowOf(ctx, routine._id, userId);
    if (open) {
      await ctx.db.patch("inboxItems", open._id, {
        title,
        preview,
        createdAt: now,
        readAt: muted ? (open.readAt ?? now) : undefined,
      });
      continue;
    }
    await ctx.db.insert("inboxItems", {
      organizationId: routine.organizationId,
      userId,
      kind: "routine",
      routineId: routine._id,
      title,
      preview,
      createdAt: now,
      ...(muted ? { readAt: now } : {}),
    });
  }
  return recipients.length;
};

/**
 * The owner is told a routine skipped several runs in a row because its
 * previous run's thread is still open. One open row per routine, refreshed.
 */
export const notifyRoutineSkipped = async (
  ctx: MutationCtx,
  routine: Doc<"routines">,
  blockerKey: string
): Promise<void> => {
  const recipients = await recipientsOf(ctx, routine, "failures");
  const title = clampLine(
    `${routine.name} skipped 3 runs because ${blockerKey} is still open.`,
    INBOX_TITLE_MAX
  );
  const preview = clampLine(
    "Close or finish that thread so the routine can run again.",
    INBOX_PREVIEW_MAX
  );
  const now = Date.now();
  for (const userId of recipients) {
    // biome-ignore lint/performance/noAwaitInLoops: a few indexed reads per recipient (bounded).
    const prefs = await ctx.db
      .query("userPreferences")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .first();
    const muted = !wantsKind(prefs, "routine");
    const open = await openRowOf(ctx, routine._id, userId);
    if (open) {
      await ctx.db.patch("inboxItems", open._id, {
        title,
        preview,
        createdAt: now,
        readAt: muted ? (open.readAt ?? now) : undefined,
      });
      continue;
    }
    await ctx.db.insert("inboxItems", {
      organizationId: routine.organizationId,
      userId,
      kind: "routine",
      routineId: routine._id,
      title,
      preview,
      createdAt: now,
      ...(muted ? { readAt: now } : {}),
    });
  }
};

/** The routine runs again (resumed, taken over): its open rows are done. */
export const resolveRoutineRows = async (
  ctx: MutationCtx,
  routineId: Id<"routines">
): Promise<void> => {
  const rows = await ctx.db
    .query("inboxItems")
    .withIndex("by_routineId_and_userId", (q) => q.eq("routineId", routineId))
    .take(INBOX_BULK_MAX);
  const now = Date.now();
  for (const row of rows) {
    if (row.resolvedAt === undefined) {
      // biome-ignore lint/performance/noAwaitInLoops: bounded batch, one patch each.
      await ctx.db.patch("inboxItems", row._id, {
        resolvedAt: now,
        readAt: row.readAt ?? now,
      });
    }
  }
};

/** A removed routine's rows go with it. */
export const deleteRoutineRows = async (
  ctx: MutationCtx,
  routineId: Id<"routines">
): Promise<void> => {
  const rows = await ctx.db
    .query("inboxItems")
    .withIndex("by_routineId_and_userId", (q) => q.eq("routineId", routineId))
    .take(INBOX_BULK_MAX);
  for (const row of rows) {
    // biome-ignore lint/performance/noAwaitInLoops: bounded batch.
    await ctx.db.delete("inboxItems", row._id);
  }
};
