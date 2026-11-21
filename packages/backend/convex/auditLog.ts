import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { internalMutation, query } from "./_generated/server";
import type { AuditActor, AuditOutcome, AuditTarget } from "./auditModel";
import {
  AUDIT_RETENTION_MS,
  AUDIT_SNAPSHOT_MAX,
  auditActorValidator,
  auditOutcomeValidator,
  auditTargetValidator,
} from "./auditModel";
import { hasCapability } from "./permissions";
import { resolveActive } from "./workspaces";

// Writes and reads the workspace audit log (auditModel.ts). `recordAudit`
// runs inside the mutation that made the change, so a write and its record
// commit together; denied and failed calls are recorded on their own.

const SWEEP_BATCH = 500;
const ERROR_MAX = 500;
const SUMMARY_MAX = 300;
/** Field names never copied into a snapshot. */
const SECRET_KEY = /secret|token|password|apikey|api_key|credential/iu;

const stripSecrets = (value: unknown, depth = 0): unknown => {
  if (depth > 6 || value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripSecrets(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_KEY.test(key) || key.startsWith("$") || key.startsWith("_")) {
      continue;
    }
    out[key] = stripSecrets(item, depth + 1);
  }
  return out;
};

/**
 * A JSON-safe snapshot for `before`/`after`: secret-looking fields dropped,
 * and clipped to 2 KB (then stored as a truncated string).
 */
export const clipSnapshot = (
  value: Record<string, unknown> | undefined
): unknown => {
  if (value === undefined) {
    return;
  }
  const cleaned = stripSecrets(value);
  const json = JSON.stringify(cleaned);
  if (json.length <= AUDIT_SNAPSHOT_MAX) {
    return JSON.parse(json) as unknown;
  }
  return { truncated: `${json.slice(0, AUDIT_SNAPSHOT_MAX - 1)}…` };
};

export interface AuditEntry {
  actor: AuditActor;
  after?: Record<string, unknown>;
  before?: Record<string, unknown>;
  error?: string;
  organizationId: string;
  outcome: AuditOutcome;
  summary: string;
  target?: AuditTarget;
  tool: string;
}

/** Inserts one audit row (call it inside the mutation that made the change). */
export const recordAudit = async (
  ctx: MutationCtx,
  entry: AuditEntry
): Promise<void> => {
  await ctx.db.insert("auditLog", {
    organizationId: entry.organizationId,
    at: Date.now(),
    tool: entry.tool,
    actor: entry.actor,
    target: entry.target,
    summary: entry.summary.slice(0, SUMMARY_MAX),
    before: clipSnapshot(entry.before),
    after: clipSnapshot(entry.after),
    outcome: entry.outcome,
    error: entry.error?.slice(0, ERROR_MAX),
  });
};

/** Records a denied or failed call (nothing else commits with it). */
export const record = internalMutation({
  args: {
    organizationId: v.string(),
    tool: v.string(),
    actor: auditActorValidator,
    target: v.optional(auditTargetValidator),
    summary: v.string(),
    outcome: auditOutcomeValidator,
    error: v.optional(v.string()),
    before: v.optional(v.record(v.string(), v.any())),
    after: v.optional(v.record(v.string(), v.any())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await recordAudit(ctx, args);
    return null;
  },
});

/** Deletes rows older than 90 days, a batch per run (cron). */
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const cutoff = Date.now() - AUDIT_RETENTION_MS;
    const rows = await ctx.db
      .query("auditLog")
      .withIndex("by_at", (q) => q.lt("at", cutoff))
      .take(SWEEP_BATCH);
    await Promise.all(rows.map((row) => ctx.db.delete("auditLog", row._id)));
    if (rows.length === SWEEP_BATCH) {
      await ctx.scheduler.runAfter(0, internal.auditLog.sweep, {});
    }
    return null;
  },
});

/**
 * The active workspace's audit log, newest first (Settings > Security).
 * Members who can edit workspace settings or manage roles see it.
 */
export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const current = await resolveActive(ctx);
    const canSee =
      current?.access &&
      (hasCapability(current.permissions, "workspace:update") ||
        hasCapability(current.permissions, "role:manage"));
    if (!(current?.access && canSee)) {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const organizationId = current.access.organization.id;
    return await ctx.db
      .query("auditLog")
      .withIndex("by_organizationId_and_at", (q) =>
        q.eq("organizationId", organizationId)
      )
      .order("desc")
      .paginate(paginationOpts);
  },
});
