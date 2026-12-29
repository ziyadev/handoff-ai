import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { AgentHandoffStatus } from "@handoff/backend/convex/agentHandoffModel";
import { AGENT_HANDOFF_STATUS_LABEL } from "@handoff/backend/convex/agentHandoffModel";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { Icon } from "#/components/ui/icon.tsx";
import { threadParam } from "#/lib/threads.ts";

// Work agents handed to each other (handoff_to_agent), on the thread page:
// "Sales → Ops: Ship order #12", one row per hand-off in the chain this
// task is part of (the ones that led here, then what it handed on), each
// with its live status and, once in, the result. The task each hop opened
// is a link. Nothing when the task has no hand-offs.

interface Hop {
  depth: number;
  from: { name: string; path: string; threadKey: string };
  id: string;
  result?: string;
  status: AgentHandoffStatus;
  task: string;
  to: { name: string; path: string; threadKey: string };
}

const STATUS_DOT: Record<AgentHandoffStatus, string> = {
  working: "bg-st-progress motion-safe:animate-pulse",
  done: "bg-st-done",
  blocked: "bg-red",
  failed: "bg-red",
  cancelled: "bg-fg-4",
};

const TaskKey = ({
  current,
  place,
}: {
  current: boolean;
  place: Hop["to"];
}) => {
  if (current || !place.path) {
    return (
      <span className="text-fg-3 font-mono text-xs">{place.threadKey}</span>
    );
  }
  return (
    <Link
      className="text-fg-3 hover:text-foreground rounded font-mono text-xs outline-none hover:underline focus-visible:shadow-[0_0_0_2px_var(--ring)]"
      params={{ threadId: threadParam(place.threadKey) }}
      to="/threads/$threadId"
    >
      {place.threadKey}
    </Link>
  );
};

const HopRow = ({ hop, currentKey }: { currentKey?: string; hop: Hop }) => (
  <li
    className="flex min-w-0 flex-col gap-0.5 px-4 py-1.5"
    data-handoff-status={hop.status}
    style={{ paddingLeft: `${16 + Math.min(hop.depth, 3) * 12}px` }}
  >
    <p className="flex min-w-0 items-center gap-1 text-sm">
      <span className="text-foreground truncate font-[450]">
        {hop.from.name}
      </span>
      <Icon
        aria-label="handed to"
        className="text-fg-4 size-3.5 shrink-0"
        icon={ArrowRight01Icon}
      />
      <span className="text-foreground truncate font-[450]">
        {hop.to.name}:
      </span>
      <span className="text-fg-2 min-w-0 truncate" title={hop.task}>
        {hop.task}
      </span>
    </p>
    <p className="text-2xs text-fg-2 flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[hop.status])}
      />
      <span>{AGENT_HANDOFF_STATUS_LABEL[hop.status]}</span>
      <span aria-hidden="true" className="text-fg-4">
        ·
      </span>
      <TaskKey current={hop.to.threadKey === currentKey} place={hop.to} />
    </p>
    {hop.result ? (
      <p className="text-2xs text-fg-3 line-clamp-2" title={hop.result}>
        {hop.result}
      </p>
    ) : null}
  </li>
);

/** The panel section; renders nothing until the task is part of a chain. */
export const HandoffChain = ({
  currentKey,
  id,
  threadId,
}: {
  /** This task's key ("HND-4"): its own row isn't a link. */
  currentKey?: string;
  id: string;
  threadId: Id<"threads"> | undefined;
}) => {
  const { data } = useQuery(
    convexQuery(api.agentHandoffs.chain, threadId ? { threadId } : "skip")
  );
  if (!data || data.length === 0) {
    return null;
  }
  return (
    <section aria-labelledby={id} className="pt-3">
      <h3
        className="text-fg-3 text-2xs flex h-6 items-center px-4 font-semibold tracking-[0.06em] uppercase"
        id={id}
      >
        Hand-offs
        <span className="ml-auto font-medium tabular-nums">{data.length}</span>
      </h3>
      <ul aria-label="Work handed between teams" className="flex flex-col">
        {data.map((hop) => (
          <HopRow currentKey={currentKey} hop={hop} key={hop.id} />
        ))}
      </ul>
    </section>
  );
};
