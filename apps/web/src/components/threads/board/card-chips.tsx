import {
  BubbleChatSearchIcon,
  CheckListIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { RepoKindIcon } from "#/components/repositories/repo-kind-icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { RESEARCH_TAG } from "#/lib/thread-kind.ts";

// Label chips and plan progress for the board card (table-spec section 3).

const CHIP_CLASS =
  "rounded-pill bg-card text-fg-2 inline-flex h-5 max-w-full min-w-0 items-center gap-[5px] border pr-[7px] pl-1.5 text-xs";

/** Label chip for a thread with a live run: pulsing dot swatch. */
export const WorkingChip = () => (
  <span className={CHIP_CLASS}>
    <span className="bg-st-progress size-1.5 shrink-0 animate-pulse rounded-full motion-reduce:animate-none" />
    Working
  </span>
);

const repoName = (fullName: string) => fullName.split("/").pop() ?? fullName;

/** Label chip for the repository, shown without its owner. */
export const RepoChip = ({ fullName }: { fullName: string }) => (
  <span className={CHIP_CLASS} title={fullName}>
    <RepoKindIcon size={12} />
    <span className="truncate">{repoName(fullName)}</span>
  </span>
);

/** Label chip for a task with no folder or repository (research / discussion). */
export const ResearchChip = () => (
  <span
    className={cn(CHIP_CLASS, "text-fg-3")}
    title="Research or discussion: no folder or repository"
  >
    <Icon aria-hidden="true" icon={BubbleChatSearchIcon} size={12} />
    {RESEARCH_TAG}
  </span>
);

export const PlanProgress = ({
  done,
  total,
}: {
  done: number;
  total: number;
}) => (
  <span className="text-fg-3 text-2xs flex items-center gap-1.5 tabular-nums">
    <Icon aria-hidden="true" className="size-3 shrink-0" icon={CheckListIcon} />
    <span>
      <span className="sr-only">Plan </span>
      {done}/{total}
    </span>
    <span className="bg-surface-3 h-1 min-w-10 flex-1 overflow-hidden rounded-full">
      <span
        className={cn(
          "block h-full origin-left rounded-full transition-transform duration-300",
          done === total ? "bg-green" : "bg-brand"
        )}
        style={{ transform: `scaleX(${total > 0 ? done / total : 0})` }}
      />
    </span>
  </span>
);
