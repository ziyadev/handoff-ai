import { useForm, useStore } from "@tanstack/react-form";
import { useCallback, useState } from "react";
import { FormAlert, SubmitButton } from "#/components/auth/auth-controls.tsx";
import { AuthForm, selectIsSubmitting } from "#/components/auth/auth-form.tsx";
import { TextField } from "#/components/auth/text-field.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/components/ui/dialog.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import { deleteAccountSchema } from "#/lib/auth-schemas.ts";
import { clearComposerDrafts } from "#/lib/composer-draft.ts";

const selectConfirmEmail = (state: { values: { confirmEmail: string } }) =>
  state.values.confirmEmail;

/**
 * Better Auth deleteUser, confirmed by typing the account email and the
 * password (the password also satisfies Better Auth's fresh-session check).
 * Convex-side data is cleaned up by the user.onDelete trigger (convex/auth.ts).
 */
export const DeleteAccountDialog = ({ email }: { email: string }) => {
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState<string>();

  const matchesEmail = useCallback(
    (value: string) => value.trim().toLowerCase() === email.toLowerCase(),
    [email]
  );
  const confirmEmailValidator = useCallback(
    ({ value }: { value: string }) =>
      value && !matchesEmail(value)
        ? "Type your account email exactly"
        : undefined,
    [matchesEmail]
  );

  const form = useForm({
    defaultValues: { confirmEmail: "", password: "" },
    validators: {
      onChange: deleteAccountSchema,
      onSubmit: deleteAccountSchema,
    },
    onSubmit: async ({ value }) => {
      setFormError(undefined);
      const { error } = await authClient.deleteUser({
        password: value.password,
      });
      if (error) {
        setFormError(authErrorMessage(error));
        return;
      }
      clearComposerDrafts();
      // Full reload resets the Convex client (same as signOut()).
      window.location.assign("/sign-in");
    },
  });
  const isSubmitting = useStore(form.store, selectIsSubmitting);
  const confirmEmail = useStore(form.store, selectConfirmEmail);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (isSubmitting) {
        return;
      }
      setOpen(next);
      if (!next) {
        form.reset();
        setFormError(undefined);
      }
    },
    [form, isSubmitting]
  );

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogTrigger asChild>
        <Button size="sm" variant="destructive">
          Delete account
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-[min(420px,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle>Delete account</DialogTitle>
          <DialogDescription>
            This permanently deletes your account, signs you out everywhere and
            removes your profile data. This can't be undone.
          </DialogDescription>
        </DialogHeader>
        <AuthForm onSubmit={form.handleSubmit}>
          {formError ? <FormAlert>{formError}</FormAlert> : null}
          <form.Field
            name="confirmEmail"
            validators={{ onChange: confirmEmailValidator }}
          >
            {(field) => (
              <TextField
                autoComplete="off"
                field={field}
                label={`Type ${email} to confirm`}
                placeholder={email}
              />
            )}
          </form.Field>
          <form.Field name="password">
            {(field) => (
              <TextField
                autoComplete="current-password"
                field={field}
                label="Password"
                type="password"
              />
            )}
          </form.Field>
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button disabled={isSubmitting} type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <SubmitButton
              className="w-auto"
              disabled={!matchesEmail(confirmEmail)}
              pending={isSubmitting}
              size="default"
              variant="destructive"
            >
              Delete my account
            </SubmitButton>
          </div>
        </AuthForm>
      </DialogContent>
    </Dialog>
  );
};
