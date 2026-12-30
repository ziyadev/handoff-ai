import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { recordActivity } from "./activity";
import { appOfContent, isAppKind, storedApp } from "./appContent";
import type { ComputerSnapshot } from "./appData";
import type { FileEdit } from "./appFiles";
import { applyFileEdits, fileEditSchema } from "./appFiles";
import type {
  AppActionSpec,
  AppComponent,
  AppDefinition,
  PatchOp,
} from "./appModel";
import {
  applyPatch,
  collectionOf,
  DEFAULT_COLLECTION,
  patchOpSchema,
  SOURCE_ROWS_MAX,
} from "./appModel";
import type { ArtifactField, CellValue } from "./artifactModel";
import {
  ArtifactInputError,
  cellText,
  cellValueValidator,
  rowValuesValidator,
  toCsv,
} from "./artifactModel";
import {
  agentActorValidator,
  agentArtifact,
  appCollection,
  authorOf,
  collectionRecords,
  insertRecord,
  latestContent,
  loadThread,
  patchRecord,
  recordApps,
  recordHome,
  refuse,
  removeRecord,
  requireViewable,
  updateAsAgent,
  validInput,
  viewable,
} from "./artifacts";
import { isDesktop } from "./harnessFallback";
import {
  attemptErrorOf,
  computerMetricsRequest,
  workerConfigured,
} from "./harnessWorker";
import { wakeOrchestrator } from "./orchestratorWake";

// Apps (appModel.ts): what the web app's renderer and custom apps' bridge
// read and do, and the agent side of update_app and write_app_records.
// - `records`: an app's collections (people add, change and remove records
//   with artifacts.addRow / updateRow / deleteRow, which check every value);
// - `runAction`: a named ask_agent action (or an integration source's
//   Refresh) wakes the agent that made the app, with the records it was
//   given; only actions in the stored definition run, never one the
//   caller writes;
// - `computerSnapshot`: one reading of this computer for computer sources,
//   through the desktop runtime.

const USER_PREFIX = "user:";
const WAKE_RECORDS_MAX = 50;
const WAKE_TEXT_BUDGET = 1900;
const TEXT_INPUT_MAX = 2000;

const recordViewValidator = v.object({
  _id: v.string(),
  values: rowValuesValidator,
  createdAt: v.number(),
  updatedAt: v.number(),
});

/** An app's records, newest first, for each collection asked for. */
export const records = query({
  args: { artifactId: v.id("artifacts"), collections: v.array(v.string()) },
  returns: v.record(v.string(), v.array(recordViewValidator)),
  handler: async (ctx, args) => {
    const found = await viewable(ctx, args.artifactId);
    if (!found) {
      return {};
    }
    const out: Record<string, (typeof recordViewValidator.type)[]> = {};
    for (const name of [...new Set(args.collections)].slice(0, 20)) {
      // A collection shared with an app that was deleted reads as empty.
      // biome-ignore lint/performance/noAwaitInLoops: a few collections, one index read each.
      const home = await recordHome(ctx, found.artifact, name).catch(
        () => null
      );
      if (!home) {
        out[name] = [];
        continue;
      }
      const rows = await collectionRecords(
        ctx,
        home.artifact._id,
        home.name,
        SOURCE_ROWS_MAX
      );
      out[name] = rows.map((row) => ({
        _id: row._id,
        values: row.values,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }));
    }
    return out;
  },
});

/** Removes several records at once (a table's picked rows). */
export const deleteRecords = mutation({
  args: { artifactId: v.id("artifacts"), recordIds: v.array(v.string()) },
  returns: v.number(),
  handler: async (ctx, args) => {
    const { artifact } = await requireViewable(ctx, args.artifactId);
    const rows = await ownRecords(ctx, artifact, args.recordIds);
    for (const row of rows) {
      // biome-ignore lint/performance/noAwaitInLoops: each removal recounts the app.
      await removeRecord(
        ctx,
        (await ctx.db.get("artifacts", artifact._id)) ?? artifact,
        row
      );
    }
    return rows.length;
  },
});

