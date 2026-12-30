import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  mutation,
  query,
} from "./_generated/server";
import { appOfContent, isAppKind, storedApp } from "./appContent";
import {
  CASCADE_BATCH,
  confirmMatches,
  copyName,
  EXPORT_PAGE_MAX,
  isLive,
  needsTypedConfirm,
} from "./appLifecycleModel";
import type { AppDefinition } from "./appModel";
import { APP_NAME_MAX, DEFAULT_COLLECTION } from "./appModel";
import { rowValuesValidator } from "./artifactModel";
import { latestContent, refuse, requireViewable, viewable } from "./artifacts";
import { recordAudit } from "./auditLog";
import { isDesktop } from "./harnessFallback";
import { databaseRequest, workerConfigured } from "./harnessWorker";
import { cancelRoutineJob } from "./routineCleanup";
import { triggerOf } from "./routineModel";
import { notifyRoutineStopped } from "./routineNotify";
import { threadReader } from "./threadAccess";

// An app's life after it's made, as people manage it from the Apps grid and
// the app's own header menu: rename, change icon, duplicate, archive and
// restore, delete, export. Agents have no tool for any of it (an agent
// never deletes or archives an app); every change here is a person's,
// recorded in the audit log.
//
// Delete hides the app at once (`deletingAt`: no query reads it), keeps a
// tombstone (`deletedApps`) so chats, routines and links that still name it
// say "This app was deleted", pauses the routines that work with it, and
// removes its records, versions and settings in batches (`cascade`). The
// database connections only it used are forgotten on this computer when
// the person asked for that (their encrypted details live on the desktop
// runtime).

const USER_PREFIX = "user:";
/** Other apps read to find links and shared databases. */
const APPS_SCANNED = 200;
/** Routines read to find the ones that work with an app. */
const ROUTINES_SCANNED = 500;

interface Viewer {
  organizationId: string;
  userId: string;
}

const userOf = (viewer: Viewer): string => `${USER_PREFIX}${viewer.userId}`;

/** An app the viewer may manage, and its definition. */
const manageable = async (
  ctx: MutationCtx,
  artifactId: Id<"artifacts">
): Promise<{
  app: AppDefinition;
  artifact: Doc<"artifacts">;
  viewer: Viewer;
}> => {
  const { artifact, viewer } = await requireViewable(ctx, artifactId);
  if (!isAppKind(artifact.kind)) {
    return refuse("Only apps are managed this way.");
  }
  const read = appOfContent(await latestContent(ctx, artifact), artifact.title);
  if (!read.ok) {
    return refuse("This app can't be read right now.");
  }
  return { app: read.app, artifact, viewer };
};

const databaseKeys = (app: AppDefinition): string[] => {
  const declared = Object.keys(
    (app as { databases?: Record<string, unknown> }).databases ?? {}
  );
  const used = Object.values(app.sources ?? {}).flatMap((source) =>
    source.kind === "database" ? [source.database] : []
  );
  return [...new Set([...declared, ...used])];
};

const linksTo = (app: AppDefinition, artifactId: string): boolean =>
  Object.values(app.collections ?? {}).some(
    (each) => each.link?.app === artifactId
  );

/** The workspace's other live apps (archived included), with their definitions. */
const otherApps = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  artifactId: Id<"artifacts">
): Promise<{ app: AppDefinition; artifact: Doc<"artifacts"> }[]> => {
  const rows = await ctx.db
    .query("artifacts")
    .withIndex("by_organizationId_and_kind_and_updatedAt", (q) =>
      q.eq("organizationId", organizationId).eq("kind", "app")
    )
    .order("desc")
    .take(APPS_SCANNED);
  const read = await Promise.all(
    rows
      .filter((row) => row._id !== artifactId && isLive(row))
      .map(async (row) => {
        const version = await ctx.db
          .query("artifactVersions")
          .withIndex("by_artifactId_and_version", (q) =>
            q.eq("artifactId", row._id).eq("version", row.latestVersion)
          )
          .unique();
        const parsed = version
          ? appOfContent(version.content, row.title)
          : null;
        return parsed?.ok ? { app: parsed.app, artifact: row } : null;
      })
  );
  return read.filter((item) => item !== null);
};

