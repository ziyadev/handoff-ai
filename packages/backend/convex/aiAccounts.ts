import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { isGatewayMode } from "./llmGateway";
import {
  ACCOUNT_DEFAULT_MODELS,
  AI_ACCOUNT_PROVIDERS,
  accountOfModel,
} from "./orchestratorModels";
import { requireTeamWriter, teamReader } from "./teamAccess";
import { activeOrchestrators, findLead, teamError } from "./teamModel";

// Settings > AI accounts (desktop app): which signed-in account Handoff's
// orchestrators think with ("Use for Handoff"). It is the lead's model's
// account; choosing another moves every orchestrator to that account's
// model (each one can still pick another model of it on its own page), and
// new orchestrators start on the lead's model (orchestrators.ts).

const providerValidator = v.union(
  ...AI_ACCOUNT_PROVIDERS.map((provider) => v.literal(provider))
);

/** The account the lead thinks with (null: not the desktop app, no lead). */
export const handoffAccount = query({
  args: {},
  returns: v.union(v.null(), providerValidator),
  handler: async (ctx) => {
    const actor = await teamReader(ctx);
    if (!(actor && isGatewayMode())) {
      return null;
    }
    const lead = await findLead(ctx, actor.organizationId);
    return lead ? accountOfModel(lead.modelId) : null;
  },
});

/** "Use for Handoff": every orchestrator thinks with `provider` from now on. */
export const setHandoffAccount = mutation({
  args: { provider: providerValidator },
  returns: v.object({ changed: v.number(), modelId: v.string() }),
  handler: async (ctx, { provider }) => {
    const actor = await requireTeamWriter(ctx);
    if (!isGatewayMode()) {
      throw teamError(
        "invalid",
        "AI accounts are chosen in the desktop app; this workspace runs on its own model key."
      );
    }
    const modelId: string = ACCOUNT_DEFAULT_MODELS[provider];
    const docs = await activeOrchestrators(ctx, actor.organizationId);
    const now = Date.now();
    let changed = 0;
    for (const doc of docs) {
      // Already on this account (maybe on another of its models): kept.
      if (accountOfModel(doc.modelId) === provider) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: a handful of orchestrators.
      await ctx.db.patch("orchestrators", doc._id, {
        modelId,
        revision: doc.revision + 1,
        updatedBy: actor.userId,
        updatedAt: now,
      });
      changed += 1;
    }
    return { changed, modelId };
  },
});
