import type { AnyFieldApi } from "@tanstack/react-form";
import { useForm, useStore } from "@tanstack/react-form";
import { useCallback, useState } from "react";
import { toast } from "sonner";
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
import { changeEmailSchema } from "#/lib/auth-schemas.ts";

// Where Better Auth sends the user after they click the verification link.
const CALLBACK_URL = "/settings/profile";

interface ChangeEmailDialogProps {
  email: string;
  emailVerified: boolean;
}

/**
 * Better Auth changeEmail. Verified addresses get a confirmation link at the
 * new address (the change applies once clicked). Unverified ones (dev, with
 * REQUIRE_EMAIL_VERIFICATION unset) switch immediately.
 */
export const ChangeEmailDialog = ({
  email,
  emailVerified,
}: ChangeEmailDialogProps) => {
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState<string>();

  const sameEmailValidator = useCallback(
    ({ value }: { value: string; fieldApi: AnyFieldApi }) =>
      value.trim().toLowerCase() === email.toLowerCase()
        ? "That's already your email"
        : undefined,
    [email]
  );

  const form = useForm({
    defaultValues: { newEmail: "" },
    validators: { onChange: changeEmailSchema, onSubmit: changeEmailSchema },
    onSubmit: async ({ value }) => {
      setFormError(undefined);
      const newEmail = value.newEmail.trim().toLowerCase();
      const { error } = await authClient.changeEmail({
        newEmail,
        callbackURL: CALLBACK_URL,
      });
      if (error) {
        setFormError(authErrorMessage(error));
        return;
      }
      if (emailVerified) {
        toast.success(`Check ${newEmail} for a link to confirm the change`);
        setOpen(false);
        return;
      }
      // Unverified accounts switch immediately, unless the address is taken
      // (Better Auth then answers success without changing anything).
      const { data } = await authClient.getSession({
        query: { disableCookieCache: true },
      });
      if (data?.user.email !== newEmail) {
        setFormError("That email can't be used. Try another address.");
        return;
      }
      toast.success("Email updated");
      setOpen(false);
    },
  });
  const isSubmitting = useStore(form.store, selectIsSubmitting);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next);
      if (!next) {
        form.reset();
        setFormError(undefined);
      }
    },
    [form]
  );

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogTrigger asChild>
        <Button size="sm" variant="secondary">
          Change email
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-[min(420px,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle>Change email</DialogTitle>
          <DialogDescription>
            {emailVerified
              ? "We'll send a confirmation link to the new address. Your email changes once you click it."
              : "Your email is updated right away. You'll use the new address to sign in."}
          </DialogDescription>
        </DialogHeader>
        <AuthForm onSubmit={form.handleSubmit}>
          {formError ? <FormAlert>{formError}</FormAlert> : null}
          <div className="text-fg-2 text-sm">
            Current email:{" "}
            <span className="text-foreground font-medium">{email}</span>
          </div>
          <form.Field
            name="newEmail"
            validators={{ onChange: sameEmailValidator }}
          >
            {(field) => (
              <TextField
                autoComplete="email"
                autoFocus
                field={field}
                label="New email"
                placeholder="you@example.com"
                type="email"
              />
            )}
          </form.Field>
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <SubmitButton
              className="w-auto"
              pending={isSubmitting}
              size="default"
            >
              {emailVerified ? "Send link" : "Change email"}
            </SubmitButton>
          </div>
        </AuthForm>
      </DialogContent>
    </Dialog>
  );
};
