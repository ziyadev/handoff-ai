import { Migrations } from "@convex-dev/migrations";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { DataModel, Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import {
  isClosedThread,
  orchestratorTurnRunning,
  sessionIsActive,
} from "./agentActivity";
import { appendMemoryLine } from "./agentFiles";
import { appCardOf, appOfContent } from "./appContent";
import { DEFAULT_COLLECTION } from "./appModel";
import { RETIRED_ESCALATION_KEYS } from "./budgetModel";
import { settleLead } from "./orchestratorWake";
import { permissionsFromCapabilities } from "./permissions";
import { normalizeTheme } from "./preferences";
import { triggerOf } from "./routineModel";
import { describeWhen } from "./routineWhenModel";
import schema from "./schema";
import { defaultRoleTextPatch, seedMatchFor } from "./teamSeed";
import { involvedUsers, threadAgents, workspaceMembers } from "./threadCore";
import { MAX_HUMAN_USERS, MAX_TIMELINE, withLeadTurn } from "./threadModel";
import { orchestratorDefaultMode } from "./threadPermissions";
import { listTodoRows, planCountFields } from "./threadTodos";

// Data migrations for app tables (component tables, e.g. Better Auth's, are
// owned by their components). Usage: docs/development.md "Migrations".
export const migrations = new Migrations<DataModel, typeof schema>(
  components.migrations,
  { schema }
);

// Generic runner: bunx convex run migrations:run '{fn: "migrations:<name>"}'
export const run = migrations.runner();

// Example pattern (a no-op): visits every thread in batches and patches
// nothing. Copy it for real migrations, e.g. backfilling a new optional field:
//   migrateOne: async (ctx, doc) => {
//     if (doc.priority === undefined) await ctx.db.patch(doc._id, { priority: "none" });
//   },
// or return the fields to patch: migrateOne: () => ({ legacyField: undefined })
export const exampleNoop = migrations.define({
  table: "threads",
  migrateOne: () => {
    // Nothing to change.
  },
});

// Theme presets: `theme` used to hold light/dark/system. Move that to `mode`,
// set the Handoff preset, and map the old default accent (indigo) to "theme"
// (Handoff's own primary is the refined indigo).
export const appearanceThemeToMode = migrations.define({
  table: "userPreferences",
  migrateOne: (_ctx, doc) => {
    const { theme, mode } = normalizeTheme(doc);
    if (theme === doc.theme && mode === doc.mode) {
      return;
    }
    return {
      theme,
      mode,
      ...(doc.accent === "indigo" ? { accent: "theme" as const } : {}),
    };
  },
});

// Signals: give seeded routing rules that can be expressed as conditions
// their `match` (rules still worded as seeded and without one).
export const seededRuleMatches = migrations.define({
  table: "orchestratorRules",
  migrateOne: (_ctx, doc) => {
    if (doc.match !== undefined) {
      return;
    }
    const match = seedMatchFor(doc);
    if (!match) {
      return;
    }
    return { match, revision: doc.revision + 1, updatedAt: Date.now() };
  },
});

// Threads: Handoff (not the worker) pushes the branch and opens the draft PR,
// so the seeded Fixer wording that told workers to push / open the PR made
// them report "I can't push". Rewords roles still carrying that sentence.
const OLD_FIXER_PUBLISHING =
  "Run the full test suite before pushing. Open the PR as a draft and link the thread.";
const NEW_FIXER_PUBLISHING =
  "Run the full test suite before you commit. Handoff pushes the branch and opens the draft PR.";
export const fixerPublishingWording = migrations.define({
  table: "agentRoles",
  migrateOne: (_ctx, doc) => {
    if (!doc.instructions.includes(OLD_FIXER_PUBLISHING)) {
      return;
    }
    return {
      instructions: doc.instructions.replace(
        OLD_FIXER_PUBLISHING,
        NEW_FIXER_PUBLISHING
      ),
      revision: doc.revision + 1,
      updatedAt: Date.now(),
    };
  },
});

// The default roles were coding helpers (Investigator, Fixer, Reviewer). A
// role still worded exactly as that seed moves to the business-first wording
// (teamSeed.defaultRoleTextPatch); anything a person edited stays. The
// desktop app does the same on every start (refreshDesktopRoleText).
export const defaultRoleWording = migrations.define({
  table: "agentRoles",
  migrateOne: (_ctx, doc) => {
    const patch = defaultRoleTextPatch(doc);
    if (!patch) {
      return;
    }
    return { ...patch, revision: doc.revision + 1, updatedAt: Date.now() };
  },
});

// Signals: existing workspaces' admin role gets the new `signal:manage`
// capability (owners have every statement; new workspaces get it from
// DEFAULT_ROLE_CAPABILITIES). Organization roles live in the Better Auth
// component, so this pages through them itself. Idempotent.
// Run: bunx convex run migrations:grantSignalManage
export const grantSignalManage = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ updated: v.number(), isDone: v.boolean() }),
  handler: async (ctx, { cursor }) => {
    const result = await ctx.runMutation(
      components.betterAuth.workspace.grantToRoles,
      {
        roles: ["admin"],
        grants: permissionsFromCapabilities(["signal:manage"]),
        cursor: cursor ?? null,
      }
    );
    if (!result.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.grantSignalManage, {
        cursor: result.continueCursor,
      });
    }
    return { updated: result.updated, isDone: result.isDone };
  },
});

