import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  env,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import {
  appOfContent,
  asStoredContent,
  isAppKind,
  storedApp,
} from "./appContent";
import { fileListText } from "./appFiles";
import { bindingErrors } from "./appIntegrationChecks";
import { isListed, isLive } from "./appLifecycleModel";
import { collectionOf, DEFAULT_COLLECTION } from "./appModel";
import type { StartRecords } from "./appStartRecords";
import {
  parseStartRecords,
  startRecordCount,
  startRowValues,
} from "./appStartRecords";
import type {
  AppCard,
  ArtifactContent,
  ArtifactField,
  ChecklistStep,
  RowValues,
} from "./artifactModel";
import {
  AGENT_ROWS_MAX,
  ARTIFACT_KIND_LABELS,
  ArtifactInputError,
  appCardValidator,
  artifactContentValidator,
  artifactFieldValidator,
  artifactKindValidator,
  cellText,
  cellValueValidator,
  checkContent,
  checkRowValues,
  checkTableRows,
  checkTitle,
  contentPaths,
  contentText,
  entryCells,
  normalizeFields,
  rowAddedActionValidator,
  rowValuesValidator,
  toCsv,
  totalsOf,
  VERSION_NOTE_MAX,
} from "./artifactModel";
import { wrongShellReason } from "./computerCommandModel";
import { queueMessageParts } from "./messageParts";
import { wakeOrchestrator } from "./orchestratorWake";
import { businessManager } from "./orgChartModel";
import { presentedFileUrl, signFilePath } from "./presentedFiles";
import { emitArtifactRowAdded } from "./routineEvents";
import { threadReader } from "./threadAccess";
import { leadKey, threadAgents } from "./threadCore";
import { agentDisplayName, isChatThread, threadKey } from "./threadModel";
import type {
  BlockAction,
  BlockActionInput,
  UiBlock,
  UiBlockInput,
} from "./uiBlockModel";
import { confirmFor, parseUiBlocks, withRisk } from "./uiBlockModel";

// Artifacts (artifactModel.ts): agents make them with create_artifact and
// change them with update_artifact (each change a new version), people see
// them beside the chat (the web app's artifact panel), under Results, and
// forms under Apps, where they fill in one entry at a time. Agents read
// them back with read_artifact and a form's entries with
// query_artifact_rows. An entry added can wake the agent that made the form
// (`onRowAdded: "tell_agent"`) and always emits `artifact.row_added`, which
// starts "When a form gets a new entry" routines (routineEvents.ts).

const LIST_MAX = 100;
const THREAD_LIST_MAX = 50;
const VERSIONS_LISTED = 50;
const EDIT_COALESCE_MS = 10 * 60 * 1000;
const USER_PREFIX = "user:";

/** Who an agent tool call acts as: its thread and (absent = the lead) its key. */
export const agentActorValidator = v.object({
  threadId: v.id("threads"),
  authorKey: v.optional(v.string()),
});
interface AgentActor {
  authorKey?: string;
  threadId: Id<"threads">;
}

export const refuse = (message: string): never => {
  throw new ConvexError({ code: "invalid", message });
};

/** Runs a model check; its message becomes the error the caller sees. */
export const validInput = <T>(run: () => T): T => {
  try {
    return run();
  } catch (error) {
    if (error instanceof ArtifactInputError) {
      return refuse(error.message);
    }
    throw error;
  }
};

export const loadThread = async (
  ctx: QueryCtx | MutationCtx,
  threadId: Id<"threads">
): Promise<Doc<"threads">> =>
  (await ctx.db.get("threads", threadId)) ?? refuse("The thread is gone.");

export const authorOf = async (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">,
  actor: AgentActor
): Promise<string> => actor.authorKey ?? (await leadKey(ctx, thread));

/** An artifact an agent of `thread` may read or change: same workspace. */
export const agentArtifact = async (
  ctx: QueryCtx | MutationCtx,
  thread: Doc<"threads">,
  rawId: string
): Promise<Doc<"artifacts">> => {
  const id = ctx.db.normalizeId("artifacts", rawId);
  const artifact = id ? await ctx.db.get("artifacts", id) : null;
  if (!artifact || artifact.organizationId !== thread.organizationId) {
    return refuse(
      `No artifact "${rawId}". read_artifact with no id lists them.`
    );
  }
  if (!isLive(artifact)) {
    return refuse(
      `"${artifact.title}" was deleted by a person; it can't be read or changed.`
    );
  }
  return artifact;
};

const versionOf = async (
  ctx: QueryCtx | MutationCtx,
  artifactId: Id<"artifacts">,
  version: number
) =>
  await ctx.db
    .query("artifactVersions")
    .withIndex("by_artifactId_and_version", (q) =>
      q.eq("artifactId", artifactId).eq("version", version)
    )
    .unique();

export const latestContent = async (
  ctx: QueryCtx | MutationCtx,
  artifact: Doc<"artifacts">
): Promise<ArtifactContent> => {
  const row = await versionOf(ctx, artifact._id, artifact.latestVersion);
  return row?.content ?? refuse("That artifact has no content yet.");
};

export const refOf = (
  artifact: Doc<"artifacts">,
  content: ArtifactContent
) => ({
  artifactId: artifact._id,
  title: artifact.title,
  kind: artifact.kind,
  version: artifact.latestVersion,
  ...(content.kind === "document" && content.summary
    ? { summary: content.summary }
    : {}),
});

const noteFor = (verb: string, artifact: Doc<"artifacts">) =>
  `${verb} the ${ARTIFACT_KIND_LABELS[artifact.kind].toLowerCase()} "${artifact.title}" (id ${artifact._id}, version ${artifact.latestVersion}). People open it from the chip on your message.`;

// ---- Agents: create, update, read -------------------------------------------------------

/** What createArtifact makes an artifact from. */
export interface NewArtifact {
  /** Agent key, or `user:<id>` (a person who picked a template). */
  author: string;
  content: ArtifactContent;
  /** A version note (absent: none). */
  note?: string;
  onRowAdded?: Doc<"artifacts">["onRowAdded"];
  /** Apps: records to start with, by collection (create_app's `records`). */
  records?: StartRecords;
  /** The starting records are samples: Clear sample records removes them. */
  sample?: boolean;
  thread: Doc<"threads">;
  title: string;
  /** The day relative dates in `records` count from (YYYY-MM-DD). */
  today?: string;
}