/** Routines that work with an app: its "new entry" trigger, or its id in their brief. */
const routinesFor = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  artifactId: string
): Promise<Doc<"routines">[]> => {
  const rows = await ctx.db
    .query("routines")
    .withIndex("by_organizationId_and_createdAt", (q) =>
      q.eq("organizationId", organizationId)
    )
    .order("desc")
    .take(ROUTINES_SCANNED);
  return rows.filter((routine) => {
    const trigger = triggerOf(routine);
    const watches =
      trigger.kind === "form_entry" && trigger.artifactId === artifactId;
    return watches || routine.prompt.includes(artifactId);
  });
};

/** Database connections an app uses, and whether another app uses each too. */
const databasesOf = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  app: AppDefinition,
  others: readonly { app: AppDefinition }[]
) => {
  const elsewhere = new Set(others.flatMap((other) => databaseKeys(other.app)));
  const found = await Promise.all(
    databaseKeys(app).map(
      async (key) =>
        await ctx.db
          .query("databaseConnections")
          .withIndex("by_organizationId_and_key", (q) =>
            q.eq("organizationId", organizationId).eq("key", key)
          )
          .unique()
    )
  );
  return found
    .filter((row) => row !== null)
    .map((row) => ({
      _id: row._id,
      key: row.key,
      label: row.label,
      usedElsewhere: elsewhere.has(row.key),
    }));
};

const fieldView = v.object({
  key: v.string(),
  label: v.string(),
  type: v.string(),
});

const summaryView = v.object({
  title: v.string(),
  records: v.number(),
  versions: v.number(),
  archived: v.boolean(),
  /** Deleting asks for the app's name to be typed. */
  typedConfirm: v.boolean(),
  collections: v.array(
    v.object({
      name: v.string(),
      label: v.string(),
      fields: v.array(fieldView),
      /** Its records live in another app (a shared collection): not exported here. */
      linked: v.boolean(),
    })
  ),
  routines: v.array(v.object({ _id: v.id("routines"), name: v.string() })),
  databases: v.array(
    v.object({
      _id: v.id("databaseConnections"),
      key: v.string(),
      label: v.string(),
      usedElsewhere: v.boolean(),
    })
  ),
  /** Apps that share one of its collections (they lose those records). */
  linkedFrom: v.array(v.object({ _id: v.id("artifacts"), title: v.string() })),
});

/** What managing an app needs to say: its records, what works with it, its collections. */
export const summary = query({
  args: { artifactId: v.id("artifacts") },
  returns: v.union(v.null(), summaryView),
  handler: async (ctx, args) => {
    const found = await viewable(ctx, args.artifactId);
    if (!(found && isAppKind(found.artifact.kind))) {
      return null;
    }
    const { artifact, viewer } = found;
    const read = appOfContent(
      await latestContent(ctx, artifact),
      artifact.title
    );
    if (!read.ok) {
      return null;
    }
    const others = await otherApps(ctx, viewer.organizationId, artifact._id);
    const records = artifact.rowCount ?? 0;
    const collections = Object.entries(read.app.collections ?? {});
    return {
      title: artifact.title,
      records,
      versions: artifact.latestVersion,
      archived: artifact.archivedAt !== undefined,
      typedConfirm: needsTypedConfirm(records),
      collections: (collections.length > 0
        ? collections
        : [[DEFAULT_COLLECTION, { label: artifact.title, fields: [] }] as const]
      ).map(([name, item]) => ({
        name,
        label: item.label,
        fields: (item.fields ?? []).map((field) => ({
          key: field.key,
          label: field.label,
          type: field.type,
        })),
        linked: "link" in item && item.link !== undefined,
      })),
      routines: (
        await routinesFor(ctx, viewer.organizationId, artifact._id)
      ).map((routine) => ({ _id: routine._id, name: routine.name })),
      databases: await databasesOf(
        ctx,
        viewer.organizationId,
        read.app,
        others
      ),
      linkedFrom: others
        .filter((other) => linksTo(other.app, artifact._id))
        .map((other) => ({
          _id: other.artifact._id,
          title: other.artifact.title,
        })),
    };
  },
});

