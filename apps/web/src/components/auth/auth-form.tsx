import type { FormEvent, ReactNode } from "react";
import { useCallback } from "react";
import { FieldGroup } from "#/components/ui/field.tsx";

/** Store selector for `useStore(form.store, selectIsSubmitting)`. */
export const selectIsSubmitting = (state: { isSubmitting: boolean }) =>
  state.isSubmitting;

/**
 * `<form>` wrapper for TanStack Form: prevents the native submit, skips browser
 * validation (zod messages are shown inline instead) and lays fields out in a FieldGroup.
 * Pass `form.handleSubmit` (bound by TanStack Form) as `onSubmit`.
 */
export function AuthForm({
  children,
  onSubmit,
}: {
  children: ReactNode;
  onSubmit: () => unknown;
}) {
  const handleSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      event.stopPropagation();
      onSubmit();
    },
    [onSubmit]
  );

  return (
    <form noValidate onSubmit={handleSubmit}>
      <FieldGroup className="gap-4">{children}</FieldGroup>
    </form>
  );
}