/**
 * Makes an artifact (and an app's starting records): the one create path,
 * for create_artifact, create_app and a template picked under Apps.
 */
export const createArtifact = async (
  ctx: MutationCtx,
  input: NewArtifact
): Promise<{ artifact: Doc<"artifacts">; content: ArtifactContent }> => {
  const { thread } = input;
  const title = validInput(() => checkTitle(input.title));
  const stored = await withLinkedFields(
    ctx,
    thread.organizationId,
    validInput(() => asStoredContent(checkContent(input.content), title))
  );
  const { content } = stored;
  const records = input.records ?? {};
  if (content.kind !== "app" && startRecordCount(records) > 0) {
    return refuse("Only an app starts with records.");
  }
  const now = Date.now();
  const artifactId = await ctx.db.insert("artifacts", {
    organizationId: thread.organizationId,
    threadId: thread._id,
    title,
    kind: content.kind,
    createdBy: input.author,
    createdAt: now,
    updatedAt: now,
    latestVersion: 1,
    ...(content.kind === "app"
      ? {
          onRowAdded: input.onRowAdded ?? "nothing",
          rowCount: 0,
          ...(stored.card ? { app: stored.card } : {}),
        }
      : {}),
    ...(content.kind === "checklist" ? { checked: [] } : {}),
  });
  await ctx.db.insert("artifactVersions", {
    artifactId,
    organizationId: thread.organizationId,
    version: 1,
    content,
    authorKey: input.author,
    ...(input.note ? { note: input.note } : {}),
    createdAt: now,
  });
  const today = input.today ?? new Date(now).toISOString().slice(0, 10);
  const added: Id<"artifactRows">[] = [];
  for (const [collection, rows] of Object.entries(records)) {
    for (const values of rows) {
      // biome-ignore lint/performance/noAwaitInLoops: each insert checks its values and recounts the app.
      const fresh = (await ctx.db.get(
        "artifacts",
        artifactId
      )) as Doc<"artifacts">;
      added.push(
        await insertRecord(ctx, {
          artifact: fresh,
          collection,
          createdBy: input.author,
          values: startRowValues(values, today),
        })
      );
    }
  }
  if (input.sample && added.length > 0) {
    await ctx.db.patch("artifacts", artifactId, { sampleRows: added });
  }
  const artifact = (await ctx.db.get(
    "artifacts",
    artifactId
  )) as Doc<"artifacts">;
  return { artifact, content };
};

export const createForAgent = internalMutation({
  args: {
    actor: agentActorValidator,
    title: v.string(),
    content: artifactContentValidator,
    onRowAdded: v.optional(rowAddedActionValidator),
    /** Apps: starting records by collection, as JSON (create_app's `records`). */
    records: v.optional(v.string()),
    /** The agent already posted its message this turn: add the chip to it. */
    afterPost: v.optional(v.boolean()),
  },
  returns: v.object({
    artifactId: v.id("artifacts"),
    title: v.string(),
    note: v.string(),
  }),
  handler: async (ctx, args) => {
    const thread = await loadThread(ctx, args.actor.threadId);
    const author = await authorOf(ctx, thread, args.actor);
    const records =
      args.records === undefined
        ? undefined
        : validInput(() => parseStartRecords(args.records as string));
    const { artifact, content } = await createArtifact(ctx, {
      thread,
      author,
      title: args.title,
      content: args.content,
      ...(args.onRowAdded ? { onRowAdded: args.onRowAdded } : {}),
      ...(records ? { records } : {}),
    });
    await queueMessageParts(ctx, {
      threadId: thread._id,
      authorKey: author,
      afterPost: args.afterPost,
      parts: { artifacts: [refOf(artifact, content)] },
    });
    const rows = startRecordCount(records);
    const note = noteFor("Made", artifact);
    return {
      artifactId: artifact._id,
      title: artifact.title,
      note: rows > 0 ? `${note} It starts with ${rows} record(s).` : note,
    };
  },
});

const updateArgs = {
  actor: agentActorValidator,
  artifactId: v.string(),
  title: v.optional(v.string()),
  content: v.optional(artifactContentValidator),
  note: v.optional(v.string()),
  onRowAdded: v.optional(rowAddedActionValidator),
  afterPost: v.optional(v.boolean()),
};
const updateArgsValidator = v.object(updateArgs);
export type UpdateAsAgentArgs = typeof updateArgsValidator.type;
const updateResultValidator = v.object({
  artifactId: v.id("artifacts"),
  title: v.string(),
  note: v.string(),
});

export const updateForAgent = internalMutation({
  args: updateArgs,
  returns: updateResultValidator,
  handler: async (ctx, args) => await updateAsAgent(ctx, args),
});

/** A new version by an agent (update_artifact, update_app). */
export const updateAsAgent = async (
  ctx: MutationCtx,
  args: UpdateAsAgentArgs
): Promise<typeof updateResultValidator.type> => {
  {
    const thread = await loadThread(ctx, args.actor.threadId);
    const author = await authorOf(ctx, thread, args.actor);
    const artifact = await agentArtifact(ctx, thread, args.artifactId);
    const bothApps =
      args.content !== undefined &&
      isAppKind(args.content.kind) &&
      isAppKind(artifact.kind);
    if (args.content && args.content.kind !== artifact.kind && !bothApps) {
      refuse(
        `It's a ${artifact.kind}; content must be kind "${artifact.kind}". Make a new artifact for another kind.`
      );
    }
    const title =
      args.title === undefined
        ? artifact.title
        : validInput(() => checkTitle(args.title ?? ""));
    const stored = args.content
      ? await withLinkedFields(
          ctx,
          artifact.organizationId,
          validInput(() =>
            asStoredContent(
              checkContent(args.content as ArtifactContent),
              title
            )
          )
        )
      : { content: await latestContent(ctx, artifact) };
    const { content } = stored;
    const now = Date.now();
    const version = artifact.latestVersion + 1;
    await ctx.db.insert("artifactVersions", {
      artifactId: artifact._id,
      organizationId: artifact.organizationId,
      version,
      content,
      authorKey: author,
      createdAt: now,
      ...(args.note?.trim()
        ? { note: args.note.trim().slice(0, VERSION_NOTE_MAX) }
        : {}),
    });
    await ctx.db.patch("artifacts", artifact._id, {
      title,
      kind: content.kind,
      latestVersion: version,
      updatedAt: now,
      ...("card" in stored && stored.card ? { app: stored.card } : {}),
      ...(args.onRowAdded && isAppKind(artifact.kind)
        ? { onRowAdded: args.onRowAdded }
        : {}),
      // Steps that are still there keep their tick.
      ...(content.kind === "checklist"
        ? {
            checked: (artifact.checked ?? []).filter((key) =>
              content.steps.some((step) => step.key === key)
            ),
          }
        : {}),
    });
    const updated = (await ctx.db.get(
      "artifacts",
      artifact._id
    )) as Doc<"artifacts">;
    // A chip on this thread's next message; another thread's form changes quietly.
    if (artifact.threadId === thread._id) {
      await queueMessageParts(ctx, {
        threadId: thread._id,
        authorKey: author,
        afterPost: args.afterPost,
        parts: { artifacts: [refOf(updated, content)] },
      });
    }
    return {
      artifactId: artifact._id,
      title: updated.title,
      note: noteFor("Updated", updated),
    };
  }
};

