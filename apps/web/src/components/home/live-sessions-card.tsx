import { PauseCircleIcon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
import {
  CardCount,
  CardError,
  CompactEmpty,
  MoreRow,
  RowsSkeleton,
  ThreadKey,
} from "#/components/home/card-parts.tsx";
import {
  ParticipantAvatar,
  PipDot,
} from "#/components/thread/thread-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import type { LiveSession } from "#/lib/home-cards.ts";

const MAX_ROWS = 5;
const SECOND_MS = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;

const pad2 = (part: number): string => String(part).padStart(2, "0");

/** Elapsed milliseconds as a clock ("01:39:07"). */
const clockFrom = (elapsedMs: number): string => {
  const total = Math.max(0, Math.floor(elapsedMs / SECOND_MS));
  const seconds = total % SECONDS_PER_MINUTE;
  const minutes = Math.floor(total / SECONDS_PER_MINUTE) % MINUTES_PER_HOUR;
  const hours = Math.floor(total / (SECONDS_PER_MINUTE * MINUTES_PER_HOUR));
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
};

/** `Date.now()` once a second, for the running clocks. */
const useSecondTick = (): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), SECOND_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
};

/** Ticks on its own so only the clock text re-renders each second. */
const SessionClock = ({ startedAt }: { startedAt: number }) => {
  const now = useSecondTick();
  return (
    <span className="text-fg-3 font-mono text-[12px]">
      {clockFrom(now - startedAt)}
    </span>
  );
};

const SessionRow = ({ session }: { session: LiveSession }) => (
  <li>
    <Link
      className="border-divider hover:bg-surface-2 focus-visible:bg-surface-2 flex min-h-[58px] items-center gap-2.5 border-t px-3.5 py-2 transition-colors outline-none"
      params={{ sessionId: session.id }}
      to="/sessions/$sessionId"
    >
      <ParticipantAvatar
        participant={session.participant}
        showState
        size={22}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5 text-base">
          <span className="truncate font-[450]">{session.agent}</span>
          <ThreadKey value={session.threadKey} />
          <span className="text-fg-3 flex min-w-0 items-center gap-1 text-xs max-sm:hidden">
            <HarnessIcon harness={session.harnessId} size={12} />
            <span className="truncate">
              {session.harness} · {session.model}
            </span>
          </span>
        </span>
        <span className="text-fg-3 flex min-w-0 items-center gap-2 text-xs">
          <span className="flex shrink-0 items-center gap-1.5">
            <PipDot tone={session.tone} />
            {session.label}
          </span>
          {session.note ? (
            <span className="truncate">{session.note}</span>
          ) : null}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5 text-xs">
        <span className="tabular-nums">{`$${session.cost.toFixed(2)}`}</span>
        <SessionClock startedAt={session.startedAt} />
      </span>
    </Link>
  </li>
);

interface SessionsBodyProps {
  isError: boolean;
  isPending: boolean;
  visible: LiveSession[];
}

const SessionsBody = ({ isError, isPending, visible }: SessionsBodyProps) => {
  if (isPending) {
    return <RowsSkeleton />;
  }
  if (isError) {
    return <CardError what="sessions" />;
  }
  if (visible.length === 0) {
    return (
      <CompactEmpty
        description="Workers start sessions when Handoff delegates."
        icon={PauseCircleIcon}
        title="No sessions running"
      />
    );
  }
  return (
    <ul className="flex flex-col">
      {visible.map((session) => (
        <SessionRow key={session.id} session={session} />
      ))}
    </ul>
  );
};

interface LiveSessionsCardProps extends SessionsBodyProps {
  running: number;
  sessions: LiveSession[];
  spend: number;
}

// Worker sessions (harnesses in sandbox VMs): running first, then waiting.
export const LiveSessionsCard = ({
  sessions,
  running,
  spend,
  isPending,
  isError,
}: Omit<LiveSessionsCardProps, "visible">) => {
  const visible = sessions.slice(0, MAX_ROWS);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Live sessions{" "}
          {isPending ? null : <CardCount value={sessions.length} />}
        </CardTitle>
        {isPending ? null : (
          <span className="text-fg-3 truncate text-xs tabular-nums">
            {running} running · {`$${spend.toFixed(2)}`}
          </span>
        )}
        <CardAction>
          <Button asChild size="sm" variant="ghost">
            <Link to="/sessions">View all</Link>
          </Button>
        </CardAction>
      </CardHeader>
      <SessionsBody isError={isError} isPending={isPending} visible={visible} />
      <MoreRow count={sessions.length - visible.length} to="/sessions" />
    </Card>
  );
};
