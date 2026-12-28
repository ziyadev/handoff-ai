import type { Infer } from "convex/values";
import { ConvexError, v } from "convex/values";
import { components } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { isDesktop } from "./harnessFallback";
import { HARNESS_DEFAULT_MODEL, isHarnessModel } from "./harnessModels";
import { GATEWAY_DEFAULT_MODEL, isGatewayMode } from "./llmGateway";
import { hasCapability, WORKSPACE_NAME_MAX } from "./permissions";
import { activeRoles, findLead } from "./teamModel";
import { teamTemplateIdValidator } from "./teamTemplateModel";
import { applyTeamTemplate, createTemplateTeam } from "./teamTemplates";
import { followedWorkspaceName } from "./workspaceNames";
import { resolveActive } from "./workspaces";

// First run of the desktop app (apps/web/src/routes/onboarding.tsx): the
// person's name, an optional email for their profile, the kind of work they
// do (a starter team: teamTemplates.ts), their favourite AI agent. Folders come later, from the chat. One `userOnboarding` row per user
// marks it done. Installs from before onboarding (any thread or chat in the
// workspace) count as done, so nobody who already works in Handoff sees it.

/** The coding agents onboarding offers (they run on the computer's logins). */
export const onboardingHarnessValidator = v.union(
  v.literal("claude-code"),
  v.literal("codex"),
  v.literal("github-copilot"),
  v.literal("antigravity"),
  v.literal("gemini-cli")
);
export type OnboardingHarness = Infer<typeof onboardingHarnessValidator>;

const MAX_NAME = 80;
const MAX_EMAIL = 254;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

/**
 * The lead orchestrator's model per favourite agent, in the desktop app (the
 * local gateway serves the Claude, ChatGPT and Google subscriptions). Copilot has no
 * orchestrator model, so the lead keeps its own.
 */
const LEAD_MODEL: Partial<Record<OnboardingHarness, string>> = {
  "claude-code": GATEWAY_DEFAULT_MODEL,
  codex: "openai-codex/gpt-6.2-sol",
  antigravity: "google-antigravity/gemini-4-neon",
  "gemini-cli": "google-gemini-cli/gemini-3.1-pro-preview",
};
const LEAD_MODEL_PREFIX: Partial<Record<OnboardingHarness, string>> = {
  "claude-code": "anthropic/",
  codex: "openai-codex/",
  antigravity: "google-antigravity/",
  "gemini-cli": "google-gemini-cli/",
};

const findRow = async (ctx: MutationCtx, userId: string) =>
  await ctx.db
    .query("userOnboarding")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();

/** Whether the signed-in person still has to go through onboarding. */
export const status = query({
  args: {},
  returns: v.object({ needed: v.boolean() }),
  handler: async (ctx) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return { needed: false };
    }
    const row = await ctx.db
      .query("userOnboarding")
      .withIndex("by_userId", (q) => q.eq("userId", current.userId))
      .unique();
    if (row) {
      return { needed: false };
    }
    const organizationId = current.access.organization.id;
    const anyThread = await ctx.db
      .query("threads")
      .withIndex("by_organizationId_and_updatedAt", (q) =>
        q.eq("organizationId", organizationId)
      )
      .first();
    return { needed: anyThread === null };
  },
});

/** What onboarding saved (prefills it when someone opens it again). */
export const saved = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      email: v.optional(v.string()),
      harnessId: v.optional(onboardingHarnessValidator),
      work: v.optional(teamTemplateIdValidator),
      moreWork: v.optional(v.array(teamTemplateIdValidator)),
      otherWork: v.optional(v.string()),
    })
  ),
  handler: async (ctx) => {
    const current = await resolveActive(ctx);
    if (!current) {
      return null;
    }
    const row = await ctx.db
      .query("userOnboarding")
      .withIndex("by_userId", (q) => q.eq("userId", current.userId))
      .unique();
    if (!row) {
      return null;
    }
    return {
      ...(row.email ? { email: row.email } : {}),
      ...(row.harnessId ? { harnessId: row.harnessId } : {}),
      ...(row.work ? { work: row.work } : {}),
      ...(row.moreWork?.length ? { moreWork: row.moreWork } : {}),
      ...(row.otherWork ? { otherWork: row.otherWork } : {}),
    };
  },
});

/** "Something else" is a sentence for New team's "Describe it". */
const OTHER_WORK_MAX = 600;

const checkName = (value: string): string => {
  const name = value.trim().replace(/\s+/gu, " ");
  if (!name) {
    throw new ConvexError("Tell us what to call you.");
  }
  if (name.length > MAX_NAME) {
    throw new ConvexError(`Keep your name under ${MAX_NAME} characters.`);
  }
  return name;
};

const checkEmail = (value: string | undefined): string | undefined => {
  const email = value?.trim();
  if (!email) {
    return;
  }
  if (email.length > MAX_EMAIL || !EMAIL.test(email)) {
    throw new ConvexError("That email doesn't look right.");
  }
  return email;
};

