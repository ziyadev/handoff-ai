import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalMutation, mutation } from "./_generated/server";
import { createRole } from "./agentRoles";
import { DEFAULT_ASK_FIRST } from "./askFirst";
import { titleModelFor } from "./chatTitles";
import { completeText } from "./llmGateway";
import { addMonthSpend } from "./orchestratorBudget";
import { requireMarkMaker, requireTeamWriter } from "./teamAccess";
import type { TeamDraft } from "./teamDraftModel";
import {
  cleanInstructions,
  DRAFT_AGENTS_MAX,
  DRAFT_AGENTS_MIN,
  DRAFT_CHARTER_MAX,
  DRAFT_DESCRIPTION_MAX,
  DRAFT_INSTRUCTIONS_MAX,
  DRAFT_NAME_MAX,
  DRAFT_PURPOSE_MAX,
  DRAFT_SYSTEM_PROMPT,
  draftAgentValidator,
  fallbackInstructions,
  genericDraft,
  INSTRUCTIONS_SYSTEM_PROMPT,
  matchTemplate,
  parseDraft,
  teamDraftValidator,
  templateDraft,
  wantsBrowser,
} from "./teamDraftModel";
import { activeRoles, findLead } from "./teamModel";
import { createTeam, templateRoles, workspaceRunner } from "./teamTemplates";

// "Create a team by describing the job" and "Write it for me" (P0-4): the
// lead's fast model drafts, the person edits the draft, `create` makes the
// team in one transaction. With no model (or an unusable answer) the
// closest starter team, or a plain researcher / maker / checker team, fills
// in, so the flow never dead-ends.

const DRAFT_MAX_TOKENS = 2000;
const INSTRUCTIONS_MAX_TOKENS = 600;
const TIMEOUT_MS = 25_000;
const DESCRIPTION_MIN = 3;

/** Checks the caller (model-cost limit) and says which model to ask. */
export const begin = internalMutation({
  args: {},
  returns: v.object({
    leadId: v.union(v.id("orchestrators"), v.null()),
    model: v.string(),
  }),
  handler: async (ctx) => {
    const { organizationId } = await requireMarkMaker(ctx);
    const lead = await findLead(ctx, organizationId);
    return { leadId: lead?._id ?? null, model: titleModelFor(lead?.modelId) };
  },
});

/** The draft's cost goes on the lead's month (like chat titles). */
export const recordCost = internalMutation({
  args: { orchestratorId: v.id("orchestrators"), costUsd: v.number() },
  returns: v.null(),
  handler: async (ctx, { orchestratorId, costUsd }) => {
    await addMonthSpend(ctx, orchestratorId, costUsd);
    return null;
  },
});

const fallbackDraft = (description: string): TeamDraft => {
  const template = matchTemplate(description);
  return template
    ? templateDraft(template, templateRoles(template))
    : genericDraft(description);
};

/** One sentence -> an editable draft team. Stores nothing. */
export const draft = action({
  args: { description: v.string() },
  returns: v.object({
    draft: teamDraftValidator,
    /** `model`: written for this description; `starter`: the closest fit. */
    from: v.union(v.literal("model"), v.literal("starter")),
  }),
  handler: async (ctx, args) => {
    const description = args.description.trim().slice(0, DRAFT_DESCRIPTION_MAX);
    if (description.length < DESCRIPTION_MIN) {
      throw new ConvexError("Say in a sentence what the team should do.");
    }
    const begun = await ctx.runMutation(internal.teamDraft.begin, {});
    const { costUsd, text } = await completeText({
      model: begun.model,
      system: DRAFT_SYSTEM_PROMPT,
      user: description,
      maxTokens: DRAFT_MAX_TOKENS,
      temperature: 0.4,
      timeoutMs: TIMEOUT_MS,
    });
    if (begun.leadId && costUsd > 0) {
      await ctx.runMutation(internal.teamDraft.recordCost, {
        orchestratorId: begun.leadId,
        costUsd,
      });
    }
    const written = parseDraft(text);
    return written
      ? { draft: written, from: "model" as const }
      : { draft: fallbackDraft(description), from: "starter" as const };
  },
});

