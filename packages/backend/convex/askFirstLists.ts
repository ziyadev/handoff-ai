import { v } from "convex/values";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { DEFAULT_ASK_FIRST } from "./askFirst";
import { recordAudit } from "./auditLog";
import { requireTeamWriter, teamReader } from "./teamAccess";
import { checkAskFirst } from "./teamModel";

// The workspace's "Ask me first" list: plain lines a person edits ("posting
// anything public", "spending money") that every agent asks a person about
// before doing. The gates read it (threadPermissions.askFirstCheck): an
// action on the list can't run until someone says yes. A workspace that
// never set one gets DEFAULT_ASK_FIRST. Reads: any member. Writes:
// `agent:manage`.

/** The lines in force for a workspace (its saved list, else the defaults). */
export const workspaceAskFirst = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string
): Promise<string[]> => {
  const row = await ctx.db
    .query("askFirstLists")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .unique();
  return row ? [...row.items] : [...DEFAULT_ASK_FIRST];
};

/** The active workspace's Ask me first lines. */
export const get = query({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    return await workspaceAskFirst(ctx, actor.organizationId);
  },
});

/** Replaces the active workspace's Ask me first lines. */
export const set = mutation({
  args: { items: v.array(v.string()) },
  returns: v.array(v.string()),
  handler: async (ctx, { items }) => {
    const actor = await requireTeamWriter(ctx);
    const kept = checkAskFirst(items);
    const before = await workspaceAskFirst(ctx, actor.organizationId);
    const row = await ctx.db
      .query("askFirstLists")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", actor.organizationId)
      )
      .unique();
    const fields = {
      items: kept,
      updatedAt: Date.now(),
      updatedBy: actor.userId,
    };
    if (row) {
      await ctx.db.patch("askFirstLists", row._id, fields);
    } else {
      await ctx.db.insert("askFirstLists", {
        organizationId: actor.organizationId,
        ...fields,
      });
    }
    await recordAudit(ctx, {
      organizationId: actor.organizationId,
      tool: "ask_first_set",
      actor: { kind: "user", userId: actor.userId },
      target: { kind: "workspace", ref: "ask-first", label: "Ask me first" },
      summary: `Ask me first: ${kept.length > 0 ? kept.join("; ") : "nothing"}`,
      before: { items: before },
      after: { items: kept },
      outcome: "ok",
    });
    return kept;
  },
});