const ROWS_SHOWN_IN_READ = 50;

/** A checklist for an agent: each step done or not, and how many are left. */
const checklistProgress = (
  steps: readonly ChecklistStep[],
  checked: readonly string[]
): string => {
  const done = steps.filter((step) => checked.includes(step.key)).length;
  return [
    `${done} of ${steps.length} steps done.`,
    ...steps.map(
      (step) =>
        `- [${checked.includes(step.key) ? "x" : " "}] ${step.title} [${step.key}]`
    ),
  ].join("\n");
};

const listText = (artifacts: readonly Doc<"artifacts">[]): string =>
  artifacts.length === 0
    ? "No artifacts yet. create_artifact makes one."
    : artifacts
        .map(
          (artifact) =>
            `- ${artifact.title} [${artifact._id}] ${ARTIFACT_KIND_LABELS[artifact.kind]}, version ${artifact.latestVersion}${isAppKind(artifact.kind) ? `, ${artifact.rowCount ?? 0} records` : ""}`
        )
        .join("\n");

/**
 * One collection's newest records, newest first. A form's entries saved
 * before apps have no collection: they are `entries` too.
 */
export const collectionRecords = async (
  ctx: QueryCtx | MutationCtx,
  artifactId: Id<"artifacts">,
  collection: string,
  limit: number
): Promise<Doc<"artifactRows">[]> => {
  const read = async (name: string | undefined) =>
    await ctx.db
      .query("artifactRows")
      .withIndex("by_artifactId_and_collection_and_createdAt", (q) =>
        q.eq("artifactId", artifactId).eq("collection", name)
      )
      .order("desc")
      .take(limit);
  const named = await read(collection);
  if (collection !== DEFAULT_COLLECTION) {
    return named;
  }
  const legacy = await read(undefined);
  if (legacy.length === 0) {
    return named;
  }
  return [...named, ...legacy]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, limit);
};

/** A collection's newest records, oldest first (for reading in order). */
const newestRows = async (
  ctx: QueryCtx | MutationCtx,
  artifactId: Id<"artifacts">,
  limit: number,
  collection: string = DEFAULT_COLLECTION
): Promise<Doc<"artifactRows">[]> =>
  (await collectionRecords(ctx, artifactId, collection, limit)).reverse();

/** The workspace's apps (forms included), the ones used last first. */
export const workspaceApps = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  limit: number
): Promise<Doc<"artifacts">[]> => {
  const byKind = await Promise.all(
    (["app", "form"] as const).map(
      async (kind) =>
        await ctx.db
          .query("artifacts")
          .withIndex("by_organizationId_and_kind_and_updatedAt", (q) =>
            q.eq("organizationId", organizationId).eq("kind", kind)
          )
          .order("desc")
          .take(limit)
    )
  );
  // Archived and deleted apps aren't listed (Apps › Archived lists the former).
  return byKind
    .flat()
    .filter(isListed)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit);
};

/** An app version for an agent: its definition and each collection's newest records. */
const appReadText = async (
  ctx: QueryCtx,
  artifact: Doc<"artifacts">,
  content: ArtifactContent,
  head: string
): Promise<string> => {
  const read = appOfContent(content, artifact.title);
  if (!read.ok) {
    return `${head}\n\nIts definition can't be read: ${read.error}`;
  }
  const { app } = read;
  const collections = await Promise.all(
    Object.entries(app.collections ?? {}).map(async ([name, item]) => {
      const home = await recordHome(ctx, artifact, name);
      const rows = await newestRows(
        ctx,
        home.artifact._id,
        ROWS_SHOWN_IN_READ,
        home.name
      );
      return [
        `Collection "${name}" (${item.label}): the newest ${rows.length} records.`,
        rowsCsv(item.fields, rows, true),
      ].join("\n");
    })
  );
  const files =
    app.kind === "custom"
      ? [
          `Files: ${fileListText(app)}. update_app's files edits one file at a time.`,
        ]
      : Object.entries(app.components).flatMap(([id, item]) =>
          item.type === "custom"
            ? [
                `Custom component "${id}" files: ${fileListText(item)}. update_app's files (with component "${id}") edits one file at a time.`,
              ]
            : []
        );
  return [
    `${head} A ${app.kind} app. update_app patches this definition (JSON pointers) or replaces it.`,
    ...files,
    "Definition:",
    JSON.stringify(app),
    ...collections,
    "query_artifact_rows reads more records; write_app_records adds or changes them.",
  ].join("\n");
};

export const rowsCsv = (
  fields: readonly ArtifactField[],
  rows: readonly Doc<"artifactRows">[],
  withId = false
): string =>
  toCsv(
    [
      ...(withId
        ? [{ key: "_id", label: "_id", type: "text" } as ArtifactField]
        : []),
      ...fields,
      { key: "added_at", label: "Added", type: "text" } as ArtifactField,
    ],
    rows.map((row) => [
      ...(withId ? [row._id] : []),
      ...entryCells(fields, row.values),
      new Date(row.createdAt).toISOString(),
    ])
  );

