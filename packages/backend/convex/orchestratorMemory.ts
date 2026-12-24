import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import { recordAudit } from "./auditLog";
import type {
  ContextMemoryEntry,
  MemoryAuthor,
  MemoryContext,
  MemoryKind,
  MemoryView,
} from "./memoryModel";
import {
  checkMemoryBody,
  checkMemoryTitle,
  checkWhenToUse,
  MEMORY_CAPS,
  memoryError,
  memoryKey,
  memoryKindValidator,
  memoryViewValidator,
  orchestratorReflectionFields,
  searchTextOf,
} from "./memoryModel";
import { requireTeamWriter, teamReader } from "./teamAccess";
import { threadKey } from "./threadModel";
import { searchTokens } from "./threadSearch";

// Orchestrator memory and skills (memoryModel.ts): the shared write path
// (Settings > orchestrator > Memory, the memory_* / skill_get Handoff tools
// in handoffTools/memory.ts, and the post-thread reflection in
// orchestratorReflection.ts), the prompt block loader
// (orchestratorContext.load) and the reflection scheduler
// (threadOps.setThreadStatus). Reads: any member. Member writes:
// `agent:manage`, rate limited, audited. An orchestrator writes its own
// notes without approval (audited by the tool registry).

type Ctx = QueryCtx | MutationCtx;

/** Who writes, and what lands in createdBy/updatedBy and the audit row. */
export interface MemoryWriter {
  author: MemoryAuthor;
  /** `user:<id>` or `agent:<key>`. */
  by: string;
  organizationId: string;
  sourceThreadId?: Id<"threads">;
}

export interface MemoryInput {
  body: string;
  kind: MemoryKind;
  /** Absent: shared by every orchestrator. */
  orchestratorId?: Id<"orchestrators">;
  pinned?: boolean;
  title: string;
  whenToUse?: string;
}

export interface MemoryPatch {
  body?: string;
  pinned?: boolean;
  title?: string;
  whenToUse?: string;
}

/** Rows read per key lookup (a key repeats only across scopes/archives). */
const KEY_ROWS = 20;
const LIST_MAX = 200;
const SEARCH_MAX = 50;
const PINNED_MAX = 30;
const RELEVANT_MAX = 16;
const RECENT_NOTES_MAX = 15;
const PROMPT_SKILLS_MAX = 40;
const QUERY_TEXT_MAX = 600;
/** Reflection waits a bit after a thread closes (late reports, PR cards). */
export const REFLECT_DELAY_MS = 60_000;
/** A thread reflected on less than this ago isn't reflected on again. */
const REFLECT_AGAIN_AFTER_MS = 60 * 60_000;
const REFLECTIONS_SHOWN = 10;
const AUDIT_KIND = "memory";

// ---- Reads ------------------------------------------------------------------------

/** Whether an orchestrator (null = a person: every entry) sees an entry. */
export const visibleTo = (
  doc: Pick<Doc<"orchestratorMemories">, "orchestratorId">,
  orchestratorId: Id<"orchestrators"> | null
): boolean =>
  orchestratorId === null ||
  doc.orchestratorId === undefined ||
  doc.orchestratorId === orchestratorId;

export const activeOfKind = async (
  ctx: Ctx,
  organizationId: string,
  kind: MemoryKind,
  take: number,
  archived = false
): Promise<Doc<"orchestratorMemories">[]> =>
  await ctx.db
    .query("orchestratorMemories")
    .withIndex("by_organizationId_and_archived_and_kind_and_updatedAt", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("archived", archived)
        .eq("kind", kind)
    )
    .order("desc")
    .take(take);

/** Full-text search over active entries (title, when to use, body). */
export const searchMemories = async (
  ctx: Ctx,
  organizationId: string,
  text: string,
  options: { kind?: MemoryKind; take: number }
): Promise<Doc<"orchestratorMemories">[]> => {
  const tokens = searchTokens(text.slice(0, QUERY_TEXT_MAX));
  if (tokens.length === 0) {
    return [];
  }
  const { kind } = options;
  return await ctx.db
    .query("orchestratorMemories")
    .withSearchIndex("search_text", (q) => {
      const base = q
        .search("searchText", tokens.join(" "))
        .eq("organizationId", organizationId)
        .eq("archived", false);
      return kind ? base.eq("kind", kind) : base;
    })
    .take(options.take);
};

