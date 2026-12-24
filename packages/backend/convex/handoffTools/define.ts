import { z } from "zod";
import { internal } from "../_generated/api";
import type { Id, TableNames } from "../_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";
import type { AuditActor, AuditOutcome } from "../auditModel";
import { errorCode, errorMessage, handoffError } from "./actor";
import type {
  Actor,
  AnyHandoffTool,
  ApprovalPolicy,
  ChangePreview,
  ChangeTarget,
  HandoffArea,
  ToolCapability,
  ToolInput,
  ToolScope,
  ToolSurface,
} from "./types";

// Builders for registry tools. A tool definition only writes db-level code
// (`read`, or `preview` + `apply`, or `preview` + `run` for actions); the
// builder wires the surface-facing `handler`/`preview` through the generic
// entry points in internals.ts (actor passed in, never ctx.auth), so every
// surface runs the same zod parse -> requireCapability -> code -> audit.

const DEFAULT_SURFACES: readonly ToolSurface[] = ["orchestrator", "mcp"];
const SCHEMA_HINT_MAX = 1500;

interface CommonSpec<I extends ToolInput> {
  approval?: ApprovalPolicy;
  area: HandoffArea;
  backs?: readonly string[];
  capability: ToolCapability;
  description: string;
  input: I;
  name: string;
  surfaces?: readonly ToolSurface[];
  title: string;
}

/** Compact JSON Schema of a tool's input (error hints, search results). */
export const compactSchema = (input: ToolInput): string => {
  const json = JSON.stringify(z.toJSONSchema(input, { io: "input" }));
  return json.length > SCHEMA_HINT_MAX
    ? `${json.slice(0, SCHEMA_HINT_MAX)}…`
    : json;
};

/** Parses raw tool input; a failure names the fields and shows the schema. */
export const parseToolInput = (tool: AnyHandoffTool, raw: unknown): unknown => {
  const parsed = tool.input.safeParse(raw ?? {});
  if (parsed.success) {
    return parsed.data;
  }
  const issues = parsed.error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
    .join("; ");
  throw handoffError(
    "invalid",
    `${tool.name}: ${issues}. Input schema: ${compactSchema(tool.input)}`
  );
};

/** The audit row's target (`id` stays out of the log). */
export const auditTarget = ({ kind, ref, label }: ChangeTarget) => ({
  kind,
  ref,
  label,
});

/** The row id a preview resolved, typed for `table`. */
export const targetId = <T extends TableNames>(
  preview: ChangePreview,
  _table: T
): Id<T> => {
  if (!preview.target.id) {
    throw handoffError("invalid", "The preview didn't resolve a target.");
  }
  return preview.target.id as Id<T>;
};

/** The audit row's actor for any tool actor. */
export const auditActorOf = (actor: Actor): AuditActor => {
  if (actor.kind === "user") {
    return { kind: "user", userId: actor.userId, tokenId: actor.tokenId };
  }
  if (actor.kind === "orchestrator") {
    return {
      kind: "orchestrator",
      userId: actor.approvedBy,
      threadId: actor.threadId,
      agentKey: actor.agentKey ?? "handoff",
      approvalId: actor.approvalId,
    };
  }
  return { kind: "worker", threadId: actor.threadId, agentKey: actor.agentKey };
};

/** Records a denied or failed call (best effort: never masks the error). */
export const auditFailure = async (
  ctx: ActionCtx,
  tool: AnyHandoffTool,
  actor: Actor,
  error: unknown
): Promise<void> => {
  const outcome: AuditOutcome =
    errorCode(error) === "forbidden" ? "denied" : "error";
  // Reads only leave a row when they're denied.
  if (tool.kind === "read" && outcome !== "denied") {
    return;
  }
  try {
    await ctx.runMutation(internal.auditLog.record, {
      organizationId: actor.organizationId,
      tool: tool.name,
      actor: auditActorOf(actor),
      summary: `${tool.title} (${outcome})`,
      outcome,
      error: errorMessage(error),
    });
  } catch (auditError) {
    console.error("handoffTools: audit failed", tool.name, auditError);
  }
};

