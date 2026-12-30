import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { action, internalMutation, internalQuery } from "./_generated/server";
import { isDesktop } from "./harnessFallback";
import {
  attemptErrorOf,
  browserRequest,
  workerConfigured,
} from "./harnessWorker";

// Settings > Connections > Browser (desktop app, docs/browser.md): which
// browser agents use now (Handoff picks it: the person's own Chrome when it
// allows remote debugging, else the Handoff window), "Open Handoff browser"
// (log into sites once), and Chromium's download when the computer has no
// Chrome or Edge. Every call goes to the local runtime (browser.ts there).

const statusValidator = v.object({
  /** False: the runtime isn't reachable or this isn't the desktop app. */
  available: v.boolean(),
  /** The person's own browser agents use now ("Google Chrome"), or null. */
  yours: v.union(v.string(), v.null()),
  /** "Google Chrome", "Microsoft Edge", "Chromium"; null: none found. */
  browserName: v.union(v.string(), v.null()),
  running: v.boolean(),
  installing: v.boolean(),
  profileDir: v.string(),
  /**
   * The person's own browser through Handoff's extension (docs/browser.md
   * "Your own browser"): paired once in Settings, connected while it's on.
   */
  extension: v.object({
    paired: v.boolean(),
    connected: v.boolean(),
    /** "Google Chrome", "Microsoft Edge", "Brave", while connected. */
    browser: v.optional(v.string()),
    /** The unpacked extension Settings points to ("Load unpacked"). */
    folder: v.optional(v.string()),
  }),
  /** What went wrong last, in plain words. */
  error: v.optional(v.string()),
});
type BrowserStatusView = typeof statusValidator.type;

const unavailable = (error?: string): BrowserStatusView => ({
  available: false,
  yours: null,
  browserName: null,
  running: false,
  installing: false,
  profileDir: "",
  extension: { paired: false, connected: false },
  ...(error ? { error } : {}),
});

const extensionOf = (raw: unknown): BrowserStatusView["extension"] => {
  const record =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>)
      : {};
  return {
    paired: record.paired === true,
    connected: record.connected === true,
    ...(typeof record.browser === "string" ? { browser: record.browser } : {}),
    ...(typeof record.folder === "string" ? { folder: record.folder } : {}),
  };
};

const statusOf = (json: Record<string, unknown>): BrowserStatusView => {
  const browser =
    typeof json.browser === "object" && json.browser !== null
      ? (json.browser as { name?: unknown })
      : null;
  const refused =
    json.ok === false && typeof json.message === "string"
      ? json.message
      : undefined;
  const error =
    refused ??
    (typeof json.lastError === "string" ? json.lastError : undefined);
  return {
    available: true,
    yours: typeof json.yours === "string" ? json.yours : null,
    browserName: typeof browser?.name === "string" ? browser.name : null,
    running: json.running === true,
    installing: json.installing === true,
    profileDir: typeof json.profileDir === "string" ? json.profileDir : "",
    extension: extensionOf(json.extension),
    ...(error ? { error } : {}),
  };
};

/** A member of the active workspace (`manage`: may change the setting). */
const requireMember = async (
  ctx: ActionCtx,
  manage: boolean
): Promise<void> => {
  const viewer: { canManage: boolean } | null = await ctx.runQuery(
    internal.repositories.viewer,
    {}
  );
  if (!viewer) {
    throw new ConvexError("No active workspace.");
  }
  if (manage && !viewer.canManage) {
    throw new ConvexError("You don't have permission to change connections.");
  }
};

const call = async (
  route: Parameters<typeof browserRequest>[0],
  body: Record<string, unknown> = {}
): Promise<BrowserStatusView> => {
  if (!(isDesktop() && workerConfigured())) {
    return unavailable();
  }
  try {
    const json = await browserRequest(route, body);
    if (json.ok === false && route !== "status") {
      // The action failed: say why, with the status as it is now.
      const now = await browserRequest("status");
      return {
        ...statusOf(now),
        error:
          typeof json.message === "string"
            ? json.message
            : "The browser didn't start.",
      };
    }
    return statusOf(json);
  } catch (error) {
    return unavailable(attemptErrorOf(error).message);
  }
};