/** "Write it for me": a sentence -> an agent's full instructions. */
export const writeInstructions = action({
  args: { name: v.string(), sentence: v.string() },
  returns: v.object({
    instructions: v.string(),
    from: v.union(v.literal("model"), v.literal("starter")),
  }),
  handler: async (ctx, { name, sentence }) => {
    const ask = sentence.trim().slice(0, DRAFT_PURPOSE_MAX);
    if (ask.length < DESCRIPTION_MIN) {
      throw new ConvexError("Say in a sentence what the agent should do.");
    }
    const begun = await ctx.runMutation(internal.teamDraft.begin, {});
    const { costUsd, text } = await completeText({
      model: begun.model,
      system: INSTRUCTIONS_SYSTEM_PROMPT,
      user: `Agent: ${name.trim().slice(0, DRAFT_NAME_MAX) || "Agent"}\nWhat it should do: ${ask}`,
      maxTokens: INSTRUCTIONS_MAX_TOKENS,
      temperature: 0.4,
      timeoutMs: TIMEOUT_MS,
    });
    if (begun.leadId && costUsd > 0) {
      await ctx.runMutation(internal.teamDraft.recordCost, {
        orchestratorId: begun.leadId,
        costUsd,
      });
    }
    const written = cleanInstructions(text);
    return written
      ? { instructions: written, from: "model" as const }
      : {
          instructions: fallbackInstructions(name, ask),
          from: "starter" as const,
        };
  },
});

const required = (label: string, value: string, max: number): string => {
  const text = value.trim();
  if (!text) {
    throw new ConvexError(`${label} can't be empty.`);
  }
  if (text.length > max) {
    throw new ConvexError(
      `Keep ${label.toLowerCase()} under ${max} characters.`
    );
  }
  return text;
};

/** Creates the (edited) draft: a team lead and its agents, in one go. */
export const create = mutation({
  args: {
    name: v.string(),
    charter: v.string(),
    agents: v.array(draftAgentValidator),
  },
  returns: v.object({ id: v.id("orchestrators"), slug: v.string() }),
  handler: async (ctx, args) => {
    const actor = await requireTeamWriter(ctx);
    if (
      args.agents.length < DRAFT_AGENTS_MIN ||
      args.agents.length > DRAFT_AGENTS_MAX
    ) {
      throw new ConvexError(
        `A new team has ${DRAFT_AGENTS_MIN} to ${DRAFT_AGENTS_MAX} agents.`
      );
    }
    return await createTeam(ctx, actor, {
      name: required("The team's name", args.name, DRAFT_NAME_MAX),
      charter: required("What it owns", args.charter, DRAFT_CHARTER_MAX),
      icon: "radar",
      scope: [],
      agents: args.agents.map((agent) => ({
        name: required("An agent's name", agent.name, DRAFT_NAME_MAX),
        purpose: required(
          "An agent's purpose",
          agent.purpose,
          DRAFT_PURPOSE_MAX
        ),
        instructions: required(
          "An agent's instructions",
          agent.instructions,
          DRAFT_INSTRUCTIONS_MAX
        ),
        permission: agent.makesFiles ? "edit-code" : "read-only",
        askFirst: [...DEFAULT_ASK_FIRST],
        browser: wantsBrowser(`${agent.purpose} ${agent.instructions}`),
      })),
    });
  },
});

const FIRST_SENTENCE = /^[^.!?\n]+[.!?]?/u;

/** An agent's one-line purpose: the first sentence of what it should do. */
export const purposeFrom = (instructions: string): string =>
  (instructions.trim().match(FIRST_SENTENCE)?.[0] ?? instructions)
    .trim()
    .slice(0, DRAFT_PURPOSE_MAX);

/**
 * "New agent" (three fields): a team, a name and what it should do. The AI
 * app, model and access come from the workspace's defaults; the avatar is
 * picked from the name. Everything else is editable on the agent later.
 */
export const addAgent = mutation({
  args: {
    orchestratorId: v.id("orchestrators"),
    name: v.string(),
    instructions: v.string(),
  },
  returns: v.object({ id: v.id("agentRoles"), slug: v.string() }),
  handler: async (ctx, args) => {
    const actor = await requireTeamWriter(ctx);
    const instructions = required(
      "What it should do",
      args.instructions,
      DRAFT_INSTRUCTIONS_MAX
    );
    const runner = workspaceRunner(
      await activeRoles(ctx, actor.organizationId)
    );
    return await createRole(ctx, actor, {
      orchestratorId: args.orchestratorId,
      name: required("Its name", args.name, DRAFT_NAME_MAX),
      purpose: purposeFrom(instructions),
      instructions,
      integrationIds: [],
      permission: "edit-code",
      askFirst: [...DEFAULT_ASK_FIRST],
      containerSize: "standard-1",
      ...(wantsBrowser(`${args.name} ${instructions}`)
        ? { browser: true }
        : {}),
      ...runner,
    });
  },
});
