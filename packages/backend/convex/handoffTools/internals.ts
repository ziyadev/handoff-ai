import { v } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery } from "../_generated/server";
import { recordAudit } from "../auditLog";
import { enforceWriteLimit, handoffError, requireCapability } from "./actor";
import { auditActorOf, auditTarget, parseToolInput } from "./define";
import { requireTool } from "./index";
import type { Actor, AnyHandoffTool, ChangePreview, ToolScope } from "./types";
import { actorValidator } from "./types";

// The registry's database entry points (docs/handoff-mcp-design.md section
// 1). Tool handlers run in an action (orchestrator turn or /mcp httpAction)
// and reach the database only through these, with the actor passed in
// (never ctx.auth). Each one re-parses the input with the tool's zod schema
// and runs requireCapability inside the same transaction as the work.

const toolArgs = { tool: v.string(), actor: actorValidator, input: v.any() };

const checkFor = (tool: AnyHandoffTool, write: boolean) => ({
  capability: tool.capability,
  surfaces: tool.surfaces,
  approval: tool.approval,
  write,
});

const scopeFor = async (
  ctx: QueryCtx | MutationCtx,
  tool: AnyHandoffTool,
  actor: Actor,
  write: boolean
): Promise<ToolScope> =>
  await requireCapability(ctx, actor, checkFor(tool, write));

/** Runs a read tool. */
export const read = internalQuery({
  args: toolArgs,
  returns: v.any(),
  handler: async (ctx, args): Promise<unknown> => {
    const tool = requireTool(args.tool);
    const run = tool.impl.read;
    if (!run) {
      throw handoffError("invalid", `${tool.name} isn't a read tool.`);
    }
    const input = parseToolInput(tool, args.input);
    const scope = await scopeFor(ctx, tool, args.actor, false);
    return await run(ctx, scope, input);
  },
});

/**
 * The change a write would make, applied to nothing. Needs read access only
 * (an orchestrator previews before anyone approved).
 */
export const preview = internalQuery({
  args: toolArgs,
  returns: v.any(),
  handler: async (ctx, args): Promise<ChangePreview> => {
    const tool = requireTool(args.tool);
    const make = tool.impl.preview;
    if (!make) {
      throw handoffError("invalid", `${tool.name} doesn't change anything.`);
    }
    const input = parseToolInput(tool, args.input);
    const scope = await scopeFor(ctx, tool, args.actor, false);
    return await make(ctx, scope, input);
  },
});

/**
 * Applies a write tool: capability, rate limit, preview (the audit diff and
 * the `expectedRevision` replay check), apply, audit row. One transaction.
 */
export const apply = internalMutation({
  args: { ...toolArgs, expectedRevision: v.optional(v.number()) },
  returns: v.any(),
  handler: async (ctx, args): Promise<unknown> => {
    const tool = requireTool(args.tool);
    const { apply: write, preview: make } = tool.impl;
    if (!(write && make)) {
      throw handoffError("invalid", `${tool.name} isn't a write tool.`);
    }
    const input = parseToolInput(tool, args.input);
    const scope = await scopeFor(ctx, tool, args.actor, true);
    await enforceWriteLimit(ctx, scope);
    const change = await make(ctx, scope, input);
    if (
      args.expectedRevision !== undefined &&
      change.revision !== args.expectedRevision
    ) {
      throw handoffError(
        "conflict",
        "This changed since it was approved. Ask for approval again."
      );
    }
    const result = await write(ctx, scope, input, change);
    await recordAudit(ctx, {
      organizationId: scope.organizationId,
      tool: tool.name,
      actor: auditActorOf(args.actor),
      target: auditTarget(change.target),
      summary: change.summary,
      before: change.before,
      after: change.after,
      outcome: "ok",
    });
    return result;
  },
});

/** Action tools: the capability check and rate limit before the side effect. */
export const authorize = internalMutation({
  args: { tool: v.string(), actor: actorValidator },
  returns: v.any(),
  handler: async (ctx, args): Promise<ToolScope> => {
    const tool = requireTool(args.tool);
    const scope = await scopeFor(ctx, tool, args.actor, true);
    await enforceWriteLimit(ctx, scope);
    return scope;
  },
});
