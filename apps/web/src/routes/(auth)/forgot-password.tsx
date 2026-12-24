import { useForm, useStore } from "@tanstack/react-form";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import { FormAlert, SubmitButton } from "#/components/auth/auth-controls.tsx";
import { AuthForm, selectIsSubmitting } from "#/components/auth/auth-form.tsx";
import { AuthLayout } from "#/components/auth/auth-layout.tsx";
import { TextField } from "#/components/auth/text-field.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import { redirectIfAuthenticated } from "#/lib/auth-guard.ts";
import { forgotPasswordSchema } from "#/lib/auth-schemas.ts";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

export const Route = createFileRoute("/(auth)/forgot-password")({
  beforeLoad: redirectIfAuthenticated,
  head: () => pageHead(PUBLIC_PAGES.forgotPassword),
  component: ForgotPasswordPage,
});

function ForgotPasswordPage() {
  const [formError, setFormError] = useState<string>();
  const [sentTo, setSentTo] = useState<string>();
  const resetSentTo = useCallback(() => setSentTo(undefined), []);

  const form = useForm({
    defaultValues: { email: "" },
    validators: {
      onChange: forgotPasswordSchema,
      onSubmit: forgotPasswordSchema,
    },
    onSubmit: async ({ value }) => {
      setFormError(undefined);
      const { error } = await authClient.requestPasswordReset({
        email: value.email,
        // The emailed link lands here with ?token=... (or ?error=INVALID_TOKEN).
        redirectTo: "/reset-password",
      });
      if (error) {
        setFormError(authErrorMessage(error));
        return;
      }
      setSentTo(value.email);
    },
  });
  const isSubmitting = useStore(form.store, selectIsSubmitting);

  const footer = (
    <Link
      className="text-brand font-medium underline-offset-3 hover:underline"
      to="/sign-in"
    >
      Back to sign in
    </Link>
  );

  if (sentTo) {
    // Same answer whether or not the account exists (no enumeration).
    return (
      <AuthLayout
        character="research"
        description={
          <>
            If an account exists for{" "}
            <span className="text-foreground font-medium">{sentTo}</span>, we
            sent a link to reset its password. It expires in 1 hour.
          </>
        }
        footer={footer}
        title="Check your inbox"
      >
        <SubmitButton onClick={resetSentTo} type="button" variant="secondary">
          Use a different email
        </SubmitButton>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      character="research"
      description="Enter your account's email and we'll send you a reset link."
      footer={footer}
      title="Forgot your password?"
    >
      <AuthForm onSubmit={form.handleSubmit}>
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
        <SubmitButton pending={isSubmitting}>Send reset link</SubmitButton>
      </AuthForm>
    </AuthLayout>
  );
}