// Threads: backfill `humanUserIds` ("My threads") from each thread's creator
// and the people its timeline involves (authors, actors, approvers,
// @mentions), oldest first. Threads that already have it are skipped.
export const threadHumanUsers = migrations.define({
  table: "threads",
  migrateOne: async (ctx, doc) => {
    if (doc.humanUserIds !== undefined) {
      return;
    }
    const agents = await threadAgents(ctx, doc._id);
    const members = await workspaceMembers(
      ctx,
      doc.organizationId,
      agents.map((agent) => agent.key)
    );
    const userByHandle = new Map(
      members.map((member) => [member.handle, member.userId])
    );
    const activities = await ctx.db
      .query("threadActivities")
      .withIndex("by_threadId_and_at", (q) => q.eq("threadId", doc._id))
      .take(MAX_TIMELINE);
    const ids = new Set<string>(doc.createdBy ? [doc.createdBy] : []);
    for (const activity of activities) {
      for (const id of involvedUsers(activity, userByHandle)) {
        ids.add(id);
      }
    }
    return { humanUserIds: [...ids].slice(0, MAX_HUMAN_USERS) };
  },
});

// Permission modes: orchestrators' legacy `autonomy` becomes
// `defaultPermissionMode`, mapped to the mode it was already enforced as
// (suggest -> default, ask -> acceptEdits, autonomous -> bypassPermissions),
// so no thread changes behavior. Reads fall back the same way until it runs.
// Only the lead's mode is read (threads follow their lead), so specialists
// just lose the legacy field.
export const orchestratorAutonomyToMode = migrations.define({
  table: "orchestrators",
  migrateOne: (_ctx, doc) => {
    if (!doc.isLead) {
      return doc.autonomy === undefined &&
        doc.defaultPermissionMode === undefined
        ? undefined
        : { autonomy: undefined, defaultPermissionMode: undefined };
    }
    if (doc.autonomy === undefined && doc.defaultPermissionMode !== undefined) {
      return;
    }
    return {
      defaultPermissionMode: orchestratorDefaultMode(doc),
      autonomy: undefined,
    };
  },
});

// Budgets are gone: drop the old caps from roles, orchestrators and threads
// (the schema keeps the fields optional so rows not yet migrated validate),
// the retired "Budget warning" escalation, and the lead's `over-budget`
// recall policy (now `manual`). Idempotent: rows already clean are skipped.
export const dropRoleBudgets = migrations.define({
  table: "agentRoles",
  migrateOne: (_ctx, doc) =>
    doc.budgetPerSessionUsd === undefined
      ? undefined
      : { budgetPerSessionUsd: undefined },
});

// The per-agent "Can use the web browser" switch is gone: every agent gets
// the browser on the desktop app. Clears the old flag. Idempotent.
export const dropRoleBrowserFlag = migrations.define({
  table: "agentRoles",
  migrateOne: (_ctx, doc) =>
    doc.browser === undefined ? undefined : { browser: undefined },
});

export const dropOrchestratorBudgets = migrations.define({
  table: "orchestrators",
  migrateOne: (_ctx, doc) => {
    const escalations = doc.escalations.filter(
      (item) => !RETIRED_ESCALATION_KEYS.has(item.key)
    );
    const hasCaps =
      doc.perThreadCapUsd !== undefined ||
      doc.monthlyCapUsd !== undefined ||
      doc.warnAtPercent !== undefined;
    const overBudget = doc.recallPolicy === "over-budget";
    if (
      !(hasCaps || overBudget) &&
      escalations.length === doc.escalations.length
    ) {
      return;
    }
    return {
      perThreadCapUsd: undefined,
      monthlyCapUsd: undefined,
      warnAtPercent: undefined,
      escalations,
      ...(overBudget ? { recallPolicy: "manual" as const } : {}),
    };
  },
});

