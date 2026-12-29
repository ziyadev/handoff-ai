import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import type { Editor, Owner } from "./agentFiles";
import {
  agentEditor,
  fileActorValidator,
  ownerById,
  personEditor,
} from "./agentFiles";
import type { MemoryScope, MemoryView } from "./agentMemoryModel";
import {
  agentMemoryError,
  checkMemoryText,
  findMemory,
  MEMORY_PATH,
  memoryLabel,
  memoryMatchKey,
  memoryScopeValidator,
  memoryViewValidator,
} from "./agentMemoryModel";
import type { MemoryOwner } from "./agentMemoryStore";
import {
  checkMemoryCap,
  roleMemories,
  teamMemories,
  visibleMemories,
} from "./agentMemoryStore";
import { requireTeamWriter, teamReader } from "./teamAccess";
import { teamError } from "./teamModel";
import { insertActivity } from "./threadCore";
import { threadKey } from "./threadModel";

// What agents remember (agentMemoryModel.ts): the `remember` / `forget`
// tools (orchestrator turns in agentFileTools.ts, workers in
// handoffTools/worker.ts) and the agent page's Memory section. An agent
// role remembers for itself, or for its team with `shared`; a team lead
// always for its team. Every change goes into the agent's history
// (agentFileChanges, the Brain's "What changed") with Undo
// (agentFiles.undo); an agent's change also posts a "Remembered: …" line in
// its thread. People need `agent:manage` to change memory; any member reads.

type ChangeOp = "remember" | "update" | "forget";

const OPS = {
  remember: "write",
  update: "edit",
  forget: "delete",
} as const;

const resultValidator = v.object({
  note: v.string(),
  activityId: v.union(v.id("threadActivities"), v.null()),
});
type Result = Infer<typeof resultValidator>;

const memoryOwnerOf = (owner: Owner): MemoryOwner =>
  owner.kind === "role"
    ? { kind: "role", doc: owner.doc }
    : { kind: "orchestrator", doc: owner.doc };

/** `user:<id>` for a person, the agent's key for an agent. */
const byOf = (editor: Editor): string =>
  editor.self ? editor.userId : `user:${editor.userId}`;

/** The agent whose history a change goes into: the role, or the team. */
const historyOwner = async (
  ctx: MutationCtx,
  entry: Pick<Doc<"agentMemories">, "roleId" | "scope" | "teamId">
): Promise<Owner> => {
  if (entry.scope === "agent" && entry.roleId) {
    const role = await ctx.db.get("agentRoles", entry.roleId);
    if (role) {
      return { kind: "role", doc: role };
    }
  }
  const team = await ctx.db.get("orchestrators", entry.teamId);
  if (!team) {
    throw teamError("not_found", "That team is gone.");
  }
  return { kind: "orchestrator", doc: team };
};

/** Keeps one change in the history and, for an agent in a thread, posts its line. */
const record = async (
  ctx: MutationCtx,
  editor: Editor,
  input: {
    after: string;
    before: string;
    entry: Doc<"agentMemories">;
    op: ChangeOp;
  }
): Promise<{
  activityId: Id<"threadActivities"> | null;
  changeId: Id<"agentFileChanges">;
  label: string;
}> => {
  const owner = await historyOwner(ctx, input.entry);
  const label = memoryLabel(input.op, input.after || input.before);
  const { thread } = editor;
  const activityId =
    thread && editor.self
      ? await insertActivity(ctx, thread, {
          type: "event",
          authorKey: editor.actorKey,
          actorId: editor.actorKey,
          kind: "memory",
          text: label,
        })
      : null;
  const changeId = await ctx.db.insert("agentFileChanges", {
    organizationId: editor.organizationId,
    teamId: input.entry.teamId,
    ownerKind: owner.kind,
    ownerId: owner.doc._id,
    ownerName: owner.doc.name,
    self:
      editor.self !== undefined &&
      editor.self.kind === owner.kind &&
      editor.self.doc._id === owner.doc._id,
    actorKey: editor.actorKey,
    actorName: editor.actorName,
    ...(thread ? { threadId: thread._id } : {}),
    ...(activityId ? { activityId } : {}),
    ...(editor.sessionId ? { sessionId: editor.sessionId } : {}),
    path: MEMORY_PATH,
    op: OPS[input.op],
    label,
    reason: "",
    before: input.before,
    after: input.after,
    undo: { kind: "memory", memoryId: input.entry._id },
  });
  return { activityId, changeId, label };
};

// ---- Writes (shared by the tools and the page) -------------------------------------

