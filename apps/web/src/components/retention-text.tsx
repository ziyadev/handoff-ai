import { cn } from "cn";
import type { RetentionNote } from "#/lib/retention.ts";

/** Muted retention text; amber only when the deadline is close. */
export const RetentionText = ({
  note,
  className,
}: {
  className?: string;
  note: RetentionNote;
}) => (
  <span className={cn(note.warn ? "text-amber" : "text-fg-3", className)}>
    {note.text}
  </span>
);