export const dropThreadBudgets = migrations.define({
  table: "threads",
  migrateOne: (_ctx, doc) =>
    doc.budgetLimitUsd === undefined
      ? undefined
      : { budgetLimitUsd: undefined },
});

// Board cards: backfill `planDone` / `planTotal` (threadTodos.ts
// syncPlanCounts keeps them current) on threads that have a plan. Threads
// without plan items stay unset (read as 0/0).
export const threadPlanCounts = migrations.define({
  table: "threads",
  migrateOne: async (ctx, doc) => {
    if (doc.planTotal !== undefined) {
      return;
    }
    const rows = await listTodoRows(ctx, doc._id);
    return rows.length > 0 ? planCountFields(rows) : undefined;
  },
});

/** A stale worker's status from its (ended or saved away) session. */
const staleWorkerStatus = (
  session: Doc<"sessions"> | null
): Doc<"threadAgents">["status"] => {
  if (session?.state === "failed") {
    return "error";
  }
  return session?.state === "suspended" ? "paused" : "done";
};

// "Working now": thread agents left `working` with nothing running (legacy
// leads inserted working and never settled, an old turn that outlived its
// replacement, workers whose session ended). Settles each one the way its
// end path would; rows with real activity (a turn running, an open session)
// are left alone. Idempotent.
export const settleStaleAgent = async (
  ctx: MutationCtx,
  doc: Doc<"threadAgents">
): Promise<Partial<Doc<"threadAgents">> | undefined> => {
  if (doc.status !== "working") {
    return;
  }
  const stored = await ctx.db.get("threads", doc.threadId);
  if (!stored) {
    return;
  }
  const thread = await withLeadTurn(ctx, stored);
  if (doc.kind === "worker") {
    const session = doc.sessionId
      ? await ctx.db.get("sessions", doc.sessionId)
      : null;
    if (sessionIsActive(session)) {
      return;
    }
    return {
      status: staleWorkerStatus(session),
      activity: session?.state === "suspended" ? "Paused" : "Stopped",
      activityStartedAt: undefined,
    };
  }
  if (orchestratorTurnRunning(doc, thread)) {
    return;
  }
  if (doc.orchestratorId === thread.leadOrchestratorId) {
    await settleLead(ctx, thread);
    return;
  }
  const agents = await threadAgents(ctx, thread._id);
  const ownWorkersBusy = agents.some(
    (agent) =>
      agent.kind === "worker" &&
      agent.delegatedByKey === doc.key &&
      agent.status === "working"
  );
  if (ownWorkersBusy && !isClosedThread(thread)) {
    return;
  }
  return {
    status: "done" as const,
    activity: "Idle",
    activityStartedAt: undefined,
  };
};

export const settleStaleWorkingAgents = migrations.define({
  table: "threadAgents",
  migrateOne: async (ctx, doc) => await settleStaleAgent(ctx, doc),
});

/** Update cards scanned per stopped session when backfilling `reportedAt`. */
const REPORTED_SCAN = 200;

/**
 * A stopped session's first update card in its run (start to end), for the
 * `reportedAt` backfill: sessions stopped after they reported, before the
 * field existed, still count as completed work. Bounded: an index range on
 * the thread's update cards in that window.
 */
export const reportedAtOf = async (
  ctx: MutationCtx,
  session: Doc<"sessions">
): Promise<number | undefined> => {
  const end = session.endedAt ?? session.updatedAt;
  const cards = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q
        .eq("threadId", session.threadId)
        .eq("type", "update")
        .gte("at", session.startedAt)
        .lte("at", end)
    )
    .take(REPORTED_SCAN);
  return cards.find(
    (row) => row.type === "update" && row.sessionId === session._id
  )?.at;
};

// Sessions: `reportedAt` (first delivered turn result) for stopped sessions
// that reported before the field existed (teamActivity role outcomes).
export const sessionReportedAt = migrations.define({
  table: "sessions",
  migrateOne: async (ctx, doc) => {
    if (doc.endReason !== "stopped" || doc.reportedAt !== undefined) {
      return;
    }
    const reportedAt = await reportedAtOf(ctx, doc);
    return reportedAt === undefined ? undefined : { reportedAt };
  },
});