/** The Handoff browser's state on this computer. */
export const status = action({
  args: {},
  returns: statusValidator,
  handler: async (ctx) => {
    await requireMember(ctx, false);
    return await call("status");
  },
});

/**
 * "Open Handoff browser": its window (on `url` when given), where the user
 * logs into the sites agents should use. Any member may; it opens a window.
 */
export const open = action({
  args: { url: v.optional(v.string()) },
  returns: statusValidator,
  handler: async (ctx, args) => {
    await requireMember(ctx, false);
    return await call("open", args.url ? { url: args.url } : {});
  },
});

/** Downloads Chromium for the Handoff browser (no Chrome or Edge found). */
export const install = action({
  args: {},
  returns: statusValidator,
  handler: async (ctx) => {
    await requireMember(ctx, true);
    return await call("install");
  },
});

// ---- Your own browser, through Handoff's extension ----------------------------------
// Settings > Connections > Web browser: install the extension, connect
// (pair) it, and the check (connected, a tab in a named group, reads the
// page, keeps sign-ins). docs/browser.md "Your own browser".

const browserNameArg = v.optional(
  v.union(v.literal("Chrome"), v.literal("Edge"), v.literal("Brave"))
);

/** The runtime's answer, or why there is none. */
const extensionCall = async (
  route: "extension/check" | "extension/install" | "extension/pair",
  body: Record<string, unknown>
): Promise<Record<string, unknown>> => {
  if (!(isDesktop() && workerConfigured())) {
    return { ok: false, message: "Only on the Handoff desktop app." };
  }
  try {
    return await browserRequest(route, body);
  } catch (error) {
    return { ok: false, message: attemptErrorOf(error).message };
  }
};

const messageOf = (json: Record<string, unknown>): string | undefined =>
  json.ok === false && typeof json.message === "string"
    ? json.message
    : undefined;

/**
 * Install: the browser's extensions page opens, and the folder to load
 * (Developer mode > Load unpacked) shows in the file manager.
 */