/** Whether an app that a chat or routine names was deleted or archived. */
export const gone = query({
  args: { artifactId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      status: v.literal("deleted"),
      title: v.string(),
      deletedAt: v.number(),
      byYou: v.boolean(),
    }),
    v.object({ status: v.literal("archived"), title: v.string() })
  ),
  handler: async (ctx, args) => {
    const viewer = await threadReader(ctx);
    if (!viewer) {
      return null;
    }
    const tombstone = await ctx.db
      .query("deletedApps")
      .withIndex("by_artifactId", (q) => q.eq("artifactId", args.artifactId))
      .first();
    if (tombstone?.organizationId === viewer.organizationId) {
      return {
        status: "deleted" as const,
        title: tombstone.title,
        deletedAt: tombstone.deletedAt,
        byYou: tombstone.deletedBy === userOf(viewer),
      };
    }
    const id = ctx.db.normalizeId("artifacts", args.artifactId);
    const found = id ? await viewable(ctx, id) : null;
    if (found?.artifact.archivedAt !== undefined) {
      return { status: "archived" as const, title: found.artifact.title };
    }
    return null;
  },
});

// ---- Rename, icon, duplicate ---------------------------------------------------------------

/** A new version of an app, made by a person in the menu. */
const saveVersion = async (
  ctx: MutationCtx,
  input: {
    artifact: Doc<"artifacts">;
    next: AppDefinition;
    note: string;
    viewer: Viewer;
  }
): Promise<void> => {
  const stored = (() => {
    try {
      return storedApp(input.next);
    } catch (error) {
      return refuse(error instanceof Error ? error.message : String(error));
    }
  })();
  const { artifact } = input;
  const now = Date.now();
  const version = artifact.latestVersion + 1;
  await ctx.db.insert("artifactVersions", {
    artifactId: artifact._id,
    organizationId: artifact.organizationId,
    version,
    content: stored.content,
    authorKey: userOf(input.viewer),
    note: input.note,
    createdAt: now,
  });
  await ctx.db.patch("artifacts", artifact._id, {
    title: stored.app.name,
    kind: "app",
    app: stored.card,
    latestVersion: version,
    updatedAt: now,
  });
};

export const rename = mutation({
  args: { artifactId: v.id("artifacts"), title: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { app, artifact, viewer } = await manageable(ctx, args.artifactId);
    const title = args.title.trim().replace(/\s+/gu, " ");
    if (!title) {
      return refuse("Give the app a name.");
    }
    if (title.length > APP_NAME_MAX) {
      return refuse(`Keep the name under ${APP_NAME_MAX} characters.`);
    }
    if (title === artifact.title) {
      return null;
    }
    await saveVersion(ctx, {
      artifact,
      viewer,
      next: { ...app, name: title },
      note: `Renamed from "${artifact.title}"`,
    });
    await audit(
      ctx,
      viewer,
      artifact,
      "apps_rename",
      `Renamed ${artifact.title} to ${title}`
    );
    return null;
  },
});

export const setIcon = mutation({
  args: {
    artifactId: v.id("artifacts"),
    icon: v.string(),
    accent: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { app, artifact, viewer } = await manageable(ctx, args.artifactId);
    const next = {
      ...app,
      icon: args.icon,
      accent: args.accent ?? app.accent,
    } as AppDefinition;
    if (next.icon === app.icon && next.accent === app.accent) {
      return null;
    }
    await saveVersion(ctx, { artifact, viewer, next, note: "New icon" });
    return null;
  },
});

