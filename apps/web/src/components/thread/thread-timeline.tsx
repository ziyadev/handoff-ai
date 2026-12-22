import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  ArrowRight02Icon,
  ArrowTurnBackwardIcon,
  CheckListIcon,
  CheckmarkCircle02Icon,
  CircleDotIcon,
  ComputerTerminal01Icon,
  CornerDownRightIcon,
  HandIcon,
  Link04Icon,
  MessageAdd01Icon,
  MessageSquareDiffIcon,
  Notification01Icon,
  Undo03Icon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode, RefObject } from "react";
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { InlineMarkdown, Markdown } from "#/components/markdown.tsx";
import { WorkspaceFileLink } from "#/components/sessions/session-transcript.tsx";
import { AgentOrb } from "#/components/thread/agent-orb.tsx";
import type { BlockedRun } from "#/components/thread/harness-blocked-card.tsx";
import { HarnessBlockedCard } from "#/components/thread/harness-blocked-card.tsx";
import { liveOf } from "#/components/thread/live-activity.tsx";
import {
  MessageAttachments,
  ThreadAttachmentsProvider,
} from "#/components/thread/message-attachments.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import { ThreadRefCards } from "#/components/thread/thread-refs.tsx";
import {
  ApprovalCard,
  BriefDisclosure,
  briefSummary,
  HandoffCard,
  PullRequestCard,
  ReportCard,
  SignalCard,
} from "#/components/thread/timeline-cards.tsx";
import type { RunsFor } from "#/components/thread/timeline-runs.ts";
import { timelineRuns } from "#/components/thread/timeline-runs.ts";
import { useLiveAgents } from "#/components/thread/use-live-agents.ts";
import { useSmoothText } from "#/components/thread/use-smooth-text.ts";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type {
  Activity,
  AgentParticipant,
  ApprovalAnswer,
  DelegationActivity,
  EventActivity,
  EventKind,
  Fact,
  HandoffActivity,
  Participant,
  ReportActivity,
  UpdateActivity,
} from "#/lib/thread-types.ts";
import { formatClock } from "#/lib/threads.ts";

type ById = Map<string, Participant>;

const asAgent = (participant: Participant | undefined) =>
  participant && participant.kind !== "human" ? participant : undefined;

/** Lead, specialist (via the lead), lead worker, or specialist worker (via its owner). */
const roleTag = (participant: Participant | undefined, byId: ById) => {
  const agent = asAgent(participant);
  if (!agent) {
    return null;
  }
  const owner = asAgent(byId.get(agent.orchestratorId));
  if (agent.kind === "orchestrator") {
    if (agent.isLead) {
      return "Orchestrator · Lead";
    }
    const lead = agent.delegatedById
      ? byId.get(agent.delegatedById)?.name
      : undefined;
    return `Orchestrator · via ${lead ?? "Handoff"}`;
  }
  const harness = agent.harness ?? "Custom";
  if (!owner || owner.isLead) {
    return `Agent · ${harness}`;
  }
  return `Agent · ${harness} · via ${owner.name}`;
};

const isSpecialist = (participant: Participant | undefined) => {
  const agent = asAgent(participant);
  return agent?.kind === "orchestrator" && !agent.isLead;
};

const SENDING_HINT_DELAY_MS = 800;

/** "Sending…", but only once a send is slow enough to notice. */
const SendingHint = () => {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SENDING_HINT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return slow ? (
    <span className="text-fg-3 text-xs" role="status">
      · Sending…
    </span>
  ) : null;
};