const rowsWithKey = async (
  ctx: Ctx,
  organizationId: string,
  kind: MemoryKind,
  key: string
): Promise<Doc<"orchestratorMemories">[]> =>
  await ctx.db
    .query("orchestratorMemories")
    .withIndex("by_organizationId_and_kind_and_key", (q) =>
      q.eq("organizationId", organizationId).eq("kind", kind).eq("key", key)
    )
    .take(KEY_ROWS);

/**
 * An entry by id, skill key ("triage-sentry-alert") or fact/lesson key, in
 * the workspace and visible to `viewer`; `not_found` otherwise.
 */
export const resolveMemory = async (
  ctx: Ctx,
  organizationId: string,
  ref: string,
  viewer: Id<"orchestrators"> | null,
  options: { allowArchived?: boolean; kind?: MemoryKind } = {}
): Promise<Doc<"orchestratorMemories">> => {
  const trimmed = ref.trim();
  const id = ctx.db.normalizeId("orchestratorMemories", trimmed);
  const usable = (doc: Doc<"orchestratorMemories"> | null) =>
    doc !== null &&
    doc.organizationId === organizationId &&
    visibleTo(doc, viewer) &&
    (options.allowArchived === true || !doc.archived) &&
    (options.kind === undefined || doc.kind === options.kind);
  if (id) {
    const doc = await ctx.db.get("orchestratorMemories", id);
    if (doc && usable(doc)) {
      return doc;
    }
  }
  const key = memoryKey(trimmed);
  const kinds: MemoryKind[] = options.kind
    ? [options.kind]
    : ["skill", "fact", "lesson"];
  for (const kind of kinds) {
    // biome-ignore lint/performance/noAwaitInLoops: at most three small lookups, first hit wins.
    const rows = (await rowsWithKey(ctx, organizationId, kind, key)).filter(
      usable
    );
    // Own scope over shared when both exist.
    const own = rows.find((row) => row.orchestratorId !== undefined);
    const hit = own ?? rows[0];
    if (hit) {
      return hit;
    }
  }
  const what = options.kind ?? "memory entry";
  throw memoryError(
    "not_found",
    `No ${what} "${trimmed.slice(0, 80)}". Find it with memory_search or memory_list.`
  );
};

/** The orchestrator a scope's actor acts as (null for a person). */
export const actingOrchestratorId = async (
  ctx: Ctx,
  actor:
    | { kind: "user" }
    | { agentKey?: string; kind: "orchestrator"; threadId: Id<"threads"> }
    | { kind: "worker" }
): Promise<Id<"orchestrators"> | null> => {
  if (actor.kind !== "orchestrator") {
    return null;
  }
  const thread = await ctx.db.get("threads", actor.threadId);
  if (!thread) {
    throw memoryError("not_found", "Thread not found.");
  }
  if (actor.agentKey) {
    const agent = await ctx.db
      .query("threadAgents")
      .withIndex("by_threadId_and_key", (q) =>
        q.eq("threadId", thread._id).eq("key", actor.agentKey as string)
      )
      .unique();
    if (agent?.kind === "orchestrator") {
      return agent.orchestratorId;
    }
  }
  return thread.leadOrchestratorId;
};

/** An entry with its scope's slug and source thread key (UI and tools). */
export const memoryViewOf = async (
  ctx: Ctx,
  doc: Doc<"orchestratorMemories">
): Promise<MemoryView> => {
  const [orchestrator, thread] = await Promise.all([
    doc.orchestratorId ? ctx.db.get("orchestrators", doc.orchestratorId) : null,
    doc.sourceThreadId ? ctx.db.get("threads", doc.sourceThreadId) : null,
  ]);
  return {
    ...doc,
    orchestratorSlug: orchestrator?.slug ?? null,
    sourceThreadKey: thread ? threadKey(thread.number) : null,
  };
};

// ---- Writes -----------------------------------------------------------------------

const auditActorFor = (writer: MemoryWriter) =>
  writer.by.startsWith("user:")
    ? { kind: "user" as const, userId: writer.by.slice("user:".length) }
    : {
        kind: "orchestrator" as const,
        threadId: writer.sourceThreadId,
        agentKey: writer.by.replace("agent:", ""),
      };

