import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { recordAudit } from "./auditLog";
import { hasCapability } from "./permissions";
import schema from "./schema";
import { requireTeamWriter } from "./teamAccess";
import { requireRepository } from "./threadCore";
import {
  checkNoteText,
  clipLine,
  MAX_ACTIVE_NOTES,
  MAX_NOTES_IN_CONTEXT,
  threadError,
} from "./threadModel";
import { resolveActive } from "./workspaces";

// Team notes: short facts people keep for the orchestrators ("deploys go out
// on Tuesdays"). A person adds one here or approves one an orchestrator
// suggested (threadOps.suggestMemory, threads.resolveApproval). Every turn
// reads the notes that fit its orchestrator and repository
// (orchestratorContext.load) and shows them as data. Reading, adding and
// archiving them take `agent:manage`: a note reaches every later thread.

const SUMMARY_TEXT_MAX = 120;

/** The workspace's active notes, newest first (at most MAX_ACTIVE_NOTES exist). */
const activeNotes = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string
): Promise<Doc<"orchestratorNotes">[]> =>
  await ctx.db
    .query("orchestratorNotes")
    .withIndex("by_organizationId_and_archivedAt", (q) =>
      q.eq("organizationId", organizationId).eq("archivedAt", undefined)
    )
    .order("desc")
    .take(MAX_ACTIVE_NOTES);

/** The newest notes that apply to an orchestrator's turn on a repository. */
export const notesForTurn = async (
  ctx: QueryCtx,
  scope: {
    orchestratorId: Id<"orchestrators">;
    organizationId: string;
    repositoryId?: Id<"repositories">;
  }
): Promise<Doc<"orchestratorNotes">[]> =>
  (await activeNotes(ctx, scope.organizationId))
    .filter(
      (note) =>
        (note.orchestratorId === undefined ||
          note.orchestratorId === scope.orchestratorId) &&
        (note.repositoryId === undefined ||
          note.repositoryId === scope.repositoryId)
    )
    .slice(0, MAX_NOTES_IN_CONTEXT);

/**
 * Saves a note as member `userId` and records it. The caller has checked
 * `agent:manage`. An identical active note is returned instead of doubled.
 */
export const saveNote = async (
  ctx: MutationCtx,
  input: {
    approvalId?: Id<"threadActivities">;
    orchestratorId?: Id<"orchestrators">;
    organizationId: string;
    repositoryId?: Id<"repositories">;
    sourceThreadId?: Id<"threads">;
    text: string;
    userId: string;
  }
): Promise<Id<"orchestratorNotes">> => {
  const { organizationId, orchestratorId, repositoryId, userId } = input;
  const text = checkNoteText(input.text);
  if (orchestratorId) {
    const orchestrator = await ctx.db.get("orchestrators", orchestratorId);
    if (orchestrator?.organizationId !== organizationId) {
      throw threadError("not_found", "Orchestrator not found.");
    }
  }
  if (repositoryId) {
    await requireRepository(ctx, repositoryId, organizationId);
  }
  const notes = await activeNotes(ctx, organizationId);
  const same = notes.find(
    (note) =>
      note.text === text &&
      note.orchestratorId === orchestratorId &&
      note.repositoryId === repositoryId
  );
  if (same) {
    return same._id;
  }
  if (notes.length >= MAX_ACTIVE_NOTES) {
    throw threadError(
      "limit",
      `At most ${MAX_ACTIVE_NOTES} team notes. Archive some first.`
    );
  }
  const noteId = await ctx.db.insert("orchestratorNotes", {
    organizationId,
    text,
    createdBy: userId,
    at: Date.now(),
    ...(orchestratorId ? { orchestratorId } : {}),
    ...(repositoryId ? { repositoryId } : {}),
    ...(input.sourceThreadId ? { sourceThreadId: input.sourceThreadId } : {}),
  });
  await recordAudit(ctx, {
    organizationId,
    tool: "memory_add",
    actor: {
      kind: "user",
      userId,
      ...(input.sourceThreadId ? { threadId: input.sourceThreadId } : {}),
      ...(input.approvalId ? { approvalId: input.approvalId } : {}),
    },
    target: { kind: "note", ref: noteId, label: "Team note" },
    summary: `Saved a team note: ${clipLine(text, SUMMARY_TEXT_MAX)}`,
    after: { text },
    outcome: "ok",
  });
  return noteId;
};

const noteViewValidator = schema.doc("orchestratorNotes").extend({
  repoFullName: v.optional(v.string()),
});

/**
 * The workspace's active notes, newest first; with `orchestratorId`, only
 * those that orchestrator reads. Empty for members without `agent:manage`.
 */
export const list = query({
  args: { orchestratorId: v.optional(v.id("orchestrators")) },
  returns: v.array(noteViewValidator),
  handler: async (ctx, { orchestratorId }) => {
    const current = await resolveActive(ctx);
    if (
      !(current?.access && hasCapability(current.permissions, "agent:manage"))
    ) {
      return [];
    }
    const notes = await activeNotes(ctx, current.access.organization.id);
    const shown = notes.filter(
      (note) =>
        orchestratorId === undefined ||
        note.orchestratorId === undefined ||
        note.orchestratorId === orchestratorId
    );
    return await Promise.all(
      shown.map(async (note) => {
        const repository = note.repositoryId
          ? await ctx.db.get("repositories", note.repositoryId)
          : null;
        return repository
          ? { ...note, repoFullName: repository.fullName }
          : note;
      })
    );
  },
});

/** Adds a note (`agent:manage`). */
export const add = mutation({
  args: {
    text: v.string(),
    orchestratorId: v.optional(v.id("orchestrators")),
    repositoryId: v.optional(v.id("repositories")),
  },
  returns: v.id("orchestratorNotes"),
  handler: async (ctx, args) => {
    const actor = await requireTeamWriter(ctx);
    return await saveNote(ctx, { ...args, ...actor });
  },
});

/** Archives a note, so no later turn reads it (`agent:manage`). */
export const archive = mutation({
  args: { noteId: v.id("orchestratorNotes") },
  returns: v.null(),
  handler: async (ctx, { noteId }) => {
    const actor = await requireTeamWriter(ctx);
    const note = await ctx.db.get("orchestratorNotes", noteId);
    if (note?.organizationId !== actor.organizationId) {
      throw threadError("not_found", "Note not found.");
    }
    if (note.archivedAt !== undefined) {
      return null;
    }
    await ctx.db.patch("orchestratorNotes", noteId, { archivedAt: Date.now() });
    await recordAudit(ctx, {
      organizationId: actor.organizationId,
      tool: "memory_archive",
      actor: { kind: "user", userId: actor.userId },
      target: { kind: "note", ref: noteId, label: "Team note" },
      summary: `Archived a team note: ${clipLine(note.text, SUMMARY_TEXT_MAX)}`,
      before: { text: note.text },
      outcome: "ok",
    });
    return null;
  },
});
