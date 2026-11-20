import type { LucideIcon } from "lucide-react";
import {
  ArrowRightIcon,
  CircleDotIcon,
  CornerDownRightIcon,
  HandIcon,
  LinkIcon,
  MessageSquareDiffIcon,
  SquareTerminalIcon,
  TriangleAlertIcon,
  Undo2Icon,
  UndoDotIcon,
  UserPlusIcon,
  ZapIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Fragment, useCallback, useMemo } from "react";
import { WorkspaceFileLink } from "#/components/sessions/session-transcript.tsx";
import {
  MessageBody,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import {
  ApprovalCard,
  HandoffCard,
  PullRequestCard,
  ReportCard,
  SignalCard,
} from "#/components/thread/timeline-cards.tsx";
import { Button } from "#/components/ui/button.tsx";
import { LEAD_ID } from "#/lib/mock-orchestrators.ts";
import type {
  Activity,
  AgentParticipant,
  ApprovalState,
  DelegationActivity,
  EventActivity,
  EventKind,
  Fact,
  HandoffActivity,
  Participant,
  ReportActivity,
  UpdateActivity,
} from "#/lib/mock-thread.ts";

type ById = Map<string, Participant>;

const asAgent = (participant: Participant | undefined) =>
  participant && participant.kind !== "human" ? participant : undefined;

/** Lead, specialist (via the lead), lead worker, or specialist worker (via its owner). */
const roleTag = (participant: Participant | undefined, byId: ById) => {
  const agent = asAgent(participant);
  if (!agent) {
    return null;
  }
  const owner = byId.get(agent.orchestratorId)?.name;
  if (agent.kind === "orchestrator") {
    if (agent.orchestratorId === LEAD_ID) {
      return "Orchestrator · Lead";
    }
    const lead = byId.get(agent.delegatedById ?? LEAD_ID)?.name ?? "Handoff";
    return `Orchestrator · via ${lead}`;
  }
  const harness = agent.harness ?? "Custom";
  if (agent.orchestratorId === LEAD_ID || !owner) {
    return `Agent · ${harness}`;
  }
  return `Agent · ${harness} · via ${owner}`;
};

const isSpecialist = (participant: Participant | undefined) => {
  const agent = asAgent(participant);
  return agent?.kind === "orchestrator" && agent.orchestratorId !== LEAD_ID;
};

/** Avatar column + name/time header, the shared shape of every authored item. */
const Authored = ({
  author,
  at,
  byId,
  label,
  children,
}: {
  at: string;
  author: Participant | undefined;
  byId: ById;
  children: ReactNode;
  label?: string;
}) => {
  const tag = roleTag(author, byId);
  return (
    <div className="flex gap-2.5 py-2.5">
      <div className="pt-px">
        <ParticipantAvatar participant={author} size={24} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-sm font-semibold">
            {author?.name ?? "Unknown"}
          </span>
          {tag ? <span className="text-fg-3 text-xs">{tag}</span> : null}
          {label ? <span className="text-fg-3 text-xs">· {label}</span> : null}
          <time className="text-fg-3 text-xs tabular-nums">{at}</time>
        </p>
        <div className="mt-0.5">{children}</div>
      </div>
    </div>
  );
};

const eventIcon: Record<EventKind, LucideIcon> = {
  opened: ZapIcon,
  status: CircleDotIcon,
  routed: CornerDownRightIcon,
  takeover: HandIcon,
  handback: Undo2Icon,
  joined: UserPlusIcon,
  review: MessageSquareDiffIcon,
  linked: LinkIcon,
  recalled: UndoDotIcon,
  escalated: TriangleAlertIcon,
};

const EventLine = ({ event, byId }: { byId: ById; event: EventActivity }) => {
  const Icon = eventIcon[event.kind];
  const actor = event.actorId ? byId.get(event.actorId) : undefined;
  const subject = actor ? (
    <span className="text-foreground font-medium">
      {event.kind === "routed" ? `@${actor.name}` : actor.name}
    </span>
  ) : (
    <span className="text-foreground font-medium">Handoff</span>
  );
  const routed = event.kind === "routed";

  return (
    <div className="text-fg-2 flex items-center gap-2.5 py-1.5 text-sm">
      <span className="grid w-6 shrink-0 place-items-center">
        <Icon
          aria-hidden="true"
          className="text-fg-4 size-3.5"
          strokeWidth={1.8}
        />
      </span>
      <p className="min-w-0 flex-1">
        {routed ? "Routed to " : null}
        {subject} {routed ? null : <MessageBody body={event.text} />}
        <time className="text-fg-3 ml-1.5 text-xs tabular-nums">
          {event.at}
        </time>
      </p>
    </div>
  );
};

const OpenSessionButton = ({
  agentId,
  onOpenSession,
}: {
  agentId: string;
  onOpenSession: (agentId: string) => void;
}) => {
  const open = useCallback(
    () => onOpenSession(agentId),
    [agentId, onOpenSession]
  );
  return (
    <Button className="-ml-2" onClick={open} size="sm" variant="ghost">
      <SquareTerminalIcon />
      Open session
    </Button>
  );
};

const Delegation = ({
  item,
  byId,
  onOpenSession,
}: {
  byId: ById;
  item: DelegationActivity;
  onOpenSession: (agentId: string) => void;
}) => {
  const target = byId.get(item.toId);
  const source = byId.get(item.fromId);
  return (
    <Authored at={item.at} author={source} byId={byId}>
      <p className="text-fg-2 flex flex-wrap items-center gap-1.5 text-sm">
        {isSpecialist(source) ? "Spun up a worker" : "Delegated to"}
        <ArrowRightIcon aria-hidden="true" className="text-fg-4 size-3" />
        <span className="text-foreground inline-flex items-center gap-1.5 font-medium">
          <ParticipantAvatar participant={target} size={16} />
          {target?.name}
        </span>
      </p>
      <blockquote className="bg-sunken mt-1.5 rounded-lg border px-3 py-2 text-base leading-[1.55]">
        <MessageBody body={item.task} />
      </blockquote>
      <div className="mt-1">
        <OpenSessionButton agentId={item.toId} onOpenSession={onOpenSession} />
      </div>
    </Authored>
  );
};

const PATH_SEPARATOR = /,\s*/u;

/** A fact's value; repo paths open in the author's session workspace. */
const FactValue = ({
  fact,
  sessionId,
}: {
  fact: Fact;
  sessionId: string | undefined;
}) => {
  if (!fact.paths) {
    return <>{fact.value}</>;
  }
  const paths = fact.value.split(PATH_SEPARATOR);
  return (
    <>
      {paths.map((path, index) => (
        <Fragment key={path}>
          {index > 0 ? ", " : null}
          <WorkspaceFileLink path={path} sessionId={sessionId}>
            {path}
          </WorkspaceFileLink>
        </Fragment>
      ))}
    </>
  );
};

const sessionIdOf = (participant: Participant | undefined) =>
  participant && participant.kind !== "human"
    ? participant.sessionId
    : undefined;

const Update = ({
  item,
  byId,
  onOpenSession,
}: {
  byId: ById;
  item: UpdateActivity;
  onOpenSession: (agentId: string) => void;
}) => (
  <Authored
    at={item.at}
    author={byId.get(item.authorId)}
    byId={byId}
    label="Update"
  >
    <p className="text-base leading-[1.55]">
      <MessageBody body={item.summary} />
    </p>
    <dl className="mt-2 grid grid-cols-[minmax(0,112px)_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm">
      {item.facts.map((fact) => (
        <div className="contents" key={fact.label}>
          <dt className="text-fg-3">{fact.label}</dt>
          <dd
            className={
              fact.mono
                ? "font-mono text-xs leading-[1.6] [overflow-wrap:anywhere]"
                : "[overflow-wrap:anywhere]"
            }
          >
            <FactValue
              fact={fact}
              sessionId={sessionIdOf(byId.get(item.authorId))}
            />
          </dd>
        </div>
      ))}
    </dl>
    <div className="mt-1">
      <OpenSessionButton
        agentId={item.authorId}
        onOpenSession={onOpenSession}
      />
    </div>
  </Authored>
);

const MINUTES_PER_HOUR = 60;
const CLOCK = /^(?<hours>\d{1,2}):(?<minutes>\d{2})$/u;

const clockMinutes = (at: string) => {
  const match = CLOCK.exec(at);
  return match?.groups
    ? Number(match.groups.hours) * MINUTES_PER_HOUR +
        Number(match.groups.minutes)
    : undefined;
};

/** "11:10" → "11:14" is "4m"; undefined when either side isn't a clock time. */
const durationBetween = (from: string, to: string) => {
  const start = clockMinutes(from);
  const end = clockMinutes(to);
  if (start === undefined || end === undefined || end < start) {
    return;
  }
  return `${Math.max(end - start, 1)}m`;
};

/** Cross-item facts the hand-off and report cards need. */
interface HandoffContext {
  /** Report id → time from its hand-off to the report. */
  reportDuration: Map<string, string>;
  /** Hand-off id → time its specialist reported back. */
  reportedAt: Map<string, string>;
  /** Reports the lead has posted after (so it reviewed them). */
  reviewed: Set<string>;
}

/** Pairs a report with the open hand-off to its author, if there is one. */
const closeHandoff = (
  report: ReportActivity,
  openHandoffs: Map<string, HandoffActivity>,
  context: HandoffContext
) => {
  const handoff = openHandoffs.get(report.authorId);
  if (!handoff) {
    return;
  }
  openHandoffs.delete(report.authorId);
  context.reportedAt.set(handoff.id, report.at);
  const duration = durationBetween(handoff.at, report.at);
  if (duration) {
    context.reportDuration.set(report.id, duration);
  }
};

const handoffContext = (activities: Activity[]): HandoffContext => {
  const context: HandoffContext = {
    reportDuration: new Map(),
    reportedAt: new Map(),
    reviewed: new Set(),
  };
  const openHandoffs = new Map<string, HandoffActivity>();
  const reports: ReportActivity[] = [];
  for (const item of activities) {
    if (item.type === "handoff") {
      openHandoffs.set(item.toId, item);
    } else if (item.type === "report") {
      closeHandoff(item, openHandoffs, context);
      reports.push(item);
    } else if ("authorId" in item) {
      // Anything the recipient posts after a report means it read it.
      for (const report of reports) {
        if (item.authorId === report.toId) {
          context.reviewed.add(report.id);
        }
      }
    }
  }
  return context;
};

const workersOf = (byId: ById, orchestratorId: string) =>
  [...byId.values()].filter(
    (item): item is AgentParticipant =>
      item.kind === "worker" && item.orchestratorId === orchestratorId
  ).length;

interface TimelineItemProps {
  byId: ById;
  item: Activity;
  onOpenSession: (agentId: string) => void;
  /** Pulls a specialist off its hand-off; the lead takes the work back. */
  onRecall: (orchestratorId: string) => void;
  onResolveApproval: (
    id: string,
    state: Exclude<ApprovalState, "pending">
  ) => void;
}

const TimelineItem = ({
  item,
  byId,
  context,
  onOpenSession,
  onRecall,
  onResolveApproval,
}: TimelineItemProps & { context: HandoffContext }) => {
  switch (item.type) {
    case "signal":
      return (
        <div className="py-2.5">
          <SignalCard signal={item} />
        </div>
      );
    case "message":
      return (
        <Authored at={item.at} author={byId.get(item.authorId)} byId={byId}>
          <p className="text-base leading-[1.55] [overflow-wrap:anywhere]">
            <MessageBody body={item.body} />
          </p>
        </Authored>
      );
    case "delegation":
      return (
        <Delegation byId={byId} item={item} onOpenSession={onOpenSession} />
      );
    case "update":
      return <Update byId={byId} item={item} onOpenSession={onOpenSession} />;
    case "approval":
      return (
        <Authored at={item.at} author={byId.get(item.authorId)} byId={byId}>
          <div className="mt-1">
            <ApprovalCard
              approval={item}
              author={byId.get(item.authorId)}
              onResolve={onResolveApproval}
              resolver={item.resolvedBy ? byId.get(item.resolvedBy) : undefined}
            />
          </div>
        </Authored>
      );
    case "pr":
      return (
        <Authored
          at={item.at}
          author={byId.get(item.authorId)}
          byId={byId}
          label="Opened a pull request"
        >
          <div className="mt-1">
            <PullRequestCard
              pr={item}
              sessionId={sessionIdOf(byId.get(item.authorId))}
            />
          </div>
        </Authored>
      );
    case "handoff":
      return (
        <div className="py-2.5">
          <HandoffCard
            from={asAgent(byId.get(item.fromId))}
            handoff={item}
            onRecall={onRecall}
            reportedAt={context.reportedAt.get(item.id)}
            to={asAgent(byId.get(item.toId))}
          />
        </div>
      );
    case "report": {
      const to = byId.get(item.toId);
      return (
        <Authored
          at={item.at}
          author={byId.get(item.authorId)}
          byId={byId}
          label={`Reported to ${to?.name ?? "Handoff"}`}
        >
          <div className="mt-1">
            <ReportCard
              duration={context.reportDuration.get(item.id)}
              report={item}
              reviewed={context.reviewed.has(item.id)}
              to={to}
              workerCount={workersOf(byId, item.authorId)}
            />
          </div>
        </Authored>
      );
    }
    case "event":
      return <EventLine byId={byId} event={item} />;
    default:
      return null;
  }
};

export const ThreadTimeline = ({
  activities,
  ...rest
}: Omit<TimelineItemProps, "item"> & { activities: Activity[] }) => {
  const context = useMemo(() => handoffContext(activities), [activities]);
  return (
    <ol aria-label="Thread activity" className="flex flex-col">
      {activities.map((item) => (
        <li
          className="animate-rise-in rounded-lg"
          data-activity-id={item.id}
          key={item.id}
        >
          <TimelineItem context={context} item={item} {...rest} />
        </li>
      ))}
    </ol>
  );
};
