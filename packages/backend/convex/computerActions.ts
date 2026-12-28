import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalMutation, internalQuery } from "./_generated/server";
import {
  approvalText,
  commandRisk,
  DEFAULT_TIMEOUT_SECONDS,
  MAX_TIMEOUT_SECONDS,
  OUTPUT_MAX,
} from "./computerCommandModel";
import { isDesktop } from "./harnessFallback";
import {
  attemptErrorOf,
  computerRequest,
  workerConfigured,
} from "./harnessWorker";
import { threadReader } from "./threadAccess";
import { isChatThread } from "./threadModel";
import type { BlockAction } from "./uiBlockModel";

// "Do this on my computer" buttons (uiBlockModel.ts `run_on_computer`,
// computerCommandModel.ts): a person's click runs the command an agent
// attached, through the desktop runtime. Only a command stored on a message
// the person can see runs, never one the caller sends. What needs a yes is
// decided here, in code:
// - the first click of a sentence + command: the person confirms the plain
//   sentence once (remembered per person in `computerApprovals`);
// - a destructive command: confirmed on every click;
// - a blocked command: never runs.

type RunAction = Extract<BlockAction, { kind: "run_on_computer" }>;

const resultValidator = v.union(
  v.object({
    status: v.literal("confirm"),
    /** Confirm on every click (and why), not just the first time. */
    destructive: v.optional(v.string()),
  }),
  v.object({
    status: v.literal("done"),
    ok: v.boolean(),
    exitCode: v.union(v.number(), v.null()),
    output: v.string(),
    timedOut: v.boolean(),
  }),
  v.object({ status: v.literal("refused"), message: v.string() })
);
type RunResult = typeof resultValidator.type;

const ACTIVITY_WITH_BLOCKS = new Set(["message", "update", "report"]);

/** The button's action, when the viewer may see its message. */
export const buttonFor = internalQuery({
  args: {
    activityId: v.id("threadActivities"),
    block: v.number(),
    button: v.number(),
  },
  returns: v.union(
    v.object({
      userId: v.string(),
      organizationId: v.string(),
      action: v.any(),
    }),
    v.null()
  ),
  handler: async (ctx, args) => {
    const viewer = await threadReader(ctx);
    if (!viewer) {
      return null;
    }
    const activity = await ctx.db.get("threadActivities", args.activityId);
    if (
      !activity ||
      activity.organizationId !== viewer.organizationId ||
      !ACTIVITY_WITH_BLOCKS.has(activity.type)
    ) {
      return null;
    }
    const thread = await ctx.db.get("threads", activity.threadId);
    if (
      !thread ||
      thread.organizationId !== viewer.organizationId ||
      (isChatThread(thread) && thread.createdBy !== viewer.userId)
    ) {
      return null;
    }
    const blocks =
      "blocks" in activity
        ? (activity as Doc<"threadActivities"> & { blocks?: unknown[] }).blocks
        : undefined;
    const block = blocks?.[args.block] as
      | { buttons?: { action: BlockAction }[]; type: string }
      | undefined;
    const found =
      block?.type === "buttons" ? block.buttons?.[args.button] : undefined;
    if (found?.action.kind !== "run_on_computer") {
      return null;
    }
    return {
      userId: viewer.userId,
      organizationId: viewer.organizationId,
      action: found.action,
    };
  },
});

export const isApproved = internalQuery({
  args: { userId: v.string(), key: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("computerApprovals")
      .withIndex("by_userId_and_key", (q) =>
        q.eq("userId", args.userId).eq("key", args.key)
      )
      .unique();
    return row !== null;
  },
});

export const approve = internalMutation({
  args: { userId: v.string(), organizationId: v.string(), key: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("computerApprovals")
      .withIndex("by_userId_and_key", (q) =>
        q.eq("userId", args.userId).eq("key", args.key)
      )
      .unique();
    if (!row) {
      await ctx.db.insert("computerApprovals", {
        userId: args.userId,
        organizationId: args.organizationId,
        key: args.key,
        approvedAt: Date.now(),
      });
    }
    return null;
  },
});

const sha256Hex = async (text: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text)
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

const timeoutOf = (button: RunAction): number =>
  Math.min(
    Math.max(Math.round(button.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS), 1),
    MAX_TIMEOUT_SECONDS
  );

/** The runtime's answer as a result the button shows. */
const resultOf = (json: Record<string, unknown>): RunResult => {
  if (json.ok === false && typeof json.message === "string") {
    return { status: "refused", message: json.message };
  }
  const output = typeof json.output === "string" ? json.output : "";
  const exitCode = typeof json.exitCode === "number" ? json.exitCode : null;
  const timedOut = json.timedOut === true;
  return {
    status: "done",
    ok: exitCode === 0 && !timedOut,
    exitCode,
    output: output.slice(-OUTPUT_MAX),
    timedOut,
  };
};

/**
 * A person clicked a "do this on my computer" button (`confirmed`: they
 * said yes in the dialog). Answers `confirm` when the click needs a yes
 * first, else runs it and answers what came out.
 */
export const run = action({
  args: {
    activityId: v.id("threadActivities"),
    block: v.number(),
    button: v.number(),
    confirmed: v.boolean(),
  },
  returns: resultValidator,
  handler: async (ctx, args): Promise<RunResult> => {
    const found: {
      action: RunAction;
      organizationId: string;
      userId: string;
    } | null = await ctx.runQuery(internal.computerActions.buttonFor, {
      activityId: args.activityId as Id<"threadActivities">,
      block: args.block,
      button: args.button,
    });
    if (!found) {
      throw new ConvexError("That button is gone.");
    }
    if (!(isDesktop() && workerConfigured())) {
      return {
        status: "refused",
        message: "Do this from the Handoff desktop app on your computer.",
      };
    }
    const { action: button } = found;
    const risk = commandRisk(button.command);
    if (risk.level === "blocked") {
      return {
        status: "refused",
        message: `Handoff won't run this. ${risk.reason}`,
      };
    }
    if (risk.level === "destructive" && !args.confirmed) {
      return { status: "confirm", destructive: risk.reason };
    }
    const key = await sha256Hex(approvalText(button));
    if (risk.level === "normal" && !args.confirmed) {
      const approved: boolean = await ctx.runQuery(
        internal.computerActions.isApproved,
        { userId: found.userId, key }
      );
      if (!approved) {
        return { status: "confirm" };
      }
    }
    if (risk.level === "normal" && args.confirmed) {
      await ctx.runMutation(internal.computerActions.approve, {
        userId: found.userId,
        organizationId: found.organizationId,
        key,
      });
    }
    try {
      return resultOf(
        await computerRequest({
          command: button.command,
          shell: button.shell,
          timeoutSeconds: timeoutOf(button),
          confirmedDestructive: risk.level === "destructive",
        })
      );
    } catch (error) {
      return { status: "refused", message: attemptErrorOf(error).message };
    }
  },
});
