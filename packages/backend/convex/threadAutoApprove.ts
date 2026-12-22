import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { recordAudit } from "./auditLog";
import { memberPermissions } from "./handoffTools/actor";
import { hasCapability } from "./permissions";
import { postEvent } from "./threadCore";
import type { AutoApproveRule } from "./threadModel";
import { threadKey, userKey } from "./threadModel";
import { autoApproveLabel, autoApproveRuleEligible } from "./threadPermissions";

// The "Always allow on this thread" rules that count now, and how they go.
// Every gate reads them through `activeAutoApprove`, never straight off the
// thread: a rule only holds while whoever gave it may still give it.

/**
 * The thread's rules in force: still of an eligible kind, and given by
 * someone who holds `agent:manage` in the workspace now (one lookup per
 * person, none on threads without rules).
 */
export const activeAutoApprove = async (
  ctx: QueryCtx | MutationCtx,
  thread: Pick<Doc<"threads">, "autoApprove" | "organizationId">
): Promise<AutoApproveRule[]> => {
  const rules = (thread.autoApprove ?? []).filter(autoApproveRuleEligible);
  const givers = [...new Set(rules.map((rule) => rule.byUserId))];
  const managers = new Set(
    (
      await Promise.all(
        givers.map(async (userId) => {
          const permissions = await memberPermissions(
            ctx,
            thread.organizationId,
            userId
          );
          return permissions && hasCapability(permissions, "agent:manage")
            ? userId
            : null;
        })
      )
    ).filter((userId) => userId !== null)
  );
  return rules.filter((rule) => managers.has(rule.byUserId));
};

/**
 * Takes `dropped` off the thread, with a timeline event and an audit row.
 * `userId` is who caused it (absent: nobody did it on purpose).
 */
export const dropAutoApprove = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  dropped: readonly AutoApproveRule[],
  input: { event: (label: string) => string; userId?: string; why?: string }
): Promise<void> => {
  if (dropped.length === 0) {
    return;
  }
  const { event, userId, why } = input;
  const kept = (thread.autoApprove ?? []).filter(
    (rule) => !dropped.includes(rule)
  );
  await ctx.db.patch("threads", thread._id, {
    autoApprove: kept.length > 0 ? kept : undefined,
  });
  const label = dropped.map(autoApproveLabel).join(", ");
  await postEvent(ctx, thread, {
    ...(userId ? { actorId: userKey(userId) } : {}),
    kind: "status",
    text: event(label),
  });
  const key = threadKey(thread.number);
  await recordAudit(ctx, {
    organizationId: thread.organizationId,
    tool: "thread_revoke_always_allow",
    actor: {
      kind: "user",
      threadId: thread._id,
      ...(userId ? { userId } : {}),
    },
    target: { kind: "thread", ref: key, label: thread.title },
    summary: `Stop always allowing ${label} on ${key}${why ? ` (${why})` : ""}`,
    before: { rules: dropped },
    outcome: "ok",
  });
};
