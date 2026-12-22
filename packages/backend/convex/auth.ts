import type { AuthFunctions, GenericCtx } from "@convex-dev/better-auth";
import { createClient } from "@convex-dev/better-auth";
import { convex } from "@convex-dev/better-auth/plugins";
import {
  isRunMutationCtx,
  requireActionCtx,
  requireRunMutationCtx,
} from "@convex-dev/better-auth/utils";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import type { BetterAuthOptions } from "better-auth/minimal";
import { betterAuth } from "better-auth/minimal";
import { organization } from "better-auth/plugins/organization";
import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import { env, query } from "./_generated/server";
import authConfig from "./auth.config";
import authSchema from "./betterAuth/schema";
import {
  sendInvitationEmail,
  sendResetPasswordEmail,
  sendVerificationEmail,
} from "./email";
import { companyDomain } from "./imageFetch";
import {
  ac,
  DEFAULT_ROLE_CAPABILITIES,
  DYNAMIC_ROLES,
  isPersonalMetadata,
  isValidSlug,
  OWNER_ROLE,
  parseRoleList,
  permissionsFromCapabilities,
  roles,
  slugify,
  WORKSPACE_NAME_MAX,
} from "./permissions";
import { deleteAvatarsForUser, getAvatarUrl } from "./profile";

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const ONE_HOUR_IN_SECONDS = 60 * 60;
const SEVEN_DAYS_IN_SECONDS = 7 * 24 * ONE_HOUR_IN_SECONDS;
const MAX_ROLES_PER_WORKSPACE = 20;
const SLUG_SUFFIX_LENGTH = 4;
const SLUG_ATTEMPTS = 5;
const LEADING_AT = /^@/u;

// Triggers run inside the component's mutation (same transaction), see
// https://labs.convex.dev/better-auth/triggers
const authFunctions: AuthFunctions = internal.auth;

// Component client. Better Auth's tables (user, session, account,
// organization, member, invitation, organizationRole, ...) live inside the
// locally installed betterAuth component (convex/betterAuth).
export const authComponent = createClient<DataModel, typeof authSchema>(
  components.betterAuth,
  {
    authFunctions,
    local: { schema: authSchema },
    triggers: {
      user: {
        // App-side cleanup when Better Auth deletes a user (deleteUser).
        // Sessions and accounts are deleted by Better Auth itself. Add every
        // future user-owned table here.
        onDelete: async (ctx, doc) => {
          await deleteAvatarsForUser(ctx, doc._id);
          await ctx.runMutation(internal.preferences.deleteForUser, {
            userId: doc._id,
          });
          await ctx.runMutation(internal.workspaces.deleteForUser, {
            userId: doc._id,
          });
        },
      },
    },
  }
);

export const { onCreate, onUpdate, onDelete } = authComponent.triggersApi();

// REQUIRE_EMAIL_VERIFICATION=true (set it on production deployments) gates
// sign-in on a verified address. Unset/false (dev default): sign-up signs the
// user straight in and no verification email is sent automatically; the
// /verify-email flow (sendVerificationEmail) still works when called.
const isEmailVerificationRequired = () =>
  env.REQUIRE_EMAIL_VERIFICATION === "true";

const badRequest = (message: string) =>
  new APIError("BAD_REQUEST", { message });

const randomSuffix = () =>
  Math.random()
    .toString(36)
    .slice(2, 2 + SLUG_SUFFIX_LENGTH)
    .padEnd(SLUG_SUFFIX_LENGTH, "0");

const validateWorkspaceFields = (data: { name?: unknown; slug?: unknown }) => {
  if (data.name !== undefined) {
    const name = typeof data.name === "string" ? data.name.trim() : "";
    if (!name || name.length > WORKSPACE_NAME_MAX) {
      throw badRequest(
        `Workspace name must be 1-${WORKSPACE_NAME_MAX} characters.`
      );
    }
  }
  if (
    data.slug !== undefined &&
    !(typeof data.slug === "string" && isValidSlug(data.slug))
  ) {
    throw badRequest(
      "Workspace URL must be 2-48 lowercase letters, digits or dashes."
    );
  }
};