/** A copy of the app with its own records (copied in batches after this). */
export const duplicate = mutation({
  args: { artifactId: v.id("artifacts") },
  returns: v.object({ artifactId: v.id("artifacts"), title: v.string() }),
  handler: async (ctx, args) => {
    const { app, artifact, viewer } = await manageable(ctx, args.artifactId);
    const stored = storedApp({
      ...app,
      name: copyName(app.name, APP_NAME_MAX),
    });
    const now = Date.now();
    const author = userOf(viewer);
    const copyId = await ctx.db.insert("artifacts", {
      organizationId: artifact.organizationId,
      threadId: artifact.threadId,
      title: stored.app.name,
      kind: "app",
      createdBy: author,
      createdAt: now,
      updatedAt: now,
      latestVersion: 1,
      onRowAdded: artifact.onRowAdded ?? "nothing",
      rowCount: 0,
      app: stored.card,
    });
    await ctx.db.insert("artifactVersions", {
      artifactId: copyId,
      organizationId: artifact.organizationId,
      version: 1,
      content: stored.content,
      authorKey: author,
      note: `Copied from "${artifact.title}"`,
      createdAt: now,
    });
    if ((artifact.rowCount ?? 0) > 0) {
      await ctx.scheduler.runAfter(0, internal.appLifecycle.copyRecords, {
        from: artifact._id,
        to: copyId,
        cursor: null,
      });
    }
    await audit(
      ctx,
      viewer,
      artifact,
      "apps_duplicate",
      `Duplicated ${artifact.title}`
    );
    return { artifactId: copyId, title: stored.app.name };
  },
});