export const readForAgent = internalQuery({
  args: {
    actor: agentActorValidator,
    artifactId: v.optional(v.string()),
    version: v.optional(v.number()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const thread = await loadThread(ctx, args.actor.threadId);
    if (!args.artifactId) {
      const own = await ctx.db
        .query("artifacts")
        .withIndex("by_threadId_and_updatedAt", (q) =>
          q.eq("threadId", thread._id)
        )
        .order("desc")
        .take(THREAD_LIST_MAX)
        .then((rows) => rows.filter(isLive));
      const apps = (
        await workspaceApps(ctx, thread.organizationId, THREAD_LIST_MAX)
      ).filter((app) => app.threadId !== thread._id);
      return [
        "In this thread:",
        listText(own),
        ...(apps.length > 0 ? ["Apps in the workspace:", listText(apps)] : []),
      ].join("\n");
    }
    const artifact = await agentArtifact(ctx, thread, args.artifactId);
    const wanted = args.version ?? artifact.latestVersion;
    const row = await versionOf(ctx, artifact._id, wanted);
    if (!row) {
      return refuse(
        `No version ${wanted}; it has versions 1 to ${artifact.latestVersion}.`
      );
    }
    const head = `${artifact.title} [${artifact._id}] ${ARTIFACT_KIND_LABELS[artifact.kind]}, version ${wanted} of ${artifact.latestVersion}.`;
    if (row.content.kind === "checklist") {
      return `${head}\n\n${checklistProgress(row.content.steps, artifact.checked ?? [])}`;
    }
    if (isAppKind(row.content.kind)) {
      return await appReadText(ctx, artifact, row.content, head);
    }
    return `${head}\n\n${contentText(row.content)}`;
  },
});

const DATE_FIELD_TYPES = new Set(["date"]);

/** The rows of a form between two dates (its first date field, else when added). */
const rowsBetween = (
  fields: readonly ArtifactField[],
  rows: readonly Doc<"artifactRows">[],
  from: string | undefined,
  to: string | undefined
) => {
  const dateField = fields.find((field) => DATE_FIELD_TYPES.has(field.type));
  const dayOf = (row: Doc<"artifactRows">): string => {
    const value = dateField ? row.values[dateField.key] : null;
    return typeof value === "string"
      ? value
      : new Date(row.createdAt).toISOString().slice(0, 10);
  };
  return rows.filter((row) => {
    const day = dayOf(row);
    return (!from || day >= from) && (!to || day <= to);
  });
};

export const queryRowsForAgent = internalQuery({
  args: {
    actor: agentActorValidator,
    artifactId: v.string(),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    limit: v.optional(v.number()),
    collection: v.optional(v.string()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const thread = await loadThread(ctx, args.actor.threadId);
    const artifact = await agentArtifact(ctx, thread, args.artifactId);
    const content = await latestContent(ctx, artifact);
    if (content.kind === "table") {
      return `${artifact.title} is a table (no entries): its rows are in read_artifact.\n${toCsv(content.columns, content.rows)}`;
    }
    const read = appOfContent(content, artifact.title);
    if (!read.ok) {
      return refuse(`${artifact.title} has no rows: it's a ${artifact.kind}.`);
    }
    const found = collectionOf(read.app, args.collection);
    if (!found) {
      return refuse(
        `${artifact.title} has no collection "${args.collection ?? DEFAULT_COLLECTION}" (it has: ${Object.keys(read.app.collections ?? {}).join(", ") || "none"}).`
      );
    }
    const { fields } = found;
    const limit = Math.max(
      1,
      Math.min(args.limit ?? AGENT_ROWS_MAX, AGENT_ROWS_MAX)
    );
    // Dates filter after the read: a collection's newest few thousand rows at most.
    const home = await recordHome(ctx, artifact, found.name);
    const recent = await newestRows(ctx, home.artifact._id, 2000, home.name);
    const rows = rowsBetween(fields, recent, args.from, args.to);
    const shown = rows.slice(-limit);
    const totals = totalsOf(
      fields,
      rows.map((row) => row.values)
    );
    const totalLines = fields.flatMap((field) => {
      if (field.key in totals.sums) {
        return [
          `${field.label} total: ${cellText(field, totals.sums[field.key] ?? 0)}`,
        ];
      }
      if (field.key in totals.yes) {
        return [
          `${field.label}: ${totals.yes[field.key]} yes of ${rows.length}`,
        ];
      }
      return [];
    });
    return [
      `${artifact.title}: ${rows.length} entries${args.from || args.to ? ` from ${args.from ?? "the start"} to ${args.to ?? "today"}` : ""}${shown.length < rows.length ? ` (the newest ${shown.length} listed)` : ""}.`,
      ...totalLines,
      rowsCsv(fields, shown, true),
    ].join("\n");
  },
});

// ---- Agents: UI blocks -------------------------------------------------------------------

const askFirstOf = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  authorKey: string
): Promise<string[]> => {
  const agent = (await threadAgents(ctx, threadId)).find(
    (item) => item.key === authorKey
  );
  const role = agent?.roleId
    ? await ctx.db.get("agentRoles", agent.roleId)
    : null;
  return role?.askFirst ?? [];
};

/** An action as stored: references checked in the workspace. */
const resolveAction = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  action: BlockActionInput
): Promise<BlockAction> => {
  if (action.kind === "open_artifact") {
    const artifact = await agentArtifact(ctx, thread, action.artifactId);
    return { kind: "open_artifact", artifactId: artifact._id };
  }
  if (action.kind === "run_routine") {
    const id = ctx.db.normalizeId("routines", String(action.routineId));
    const routine = id ? await ctx.db.get("routines", id) : null;
    if (!routine || routine.organizationId !== thread.organizationId) {
      return refuse(`No routine "${action.routineId}" in this workspace.`);
    }
    return { kind: "run_routine", routineId: routine._id, name: routine.name };
  }
  if (action.kind === "create_manager") {
    const manager = await businessManager(ctx, thread.organizationId);
    if (manager) {
      return refuse(
        `This workspace already has ${manager.name} (@${manager.slug}). Don't offer another: hand the work to it.`
      );
    }
    return action;
  }
  if (action.kind === "run_on_computer") {
    const wrong = wrongShellReason(action.shell, env.HANDOFF_OS);
    if (wrong) {
      return refuse(wrong);
    }
    return withRisk(action);
  }
  return action as BlockAction;
};

const resolveBlock = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  block: UiBlockInput,
  askFirst: readonly string[]
): Promise<UiBlock> => {
  if (block.type !== "buttons") {
    return block as UiBlock;
  }
  const buttons = await Promise.all(
    block.buttons.map(async (button) => {
      const action = await resolveAction(ctx, thread, button.action);
      const confirm = confirmFor(action, askFirst);
      return {
        label: button.label,
        action,
        ...(button.style ? { style: button.style } : {}),
        ...(confirm ? { confirm } : {}),
      };
    })
  );
  return { type: "buttons", buttons };
};