const snapshot = (doc: {
  body: string;
  kind: string;
  pinned: boolean;
  title: string;
  whenToUse?: string;
}) => ({
  kind: doc.kind,
  title: doc.title,
  whenToUse: doc.whenToUse ?? null,
  body: doc.body.slice(0, 600),
  pinned: doc.pinned,
});

/** Audit row for a member's or a reflection's write (tools audit their own). */
export const auditMemoryWrite = async (
  ctx: MutationCtx,
  writer: MemoryWriter,
  tool: string,
  doc: Doc<"orchestratorMemories">,
  summary: string,
  before?: Record<string, unknown>,
  after?: Record<string, unknown>
): Promise<void> => {
  await recordAudit(ctx, {
    organizationId: writer.organizationId,
    tool,
    actor: auditActorFor(writer),
    target: { kind: AUDIT_KIND, ref: doc._id, label: doc.title },
    summary,
    before,
    after,
    outcome: "ok",
  });
};

/** The scope an entry is written to must be an active orchestrator of the workspace. */
const checkScope = async (
  ctx: MutationCtx,
  organizationId: string,
  orchestratorId: Id<"orchestrators"> | undefined
) => {
  if (orchestratorId === undefined) {
    return;
  }
  const doc = await ctx.db.get("orchestrators", orchestratorId);
  if (!doc || doc.organizationId !== organizationId || doc.archivedAt) {
    throw memoryError("not_found", "Orchestrator not found.");
  }
};

const checkCap = async (
  ctx: MutationCtx,
  organizationId: string,
  kind: MemoryKind
) => {
  const cap = MEMORY_CAPS[kind];
  const rows = await activeOfKind(ctx, organizationId, kind, cap);
  if (rows.length >= cap) {
    throw memoryError(
      "limit",
      `Memory holds at most ${cap} active ${kind}s. Archive or merge old ones first.`
    );
  }
};

/** Validated fields for an insert or a full refine. */
const cleanInput = (kind: MemoryKind, input: Omit<MemoryInput, "kind">) => {
  const title = checkMemoryTitle(input.title);
  const body = checkMemoryBody(kind, input.body);
  const whenToUse =
    kind === "skill"
      ? checkWhenToUse(input.whenToUse ?? "")
      : input.whenToUse?.trim() || undefined;
  if (kind !== "skill" && whenToUse !== undefined) {
    throw memoryError("invalid", "Only skills have a when-to-use.");
  }
  return { title, body, whenToUse, key: memoryKey(title) };
};

export interface SaveResult {
  created: boolean;
  id: Id<"orchestratorMemories">;
  key: string;
  revision: number;
}

/**
 * What `saveMemory` would do: refine the active entry with the same kind,
 * key and scope (a skill or note saved again under its name), else insert.
 */
export const findSaveTarget = async (
  ctx: Ctx,
  organizationId: string,
  input: MemoryInput
): Promise<Doc<"orchestratorMemories"> | null> => {
  const key = memoryKey(input.title);
  const rows = await rowsWithKey(ctx, organizationId, input.kind, key);
  return (
    rows.find(
      (row) => !row.archived && row.orchestratorId === input.orchestratorId
    ) ?? null
  );
};

/** Saves an entry: refines the same-named one in its scope, else inserts (capped). */
export const saveMemory = async (
  ctx: MutationCtx,
  writer: MemoryWriter,
  input: MemoryInput
): Promise<SaveResult> => {
  const fields = cleanInput(input.kind, input);
  await checkScope(ctx, writer.organizationId, input.orchestratorId);
  const now = Date.now();
  const existing = await findSaveTarget(ctx, writer.organizationId, input);
  if (existing) {
    const revision = existing.revision + 1;
    await ctx.db.patch("orchestratorMemories", existing._id, {
      ...fields,
      searchText: searchTextOf(fields),
      ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
      ...(writer.sourceThreadId
        ? { sourceThreadId: writer.sourceThreadId }
        : {}),
      author: writer.author,
      updatedBy: writer.by,
      updatedAt: now,
      revision,
    });
    return { id: existing._id, key: fields.key, created: false, revision };
  }
  await checkCap(ctx, writer.organizationId, input.kind);
  const id = await ctx.db.insert("orchestratorMemories", {
    organizationId: writer.organizationId,
    orchestratorId: input.orchestratorId,
    kind: input.kind,
    ...fields,
    searchText: searchTextOf(fields),
    sourceThreadId: writer.sourceThreadId,
    author: writer.author,
    createdBy: writer.by,
    updatedBy: writer.by,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    useCount: 0,
    pinned: input.pinned ?? false,
    archived: false,
  });
  return { id, key: fields.key, created: true, revision: 1 };
};