const annotationsFor = (
  kind: "read" | "write",
  destructive: boolean,
  idempotent: boolean
) => ({
  readOnlyHint: kind === "read",
  destructiveHint: destructive,
  idempotentHint: idempotent,
  openWorldHint: false as const,
});

// ---- Reads -------------------------------------------------------------------------

interface ReadSpec<I extends ToolInput> extends CommonSpec<I> {
  /**
   * Bookkeeping after a successful read (e.g. counting a skill load), in
   * the calling action. Best effort: a failure is logged, never surfaced.
   */
  afterRead?: (ctx: ActionCtx, result: unknown) => Promise<void>;
  read: (
    ctx: QueryCtx,
    scope: ToolScope,
    input: z.output<I>
  ) => Promise<unknown>;
}

export const readTool = <I extends ToolInput>(
  spec: ReadSpec<I>
): AnyHandoffTool => {
  const tool: AnyHandoffTool = {
    name: spec.name,
    area: spec.area,
    title: spec.title,
    description: spec.description,
    input: spec.input,
    kind: "read",
    annotations: annotationsFor("read", false, true),
    surfaces: spec.surfaces ?? DEFAULT_SURFACES,
    capability: spec.capability,
    approval: spec.approval ?? "none",
    backs: spec.backs ?? [],
    impl: {
      read: (ctx, scope, input) => spec.read(ctx, scope, input as z.output<I>),
    },
    handler: async (ctx, actor, raw) => {
      const input = parseToolInput(tool, raw);
      let result: unknown;
      try {
        result = await ctx.runQuery(internal.handoffTools.internals.read, {
          tool: tool.name,
          actor,
          input,
        });
      } catch (error) {
        await auditFailure(ctx, tool, actor, error);
        throw error;
      }
      if (spec.afterRead) {
        try {
          await spec.afterRead(ctx, result);
        } catch (error) {
          console.error("handoffTools: afterRead failed", tool.name, error);
        }
      }
      return result;
    },
  };
  return tool;
};

// ---- Writes (one mutation) ---------------------------------------------------------------

interface WriteSpec<I extends ToolInput> extends CommonSpec<I> {
  apply: (
    ctx: MutationCtx,
    scope: ToolScope,
    input: z.output<I>,
    preview: ChangePreview
  ) => Promise<unknown>;
  approvalFor?: (preview: ChangePreview) => ApprovalPolicy;
  destructive?: boolean;
  /** Calling it twice with the same input changes nothing more. */
  idempotent?: boolean;
  preview: (
    ctx: QueryCtx,
    scope: ToolScope,
    input: z.output<I>
  ) => Promise<ChangePreview>;
}

/** Applies a write tool through internals.apply (shared by handler and callHandoffTool). */
export const applyWrite = async (
  ctx: ActionCtx,
  tool: AnyHandoffTool,
  actor: Actor,
  raw: unknown,
  expectedRevision?: number
): Promise<unknown> => {
  const input = parseToolInput(tool, raw);
  try {
    if (tool.kind === "action") {
      return await runAction(ctx, tool, actor, input, expectedRevision);
    }
    return await ctx.runMutation(internal.handoffTools.internals.apply, {
      tool: tool.name,
      actor,
      input,
      expectedRevision,
    });
  } catch (error) {
    await auditFailure(ctx, tool, actor, error);
    throw error;
  }
};

const previewVia = async (
  ctx: ActionCtx,
  tool: AnyHandoffTool,
  actor: Actor,
  raw: unknown
): Promise<ChangePreview> => {
  const input = parseToolInput(tool, raw);
  try {
    return await ctx.runQuery(internal.handoffTools.internals.preview, {
      tool: tool.name,
      actor,
      input,
    });
  } catch (error) {
    await auditFailure(ctx, tool, actor, error);
    throw error;
  }
};

