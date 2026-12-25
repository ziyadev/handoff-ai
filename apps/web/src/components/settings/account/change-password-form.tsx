import type { AnyFieldApi } from "@tanstack/react-form";
import { useForm, useStore } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { FormAlert, SubmitButton } from "#/components/auth/auth-controls.tsx";
import { AuthForm, selectIsSubmitting } from "#/components/auth/auth-form.tsx";
import { TextField } from "#/components/auth/text-field.tsx";
import { SESSIONS_QUERY_KEY } from "#/components/settings/account/sessions-list.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import { Field, FieldLabel } from "#/components/ui/field.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import {
  changePasswordSchema,
  MIN_PASSWORD_LENGTH,
  PASSWORDS_DONT_MATCH,
} from "#/lib/auth-schemas.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";

// Re-checked whenever either new-password field changes.
const confirmPasswordValidators = {
  onChangeListenTo: ["newPassword" as const],
  onChange: ({ value, fieldApi }: { value: string; fieldApi: AnyFieldApi }) =>
    value && value !== fieldApi.form.getFieldValue("newPassword")
      ? PASSWORDS_DONT_MATCH
      : undefined,
};

const DEFAULT_VALUES = {
  currentPassword: "",
  newPassword: "",
  confirmPassword: "",
  revokeOtherSessions: true,
};

const CheckboxField = ({
  field,
  label,
}: {
  field: AnyFieldApi;
  label: string;
}) => {
  const handleCheckedChange = useCallback(
    (checked: boolean | "indeterminate") =>
      field.handleChange(checked === true),
    [field]
  );
  return (
    <Field className="items-center gap-2" orientation="horizontal">
      <Checkbox
        checked={field.state.value as boolean}
        id={field.name}
        onCheckedChange={handleCheckedChange}
      />
      <FieldLabel className="text-foreground font-normal" htmlFor={field.name}>
        {label}
      </FieldLabel>
    </Field>
  );
};

/** Better Auth changePassword, optionally revoking every other session. */
export const ChangePasswordForm = () => {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string>();

  const form = useForm({
    defaultValues: DEFAULT_VALUES,
    validators: {
      onChange: changePasswordSchema,
      onSubmit: changePasswordSchema,
    },
    onSubmit: async ({ value, formApi }) => {
      setFormError(undefined);
      const { error } = await authClient.changePassword({
        currentPassword: value.currentPassword,
        newPassword: value.newPassword,
        revokeOtherSessions: value.revokeOtherSessions,
      });
      if (error) {
        setFormError(
          error.code === "INVALID_PASSWORD"
            ? "Your current password is incorrect."
            : authErrorMessage(error)
        );
        return;
      }
      formApi.reset(DEFAULT_VALUES);
      await queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
      toast.success(
        value.revokeOtherSessions
          ? "Password updated. Other sessions were signed out."
          : "Password updated"
      );
    },
  });
  const isSubmitting = useStore(form.store, selectIsSubmitting);

  return (
    <div className="max-w-[400px] pt-3.5">
      <AuthForm onSubmit={form.handleSubmit}>
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        <form.Field name="currentPassword">
          {(field) => (
            <TextField
              autoComplete="current-password"
              field={field}
              label="Current password"
              type="password"
            />
          )}
        </form.Field>
        <form.Field name="newPassword">
          {(field) => (
            <TextField
              autoComplete="new-password"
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
              label="Confirm new password"
              type="password"
            />
          )}
        </form.Field>
        {/* One person on one computer: no other sessions to sign out. */}
        {IS_DESKTOP ? null : (
          <form.Field name="revokeOtherSessions">
            {(field) => (
              <CheckboxField
                field={field}
                label="Sign out of all other sessions"
              />
            )}
          </form.Field>
        )}
        <SubmitButton
          className="w-auto self-start"
          pending={isSubmitting}
          size="default"
        >
          Update password
        </SubmitButton>
      </AuthForm>
    </div>
  );
};