/**
 * Clear sample records: removes the records an app made from a template
 * came with (the ones still there, edited or not); the person's own stay.
 */
export const clearSampleRecords = mutation({
  args: { artifactId: v.id("artifacts") },
  returns: v.number(),
  handler: async (ctx, args) => {
    const { artifact } = await requireViewable(ctx, args.artifactId);
    const ids = artifact.sampleRows ?? [];
    let removed = 0;
    for (const id of ids) {
      // biome-ignore lint/performance/noAwaitInLoops: a template's few records, each recounting the app.
      const row = await ctx.db.get("artifactRows", id);
      if (row?.artifactId !== artifact._id) {
        continue;
      }
      const fresh = (await ctx.db.get("artifacts", artifact._id)) ?? artifact;
      await removeRecord(ctx, fresh, row);
      removed += 1;
    }
    await ctx.db.patch("artifacts", artifact._id, { sampleRows: undefined });
    return removed;
  },
});

// ---- Actions that wake the agent -------------------------------------------------------------

const ownRecords = async (
  ctx: MutationCtx,
  artifact: Doc<"artifacts">,
  ids: readonly string[]
): Promise<Doc<"artifactRows">[]> => {
  const allowed = await recordApps(ctx, artifact);
  const rows = await Promise.all(
    [...new Set(ids)].slice(0, SOURCE_ROWS_MAX).map(async (raw) => {
      const id = ctx.db.normalizeId("artifactRows", raw);
      return id ? await ctx.db.get("artifactRows", id) : null;
    })
  );
  return rows.filter(
    (row): row is Doc<"artifactRows"> =>
      row !== null && allowed.has(row.artifactId)
  );
};

const definitionOf = async (
  ctx: MutationCtx,
  artifact: Doc<"artifacts">
): Promise<AppDefinition> => {
  const read = appOfContent(await latestContent(ctx, artifact), artifact.title);
  return read.ok ? read.app : refuse("This app can't be read right now.");
};

/** Records as CSV with their ids, one collection after another, within a budget. */
const recordsText = (
  app: AppDefinition,
  rows: readonly Doc<"artifactRows">[],
  budget: number
): string => {
  const byCollection = new Map<string, Doc<"artifactRows">[]>();
  for (const row of rows.slice(0, WAKE_RECORDS_MAX)) {
    const name = row.collection ?? DEFAULT_COLLECTION;
    byCollection.set(name, [...(byCollection.get(name) ?? []), row]);
  }
  const parts = [...byCollection].map(([name, items]) => {
    const fields: ArtifactField[] = collectionOf(app, name)?.fields ?? [];
    const csv = toCsv(
      [{ key: "_id", label: "_id", type: "text" }, ...fields],
      items.map((row) => [
        row._id,
        ...fields.map((each) => row.values[each.key] ?? null),
      ])
    );
    return `Records (${items.length}, collection ${name}):\n${csv}`;
  });
  const text = parts.join("\n");
  return text.length > budget
    ? `${text.slice(0, budget)}…\n(more: query_artifact_rows)`
    : text;
};