export const writeTool = <I extends ToolInput>(
  spec: WriteSpec<I>
): AnyHandoffTool => {
  const destructive = spec.destructive ?? false;
  const tool: AnyHandoffTool = {
    name: spec.name,
    area: spec.area,
    title: spec.title,
    description: spec.description,
    input: spec.input,
    kind: "write",
    annotations: annotationsFor("write", destructive, spec.idempotent ?? false),
    surfaces: spec.surfaces ?? DEFAULT_SURFACES,
    capability: spec.capability,
    approval: spec.approval ?? (destructive ? "always-ask" : "approval"),
    approvalFor: spec.approvalFor,
    backs: spec.backs ?? [],
    impl: {
      preview: (ctx, scope, input) =>
        spec.preview(ctx, scope, input as z.output<I>),
      apply: (ctx, scope, input, preview) =>
        spec.apply(ctx, scope, input as z.output<I>, preview),
    },
    handler: (ctx, actor, raw) => applyWrite(ctx, tool, actor, raw),
    preview: (ctx, actor, raw) => previewVia(ctx, tool, actor, raw),
  };
  return tool;
};

// ---- Actions (external side effects) ---------------------------------------------------

interface ActionSpec<I extends ToolInput> extends CommonSpec<I> {
  idempotent?: boolean;
  preview: (
    ctx: QueryCtx,
    scope: ToolScope,
    input: z.output<I>
  ) => Promise<ChangePreview>;
  /** `preview.target.id` is the row the preview resolved (see targetId). */
  run: (
    ctx: ActionCtx,
    scope: ToolScope,
    input: z.output<I>,
    preview: ChangePreview
  ) => Promise<unknown>;
}

/**
 * Action tools: authorize (and rate limit) in a mutation, preview in a
 * query, run the side effect, then record the audit row on success.
 */
const runAction = async (
  ctx: ActionCtx,
  tool: AnyHandoffTool,
  actor: Actor,
  input: unknown,
  expectedRevision?: number
): Promise<unknown> => {
  const { run } = tool.impl;
  if (!run) {
    throw handoffError("invalid", `${tool.name} can't run.`);
  }
  const scope: ToolScope = await ctx.runMutation(
    internal.handoffTools.internals.authorize,
    { tool: tool.name, actor }
  );
  const preview: ChangePreview = await ctx.runQuery(
    internal.handoffTools.internals.preview,
    { tool: tool.name, actor, input }
  );
  if (expectedRevision !== undefined && preview.revision !== expectedRevision) {
    throw handoffError(
      "conflict",
      "This changed since it was approved. Ask for approval again."
    );
  }
  const result = await run(ctx, scope, input, preview);
  await ctx.runMutation(internal.auditLog.record, {
    organizationId: actor.organizationId,
    tool: tool.name,
    actor: auditActorOf(actor),
    target: auditTarget(preview.target),
    summary: preview.summary,
    before: preview.before,
    after: preview.after,
    outcome: "ok",
  });
  return result;
};

export const actionTool = <I extends ToolInput>(
  spec: ActionSpec<I>
): AnyHandoffTool => {
  const tool: AnyHandoffTool = {
    name: spec.name,
    area: spec.area,
    title: spec.title,
    description: spec.description,
    input: spec.input,
    kind: "action",
    annotations: annotationsFor("write", false, spec.idempotent ?? false),
    surfaces: spec.surfaces ?? DEFAULT_SURFACES,
    capability: spec.capability,
    approval: spec.approval ?? "approval",
    backs: spec.backs ?? [],
    impl: {
      preview: (ctx, scope, input) =>
        spec.preview(ctx, scope, input as z.output<I>),
      run: (ctx, scope, input, preview) =>
        spec.run(ctx, scope, input as z.output<I>, preview),
    },
    handler: (ctx, actor, raw) => applyWrite(ctx, tool, actor, raw),
    preview: (ctx, actor, raw) => previewVia(ctx, tool, actor, raw),
  };
  return tool;
};

/** The approval policy for a previewed change (stricter for some inputs). */
export const effectiveApproval = (
  tool: AnyHandoffTool,
  preview: ChangePreview
): ApprovalPolicy => {
  const stricter = tool.approvalFor?.(preview);
  if (stricter === "always-ask" || tool.approval === "always-ask") {
    return "always-ask";
  }
  return stricter ?? tool.approval;
};
