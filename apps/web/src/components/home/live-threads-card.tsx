import { Link } from "@tanstack/react-router";
import { MessagesSquareIcon } from "lucide-react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import {
  CardCount,
  CompactEmpty,
  MoreRow,
  ThreadKey,
} from "#/components/home/card-parts.tsx";
import { ParticipantStack } from "#/components/home/home-avatars.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import type { LiveThread } from "#/lib/mock-home.ts";
import { LEAD_ID } from "#/lib/mock-orchestrators.ts";

const MAX_ROWS = 4;

const LiveThreadRow = ({ thread }: { thread: LiveThread }) => (
  <li>
    <Link
      className="border-divider hover:bg-surface-2 focus-visible:bg-surface-2 flex flex-col gap-1.5 border-t px-3.5 py-2.5 transition-colors outline-none"
      params={{ threadId: thread.id }}
      to="/threads/$threadId"
    >
      <span className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden="true"
          className="bg-st-progress size-1.5 shrink-0 animate-pulse rounded-full"
        />
        <ThreadKey value={thread.key} />
        <span className="min-w-0 flex-1 truncate text-base font-[450]">
          {thread.title}
        </span>
        <span className="text-fg-3 shrink-0 text-xs">{thread.updated}</span>
      </span>
      <span className="text-fg-2 flex min-w-0 items-start gap-1.5 text-sm">
        <OrchestratorAvatar
          className="mt-px"
          orchestratorId={LEAD_ID}
          size={16}
        />
        <span className="line-clamp-2 min-w-0">
          <span className="sr-only">Handoff: </span>
          {thread.orchestratorLine}
        </span>
      </span>
      <span className="text-fg-3 flex min-w-0 items-center gap-2.5 text-xs">
        {/* The orchestrator already leads the status line; stack workers. */}
        <ParticipantStack
          agents={thread.agents.filter((agent) => agent.harness)}
          humans={thread.humans}
        />
        <span className="ml-auto flex min-w-0 items-center gap-2.5">
          {thread.source ? (
            <span className="flex shrink-0 items-center gap-1 max-sm:hidden">
              <IntegrationIcon name={thread.source.toLowerCase()} size={12} />
              {thread.source}
            </span>
          ) : null}
          <span className="truncate font-mono text-[11px]">{thread.repo}</span>
          <span className="shrink-0 tabular-nums">{thread.cost}</span>
        </span>
      </span>
    </Link>
  </li>
);

interface LiveThreadsCardProps {
  onCompose: () => void;
  threads: LiveThread[];
}

// Threads the orchestrator is driving right now, latest activity first.
export const LiveThreadsCard = ({
  threads,
  onCompose,
}: LiveThreadsCardProps) => {
  const visible = threads.slice(0, MAX_ROWS);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Live threads <CardCount value={threads.length} />
        </CardTitle>
        <CardAction>
          <Button asChild size="sm" variant="ghost">
            <Link to="/threads">View all</Link>
          </Button>
        </CardAction>
      </CardHeader>
      {visible.length === 0 ? (
        <CompactEmpty
          description="Hand off a problem above, or let a signal open one."
          icon={MessagesSquareIcon}
          title="No threads in progress"
        >
          <Button onClick={onCompose} size="sm" variant="ghost">
            Write one above
          </Button>
        </CompactEmpty>
      ) : (
        <ul className="flex flex-col">
          {visible.map((thread) => (
            <LiveThreadRow key={thread.key} thread={thread} />
          ))}
        </ul>
      )}
      <MoreRow count={threads.length - visible.length} to="/threads" />
    </Card>
  );
};
