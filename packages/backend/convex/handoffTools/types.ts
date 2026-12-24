import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { ZodObject } from "zod";
import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";
import type { Capability } from "../permissions";

// The Handoff tool registry's types (docs/handoff-mcp-design.md section 1).
// One registry backs three surfaces: the orchestrator (WP3), the /mcp server
// (WP4) and, later, worker tools. Tools are defined with the builders in
// define.ts; adapters only ever use `HandoffTool` and `callHandoffTool`.

export const HANDOFF_AREAS = [
  "workspace",
  "members",
  "roles",
  "repos",
  "orchestrators",
  "rules",
  "sources",
  "signals",
  "threads",
  "sessions",
  "harnesses",
  "mcps",
  "memory",
  "skill",
  "worker",
] as const;
export type HandoffArea = (typeof HANDOFF_AREAS)[number];

export type ToolSurface = "orchestrator" | "mcp" | "worker";
/** A permissions.ts capability, or "member" (any workspace member; reads). */
export type ToolCapability = Capability | "member";
/**
 * Orchestrator use only. `approval`: an approved `workspace_change` is needed
 * unless the orchestrator is autonomous with a `write` handoff grant.
 * `always-ask`: approval is needed even then.
 */
export type ApprovalPolicy = "none" | "approval" | "always-ask";
/** Token scopes (WP4): `read`, a capability, or `worker` (session tokens). */
export type TokenScope = "read" | "worker" | Capability;

export interface ToolAnnotations {
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: false;
  readOnlyHint: boolean;
}

/** read = query, write = one mutation, action = external side effects. */
export type ToolKind = "read" | "write" | "action";

export interface ChangeTarget {
  /** The row id, for action tools that act on it after the preview. */
  id?: string;
  kind: string;
  label: string;
  ref: string;
}

/** What a write would change, computed on the server (never by the model). */
export interface ChangePreview {
  after: Record<string, unknown>;
  before: Record<string, unknown>;
  /** The row's revision the change was computed on (approval replay check). */
  revision?: number;
  /** Server-written, e.g. "Let fixer, investigator work on acme/web". */
  summary: string;
  target: ChangeTarget;
}

// ---- Actors ------------------------------------------------------------------------

export const tokenScopeValidator = v.string();

/** Convex validator for `Actor` (internal function args). */
export const actorValidator = v.union(
  v.object({
    kind: v.literal("user"),
    organizationId: v.string(),
    userId: v.string(),
    tokenId: v.optional(v.string()),
    /** Absent = the member's own session (web), every capability they hold. */
    scopes: v.optional(v.array(tokenScopeValidator)),
  }),
  v.object({
    kind: v.literal("orchestrator"),
    organizationId: v.string(),
    threadId: v.id("threads"),
    /** Specialist agent key; absent = the lead ("handoff"). */
    agentKey: v.optional(v.string()),
    /** The member who approved this write; they must hold the capability. */
    approvedBy: v.optional(v.string()),
    /** The approval activity consumed by this write (audit). */
    approvalId: v.optional(v.string()),
    /**
     * Set by the adapter (WP3) when the orchestrator is autonomous and its
     * `handoff` grant is `write`: `approval` tools then run without
     * `approvedBy` (`always-ask` tools never do).
     */
    autonomousWrite: v.optional(v.boolean()),
  }),
  v.object({
    kind: v.literal("worker"),
    organizationId: v.string(),
    threadId: v.id("threads"),
    sessionId: v.id("sessions"),
    agentKey: v.string(),
  })
);
export type Actor = Infer<typeof actorValidator>;
export type UserActor = Extract<Actor, { kind: "user" }>;
export type OrchestratorActor = Extract<Actor, { kind: "orchestrator" }>;
export type WorkerActor = Extract<Actor, { kind: "worker" }>;

/**
 * An actor after `requireCapability`: who is accountable for the call.
 * `userId` is the member (token owner, approver) or `agent:<key>` for an
 * autonomous orchestrator write; it lands in `updatedBy`/`createdBy`.
 * `authorKey` is the participant key for thread timeline events.
 */
export interface ToolScope {
  actor: Actor;
  authorKey: string;
  /** Display name for wake texts ("Dana", "@handoff"). */
  authorName: string;
  /** The member accountable for the call, when there is one. */
  memberId?: string;
  organizationId: string;
  userId: string;
}

// ---- Tools -------------------------------------------------------------------------

/** Any zod object schema (tool inputs are always objects). */
export type ToolInput = ZodObject;

/** The db-level implementation a tool kind provides (input already parsed). */
export interface ToolImpl {
  /** `preview` is this input's change, computed in the same transaction. */
  apply?: (
    ctx: MutationCtx,
    scope: ToolScope,
    input: unknown,
    preview: ChangePreview
  ) => Promise<unknown>;
  preview?: (
    ctx: QueryCtx,
    scope: ToolScope,
    input: unknown
  ) => Promise<ChangePreview>;
  read?: (ctx: QueryCtx, scope: ToolScope, input: unknown) => Promise<unknown>;
  run?: (
    ctx: ActionCtx,
    scope: ToolScope,
    input: unknown,
    preview: ChangePreview
  ) => Promise<unknown>;
}

export interface HandoffTool<I extends ToolInput = ToolInput> {
  annotations: ToolAnnotations;
  approval: ApprovalPolicy;
  /** Stricter policy for some inputs (e.g. autonomy up = always-ask). */
  approvalFor?: (preview: ChangePreview) => ApprovalPolicy;
  area: HandoffArea;
  /** Public functions it covers, `module:function` (registry test). */
  backs: readonly string[];
  capability: ToolCapability;
  /** <= 200 chars, says when to use it. */
  description: string;
  /**
   * Runs the tool for an actor: zod-parses `input`, checks the capability,
   * applies, audits. Throws on failure (`callHandoffTool` doesn't).
   */
  handler: (ctx: ActionCtx, actor: Actor, input: unknown) => Promise<unknown>;
  impl: ToolImpl;
  input: I;
  kind: ToolKind;
  /** `${area}_${verb}`, snake_case. */
  name: string;
  /** Writes only: the server-computed change; nothing is applied. */
  preview?: (
    ctx: ActionCtx,
    actor: Actor,
    input: unknown
  ) => Promise<ChangePreview>;
  surfaces: readonly ToolSurface[];
  title: string;
}

/** A registry entry with its input type erased. */
export type AnyHandoffTool = HandoffTool<ToolInput>;

/** `callHandoffTool` result: never throws for domain errors. */
export type CallResult =
  | { ok: true; result: unknown }
  | { ok: true; preview: ChangePreview }
  | { ok: false; error: string; code: string };
