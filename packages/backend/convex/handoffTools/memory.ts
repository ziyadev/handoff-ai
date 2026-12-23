import { z } from "zod";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { MemoryKind } from "../memoryModel";
import {
  MEMORY_KINDS,
  MEMORY_NOTE_MAX,
  MEMORY_TITLE_MAX,
  MEMORY_WHEN_MAX,
  SKILL_STEPS_MAX,
} from "../memoryModel";
import type { MemoryInput, MemoryWriter } from "../orchestratorMemory";
import {
  actingOrchestratorId,
  activeOfKind,
  findSaveTarget,
  resolveMemory,
  saveMemory,
  searchMemories,
  setMemoryArchived,
  updateMemory,
  visibleTo,
} from "../orchestratorMemory";
import { handoffError } from "./actor";
import { readTool, targetId, writeTool } from "./define";
import { resolveOrchestrator } from "./refs";
import { expectedRevision, orchestratorRef } from "./schemas";
import type { ChangePreview, ToolScope } from "./types";

// The orchestrator's memory and skills (memoryModel.ts, orchestratorMemory.ts)
// as Handoff tools: list/search/save/update/archive entries and load a
// skill's steps. They're the orchestrator's own notes, so its writes need no
// approval (approval "none"), whatever its permission mode; every write is
// audited by the registry. Members (MCP tokens) need `agent:manage` to write,
// like the Memory tab. An orchestrator only sees and writes shared entries
// and its own; it can't write into another orchestrator's scope.

const LIST_DEFAULT = 30;
const LIST_MAX = 50;
const SEARCH_DEFAULT = 6;
const SEARCH_MAX = 10;
const LIST_BODY_MAX = 300;
const SEARCH_BODY_MAX = 1500;
const PREVIEW_BODY_MAX = 600;

const memoryRef = z
  .string()
  .min(1)
  .max(200)
  .describe("Entry id, or a skill/fact/lesson name as listed.");
const kindEnum = z.enum(MEMORY_KINDS);

/** Who the tool writes as (createdBy/updatedBy, source thread). */
const writerOf = (scope: ToolScope): MemoryWriter => {
  const { actor } = scope;
  if (actor.kind === "orchestrator") {
    return {
      organizationId: scope.organizationId,
      by: scope.userId,
      author: "orchestrator",
      sourceThreadId: actor.threadId,
    };
  }
  return {
    organizationId: scope.organizationId,
    by: `user:${scope.userId}`,
    author: "member",
  };
};

/** The orchestrator whose view a call has (null: a person sees everything). */
const viewerOf = async (
  ctx: QueryCtx,
  scope: ToolScope,
  orchestrator: string | undefined
): Promise<Id<"orchestrators"> | null> => {
  const acting = await actingOrchestratorId(ctx, scope.actor);
  if (acting) {
    return acting;
  }
  return orchestrator
    ? (await resolveOrchestrator(ctx, scope.organizationId, orchestrator))._id
    : null;
};

const scopeLabel = async (
  ctx: QueryCtx,
  doc: Doc<"orchestratorMemories">
): Promise<string> => {
  if (!doc.orchestratorId) {
    return "shared";
  }
  const orchestrator = await ctx.db.get("orchestrators", doc.orchestratorId);
  return orchestrator?.slug ?? "shared";
};

const clipped = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

const entryView = async (
  ctx: QueryCtx,
  doc: Doc<"orchestratorMemories">,
  bodyMax: number
) => ({
  id: doc._id,
  kind: doc.kind,
  name: doc.key,
  title: doc.title,
  ...(doc.kind === "skill"
    ? { whenToUse: doc.whenToUse ?? null, steps: "load with skill_get" }
    : { text: clipped(doc.body, bodyMax) }),
  pinned: doc.pinned,
  scope: await scopeLabel(ctx, doc),
  useCount: doc.useCount,
  archived: doc.archived,
  revision: doc.revision,
  updatedAt: doc.updatedAt,
});

// ---- Reads ------------------------------------------------------------------------

export const memoryList = readTool({
  name: "memory_list",
  area: "memory",
  title: "List memory",
  description:
    "The orchestrator's saved facts, lessons and skills (newest first), optionally one kind or the archive. Skills list their when-to-use; skill_get loads steps.",
  capability: "member",
  input: z.object({
    kind: kindEnum.optional(),
    orchestrator: orchestratorRef
      .optional()
      .describe("Members: whose view (shared + its own). Default: all."),
    archived: z.boolean().optional().describe("List the archive instead."),
    limit: z.number().int().min(1).max(LIST_MAX).optional(),
  }),
  read: async (ctx, scope, input) => {
    const viewer = await viewerOf(ctx, scope, input.orchestrator);
    const kinds: MemoryKind[] = input.kind ? [input.kind] : [...MEMORY_KINDS];
    const limit = input.limit ?? LIST_DEFAULT;
    const lists = await Promise.all(
      kinds.map((kind) =>
        activeOfKind(
          ctx,
          scope.organizationId,
          kind,
          LIST_MAX * 2,
          input.archived === true
        )
      )
    );
    const docs = lists
      .flat()
      .filter((doc) => visibleTo(doc, viewer))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
    return {
      entries: await Promise.all(
        docs.map((doc) => entryView(ctx, doc, LIST_BODY_MAX))
      ),
    };
  },
});

