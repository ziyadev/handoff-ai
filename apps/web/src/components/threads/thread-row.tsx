import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { PencilLineIcon } from "lucide-react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import {
  agentStateLabel,
  formatUsd,
  MessageBody,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import type { AgentParticipant, AgentState } from "#/lib/mock-thread.ts";
import type { ThreadSource, ThreadSummary } from "#/lib/mock-threads.ts";
import {
  formatAgo,
  listStatusGlyph,
  listStatusLabel,
  sourceLabel,
} from "#/lib/mock-threads.ts";
import { useParticipant } from "#/lib/viewer.ts";

const MAX_AGENTS = 4;

const agentDot: Record<AgentState, string> = {
  working: "bg-st-progress animate-pulse",
  "needs-you": "bg-brand",
  done: "bg-green",
  error: "bg-red",
  paused: "bg-gray",
};

/** Brand glyph for the signal source; manual threads get a pencil. */
export const SourceIcon = ({
  source,
  size = 12,
}: {
  size?: number;
  source: ThreadSource;
}) => {
  if (source === "manual") {
    return (
      <PencilLineIcon
        aria-label={sourceLabel.manual}
        className="text-fg-4 shrink-0"
        role="img"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <IntegrationIcon label={sourceLabel[source]} name={source} size={size} />
  );
};

/** Agent avatar with a 6px state dot (DESIGN.md 5.11 presence placement). */
const AgentWithDot = ({ agent }: { agent: AgentParticipant }) => (
  <span className="relative inline-flex shrink-0">
    <ParticipantAvatar
      className="shadow-[0_0_0_1.5px_var(--background)]"
      participant={agent}
      size={20}
    />
    <span
      className={cn(
        "ring-background absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-2",
        agentDot[agent.status]
      )}
    />
  </span>
);

export const AgentStack = ({ agents }: { agents: AgentParticipant[] }) => {
  const shown = agents.slice(0, MAX_AGENTS);
  const label = agents
    .map((item) => `${item.name}: ${agentStateLabel[item.status]}`)
    .join(", ");
  return (
    <span className="inline-flex items-center [&>*+*]:-ml-1" title={label}>
      <span className="sr-only">{label}</span>
      {shown.map((item) => (
        <AgentWithDot agent={item} key={item.id} />
      ))}
    </span>
  );
};

const StatusBadge = ({ thread }: { thread: ThreadSummary }) => {
  if (thread.status === "needs-you") {
    return <Badge variant="brand">Needs you</Badge>;
  }
  if (thread.status === "failed") {
    return <Badge variant="red">Failed</Badge>;
  }
  if (thread.status === "review") {
    return <Badge variant="violet">In review</Badge>;
  }
  return null;
};

/** "Fixer: last update text" under the title. */
const LastUpdate = ({ thread }: { thread: ThreadSummary }) => {
  const author = useParticipant(thread.lastUpdate.authorId);
  return (
    <span className="text-fg-3 flex min-w-0 items-center gap-1.5 text-xs">
      <SourceIcon source={thread.source} />
      <span className="truncate">
        {author ? (
          <span className="text-fg-2 font-medium">{author.name}: </span>
        ) : null}
        <MessageBody body={thread.lastUpdate.text} />
      </span>
    </span>
  );
};

/** Column headers matching ThreadRow's widths; hidden on phones. */
export const ThreadListHeader = () => (
  <div
    aria-hidden="true"
    className="text-fg-3 border-border flex h-8 items-center gap-3 border-b px-3.5 text-xs font-medium max-sm:hidden"
  >
    <span className="w-1.5" />
    <span className="flex-1">Thread</span>
    <span className="w-[76px]">Agents</span>
    <span className="max-wide:hidden w-[132px]">Repo</span>
    <span className="w-12 text-right">Cost</span>
    <span className="w-[68px] text-right">Updated</span>
  </div>
);

// DESIGN.md 5.8 list row, two lines: key + title, then source + last update.
export const ThreadRow = ({ thread }: { thread: ThreadSummary }) => {
  const isDone = thread.status === "done";
  return (
    <li className="border-divider border-b last:border-b-0">
      <Link
        className="group hover:bg-surface-2 flex min-h-[54px] items-center gap-3 px-3.5 py-2 transition-colors"
        params={{ threadId: thread.id }}
        to="/threads/$threadId"
      >
        <span
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            thread.unread ? "bg-brand" : "bg-transparent"
          )}
        >
          {thread.unread ? <span className="sr-only">Unread</span> : null}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2 text-base max-sm:items-start">
            <StatusIcon
              className="max-sm:mt-[3px]"
              status={listStatusGlyph[thread.status]}
            />
            <span className="text-fg-3 shrink-0 font-mono text-[11px] max-sm:mt-[3px]">
              {thread.key}
            </span>
            <span
              className={cn(
                "decoration-border-strong truncate underline-offset-3 group-hover:underline max-sm:line-clamp-2 max-sm:whitespace-normal",
                thread.unread ? "font-medium" : "font-[450]",
                isDone && "text-fg-3"
              )}
            >
              {thread.title}
            </span>
            <span className="shrink-0 max-sm:hidden">
              <StatusBadge thread={thread} />
            </span>
          </span>
          <LastUpdate thread={thread} />
        </span>
        <span className="w-[76px] shrink-0 max-sm:hidden">
          <AgentStack agents={thread.agents} />
        </span>
        <span className="text-fg-2 max-wide:hidden w-[132px] shrink-0 truncate text-xs">
          {thread.repo}
        </span>
        <span className="text-fg-2 w-12 shrink-0 text-right text-xs tabular-nums max-sm:hidden">
          {formatUsd(thread.cost)}
        </span>
        <span className="text-fg-3 w-[68px] shrink-0 text-right text-xs tabular-nums max-sm:w-auto">
          <span className="sr-only">
            {listStatusLabel[thread.status]}, updated{" "}
          </span>
          {formatAgo(thread.updatedMinutesAgo)}
        </span>
      </Link>
    </li>
  );
};