/** `<base>-<random>` that no workspace uses yet (slugs are globally unique). */
const freeSlug = async (
  ctx: GenericCtx<DataModel>,
  base: string,
  attempts: number
): Promise<string> => {
  const slug = `${base}-${randomSuffix()}`;
  if (attempts <= 1) {
    return slug;
  }
  const taken = await ctx.runQuery(
    components.betterAuth.workspace.isSlugTaken,
    { slug }
  );
  return taken ? await freeSlug(ctx, base, attempts - 1) : slug;
};

/**
 * The user's default workspace (personal first, else first membership),
 * creating their personal workspace when they have none. Idempotent; runs on
 * sign-up, on every new session (lazy backfill for accounts that predate
 * workspaces) and from api.workspaces.ensureDefault for older live sessions.
 */
export const ensureDefaultWorkspace = async (
  ctx: GenericCtx<DataModel>,
  userId: string
): Promise<string | null> => {
  const existing = await ctx.runQuery(
    components.betterAuth.workspace.defaultOrganization,
    { userId }
  );
  if (existing.organizationId) {
    return existing.organizationId;
  }
  if (!(existing.user && isRunMutationCtx(ctx))) {
    return null;
  }
  const [emailName = ""] = existing.user.email.split("@");
  const base = (slugify(existing.user.name || emailName) || "workspace").slice(
    0,
    40
  );
  const slug = await freeSlug(ctx, base, SLUG_ATTEMPTS);
  const [firstName] = existing.user.name.trim().split(" ");
  const created = await createAuth(ctx).api.createOrganization({
    body: {
      name: firstName ? `${firstName}'s workspace` : "Personal workspace",
      slug,
      userId,
      keepCurrentActiveOrganization: true,
      metadata: { personal: true },
    },
  });
  return created?.id ?? null;
};

/** Lowercased domains of SIGNUP_ALLOWED_DOMAINS ("@" and spaces tolerated). */
const allowedSignupDomains = (): string[] =>
  (env.SIGNUP_ALLOWED_DOMAINS ?? "")
    .split(",")
    .map((domain) => domain.trim().replace(LEADING_AT, "").toLowerCase())
    .filter(Boolean);

/**
 * Sign-up gate (SIGNUP_ALLOWED_DOMAINS). Unset/empty = open sign-up (dev
 * default). When set, only addresses on a listed domain, or with an unexpired
 * pending workspace invitation, may create an account. Closes the open
 * spend on the deployment-wide OPENROUTER_API_KEY.
 */
const assertSignupAllowed = async (
  ctx: GenericCtx<DataModel>,
  rawEmail: string
) => {
  const domains = allowedSignupDomains();
  if (domains.length === 0) {
    return;
  }
  const email = rawEmail.trim().toLowerCase();
  if (domains.includes(email.slice(email.lastIndexOf("@") + 1))) {
    return;
  }
  const invitation = await ctx.runQuery(components.betterAuth.adapter.findOne, {
    model: "invitation",
    where: [
      { field: "email", value: email },
      { field: "status", value: "pending" },
      { field: "expiresAt", operator: "gt", value: Date.now() },
    ],
  });
  if (!invitation) {
    throw new APIError("FORBIDDEN", {
      message:
        "Sign-up is limited to invited teammates. Ask a workspace admin to invite you.",
    });
  }
};