export const installExtension = action({
  args: { browser: browserNameArg },
  returns: v.object({
    opened: v.boolean(),
    folder: v.optional(v.string()),
    error: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    await requireMember(ctx, true);
    const json = await extensionCall("extension/install", {
      ...(args.browser ? { browser: args.browser } : {}),
    });
    const error = messageOf(json);
    return {
      opened: json.opened === true,
      ...(typeof json.folder === "string" ? { folder: json.folder } : {}),
      ...(error ? { error } : {}),
    };
  },
});

/** Connect: a fresh pairing opens in the person's browser, where the extension takes it. */
export const connectExtension = action({
  args: { browser: browserNameArg },
  returns: v.object({ opened: v.boolean(), error: v.optional(v.string()) }),
  handler: async (ctx, args) => {
    await requireMember(ctx, true);
    const json = await extensionCall("extension/pair", {
      ...(args.browser ? { browser: args.browser } : {}),
    });
    const error = messageOf(json);
    return { opened: json.opened === true, ...(error ? { error } : {}) };
  },
});

const checkStepValidator = v.object({
  id: v.union(
    v.literal("connected"),
    v.literal("group"),
    v.literal("read"),
    v.literal("signins")
  ),
  ok: v.boolean(),
  text: v.string(),
});
type CheckStep = typeof checkStepValidator.type;
const CHECK_STEPS = new Set(["connected", "group", "read", "signins"]);

const stepsOf = (raw: unknown): CheckStep[] =>
  (Array.isArray(raw) ? raw : []).flatMap((item: unknown) => {
    const step = item as Partial<CheckStep> | null;
    return step &&
      typeof step.id === "string" &&
      CHECK_STEPS.has(step.id) &&
      typeof step.text === "string"
      ? [{ id: step.id, ok: step.ok === true, text: step.text }]
      : [];
  });

/** The check: green "Connected · working", or one line on what to fix. */
export const checkExtension = action({
  args: {},
  returns: v.object({
    ok: v.boolean(),
    problem: v.optional(v.string()),
    steps: v.array(checkStepValidator),
  }),
  handler: async (ctx) => {
    await requireMember(ctx, false);
    const json = await extensionCall("extension/check", {});
    const check =
      typeof json.check === "object" && json.check !== null
        ? (json.check as Record<string, unknown>)
        : {};
    const problem =
      messageOf(json) ??
      (typeof check.problem === "string" ? check.problem : undefined);
    return {
      ok: check.ok === true,
      ...(problem ? { problem } : {}),
      steps: stepsOf(check.steps),
    };
  },
});

/** Disconnect: the browser is forgotten; agents use the Handoff browser. */
export const disconnectExtension = action({
  args: {},
  returns: statusValidator,
  handler: async (ctx) => {
    await requireMember(ctx, true);
    return await call("extension/unpair");
  },
});

// ---- The sign-in card (browserSigninModel.ts) ---------------------------------------

const signinAnswerValidator = v.union(
  v.literal("done"),
  v.literal("decline"),
  v.literal("show")
);

/** A sign-in card of the workspace: what the runtime needs to answer it. */
export const signinCardOf = internalQuery({
  args: { activityId: v.id("threadActivities"), organizationId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      sessionId: v.id("sessions"),
      id: v.string(),
      waiting: v.boolean(),
    })
  ),
  handler: async (ctx, { activityId, organizationId }) => {
    const row = await ctx.db.get("threadActivities", activityId);
    if (
      row?.type !== "event" ||
      !row.signin ||
      row.organizationId !== organizationId
    ) {
      return null;
    }
    return {
      sessionId: row.signin.sessionId,
      id: row.signin.id,
      waiting: row.signin.state === "waiting",
    };
  },
});

/** The runtime no longer holds the request (it restarted): the card ends. */
export const endSigninCard = internalMutation({
  args: { activityId: v.id("threadActivities") },
  returns: v.null(),
  handler: async (ctx, { activityId }) => {
    const row = await ctx.db.get("threadActivities", activityId);
    if (row?.type === "event" && row.signin?.state === "waiting") {
      await ctx.db.patch("threadActivities", activityId, {
        signin: { ...row.signin, state: "cancelled", resolvedAt: Date.now() },
      });
    }
    return null;
  },
});

/**
 * The person's answer on a sign-in card: "I'm signed in" (`done`), "Not
 * now" (`decline`) or "Show me where" (`show`: the agent's tab again). The
 * runtime answers the agent's waiting call; its callback updates the card.
 */
export const answerSignin = action({
  args: {
    activityId: v.id("threadActivities"),
    answer: signinAnswerValidator,
  },
  returns: v.object({ ok: v.boolean(), message: v.optional(v.string()) }),
  handler: async (ctx, { activityId, answer }) => {
    const viewer: { organizationId: string } | null = await ctx.runQuery(
      internal.repositories.viewer,
      {}
    );
    if (!viewer) {
      throw new ConvexError("No active workspace.");
    }
    const card: { id: string; sessionId: string; waiting: boolean } | null =
      await ctx.runQuery(internal.browser.signinCardOf, {
        activityId,
        organizationId: viewer.organizationId,
      });
    if (!card) {
      throw new ConvexError("No such sign-in request.");
    }
    if (!card.waiting) {
      return { ok: true };
    }
    if (!(isDesktop() && workerConfigured())) {
      return { ok: false, message: "Open Handoff on this computer to answer." };
    }
    try {
      const json = await browserRequest("signin", {
        sessionId: card.sessionId,
        id: card.id,
        answer,
      });
      if (json.found === false) {
        await ctx.runMutation(internal.browser.endSigninCard, { activityId });
        return { ok: false, message: "The agent stopped waiting." };
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, message: attemptErrorOf(error).message };
    }
  },
});