/** Patches an entry edited on `expectedRevision` (null skips the check). */
export const updateMemory = async (
  ctx: MutationCtx,
  writer: MemoryWriter,
  doc: Doc<"orchestratorMemories">,
  patch: MemoryPatch,
  expectedRevision: number | null
): Promise<{ revision: number }> => {
  if (expectedRevision !== null && doc.revision !== expectedRevision) {
    throw memoryError(
      "conflict",
      "Someone else changed this in the meantime. Reload and try again."
    );
  }
  if (doc.archived) {
    throw memoryError("invalid", "Restore it before editing it.");
  }
  const fields = cleanInput(doc.kind, {
    title: patch.title ?? doc.title,
    body: patch.body ?? doc.body,
    whenToUse: patch.whenToUse ?? doc.whenToUse,
  });
  if (fields.key !== doc.key) {
    const clash = (
      await rowsWithKey(ctx, doc.organizationId, doc.kind, fields.key)
    ).find(
      (row) =>
        !row.archived &&
        row._id !== doc._id &&
        row.orchestratorId === doc.orchestratorId
    );
    if (clash) {
      throw memoryError(
        "conflict",
        `A ${doc.kind} named "${clash.title}" already exists. Edit that one instead.`
      );
    }
  }
  const revision = doc.revision + 1;
  await ctx.db.patch("orchestratorMemories", doc._id, {
    ...fields,
    searchText: searchTextOf(fields),
    ...(patch.pinned === undefined ? {} : { pinned: patch.pinned }),
    ...(writer.sourceThreadId ? { sourceThreadId: writer.sourceThreadId } : {}),
    author: writer.author,
    updatedBy: writer.by,
    updatedAt: Date.now(),
    revision,
  });
  return { revision };
};

/** Archives (or restores) an entry; restoring counts against the cap. */
export const setMemoryArchived = async (
  ctx: MutationCtx,
  writer: MemoryWriter,
  doc: Doc<"orchestratorMemories">,
  archived: boolean
): Promise<{ revision: number }> => {
  if (doc.archived === archived) {
    return { revision: doc.revision };
  }
  if (!archived) {
    await checkCap(ctx, doc.organizationId, doc.kind);
    const clash = (
      await rowsWithKey(ctx, doc.organizationId, doc.kind, doc.key)
    ).find(
      (row) =>
        !row.archived &&
        row._id !== doc._id &&
        row.orchestratorId === doc.orchestratorId
    );
    if (clash) {
      throw memoryError(
        "conflict",
        `An active ${doc.kind} named "${clash.title}" exists. Archive or rename it first.`
      );
    }
  }
  const now = Date.now();
  const revision = doc.revision + 1;
  await ctx.db.patch("orchestratorMemories", doc._id, {
    archived,
    archivedAt: archived ? now : undefined,
    updatedBy: writer.by,
    updatedAt: now,
    revision,
  });
  return { revision };
};

/** Counts a skill load (skill_get), best effort. */
export const markUsed = internalMutation({
  args: { ids: v.array(v.id("orchestratorMemories")) },
  returns: v.null(),
  handler: async (ctx, { ids }) => {
    const now = Date.now();
    for (const id of ids.slice(0, 10)) {
      // biome-ignore lint/performance/noAwaitInLoops: a few rows.
      const doc = await ctx.db.get("orchestratorMemories", id);
      if (doc) {
        await ctx.db.patch("orchestratorMemories", id, {
          useCount: doc.useCount + 1,
          lastUsedAt: now,
        });
      }
    }
    return null;
  },
});

// ---- Prompt ------------------------------------------------------------------------

