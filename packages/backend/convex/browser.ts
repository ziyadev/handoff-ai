import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { action } from "./_generated/server";
import { isDesktop } from "./harnessFallback";
import {
  attemptErrorOf,
  browserRequest,
  workerConfigured,
} from "./harnessWorker";

// Settings > Connections > Browser (desktop app, docs/browser.md): the
// Handoff browser's status, "Open Handoff browser" (log into sites once),
// which browser agents drive, and Chromium's download when the computer has
// no Chrome or Edge. Every call goes to the local runtime (browser.ts there).

const modeValidator = v.union(
  v.literal("handoff"),
  v.literal("my-chrome"),
  v.literal("claude-chrome")
);
type BrowserMode = typeof modeValidator.type;

const statusValidator = v.object({
  /** False: the runtime isn't reachable or this isn't the desktop app. */
  available: v.boolean(),
  mode: modeValidator,
  /** "Google Chrome", "Microsoft Edge", "Chromium"; null: none found. */
  browserName: v.union(v.string(), v.null()),
  running: v.boolean(),
  installing: v.boolean(),
  profileDir: v.string(),
  /** What went wrong last, in plain words. */
  error: v.optional(v.string()),
});
type BrowserStatusView = typeof statusValidator.type;

const MODES = new Set<string>(["handoff", "my-chrome", "claude-chrome"]);

const unavailable = (error?: string): BrowserStatusView => ({
  available: false,
  mode: "handoff",
  browserName: null,
  running: false,
  installing: false,
  profileDir: "",
  ...(error ? { error } : {}),
});

const statusOf = (json: Record<string, unknown>): BrowserStatusView => {
  const browser =
    typeof json.browser === "object" && json.browser !== null
      ? (json.browser as { name?: unknown })
      : null;
  const mode =
    typeof json.mode === "string" && MODES.has(json.mode)
      ? (json.mode as BrowserMode)
      : "handoff";
  const refused =
    json.ok === false && typeof json.message === "string"
      ? json.message
      : undefined;
  const error =
    refused ??
    (typeof json.lastError === "string" ? json.lastError : undefined);
  return {
    available: true,
    mode,
    browserName: typeof browser?.name === "string" ? browser.name : null,
    running: json.running === true,
    installing: json.installing === true,
    profileDir: typeof json.profileDir === "string" ? json.profileDir : "",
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

/** Which browser agents drive (Handoff's, the user's Chrome, Claude in Chrome). */
export const setMode = action({
  args: { mode: modeValidator },
  returns: statusValidator,
  handler: async (ctx, args) => {
    await requireMember(ctx, true);
    return await call("settings", { mode: args.mode });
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
