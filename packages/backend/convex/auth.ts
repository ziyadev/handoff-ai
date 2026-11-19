import type { GenericCtx } from "@convex-dev/better-auth";
import { createClient } from "@convex-dev/better-auth";
import { convex } from "@convex-dev/better-auth/plugins";
import { requireActionCtx } from "@convex-dev/better-auth/utils";
import type { BetterAuthOptions } from "better-auth/minimal";
import { betterAuth } from "better-auth/minimal";
import { components } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import { env, query } from "./_generated/server";
import authConfig from "./auth.config";
import { sendResetPasswordEmail, sendVerificationEmail } from "./email";

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const ONE_HOUR_IN_SECONDS = 60 * 60;

// Component client: Better Auth's tables (user, session, account,
// verification, rateLimit, ...) live inside the betterAuth component.
export const authComponent = createClient<DataModel>(components.betterAuth);

// REQUIRE_EMAIL_VERIFICATION=true (set it on production deployments) gates
// sign-in on a verified address. Unset/false (dev default): sign-up signs the
// user straight in and no verification email is sent automatically; the
// /verify-email flow (sendVerificationEmail) still works when called.
const isEmailVerificationRequired = () =>
  env.REQUIRE_EMAIL_VERIFICATION === "true";

export const createAuthOptions = (ctx: GenericCtx<DataModel>) =>
  ({
    // Static web origin (TanStack Start proxies /api/auth/* to Convex). Email
    // links are built from it, so it must be the app URL, not *.convex.site.
    baseURL: env.SITE_URL,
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
    // Better Auth's built-in limiter (per IP + path). Stored in the component's
    // rateLimit table: in-memory storage would be per-isolate on Convex.
    // Email sends are additionally limited per recipient in email.ts.
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 3 },
        "/send-verification-email": { window: 60, max: 3 },
        "/reset-password": { window: 60, max: 5 },
      },
    },
    plugins: [convex({ authConfig })],
  }) satisfies BetterAuthOptions;

export const createAuth = (ctx: GenericCtx<DataModel>) =>
  betterAuth(createAuthOptions(ctx));

/**
 * The signed-in Better Auth user (`{ _id, name, email, emailVerified, image, ... }`),
 * or `null` when signed out. Use from the web app as `api.auth.getCurrentUser`.
 */
export const getCurrentUser = query({
  args: {},
  handler: async (ctx) => (await authComponent.safeGetAuthUser(ctx)) ?? null,
});
