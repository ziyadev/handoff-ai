import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { CirclePauseIcon } from "lucide-react";
import {
  CardCount,
  CompactEmpty,
  MoreRow,
  ThreadKey,
} from "#/components/home/card-parts.tsx";
import { AgentFace } from "#/components/home/home-avatars.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import type { LiveSession, SessionState } from "#/lib/mock-home.ts";

const MAX_ROWS = 5;

const sessionState: Record<SessionState, { dot: string; label: string }> = {
  running: { dot: "bg-st-progress animate-pulse", label: "Running" },
  sleeping: { dot: "bg-st-todo", label: "Sleeping" },
};

const SessionRow = ({ session }: { session: LiveSession }) => {
  const state = sessionState[session.state];
  return (
    <li>
      <Link
        className="border-divider hover:bg-surface-2 focus-visible:bg-surface-2 flex min-h-[52px] items-center gap-2.5 border-t px-3.5 py-2 transition-colors outline-none"
        params={{ threadId: session.threadId }}
        search={{ session: session.agent.toLowerCase() }}
        to="/threads/$threadId"
      >
        <AgentFace
          agent={{
            name: session.agent,
            harness: session.harness,
            state: session.state === "running" ? "working" : "paused",
          }}
          size={22}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5 text-base">
            <span className="truncate font-[450]">{session.agent}</span>
            <ThreadKey value={session.threadKey} />
            <span className="text-fg-3 truncate text-xs max-sm:hidden">
              {session.harness} · {session.model}
            </span>
          </span>
          <span className="text-fg-3 flex min-w-0 items-center gap-2 text-xs">
            <span className="flex shrink-0 items-center gap-1.5">
              <span
                aria-hidden="true"
                className={cn("size-1.5 rounded-full", state.dot)}
              />
              {state.label}
            </span>
            {session.note ? (
              <span className="truncate">{session.note}</span>
            ) : null}
            <span className="truncate font-mono text-[11px] max-sm:hidden">
              {session.sandbox}
            </span>
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-xs">
          <span className="tabular-nums">{session.cost}</span>
          <span className="text-fg-3 font-mono text-[11px]">
            {session.elapsed}
          </span>
        </span>
      </Link>
    </li>
  );
};

const totalCost = (sessions: LiveSession[]) =>
  sessions.reduce((sum, session) => sum + Number(session.cost.slice(1)), 0);

// Worker sessions (Claude Code / Codex in sandbox VMs): running first.
export const LiveSessionsCard = ({ sessions }: { sessions: LiveSession[] }) => {
  const sorted = [
    ...sessions.filter((session) => session.state === "running"),
    ...sessions.filter((session) => session.state === "sleeping"),
  ];
  const visible = sorted.slice(0, MAX_ROWS);
  const running = sessions.filter(
    (session) => session.state === "running"
  ).length;
  const spend = `$${totalCost(sessions).toFixed(2)}`;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Live sessions <CardCount value={sessions.length} />
        </CardTitle>
        <span className="text-fg-3 truncate text-xs tabular-nums">
          {running} running · {spend}
        </span>
        <CardAction>
          <Button asChild size="sm" variant="ghost">
            <Link to="/sessions">View all</Link>
          </Button>
        </CardAction>
      </CardHeader>
      {visible.length === 0 ? (
        <CompactEmpty
          description="Workers start sessions when Handoff delegates."
          icon={CirclePauseIcon}
          title="No sessions running"
        />
      ) : (
        <ul className="flex flex-col">
          {visible.map((session) => (
            <SessionRow key={session.id} session={session} />
          ))}
        </ul>
      )}
      <MoreRow count={sorted.length - visible.length} to="/sessions" />
    </Card>
  );
};