export const showUiForAgent = internalMutation({
  args: {
    actor: agentActorValidator,
    /** Checked here (uiBlockModel.parseUiBlocks), whatever the caller sent. */
    blocks: v.any(),
    afterPost: v.optional(v.boolean()),
  },
  returns: v.object({ count: v.number(), note: v.string() }),
  handler: async (ctx, args) => {
    const parsed = parseUiBlocks(args.blocks);
    if (!parsed.ok) {
      return refuse(`Blocks not shown: ${parsed.error}`);
    }
    const thread = await loadThread(ctx, args.actor.threadId);
    const author = await authorOf(ctx, thread, args.actor);
    const askFirst = await askFirstOf(ctx, thread._id, author);
    const blocks = await Promise.all(
      parsed.blocks.map((block) => resolveBlock(ctx, thread, block, askFirst))
    );
    await queueMessageParts(ctx, {
      threadId: thread._id,
      authorKey: author,
      afterPost: args.afterPost,
      parts: { blocks },
    });
    return {
      count: blocks.length,
      note: `${blocks.length === 1 ? "The block shows" : `${blocks.length} blocks show`} under your message. Nothing runs until a person clicks.`,
    };
  },
});

// ---- People: reading ------------------------------------------------------------------

interface Viewer {
  organizationId: string;
  userId: string;
}

/** Whether the viewer may see a thread's artifacts: its workspace; a chat, its own person. */
const canSee = (viewer: Viewer, thread: Doc<"threads"> | null): boolean =>
  thread !== null &&
  thread.organizationId === viewer.organizationId &&
  (!isChatThread(thread) || thread.createdBy === viewer.userId);

export const viewable = async (
  ctx: QueryCtx | MutationCtx,
  artifactId: Id<"artifacts">
): Promise<{
  artifact: Doc<"artifacts">;
  thread: Doc<"threads">;
  viewer: Viewer;
} | null> => {
  const viewer = await threadReader(ctx);
  if (!viewer) {
    return null;
  }
  const artifact = await ctx.db.get("artifacts", artifactId);
  if (
    !artifact ||
    artifact.organizationId !== viewer.organizationId ||
    !isLive(artifact)
  ) {
    return null;
  }
  const thread = await ctx.db.get("threads", artifact.threadId);
  return thread && canSee(viewer, thread) ? { artifact, thread, viewer } : null;
};

export const requireViewable = async (
  ctx: MutationCtx,
  artifactId: Id<"artifacts">
) => (await viewable(ctx, artifactId)) ?? refuse("That artifact is gone.");

const summaryValidator = v.object({
  _id: v.id("artifacts"),
  title: v.string(),
  kind: artifactKindValidator,
  latestVersion: v.number(),
  updatedAt: v.number(),
  createdAt: v.number(),
  rowCount: v.optional(v.number()),
  lastRowAt: v.optional(v.number()),
  checked: v.optional(v.array(v.string())),
  app: v.optional(appCardValidator),
  createdByName: v.string(),
  thread: v.object({
    _id: v.id("threads"),
    key: v.string(),
    title: v.string(),
    chat: v.boolean(),
  }),
});

const nameOf = async (
  ctx: QueryCtx,
  threadId: Id<"threads">,
  key: string,
  viewer: Viewer
): Promise<string> => {
  if (key.startsWith(USER_PREFIX)) {
    return key === `${USER_PREFIX}${viewer.userId}` ? "You" : "A teammate";
  }
  const agent = (await threadAgents(ctx, threadId)).find(
    (item) => item.key === key
  );
  return agent ? agentDisplayName(agent.name, agent.key) : key;
};

const summarize = async (
  ctx: QueryCtx,
  artifact: Doc<"artifacts">,
  thread: Doc<"threads">,
  viewer: Viewer
) => ({
  _id: artifact._id,
  title: artifact.title,
  kind: artifact.kind,
  latestVersion: artifact.latestVersion,
  updatedAt: artifact.updatedAt,
  createdAt: artifact.createdAt,
  ...(artifact.rowCount === undefined ? {} : { rowCount: artifact.rowCount }),
  ...(artifact.lastRowAt === undefined
    ? {}
    : { lastRowAt: artifact.lastRowAt }),
  ...(artifact.checked === undefined ? {} : { checked: artifact.checked }),
  ...(artifact.app ? { app: artifact.app } : {}),
  createdByName: await nameOf(ctx, thread._id, artifact.createdBy, viewer),
  thread: {
    _id: thread._id,
    key: threadKey(thread.number),
    title: thread.title,
    chat: isChatThread(thread),
  },
});

const fileUrlsFor = async (
  paths: readonly string[]
): Promise<{ path: string; url: string }[]> => {
  const base = env.HARNESS_WORKER_URL;
  const secret = env.SERVICE_SECRET;
  if (env.HANDOFF_DESKTOP !== "1" || !(base && secret)) {
    return [];
  }
  return await Promise.all(
    [...new Set(paths)].map(async (path) => ({
      path,
      url: presentedFileUrl(base, path, await signFilePath(secret, path)),
    }))
  );
};

/** One artifact: a version's content (default the newest), its versions, file URLs. */
export const get = query({
  args: { artifactId: v.id("artifacts"), version: v.optional(v.number()) },
  returns: v.union(
    v.null(),
    v.object({
      artifact: summaryValidator.extend({
        onRowAdded: v.optional(rowAddedActionValidator),
        /** Apps from a template: how many of its sample records are left. */
        sampleRows: v.optional(v.number()),
      }),
      version: v.object({
        version: v.number(),
        content: artifactContentValidator,
        note: v.optional(v.string()),
        createdAt: v.number(),
        authorName: v.string(),
      }),
      versions: v.array(
        v.object({
          version: v.number(),
          createdAt: v.number(),
          authorName: v.string(),
          note: v.optional(v.string()),
        })
      ),
      fileUrls: v.array(v.object({ path: v.string(), url: v.string() })),
    })
  ),
  handler: async (ctx, args) => {
    const found = await viewable(ctx, args.artifactId);
    if (!found) {
      return null;
    }
    const { artifact, thread, viewer } = found;
    const wanted = args.version ?? artifact.latestVersion;
    const row =
      (await versionOf(ctx, artifact._id, wanted)) ??
      (await versionOf(ctx, artifact._id, artifact.latestVersion));
    if (!row) {
      return null;
    }
    const listed = await ctx.db
      .query("artifactVersions")
      .withIndex("by_artifactId_and_version", (q) =>
        q.eq("artifactId", artifact._id)
      )
      .order("desc")
      .take(VERSIONS_LISTED);
    const versions = await Promise.all(
      listed.map(async (item) => ({
        version: item.version,
        createdAt: item.createdAt,
        authorName: await nameOf(ctx, thread._id, item.authorKey, viewer),
        ...(item.note ? { note: item.note } : {}),
      }))
    );
    return {
      artifact: {
        ...(await summarize(ctx, artifact, thread, viewer)),
        ...(artifact.onRowAdded ? { onRowAdded: artifact.onRowAdded } : {}),
        ...(artifact.sampleRows?.length
          ? { sampleRows: artifact.sampleRows.length }
          : {}),
      },
      version: {
        version: row.version,
        content: row.content,
        ...(row.note ? { note: row.note } : {}),
        createdAt: row.createdAt,
        authorName: await nameOf(ctx, thread._id, row.authorKey, viewer),
      },
      versions,
      fileUrls: await fileUrlsFor(contentPaths(row.content)),
    };
  },
});

