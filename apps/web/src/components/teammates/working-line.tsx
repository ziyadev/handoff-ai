import { cn } from "cn";
import type { WorkingAgent } from "#/components/teammates/teammate-data.ts";
import { workingSummary } from "#/components/teammates/teammate-data.ts";

/**
 * "Working on HND-42" with a pulsing `st-progress` dot, or "Idle" with a
 * resting one: the live state line on team cards (DESIGN.md 5.7 live dot).
 */
export const WorkingLine = ({
  agents,
  className,
}: {
  agents: readonly WorkingAgent[] | undefined;
  className?: string;
}) => {
  const working = (agents?.length ?? 0) > 0;
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap",
        working ? "text-fg-2" : "text-fg-3",
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          working ? "bg-st-progress motion-safe:animate-pulse" : "bg-fg-4"
        )}
      />
      <span className="truncate">{workingSummary(agents)}</span>
    </span>
  );
};
