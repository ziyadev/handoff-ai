import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import type { AnyFieldApi } from "@tanstack/react-form";
import { useStore } from "@tanstack/react-form";
import type { ChangeEvent, ReactNode } from "react";
import { useCallback } from "react";
import { AuthInput } from "#/components/auth/auth-controls.tsx";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "#/components/ui/field.tsx";
import { Icon } from "#/components/ui/icon.tsx";

const selectSubmissionAttempts = (state: { submissionAttempts: number }) =>
  state.submissionAttempts;

/** First error message from TanStack Form / zod errors (strings or `{ message }`). */
const firstErrorMessage = (errors: unknown[]): string | undefined => {
  for (const error of errors) {
    if (typeof error === "string" && error) {
      return error;
    }
    if (
      error &&
      typeof error === "object" &&
      "message" in error &&
      typeof error.message === "string" &&
      error.message
    ) {
      return error.message;
    }
  }
};

interface TextFieldProps {
  autoComplete?: string;
  autoFocus?: boolean;
  description?: ReactNode;
  field: AnyFieldApi;
  label: string;
  labelAction?: ReactNode;
  placeholder?: string;
  type?: "email" | "password" | "text";
}

/** A TanStack Form field rendered with the shadcn Field pattern (data-invalid + aria-invalid). */
export function TextField({
  autoComplete,
  autoFocus,
  description,
  field,
  label,
  labelAction,
  placeholder,
  type = "text",
}: TextFieldProps) {
  // Validation runs on every change (so errors clear as you type), but errors
  // only show once the field was left or the form was submitted.
  // Subscribe to submissionAttempts: form.Field only re-renders on field state.
  const submissionAttempts = useStore(
    field.form.store,
    selectSubmissionAttempts
  );
  const hasInteracted = field.state.meta.isBlurred || submissionAttempts > 0;
  const isInvalid = hasInteracted && !field.state.meta.isValid;
  const errorMessage = isInvalid
    ? firstErrorMessage(field.state.meta.errors)
    : undefined;
  const showDescription = Boolean(description) && !isInvalid;
  const errorId = `${field.name}-error`;
  const descriptionId = `${field.name}-description`;
  let describedBy: string | undefined;
  if (errorMessage) {
    describedBy = errorId;
  } else if (showDescription) {
    describedBy = descriptionId;
  }
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      field.handleChange(event.target.value),
    [field]
  );

  return (
    // DESIGN.md 5.2 sizing on top of the shadcn Field: gap 6px, label
    // 12.5px/500, hint 12px fg-3, error 12px red with icon.
    <Field className="gap-1.5" data-invalid={isInvalid || undefined}>
      <div className="flex items-center justify-between gap-2">
        <FieldLabel
          className="text-foreground leading-snug"
          htmlFor={field.name}
        >
          {label}
        </FieldLabel>
        {labelAction}
      </div>
      <AuthInput
        aria-describedby={describedBy}
        aria-invalid={isInvalid || undefined}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        id={field.name}
        name={field.name}
        onBlur={field.handleBlur}
        onChange={handleChange}
        placeholder={placeholder}
        type={type}
        value={field.state.value as string}
      />
      {showDescription ? (
        <FieldDescription className="text-fg-3 text-xs" id={descriptionId}>
          {description}
        </FieldDescription>
      ) : null}
      {errorMessage ? (
        <FieldError
          className="text-red flex items-center gap-1 text-xs"
          id={errorId}
        >
          <Icon
            aria-hidden
            className="size-3 shrink-0"
            icon={AlertCircleIcon}
          />
          <span>{errorMessage}</span>
        </FieldError>
      ) : null}
    </Field>
  );
}
