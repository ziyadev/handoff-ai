/**
 * Folder routines' file work (desktop app; docs/plans/routines.md, "Event
 * routines"). In a folder routine's run the lead gets `move_file`: it moves
 * or renames a file, only inside the routine's watched folder and its
 * destination, through the desktop host (which also keeps the move from
 * re-triggering the routine). Deleting isn't offered: that stays on the
 * "Ask me first" list. Every move is recorded (`routineFileActions`),
 * posted on the run's thread ("Sorted 'invoice.pdf' → Invoices/…") and
 * shown in the routine's Activity with Undo.
 */
import type { ToolSet } from "ai";
import { tool as aiTool } from "ai";
import { ConvexError, v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import {
  action,
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import { isDesktop } from "./harnessFallback";
import {
  moveRoutineFileRequest,
  routinePlacesRequest,
  workerConfigured,
} from "./harnessWorker";
import type { McpBridgeOptions } from "./orchestratorMcp";
import { toolErrorMessage } from "./orchestratorTools";
import { hasCapability } from "./permissions";
import type { RoutineFileActionRow } from "./routineModel";
import { routineFileActionRowValidator, triggerOf } from "./routineModel";
import { baseName } from "./routineTriggers";
import { threadKey } from "./threadModel";
import { resolveActive } from "./workspaces";

const PATH_SEPARATORS = /[\\/]/u;
const SAME_FOLDER_LIMIT = 2;
/** Activity rows the routine page shows. */
const ACTIVITY_SHOWN = 25;

export const MOVE_FILE_TOOL_DESCRIPTION =
  "Move or rename a file on the person's computer, in this folder routine's run only. Both paths must be inside the routine's watched folder or its destination (it says which in the brief); missing folders are made. An existing file is never replaced: pick another name. You can't delete files here: ask the person instead.";

export const moveFileToolSchema = z.object({
  from: z.string().min(1).describe("The file's full path now."),
  to: z
    .string()
    .min(1)
    .describe(
      'Its new full path, e.g. "/Users/me/Downloads/Invoices/2026-12 Acme invoice.pdf". Same folder = a rename.'
    ),
});

/** The folders a folder routine's run may touch: watched + destination. */
const rootsOf = (routine: Doc<"routines">): string[] => {
  const trigger = triggerOf(routine);
  if (trigger.kind !== "folder") {
    return [];
  }
  return [trigger.path, ...(trigger.destination ? [trigger.destination] : [])];
};

const segments = (path: string): string[] =>
  path.split(PATH_SEPARATORS).filter(Boolean);

/** `to` relative to the root it's in, for the activity line. */
const shortPath = (path: string, roots: readonly string[]): string => {
  const parts = segments(path);
  for (const root of roots) {
    const rootParts = segments(root);
    const inside = rootParts.every((part, index) => parts[index] === part);
    if (inside && parts.length > rootParts.length) {
      return parts.slice(rootParts.length).join("/");
    }
  }
  return baseName(path);
};

const sameFolder = (from: string, to: string): boolean => {
  const a = segments(from);
  const b = segments(to);
  return (
    a.length === b.length &&
    a.length >= SAME_FOLDER_LIMIT &&
    a.slice(0, -1).join("/") === b.slice(0, -1).join("/")
  );
};

/** "Sorted 'invoice.pdf' → Invoices/2026-12 Acme invoice.pdf". */
export const actionSummary = (
  from: string,
  to: string,
  roots: readonly string[]
): string =>
  sameFolder(from, to)
    ? `Renamed '${baseName(from)}' → ${baseName(to)}`
    : `Sorted '${baseName(from)}' → ${shortPath(to, roots)}`;

/** The folder routine a thread is a run of, with the folders it may touch. */
export const runContext = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.union(
    v.null(),
    v.object({
      routineId: v.id("routines"),
      organizationId: v.string(),
      roots: v.array(v.string()),
    })
  ),
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.db.get("threads", threadId);
    const routineId = thread?.source.routineId;
    if (!routineId) {
      return null;
    }
    const routine = await ctx.db.get("routines", routineId);
    const roots = routine ? rootsOf(routine) : [];
    if (!routine || roots.length === 0) {
      return null;
    }
    return { routineId, organizationId: routine.organizationId, roots };
  },
});

