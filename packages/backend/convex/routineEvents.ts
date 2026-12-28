import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { RoutineEvent } from "./routineModel";
import { MAX_ROUTINES, triggerOf } from "./routineModel";

// Events from inside Handoff that start event routines (docs/plans/routines.md,
// "Event routines"): a task finished, something landed in the Inbox, a form
// or table got a new row. The caller's mutation only schedules
// `routines.fireEvent` per matching routine (each its own transaction: a
// routine that fails to start never undoes the caller's write). Folder
// events come from the desktop host instead (apps/desktop/host, routineWatch).
//
// Loops: work a routine started never fires routines again (a run's task
// finishing, or its questions in the Inbox, would otherwise restart it).
//
// Imports nothing from routines.ts / threads.ts, so threadOps.ts and
// inboxNotify.ts can call it without an import cycle.

/**
 * `artifact.row_added`: a Handoff form or table (artifacts) got a new row.
 * The artifacts feature calls `emitArtifactRowAdded` in the mutation that
 * inserts the row; `values` are the row's cells as plain text.
 */
export interface ArtifactRowAddedEvent {
  artifactId: string;
  artifactTitle?: string;
  organizationId: string;
  rowId: string;
  /** Who added it (a member's user id), when a person did. */
  userId?: string;
  values?: Record<string, string>;
}

/** Cells passed on per row, and each one's length cap. */
const MAX_VALUES = 30;
const VALUE_MAX = 500;
const COLUMN_MAX = 80;
const KEY_PATTERN = /^[$_]/u;

const clipValues = (
  values: Record<string, string> | undefined
): Record<string, string> | undefined => {
  if (!values) {
    return;
  }
  const clipped: Record<string, string> = {};
  for (const [column, value] of Object.entries(values).slice(0, MAX_VALUES)) {
    // Convex record keys can't be empty or start with `$` / `_`.
    const key = column.trim().slice(0, COLUMN_MAX).replace(KEY_PATTERN, "");
    if (key) {
      clipped[key] = String(value).slice(0, VALUE_MAX);
    }
  }
  return clipped;
};

/** The active routines of a workspace with this trigger kind. */
const routinesFor = async (
  ctx: MutationCtx,
  organizationId: string,
  kind: RoutineEvent["kind"]
): Promise<Doc<"routines">[]> =>
  (
    await ctx.db
      .query("routines")
      .withIndex("by_organizationId_and_triggerKind", (q) =>
        q.eq("organizationId", organizationId).eq("triggerKind", kind)
      )
      .take(MAX_ROUTINES)
  ).filter((routine) => routine.status === "active");

const fire = async (
  ctx: MutationCtx,
  routines: readonly Doc<"routines">[],
  event: RoutineEvent,
  eventKey: string
): Promise<number> => {
  for (const routine of routines) {
    // biome-ignore lint/performance/noAwaitInLoops: at most MAX_ROUTINES, one job each.
    await ctx.scheduler.runAfter(0, internal.routines.fireEvent, {
      routineId: routine._id,
      event,
      eventKey,
    });
  }
  return routines.length;
};

/** Fires the workspace's "When a form gets a new entry" routines. */
export const emitArtifactRowAdded = async (
  ctx: MutationCtx,
  input: ArtifactRowAddedEvent
): Promise<number> => {
  const routines = (
    await routinesFor(ctx, input.organizationId, "form_entry")
  ).filter((routine) => {
    const trigger = triggerOf(routine);
    return (
      trigger.kind === "form_entry" &&
      (trigger.artifactId === undefined ||
        trigger.artifactId === input.artifactId)
    );
  });
  if (routines.length === 0) {
    return 0;
  }
  const title = input.artifactTitle ?? "a form";
  return await fire(
    ctx,
    routines,
    {
      kind: "form_entry",
      summary: `${title} got a new entry`,
      artifactId: input.artifactId,
      ...(input.artifactTitle ? { artifactTitle: input.artifactTitle } : {}),
      rowId: input.rowId,
      ...(input.values ? { values: clipValues(input.values) } : {}),
    },
    `row:${input.artifactId}:${input.rowId}`
  );
};

/** Started by a routine (its run): never fires routines again. */
const fromRoutine = (thread: Pick<Doc<"threads">, "source">): boolean =>
  thread.source.kind === "routine";

/**
 * A task closed as done or failed (threadOps.setThreadStatus): fires the
 * workspace's "When a task finishes" routines whose outcome matches. Chats
 * and routine runs don't count.
 */
export const emitTaskFinished = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  status: "done" | "failed",
  threadKey: string
): Promise<number> => {
  if (thread.kind === "chat" || fromRoutine(thread)) {
    return 0;
  }
  const routines = (
    await routinesFor(ctx, thread.organizationId, "task_finished")
  ).filter((routine) => {
    const trigger = triggerOf(routine);
    return (
      trigger.kind === "task_finished" &&
      (trigger.outcome === "any" || trigger.outcome === status)
    );
  });
  if (routines.length === 0) {
    return 0;
  }
  return await fire(
    ctx,
    routines,
    {
      kind: "task_finished",
      summary: `${threadKey} ${status === "done" ? "is done" : "failed"}: ${thread.title}`,
      threadId: thread._id,
      threadKey,
      threadTitle: thread.title,
      outcome: status,
    },
    `task:${thread._id}:${status}:${thread.closedAt ?? Date.now()}`
  );
};

/**
 * Rows landed in members' Inboxes (inboxNotify.deliver): fires each
 * recipient's own "When I get a message in the Inbox" routines, once per
 * row. Rows about a routine's own work don't count.
 */
export const emitInboxMessage = async (
  ctx: MutationCtx,
  input: {
    itemIds: ReadonlyMap<string, Id<"inboxItems">>;
    organizationId: string;
    thread: Pick<Doc<"threads">, "source">;
    title: string;
  }
): Promise<number> => {
  if (fromRoutine(input.thread) || input.itemIds.size === 0) {
    return 0;
  }
  const routines = await routinesFor(
    ctx,
    input.organizationId,
    "inbox_message"
  );
  let fired = 0;
  for (const routine of routines) {
    const itemId = input.itemIds.get(routine.ownerUserId);
    if (!itemId) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: at most MAX_ROUTINES.
    fired += await fire(
      ctx,
      [routine],
      {
        kind: "inbox_message",
        summary: `New in your Inbox: ${input.title}`,
        inboxItemId: itemId,
        title: input.title,
      },
      `inbox:${itemId}`
    );
  }
  return fired;
};