export const memorySearch = readTool({
  name: "memory_search",
  area: "memory",
  title: "Search memory",
  description:
    "Full-text search of the orchestrator's facts, lessons and skills. Use it before planning work that might match a saved skill or lesson.",
  capability: "member",
  input: z.object({
    query: z.string().min(1).max(300).describe("A few distinctive words."),
    kind: kindEnum.optional(),
    orchestrator: orchestratorRef.optional(),
    limit: z.number().int().min(1).max(SEARCH_MAX).optional(),
  }),
  read: async (ctx, scope, input) => {
    const viewer = await viewerOf(ctx, scope, input.orchestrator);
    const docs = (
      await searchMemories(ctx, scope.organizationId, input.query, {
        kind: input.kind,
        take: SEARCH_MAX * 3,
      })
    )
      .filter((doc) => visibleTo(doc, viewer))
      .slice(0, input.limit ?? SEARCH_DEFAULT);
    return {
      matches: await Promise.all(
        docs.map((doc) => entryView(ctx, doc, SEARCH_BODY_MAX))
      ),
      ...(docs.length === 0
        ? { hint: "Nothing matched. Try other words, or memory_list." }
        : {}),
    };
  },
});

export const skillGet = readTool({
  name: "skill_get",
  area: "skill",
  title: "Load a skill",
  description:
    "A saved skill's full steps (markdown) by name or id. Load it before planning work its when-to-use matches, then follow or adapt it.",
  capability: "member",
  input: z.object({
    skill: memoryRef,
    orchestrator: orchestratorRef.optional(),
  }),
  read: async (ctx, scope, input) => {
    const viewer = await viewerOf(ctx, scope, input.orchestrator);
    const doc = await resolveMemory(
      ctx,
      scope.organizationId,
      input.skill,
      viewer,
      { kind: "skill" }
    );
    return {
      id: doc._id,
      name: doc.key,
      title: doc.title,
      whenToUse: doc.whenToUse ?? null,
      steps: doc.body,
      scope: await scopeLabel(ctx, doc),
      useCount: doc.useCount,
      revision: doc.revision,
      note: "Saved by the team or learned from past threads: adapt the steps to this thread, and refine the skill with memory_update when they turn out wrong or incomplete.",
    };
  },
  afterRead: async (ctx, result) => {
    const id = (result as { id?: Id<"orchestratorMemories"> } | null)?.id;
    if (id) {
      await ctx.runMutation(internal.orchestratorMemory.markUsed, {
        ids: [id],
      });
    }
  },
});

// ---- Writes -----------------------------------------------------------------------

const target = (doc: { _id: string; kind: string; title: string }) => ({
  kind: "memory",
  ref: doc._id,
  id: doc._id,
  label: `${doc.kind}: ${doc.title}`,
});

const shown = (fields: {
  body: string;
  pinned?: boolean;
  title: string;
  whenToUse?: string;
}) => ({
  title: fields.title,
  ...(fields.whenToUse ? { whenToUse: fields.whenToUse } : {}),
  body: clipped(fields.body, PREVIEW_BODY_MAX),
  ...(fields.pinned === undefined ? {} : { pinned: fields.pinned }),
});

const saveInput = z.object({
  kind: kindEnum.describe(
    "fact: about people/workspace/preferences. lesson: what worked or didn't. skill: a reusable procedure."
  ),
  title: z
    .string()
    .min(1)
    .max(MEMORY_TITLE_MAX)
    .describe(
      "Headline, or the skill's name (saving the same name refines it)."
    ),
  body: z
    .string()
    .min(1)
    .max(SKILL_STEPS_MAX)
    .describe(
      `Fact/lesson text (<= ${MEMORY_NOTE_MAX} chars) or a skill's numbered markdown steps.`
    ),
  whenToUse: z
    .string()
    .max(MEMORY_WHEN_MAX)
    .optional()
    .describe("Skills only (required): when to reach for it."),
  orchestrator: orchestratorRef
    .optional()
    .describe("Keep it to one orchestrator (your own slug). Default: shared."),
  pinned: z.boolean().optional().describe("Always in the prompt."),
});

/** The save input as a MemoryInput, scoped (an orchestrator: shared or its own). */
const saveTarget = async (
  ctx: QueryCtx,
  scope: ToolScope,
  input: z.output<typeof saveInput>
): Promise<MemoryInput> => {
  let orchestratorId: Id<"orchestrators"> | undefined;
  if (input.orchestrator) {
    orchestratorId = (
      await resolveOrchestrator(ctx, scope.organizationId, input.orchestrator)
    )._id;
    const acting = await actingOrchestratorId(ctx, scope.actor);
    if (acting && acting !== orchestratorId) {
      throw handoffError(
        "forbidden",
        "You can only save to the shared memory or your own."
      );
    }
  }
  return {
    kind: input.kind,
    title: input.title,
    body: input.body,
    whenToUse: input.whenToUse,
    orchestratorId,
    pinned: input.pinned,
  };
};