const toEntry = (doc: Doc<"orchestratorMemories">): ContextMemoryEntry => ({
  kind: doc.kind,
  key: doc.key,
  title: doc.title,
  body: doc.body,
  whenToUse: doc.whenToUse,
  pinned: doc.pinned,
});

/**
 * The memory an orchestrator sees this turn (orchestratorPrompt
 * buildMemoryBlock renders it within its budget): pinned notes, notes
 * relevant to `queryText` (the thread's title and ask), recent facts and
 * lessons; skills pinned first, then relevant, then most used.
 */
export const loadMemoryContext = async (
  ctx: QueryCtx,
  args: {
    orchestratorId: Id<"orchestrators">;
    organizationId: string;
    queryText: string;
  }
): Promise<MemoryContext> => {
  const { organizationId, orchestratorId } = args;
  const [pinned, relevant, facts, lessons, skills] = await Promise.all([
    ctx.db
      .query("orchestratorMemories")
      .withIndex("by_organizationId_and_archived_and_pinned", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("archived", false)
          .eq("pinned", true)
      )
      .take(PINNED_MAX),
    searchMemories(ctx, organizationId, args.queryText, {
      take: RELEVANT_MAX,
    }),
    activeOfKind(ctx, organizationId, "fact", RECENT_NOTES_MAX),
    activeOfKind(ctx, organizationId, "lesson", RECENT_NOTES_MAX),
    activeOfKind(ctx, organizationId, "skill", PROMPT_SKILLS_MAX),
  ]);
  const mine = (doc: Doc<"orchestratorMemories">) =>
    visibleTo(doc, orchestratorId);
  const isSkill = (doc: Doc<"orchestratorMemories">) => doc.kind === "skill";
  const notes = [
    ...pinned.filter((doc) => !isSkill(doc)),
    ...relevant.filter((doc) => !isSkill(doc)),
    ...facts,
    ...lessons,
  ].filter(mine);
  const byUse = [...skills].sort(
    (a, b) => b.useCount - a.useCount || b.updatedAt - a.updatedAt
  );
  const skillDocs = [
    ...pinned.filter(isSkill),
    ...relevant.filter(isSkill),
    ...byUse,
  ].filter(mine);
  return { notes: notes.map(toEntry), skills: skillDocs.map(toEntry) };
};

// ---- Reflection scheduling -----------------------------------------------------------

/**
 * Schedules the post-thread reflection (orchestratorReflection.reflectOnThread)
 * when a thread finishes (Done or Failed) and its lead learns from threads.
 * Skips a thread reflected on in the last hour (closed, reopened, closed).
 */
export const scheduleReflection = async (
  ctx: MutationCtx,
  thread: Doc<"threads">
): Promise<void> => {
  const lead = await ctx.db.get("orchestrators", thread.leadOrchestratorId);
  if (!lead || lead.archivedAt || lead.learnFromThreads === false) {
    return;
  }
  const last = await ctx.db
    .query("orchestratorReflections")
    .withIndex("by_threadId_and_at", (q) => q.eq("threadId", thread._id))
    .order("desc")
    .first();
  const now = Date.now();
  if (last && now - last.at < REFLECT_AGAIN_AFTER_MS) {
    return;
  }
  const reflectionId = await ctx.db.insert("orchestratorReflections", {
    organizationId: thread.organizationId,
    orchestratorId: lead._id,
    trigger: "thread",
    threadId: thread._id,
    outcome: "pending",
    changes: [],
    costUsd: 0,
    at: now,
  });
  await ctx.scheduler.runAfter(
    REFLECT_DELAY_MS,
    internal.orchestratorReflection.reflect,
    { reflectionId }
  );
};

// ---- UI: reads ----------------------------------------------------------------------

/**
 * An orchestrator's memory as the Memory tab shows it: shared entries and
 * its own, by kind, newest first; `search` uses the full-text index;
 * `archived` lists the archive instead.
 */
