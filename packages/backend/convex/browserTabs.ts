import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import {
  action,
  env,
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import type { BrowserReport, ReportedTab } from "./browserTabsModel";
import {
  BROWSER_CONNECT_TEXT,
  browserTabView,
  CONNECT_CARD_MS,
  CONNECT_CARD_SCAN,
  MAX_REPORTED_TABS,
  MAX_THREAD_TABS,
  orchestratorAgentOf,
  parseBrowserReport,
} from "./browserTabsModel";
import { isDesktop } from "./harnessFallback";
import { isAuthorizedBearer } from "./harnessProtocol";
import {
  attemptErrorOf,
  browserRequest,
  workerConfigured,
} from "./harnessWorker";
import { ownsThread, threadReader } from "./threadAccess";
import { leadKey, postEvent } from "./threadCore";

// The Browser in a thread (browserTabsModel.ts): what the desktop runtime
// reports on `/browser/report`, the thread's tabs for its header, and a
// click on one bringing it to the front in the person's Chrome.

/** The largest report body read. */
const MAX_REPORT_BYTES = 256 * 1024;

const reportValidator = v.union(
  v.object({
    kind: v.literal("tabs"),
    key: v.string(),
    tabs: v.array(
      v.object({
        tabId: v.number(),
        title: v.string(),
        url: v.string(),
        favIconUrl: v.optional(v.string()),
      })
    ),
    acted: v.optional(v.object({ tabId: v.number(), at: v.number() })),
  }),
  v.object({
    kind: v.literal("not-connected"),
    key: v.string(),
    session: v.optional(v.string()),
  })
);

/**
 * The thread a runtime group key names: the Convex thread id (every
 * thread's agents share its group), or a session id when a run had no
 * thread (its own).
 */
const threadOfKey = async (
  ctx: MutationCtx,
  key: string
): Promise<Doc<"threads"> | null> => {
  const threadId = ctx.db.normalizeId("threads", key);
  if (threadId) {
    return await ctx.db.get("threads", threadId);
  }
  const sessionId = ctx.db.normalizeId("sessions", key);
  const session = sessionId ? await ctx.db.get("sessions", sessionId) : null;
  return session ? await ctx.db.get("threads", session.threadId) : null;
};

/** The agent whose call it was, from the runtime's session header. */
const actorOfSession = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  session: string | undefined
): Promise<string | undefined> => {
  const orchestrator = orchestratorAgentOf(session);
  if (orchestrator !== undefined) {
    // A specialist's key, else the thread's lead (as its messages are).
    return orchestrator || (await leadKey(ctx, thread));
  }
  const sessionId = session ? ctx.db.normalizeId("sessions", session) : null;
  const row = sessionId ? await ctx.db.get("sessions", sessionId) : null;
  return row?.agentKey;
};

/** The group's tabs as Chrome has them: open ones kept, gone ones closed. */
const applyTabs = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  tabs: readonly ReportedTab[],
  acted: { at: number; tabId: number } | undefined
): Promise<void> => {
  const now = Date.now();
  const rows = await ctx.db
    .query("browserTabs")
    .withIndex("by_threadId_and_openedAt", (q) => q.eq("threadId", thread._id))
    .order("desc")
    .take(MAX_THREAD_TABS + MAX_REPORTED_TABS);
  const byTab = new Map(rows.map((row) => [row.tabId, row]));
  const listed = new Set(tabs.map((tab) => tab.tabId));
  for (const tab of tabs) {
    const row = byTab.get(tab.tabId);
    const actedAt = acted?.tabId === tab.tabId ? acted.at : row?.actedAt;
    const fields = {
      title: tab.title,
      url: tab.url,
      favIconUrl: tab.favIconUrl,
      state: "open" as const,
      ...(actedAt === undefined ? {} : { actedAt }),
    };
    if (!row) {
      // biome-ignore lint/performance/noAwaitInLoops: one row per tab, bounded
      await ctx.db.insert("browserTabs", {
        organizationId: thread.organizationId,
        threadId: thread._id,
        tabId: tab.tabId,
        openedAt: now,
        ...fields,
      });
      continue;
    }
    const same =
      row.state === "open" &&
      row.title === fields.title &&
      row.url === fields.url &&
      row.favIconUrl === fields.favIconUrl &&
      row.actedAt === actedAt;
    if (!same) {
      await ctx.db.patch("browserTabs", row._id, {
        ...fields,
        closedAt: undefined,
        ...(row.state === "closed" ? { openedAt: now } : {}),
      });
    }
  }
  for (const row of rows) {
    if (row.state === "open" && !listed.has(row.tabId)) {
      // biome-ignore lint/performance/noAwaitInLoops: bounded by MAX_THREAD_TABS
      await ctx.db.patch("browserTabs", row._id, {
        state: "closed",
        closedAt: now,
      });
    }
  }
  // Past the bound: the oldest closed tabs go (rows are newest first).
  const inserted = tabs.filter((tab) => !byTab.has(tab.tabId)).length;
  const extra = rows.length + inserted - MAX_THREAD_TABS;
  if (extra > 0) {
    const closed = rows.filter((row) => !listed.has(row.tabId)).slice(-extra);
    for (const row of closed) {
      // biome-ignore lint/performance/noAwaitInLoops: bounded
      await ctx.db.delete("browserTabs", row._id);
    }
  }
};

