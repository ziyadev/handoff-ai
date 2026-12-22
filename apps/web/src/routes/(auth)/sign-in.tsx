import { useForm, useStore } from "@tanstack/react-form";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { FormAlert, SubmitButton } from "#/components/auth/auth-controls.tsx";
import { AuthForm, selectIsSubmitting } from "#/components/auth/auth-form.tsx";
import { AuthLayout } from "#/components/auth/auth-layout.tsx";
import { TextField } from "#/components/auth/text-field.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import {
  comesFromInvite,
  POST_SIGN_IN_PATH,
  redirectIfAuthenticated,
  sanitizeRedirect,
} from "#/lib/auth-guard.ts";
import { signInSchema } from "#/lib/auth-schemas.ts";
import { flagParam, searchParams, textParam } from "#/lib/search-params.ts";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

const EMAIL_NOT_VERIFIED = 403;
const VERIFY_CALLBACK_URL = "/verify-email?verified=true";

export const Route = createFileRoute("/(auth)/sign-in")({
  validateSearch: searchParams({
    redirect: textParam,
    reset: flagParam,
  }),
  beforeLoad: redirectIfAuthenticated,
  head: () => pageHead(PUBLIC_PAGES.signIn),
  component: SignInPage,
});

function SignInPage() {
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
      description={
        comesFromInvite(search.redirect)
          ? "You're invited to a workspace. Sign in with the email the invite was sent to, or create an account."
          : "Welcome back. Sign in to your workspace."
      }
      footer={
        <>
          New to Handoff?{" "}
          <Link
            className="text-primary font-medium underline-offset-3 hover:underline"
            search={{ redirect: search.redirect }}
            to="/sign-up"
          >
            Create an account
          </Link>
        </>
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
                <Link
                  className="text-fg-2 hover:text-foreground text-xs"
                  to="/forgot-password"
                >
                  Forgot password?
                </Link>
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
