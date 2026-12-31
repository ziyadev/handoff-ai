import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { internalQuery } from "./_generated/server";
import { appOfContent, isAppKind } from "./appContent";
import { isLive } from "./appLifecycleModel";
import { collectionRecords, latestContent, rowsCsv } from "./artifacts";
import type { MentionInput, MentionRef, ResolvedMention } from "./mentionModel";
import {
  MENTION_SAMPLE_ROWS,
  mentionsInBody,
  mentionsPromptText,
} from "./mentionModel";
import { threadError } from "./threadModel";

// Mentions on messages (mentionModel.ts): checked when a person sends them
// (checkMentions: each one is the sender's workspace's own, live app), and
// resolved when an agent's turn starts (forActivities: what each app is
// right now, or that it was deleted since), for the turn prompt.

/** An app the workspace has and people can still see; null otherwise. */
const workspaceApp = async (
  ctx: QueryCtx,
  organizationId: string,
  rawId: string
): Promise<Doc<"artifacts"> | null> => {
  const id = ctx.db.normalizeId("artifacts", rawId);
  const artifact = id ? await ctx.db.get("artifacts", id) : null;
  const usable =
    artifact !== null &&
    artifact.organizationId === organizationId &&
    isAppKind(artifact.kind) &&
    isLive(artifact);
  return usable ? artifact : null;
};

/**
 * The mentions a person's message stores: those whose `@handle` is in the
 * text, each an app of the sender's own workspace that still exists, with
 * its name now. Refuses the message otherwise, so nothing reaches an agent
 * for an app the sender can't see.
 */
export const checkMentions = async (
  ctx: QueryCtx,
  organizationId: string,
  body: string,
  inputs: readonly MentionInput[] | undefined
): Promise<MentionRef[]> => {
  if (!inputs || inputs.length === 0) {
    return [];
  }
  let kept: MentionInput[];
  try {
    kept = mentionsInBody(body, inputs);
  } catch (error) {
    throw threadError(
      "invalid",
      error instanceof Error ? error.message : String(error)
    );
  }
  const refs: MentionRef[] = [];
  for (const input of kept) {
    // biome-ignore lint/performance/noAwaitInLoops: at most MENTIONS_MAX reads.
    const app = await workspaceApp(ctx, organizationId, input.id);
    if (!app) {
      throw threadError(
        "not_found",
        `@${input.handle} isn't one of your apps any more. Remove it and mention the app again.`
      );
    }
    refs.push({
      type: "app",
      id: app._id,
      handle: input.handle,
      label: app.title,
    });
  }
  return refs;
};

/** `{ mentions }` for a message row, or nothing when it mentions nothing. */
export const mentionsPart = (
  refs: readonly MentionRef[]
): { mentions?: MentionRef[] } =>
  refs.length > 0 ? { mentions: [...refs] } : {};

/** A few newest records of a collection (from the app it links to, if any), as CSV. */
const sampleOf = async (
  ctx: QueryCtx,
  home: Doc<"artifacts">,
  collection: string,
  fields: Parameters<typeof rowsCsv>[0]
): Promise<string | null> => {
  const rows = await collectionRecords(
    ctx,
    home._id,
    collection,
    MENTION_SAMPLE_ROWS
  );
  return rows.length > 0 ? rowsCsv(fields, rows.reverse(), true) : null;
};

/** One app as it is now, for the turn prompt. */
const resolveApp = async (
  ctx: QueryCtx,
  artifact: Doc<"artifacts">,
  handle: string
): Promise<ResolvedMention> => {
  const base = {
    status: "app" as const,
    handle,
    id: artifact._id,
    title: artifact.title,
    archived: artifact.archivedAt !== undefined,
    records: artifact.rowCount ?? 0,
  };
  let read: ReturnType<typeof appOfContent>;
  try {
    read = appOfContent(await latestContent(ctx, artifact), artifact.title);
  } catch (error) {
    read = {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  if (!read.ok) {
    return { ...base, app: null, error: read.error, samples: {}, links: {} };
  }
  const samples: Record<string, string> = {};
  const links: Record<string, { app: string; title: string | null }> = {};
  for (const [name, item] of Object.entries(read.app.collections ?? {})) {
    let home: Doc<"artifacts"> | null = artifact;
    let homeCollection = name;
    if (item.link) {
      // biome-ignore lint/performance/noAwaitInLoops: a few collections per app.
      home = await workspaceApp(ctx, artifact.organizationId, item.link.app);
      homeCollection = item.link.collection;
      links[name] = { app: item.link.app, title: home?.title ?? null };
    }
    const sample = home
      ? await sampleOf(ctx, home, homeCollection, item.fields)
      : null;
    if (sample) {
      samples[name] = sample;
    }
  }
  return { ...base, app: read.app, samples, links };
};

/**
 * Each mention as it is now: the app's current details, or deleted (gone,
 * being deleted, or no longer in this thread's workspace). Once per app.
 */
export const resolveMentions = async (
  ctx: QueryCtx,
  thread: Pick<Doc<"threads">, "organizationId">,
  refs: readonly MentionRef[]
): Promise<ResolvedMention[]> => {
  const seen = new Set<string>();
  const resolved: ResolvedMention[] = [];
  for (const ref of refs) {
    if (seen.has(ref.id)) {
      continue;
    }
    seen.add(ref.id);
    // biome-ignore lint/performance/noAwaitInLoops: bounded (MENTIONS_MAX per message).
    const app = await workspaceApp(ctx, thread.organizationId, ref.id);
    resolved.push(
      app
        ? await resolveApp(ctx, app, ref.handle)
        : {
            status: "deleted",
            handle: ref.handle,
            id: ref.id,
            label: ref.label,
          }
    );
  }
  return resolved;
};

/** The mentions on the messages behind a turn's events (this thread's only), in order. */
const mentionsOn = async (
  ctx: QueryCtx,
  threadId: Id<"threads">,
  activityIds: readonly string[]
): Promise<MentionRef[]> => {
  const refs: MentionRef[] = [];
  for (const raw of activityIds) {
    const id = ctx.db.normalizeId("threadActivities", raw);
    // biome-ignore lint/performance/noAwaitInLoops: a turn's few messages.
    const row = id ? await ctx.db.get("threadActivities", id) : null;
    if (row?.threadId === threadId && row.type === "message") {
      refs.push(...(row.mentions ?? []));
    }
  }
  return refs;
};

/**
 * The turn prompt's "Apps the person @mentioned" section for the messages
 * that woke it ("" when they mention nothing).
 */
export const forActivities = internalQuery({
  args: { threadId: v.id("threads"), activityIds: v.array(v.string()) },
  returns: v.string(),
  handler: async (ctx, { threadId, activityIds }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return "";
    }
    const refs = await mentionsOn(ctx, threadId, activityIds);
    return mentionsPromptText(await resolveMentions(ctx, thread, refs));
  },
});

/** Whether a message behind an event carries mentions (orchestratorRuntime.ts). */
export const hasMentions = (
  activity: Doc<"threadActivities"> | null
): boolean =>
  activity?.type === "message" && (activity.mentions?.length ?? 0) > 0;
