import { MessageMultiple01Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import {
  CardCount,
  CardError,
  CompactEmpty,
  MoreRow,
  RowsSkeleton,
  ThreadKey,
} from "#/components/home/card-parts.tsx";
import { ParticipantStack } from "#/components/home/home-avatars.tsx";
import { RepoKindIcon } from "#/components/repositories/repo-kind-icon.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import {
  MessageBody,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { ResearchTag } from "#/components/threads/research-tag.tsx";
import { SourceIcon } from "#/components/threads/thread-row.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import type { LiveThread } from "#/lib/home-cards.ts";

const MAX_ROWS = 4;

const LiveThreadRow = ({ thread }: { thread: LiveThread }) => (
  <li>
    <ThreadLink
      className="border-divider hover:bg-surface-2 focus-visible:bg-surface-2 flex flex-col gap-1.5 border-t px-3.5 py-2.5 transition-colors outline-none"
      threadId={thread.id}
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
      {thread.line ? (
        <span className="text-fg-2 flex min-w-0 items-start gap-1.5 text-sm">
          {thread.lineAuthor ? (
            <ParticipantAvatar
              className="mt-px"
              participant={thread.lineAuthor}
              size={16}
            />
          ) : null}
          <span className="line-clamp-2 min-w-0">
            {thread.lineAuthorName ? (
              <span className="sr-only">{thread.lineAuthorName}: </span>
            ) : null}
            <MessageBody body={thread.line} />
          </span>
        </span>
      ) : null}
      <span className="text-fg-3 flex min-w-0 items-center gap-2.5 text-xs">
        {/* The status line names its author; stack workers here. */}
        <ParticipantStack agents={thread.agents} humans={thread.humans} />
        <span className="ml-auto flex min-w-0 items-center gap-2.5">
          {thread.source ? (
            <span className="flex shrink-0 items-center gap-1 max-sm:hidden">
              <SourceIcon size={12} source={thread.source.kind} />
              {thread.source.label}
            </span>
          ) : null}
          {thread.repo ? (
            <span className="flex min-w-0 items-center gap-1">
              <RepoKindIcon size={12} />
              <span className="truncate font-mono text-[12px]">
                {thread.repo}
              </span>
            </span>
          ) : (
            <ResearchTag />
          )}
          <span className="shrink-0 tabular-nums">{thread.cost}</span>
        </span>
      </span>
    </ThreadLink>
  </li>
);

interface LiveThreadsCardProps {
  isError: boolean;
  isPending: boolean;
  onCompose: () => void;
  threads: LiveThread[];
}

const LiveThreadsBody = ({
  isError,
  isPending,
  onCompose,
  visible,
}: Omit<LiveThreadsCardProps, "threads"> & { visible: LiveThread[] }) => {
  if (isPending) {
    return <RowsSkeleton rows={2} />;
  }
  if (isError) {
    return <CardError what="threads" />;
  }
  if (visible.length === 0) {
    return (
      <CompactEmpty
        description="Hand off a problem above, and it shows up here."
        icon={MessageMultiple01Icon}
        title="No threads in progress"
      >
        <Button onClick={onCompose} size="sm" variant="ghost">
          Write one above
        </Button>
      </CompactEmpty>
    );
  }
  return (
    <ul className="flex flex-col">
      {visible.map((thread) => (
        <LiveThreadRow key={thread.key} thread={thread} />
      ))}
    </ul>
  );
};

// Threads the orchestrator is driving right now, latest activity first.
export const LiveThreadsCard = ({
  threads,
  onCompose,
  isPending,
  isError,
}: LiveThreadsCardProps) => {
  const visible = threads.slice(0, MAX_ROWS);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Live threads {isPending ? null : <CardCount value={threads.length} />}
        </CardTitle>
        <CardAction>
          <Button asChild size="sm" variant="ghost">
            <Link to="/threads">View all</Link>
          </Button>
        </CardAction>
      </CardHeader>
      <LiveThreadsBody
        isError={isError}
        isPending={isPending}
        onCompose={onCompose}
        visible={visible}
      />
      <MoreRow count={threads.length - visible.length} to="/threads" />
    </Card>
  );
};