export const createAuthOptions = (ctx: GenericCtx<DataModel>) => {
  return {
    // Static web origin (TanStack Start proxies /api/auth/* to Convex). Email
    // links are built from it, so it must be the app URL, not *.convex.site.
    baseURL: env.SITE_URL,
    trustedOrigins: [env.SITE_URL],
    secret: env.BETTER_AUTH_SECRET,
    database: authComponent.adapter(ctx),
    emailAndPassword: {
      enabled: true,
      // When true, sign-in returns 403 EMAIL_NOT_VERIFIED until verified and
      // sign-up creates no session.
      requireEmailVerification: isEmailVerificationRequired(),
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      resetPasswordTokenExpiresIn: ONE_HOUR_IN_SECONDS,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await sendResetPasswordEmail(requireActionCtx(ctx), {
          to: user.email,
          url,
        });
      },
    },
    emailVerification: {
      sendOnSignUp: isEmailVerificationRequired(),
      // Re-send when an unverified user tries to sign in.
      sendOnSignIn: isEmailVerificationRequired(),
      autoSignInAfterVerification: true,
      expiresIn: ONE_HOUR_IN_SECONDS,
      sendVerificationEmail: async ({ user, url }) => {
        await sendVerificationEmail(requireActionCtx(ctx), {
          to: user.email,
          url,
        });
      },
    },
    user: {
      // /settings/profile "Change email". Verified users get a verification
      // link at the new address (the email changes once it is clicked).
      // Unverified users (dev: REQUIRE_EMAIL_VERIFICATION unset) switch
      // immediately; a verification link for the new address is still logged.
      changeEmail: {
        enabled: true,
        updateEmailWithoutVerification: !isEmailVerificationRequired(),
      },
      // /settings/profile "Delete account" (password-confirmed, immediate).
      // App data is cleaned up by the user.onDelete trigger above.
      deleteUser: { enabled: true },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            await assertSignupAllowed(ctx, user.email);
          },
          // Every new account gets a personal workspace.
          after: async (user) => {
            await ensureDefaultWorkspace(ctx, user.id);
          },
        },
      },
      session: {
        create: {
          // New sessions start in the user's default workspace. Also creates
          // the personal workspace for accounts that predate workspaces.
          before: async (session) => {
            const activeOrganizationId = await ensureDefaultWorkspace(
              ctx,
              session.userId
            );
            return { data: { ...session, activeOrganizationId } };
          },
        },
      },
    },
    hooks: {
      // /organization/leave deletes the member without running the
      // organization plugin's afterRemoveMember hook, so run the same cleanup
      // here (removal by an admin goes through afterRemoveMember below).
      after: createAuthMiddleware(async (hookCtx) => {
        if (hookCtx.path !== "/organization/leave") {
          return;
        }
        const returned: unknown = hookCtx.context.returned;
        if (!returned || isAPIError(returned) || typeof returned !== "object") {
          return;
        }
        const { organizationId, userId } = returned as {
          organizationId?: unknown;
          userId?: unknown;
        };
        if (typeof organizationId !== "string" || typeof userId !== "string") {
          return;
        }
        await requireRunMutationCtx(ctx).runMutation(
          internal.workspaces.memberRemoved,
          { organizationId, userId }
        );
      }),
    },
    // Better Auth's built-in limiter (per IP + path). Stored in the component's
    // rateLimit table: in-memory storage would be per-isolate on Convex.
    // Email sends are additionally limited per recipient in email.ts.
    //
    // Requests reach Convex through the web app's /api/auth proxy and its
    // server functions, which carry no trusted client IP, so every caller
    // shares one bucket per path. The session and Convex-token reads run on
    // every page load (server render + client), on every token refresh and
    // reconnect, so a shared 100/min bucket ran dry with a few open tabs: then
    // every client got 429s for the rest of the window, Convex auth was
    // cleared and pages sat on their skeletons for up to a minute. These reads
    // need a valid session cookie and change nothing, so they are not limited.
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/get-session": false,
        "/convex/token": false,
        "/convex/jwks": false,
        "/convex/.well-known/openid-configuration": false,
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 3 },
        "/send-verification-email": { window: 60, max: 3 },
        "/reset-password": { window: 60, max: 5 },
        "/change-password": { window: 60, max: 5 },
        "/change-email": { window: 60, max: 3 },
        "/delete-user": { window: 60, max: 3 },
        "/organization/create": { window: 60, max: 5 },
        "/organization/invite-member": { window: 60, max: 10 },
      },
    },
    plugins: [
      convex({ authConfig }),
      // Workspaces = Better Auth organizations. Access control: static
      // `owner` + per-workspace dynamic roles, see permissions.ts.
      organization({
        ac,
        roles,
        creatorRole: OWNER_ROLE,
        allowUserToCreateOrganization: true,
        invitationExpiresIn: SEVEN_DAYS_IN_SECONDS,
        cancelPendingInvitationsOnReInvite: true,
        requireEmailVerificationOnInvitation: isEmailVerificationRequired(),
        dynamicAccessControl: {
          enabled: true,
          maximumRolesPerOrganization: MAX_ROLES_PER_WORKSPACE,
        },
        sendInvitationEmail: async ({
          id,
          email,
          organization: org,
          inviter,
        }) => {
          await sendInvitationEmail(requireActionCtx(ctx), {
            to: email,
            url: `${env.SITE_URL}/invite/${id}`,
            workspaceName: org.name,
            inviterName: inviter.user.name || inviter.user.email,
          });
        },
        organizationHooks: {
          beforeCreateOrganization: ({ organization: org }) => {
            validateWorkspaceFields(org);
            return Promise.resolve();
          },
          afterCreateOrganization: async ({ organization: org, user }) => {
            // The company's logo turns up a moment later (workspaceLogo.ts).
            const domain = companyDomain(user.email);
            if (domain) {
              await requireRunMutationCtx(ctx).scheduler.runAfter(
                0,
                internal.workspaceLogo.discover,
                { organizationId: org.id, domain }
              );
            }
            await requireRunMutationCtx(ctx).runMutation(
              internal.teamSeed.seed,
              { organizationId: org.id, userId: user.id }
            );
            await requireRunMutationCtx(ctx).runMutation(
              components.betterAuth.workspace.seedRoles,
              {
                organizationId: org.id,
                roles: DYNAMIC_ROLES.map((role) => ({
                  role,
                  permission: JSON.stringify(
                    permissionsFromCapabilities(DEFAULT_ROLE_CAPABILITIES[role])
                  ),
                })),
              }
            );
          },
          beforeUpdateOrganization: ({ organization: org }) => {
            validateWorkspaceFields(org);
            if (org.metadata !== undefined) {
              throw badRequest("Workspace metadata can't be changed.");
            }
            return Promise.resolve();
          },
          beforeDeleteOrganization: ({ organization: org }) => {
            if (isPersonalMetadata(org.metadata)) {
              throw badRequest("Your personal workspace can't be deleted.");
            }
            return Promise.resolve();
          },
          afterDeleteOrganization: async ({ organization: org }) => {
            await requireRunMutationCtx(ctx).runMutation(
              internal.workspaces.deleteWorkspaceData,
              { organizationId: org.id }
            );
          },
          afterRemoveMember: async ({ organization: org, user }) => {
            await requireRunMutationCtx(ctx).runMutation(
              internal.workspaces.memberRemoved,
              { organizationId: org.id, userId: user.id }
            );
          },
          // The personal workspace keeps exactly one owner (its creator), so
          // it can never be left or handed over.
          beforeUpdateMemberRole: ({ organization: org, newRole }) => {
            if (
              isPersonalMetadata(org.metadata) &&
              parseRoleList(newRole).includes(OWNER_ROLE)
            ) {
              throw badRequest("A personal workspace has a single owner.");
            }
            return Promise.resolve();
          },
          beforeCreateInvitation: ({ organization: org, invitation }) => {
            if (
              isPersonalMetadata(org.metadata) &&
              parseRoleList(invitation.role).includes(OWNER_ROLE)
            ) {
              throw badRequest("A personal workspace has a single owner.");
            }
            return Promise.resolve();
          },
        },
      }),
    ],
  } satisfies BetterAuthOptions;
};

export const createAuth = (ctx: GenericCtx<DataModel>) =>
  betterAuth(createAuthOptions(ctx));

/**
 * The signed-in Better Auth user (`{ _id, name, email, emailVerified, image, ... }`),
 * or `null` when signed out. Use from the web app as `api.auth.getCurrentUser`.
 * `image` is a fresh URL of the avatar uploaded to Convex storage when there
 * is one (avatars.ts), else Better Auth's `user.image`.
 */
export const getCurrentUser = query({
  args: {},
  handler: async (ctx) => {
    const user = await authComponent.safeGetAuthUser(ctx);
    if (!user) {
      return null;
    }
    const avatarUrl = await getAvatarUrl(ctx, user._id);
    return { ...user, image: avatarUrl ?? user.image ?? null };
  },
});
