import { BubbleChatSearchIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { Icon } from "#/components/ui/icon.tsx";
import { RESEARCH_TAG } from "#/lib/thread-kind.ts";

/**
 * Where a folder or repository chip would go on a task with neither: a quiet
 * "No folder" tag (research, writing and other work with no code to ship).
 */
export const ResearchTag = ({
  className,
  size = 12,
}: {
  className?: string;
  size?: number;
}) => (
  <span
    className={cn(
      "text-fg-3 inline-flex min-w-0 items-center gap-1.5 text-xs",
      className
    )}
    title="Works in its own space: no folder or repository"
  >
    <Icon
      className="text-fg-3 shrink-0"
      icon={BubbleChatSearchIcon}
      size={size}
    />
    <span className="truncate">{RESEARCH_TAG}</span>
  </span>
);
