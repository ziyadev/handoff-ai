import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { action } from "./_generated/server";
import { isDesktop } from "./harnessFallback";
import {
  attemptErrorOf,
  desktopRequest,
  workerConfigured,
} from "./harnessWorker";

// Apps on the computer (desktop app, docs/desktop.md): whether agents can
// use them here, Stop / turn back on, and the computer's own permission
// settings (macOS Accessibility and Screen Recording). Which agents may use
// them is per agent (agentRoles.setDesktopApps). Every call goes to the
// local runtime (local/desktop.ts there).

const statusValidator = v.object({
  /** False: not the desktop app, the runtime isn't reachable, or no helper. */
  available: v.boolean(),
  /** "darwin", "win32", "linux"; "" when unknown. */
  platform: v.string(),
  /** Why apps can't be used here, in plain words. */
  reason: v.optional(v.string()),
  /** A person pressed Stop: agents can't act in apps until turned back on. */
  stopped: v.boolean(),
  /** The app an agent is using right now. */
  using: v.optional(v.string()),
});
type DesktopStatusView = typeof statusValidator.type;

const unavailable = (reason?: string): DesktopStatusView => ({
  available: false,
  platform: "",
  stopped: false,
  ...(reason ? { reason } : {}),
});

const statusOf = (json: Record<string, unknown>): DesktopStatusView => ({
  available: json.available === true,
  platform: typeof json.platform === "string" ? json.platform : "",
  stopped: json.stopped === true,
  ...(typeof json.reason === "string" ? { reason: json.reason } : {}),
  ...(typeof json.using === "string" ? { using: json.using } : {}),
});

/** A member of the active workspace (`manage`: may turn it back on). */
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
    throw new ConvexError("You don't have permission to change this.");
  }
};

const call = async (
  route: Parameters<typeof desktopRequest>[0],
  body: Record<string, unknown> = {}
): Promise<DesktopStatusView> => {
  if (!(isDesktop() && workerConfigured())) {
    return unavailable();
  }
  try {
    const json = await desktopRequest(route, body);
    return statusOf(json);
  } catch (error) {
    return unavailable(attemptErrorOf(error).message);
  }
};

/** Whether agents can use apps on this computer now. */
export const status = action({
  args: {},
  returns: statusValidator,
  handler: async (ctx) => {
    await requireMember(ctx, false);
    return await call("status");
  },
});

/** Stop: no agent acts in an app until turned back on. Anyone may stop. */
export const stop = action({
  args: {},
  returns: statusValidator,
  handler: async (ctx) => {
    await requireMember(ctx, false);
    return await call("stop");
  },
});

/** Turns agents' use of apps back on after a Stop. */
export const resume = action({
  args: {},
  returns: statusValidator,
  handler: async (ctx) => {
    await requireMember(ctx, true);
    return await call("resume");
  },
});

/**
 * Opens the computer's own setting that lets Handoff see and use apps
 * (macOS: Accessibility, or Screen Recording with `pane`; Linux: turns on
 * the desktop's accessibility support). The person still says yes there.
 */
export const openSettings = action({
  args: {
    pane: v.optional(v.union(v.literal("accessibility"), v.literal("screen"))),
  },
  returns: statusValidator,
  handler: async (ctx, { pane }) => {
    await requireMember(ctx, false);
    return await call("settings", pane ? { pane } : {});
  },
});
