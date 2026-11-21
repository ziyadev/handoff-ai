import type { Infer } from "convex/values";
import { v } from "convex/values";
import { AUDIT_LOG_DAYS, DAY_MS } from "./retention";

// Workspace audit log (docs/handoff-mcp-design.md section 3, "Audit trail"):
// one row per Handoff tool write and per denied or failed tool call. Pure
// module (validators only) so schema.ts can import it; auditLog.ts writes and
// reads the table.

export const auditActorValidator = v.object({
  kind: v.union(
    v.literal("user"),
    v.literal("orchestrator"),
    v.literal("worker")
  ),
  /** The member: the token owner, or the approver of an orchestrator write. */
  userId: v.optional(v.string()),
  tokenId: v.optional(v.string()),
  threadId: v.optional(v.id("threads")),
  agentKey: v.optional(v.string()),
  approvalId: v.optional(v.string()),
});
export type AuditActor = Infer<typeof auditActorValidator>;

export const auditTargetValidator = v.object({
  kind: v.string(),
  ref: v.string(),
  label: v.string(),
});
export type AuditTarget = Infer<typeof auditTargetValidator>;

export const auditOutcomeValidator = v.union(
  v.literal("ok"),
  v.literal("error"),
  v.literal("denied")
);
export type AuditOutcome = Infer<typeof auditOutcomeValidator>;

export const auditLogFields = {
  organizationId: v.string(),
  at: v.number(),
  /** Registry tool name ("repos_set_role_access"). */
  tool: v.string(),
  actor: auditActorValidator,
  target: v.optional(auditTargetValidator),
  /** Server-written, e.g. "Let fixer, investigator work on acme/web". */
  summary: v.string(),
  /** Clipped JSON-safe snapshots (no secret fields). */
  before: v.optional(v.any()),
  after: v.optional(v.any()),
  outcome: auditOutcomeValidator,
  /** Why it was denied or failed (one sentence). */
  error: v.optional(v.string()),
};

/** How long an audit row is kept (auditLog.sweep; retention.ts). */
export const AUDIT_RETENTION_MS = AUDIT_LOG_DAYS * DAY_MS;
/** Max serialized size of `before`/`after` each. */
export const AUDIT_SNAPSHOT_MAX = 2048;