const requireEntry = async (
  ctx: QueryCtx,
  organizationId: string,
  id: Id<"agentMemories">
): Promise<Doc<"agentMemories">> => {
  const doc = await ctx.db.get("agentMemories", id);
  if (!doc || doc.organizationId !== organizationId || doc.deletedAt) {
    throw agentMemoryError("not_found", "That memory is gone.");
  }
  return doc;
};

interface Target {
  roleId?: Id<"agentRoles">;
  scope: MemoryScope;
  teamId: Id<"orchestrators">;
}

/** Where a new entry goes: the role's own memory or its team's; a team's always the team's. */
const targetOf = (owner: Owner, scope: MemoryScope): Target =>
  owner.kind === "role" && scope === "agent"
    ? {
        scope: "agent",
        roleId: owner.doc._id,
        teamId: owner.doc.orchestratorId,
      }
    : {
        scope: "team",
        teamId:
          owner.kind === "role" ? owner.doc.orchestratorId : owner.doc._id,
      };

const sameScope = (entry: Doc<"agentMemories">, target: Target): boolean =>
  entry.scope === target.scope &&
  entry.teamId === target.teamId &&
  entry.roleId === target.roleId;

export const addMemory = async (
  ctx: MutationCtx,
  editor: Editor,
  owner: Owner,
  input: { scope: MemoryScope; text: string }
) => {
  const text = checkMemoryText(input.text);
  const target = targetOf(owner, input.scope);
  const key = memoryMatchKey(text);
  const existing = (await visibleMemories(ctx, memoryOwnerOf(owner))).find(
    (row) => sameScope(row, target) && memoryMatchKey(row.text) === key
  );
  if (existing) {
    return { entry: existing, change: null };
  }
  await checkMemoryCap(ctx, target);
  const now = Date.now();
  const by = byOf(editor);
  const id = await ctx.db.insert("agentMemories", {
    organizationId: editor.organizationId,
    ...target,
    text,
    ...(editor.thread ? { sourceThreadId: editor.thread._id } : {}),
    ...(editor.sessionId ? { sourceSessionId: editor.sessionId } : {}),
    createdBy: by,
    updatedBy: by,
    createdAt: now,
    updatedAt: now,
    revision: 1,
  });
  const entry = await requireEntry(ctx, editor.organizationId, id);
  const change = await record(ctx, editor, {
    entry,
    op: "remember",
    before: "",
    after: text,
  });
  return { entry, change };
};

export const editMemory = async (
  ctx: MutationCtx,
  editor: Editor,
  entry: Doc<"agentMemories">,
  rawText: string,
  expectedRevision: number | null
) => {
  if (expectedRevision !== null && entry.revision !== expectedRevision) {
    throw agentMemoryError(
      "conflict",
      "It changed in the meantime. Reload and try again."
    );
  }
  const text = checkMemoryText(rawText);
  if (text === entry.text) {
    return { entry, change: null };
  }
  await ctx.db.patch("agentMemories", entry._id, {
    text,
    updatedBy: byOf(editor),
    updatedAt: Date.now(),
    revision: entry.revision + 1,
  });
  const change = await record(ctx, editor, {
    entry,
    op: "update",
    before: entry.text,
    after: text,
  });
  return { entry: { ...entry, text }, change };
};

export const forgetMemory = async (
  ctx: MutationCtx,
  editor: Editor,
  entry: Doc<"agentMemories">
) => {
  await ctx.db.patch("agentMemories", entry._id, {
    deletedAt: Date.now(),
    updatedBy: byOf(editor),
    updatedAt: Date.now(),
    revision: entry.revision + 1,
  });
  return await record(ctx, editor, {
    entry,
    op: "forget",
    before: entry.text,
    after: "",
  });
};

// ---- The agent's tools ---------------------------------------------------------------

const UNDO_NOTE = "People see it in the chat and can undo it.";

const agentSelf = (editor: Editor): Owner => {
  if (!editor.self) {
    throw teamError("invalid", "Only an agent remembers this way.");
  }
  return editor.self;
};

/** `remember`: a new fact, or (`replaces`) a corrected one. */
export const rememberForAgent = internalMutation({
  args: {
    actor: fileActorValidator,
    text: v.string(),
    shared: v.optional(v.boolean()),
    replaces: v.optional(v.string()),
  },
  returns: resultValidator,
  handler: async (ctx, args): Promise<Result> => {
    const editor = await agentEditor(ctx, args.actor);
    const owner = agentSelf(editor);
    if (args.replaces?.trim()) {
      const visible = await visibleMemories(ctx, memoryOwnerOf(owner));
      const entry = findMemory(visible, args.replaces);
      const { change } = await editMemory(ctx, editor, entry, args.text, null);
      return {
        note: change
          ? `${change.label}. ${UNDO_NOTE}`
          : "It already says that: nothing changed.",
        activityId: change?.activityId ?? null,
      };
    }
    const { change, entry } = await addMemory(ctx, editor, owner, {
      text: args.text,
      scope: args.shared ? "team" : "agent",
    });
    if (!change) {
      return {
        note: `You already remember that: "${entry.text}".`,
        activityId: null,
      };
    }
    const where = entry.scope === "team" ? " (shared with your team)" : "";
    return {
      note: `${change.label}${where}. ${UNDO_NOTE}`,
      activityId: change.activityId,
    };
  },
});