export const copyRecords = internalMutation({
  args: {
    from: v.id("artifacts"),
    to: v.id("artifacts"),
    cursor: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const target = await ctx.db.get("artifacts", args.to);
    if (!(target && isLive(target))) {
      return null;
    }
    const batch = await ctx.db
      .query("artifactRows")
      .withIndex("by_artifactId_and_createdAt", (q) =>
        q.eq("artifactId", args.from)
      )
      .paginate({ cursor: args.cursor, numItems: CASCADE_BATCH });
    for (const row of batch.page) {
      // biome-ignore lint/performance/noAwaitInLoops: one batch, in order.
      await ctx.db.insert("artifactRows", {
        artifactId: args.to,
        organizationId: target.organizationId,
        ...(row.collection === undefined ? {} : { collection: row.collection }),
        values: row.values,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
    }
    const last = batch.page.at(-1);
    await ctx.db.patch("artifacts", args.to, {
      rowCount: (target.rowCount ?? 0) + batch.page.length,
      ...(last
        ? { lastRowAt: Math.max(target.lastRowAt ?? 0, last.createdAt) }
        : {}),
    });
    if (!batch.isDone) {
      await ctx.scheduler.runAfter(0, internal.appLifecycle.copyRecords, {
        ...args,
        cursor: batch.continueCursor,
      });
    }
    return null;
  },
});

// ---- Archive and restore ---------------------------------------------------------------

const audit = async (
  ctx: MutationCtx,
  viewer: Viewer,
  artifact: Doc<"artifacts">,
  tool: string,
  line: string,
  after?: Record<string, unknown>
) =>
  await recordAudit(ctx, {
    organizationId: artifact.organizationId,
    tool,
    actor: { kind: "user", userId: viewer.userId },
    target: { kind: "app", ref: artifact._id, label: artifact.title },
    summary: line,
    ...(after ? { after } : {}),
    outcome: "ok",
  });

/** Hides the app from Apps (and agents' lists); it's kept until restored or deleted. */
export const archive = mutation({
  args: { artifactId: v.id("artifacts") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { artifact, viewer } = await manageable(ctx, args.artifactId);
    if (artifact.archivedAt !== undefined) {
      return null;
    }
    await ctx.db.patch("artifacts", artifact._id, {
      archivedAt: Date.now(),
      archivedBy: userOf(viewer),
    });
    await audit(
      ctx,
      viewer,
      artifact,
      "apps_archive",
      `Archived ${artifact.title}`
    );
    return null;
  },
});

export const restore = mutation({
  args: { artifactId: v.id("artifacts") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { artifact, viewer } = await requireViewable(ctx, args.artifactId);
    if (artifact.archivedAt === undefined) {
      return null;
    }
    await ctx.db.patch("artifacts", artifact._id, {
      archivedAt: undefined,
      archivedBy: undefined,
    });
    await audit(
      ctx,
      viewer,
      artifact,
      "apps_restore",
      `Restored ${artifact.title}`
    );
    return null;
  },
});

// ---- Delete --------------------------------------------------------------------------

const pauseForDeletedApp = async (
  ctx: MutationCtx,
  routine: Doc<"routines">
) => {
  if (routine.status === "paused" && routine.pauseReason === "app_deleted") {
    return;
  }
  await cancelRoutineJob(ctx, routine);
  await ctx.db.patch("routines", routine._id, {
    status: "paused",
    pauseReason: "app_deleted",
    nextRunAt: undefined,
    nextRunJobId: undefined,
    updatedAt: Date.now(),
  });
  await notifyRoutineStopped(ctx, routine, "app_deleted");
};

/**
 * Deletes an app: hidden now, its records, versions and settings removed in
 * batches after. More than TYPED_CONFIRM_OVER records: `confirm` must be its
 * name. `forgetDatabases`: connections only this app used, forgotten on
 * this computer too.
 */
export const remove = mutation({
  args: {
    artifactId: v.id("artifacts"),
    confirm: v.optional(v.string()),
    forgetDatabases: v.optional(v.array(v.id("databaseConnections"))),
  },
  returns: v.object({ records: v.number(), routinesPaused: v.number() }),
  handler: async (ctx, args) => {
    const { app, artifact, viewer } = await manageable(ctx, args.artifactId);
    const records = artifact.rowCount ?? 0;
    if (
      needsTypedConfirm(records) &&
      !confirmMatches(args.confirm ?? "", artifact.title)
    ) {
      return refuse(
        `"${artifact.title}" holds ${records} records: type its name to delete it.`
      );
    }
    const now = Date.now();
    await ctx.db.patch("artifacts", artifact._id, { deletingAt: now });
    await ctx.db.insert("deletedApps", {
      organizationId: artifact.organizationId,
      artifactId: artifact._id,
      title: artifact.title,
      deletedBy: userOf(viewer),
      deletedAt: now,
      records,
      done: false,
    });
    const routines = await routinesFor(
      ctx,
      artifact.organizationId,
      artifact._id
    );
    for (const routine of routines) {
      // biome-ignore lint/performance/noAwaitInLoops: a few routines, each its own job.
      await pauseForDeletedApp(ctx, routine);
    }
    const wanted = new Set(args.forgetDatabases ?? []);
    if (wanted.size > 0) {
      const others = await otherApps(
        ctx,
        artifact.organizationId,
        artifact._id
      );
      const ours = await databasesOf(ctx, artifact.organizationId, app, others);
      const forget = ours
        .filter((row) => wanted.has(row._id) && !row.usedElsewhere)
        .map((row) => row._id);
      if (forget.length > 0) {
        await ctx.scheduler.runAfter(0, internal.appLifecycle.forgetDatabases, {
          organizationId: artifact.organizationId,
          ids: forget,
        });
      }
    }
    await ctx.scheduler.runAfter(0, internal.appLifecycle.cascade, {
      artifactId: artifact._id,
    });
    await audit(
      ctx,
      viewer,
      artifact,
      "apps_delete",
      `Deleted ${artifact.title}`,
      {
        records,
        versions: artifact.latestVersion,
        routinesPaused: routines.length,
      }
    );
    return { records, routinesPaused: routines.length };
  },
});

const markDone = async (ctx: MutationCtx, artifactId: Id<"artifacts">) => {
  const tombstone = await ctx.db
    .query("deletedApps")
    .withIndex("by_artifactId", (q) => q.eq("artifactId", artifactId))
    .first();
  if (tombstone && !tombstone.done) {
    await ctx.db.patch("deletedApps", tombstone._id, { done: true });
  }
};

/** One batch of a delete: records, then versions, then settings and the app itself. */
export const cascade = internalMutation({
  args: { artifactId: v.id("artifacts") },
  returns: v.union(v.literal("more"), v.literal("done")),
  handler: async (ctx, args) => {
    const artifact = await ctx.db.get("artifacts", args.artifactId);
    if (!artifact) {
      await markDone(ctx, args.artifactId);
      return "done";
    }
    if (isLive(artifact)) {
      return "done";
    }
    const again = async () => {
      await ctx.scheduler.runAfter(0, internal.appLifecycle.cascade, args);
      return "more" as const;
    };
    const rows = await ctx.db
      .query("artifactRows")
      .withIndex("by_artifactId_and_createdAt", (q) =>
        q.eq("artifactId", artifact._id)
      )
      .take(CASCADE_BATCH);
    for (const row of rows) {
      // biome-ignore lint/performance/noAwaitInLoops: one batch.
      await ctx.db.delete("artifactRows", row._id);
    }
    if (rows.length === CASCADE_BATCH) {
      return await again();
    }
    const versions = await ctx.db
      .query("artifactVersions")
      .withIndex("by_artifactId_and_version", (q) =>
        q.eq("artifactId", artifact._id)
      )
      .take(CASCADE_BATCH);
    for (const version of versions) {
      // biome-ignore lint/performance/noAwaitInLoops: one batch.
      await ctx.db.delete("artifactVersions", version._id);
    }
    if (versions.length === CASCADE_BATCH) {
      return await again();
    }
    const settings = await ctx.db
      .query("appDataSettings")
      .withIndex("by_artifactId", (q) => q.eq("artifactId", artifact._id))
      .take(CASCADE_BATCH);
    for (const setting of settings) {
      // biome-ignore lint/performance/noAwaitInLoops: one per person at most.
      await ctx.db.delete("appDataSettings", setting._id);
    }
    await ctx.db.delete("artifacts", artifact._id);
    await markDone(ctx, artifact._id);
    return "done";
  },
});

/** Forgets database connections on this computer (their encrypted details) and here. */
export const forgetDatabases = internalAction({
  args: {
    organizationId: v.string(),
    ids: v.array(v.id("databaseConnections")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    for (const id of args.ids) {
      if (isDesktop() && workerConfigured()) {
        // biome-ignore lint/performance/noAwaitInLoops: one runtime call each, few.
        await databaseRequest("forget", { id }).catch(() => undefined);
      }
      await ctx.runMutation(internal.databases.dropRow, {
        id,
        organizationId: args.organizationId,
      });
    }
    return null;
  },
});

// ---- Export -------------------------------------------------------------------------------

/** A page of an app's own records, oldest first (Export data: CSV or JSON). */
export const exportPage = query({
  args: {
    artifactId: v.id("artifacts"),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(
      v.object({
        _id: v.id("artifactRows"),
        collection: v.string(),
        values: rowValuesValidator,
        createdAt: v.number(),
        updatedAt: v.number(),
      })
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const found = await viewable(ctx, args.artifactId);
    if (!(found && isAppKind(found.artifact.kind))) {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const result = await ctx.db
      .query("artifactRows")
      .withIndex("by_artifactId_and_createdAt", (q) =>
        q.eq("artifactId", args.artifactId)
      )
      .paginate({
        ...args.paginationOpts,
        numItems: Math.min(args.paginationOpts.numItems, EXPORT_PAGE_MAX),
      });
    return {
      page: result.page.map((row) => ({
        _id: row._id,
        collection: row.collection ?? DEFAULT_COLLECTION,
        values: row.values,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});