const askText = (input: {
  app: AppDefinition;
  artifact: Doc<"artifacts">;
  ask: Extract<AppActionSpec, { kind: "ask_agent" }>;
  actionId: string;
  rows: readonly Doc<"artifactRows">[];
  text: string | undefined;
}): string => {
  const { app, artifact, ask } = input;
  const head = [
    `A person used the app "${app.name}" (app_id ${artifact._id}): action "${input.actionId}".`,
    `The ask: ${ask.prompt}`,
    input.text ? `They wrote: "${input.text}"` : "",
    ask.output_collection
      ? `Write your results into its "${ask.output_collection}" collection with write_app_records (app_id ${artifact._id}); people see them there.`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  if (input.rows.length === 0) {
    return head;
  }
  return `${head}\n${recordsText(app, input.rows, WAKE_TEXT_BUDGET - head.length)}`;
};

const syncText = (
  app: AppDefinition,
  artifact: Doc<"artifacts">,
  sourceId: string
): string | null => {
  const source = app.sources?.[sourceId];
  // Live sources are read by Handoff itself (appIntegrations.ts).
  if (!(source?.kind === "integration" && source.collection)) {
    return null;
  }
  return [
    `A person asked to refresh "${sourceId}" in the app "${app.name}" (app_id ${artifact._id}).`,
    `Fetch from the ${source.integration} integration: ${source.instructions}`,
    `Replace the "${source.collection}" collection's records with what you found (write_app_records: remove the old ids, add the new rows).`,
  ].join("\n");
};

/**
 * Runs one of the app's named actions that needs the agent: an ask_agent
 * action (with the records the person picked, or a source's rows) or the
 * Refresh of an integration source. Wakes the agent that made the app.
 */
export const runAction = mutation({
  args: {
    artifactId: v.id("artifacts"),
    action: v.optional(v.string()),
    /** An integration source to sync now (its Refresh). */
    refresh: v.optional(v.string()),
    recordIds: v.optional(v.array(v.string())),
    text: v.optional(v.string()),
  },
  returns: v.object({ message: v.string() }),
  handler: async (ctx, args) => {
    const { artifact } = await requireViewable(ctx, args.artifactId);
    const app = await definitionOf(ctx, artifact);
    let wake: string | null = null;
    let message = "Asked. The agent is on it.";
    if (args.refresh) {
      wake = syncText(app, artifact, args.refresh);
      message = "Syncing. The agent is fetching it.";
    } else if (args.action) {
      const ask = app.actions?.[args.action];
      if (ask?.kind !== "ask_agent") {
        return refuse(`This app has no agent action "${args.action}".`);
      }
      const rows = await ownRecords(ctx, artifact, args.recordIds ?? []);
      const typed = args.text?.trim().slice(0, TEXT_INPUT_MAX);
      wake = askText({
        app,
        artifact,
        ask,
        actionId: args.action,
        rows,
        text: typed || undefined,
      });
      message = ask.done_message ?? message;
    }
    if (!wake) {
      return refuse("Nothing to do for that.");
    }
    const eventId = await wakeOrchestrator(ctx, artifact.threadId, {
      kind: "app-action",
      text: wake,
    });
    if (!eventId) {
      return refuse("The agent that made this app isn't around anymore.");
    }
    return { message };
  },
});

// ---- The computer ------------------------------------------------------------------------------

const snapshotValidator = v.object({
  time: v.number(),
  cpuPercent: v.number(),
  uptimeHours: v.number(),
  battery: v.union(
    v.null(),
    v.object({ percent: v.number(), charging: v.boolean() })
  ),
  memory: v.object({ used_gb: v.number(), total_gb: v.number() }),
  disks: v.array(
    v.object({
      name: v.string(),
      used_gb: v.number(),
      free_gb: v.number(),
      total_gb: v.number(),
    })
  ),
  cores: v.array(v.object({ core: v.string(), percent: v.number() })),
});

const num = (raw: unknown): number =>
  typeof raw === "number" && Number.isFinite(raw) ? raw : 0;

const recordOf = (raw: unknown): Record<string, unknown> =>
  typeof raw === "object" && raw !== null
    ? (raw as Record<string, unknown>)
    : {};

const listOf = (raw: unknown): Record<string, unknown>[] =>
  Array.isArray(raw) ? raw.slice(0, 64).map(recordOf) : [];

/** The runtime's answer as a snapshot (anything odd becomes 0 / absent). */
export const parseSnapshot = (raw: unknown): ComputerSnapshot => {
  const body = recordOf(raw);
  const battery = recordOf(body.battery);
  const memory = recordOf(body.memory);
  return {
    time: num(body.time) || Date.now(),
    cpuPercent: num(body.cpuPercent),
    uptimeHours: num(body.uptimeHours),
    battery:
      typeof battery.percent === "number"
        ? { percent: num(battery.percent), charging: battery.charging === true }
        : null,
    memory: { used_gb: num(memory.used_gb), total_gb: num(memory.total_gb) },
    disks: listOf(body.disks).map((disk) => ({
      name: String(disk.name ?? "Disk").slice(0, 60),
      used_gb: num(disk.used_gb),
      free_gb: num(disk.free_gb),
      total_gb: num(disk.total_gb),
    })),
    cores: listOf(body.cores).map((core, index) => ({
      core: String(core.core ?? `CPU ${index + 1}`).slice(0, 20),
      percent: num(core.percent),
    })),
  };
};

export const canUse = internalQuery({
  args: { artifactId: v.id("artifacts") },
  returns: v.boolean(),
  handler: async (ctx, args) => (await viewable(ctx, args.artifactId)) !== null,
});

/** One reading of this computer for an app's computer sources. */
export const computerSnapshot = action({
  args: { artifactId: v.id("artifacts") },
  returns: v.union(
    v.object({ ok: v.literal(true), snapshot: snapshotValidator }),
    v.object({
      ok: v.literal(false),
      message: v.string(),
      /** elsewhere: this deployment isn't on that computer; failed: reading broke. */
      reason: v.optional(v.union(v.literal("elsewhere"), v.literal("failed"))),
    })
  ),
  handler: async (ctx, args) => {
    const allowed: boolean = await ctx.runQuery(internal.apps.canUse, {
      artifactId: args.artifactId,
    });
    if (!allowed) {
      throw new ConvexError("That app is gone.");
    }
    if (!(isDesktop() && workerConfigured())) {
      return {
        ok: false as const,
        reason: "elsewhere" as const,
        message:
          "Open this app in the Handoff desktop app to see your computer.",
      };
    }
    try {
      return {
        ok: true as const,
        snapshot: parseSnapshot(await computerMetricsRequest()),
      };
    } catch (error) {
      return {
        ok: false as const,
        reason: "failed" as const,
        message: attemptErrorOf(error).message,
      };
    }
  },
});

// ---- Agents: update_app and write_app_records --------------------------------------------------

const asInputError = (run: () => unknown): unknown => {
  try {
    return run();
  } catch (error) {
    if (error instanceof Error && !(error instanceof ArtifactInputError)) {
      throw new ArtifactInputError(error.message, { cause: error });
    }
    throw error;
  }
};

/**
 * An app with file edits applied: an older custom app's own files, or one
 * custom component's (`component`, or the app's only one).
 */
const withFileEdits = (
  app: AppDefinition,
  edits: readonly FileEdit[],
  component: string | undefined
): AppDefinition => {
  if (app.kind === "custom") {
    return applyFileEdits(app, edits);
  }
  const customs = Object.entries(app.components).filter(
    ([, entry]) => entry.type === "custom"
  );
  const only = customs.length === 1 ? customs[0] : undefined;
  const found = component ? customs.find(([key]) => key === component) : only;
  if (!found) {
    const ids = customs.map(([key]) => key).join(", ");
    throw new Error(
      customs.length === 0
        ? "File edits are for a custom component, and this app has none; patch its definition instead."
        : `Say which custom component the files are in (component: ${ids}).`
    );
  }
  const [id, item] = found;
  return {
    ...app,
    components: {
      ...app.components,
      [id]: applyFileEdits(
        item as Extract<AppComponent, { type: "custom" }>,
        edits
      ),
    },
  };
};

/**
 * Custom code is an extension of a spec app (a custom component), never a
 * new app of its own: an app becomes kind custom only if it already was.
 */
const refuseNewCustomApp = (before: unknown, next: unknown): void => {
  const kindOf = (raw: unknown) =>
    typeof raw === "object" && raw !== null && "kind" in raw
      ? (raw as { kind: unknown }).kind
      : undefined;
  if (kindOf(next) === "custom" && kindOf(before) !== "custom") {
    throw new Error(
      'An app stays a spec app: put your own HTML in a custom component ({"type": "custom", "html": ...}) on one of its pages.'
    );
  }
};

/**
 * update_app: a new version of an app from patch operations (JSON pointers
 * into its current definition) or a whole new definition, checked in full.
 */
export const updateAppForAgent = internalMutation({
  args: {
    actor: agentActorValidator,
    artifactId: v.string(),
    /** Patch operations (JSON), or ... */
    patch: v.optional(v.string()),
    /** ... a whole definition (JSON). */
    definition: v.optional(v.string()),
    /** A custom component's (or an older custom app's) file edits (JSON), after any patch. */
    files: v.optional(v.string()),
    /** With files: the custom component they edit (default: the only one). */
    component: v.optional(v.string()),
    note: v.optional(v.string()),
    onRowAdded: v.optional(
      v.union(v.literal("nothing"), v.literal("tell_agent"))
    ),
    afterPost: v.optional(v.boolean()),
  },
  returns: v.object({
    artifactId: v.id("artifacts"),
    title: v.string(),
    note: v.string(),
  }),
  handler: async (ctx, args) => {
    const thread = await loadThread(ctx, args.actor.threadId);
    const artifact = await agentArtifact(ctx, thread, args.artifactId);
    if (!isAppKind(artifact.kind)) {
      return refuse(
        `It's a ${artifact.kind}, not an app: use update_artifact.`
      );
    }
    const { definition, files, patch } = args;
    if (definition && (patch || files)) {
      return refuse("Pass a whole app, or patch and file edits, not both.");
    }
    if (!(definition || patch || files)) {
      return refuse("Pass a patch (operations), file edits or the whole app.");
    }
    const read = appOfContent(
      await latestContent(ctx, artifact),
      artifact.title
    );
    const before = read.ok ? read.app : null;
    let next: unknown;
    if (definition) {
      next = validInput(() => asInputError(() => JSON.parse(definition)));
    } else {
      next = before ?? refuse("This app can't be read right now.");
    }
    if (patch) {
      const ops = validInput(() =>
        asInputError(() => patchOpSchema.array().parse(JSON.parse(patch)))
      ) as PatchOp[];
      const current = next as AppDefinition;
      next = validInput(() => asInputError(() => applyPatch(current, ops)));
    }
    if (files) {
      const edits = validInput(() =>
        asInputError(() => fileEditSchema.array().parse(JSON.parse(files)))
      ) as FileEdit[];
      const current = next as AppDefinition;
      next = validInput(() =>
        asInputError(() => withFileEdits(current, edits, args.component))
      );
    }
    validInput(() => asInputError(() => refuseNewCustomApp(before, next)));
    const stored = validInput(() => storedApp(next));
    const result = await updateAsAgent(ctx, {
      actor: args.actor,
      artifactId: artifact._id,
      title: stored.app.name,
      content: stored.content,
      ...(args.note ? { note: args.note } : {}),
      ...(args.onRowAdded ? { onRowAdded: args.onRowAdded } : {}),
      ...(args.afterPost === undefined ? {} : { afterPost: args.afterPost }),
    });
    return result;
  },
});

const changeValidator = v.object({
  id: v.string(),
  values: v.record(v.string(), cellValueValidator),
});

const rowLine = (
  fields: readonly ArtifactField[],
  values: Record<string, CellValue>
): string =>
  fields
    .slice(0, 3)
    .map((each) => cellText(each, values[each.key] ?? null))
    .filter(Boolean)
    .join(", ");

/** write_app_records: an agent adds, changes and removes an app's records. */
interface RecordChange {
  after: Record<string, unknown>;
  before: Record<string, unknown>;
  id: Id<"artifactRows">;
}

/** The fields a change touched, before and after (Activity's Undo). */
const recordChange = (
  row: Doc<"artifactRows">,
  after: Record<string, unknown>,
  keys: readonly string[]
): RecordChange => {
  const before: Record<string, unknown> = {};
  const now: Record<string, unknown> = {};
  for (const key of keys) {
    before[key] = row.values[key] ?? null;
    now[key] = after[key] ?? null;
  }
  return { id: row._id, before, after: now };
};

const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/** "Added 2 records to Daily sales" (the timeline's line). */
export const recordsSummary = (
  title: string,
  counts: { added: number; changed: number; removed: number }
): string => {
  const parts = [
    counts.added > 0 ? `added ${plural(counts.added, "record")}` : "",
    counts.changed > 0 ? `changed ${plural(counts.changed, "record")}` : "",
    counts.removed > 0 ? `removed ${plural(counts.removed, "record")}` : "",
  ].filter(Boolean);
  const line = parts.join(", ");
  return `${line.charAt(0).toUpperCase()}${line.slice(1)} in ${title}`;
};

export const writeRecordsForAgent = internalMutation({
  args: {
    actor: agentActorValidator,
    artifactId: v.string(),
    collection: v.optional(v.string()),
    add: v.optional(v.array(v.record(v.string(), cellValueValidator))),
    update: v.optional(v.array(changeValidator)),
    remove: v.optional(v.array(v.string())),
  },
  returns: v.object({ note: v.string(), added: v.array(v.string()) }),
  handler: async (ctx, args) => {
    const thread = await loadThread(ctx, args.actor.threadId);
    const author = await authorOf(ctx, thread, args.actor);
    const artifact = await agentArtifact(ctx, thread, args.artifactId);
    const { fields, name } = await appCollection(
      ctx,
      artifact,
      args.collection
    );
    const added: Id<"artifactRows">[] = [];
    for (const values of (args.add ?? []).slice(0, SOURCE_ROWS_MAX)) {
      // biome-ignore lint/performance/noAwaitInLoops: each insert recounts the app.
      const fresh = (await ctx.db.get("artifacts", artifact._id)) ?? artifact;
      added.push(
        await insertRecord(ctx, {
          artifact: fresh,
          collection: name,
          createdBy: author,
          values,
        })
      );
    }
    const changes = args.update ?? [];
    const rows = await ownRecords(
      ctx,
      artifact,
      changes.map((each) => each.id)
    );
    const changed: RecordChange[] = [];
    for (const change of changes) {
      const row = rows.find((item) => item._id === change.id);
      if (!row) {
        return refuse(`No record "${change.id}" in this app.`);
      }
      // biome-ignore lint/performance/noAwaitInLoops: one record at a time, checked.
      await patchRecord(ctx, artifact, row, change.values);
      const after = (await ctx.db.get("artifactRows", row._id))?.values ?? {};
      changed.push(recordChange(row, after, Object.keys(change.values)));
    }
    const gone = await ownRecords(ctx, artifact, args.remove ?? []);
    for (const row of gone) {
      // biome-ignore lint/performance/noAwaitInLoops: each removal recounts the app.
      const fresh = (await ctx.db.get("artifacts", artifact._id)) ?? artifact;
      await removeRecord(ctx, fresh, row);
    }
    const firstAdded = args.add?.[0];
    const example = firstAdded
      ? ` (first: ${rowLine(fields, firstAdded)})`
      : "";
    if (added.length + changed.length + gone.length > 0) {
      await recordActivity(
        ctx,
        {
          organizationId: thread.organizationId,
          threadId: thread._id,
          ...(args.actor.authorKey ? { agentKey: args.actor.authorKey } : {}),
        },
        "write_app_records",
        {
          kind: "app_records",
          summary: recordsSummary(artifact.title, {
            added: added.length,
            changed: changed.length,
            removed: gone.length,
          }),
          detail: `${artifact.title} › ${name}`,
          inverse: {
            kind: "app_records",
            artifactId: artifact._id,
            added,
            changed,
            removed: gone.map((row) => ({
              ...(row.collection ? { collection: row.collection } : {}),
              values: row.values,
              createdBy: row.createdBy,
            })),
          },
        }
      );
    }
    return {
      added,
      note: `In "${artifact.title}" › ${name}: ${added.length} added${example}, ${changes.length} changed, ${gone.length} removed. People see it in the app now.`,
    };
  },
});

export const userKey = (userId: string): string => `${USER_PREFIX}${userId}`;