export const list = query({
  args: {
    orchestratorId: v.id("orchestrators"),
    kind: v.optional(memoryKindValidator),
    search: v.optional(v.string()),
    archived: v.optional(v.boolean()),
  },
  returns: v.array(memoryViewValidator),
  handler: async (ctx, args) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    const orchestrator = await ctx.db.get("orchestrators", args.orchestratorId);
    if (!orchestrator || orchestrator.organizationId !== actor.organizationId) {
      return [];
    }
    const search = args.search?.trim() ?? "";
    let rows: Doc<"orchestratorMemories">[];
    if (search && !args.archived) {
      rows = await searchMemories(ctx, actor.organizationId, search, {
        kind: args.kind,
        take: SEARCH_MAX,
      });
    } else {
      const kinds: MemoryKind[] = args.kind
        ? [args.kind]
        : ["fact", "lesson", "skill"];
      const lists = await Promise.all(
        kinds.map((kind) =>
          activeOfKind(
            ctx,
            actor.organizationId,
            kind,
            LIST_MAX,
            args.archived === true
          )
        )
      );
      rows = lists.flat().sort((a, b) => b.updatedAt - a.updatedAt);
    }
    const visible = rows.filter((doc) => visibleTo(doc, orchestrator._id));
    return await Promise.all(visible.map((doc) => memoryViewOf(ctx, doc)));
  },
});

const reflectionViewValidator = v.object({
  _id: v.id("orchestratorReflections"),
  _creationTime: v.number(),
  ...orchestratorReflectionFields,
  threadKey: v.union(v.string(), v.null()),
});

/** An orchestrator's latest reflections (what each one changed). */
export const reflections = query({
  args: { orchestratorId: v.id("orchestrators") },
  returns: v.array(reflectionViewValidator),
  handler: async (ctx, { orchestratorId }) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    const rows = await ctx.db
      .query("orchestratorReflections")
      .withIndex("by_orchestratorId_and_at", (q) =>
        q.eq("orchestratorId", orchestratorId)
      )
      .order("desc")
      .take(REFLECTIONS_SHOWN);
    const mine = rows.filter(
      (row) => row.organizationId === actor.organizationId
    );
    return await Promise.all(
      mine.map(async (row) => {
        const thread = row.threadId
          ? await ctx.db.get("threads", row.threadId)
          : null;
        return { ...row, threadKey: thread ? threadKey(thread.number) : null };
      })
    );
  },
});

// ---- UI: writes (agent:manage, audited) ---------------------------------------------

const memberWriter = (actor: {
  organizationId: string;
  userId: string;
}): MemoryWriter => ({
  organizationId: actor.organizationId,
  by: `user:${actor.userId}`,
  author: "member",
});

const requireEntry = async (
  ctx: MutationCtx,
  organizationId: string,
  id: Id<"orchestratorMemories">
): Promise<Doc<"orchestratorMemories">> => {
  const doc = await ctx.db.get("orchestratorMemories", id);
  if (!doc || doc.organizationId !== organizationId) {
    throw memoryError("not_found", "Memory entry not found.");
  }
  return doc;
};