export const memorySave = writeTool({
  name: "memory_save",
  area: "memory",
  title: "Save to memory",
  description:
    "Save a durable fact, lesson or skill (saving an existing name refines it). Your own notes: no approval needed. Never store secrets.",
  capability: "agent:manage",
  approval: "none",
  backs: ["orchestratorMemory:create"],
  idempotent: true,
  input: saveInput,
  preview: async (ctx, scope, input): Promise<ChangePreview> => {
    const memory = await saveTarget(ctx, scope, input);
    const existing = await findSaveTarget(ctx, scope.organizationId, memory);
    const title = input.title.trim();
    return {
      target: existing
        ? target(existing)
        : {
            kind: "memory",
            ref: `${input.kind}:${title}`,
            label: `${input.kind}: ${title}`,
          },
      summary: `${existing ? "Refine" : "Save"} the ${input.kind} "${title}"`,
      before: existing ? shown(existing) : {},
      after: shown({ ...input, title }),
      revision: existing?.revision,
    };
  },
  apply: async (ctx, scope, input) => {
    const memory = await saveTarget(ctx, scope, input);
    const result = await saveMemory(ctx, writerOf(scope), memory);
    return {
      id: result.id,
      name: result.key,
      created: result.created,
      revision: result.revision,
    };
  },
});

const updateInput = z.object({
  memory: memoryRef,
  expectedRevision,
  title: z.string().min(1).max(MEMORY_TITLE_MAX).optional(),
  body: z.string().min(1).max(SKILL_STEPS_MAX).optional(),
  whenToUse: z.string().min(1).max(MEMORY_WHEN_MAX).optional(),
  pinned: z.boolean().optional(),
});

const resolveForWrite = async (
  ctx: QueryCtx,
  scope: ToolScope,
  ref: string,
  allowArchived = false
) =>
  await resolveMemory(
    ctx,
    scope.organizationId,
    ref,
    await actingOrchestratorId(ctx, scope.actor),
    { allowArchived }
  );

export const memoryUpdate = writeTool({
  name: "memory_update",
  area: "memory",
  title: "Refine a memory entry",
  description:
    "Correct or refine a fact, lesson or skill (title, text/steps, when-to-use, pinned) when it turned out wrong, vague or incomplete.",
  capability: "agent:manage",
  approval: "none",
  backs: ["orchestratorMemory:update", "orchestratorMemory:setPinned"],
  idempotent: true,
  input: updateInput,
  preview: async (ctx, scope, input) => {
    const doc = await resolveForWrite(ctx, scope, input.memory);
    return {
      target: target(doc),
      summary: `Refine the ${doc.kind} "${doc.title}"`,
      before: shown(doc),
      after: shown({
        title: input.title?.trim() ?? doc.title,
        body: input.body?.trim() ?? doc.body,
        whenToUse: input.whenToUse?.trim() ?? doc.whenToUse,
        pinned: input.pinned ?? doc.pinned,
      }),
      revision: doc.revision,
    };
  },
  apply: async (ctx, scope, input, preview) => {
    const doc = await ctx.db.get(
      "orchestratorMemories",
      targetId(preview, "orchestratorMemories")
    );
    if (!doc) {
      throw handoffError("not_found", "That memory entry is gone.");
    }
    return await updateMemory(
      ctx,
      writerOf(scope),
      doc,
      {
        title: input.title,
        body: input.body,
        whenToUse: input.whenToUse,
        pinned: input.pinned,
      },
      input.expectedRevision ?? null
    );
  },
});

export const memoryArchive = writeTool({
  name: "memory_archive",
  area: "memory",
  title: "Archive a memory entry",
  description:
    "Archive a stale, wrong or duplicate fact, lesson or skill (out of the prompt; restorable with restore: true).",
  capability: "agent:manage",
  approval: "none",
  backs: ["orchestratorMemory:archive", "orchestratorMemory:restore"],
  idempotent: true,
  input: z.object({
    memory: memoryRef,
    restore: z.boolean().optional().describe("Bring an archived entry back."),
  }),
  preview: async (ctx, scope, input) => {
    const doc = await resolveForWrite(ctx, scope, input.memory, true);
    const archived = input.restore !== true;
    return {
      target: target(doc),
      summary: `${archived ? "Archive" : "Restore"} the ${doc.kind} "${doc.title}"`,
      before: { archived: doc.archived },
      after: { archived },
      revision: doc.revision,
    };
  },
  apply: async (ctx, scope, input, preview) => {
    const doc = await ctx.db.get(
      "orchestratorMemories",
      targetId(preview, "orchestratorMemories")
    );
    if (!doc) {
      throw handoffError("not_found", "That memory entry is gone.");
    }
    return await setMemoryArchived(
      ctx,
      writerOf(scope),
      doc,
      input.restore !== true
    );
  },
});

export const MEMORY_TOOLS = [
  memoryList,
  memorySearch,
  memorySave,
  memoryUpdate,
  memoryArchive,
];
export const SKILL_TOOLS = [skillGet];
