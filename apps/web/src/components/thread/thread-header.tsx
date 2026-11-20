import { UsersIcon } from "lucide-react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { StatusIcon, statusLabel } from "#/components/status-icon.tsx";
import { groupAgents } from "#/components/thread/agents-panel.tsx";
import {
  formatUsd,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { isAgent } from "#/components/thread/use-thread-state.ts";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type {
  HumanParticipant,
  MockThreadDetail,
  Participant,
} from "#/lib/mock-thread.ts";
import { isViewerId } from "#/lib/viewer.ts";

const PERCENT = 100;

const Budget = ({ used, limit }: { limit: number; used: number }) => {
  const ratio = Math.min(used / limit, 1);
  return (
    <span className="text-fg-3 flex items-center gap-2 text-xs">
      <span className="tabular-nums">
        <span className="text-fg-2">{formatUsd(used)}</span> of{" "}
        {formatUsd(limit)}
      </span>
      <span
        aria-label={`Budget ${Math.round(ratio * PERCENT)}% used`}
        aria-valuemax={PERCENT}
        aria-valuemin={0}
        aria-valuenow={Math.round(ratio * PERCENT)}
        className="bg-surface-3 h-1 w-14 overflow-hidden rounded-full"
        role="progressbar"
      >
        <span
          className="bg-primary animate-grow-x block h-full origin-left rounded-full"
          style={{ transform: `scaleX(${ratio})` }}
        />
      </span>
    </span>
  );
};

const MAX_VISIBLE = 5;
const STACK_SIZE = 22;

/** Lead, specialists, then workers, then people with the viewer first. */
const stackOrder = (participants: Participant[]): Participant[] => {
  const humans = participants.filter(
    (item): item is HumanParticipant => item.kind === "human"
  );
  const { groups } = groupAgents(participants.filter(isAgent));
  return [
    ...groups.map((group) => group.orchestrator),
    ...groups.flatMap((group) => group.workers),
    ...humans.filter((item) => isViewerId(item.id)),
    ...humans.filter((item) => !isViewerId(item.id)),
  ];
};

/**
 * Overlapping avatars in one 22px box each. Every item gets its own stacking
 * slot (each overlaps the one before it, so the +N chip reads in full), and
 * the ring follows the avatar's own shape: round for people, the 28% tile
 * for orchestrators (lead and specialists), rounded-md for workers.
 * `--stack-ring` matches whatever sits behind the stack (hover fill included).
 */
const ParticipantStack = ({
  participants,
  onOpen,
}: {
  onOpen: () => void;
  participants: Participant[];
}) => {
  const ordered = stackOrder(participants);
  const shown = ordered.slice(0, MAX_VISIBLE);
  const extra = ordered.length - shown.length;
  const label = `${ordered.length} in this thread`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={`${label}: ${ordered.map((item) => item.name).join(", ")}`}
          className="group/stack hover:bg-surface-2 -my-0.5 flex items-center rounded-md p-0.5 transition-colors outline-none [--stack-ring:var(--background)] hover:[--stack-ring:var(--surface-2)] focus-visible:shadow-[0_0_0_2px_var(--ring)]"
          onClick={onOpen}
          type="button"
        >
          <span aria-hidden="true" className="flex items-center -space-x-1.5">
            {shown.map((item, index) => (
              <span
                className="relative grid shrink-0"
                key={item.id}
                style={{ zIndex: index + 1 }}
              >
                <ParticipantAvatar
                  className="ring-2 ring-(--stack-ring) transition-[box-shadow]"
                  participant={item}
                  size={STACK_SIZE}
                />
              </span>
            ))}
            {extra > 0 ? (
              <span
                className="bg-surface-2 group-hover/stack:bg-surface-3 text-fg-2 text-2xs relative grid size-[22px] shrink-0 place-items-center rounded-full font-semibold tabular-nums ring-2 ring-(--stack-ring) transition-[box-shadow]"
                style={{ zIndex: shown.length + 1 }}
              >
                +{extra}
              </span>
            ) : null}
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
};

interface ThreadHeaderProps {
  onOpenPanel: () => void;
  participants: Participant[];
  thread: MockThreadDetail;
}

export const ThreadHeader = ({
  thread,
  participants,
  onOpenPanel,
}: ThreadHeaderProps) => (
  <header className="max-nav:px-4 max-nav:pt-4 flex shrink-0 flex-col gap-2.5 border-b px-6 pt-5 pb-3.5">
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-fg-3 mb-1 font-mono text-[11px]">{thread.key}</p>
        <h1 className="text-xl leading-[1.3] font-semibold tracking-[-0.018em] text-balance">
          {thread.title}
        </h1>
      </div>
      <Button
        className="wide:hidden shrink-0"
        onClick={onOpenPanel}
        size="sm"
        variant="secondary"
      >
        <UsersIcon />
        Agents
      </Button>
    </div>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Badge>
        <StatusIcon className="size-3" status={thread.status} />
        {statusLabel[thread.status]}
      </Badge>
      <Badge>
        <IntegrationIcon name={thread.source.icon} size={12} />
        {thread.source.label}
        <span className="text-fg-3 font-mono text-[11px] font-normal">
          {thread.source.issueKey}
        </span>
      </Badge>
      <span className="text-fg-2 flex items-center gap-1.5 text-xs">
        <IntegrationIcon name="github" size={12} />
        <span className="font-mono text-[11px]">{thread.repo}</span>
      </span>
      <Budget limit={thread.budget.limit} used={thread.budget.used} />
      <span className="text-fg-3 text-xs max-sm:hidden">
        Opened {thread.opened}
      </span>
      <span className="ml-auto">
        <ParticipantStack onOpen={onOpenPanel} participants={participants} />
      </span>
    </div>
  </header>
);