/** A task's or chat's artifacts, newest first. */
export const forThread = query({
  args: { threadId: v.id("threads") },
  returns: v.array(summaryValidator),
  handler: async (ctx, { threadId }) => {
    const viewer = await threadReader(ctx);
    const thread = await ctx.db.get("threads", threadId);
    if (!(viewer && canSee(viewer, thread) && thread)) {
      return [];
    }
    const rows = await ctx.db
      .query("artifacts")
      .withIndex("by_threadId_and_updatedAt", (q) => q.eq("threadId", threadId))
      .order("desc")
      .take(THREAD_LIST_MAX);
    return await Promise.all(
      rows
        .filter(isLive)
        .map((artifact) => summarize(ctx, artifact, thread, viewer))
    );
  },
});

const listFor = async (
  ctx: QueryCtx,
  viewer: Viewer,
  rows: readonly Doc<"artifacts">[],
  keep: (artifact: Doc<"artifacts">) => boolean = isListed
) => {
  const threads = new Map<Id<"threads">, Doc<"threads"> | null>();
  const views = await Promise.all(
    rows.filter(keep).map(async (artifact) => {
      if (!threads.has(artifact.threadId)) {
        threads.set(
          artifact.threadId,
          await ctx.db.get("threads", artifact.threadId)
        );
      }
      const thread = threads.get(artifact.threadId) ?? null;
      return thread && canSee(viewer, thread)
        ? await summarize(ctx, artifact, thread, viewer)
        : null;
    })
  );
  return views.filter((view) => view !== null);
};

/** Everything agents made in the workspace's tasks and your chats, newest first (Results). */
export const results = query({
  args: {},
  returns: v.array(summaryValidator),
  handler: async (ctx) => {
    const viewer = await threadReader(ctx);
    if (!viewer) {
      return [];
    }
    const rows = await ctx.db
      .query("artifacts")
      .withIndex("by_organizationId_and_updatedAt", (q) =>
        q.eq("organizationId", viewer.organizationId)
      )
      .order("desc")
      .take(LIST_MAX);
    return await listFor(ctx, viewer, rows);
  },
});

/** The workspace's apps (forms included), the ones used most recently first (Apps). */
export const apps = query({
  args: {},
  returns: v.array(summaryValidator),
  handler: async (ctx) => {
    const viewer = await threadReader(ctx);
    if (!viewer) {
      return [];
    }
    const rows = await workspaceApps(ctx, viewer.organizationId, LIST_MAX);
    return await listFor(ctx, viewer, rows);
  },
});

/** The workspace's archived apps, the last archived first (Apps › Archived). */
export const archivedApps = query({
  args: {},
  returns: v.array(summaryValidator.extend({ archivedAt: v.number() })),
  handler: async (ctx) => {
    const viewer = await threadReader(ctx);
    if (!viewer) {
      return [];
    }
    const rows = (
      await ctx.db
        .query("artifacts")
        .withIndex("by_organizationId_and_archivedAt", (q) =>
          q.eq("organizationId", viewer.organizationId).gt("archivedAt", 0)
        )
        .order("desc")
        .take(LIST_MAX)
    ).filter(isLive);
    const views = await listFor(ctx, viewer, rows, isLive);
    return views.map((view) => ({
      ...view,
      archivedAt:
        rows.find((row) => row._id === view._id)?.archivedAt ?? Date.now(),
    }));
  },
});

const rowViewValidator = v.object({
  _id: v.id("artifactRows"),
  values: rowValuesValidator,
  createdAt: v.number(),
  updatedAt: v.number(),
  byYou: v.boolean(),
});

/** A form's entries, newest first. */
export const entries = query({
  args: {
    artifactId: v.id("artifacts"),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(rowViewValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
    splitCursor: v.optional(v.union(v.string(), v.null())),
    pageStatus: v.optional(
      v.union(
        v.literal("SplitRecommended"),
        v.literal("SplitRequired"),
        v.null()
      )
    ),
  }),
  handler: async (ctx, args) => {
    const found = await viewable(ctx, args.artifactId);
    if (!found) {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const result = await ctx.db
      .query("artifactRows")
      .withIndex("by_artifactId_and_createdAt", (q) =>
        q.eq("artifactId", args.artifactId)
      )
      .order("desc")
      .paginate(args.paginationOpts);
    const you = `${USER_PREFIX}${found.viewer.userId}`;
    return {
      ...result,
      page: result.page.map((row) => ({
        _id: row._id,
        values: row.values,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        byYou: row.createdBy === you,
      })),
    };
  },
});

// ---- People: entries and edits ---------------------------------------------------------

/** The fields of an app's collection (a form's: `entries`), and its name. */
export const appCollection = async (
  ctx: QueryCtx | MutationCtx,
  artifact: Doc<"artifacts">,
  collection: string | undefined
): Promise<{ fields: ArtifactField[]; name: string }> => {
  const content = await latestContent(ctx, artifact);
  const read = appOfContent(content, artifact.title);
  if (!read.ok) {
    return refuse("Records are for apps only.");
  }
  const found = collectionOf(read.app, collection);
  return found
    ? { fields: found.fields, name: found.name }
    : refuse(`This app has no collection "${collection}".`);
};

/** The app a linked collection's records live in (the same workspace). */
const linkedApp = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  rawId: string
): Promise<Doc<"artifacts">> => {
  const id = ctx.db.normalizeId("artifacts", rawId);
  const target = id ? await ctx.db.get("artifacts", id) : null;
  if (
    !target ||
    target.organizationId !== organizationId ||
    !isAppKind(target.kind) ||
    !isLive(target)
  ) {
    return refuse(`No app "${rawId}" to share records with.`);
  }
  return target;
};