/** `forget`: drops one thing it remembers (its own or its team's). */
export const forgetForAgent = internalMutation({
  args: { actor: fileActorValidator, memory: v.string() },
  returns: resultValidator,
  handler: async (ctx, args): Promise<Result> => {
    const editor = await agentEditor(ctx, args.actor);
    const owner = agentSelf(editor);
    const visible = await visibleMemories(ctx, memoryOwnerOf(owner));
    const entry = findMemory(visible, args.memory);
    const change = await forgetMemory(ctx, editor, entry);
    return {
      note: `${change.label}. ${UNDO_NOTE}`,
      activityId: change.activityId,
    };
  },
});

// ---- The agent page ---------------------------------------------------------------------

const ownerArgs = {
  kind: v.union(v.literal("orchestrator"), v.literal("role")),
  id: v.string(),
};

const viewOf = async (
  ctx: QueryCtx,
  row: Doc<"agentMemories">
): Promise<MemoryView> => {
  const source = row.sourceThreadId
    ? await ctx.db.get("threads", row.sourceThreadId)
    : null;
  // Chats have no task key ("Learned in a chat").
  const thread = source?.kind === "chat" ? null : source;
  return {
    _id: row._id,
    scope: row.scope,
    text: row.text,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    revision: row.revision,
    addedBy: row.createdBy.startsWith("user:") ? "person" : "agent",
    sourceThreadKey: thread ? threadKey(thread.number) : null,
    sourceThreadId: thread ? thread._id : null,
  };
};

/**
 * What an agent remembers, as its page lists it: an agent role's own
 * entries and its team's; a team's shared entries (`own` is empty).
 */
export const list = query({
  args: ownerArgs,
  returns: v.object({
    own: v.array(memoryViewValidator),
    team: v.array(memoryViewValidator),
    teamName: v.string(),
  }),
  handler: async (ctx, { kind, id }) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return { own: [], team: [], teamName: "" };
    }
    const owner = await ownerById(ctx, actor.organizationId, kind, id);
    const teamId =
      owner.kind === "role" ? owner.doc.orchestratorId : owner.doc._id;
    const [own, team, teamDoc] = await Promise.all([
      owner.kind === "role" ? roleMemories(ctx, owner.doc._id) : [],
      teamMemories(ctx, teamId),
      ctx.db.get("orchestrators", teamId),
    ]);
    return {
      own: await Promise.all(own.map((row) => viewOf(ctx, row))),
      team: await Promise.all(team.map((row) => viewOf(ctx, row))),
      teamName: teamDoc?.name ?? "",
    };
  },
});

/** A person adds something for an agent (or its team) to remember. */
export const add = mutation({
  args: { ...ownerArgs, text: v.string(), scope: memoryScopeValidator },
  returns: v.id("agentMemories"),
  handler: async (ctx, { kind, id, text, scope }) => {
    const actor = await requireTeamWriter(ctx);
    const owner = await ownerById(ctx, actor.organizationId, kind, id);
    const { entry } = await addMemory(ctx, personEditor(actor), owner, {
      text,
      scope,
    });
    return entry._id;
  },
});

/** A person corrects one entry (made on `expectedRevision`). */
export const edit = mutation({
  args: {
    id: v.id("agentMemories"),
    text: v.string(),
    expectedRevision: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { id, text, expectedRevision }) => {
    const actor = await requireTeamWriter(ctx);
    const entry = await requireEntry(ctx, actor.organizationId, id);
    await editMemory(ctx, personEditor(actor), entry, text, expectedRevision);
    return null;
  },
});

/** A person deletes one entry; the change id lets the toast undo it. */
export const forget = mutation({
  args: { id: v.id("agentMemories") },
  returns: v.id("agentFileChanges"),
  handler: async (ctx, { id }) => {
    const actor = await requireTeamWriter(ctx);
    const entry = await requireEntry(ctx, actor.organizationId, id);
    const { changeId } = await forgetMemory(ctx, personEditor(actor), entry);
    return changeId;
  },
});
