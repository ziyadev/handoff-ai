import type { AnyFieldApi } from "@tanstack/react-form";
import { useForm, useStore } from "@tanstack/react-form";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { FormAlert, SubmitButton } from "#/components/auth/auth-controls.tsx";
import { AuthForm, selectIsSubmitting } from "#/components/auth/auth-form.tsx";
import { AuthLayout } from "#/components/auth/auth-layout.tsx";
import { TextField } from "#/components/auth/text-field.tsx";
import { Button } from "#/components/ui/button.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import { skipEmailPagesOnDesktop } from "#/lib/auth-guard.ts";
import {
  MIN_PASSWORD_LENGTH,
  PASSWORDS_DONT_MATCH,
  resetPasswordSchema,
} from "#/lib/auth-schemas.ts";
import { searchParams, textParam } from "#/lib/search-params.ts";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

// Re-checked whenever either password field changes.
const confirmPasswordValidators = {
  onChangeListenTo: ["password" as const],
  onChange: ({ value, fieldApi }: { value: string; fieldApi: AnyFieldApi }) =>
    value && value !== fieldApi.form.getFieldValue("password")
      ? PASSWORDS_DONT_MATCH
      : undefined,
};

// Landing page of the emailed reset link: /reset-password?token=... (valid)
// or /reset-password?error=INVALID_TOKEN (expired/used).
export const Route = createFileRoute("/(auth)/reset-password")({
  validateSearch: searchParams({
    token: textParam,
    error: textParam,
  }),
  beforeLoad: skipEmailPagesOnDesktop,
  head: () => pageHead(PUBLIC_PAGES.resetPassword),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const { token, error } = Route.useSearch();

  if (error || !token) {
    return (
      <AuthLayout
        character="security"
        description={authErrorMessage({
          code: (error ?? "INVALID_TOKEN").toUpperCase(),
          status: 400,
        })}
        footer={
          <Link
            className="text-brand font-medium underline-offset-3 hover:underline"
            to="/sign-in"
          >
            Back to sign in
          </Link>
        }
        title="Reset link didn't work"
      >
        <Button asChild className="w-full" size="lg">
          <Link to="/forgot-password">Request a new link</Link>
        </Button>
      </AuthLayout>
    );
  }

  return <ResetPasswordForm token={token} />;
}

function ResetPasswordForm({ token }: { token: string }) {
  const navigate = Route.useNavigate();
  const [formError, setFormError] = useState<string>();

  const form = useForm({
    defaultValues: { password: "", confirmPassword: "" },
    validators: {
      onChange: resetPasswordSchema,
      onSubmit: resetPasswordSchema,
    },
    onSubmit: async ({ value }) => {
      setFormError(undefined);
      const { error } = await authClient.resetPassword({
        newPassword: value.password,
        token,
      });
      if (error) {
        setFormError(authErrorMessage(error));
        return;
      }
      await navigate({ to: "/sign-in", search: { reset: true } });
    },
  });
  const isSubmitting = useStore(form.store, selectIsSubmitting);

  return (
    <AuthLayout
      character="security"
      description="Pick a new password for your account. You'll be signed out on other devices."
      title="Choose a new password"
    >
      <AuthForm onSubmit={form.handleSubmit}>
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        <form.Field name="password">
          {(field) => (
            <TextField
              autoComplete="new-password"
              autoFocus
              description={`At least ${MIN_PASSWORD_LENGTH} characters.`}
              field={field}
              label="New password"
              type="password"
            />
          )}
        </form.Field>
        <form.Field
          name="confirmPassword"
          validators={confirmPasswordValidators}
        >
          {(field) => (
            <TextField
              autoComplete="new-password"
              field={field}
              label="Confirm password"
              type="password"
            />
          )}
        </form.Field>
        <SubmitButton pending={isSubmitting}>Update password</SubmitButton>
      </AuthForm>
    </AuthLayout>
  );
}