/**
 * Where a collection's records live: in the app itself, or, for a linked
 * collection (appModel `link`), in the app it shares them with.
 */
export const recordHome = async (
  ctx: QueryCtx | MutationCtx,
  artifact: Doc<"artifacts">,
  collection: string | undefined
): Promise<{
  artifact: Doc<"artifacts">;
  fields: ArtifactField[];
  name: string;
}> => {
  const content = await latestContent(ctx, artifact);
  const read = appOfContent(content, artifact.title);
  if (!read.ok) {
    return refuse("Records are for apps only.");
  }
  const found = collectionOf(read.app, collection);
  if (!found) {
    return refuse(`This app has no collection "${collection}".`);
  }
  const link = read.app.collections?.[found.name]?.link;
  if (!link) {
    return { artifact, fields: found.fields, name: found.name };
  }
  const target = await linkedApp(ctx, artifact.organizationId, link.app);
  const home = await appCollection(ctx, target, link.collection);
  return { artifact: target, fields: home.fields, name: home.name };
};

/** The apps whose records an app may touch: itself and those it links to. */
export const recordApps = async (
  ctx: QueryCtx | MutationCtx,
  artifact: Doc<"artifacts">
): Promise<Set<string>> => {
  const read = appOfContent(await latestContent(ctx, artifact), artifact.title);
  const linked = read.ok
    ? Object.values(read.app.collections ?? {}).flatMap((each) =>
        each.link ? [each.link.app] : []
      )
    : [];
  return new Set([artifact._id, ...linked]);
};

/**
 * Checks live integration sources (appIntegrationChecks.ts), then copies
 * each linked collection's fields from the app it shares records
 * with (checked to exist in the workspace, not itself linked), so the
 * stored definition always says what its records hold.
 */
