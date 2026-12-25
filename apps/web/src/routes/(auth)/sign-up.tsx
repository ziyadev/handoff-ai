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
import { MIN_PASSWORD_LENGTH, signUpSchema } from "#/lib/auth-schemas.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { searchParams, textParam } from "#/lib/search-params.ts";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

export const Route = createFileRoute("/(auth)/sign-up")({
  validateSearch: searchParams({ redirect: textParam }),
  beforeLoad: redirectIfAuthenticated,
  head: () => pageHead(PUBLIC_PAGES.signUp),
  component: SignUpPage,
});

/**
 * The desktop app makes its account by itself (apps/desktop/host/src/
 * local-account.ts); this form is only reached by its URL there.
 */
const signUpDescription = (redirectTo: string | undefined): string => {
  if (IS_DESKTOP) {
    return "Your account stays on this computer.";
  }
  return comesFromInvite(redirectTo)
    ? "Use the email your invite was sent to. You join the workspace next."
    : "Hand work to AI coding agents and see what every thread costs.";
};

function SignUpPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [formError, setFormError] = useState<string>();

  const form = useForm({
    defaultValues: { name: "", email: "", password: "" },
    validators: { onChange: signUpSchema, onSubmit: signUpSchema },
    onSubmit: async ({ value }) => {
      setFormError(undefined);
      const { data, error } = await authClient.signUp.email({
        name: value.name.trim(),
        email: value.email,
        password: value.password,
        // Where the emailed verification link lands (signed in) afterwards.
        callbackURL: "/verify-email?verified=true",
      });
      if (error) {
        setFormError(authErrorMessage(error));
        return;
      }
      if (data?.token) {
        // Verification not required (REQUIRE_EMAIL_VERIFICATION unset on the
        // deployment): the user is signed in. Full navigation so the Convex
        // client starts authenticated.
        window.location.assign(
          sanitizeRedirect(search.redirect) ?? POST_SIGN_IN_PATH
        );
        return;
      }
      // Verification required: no session until the emailed link is opened.
      await navigate({ to: "/verify-email", search: { email: value.email } });
    },
  });
  const isSubmitting = useStore(form.store, selectIsSubmitting);

  return (
    <AuthLayout
      character="release"
      description={signUpDescription(search.redirect)}
      footer={
        <>
          Already have an account?{" "}
          <Link
            className="text-brand font-medium underline-offset-3 hover:underline"
            search={{ redirect: search.redirect }}
            to="/sign-in"
          >
            Sign in
          </Link>
        </>
      }
      title={IS_DESKTOP ? "Create an account" : "Create your account"}
    >
      <AuthForm onSubmit={form.handleSubmit}>
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        <form.Field name="name">
          {(field) => (
            <TextField
              autoComplete="name"
              autoFocus
              field={field}
              label="Name"
              placeholder="Ada Lovelace"
            />
          )}
        </form.Field>
        <form.Field name="email">
          {(field) => (
            <TextField
              autoComplete="email"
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
              autoComplete="new-password"
              description={`At least ${MIN_PASSWORD_LENGTH} characters.`}
              field={field}
              label="Password"
              type="password"
            />
          )}
        </form.Field>
        <SubmitButton pending={isSubmitting}>Create account</SubmitButton>
      </AuthForm>
    </AuthLayout>
  );
}