/**
 * An agent's call was refused for no Browser: the thread's card, unless
 * one was posted a moment ago (its agents may try several times).
 */
const postConnectCard = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  session: string | undefined
): Promise<void> => {
  const recent = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "event")
    )
    .order("desc")
    .take(CONNECT_CARD_SCAN);
  const since = Date.now() - CONNECT_CARD_MS;
  const posted = recent.some(
    (row) =>
      row.type === "event" && row.kind === "browser-connect" && row.at > since
  );
  if (posted) {
    return;
  }
  const actorId = await actorOfSession(ctx, thread, session);
  await postEvent(ctx, thread, {
    ...(actorId ? { actorId } : {}),
    kind: "browser-connect",
    text: BROWSER_CONNECT_TEXT,
  });
};

/** One runtime report (`/browser/report`). */
export const report = internalMutation({
  args: { report: reportValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    const body: BrowserReport = args.report;
    const thread = await threadOfKey(ctx, body.key);
    if (!thread) {
      return null;
    }
    if (body.kind === "tabs") {
      await applyTabs(ctx, thread, body.tabs, body.acted);
      return null;
    }
    await postConnectCard(ctx, thread, body.session);
    return null;
  },
});

const reportError = (status: number, message: string): Response =>
  Response.json({ ok: false, message }, { status });

/** `/browser/report` (bearer SERVICE_SECRET): what the runtime tells. */
export const handleBrowserReport = async (
  ctx: Pick<ActionCtx, "runMutation">,
  request: Request
): Promise<Response> => {
  const secret = env.SERVICE_SECRET;
  if (!secret) {
    return reportError(503, "SERVICE_SECRET is not set on this deployment.");
  }
  if (
    !(await isAuthorizedBearer(request.headers.get("Authorization"), secret))
  ) {
    return reportError(401, "Invalid bearer token.");
  }
  const text = await request.text();
  if (text.length > MAX_REPORT_BYTES) {
    return reportError(413, "Body too large.");
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return reportError(400, "Invalid JSON.");
  }
  const parsed = parseBrowserReport(json);
  if (!parsed) {
    return reportError(400, "Invalid report.");
  }
  await ctx.runMutation(internal.browserTabs.report, { report: parsed });
  return Response.json({ ok: true });
};

/** The thread's tabs, newest first (bounded): the header's Tabs strip. */
export const forThread = query({
  args: { threadId: v.id("threads") },
  returns: v.array(browserTabView),
  handler: async (ctx, { threadId }) => {
    const actor = await threadReader(ctx);
    if (!(await ownsThread(ctx, actor, threadId))) {
      return [];
    }
    const rows = await ctx.db
      .query("browserTabs")
      .withIndex("by_threadId_and_openedAt", (q) => q.eq("threadId", threadId))
      .order("desc")
      .take(MAX_THREAD_TABS);
    return rows.map((row) => ({
      id: row._id,
      tabId: row.tabId,
      title: row.title,
      url: row.url,
      state: row.state,
      openedAt: row.openedAt,
      ...(row.favIconUrl ? { favIconUrl: row.favIconUrl } : {}),
      ...(row.actedAt === undefined ? {} : { actedAt: row.actedAt }),
      ...(row.closedAt === undefined ? {} : { closedAt: row.closedAt }),
    }));
  },
});

/** A tab of the viewer's workspace, by its row. */
export const tabOf = internalQuery({
  args: { id: v.id("browserTabs") },
  returns: v.union(
    v.null(),
    v.object({
      threadId: v.id("threads"),
      tabId: v.number(),
      open: v.boolean(),
    })
  ),
  handler: async (ctx, { id }) => {
    const actor = await threadReader(ctx);
    const row = await ctx.db.get("browserTabs", id);
    if (!(actor && row) || row.organizationId !== actor.organizationId) {
      return null;
    }
    return {
      threadId: row.threadId,
      tabId: row.tabId,
      open: row.state === "open",
    };
  },
});

/** A click on a tab in the strip: it comes to the front in the person's Chrome. */
export const focusTab = action({
  args: { id: v.id("browserTabs") },
  returns: v.object({ ok: v.boolean(), message: v.optional(v.string()) }),
  handler: async (ctx, { id }) => {
    const tab: {
      open: boolean;
      tabId: number;
      threadId: Id<"threads">;
    } | null = await ctx.runQuery(internal.browserTabs.tabOf, { id });
    if (!tab) {
      throw new ConvexError("No such tab.");
    }
    if (!tab.open) {
      return { ok: false, message: "That tab is closed." };
    }
    if (!(isDesktop() && workerConfigured())) {
      return { ok: false, message: "Open Handoff on this computer." };
    }
    try {
      const json = await browserRequest("tab/focus", {
        key: tab.threadId,
        tabId: tab.tabId,
      });
      if (json.ok === false) {
        return {
          ok: false,
          message:
            typeof json.message === "string"
              ? json.message
              : "The Browser didn't answer.",
        };
      }
      return json.found === false
        ? { ok: false, message: "That tab is closed." }
        : { ok: true };
    } catch (error) {
      return { ok: false, message: attemptErrorOf(error).message };
    }
  },
});