// Threads: `actingUserId` (the requester new worker sessions run as, runAs.ts)
// for threads from before it existed: their creator, when that is a current
// member. Without it every delegation on an older thread would be blocked
// (`needs_connection`) unless the workspace has a key.
export const threadActingUser = migrations.define({
  table: "threads",
  migrateOne: async (ctx, doc) => {
    const { createdBy } = doc;
    if (doc.actingUserId !== undefined || !createdBy) {
      return;
    }
    const members = await workspaceMembers(ctx, doc.organizationId);
    return members.some((member) => member.userId === createdBy)
      ? { actingUserId: createdBy }
      : undefined;
  },
});

const WHITESPACE_RUN = /\s+/gu;

// An orchestrator's own facts and lessons become lines of its MEMORY.md
// (agentFileModel.ts) and are archived (restorable in the Memory tab).
// Shared entries stay where they are; ones that don't fit stay too.
const memoryRowToFile = async (
  ctx: MutationCtx,
  doc: Doc<"orchestratorMemories">
): Promise<boolean> => {
  if (doc.archived || doc.kind === "skill" || !doc.orchestratorId) {
    return false;
  }
  const orchestrator = await ctx.db.get("orchestrators", doc.orchestratorId);
  if (!orchestrator || orchestrator.archivedAt) {
    return false;
  }
  const line = `- ${doc.title}: ${doc.body.replace(WHITESPACE_RUN, " ").trim()}`;
  return await appendMemoryLine(ctx, orchestrator, line);
};

export const memoryToFiles = migrations.define({
  table: "orchestratorMemories",
  migrateOne: async (ctx, doc) => {
    if (await memoryRowToFile(ctx, doc)) {
      return { archived: true, updatedAt: Date.now() };
    }
  },
});

const MEMORY_BATCH = 100;

/**
 * The same move, safe to run again and again: the desktop host calls it on
 * every start (nobody runs migrations by hand there), so notes saved the old
 * way land in MEMORY.md too. One page per run; it schedules the next.
 */
export const memoryToFilesNow = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ moved: v.number(), done: v.boolean() }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query("orchestratorMemories")
      .paginate({ cursor: cursor ?? null, numItems: MEMORY_BATCH });
    let moved = 0;
    for (const doc of page.page) {
      // biome-ignore lint/performance/noAwaitInLoops: each row appends to the same MEMORY.md in order.
      if (await memoryRowToFile(ctx, doc)) {
        await ctx.db.patch("orchestratorMemories", doc._id, {
          archived: true,
          updatedAt: Date.now(),
        });
        moved += 1;
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.memoryToFilesNow, {
        cursor: page.continueCursor,
      });
    }
    return { moved, done: page.isDone };
  },
});

/** A routine saved before "When…": its words and preview, read from its trigger. */
const whenWordsPatch = (doc: Doc<"routines">) => {
  if (doc.when && doc.whenPreview) {
    return;
  }
  const { when, preview } = describeWhen(triggerOf(doc), doc.schedule);
  return {
    ...(doc.when ? {} : { when }),
    ...(doc.whenPreview ? {} : { whenPreview: preview }),
  };
};

// Routines before the single "When…" box: fill in `when` / `whenPreview`.
export const routineWhenWords = migrations.define({
  table: "routines",
  migrateOne: (_ctx, doc) => whenWordsPatch(doc),
});

const ROUTINE_BATCH = 100;

/**
 * The same, safe to run again and again: the desktop host calls it on every
 * start. One page per run; it schedules the next.
 */
export const routineWhenWordsNow = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ filled: v.number(), done: v.boolean() }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query("routines")
      .paginate({ cursor: cursor ?? null, numItems: ROUTINE_BATCH });
    let filled = 0;
    for (const doc of page.page) {
      const patch = whenWordsPatch(doc);
      if (patch) {
        // biome-ignore lint/performance/noAwaitInLoops: one patch per routine, at most a page.
        await ctx.db.patch("routines", doc._id, patch);
        filled += 1;
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.routineWhenWordsNow, {
        cursor: page.continueCursor,
      });
    }
    return { filled, done: page.isDone };
  },
});