const withLinkedFields = async (
  ctx: MutationCtx,
  organizationId: string,
  stored: { card?: AppCard; content: ArtifactContent }
): Promise<{ card?: AppCard; content: ArtifactContent }> => {
  if (stored.content.kind !== "app") {
    return stored;
  }
  const read = appOfContent(stored.content, "App");
  if (read.ok) {
    // Live integration sources: a real integration and a read-only tool.
    const wrong = await bindingErrors(ctx, organizationId, read.app);
    if (wrong.length > 0) {
      return refuse(`The app isn't valid: ${wrong.slice(0, 6).join("; ")}`);
    }
  }
  const collections = read.ok ? (read.app.collections ?? {}) : {};
  if (!(read.ok && Object.values(collections).some((each) => each.link))) {
    return stored;
  }
  const filled: typeof collections = {};
  for (const [name, each] of Object.entries(collections)) {
    if (!each.link) {
      filled[name] = each;
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: a few links, one read each.
    const target = await linkedApp(ctx, organizationId, each.link.app);
    const targetRead = appOfContent(
      await latestContent(ctx, target),
      target.title
    );
    const source = targetRead.ok
      ? targetRead.app.collections?.[each.link.collection]
      : undefined;
    if (!source || source.link) {
      return refuse(
        `"${target.title}" has no collection "${each.link.collection}" of its own to share.`
      );
    }
    filled[name] = {
      ...each,
      fields: source.fields,
      link: { app: target._id, collection: each.link.collection },
    };
  }
  const next = validInput(() =>
    storedApp({ ...read.app, collections: filled })
  );
  return { content: next.content, card: next.card };
};

const entrySummary = (fields: readonly ArtifactField[], values: RowValues) =>
  fields
    .filter(
      (field) => values[field.key] !== null && values[field.key] !== undefined
    )
    .slice(0, 6)
    .map(
      (field) => `${field.label}: ${cellText(field, values[field.key] ?? null)}`
    )
    .join(", ");

/** A row's cells as plain text, by column name (for routines' briefs). */
const rowTexts = (
  fields: readonly ArtifactField[],
  values: RowValues
): Record<string, string> => {
  const texts: Record<string, string> = {};
  for (const field of fields) {
    const value = values[field.key];
    if (value !== null && value !== undefined) {
      texts[field.label] = cellText(field, value);
    }
  }
  return texts;
};

/**
 * Adds a record to an app's collection, as a person (`user:<id>`) or an
 * agent: checked against the collection's fields, counted, and announced
 * (routines, and the agent when it asked to be told).
 */
export const insertRecord = async (
  ctx: MutationCtx,
  input: {
    artifact: Doc<"artifacts">;
    collection: string | undefined;
    createdBy: string;
    /** The person who added it (routines' `userId`); absent for an agent. */
    userId?: string;
    values: Record<string, unknown>;
  }
): Promise<Id<"artifactRows">> => {
  const home = await recordHome(ctx, input.artifact, input.collection);
  const { artifact, fields, name } = home;
  const values = validInput(() => checkRowValues(fields, input.values));
  const now = Date.now();
  const rowId = await ctx.db.insert("artifactRows", {
    artifactId: artifact._id,
    organizationId: artifact.organizationId,
    collection: name,
    values,
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.db.patch("artifacts", artifact._id, {
    rowCount: (artifact.rowCount ?? 0) + 1,
    lastRowAt: now,
    updatedAt: now,
  });
  if (input.userId === undefined) {
    return rowId;
  }
  const line = entrySummary(fields, values);
  // `artifact.row_added`: starts the workspace's "When a form gets a new
  // entry" routines (routineEvents.ts), the one place it goes.
  await emitArtifactRowAdded(ctx, {
    organizationId: artifact.organizationId,
    artifactId: artifact._id,
    artifactTitle: artifact.title,
    rowId,
    userId: input.userId,
    values: rowTexts(fields, values),
  });
  if (artifact.onRowAdded === "tell_agent") {
    await wakeOrchestrator(ctx, artifact.threadId, {
      kind: "artifact-row-added",
      text: `A person added a record to "${artifact.title}" (${artifact._id}, collection ${name}): ${line}. Do what was agreed for new entries; query_artifact_rows reads them all.`,
    });
  }
  return rowId;
};

export const addRow = mutation({
  args: {
    artifactId: v.id("artifacts"),
    values: v.record(v.string(), cellValueValidator),
    /** An app's collection (default: its first, a form's `entries`). */
    collection: v.optional(v.string()),
  },
  returns: v.id("artifactRows"),
  handler: async (ctx, args) => {
    const { artifact, viewer } = await requireViewable(ctx, args.artifactId);
    return await insertRecord(ctx, {
      artifact,
      collection: args.collection,
      createdBy: `${USER_PREFIX}${viewer.userId}`,
      userId: viewer.userId,
      values: args.values,
    });
  },
});

const editableRow = async (ctx: MutationCtx, rowId: Id<"artifactRows">) => {
  const row =
    (await ctx.db.get("artifactRows", rowId)) ?? refuse("That entry is gone.");
  const found = await requireViewable(ctx, row.artifactId);
  return { row, ...found };
};

export const updateRow = mutation({
  args: {
    rowId: v.id("artifactRows"),
    values: v.record(v.string(), cellValueValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { row, artifact } = await editableRow(ctx, args.rowId);
    await patchRecord(ctx, artifact, row, args.values);
    return null;
  },
});

/** Changes some of a record's values (checked against its collection). */
export const patchRecord = async (
  ctx: MutationCtx,
  artifact: Doc<"artifacts">,
  row: Doc<"artifactRows">,
  changes: Record<string, unknown>
): Promise<void> => {
  const home =
    row.artifactId === artifact._id
      ? artifact
      : ((await ctx.db.get("artifacts", row.artifactId)) ?? artifact);
  const { fields } = await appCollection(
    ctx,
    home,
    row.collection ?? DEFAULT_COLLECTION
  );
  const values = validInput(() =>
    checkRowValues(fields, { ...row.values, ...changes })
  );
  await ctx.db.patch("artifactRows", row._id, {
    values: { ...row.values, ...values },
    updatedAt: Date.now(),
  });
};

/** Removes a record and counts it out. */
export const removeRecord = async (
  ctx: MutationCtx,
  artifact: Doc<"artifacts">,
  row: Doc<"artifactRows">
): Promise<void> => {
  const home =
    row.artifactId === artifact._id
      ? artifact
      : ((await ctx.db.get("artifacts", row.artifactId)) ?? artifact);
  await ctx.db.delete("artifactRows", row._id);
  const samples = home.sampleRows?.filter((id) => id !== row._id);
  await ctx.db.patch("artifacts", home._id, {
    rowCount: Math.max(0, (home.rowCount ?? 1) - 1),
    ...(samples === undefined
      ? {}
      : { sampleRows: samples.length > 0 ? samples : undefined }),
  });
};

export const deleteRow = mutation({
  args: { rowId: v.id("artifactRows") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { row, artifact } = await editableRow(ctx, args.rowId);
    await removeRecord(ctx, artifact, row);
    return null;
  },
});

/**
 * A table edited in the panel: a new version by the person, or the same
 * one when they made the newest version minutes ago (typing isn't a
 * version per cell).
 */
export const editTable = mutation({
  args: {
    artifactId: v.id("artifacts"),
    columns: v.optional(v.array(artifactFieldValidator)),
    rows: v.array(v.array(cellValueValidator)),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const { artifact, viewer } = await requireViewable(ctx, args.artifactId);
    const current = await latestContent(ctx, artifact);
    if (current.kind !== "table") {
      return refuse("Only tables are edited this way.");
    }
    const columns = args.columns
      ? validInput(() => normalizeFields(args.columns ?? []))
      : current.columns;
    const content: ArtifactContent = {
      kind: "table",
      columns,
      rows: validInput(() => checkTableRows(columns, args.rows)),
    };
    const author = `${USER_PREFIX}${viewer.userId}`;
    const now = Date.now();
    const latest = await versionOf(ctx, artifact._id, artifact.latestVersion);
    if (
      latest &&
      latest.authorKey === author &&
      now - latest.createdAt < EDIT_COALESCE_MS
    ) {
      await ctx.db.patch("artifactVersions", latest._id, { content });
      await ctx.db.patch("artifacts", artifact._id, { updatedAt: now });
      return latest.version;
    }
    const version = artifact.latestVersion + 1;
    await ctx.db.insert("artifactVersions", {
      artifactId: artifact._id,
      organizationId: artifact.organizationId,
      version,
      content,
      authorKey: author,
      note: "Edited in Handoff",
      createdAt: now,
    });
    await ctx.db.patch("artifacts", artifact._id, {
      latestVersion: version,
      updatedAt: now,
    });
    return version;
  },
});

// ---- People: checklist steps ------------------------------------------------------------

const stepWake = (
  notify: "all" | "each",
  title: string,
  step: ChecklistStep,
  done: number,
  total: number
): string | null => {
  if (done === total) {
    return `The person finished every step of "${title}". Carry on with the work that was waiting on them.`;
  }
  return notify === "each"
    ? `The person ticked off "${step.title}" in "${title}" (${done} of ${total} done). Carry on with what that step unblocks.`
    : null;
};

/** Ticks a checklist step off (or back on); wakes the agent as it asked. */
export const setStep = mutation({
  args: { artifactId: v.id("artifacts"), step: v.string(), done: v.boolean() },
  returns: v.object({ done: v.number(), total: v.number() }),
  handler: async (ctx, args) => {
    const { artifact } = await requireViewable(ctx, args.artifactId);
    const content = await latestContent(ctx, artifact);
    if (content.kind !== "checklist") {
      return refuse("Only checklists have steps.");
    }
    const step =
      content.steps.find((item) => item.key === args.step) ??
      refuse("That step is gone.");
    const before = new Set(artifact.checked ?? []);
    const wasDone = before.has(step.key);
    const after = new Set(before);
    if (args.done) {
      after.add(step.key);
    } else {
      after.delete(step.key);
    }
    const checked = content.steps
      .map((item) => item.key)
      .filter((key) => after.has(key));
    const total = content.steps.length;
    await ctx.db.patch("artifacts", artifact._id, {
      checked,
      updatedAt: Date.now(),
    });
    if (!args.done || wasDone) {
      return { done: checked.length, total };
    }
    const text = stepWake(
      content.notify,
      artifact.title,
      step,
      checked.length,
      total
    );
    if (text) {
      await wakeOrchestrator(ctx, artifact.threadId, {
        kind: "artifact-steps",
        text: `${text} (${artifact._id}; read_artifact shows which steps are done.)`,
      });
    }
    return { done: checked.length, total };
  },
});