/**
 * Every role of the workspace runs on the favourite agent: roles on another
 * harness move to it (keeping their model when it runs there, else its
 * default model). In the desktop app the lead orchestrator also talks
 * through that subscription when it has one.
 */
const useHarnessByDefault = async (
  ctx: MutationCtx,
  organizationId: string,
  userId: string,
  harnessId: OnboardingHarness
) => {
  const now = Date.now();
  const roles = await activeRoles(ctx, organizationId);
  await Promise.all(
    roles
      .filter((role) => role.harnessId !== harnessId)
      .map((role) =>
        ctx.db.patch("agentRoles", role._id, {
          harnessId,
          modelId: isHarnessModel(harnessId, role.modelId)
            ? role.modelId
            : HARNESS_DEFAULT_MODEL,
          revision: role.revision + 1,
          updatedBy: userId,
          updatedAt: now,
        })
      )
  );
  const leadModel = LEAD_MODEL[harnessId];
  const prefix = LEAD_MODEL_PREFIX[harnessId];
  if (!(leadModel && prefix && isDesktop() && isGatewayMode())) {
    return;
  }
  const lead = await findLead(ctx, organizationId);
  if (!lead || lead.modelId?.startsWith(prefix)) {
    return;
  }
  await ctx.db.patch("orchestrators", lead._id, {
    modelId: leadModel,
    revision: lead.revision + 1,
    updatedBy: userId,
    updatedAt: now,
  });
};

/**
 * The personal workspace was named after the computer's account ("Friend's
 * workspace"): it follows the name the person gives (workspaceNames.ts).
 * A workspace they renamed, or may not rename, keeps its name.
 */
const followWorkspaceName = async (
  ctx: MutationCtx,
  current: NonNullable<Awaited<ReturnType<typeof resolveActive>>>,
  previousName: string,
  name: string
) => {
  if (
    !(current.access && hasCapability(current.permissions, "workspace:update"))
  ) {
    return;
  }
  const { organization } = current.access;
  const next = followedWorkspaceName(organization, previousName, name);
  if (!next || next.length > WORKSPACE_NAME_MAX) {
    return;
  }
  await ctx.runMutation(components.betterAuth.adapter.updateOne, {
    input: {
      model: "organization",
      where: [{ field: "_id", value: organization.id }],
      update: { name: next },
    },
  });
};

/**
 * Finishes onboarding: the name goes on the account (what the app greets
 * and signs with), the email on the onboarding row (the profile only: the
 * desktop account keeps its own sign-in address), the kind of work sets up
 * its starter team, the favourite agent becomes every role's harness (`agent:manage` only), and it's marked done.
 */
export const complete = mutation({
  args: {
    name: v.string(),
    email: v.optional(v.string()),
    harness: v.optional(onboardingHarnessValidator),
    work: v.optional(teamTemplateIdValidator),
    /** More kinds of work picked: each becomes a team of its own. */
    moreWork: v.optional(v.array(teamTemplateIdValidator)),
    /** "Something else": Home offers to draft a team for it. */
    otherWork: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      throw new ConvexError("Sign in first.");
    }
    const { userId } = current;
    const name = checkName(args.name);
    const email = checkEmail(args.email);
    const account = (await ctx.runQuery(components.betterAuth.adapter.findOne, {
      model: "user",
      where: [{ field: "_id", value: userId }],
    })) as { name?: string } | null;
    await ctx.runMutation(components.betterAuth.adapter.updateOne, {
      input: {
        model: "user",
        where: [{ field: "_id", value: userId }],
        update: { name, updatedAt: Date.now() },
      },
    });
    await followWorkspaceName(ctx, current, account?.name ?? "", name);
    const canManageAgents = hasCapability(current.permissions, "agent:manage");
    // The starter team first, so the favourite agent covers its roles too.
    const actor = { organizationId: current.access.organization.id, userId };
    const moreWork = [...new Set(args.moreWork ?? [])].filter(
      (id) => id !== args.work
    );
    if (args.work && canManageAgents) {
      await applyTeamTemplate(ctx, actor, args.work);
      // Sequential: each team takes the next free slugs and position.
      for (const id of moreWork) {
        // biome-ignore lint/performance/noAwaitInLoops: slugs and positions depend on the team before
        await createTemplateTeam(ctx, actor, id);
      }
    }
    if (args.harness && canManageAgents) {
      await useHarnessByDefault(
        ctx,
        current.access.organization.id,
        userId,
        args.harness
      );
    }
    const fields = {
      completedAt: Date.now(),
      email,
      harnessId: args.harness,
      work: args.work,
      moreWork: args.work && moreWork.length > 0 ? moreWork : undefined,
      otherWork: args.otherWork?.trim().slice(0, OTHER_WORK_MAX) || undefined,
    };
    const row = await findRow(ctx, userId);
    if (row) {
      await ctx.db.patch("userOnboarding", row._id, fields);
    } else {
      await ctx.db.insert("userOnboarding", { userId, ...fields });
    }
    return null;
  },
});