export const recordFileAction = internalMutation({
  args: {
    routineId: v.id("routines"),
    threadId: v.id("threads"),
    from: v.string(),
    to: v.string(),
    roots: v.array(v.string()),
  },
  returns: v.string(),
  handler: async (ctx, { routineId, threadId, from, to, roots }) => {
    const routine = await ctx.db.get("routines", routineId);
    if (!routine) {
      return "";
    }
    const summary = actionSummary(from, to, roots);
    await ctx.db.insert("routineFileActions", {
      organizationId: routine.organizationId,
      routineId,
      threadId,
      kind: sameFolder(from, to) ? "rename" : "move",
      from,
      to,
      summary,
      createdAt: Date.now(),
    });
    return summary;
  },
});

const runMoveFile = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  input: z.infer<typeof moveFileToolSchema>
): Promise<Record<string, unknown>> => {
  options.turn.toolCalls.push("move_file");
  options.report("Moving a file");
  try {
    const run = await ctx.runQuery(internal.routineFiles.runContext, {
      threadId: options.threadId,
    });
    if (!run) {
      return {
        ok: false,
        error:
          "move_file works only in a run of a folder routine. Delegate file work to a worker instead.",
      };
    }
    const moved = await moveRoutineFileRequest({
      from: input.from.trim(),
      to: input.to.trim(),
      roots: run.roots,
      routineId: run.routineId,
    });
    if (!moved.ok) {
      return { ok: false, error: moved.message };
    }
    const summary: string = await ctx.runMutation(
      internal.routineFiles.recordFileAction,
      {
        routineId: run.routineId,
        threadId: options.threadId,
        from: moved.from,
        to: moved.to,
        roots: run.roots,
      }
    );
    await ctx.runMutation(internal.threadOps.addEvent, {
      threadId: options.threadId,
      kind: "status",
      text: summary,
      actorKey: options.agentKey,
    });
    options.turn.actions.push(summary);
    return {
      ok: true,
      moved: summary,
      path: moved.to,
      next: "Say what you did in one short line, then set the thread done.",
    };
  } catch (error) {
    return { ok: false, error: toolErrorMessage(error) };
  }
};

/** The lead's move_file, desktop app only (the tool refuses outside a folder run). */
export const buildRoutineFileTools = (
  ctx: ActionCtx,
  options: McpBridgeOptions
): ToolSet => {
  if (options.agentKey || !isDesktop()) {
    return {};
  }
  return {
    move_file: aiTool({
      description: MOVE_FILE_TOOL_DESCRIPTION,
      inputSchema: moveFileToolSchema,
      execute: async (input) => await runMoveFile(ctx, options, input),
    }),
  };
};

// ---- Activity and Undo ------------------------------------------------------------------

/** A routine's recent moves and renames, newest first. */
export const activity = query({
  args: { routineId: v.id("routines") },
  returns: v.array(routineFileActionRowValidator),
  handler: async (ctx, { routineId }) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return [];
    }
    const routine = await ctx.db.get("routines", routineId);
    if (routine?.organizationId !== current.access.organization.id) {
      return [];
    }
    const canUndo =
      routine.ownerUserId === current.userId ||
      hasCapability(current.permissions, "agent:manage");
    const rows = await ctx.db
      .query("routineFileActions")
      .withIndex("by_routineId_and_createdAt", (q) =>
        q.eq("routineId", routineId)
      )
      .order("desc")
      .take(ACTIVITY_SHOWN);
    return await Promise.all(
      rows.map(async (row): Promise<RoutineFileActionRow> => {
        const thread = row.threadId
          ? await ctx.db.get("threads", row.threadId)
          : null;
        return {
          _id: row._id,
          kind: row.kind,
          from: row.from,
          to: row.to,
          summary: row.summary,
          createdAt: row.createdAt,
          undoneAt: row.undoneAt,
          canUndo: canUndo && row.undoneAt === undefined,
          thread: thread
            ? {
                _id: thread._id,
                key: threadKey(thread.number),
                title: thread.title,
                status: thread.status,
              }
            : undefined,
        };
      })
    );
  },
});