/** Adds an entry (or refines the same-named one in its scope). */
export const create = mutation({
  args: {
    kind: memoryKindValidator,
    title: v.string(),
    body: v.string(),
    whenToUse: v.optional(v.string()),
    orchestratorId: v.optional(v.id("orchestrators")),
    pinned: v.optional(v.boolean()),
  },
  returns: v.object({
    id: v.id("orchestratorMemories"),
    created: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const actor = await requireTeamWriter(ctx);
    const writer = memberWriter(actor);
    const before = await findSaveTarget(ctx, actor.organizationId, args);
    const result = await saveMemory(ctx, writer, args);
    const doc = await requireEntry(ctx, actor.organizationId, result.id);
    await auditMemoryWrite(
      ctx,
      writer,
      "memory_save",
      doc,
      `${result.created ? "Add" : "Refine"} the ${doc.kind} "${doc.title}"`,
      before ? snapshot(before) : undefined,
      snapshot(doc)
    );
    return { id: result.id, created: result.created };
  },
});

/** Saves an edit made on `expectedRevision` (else `conflict`). */
export const update = mutation({
  args: {
    id: v.id("orchestratorMemories"),
    expectedRevision: v.number(),
    title: v.optional(v.string()),
    body: v.optional(v.string()),
    whenToUse: v.optional(v.string()),
  },
  returns: v.object({ revision: v.number() }),
  handler: async (ctx, { id, expectedRevision, ...patch }) => {
    const actor = await requireTeamWriter(ctx);
    const writer = memberWriter(actor);
    const doc = await requireEntry(ctx, actor.organizationId, id);
    const result = await updateMemory(
      ctx,
      writer,
      doc,
      patch,
      expectedRevision
    );
    const after = await requireEntry(ctx, actor.organizationId, id);
    await auditMemoryWrite(
      ctx,
      writer,
      "memory_update",
      after,
      `Edit the ${doc.kind} "${after.title}"`,
      snapshot(doc),
      snapshot(after)
    );
    return result;
  },
});

/** Pins (always in the prompt) or unpins an entry. */
export const setPinned = mutation({
  args: { id: v.id("orchestratorMemories"), pinned: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { id, pinned }) => {
    const actor = await requireTeamWriter(ctx);
    const writer = memberWriter(actor);
    const doc = await requireEntry(ctx, actor.organizationId, id);
    if (doc.pinned === pinned) {
      return null;
    }
    await updateMemory(ctx, writer, doc, { pinned }, null);
    await auditMemoryWrite(
      ctx,
      writer,
      "memory_update",
      doc,
      `${pinned ? "Pin" : "Unpin"} the ${doc.kind} "${doc.title}"`,
      { pinned: doc.pinned },
      { pinned }
    );
    return null;
  },
});

const archiveHandler =
  (archived: boolean) =>
  async (
    ctx: MutationCtx,
    { id }: { id: Id<"orchestratorMemories"> }
  ): Promise<null> => {
    const actor = await requireTeamWriter(ctx);
    const writer = memberWriter(actor);
    const doc = await requireEntry(ctx, actor.organizationId, id);
    if (doc.archived === archived) {
      return null;
    }
    await setMemoryArchived(ctx, writer, doc, archived);
    await auditMemoryWrite(
      ctx,
      writer,
      "memory_archive",
      doc,
      `${archived ? "Archive" : "Restore"} the ${doc.kind} "${doc.title}"`,
      { archived: doc.archived },
      { archived }
    );
    return null;
  };

/** Archives an entry (out of the prompt and search; restorable). */
export const archive = mutation({
  args: { id: v.id("orchestratorMemories") },
  returns: v.null(),
  handler: archiveHandler(true),
});

/** Restores an archived entry. */
export const restore = mutation({
  args: { id: v.id("orchestratorMemories") },
  returns: v.null(),
  handler: archiveHandler(false),
});

/** "Improve now" requests per orchestrator: one at a time, then this pause. */
const IMPROVE_COOLDOWN_MS = 2 * 60_000;

/**
 * "Improve now": a reflection over the orchestrator's recent finished
 * threads and its whole memory (orchestratorReflection.reflect), which adds,
 * refines and archives entries and records what it changed.
 */
export const improveNow = mutation({
  args: { orchestratorId: v.id("orchestrators") },
  returns: v.id("orchestratorReflections"),
  handler: async (ctx, { orchestratorId }) => {
    const actor = await requireTeamWriter(ctx);
    const orchestrator = await ctx.db.get("orchestrators", orchestratorId);
    if (
      !orchestrator ||
      orchestrator.organizationId !== actor.organizationId ||
      orchestrator.archivedAt
    ) {
      throw memoryError("not_found", "Orchestrator not found.");
    }
    const last = await ctx.db
      .query("orchestratorReflections")
      .withIndex("by_orchestratorId_and_at", (q) =>
        q.eq("orchestratorId", orchestratorId)
      )
      .order("desc")
      .first();
    const now = Date.now();
    if (
      last?.trigger === "improve" &&
      (last.outcome === "pending" || now - last.at < IMPROVE_COOLDOWN_MS)
    ) {
      throw memoryError(
        "rate_limited",
        "It's already improving (or just did). Try again in a couple of minutes."
      );
    }
    const reflectionId = await ctx.db.insert("orchestratorReflections", {
      organizationId: actor.organizationId,
      orchestratorId,
      trigger: "improve",
      requestedBy: actor.userId,
      outcome: "pending",
      changes: [],
      costUsd: 0,
      at: now,
    });
    await ctx.scheduler.runAfter(0, internal.orchestratorReflection.reflect, {
      reflectionId,
    });
    return reflectionId;
  },
});
