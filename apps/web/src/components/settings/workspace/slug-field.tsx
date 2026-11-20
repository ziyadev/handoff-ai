import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { isValidSlug } from "@handoff/backend/convex/permissions";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import type { ChangeEvent } from "react";
import { useCallback } from "react";
import { FieldDescription, FieldLabel } from "#/components/ui/field.tsx";
import { Input } from "#/components/ui/input.tsx";

export type SlugStatus =
  | "unchanged"
  | "invalid"
  | "checking"
  | "available"
  | "taken";

const ALLOWED_INPUT = /[^a-z0-9-]/gu;

/** Validity + uniqueness of a workspace URL slug (reactive Convex check). */
export const useSlugStatus = (slug: string, currentSlug?: string) => {
  const unchanged = slug === currentSlug;
  const valid = isValidSlug(slug);
  const { data } = useQuery(
    convexQuery(
      api.workspaces.isSlugAvailable,
      valid && !unchanged ? { slug } : "skip"
    )
  );
  if (unchanged) {
    return "unchanged" satisfies SlugStatus;
  }
  if (!valid) {
    return "invalid" satisfies SlugStatus;
  }
  if (data === undefined) {
    return "checking" satisfies SlugStatus;
  }
  return data ? "available" : "taken";
};

const statusText: Record<SlugStatus, string> = {
  unchanged: "Changing the URL will break existing links.",
  invalid: "2-48 lowercase letters, digits or dashes.",
  checking: "Checking availability…",
  available: "This URL is available.",
  taken: "This URL is already taken.",
};

interface SlugFieldProps {
  disabled?: boolean;
  id: string;
  onChange: (slug: string) => void;
  status: SlugStatus;
  value: string;
}

/** "handoff.ai/<slug>" input with an availability hint. */
export const SlugField = ({
  id,
  value,
  onChange,
  status,
  disabled,
}: SlugFieldProps) => {
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange(event.target.value.toLowerCase().replace(ALLOWED_INPUT, "")),
    [onChange]
  );
  const isError = status === "taken" || (status === "invalid" && value !== "");
  return (
    <>
      <FieldLabel htmlFor={id}>Workspace URL</FieldLabel>
      <div className="flex">
        <span className="bg-surface-2 border-input text-fg-2 flex h-7.5 items-center rounded-l-md border border-r-0 px-2.5 text-base">
          handoff.ai/
        </span>
        <Input
          aria-describedby={`${id}-hint`}
          aria-invalid={isError || undefined}
          className="rounded-l-none"
          disabled={disabled}
          id={id}
          maxLength={48}
          onChange={handleChange}
          spellCheck={false}
          value={value}
        />
      </div>
      <FieldDescription
        className={cn(
          isError && "text-red",
          status === "available" && "text-green"
        )}
        id={`${id}-hint`}
      >
        {statusText[status]}
      </FieldDescription>
    </>
  );
};
