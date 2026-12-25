import type { Infer } from "convex/values";
import { ConvexError, v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { action, mutation, query } from "./_generated/server";
import { isDesktop } from "./harnessFallback";
import { HARNESS_DEFAULT_MODEL, isHarnessModel } from "./harnessModels";
import type { LocalFolderCandidate } from "./harnessWorker";
import { findLocalFoldersRequest, workerConfigured } from "./harnessWorker";
import { GATEWAY_DEFAULT_MODEL, isGatewayMode } from "./llmGateway";
import { hasCapability } from "./permissions";
import { activeRoles, findLead } from "./teamModel";
import { resolveActive } from "./workspaces";

// First run of the desktop app (apps/web/src/routes/onboarding.tsx): the
// person's name, an optional email for their profile, their favourite coding
// agent and, optionally, a first folder. One `userOnboarding` row per user
// marks it done. Installs from before onboarding (any thread or chat in the
// workspace) count as done, so nobody who already works in Handoff sees it.

/** The coding agents onboarding offers (they run on the computer's logins). */
export const onboardingHarnessValidator = v.union(
  v.literal("claude-code"),
  v.literal("codex"),
  v.literal("github-copilot")
);
export type OnboardingHarness = Infer<typeof onboardingHarnessValidator>;

const MAX_NAME = 80;
const MAX_EMAIL = 254;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const MAX_FOUND_FOLDERS = 6;

/**
 * The lead orchestrator's model per favourite agent, in the desktop app (the
 * local gateway serves the Claude and ChatGPT subscriptions). Copilot has no
 * orchestrator model, so the lead keeps its own.
 */
const LEAD_MODEL: Partial<Record<OnboardingHarness, string>> = {
  "claude-code": GATEWAY_DEFAULT_MODEL,
  codex: "openai-codex/gpt-6.2-sol",
};
const LEAD_MODEL_PREFIX: Partial<Record<OnboardingHarness, string>> = {
  "claude-code": "anthropic/",
  codex: "openai-codex/",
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
    };
  },
});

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
 * Finishes onboarding: the name goes on the account (what the app greets
 * and signs with), the email on the onboarding row (the profile only: the
 * desktop account keeps its own sign-in address), the favourite agent
 * becomes every role's harness (`agent:manage` only), and it's marked done.
 */
export const complete = mutation({
  args: {
    name: v.string(),
    email: v.optional(v.string()),
    harness: v.optional(onboardingHarnessValidator),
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
    await ctx.runMutation(components.betterAuth.adapter.updateOne, {
      input: {
        model: "user",
        where: [{ field: "_id", value: userId }],
        update: { name, updatedAt: Date.now() },
      },
    });
    const canManageAgents = hasCapability(current.permissions, "agent:manage");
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

const foundFolderValidator = v.object({
  git: v.boolean(),
  name: v.string(),
  path: v.string(),
});

/**
 * "Find by name" (desktop app): folders on this computer whose name matches,
 * best first, for the person to pick one. Adding it is `repositories.addLocal`.
 */
export const findFolders = action({
  args: { query: v.string() },
  returns: v.union(
    v.object({ ok: v.literal(true), folders: v.array(foundFolderValidator) }),
    v.object({ ok: v.literal(false), message: v.string() })
  ),
  handler: async (ctx, args) => {
    const text = args.query.trim().slice(0, MAX_NAME);
    if (!text) {
      return { ok: true as const, folders: [] };
    }
    if (!isDesktop()) {
      throw new ConvexError(
        "Local folders are only available in the desktop app."
      );
    }
    const viewer: { organizationId: string } | null = await ctx.runQuery(
      internal.repositories.viewer,
      {}
    );
    if (!viewer) {
      throw new ConvexError("No active workspace.");
    }
    if (!workerConfigured()) {
      return {
        ok: false as const,
        message: "Handoff is still starting. Try again in a moment.",
      };
    }
    const extraPaths: string[] = await ctx.runQuery(
      internal.orchestratorFolders.localFolderPaths,
      { organizationId: viewer.organizationId }
    );
    let found: Awaited<ReturnType<typeof findLocalFoldersRequest>>;
    try {
      found = await findLocalFoldersRequest({ query: text, extraPaths });
    } catch {
      return {
        ok: false as const,
        message: "Couldn't look for folders. Try Browse… instead.",
      };
    }
    if (!found.ok) {
      return { ok: false as const, message: found.message };
    }
    return {
      ok: true as const,
      folders: found.candidates
        .slice(0, MAX_FOUND_FOLDERS)
        .map(({ git, name, path }: LocalFolderCandidate) => ({
          git,
          name,
          path,
        })),
    };
  },
});