/** Avatar column + name/time header, the shared shape of every authored item. */
const Authored = ({
  author,
  at,
  avatar,
  byId,
  label,
  pending = false,
  children,
}: {
  at: string;
  author: Participant | undefined;
  /** Stands in for the author's avatar (a streaming reply's orb). */
  avatar?: ReactNode;
  byId: ById;
  children: ReactNode;
  label?: string;
  /** Optimistic: muted until the real activity replaces it. */
  pending?: boolean;
}) => {
  const tag = roleTag(author, byId);
  return (
    <div
      className={cn(
        "flex gap-2.5 py-2.5 transition-opacity duration-150",
        pending && "opacity-70"
      )}
    >
      <div className="pt-px">
        {avatar ?? <ParticipantAvatar participant={author} size={24} />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-sm font-semibold">
            {author?.name ?? "Unknown"}
          </span>
          {tag ? <span className="text-fg-3 text-xs">{tag}</span> : null}
          {label ? (
            <span className="text-fg-3 text-xs">
              · <InlineMarkdown text={label} />
            </span>
          ) : null}
          <time className="text-fg-3 text-xs tabular-nums">{at}</time>
          {pending ? <SendingHint /> : null}
        </p>
        <div className="mt-0.5">{children}</div>
      </div>
    </div>
  );
};

const eventIcon: Record<EventKind, AppIcon> = {
  opened: MessageAdd01Icon,
  status: CircleDotIcon,
  routed: CornerDownRightIcon,
  takeover: HandIcon,
  handback: Undo03Icon,
  joined: UserAdd01Icon,
  review: MessageSquareDiffIcon,
  linked: Link04Icon,
  recalled: ArrowTurnBackwardIcon,
  escalated: Notification01Icon,
  "plan-started": CheckListIcon,
  "plan-finished": CheckmarkCircle02Icon,
};

/**
 * Older `routed` events name the worker a human message was forwarded to
 * ("Routed to @fixer"); now the orchestrator posts them itself as its own
 * line ("Handoff passed a message to @fixer").
 */
const LEGACY_ROUTED_TEXT = "was asked a question";

/** Mirrors PREVIOUS_BRIEF_MARKER in convex/threadPlanning.ts. */
const PREVIOUS_BRIEF_MARKER = ". Previous brief:\n\n";

const splitPreviousBrief = (
  text: string
): { previous?: string; text: string } => {
  const at = text.indexOf(PREVIOUS_BRIEF_MARKER);
  if (at === -1) {
    return { text };
  }
  return {
    previous: text.slice(at + PREVIOUS_BRIEF_MARKER.length),
    text: text.slice(0, at),
  };
};

const planFinishedText = (event: EventActivity): string => {
  const { plan } = event;
  if (!plan) {
    return event.text;
  }
  const cancelled = plan.cancelled > 0 ? ` · ${plan.cancelled} cancelled` : "";
  return `Plan finished · ${plan.done} done${cancelled}`;
};

const PlanEventLine = ({ event }: { event: EventActivity }) => {
  const glyph = eventIcon[event.kind];
  const text =
    event.kind === "plan-finished" ? planFinishedText(event) : event.text;
  return (
    <div className="text-fg-2 flex items-center gap-2.5 py-1.5 text-sm">
      <span className="grid w-6 shrink-0 place-items-center">
        <Icon
          aria-hidden="true"
          className={cn(
            "size-3.5",
            event.kind === "plan-finished" ? "text-green" : "text-fg-4"
          )}
          icon={glyph}
        />
      </span>
      <p className="min-w-0 flex-1">
        {text}
        <time className="text-fg-3 ml-1.5 text-xs tabular-nums">
          {event.at}
        </time>
      </p>
    </div>
  );
};

const EventLine = ({ event, byId }: { byId: ById; event: EventActivity }) => {
  if (event.kind === "plan-started" || event.kind === "plan-finished") {
    return <PlanEventLine event={event} />;
  }
  const glyph = eventIcon[event.kind];
  const legacyRouted =
    event.kind === "routed" && event.text === LEGACY_ROUTED_TEXT;
  const actor = event.actorId ? byId.get(event.actorId) : undefined;
  const subject = actor ? (
    <span className="text-foreground font-medium">
      {legacyRouted ? `@${actor.name}` : actor.name}
    </span>
  ) : (
    <span className="text-foreground font-medium">Handoff</span>
  );
  const routed = legacyRouted;
  const { previous, text: eventText } = splitPreviousBrief(event.text);

  return (
    <div className="text-fg-2 flex items-center gap-2.5 py-1.5 text-sm">
      <span className="grid w-6 shrink-0 place-items-center">
        <Icon aria-hidden="true" className="text-fg-4 size-3.5" icon={glyph} />
      </span>
      <div className="min-w-0 flex-1">
        <p>
          {routed ? "Routed to " : null}
          {subject} {routed ? null : <InlineMarkdown text={eventText} />}
          <time className="text-fg-3 ml-1.5 text-xs tabular-nums">
            {event.at}
          </time>
        </p>
        {previous ? (
          <details className="text-fg-3 mt-1 text-xs">
            <summary className="cursor-pointer select-none">
              Show previous brief
            </summary>
            <p className="mt-1 max-h-24 overflow-y-auto whitespace-pre-wrap">
              {previous}
            </p>
          </details>
        ) : null}
      </div>
    </div>
  );
};

/** Opens a worker's session sheet: a given run, else its latest. */
export type OpenSession = (agentId: string, sessionId?: string) => void;

const OpenSessionButton = ({
  agentId,
  onOpenSession,
  sessionId,
}: {
  agentId: string;
  onOpenSession: OpenSession;
  /** A specific run; the worker's latest run otherwise. */
  sessionId?: string;
}) => {
  const open = useCallback(
    () => onOpenSession(agentId, sessionId),
    [agentId, onOpenSession, sessionId]
  );
  return (
    <Button className="-ml-2" onClick={open} size="sm" variant="ghost">
      <Icon icon={ComputerTerminal01Icon} />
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
  onOpenSession: OpenSession;
}) => {
  const target = byId.get(item.toId);
  const source = byId.get(item.fromId);
  return (
    <Authored at={item.at} author={source} byId={byId}>
      <p className="text-fg-2 flex flex-wrap items-center gap-1.5 text-sm">
        {isSpecialist(source) ? "Spun up a worker" : "Delegated to"}
        <Icon
          aria-hidden="true"
          className="text-fg-4 size-3"
          icon={ArrowRight02Icon}
        />
        <span className="text-foreground inline-flex items-center gap-1.5 font-medium">
          <ParticipantAvatar participant={target} size={16} />
          {target?.name}
        </span>
      </p>
      <p className="mt-1 text-base leading-[1.55] [overflow-wrap:anywhere]">
        <InlineMarkdown text={briefSummary(item.summary, item.task)} />
      </p>
      <div className="mt-1">
        <BriefDisclosure
          before={
            <OpenSessionButton
              agentId={item.toId}
              onOpenSession={onOpenSession}
            />
          }
          task={item.task}
        />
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
  onOpenSession: OpenSession;
}) => (
  <Authored
    at={item.at}
    author={byId.get(item.authorId)}
    byId={byId}
    label="Update"
  >
    <p className="text-base leading-[1.55]">
      <InlineMarkdown text={item.summary} />
    </p>
    {item.facts.length > 0 && (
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
    )}
    <div className="mt-1">
      <OpenSessionButton
        agentId={item.authorId}
        onOpenSession={onOpenSession}
        sessionId={item.sessionId}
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

interface TimelineActions {
  byId: ById;
  onOpenSession: OpenSession;
  /**
   * Pulls a specialist off its hand-off; the lead takes the work back. Absent
   * when recalling a hand-off isn't available.
   */
  onRecall?: (orchestratorId: string) => void;
  onResolveApproval: (id: string, state: ApprovalAnswer) => void;
}

interface TimelineItemProps extends TimelineActions {
  /** The run that couldn't start, under the event that reports it. */
  blockedRun?: BlockedRun;
  /** Reports: time since the hand-off. */
  duration?: string;
  item: Activity;
  /** The live plan card, in place of its plan-started event. */
  planCard?: ReactNode;
  /** Hand-offs: when the specialist reported back. */
  reportedAt?: string;
  /** Reports: the lead has posted since. */
  reviewed?: boolean;
}

/**
 * One entry. Memoised, and given only the cross-item facts that are its own,
 * so a new message or a streaming reply leaves the entries above it alone.
 */
const TimelineItem = memo(
  ({
    blockedRun,
    byId,
    duration,
    item,
    onOpenSession,
    onRecall,
    onResolveApproval,
    planCard,
    reportedAt,
    reviewed = false,
  }: TimelineItemProps) => {
    switch (item.type) {
      case "signal":
        return (
          <div className="py-2.5">
            <SignalCard signal={item} />
          </div>
        );
      case "message":
        return (
          <Authored
            at={item.at}
            author={byId.get(item.authorId)}
            byId={byId}
            pending={item.pending}
          >
            <Markdown
              className="text-base leading-[1.55] [overflow-wrap:anywhere]"
              text={item.body}
            />
            {item.pending ? null : <ThreadRefCards text={item.body} />}
            <MessageAttachments activityId={item.id} />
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
                resolver={
                  item.resolvedBy ? byId.get(item.resolvedBy) : undefined
                }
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
            label={item.how ?? "Opened a pull request"}
          >
            <div className="mt-1">
              <PullRequestCard
                pr={item}
                sessionId={
                  item.sessionId ?? sessionIdOf(byId.get(item.authorId))
                }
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
              reportedAt={reportedAt}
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
                duration={duration}
                report={item}
                reviewed={reviewed}
                to={to}
                workerCount={workersOf(byId, item.authorId)}
              />
            </div>
          </Authored>
        );
      }
      case "event":
        if (planCard) {
          return <div className="py-2.5">{planCard}</div>;
        }
        return (
          <>
            <EventLine byId={byId} event={item} />
            {blockedRun ? (
              <div className="py-1.5 pl-[34px]">
                <HarnessBlockedCard run={blockedRun} />
              </div>
            ) : null}
          </>
        );
      default:
        return null;
    }
  }
);
TimelineItem.displayName = "TimelineItem";

/** A gone draft stays this long, so a message landing a moment later replaces it in place. */
const DRAFT_HOLD_MS = 800;
/** Keeps a one-line body (and its caret) before the first characters land. */
const EMPTY_LINE = "\u200B";

interface DraftReply {
  agent: AgentParticipant;
  /** When the reply started streaming (epoch ms), for its time label. */
  startedAt: number;
  text: string;
}

interface HeldDraft extends DraftReply {
  /** The last activity's key when the draft started; its message comes after. */
  afterKey: string | undefined;
  /** When the draft disappeared; unset while it streams. */
  goneAt?: number;
}

/** Orchestrators' replies streaming in right now (their live row's `draft`). */
const liveDrafts = (agents: readonly AgentParticipant[]) => {
  const drafts = new Map<string, { agent: AgentParticipant; text: string }>();
  for (const agent of agents) {
    const text = liveOf(agent)?.draft;
    if (text) {
      drafts.set(agent.id, { agent, text });
    }
  }
  return drafts;
};

/** An activity's stable key: an optimistic send keeps it when its real row replaces it. */
const activityKey = (item: Activity) => item.clientKey ?? item.id;

/**
 * A message by `authorId` after the activity keyed `afterKey`, if one landed.
 * When that activity is gone from the window, nothing counts as landed (an
 * older message of the same author must never take the draft's place).
 */
const settledMessage = (
  activities: readonly Activity[],
  authorId: string,
  afterKey: string | undefined
) => {
  const after = afterKey
    ? activities.findIndex((item) => activityKey(item) === afterKey)
    : -1;
  if (afterKey && after === -1) {
    return;
  }
  return activities
    .slice(after + 1)
    .find((item) => item.type === "message" && item.authorId === authorId);
};

type HeldDrafts = Map<string, HeldDraft>;

/**
 * The draft replies to show at the end of the timeline. A draft that
 * disappears is held DRAFT_HOLD_MS for its message, so the bubble never
 * blinks out before the message renders.
 */
const useDraftReplies = (
  agents: readonly AgentParticipant[],
  activities: readonly Activity[],
  held: RefObject<HeldDrafts>
) => {
  const [, rerender] = useState(0);
  const now = Date.now();
  const current = liveDrafts(agents);
  const last = activities.at(-1);
  const lastKey = last ? activityKey(last) : undefined;
  for (const [id, { agent, text }] of current) {
    const previous = held.current.get(id);
    held.current.set(id, {
      agent,
      text,
      afterKey: previous ? previous.afterKey : lastKey,
      startedAt: previous ? previous.startedAt : now,
    });
  }
  let waitMs: number | undefined;
  for (const [id, draft] of held.current) {
    if (settledMessage(activities, id, draft.afterKey)) {
      held.current.delete(id);
    } else if (!current.has(id)) {
      draft.goneAt ??= now;
      const left = draft.goneAt + DRAFT_HOLD_MS - now;
      if (left <= 0) {
        held.current.delete(id);
      } else {
        waitMs = Math.min(waitMs ?? left, left);
      }
    }
  }
  useEffect(() => {
    if (waitMs === undefined) {
      return;
    }
    const timer = window.setTimeout(() => rerender((n) => n + 1), waitMs);
    return () => window.clearTimeout(timer);
  }, [waitMs]);
  return [...held.current.values()];
};

/** One finished block of a draft. Its text no longer changes. */
const DraftBlock = memo(({ text }: { text: string }) => (
  <Markdown text={text} />
));
DraftBlock.displayName = "DraftBlock";

const FENCE = /^\s*```/u;

/**
 * Splits a growing draft at its blank lines: every part but the last is
 * finished. A blank line inside a code fence doesn't end the block.
 */
const draftBlocks = (text: string) => {
  const blocks: string[] = [];
  let lines: string[] = [];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (FENCE.test(line)) {
      fenced = !fenced;
    }
    if (line.trim() === "" && !fenced) {
      if (lines.length > 0) {
        blocks.push(lines.join("\n"));
        lines = [];
      }
    } else {
      lines.push(line);
    }
  }
  // Between blocks the caret stays at the end of the last one.
  const tail = lines.length > 0 ? lines.join("\n") : blocks.pop();
  return { finished: blocks, tail: tail ?? EMPTY_LINE };
};

const DRAFT_TEXT = "text-base leading-[1.55] [overflow-wrap:anywhere]";

/**
 * The draft's text, a few characters further on each tick. Only the last
 * block is parsed again; the ones above are done.
 */
const DraftText = ({ text }: { text: string }) => {
  const { finished, tail } = draftBlocks(useSmoothText(text));
  return (
    <div className={cn("flex flex-col gap-1.5", DRAFT_TEXT)}>
      {finished.map((block, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: finished blocks never move
        <DraftBlock key={index} text={block} />
      ))}
      <Markdown className="draft-caret" text={tail} />
    </div>
  );
};

/**
 * An orchestrator's reply as it streams in: laid out exactly like its
 * message will be (which replaces it in place), revealed smoothly, with a
 * caret at the end. Screen readers get the finished message instead.
 */
const DraftMessage = ({ byId, draft }: { byId: ById; draft: DraftReply }) => (
  <div aria-hidden="true">
    <Authored
      at={formatClock(draft.startedAt)}
      author={draft.agent}
      avatar={<AgentOrb mode="composing" name={draft.agent.name} />}
      byId={byId}
    >
      <DraftText text={draft.text} />
    </Authored>
  </div>
);

/**
 * The replies streaming in. The only part of the timeline that reads the live
 * row, so each piece of a reply re-renders this and nothing above it.
 */
const DraftReplies = ({
  activities,
  agents,
  byId,
  held,
  threadId,
}: {
  activities: readonly Activity[];
  agents: AgentParticipant[];
  byId: ById;
  held: RefObject<HeldDrafts>;
  threadId?: Id<"threads">;
}) => {
  const live = useLiveAgents(agents, threadId);
  return useDraftReplies(live, activities, held).map((draft) => (
    <li className="animate-rise-in rounded-lg" key={`draft:${draft.agent.id}`}>
      <DraftMessage byId={byId} draft={draft} />
    </li>
  ));
};

/**
 * Messages that took a draft's place: they appear where it was, without
 * rising in. Runs before DraftReplies lets go of the draft.
 */
const useSettled = (
  activities: readonly Activity[],
  held: RefObject<HeldDrafts>
) => {
  const settled = useRef(new Set<string>());
  for (const [id, draft] of held.current) {
    const message = settledMessage(activities, id, draft.afterKey);
    if (message) {
      settled.current.add(message.id);
    }
  }
  return settled.current;
};

export const ThreadTimeline = ({
  activities,
  agents,
  plan,
  runsFor,
  threadId,
  ...actions
}: TimelineActions & {
  activities: Activity[];
  agents: AgentParticipant[];
  /** The live plan card, rendered in place of the `anchorId` plan-started event. */
  plan?: { anchorId: string | undefined; card: ReactNode };
  /** A worker's runs, oldest first (the timeline's run labels and blocked cards). */
  runsFor: RunsFor;
  /** Loads the messages' attachments (message-attachments.tsx). */
  threadId?: Id<"threads">;
}) => {
  const context = useMemo(() => handoffContext(activities), [activities]);
  const runs = useMemo(
    () => timelineRuns(activities, runsFor),
    [activities, runsFor]
  );
  const held = useRef<HeldDrafts>(new Map());
  const settled = useSettled(activities, held);
  return (
    <ThreadAttachmentsProvider threadId={threadId}>
      <ol aria-label="Thread activity" className="flex flex-col">
        {activities.map((item) => (
          <li
            className={cn(
              "rounded-lg",
              !settled.has(item.id) && "animate-rise-in"
            )}
            data-activity-id={item.id}
            key={item.clientKey ?? item.id}
          >
            <TimelineItem
              blockedRun={runs.blockedAfter.get(item.id)}
              duration={context.reportDuration.get(item.id)}
              item={item}
              planCard={item.id === plan?.anchorId ? plan.card : undefined}
              reportedAt={context.reportedAt.get(item.id)}
              reviewed={context.reviewed.has(item.id)}
              {...actions}
            />
          </li>
        ))}
        <DraftReplies
          activities={activities}
          agents={agents}
          byId={actions.byId}
          held={held}
          threadId={threadId}
        />
      </ol>
    </ThreadAttachmentsProvider>
  );
};
