import { ArrowRight01Icon, Folder01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useEffect, useState } from "react";
import { StatusIcon } from "#/components/status-icon.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import {
  ParticipantAvatar,
  PipDot,
} from "#/components/thread/thread-parts.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { shortDuration } from "#/lib/chat-home.ts";
import type { ChatTask } from "#/lib/chats-api.ts";
import { taskKey } from "#/lib/chats-api.ts";
import type { LiveSession } from "#/lib/home-cards.ts";
import {
  listStatusGlyph,
  listStatusLabel,
  threadParam,
  toListStatus,
} from "#/lib/threads.ts";

const SECOND_MS = 1000;

/** `Date.now()` once a second while `on`. */
const useTick = (on: boolean): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) {
      return;
    }
    const timer = window.setInterval(() => setNow(Date.now()), SECOND_MS);
    return () => window.clearInterval(timer);
  }, [on]);
  return now;
};

/** A thin bar that sweeps while an agent works (still under reduced motion). */
export const LiveBar = ({ className }: { className?: string }) => (
  <span
    aria-hidden="true"
    className={cn("bg-surface-3 block h-0.5 overflow-hidden", className)}
  >
    <span className="block h-full w-full [animation:live-sweep_1.6s_linear_infinite] bg-[length:45%_100%] bg-[linear-gradient(90deg,transparent,var(--brand),transparent)] bg-no-repeat" />
  </span>
);

interface TaskCardProps {
  /** The folder it works in, by name. */
  folder?: string;
  /** The agent session working on it now, if one is. */
  session?: LiveSession;
  task: ChatTask;
}

/** Who works on a task and for how long, or where it stands. */
const TaskProgress = ({
  session,
  statusText,
}: {
  session?: LiveSession;
  statusText: string;
}) => {
  const working = session?.tone === "working";
  const now = useTick(working);
  if (!session) {
    return <span className="text-fg-3">{statusText}</span>;
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <ParticipantAvatar
        participant={session.participant}
        showState
        size={18}
      />
      <span className="text-fg-2 truncate font-medium">{session.agent}</span>
      <span className="text-fg-3 flex shrink-0 items-center gap-1">
        <PipDot tone={session.tone} />
        {session.label}
        {working ? (
          <span className="tabular-nums">
            {` · ${shortDuration(now - session.startedAt)}`}
          </span>
        ) : null}
      </span>
    </span>
  );
};

/**
 * A task the orchestrator started, in the chat where it was asked for: its
 * status, the agent on it (live), its folder, and a way in.
 */
export const TaskCard = ({ folder, session, task }: TaskCardProps) => {
  const key = taskKey(task);
  const status = toListStatus(task.status, "none");
  const label = listStatusLabel[status];
  const working = session?.tone === "working";
  return (
    <article
      aria-label={`Task ${key}`}
      className="bg-background shadow-card hover:border-border-strong group/task animate-rise-in relative my-2 ml-[34px] overflow-hidden rounded-xl border transition-colors max-sm:ml-0"
    >
      <div className="flex min-w-0 items-center gap-2.5 px-3.5 pt-3 pb-2">
        <StatusIcon
          className="size-4 shrink-0"
          status={listStatusGlyph[status]}
        />
        <span className="text-fg-3 shrink-0 font-mono text-[12px]">{key}</span>
        <span className="min-w-0 flex-1 truncate text-base font-[450]">
          {task.title}
        </span>
        <ThreadLink
          aria-label={`Open ${key}`}
          className="text-fg-2 hover:bg-surface-2 hover:text-foreground focus-visible:ring-ring flex h-6.5 shrink-0 items-center gap-1 rounded-md px-2 text-sm font-medium transition-colors outline-none focus-visible:ring-2"
          threadId={threadParam(key)}
        >
          Open
          <Icon
            className="size-3.5 transition-transform duration-140 group-hover/task:translate-x-0.5"
            icon={ArrowRight01Icon}
          />
        </ThreadLink>
      </div>
      <div className="flex min-w-0 items-center gap-3 px-3.5 pb-3 text-xs">
        <TaskProgress session={session} statusText={label} />
        {folder ? (
          <span className="text-fg-3 flex min-w-0 items-center gap-1">
            <Icon className="size-3.5 shrink-0" icon={Folder01Icon} />
            <span className="truncate">{folder}</span>
          </span>
        ) : null}
      </div>
      {working ? <LiveBar className="absolute inset-x-0 bottom-0" /> : null}
    </article>
  );
};
