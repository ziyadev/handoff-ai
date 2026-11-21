import { z } from "zod";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { threadKey } from "../threadModel";
import { threadRoleOverrides } from "../threadRoleOverrides";
import type { ThreadAuthor } from "../threads";
import { createManualThread, moveThreadStatus } from "../threads";
import { handoffError } from "./actor";
import { readTool, writeTool } from "./define";
import { resolveRepository, resolveThread } from "./refs";
import { repoRef, threadRef, threadStatusEnum, untrusted } from "./schemas";
import type { ToolScope } from "./types";

// Threads (units of work, HND-<n>). Reads return compact summaries; message
// text written by people or agents is returned under `untrusted`.

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const MAX_AGENTS = 20;
const MAX_LINKS = 10;
const BRIEF_PREVIEW = 200;

const threadRow = (thread: Doc<"threads">) => ({
  key: threadKey(thread.number),
  title: thread.title,
  status: thread.status,
  attention: thread.attention,
  repo: thread.repoFullName ?? null,
  costUsd: thread.costUsd,
  budgetLimitUsd: thread.budgetLimitUsd,
  updatedAt: thread.updatedAt,
  ...untrusted({ lastUpdate: thread.lastUpdate?.text ?? null }),
});

export const threadsList = readTool({
  name: "threads_list",
  area: "threads",
  title: "List threads",
  description:
    "Threads most recently updated first: key, title, status, attention, repository, cost and the last update.",
  capability: "member",
  input: z.object({
    status: threadStatusEnum.optional(),
    limit: z.number().int().min(1).max(MAX_LIMIT).optional(),
  }),
  read: async (ctx, scope, input) => {
    const { organizationId } = scope;
    const limit = input.limit ?? DEFAULT_LIMIT;
    const { status } = input;
    const rows = status
      ? await ctx.db
          .query("threads")
          .withIndex("by_organizationId_and_status_and_updatedAt", (q) =>
            q.eq("organizationId", organizationId).eq("status", status)
          )
          .order("desc")
          .take(limit)
      : await ctx.db
          .query("threads")
          .withIndex("by_organizationId_and_updatedAt", (q) =>
            q.eq("organizationId", organizationId)
          )
          .order("desc")
          .take(limit);
    return { threads: rows.map(threadRow) };
  },
});

const roleSlugsFor = async (
  ctx: QueryCtx,
  overrides: readonly Doc<"threadRoleOverrides">[]
) =>
  await Promise.all(
    overrides.map(async (row) => ({
      role: (await ctx.db.get("agentRoles", row.roleId))?.slug ?? null,
      harness: row.harnessId,
      model: row.modelId,
    }))
  );

export const threadsGet = readTool({
  name: "threads_get",
  area: "threads",
  title: "Get a thread",
  description:
    "One thread: status, agents and what they're doing, PR and links, cost, last update and per-thread role overrides.",
  capability: "member",
  input: z.object({ thread: threadRef }),
  read: async (ctx, scope, input) => {
    const thread = await resolveThread(ctx, scope.organizationId, input.thread);
    const [agents, links, overrides] = await Promise.all([
      ctx.db
        .query("threadAgents")
        .withIndex("by_threadId_and_key", (q) => q.eq("threadId", thread._id))
        .take(MAX_AGENTS),
      ctx.db
        .query("threadLinks")
        .withIndex("by_threadId_and_at", (q) => q.eq("threadId", thread._id))
        .order("desc")
        .take(MAX_LINKS),
      threadRoleOverrides(ctx, thread._id),
    ]);
    return {
      ...threadRow(thread),
      source: thread.source.label,
      agents: agents.map((agent) => ({
        key: agent.key,
        kind: agent.kind,
        status: agent.status,
        harness: agent.harnessId ?? null,
        model: agent.modelId,
        costUsd: agent.costUsd,
        activity: agent.activity ?? null,
      })),
      links: links
        .filter((link) => link.removedAt === undefined)
        .map((link) => ({
          kind: link.kind,
          ref: link.ref,
          url: link.url,
          state: link.state ?? null,
        })),
      roleOverrides: await roleSlugsFor(ctx, overrides),
    };
  },
});

/** Who the timeline names for an agent's write; members are looked up. */
const authorFor = (scope: ToolScope): ThreadAuthor | undefined =>
  scope.actor.kind === "user"
    ? undefined
    : { key: scope.authorKey, name: scope.authorName };

const threadActor = (scope: ToolScope) => ({
  organizationId: scope.organizationId,
  userId: scope.userId,
});

const createInput = z.object({
  title: z.string().min(1).max(200),
  brief: z.string().max(4000).optional().describe("What needs doing."),
  repo: repoRef.optional(),
});

export const threadsCreate = writeTool({
  name: "threads_create",
  area: "threads",
  title: "Start a thread",
  description:
    "Start a new thread with a title, a brief and optionally a repository; the lead orchestrator picks it up.",
  capability: "thread:create",
  backs: ["threads:create"],
  input: createInput,
  preview: async (ctx, scope, input) => {
    const repo = input.repo
      ? await resolveRepository(ctx, scope.organizationId, input.repo)
      : null;
    return {
      target: { kind: "thread", ref: "new", label: input.title },
      summary: `Start the thread "${input.title}"${repo ? ` on ${repo.fullName}` : ""}`,
      before: {},
      after: {
        title: input.title,
        brief: (input.brief ?? "").slice(0, BRIEF_PREVIEW),
        repo: repo?.fullName ?? null,
      },
    };
  },
  apply: async (ctx, scope, input) => {
    const repo = input.repo
      ? await resolveRepository(ctx, scope.organizationId, input.repo)
      : null;
    const created = await createManualThread(
      ctx,
      threadActor(scope),
      {
        title: input.title,
        brief: input.brief ?? "",
        repositoryId: repo?._id,
      },
      authorFor(scope)
    );
    return { thread: created.key };
  },
});

const statusInput = z.object({ thread: threadRef, status: threadStatusEnum });

const otherThread = async (
  ctx: QueryCtx,
  scope: ToolScope,
  ref: string
): Promise<Doc<"threads">> => {
  const thread = await resolveThread(ctx, scope.organizationId, ref);
  if (scope.actor.kind !== "user" && scope.actor.threadId === thread._id) {
    throw handoffError(
      "invalid",
      "This is your own thread: use set_status instead."
    );
  }
  return thread;
};

export const threadsSetStatus = writeTool({
  name: "threads_set_status",
  area: "threads",
  title: "Move a thread to another status",
  description:
    "Move another thread to backlog, todo, progress, review, done, failed or cancelled (its orchestrator is told).",
  capability: "thread:create",
  backs: ["threads:setStatus"],
  idempotent: true,
  input: statusInput,
  preview: async (ctx, scope, input) => {
    const thread = await otherThread(ctx, scope, input.thread);
    const key = threadKey(thread.number);
    return {
      target: { kind: "thread", ref: key, label: thread.title },
      summary: `Move ${key} to ${input.status}`,
      before: { status: thread.status },
      after: { status: input.status },
    };
  },
  apply: async (ctx, scope, input) => {
    const thread = await otherThread(ctx, scope, input.thread);
    const changed = await moveThreadStatus(
      ctx,
      threadActor(scope),
      thread,
      input.status,
      authorFor(scope)
    );
    return { thread: threadKey(thread.number), changed };
  },
});

export const THREAD_TOOLS = [
  threadsList,
  threadsGet,
  threadsCreate,
  threadsSetStatus,
];
