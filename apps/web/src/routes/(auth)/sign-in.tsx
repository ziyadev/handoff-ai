import { useForm, useStore } from "@tanstack/react-form";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { FormAlert, SubmitButton } from "#/components/auth/auth-controls.tsx";
import { AuthForm, selectIsSubmitting } from "#/components/auth/auth-form.tsx";
import { AuthLayout } from "#/components/auth/auth-layout.tsx";
import { TextField } from "#/components/auth/text-field.tsx";
import { Button } from "#/components/ui/button.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import {
  comesFromInvite,
  POST_SIGN_IN_PATH,
  redirectIfAuthenticated,
  sanitizeRedirect,
} from "#/lib/auth-guard.ts";
import { signInSchema } from "#/lib/auth-schemas.ts";
import { desktopSignInHref, IS_DESKTOP } from "#/lib/desktop.ts";
import { flagParam, searchParams, textParam } from "#/lib/search-params.ts";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

const EMAIL_NOT_VERIFIED = 403;
const VERIFY_CALLBACK_URL = "/verify-email?verified=true";

interface SignInSearch {
  manual?: unknown;
  redirect?: unknown;
  signedOut?: unknown;
}

/**
 * Signed-in people go to the app. On the desktop app nobody types a password:
 * the window signs in to this computer's account (routes/api/desktop/sign-in.ts),
 * unless they asked for the password form or just signed out.
 */
const signInGuard = async (
  args: Parameters<typeof redirectIfAuthenticated>[0]
): Promise<void> => {
  await redirectIfAuthenticated(args);
  const search = args.location.search as SignInSearch;
  if (IS_DESKTOP && !(search.manual || search.signedOut)) {
    throw redirect({
      href: desktopSignInHref(sanitizeRedirect(search.redirect)),
      reloadDocument: true,
    });
  }
};

export const Route = createFileRoute("/(auth)/sign-in")({
  validateSearch: searchParams({
    /** Desktop: the password form, for an account made before auto sign-in. */
    manual: flagParam,
    redirect: textParam,
    reset: flagParam,
    /** Desktop: signed out from the user menu; signing in again is a click. */
    signedOut: flagParam,
  }),
  beforeLoad: signInGuard,
  head: () => pageHead(PUBLIC_PAGES.signIn),
  component: SignInPage,
});

const passwordFormHref = (redirectTo: string | undefined): string => {
  const search = new URLSearchParams({ manual: "true" });
  if (redirectTo) {
    search.set("redirect", redirectTo);
  }
  return `/sign-in?${search.toString()}`;
};

/** Desktop, after signing out: one click signs this computer's account back in. */
const SignedOutPage = ({ redirectTo }: { redirectTo?: string }) => (
  <AuthLayout
    description="Your threads, folders and agents stay on this computer."
    title="You're signed out"
  >
    <div className="flex flex-col gap-3">
      <Button asChild className="w-full" size="lg">
        <a href={desktopSignInHref(sanitizeRedirect(redirectTo))}>Sign in</a>
      </Button>
      <Button asChild className="w-full" size="lg" variant="ghost">
        <a href={passwordFormHref(redirectTo)}>Sign in with a password</a>
      </Button>
    </div>
  </AuthLayout>
);

const signInDescription = (redirectTo: string | undefined): string => {
  if (IS_DESKTOP) {
    return "Sign in with the email and password of your Handoff account on this computer.";
  }
  return comesFromInvite(redirectTo)
    ? "You're invited to a workspace. Sign in with the email the invite was sent to, or create an account."
    : "Welcome back. Sign in to your workspace.";
};

function SignInPage() {
  const search = Route.useSearch();
  if (IS_DESKTOP && search.signedOut && !search.manual) {
    return <SignedOutPage redirectTo={search.redirect} />;
  }
  return <SignInForm />;
}

function SignInForm() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [formError, setFormError] = useState<string>();

  const form = useForm({
    defaultValues: { email: "", password: "" },
    validators: { onChange: signInSchema, onSubmit: signInSchema },
    onSubmit: async ({ value }) => {
      setFormError(undefined);
      const { error } = await authClient.signIn.email({
        email: value.email,
        password: value.password,
        // Used by the verification email Better Auth re-sends to unverified users.
        callbackURL: VERIFY_CALLBACK_URL,
      });
      if (error?.status === EMAIL_NOT_VERIFIED) {
        // Better Auth re-sends the verification email (sendOnSignIn).
        await navigate({
          to: "/verify-email",
          search: { email: value.email },
        });
        return;
      }
      if (error) {
        setFormError(authErrorMessage(error));
        return;
      }
      // Full navigation so the Convex client starts authenticated (expectAuth).
      window.location.assign(
        sanitizeRedirect(search.redirect) ?? POST_SIGN_IN_PATH
      );
    },
  });
  const isSubmitting = useStore(form.store, selectIsSubmitting);

  return (
    <AuthLayout
      description={signInDescription(search.redirect)}
      footer={
        IS_DESKTOP ? undefined : (
          <>
            New to Handoff?{" "}
            <Link
              className="text-brand font-medium underline-offset-3 hover:underline"
              search={{ redirect: search.redirect }}
              to="/sign-up"
            >
              Create an account
            </Link>
          </>
        )
      }
      title="Sign in"
    >
      <AuthForm onSubmit={form.handleSubmit}>
        {search.reset ? (
          <FormAlert variant="ok">
            Password updated. Sign in with your new password.
          </FormAlert>
        ) : null}
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        <form.Field name="email">
          {(field) => (
            <TextField
              autoComplete="email"
              autoFocus
              field={field}
              label="Email"
              placeholder="you@company.com"
              type="email"
            />
          )}
        </form.Field>
        <form.Field name="password">
          {(field) => (
            <TextField
              autoComplete="current-password"
              field={field}
              label="Password"
              labelAction={
                // No email leaves a computer: no reset link there.
                IS_DESKTOP ? undefined : (
                  <Link
                    className="text-fg-2 hover:text-foreground text-xs"
                    to="/forgot-password"
                  >
                    Forgot password?
                  </Link>
                )
              }
              type="password"
            />
          )}
        </form.Field>
        <SubmitButton pending={isSubmitting}>Sign in</SubmitButton>
      </AuthForm>
    </AuthLayout>
  );
}