// Runs every migration listed, in order (each is skipped once it has completed).
// Forms became apps (appModel.ts): every form artifact's versions are
// rewritten as app definitions (formToApp: the fields as the `entries`
// collection, a page with the form and its entries), the artifact's kind
// becomes "app" with its Apps card, and entries get `collection: "entries"`.
// Readers take both shapes meanwhile (appContent.appOfContent), so the
// "form" literals can be dropped from the validators in a later release.
const formVersionToApp = async (
  ctx: MutationCtx,
  doc: Doc<"artifactVersions">
): Promise<Partial<Doc<"artifactVersions">> | undefined> => {
  if (doc.content.kind !== "form") {
    return;
  }
  const artifact = await ctx.db.get("artifacts", doc.artifactId);
  const read = appOfContent(doc.content, artifact?.title ?? "App");
  return read.ok
    ? { content: { kind: "app", definition: JSON.stringify(read.app) } }
    : undefined;
};

const formArtifactToApp = async (
  ctx: MutationCtx,
  doc: Doc<"artifacts">
): Promise<Partial<Doc<"artifacts">> | undefined> => {
  if (doc.kind !== "form") {
    return;
  }
  const latest = await ctx.db
    .query("artifactVersions")
    .withIndex("by_artifactId_and_version", (q) =>
      q.eq("artifactId", doc._id).eq("version", doc.latestVersion)
    )
    .unique();
  const read = latest ? appOfContent(latest.content, doc.title) : null;
  return read?.ok ? { kind: "app", app: appCardOf(read.app) } : { kind: "app" };
};

export const formVersionsToApps = migrations.define({
  table: "artifactVersions",
  migrateOne: async (ctx, doc) => await formVersionToApp(ctx, doc),
});

export const formsToApps = migrations.define({
  table: "artifacts",
  migrateOne: async (ctx, doc) => await formArtifactToApp(ctx, doc),
});

export const formEntriesCollection = migrations.define({
  table: "artifactRows",
  migrateOne: (_ctx, doc) =>
    doc.collection === undefined
      ? { collection: DEFAULT_COLLECTION }
      : undefined,
});

const FORM_BATCH = 50;
const FORM_VERSIONS_MAX = 200;

/**
 * Forms to apps now, from the desktop host's start (convex-admin.ts
 * `formsToAppsNow`): a page of artifacts per run, the rest scheduled.
 * Entries keep no collection (read as `entries`); formEntriesCollection
 * backfills them in runAll.
 */
export const formsToAppsNow = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ converted: v.number(), done: v.boolean() }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query("artifacts")
      .paginate({ cursor: cursor ?? null, numItems: FORM_BATCH });
    let converted = 0;
    for (const doc of page.page) {
      if (doc.kind !== "form") {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: a few versions per form.
      const versions = await ctx.db
        .query("artifactVersions")
        .withIndex("by_artifactId_and_version", (q) =>
          q.eq("artifactId", doc._id)
        )
        .take(FORM_VERSIONS_MAX);
      for (const version of versions) {
        // biome-ignore lint/performance/noAwaitInLoops: one version at a time, in order.
        const patch = await formVersionToApp(ctx, version);
        if (patch) {
          await ctx.db.patch("artifactVersions", version._id, patch);
        }
      }
      const patch = await formArtifactToApp(ctx, doc);
      if (patch) {
        await ctx.db.patch("artifacts", doc._id, patch);
        converted += 1;
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.formsToAppsNow, {
        cursor: page.continueCursor,
      });
    }
    return { converted, done: page.isDone };
  },
});

// Append new migrations here and run: bunx convex run migrations:runAll
export const runAll = migrations.runner([
  internal.migrations.exampleNoop,
  internal.migrations.appearanceThemeToMode,
  internal.migrations.seededRuleMatches,
  internal.migrations.fixerPublishingWording,
  internal.migrations.defaultRoleWording,
  internal.migrations.threadHumanUsers,
  internal.migrations.orchestratorAutonomyToMode,
  internal.migrations.threadPlanCounts,
  internal.migrations.settleStaleWorkingAgents,
  internal.migrations.sessionReportedAt,
  internal.migrations.threadActingUser,
  internal.migrations.dropRoleBudgets,
  internal.migrations.dropOrchestratorBudgets,
  internal.migrations.dropThreadBudgets,
  internal.migrations.memoryToFiles,
  internal.migrations.dropRoleBrowserFlag,
  internal.migrations.routineWhenWords,
  internal.migrations.formVersionsToApps,
  internal.migrations.formsToApps,
  internal.migrations.formEntriesCollection,
]);
