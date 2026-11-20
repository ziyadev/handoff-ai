import { useForm, useStore } from "@tanstack/react-form";
import { toast } from "sonner";
import { SubmitButton } from "#/components/auth/auth-controls.tsx";
import { AuthForm, selectIsSubmitting } from "#/components/auth/auth-form.tsx";
import { TextField } from "#/components/auth/text-field.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import { profileNameSchema } from "#/lib/auth-schemas.ts";

const selectName = (state: { values: { name: string } }) => state.values.name;

/** Display name (Better Auth updateUser). The shell re-renders via the reactive currentUserQuery. */
export const NameForm = ({ name }: { name: string }) => {
  const form = useForm({
    defaultValues: { name },
    validators: { onChange: profileNameSchema, onSubmit: profileNameSchema },
    onSubmit: async ({ value, formApi }) => {
      const nextName = value.name.trim();
      const { error } = await authClient.updateUser({ name: nextName });
      if (error) {
        toast.error(authErrorMessage(error));
        return;
      }
      formApi.reset({ name: nextName });
      toast.success("Name updated");
    },
  });
  const isSubmitting = useStore(form.store, selectIsSubmitting);
  const currentValue = useStore(form.store, selectName);
  const isUnchanged = currentValue.trim() === name.trim();

  return (
    <AuthForm onSubmit={form.handleSubmit}>
      <div className="flex items-start gap-2 max-sm:flex-col max-sm:items-stretch">
        <div className="min-w-0 flex-1">
          <form.Field name="name">
            {(field) => (
              <TextField
                autoComplete="name"
                field={field}
                label="Full name"
                placeholder="Your name"
              />
            )}
          </form.Field>
        </div>
        <SubmitButton
          className="mt-[22px] w-auto max-sm:mt-0"
          disabled={isUnchanged}
          pending={isSubmitting}
          size="default"
        >
          Save
        </SubmitButton>
      </div>
    </AuthForm>
  );
};