type UndoTarget =
  | { message: string; ok: false }
  | {
      from: string;
      ok: true;
      roots: string[];
      routineId: Id<"routines">;
      to: string;
      userId: string;
    };

/** What Undo moves back, if the viewer may undo it. */
export const undoTarget = internalQuery({
  args: { actionId: v.id("routineFileActions") },
  returns: v.union(
    v.object({ ok: v.literal(false), message: v.string() }),
    v.object({
      ok: v.literal(true),
      routineId: v.id("routines"),
      from: v.string(),
      to: v.string(),
      roots: v.array(v.string()),
      userId: v.string(),
    })
  ),
  handler: async (ctx, { actionId }) => {
    const current = await resolveActive(ctx);
    const row = await ctx.db.get("routineFileActions", actionId);
    if (
      !(current?.access && row) ||
      row.organizationId !== current.access.organization.id
    ) {
      return { ok: false as const, message: "That move isn't there any more." };
    }
    const routine = await ctx.db.get("routines", row.routineId);
    const allowed =
      routine?.ownerUserId === current.userId ||
      hasCapability(current.permissions, "agent:manage");
    if (!allowed) {
      return {
        ok: false as const,
        message: "Only the routine's owner or an agent manager can undo it.",
      };
    }
    if (row.undoneAt !== undefined) {
      return { ok: false as const, message: "It was already undone." };
    }
    const originalFolder = row.from.slice(
      0,
      Math.max(row.from.lastIndexOf("/"), row.from.lastIndexOf("\\"))
    );
    return {
      ok: true as const,
      routineId: row.routineId,
      from: row.to,
      to: row.from,
      // Back where it was, even when the routine's folders changed since.
      roots: [
        ...(routine ? rootsOf(routine) : []),
        ...(originalFolder ? [originalFolder] : []),
        row.to.slice(
          0,
          Math.max(row.to.lastIndexOf("/"), row.to.lastIndexOf("\\"))
        ),
      ],
      userId: current.userId,
    };
  },
});

export const markUndone = internalMutation({
  args: { actionId: v.id("routineFileActions"), userId: v.string() },
  returns: v.null(),
  handler: async (ctx, { actionId, userId }) => {
    await ctx.db.patch("routineFileActions", actionId, {
      undoneAt: Date.now(),
      undoneBy: userId,
    });
    return null;
  },
});

/**
 * Undo in the routine's Activity: moves the file back where it was (never
 * over a file that's there now). Owner or `agent:manage`.
 */
export const undo = action({
  args: { actionId: v.id("routineFileActions") },
  returns: v.union(
    v.object({ ok: v.literal(true) }),
    v.object({ ok: v.literal(false), message: v.string() })
  ),
  handler: async (
    ctx,
    { actionId }
  ): Promise<{ ok: true } | { message: string; ok: false }> => {
    if (!(isDesktop() && workerConfigured())) {
      throw new ConvexError("Undo works in the Handoff desktop app.");
    }
    const target: UndoTarget = await ctx.runQuery(
      internal.routineFiles.undoTarget,
      { actionId }
    );
    if (!target.ok) {
      return { ok: false as const, message: target.message };
    }
    const moved = await moveRoutineFileRequest({
      from: target.from,
      to: target.to,
      roots: target.roots,
      routineId: target.routineId,
    });
    if (!moved.ok) {
      return { ok: false as const, message: moved.message };
    }
    await ctx.runMutation(internal.routineFiles.markUndone, {
      actionId,
      userId: target.userId,
    });
    return { ok: true as const };
  },
});

/**
 * The usual folders on this computer (Downloads, Desktop, Documents,
 * Pictures), so "Tidy my Downloads" starts with the right path. Desktop
 * app only; empty when the host can't say.
 */
export const places = action({
  args: {},
  returns: v.record(v.string(), v.string()),
  handler: async (ctx): Promise<Record<string, string>> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!(identity && isDesktop() && workerConfigured())) {
      return {};
    }
    try {
      return await routinePlacesRequest();
    } catch {
      return {};
    }
  },
});
