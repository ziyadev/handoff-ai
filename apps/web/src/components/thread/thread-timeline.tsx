import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { BROWSER_EVENT_PREFIX } from "@handoff/backend/convex/browserModel";
import {
  ArrowTurnBackwardIcon,
  BookmarkCheck01Icon,
  BrainIcon,
  BubbleChatSearchIcon,
  CheckListIcon,
  CheckmarkCircle02Icon,
  ChromeIcon,
  CircleDotIcon,
  ComputerTerminal01Icon,
  CornerDownRightIcon,
  HandIcon,
  Link04Icon,
  MessageAdd01Icon,
  MessageSquareDiffIcon,
  Notification01Icon,
  StopCircleIcon,
  Undo03Icon,
  UserAdd01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { MessageParts } from "#/components/artifacts/message-parts.tsx";
import { ActivityChanges } from "#/components/brain/changes-feed.tsx";
import { AttachmentStrip } from "#/components/files/attachment-strip.tsx";
import { FilesScope } from "#/components/files/files-scope.tsx";
import { KnownFilesProvider } from "#/components/files/known-files.tsx";
import { InlineMarkdown, Markdown } from "#/components/markdown.tsx";
import { WorkspaceFileLink } from "#/components/sessions/session-transcript.tsx";
import { ApprovalCard } from "#/components/thread/approval-card.tsx";
import { BrowserConnectCard } from "#/components/thread/browser-connect-card.tsx";
import { BrowserSigninCard } from "#/components/thread/browser-signin-card.tsx";
import { useChatStyle } from "#/components/thread/chat-style.tsx";
import { Disclosure } from "#/components/thread/disclosure.tsx";
import type { TurnFailure } from "#/components/thread/error-note.tsx";
import {
  ErrorNote,
  ErrorNoteActions,
  turnFailureOf,
} from "#/components/thread/error-note.tsx";
import type { BlockedRun } from "#/components/thread/harness-blocked-card.tsx";
import { HarnessBlockedCard } from "#/components/thread/harness-blocked-card.tsx";
import { MemoryLine } from "#/components/thread/memory-line.tsx";
import { ThreadAttachmentsProvider } from "#/components/thread/message-attachments.tsx";
import { useKeepPlace } from "#/components/thread/older-entries.tsx";
import {
  DelegationText,
  QuietLine,
  runText,
} from "#/components/thread/quiet-row.tsx";
import { TeamCreatedCard } from "#/components/thread/team-created-card.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import {
  briefSummary,
  HandoffCard,
  PullRequestCard,
  ReportCard,
  SignalCard,
} from "#/components/thread/timeline-cards.tsx";
import { Authored, MessageRow } from "#/components/thread/timeline-message.tsx";
import type { RunsFor } from "#/components/thread/timeline-runs.ts";
import { timelineRuns } from "#/components/thread/timeline-runs.ts";
import {
  HICCUP_TEXT,
  hideHiccups,
  isHiccup,
  taskWords,
} from "#/components/thread/timeline-words.ts";
import { useWritingAgents } from "#/components/thread/use-live-agents.ts";
import { useRowsAbove } from "#/components/thread/use-opening-rows.ts";
import { useSteadyParticipants } from "#/components/thread/use-steady-participants.ts";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { filesOfRows } from "#/lib/presented-files.ts";
import type {
  Activity,
  AgentParticipant,
  DelegationActivity,
  EventActivity,
  EventKind,
  Fact,
  HandoffActivity,
  MessageActivity,
  Participant,
  ReportActivity,
  UpdateActivity,
} from "#/lib/thread-types.ts";
import type { DraftSlot, QuietActivity } from "#/lib/timeline-rows.ts";
import {
  activityKey,
  continuesMessage,
  createEntrances,
  DRAFT_HOLD_MS,
  foldQuiet,
  nextDraftSlots,
} from "#/lib/timeline-rows.ts";

type ById = Map<string, Participant>;

const asAgent = (participant: Participant | undefined) =>
  participant && participant.kind !== "human" ? participant : undefined;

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
  stopped: StopCircleIcon,
  "self-update": BrainIcon,
  memory: BookmarkCheck01Icon,
  "team-created": UserGroupIcon,
  "browser-signin": ChromeIcon,
  "browser-connect": ChromeIcon,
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

/**
 * "Video Studio updated AGENT.md · added skill fern-documentary": opens to
 * each change's diff, with Undo.
 */
const SelfUpdateLine = ({
  event,
  name,
}: {
  event: EventActivity;
  name: string;
}) => (
  <QuietLine
    at={event.at}
    icon={eventIcon["self-update"]}
    text={
      <>
        <span className="text-fg-2 font-medium">{name}</span> {event.text}
      </>
    }
  >
    <ActivityChanges activityId={event.id as Id<"threadActivities">} />
  </QuietLine>
);

/** "Marketing used the browser · opened instagram.com" (browserModel.ts). */
const isBrowserEvent = (event: EventActivity): boolean =>
  event.kind === "status" && event.text.startsWith(BROWSER_EVENT_PREFIX);

/**
 * A reply that couldn't be written: a calm error note with the reason and
 * the way out (Try again on the chat's latest one, or AI accounts when the
 * sign-in expired). Elsewhere, replying is the way to try again.
 */
const TurnFailureNote = ({
  event,
  failure,
}: {
  event: EventActivity;
  failure: TurnFailure;
}) => {
  const style = useChatStyle();
  const onRetry =
    style?.retry?.activityId === event.id ? style.retry.onRetry : undefined;
  const hint = onRetry ? undefined : "Reply to try again.";
  return (
    <ErrorNote
      actions={
        onRetry || failure.signIn ? (
          <ErrorNoteActions onRetry={onRetry} signIn={failure.signIn} />
        ) : undefined
      }
      at={event.at}
      title={failure.title}
    >
      {hint ? `${failure.reason} ${hint}` : failure.reason}
    </ErrorNote>
  );
};

const EventLine = ({ event, byId }: { byId: ById; event: EventActivity }) => {
  const chat = useChatStyle() !== null;
  const failure =
    event.kind === "escalated" ? turnFailureOf(event.text) : undefined;
  if (failure) {
    return <TurnFailureNote event={event} failure={failure} />;
  }
  const icon = isBrowserEvent(event) ? ChromeIcon : eventIcon[event.kind];
  if (event.kind === "plan-started") {
    return <QuietLine at={event.at} icon={icon} text={event.text} />;
  }
  if (event.kind === "plan-finished") {
    return (
      <QuietLine at={event.at} icon={icon} text={planFinishedText(event)} />
    );
  }
  if (event.kind === "stopped") {
    // A person pressed Stop: the reply above is as far as it got.
    return <QuietLine at={event.at} icon={icon} text="Stopped" />;
  }
  const actor = event.actorId ? byId.get(event.actorId) : undefined;
  const name = actor?.name ?? "Handoff";
  if (isHiccup(event)) {
    return (
      <QuietLine
        at={event.at}
        icon={icon}
        text={
          <>
            <span className="text-fg-2 font-medium">{name}</span> {HICCUP_TEXT}
          </>
        }
      />
    );
  }
  if (event.kind === "routed" && event.text === LEGACY_ROUTED_TEXT) {
    return <QuietLine at={event.at} icon={icon} text={`Routed to @${name}`} />;
  }
  if (event.kind === "self-update") {
    return <SelfUpdateLine event={event} name={name} />;
  }
  if (event.kind === "memory") {
    return <MemoryLine event={event} icon={icon} name={name} />;
  }
  const split = splitPreviousBrief(event.text);
  const { previous } = split;
  const text = chat ? split.text : taskWords(split.text);
  return (
    <QuietLine
      at={event.at}
      icon={icon}
      text={
        <>
          <span className="text-fg-2 font-medium">{name}</span>{" "}
          <InlineMarkdown text={text} />
        </>
      }
    >
      {previous ? (
        <>
          <p className="text-fg-3 text-xs">Previous brief</p>
          <p className="text-fg-2 max-h-40 overflow-y-auto text-xs whitespace-pre-wrap">
            {previous}
          </p>
        </>
      ) : null}
    </QuietLine>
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
}) => (
  <QuietLine
    at={item.at}
    icon={UserAdd01Icon}
    text={
      <DelegationText
        from={byId.get(item.fromId)?.name ?? "Handoff"}
        summary={
          <InlineMarkdown text={briefSummary(item.summary, item.task)} />
        }
        to={byId.get(item.toId)?.name ?? "a worker"}
      />
    }
  >
    <Markdown
      className="bg-sunken text-fg-2 max-h-80 overflow-y-auto rounded-lg border px-3 py-2 text-sm leading-[1.55] [overflow-wrap:anywhere]"
      text={item.task}
    />
    <div className="mt-1">
      <OpenSessionButton agentId={item.toId} onOpenSession={onOpenSession} />
    </div>
  </QuietLine>
);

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
    <FilesScope files={item.attachments}>
      <p className="text-base leading-[1.55]">
        <InlineMarkdown text={item.summary} />
      </p>
      <AttachmentStrip files={item.attachments} />
    </FilesScope>
    <MessageParts
      activityId={item.id}
      artifacts={item.artifacts}
      blocks={item.blocks}
      chat={false}
      threadId={undefined}
    />
    {item.facts.length > 0 && (
      <Disclosure
        className="mt-1"
        closeLabel="Hide details"
        openLabel="Details · How it was checked"
      >
        <dl className="grid grid-cols-[minmax(0,112px)_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm">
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
      </Disclosure>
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
}

interface TimelineItemProps extends TimelineActions {
  /** The run that couldn't start, under the event that reports it. */
  blockedRun?: BlockedRun;
  /** Reports: time since the hand-off. */
  duration?: string;
  item: Exclude<Activity, MessageActivity>;
  /** The live plan card, in place of its plan-started event. */
  planCard?: ReactNode;
  /** Hand-offs: when the specialist reported back. */
  reportedAt?: string;
  /** Reports: the lead has posted since. */
  reviewed?: boolean;
  /** The thread (a Browser card's "Try again" writes to it). */
  threadId?: Id<"threads">;
}

/** A thread event: its card (plan, team, Browser, sign-in) or its line. */
const EventEntry = ({
  blockedRun,
  byId,
  item,
  planCard,
  threadId,
}: {
  blockedRun?: BlockedRun;
  byId: ById;
  item: EventActivity;
  planCard?: ReactNode;
  threadId?: Id<"threads">;
}) => {
  if (planCard) {
    return <div className="py-2.5">{planCard}</div>;
  }
  if (item.team) {
    return (
      <div className="py-2.5">
        <TeamCreatedCard team={item.team} />
      </div>
    );
  }
  if (item.kind === "browser-connect") {
    return (
      <div className="py-2.5">
        <BrowserConnectCard
          agent={
            (item.actorId ? byId.get(item.actorId)?.name : undefined) ??
            "the agent"
          }
          threadId={threadId}
        />
      </div>
    );
  }
  if (item.signin) {
    return (
      <div className="py-2.5">
        <BrowserSigninCard
          activityId={item.id}
          agent={
            (item.actorId ? byId.get(item.actorId)?.name : undefined) ??
            "the agent"
          }
          signin={item.signin}
        />
      </div>
    );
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
};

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
    planCard,
    reportedAt,
    reviewed = false,
    threadId,
  }: TimelineItemProps) => {
    switch (item.type) {
      case "signal":
        return (
          <div className="py-2.5">
            <SignalCard signal={item} />
          </div>
        );
      case "delegation":
        return (
          <Delegation byId={byId} item={item} onOpenSession={onOpenSession} />
        );
      case "update":
        return <Update byId={byId} item={item} onOpenSession={onOpenSession} />;
      case "approval":
        return (
          <Authored
            at={item.at}
            author={byId.get(item.authorId)}
            avatar={
              <ParticipantAvatar
                participant={byId.get(item.authorId)}
                size={24}
                state={item.state === "pending" ? "question" : undefined}
              />
            }
            byId={byId}
          >
            <div className="mt-1">
              <ApprovalCard
                approval={item}
                author={byId.get(item.authorId)}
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
          <Authored at={item.at} author={byId.get(item.authorId)} byId={byId}>
            <div className="mt-1">
              <ReportCard
                duration={duration}
                from={byId.get(item.authorId)}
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
        return (
          <EventEntry
            blockedRun={blockedRun}
            byId={byId}
            item={item}
            planCard={planCard}
            threadId={threadId}
          />
        );
      default:
        return null;
    }
  }
);
TimelineItem.displayName = "TimelineItem";

/** The replies being written and the messages they became (timeline-rows.ts). */
const useDraftSlots = (
  activities: readonly Activity[],
  threadId: Id<"threads"> | undefined
): readonly DraftSlot[] => {
  const writing = useWritingAgents(threadId);
  const slots = useRef<readonly DraftSlot[]>([]);
  const [, recheck] = useState(0);
  slots.current = nextDraftSlots(slots.current, {
    activities,
    now: Date.now(),
    writing,
  });
  const waiting = slots.current.some((slot) => slot.goneAt !== undefined);
  // A reply that ended without its message goes away after a moment.
  useEffect(() => {
    if (waiting) {
      const timer = window.setInterval(
        () => recheck((count) => count + 1),
        DRAFT_HOLD_MS / 2
      );
      return () => window.clearInterval(timer);
    }
  }, [waiting]);
  return slots.current;
};

interface TimelineRowData {
  continued: boolean;
  /** Absent while a reply is still being written. */
  item?: Activity;
  key: string;
  /** Quiet entries folded into this row, instead of `item`. */
  run?: QuietActivity[];
  slot?: DraftSlot;
}

/** One row per entry or folded run, then one per reply still being written. */
const timelineRows = (
  activities: readonly Activity[],
  slots: readonly DraftSlot[],
  stands: (item: Activity) => boolean,
  newId: string | undefined
): TimelineRowData[] => {
  const slotOf = new Map(slots.map((slot) => [slot.messageId, slot]));
  let previous: Activity | undefined;
  const rows = foldQuiet(activities, stands, newId).map(
    (entry): TimelineRowData => {
      if (Array.isArray(entry)) {
        previous = undefined;
        return { continued: false, key: `run:${entry[0]?.id}`, run: entry };
      }
      const slot = slotOf.get(entry.id);
      const continued =
        entry.type === "message" &&
        entry.id !== newId &&
        continuesMessage(previous, entry);
      previous = entry;
      return {
        continued,
        item: entry,
        key: slot?.key ?? activityKey(entry),
        slot,
      };
    }
  );
  for (const slot of slots) {
    if (slot.messageId === undefined) {
      rows.push({
        continued: continuesMessage(previous, {
          authorId: slot.agentId,
          time: slot.startedAt,
        }),
        key: slot.key,
        slot,
      });
    }
  }
  return rows;
};

const firstEntry = (row: TimelineRowData | undefined) =>
  (row?.item ?? row?.run?.[0])?.id;

const holdsEntry = ({ item, run }: TimelineRowData, id: string) =>
  item?.id === id || (run?.some((entry) => entry.id === id) ?? false);

const sameItems = (a: readonly QuietActivity[], b: readonly QuietActivity[]) =>
  a.length === b.length && a.every((item, index) => item === b[index]);

/** A run of quiet entries as one line; opening it shows each on its own. */
const QuietRun = memo(
  ({ items, ...actions }: TimelineActions & { items: QuietActivity[] }) => (
    <QuietLine
      at={items.at(-1)?.at ?? ""}
      icon={CircleDotIcon}
      text={runText(items, actions.byId)}
    >
      <div className="-ml-[34px]">
        {items.map((item) => (
          <div className="rounded-lg" data-activity-id={item.id} key={item.id}>
            <TimelineItem item={item} {...actions} />
          </div>
        ))}
      </div>
    </QuietLine>
  ),
  (before, after) =>
    before.byId === after.byId &&
    before.onOpenSession === after.onOpenSession &&
    before.onRecall === after.onRecall &&
    sameItems(before.items, after.items)
);
QuietRun.displayName = "QuietRun";

/** Marks where the entries the reader hasn't seen begin. */
const NewLine = () => (
  <div className="text-brand flex items-center gap-2 py-1.5 text-xs font-medium">
    <span className="bg-brand-line h-px flex-1" />
    New since you left
    <span className="bg-brand-line h-px flex-1" />
  </div>
);

/** What a row holds: a folded run, a message (or a reply on its way), an entry. */
const RowBody = ({
  context,
  planCard,
  row: { continued, item, run, slot },
  runs,
  threadId,
  ...actions
}: TimelineActions & {
  context: HandoffContext;
  planCard: ReactNode;
  row: TimelineRowData;
  runs: ReturnType<typeof timelineRuns>;
  threadId: Id<"threads"> | undefined;
}) => {
  if (run) {
    return <QuietRun items={run} {...actions} />;
  }
  if (item === undefined || item.type === "message") {
    return (
      <MessageRow
        byId={actions.byId}
        continued={continued}
        item={item}
        slot={slot}
        threadId={threadId}
      />
    );
  }
  return (
    <TimelineItem
      blockedRun={runs.blockedAfter.get(item.id)}
      duration={context.reportDuration.get(item.id)}
      item={item}
      planCard={planCard}
      reportedAt={context.reportedAt.get(item.id)}
      reviewed={context.reviewed.has(item.id)}
      threadId={threadId}
      {...actions}
    />
  );
};

/** What goes under a row: the extras of the entries it holds. */
const extrasOf = (
  extras: ReadonlyMap<string, ReactNode> | undefined,
  { item, run }: TimelineRowData
): ReactNode[] => {
  if (!extras) {
    return [];
  }
  const ids = item ? [item.id] : (run?.map((entry) => entry.id) ?? []);
  return ids.flatMap((id) => {
    const extra = extras.get(id);
    return extra === undefined ? [] : [extra];
  });
};

/** Over the agents' answer on a research task (no folder or repository). */
const FindingsLabel = () => (
  <div className="text-fg-3 flex items-center gap-1.5 pt-2 pl-[34px] text-xs font-medium">
    <Icon className="text-brand size-3.5" icon={BubbleChatSearchIcon} />
    Result
  </div>
);

export const ThreadTimeline = ({
  activities: allActivities,
  after,
  before,
  findingsId,
  newId,
  older,
  openId,
  plan,
  runsFor,
  scroller,
  threadId,
  byId,
  onOpenSession,
  onRecall,
}: TimelineActions & {
  activities: Activity[];
  /** Shown under the entry with that id (the Home chat's task cards). */
  after?: ReadonlyMap<string, ReactNode>;
  /** Shown over the entry with that id (a reply's "Worked for …" summary). */
  before?: ReadonlyMap<string, ReactNode>;
  /** Research tasks: the agents' answer, labelled "Findings". */
  findingsId?: string;
  /** The first entry the reader hasn't seen: a line marks it. */
  newId?: string;
  /** Loads what comes before; shown once all it opened with is. */
  older?: ReactNode;
  /** The entry the first paint starts at (use-opening-rows.ts). */
  openId: string | undefined;
  /** The live plan card, rendered in place of the `anchorId` plan-started event. */
  plan?: { anchorId: string | undefined; card: ReactNode };
  /** A worker's runs, oldest first (the timeline's run labels and blocked cards). */
  runsFor: RunsFor;
  scroller: HTMLElement | null;
  /** Loads the messages' attachments (message-attachments.tsx). */
  threadId?: Id<"threads">;
}) => {
  const activities = useMemo(() => hideHiccups(allActivities), [allActivities]);
  const context = useMemo(() => handoffContext(activities), [activities]);
  const runs = useMemo(
    () => timelineRuns(activities, runsFor),
    [activities, runsFor]
  );
  const slots = useDraftSlots(activities, threadId);
  const planId = plan?.anchorId;
  const rows = useMemo(
    () =>
      timelineRows(
        activities,
        slots,
        // The plan card, and a run that couldn't start, keep their own row.
        (item) => item.id === planId || runs.blockedAfter.has(item.id),
        newId
      ),
    [activities, newId, planId, runs, slots]
  );
  const { hidden, opened, start } = useRowsAbove(
    scroller,
    openId,
    (id) => rows.findIndex((row) => holdsEntry(row, id)),
    (index) => firstEntry(rows[index]),
    rows.length
  );
  useKeepPlace(scroller, firstEntry(rows[start]));
  const [entrances] = useState(createEntrances);
  const planCard = plan?.card;
  const faces = useSteadyParticipants(byId);
  // Kept between renders: adding rows above touches only the new ones.
  const entries = useMemo(() => {
    const entered = entrances(rows.map((row) => row.key));
    const actions = { onOpenSession, onRecall };
    return rows.map((row) => {
      const { item, key, run, slot } = row;
      return (
        <li
          className={cn(
            "timeline-row rounded-lg",
            // A reply starts where its "Thinking" row was: only its words move.
            entered.get(key) && !slot && "animate-row-in"
          )}
          data-activity-id={item?.id}
          data-entries={run?.map((entry) => entry.id).join(" ")}
          key={key}
        >
          {newId !== undefined && newId === (item ?? run?.[0])?.id ? (
            <NewLine />
          ) : null}
          {findingsId !== undefined && item?.id === findingsId ? (
            <FindingsLabel />
          ) : null}
          {extrasOf(before, row)}
          <RowBody
            // Only a hand-off says how its specialist is doing.
            byId={item?.type === "handoff" ? byId : faces}
            context={context}
            planCard={item?.id === planId ? planCard : undefined}
            row={row}
            runs={runs}
            threadId={threadId}
            {...actions}
          />
          {extrasOf(after, row)}
        </li>
      );
    });
  }, [
    after,
    before,
    byId,
    context,
    entrances,
    faces,
    findingsId,
    newId,
    onOpenSession,
    onRecall,
    planCard,
    planId,
    rows,
    runs,
    threadId,
  ]);
  // A message may name a file another row presented ("It's in orders.md").
  const known = useMemo(
    () =>
      filesOfRows(
        activities.map((item) => ("attachments" in item ? item : {}))
      ),
    [activities]
  );
  return (
    <ThreadAttachmentsProvider threadId={threadId}>
      <KnownFilesProvider files={known}>
        {opened ? older : null}
        <ol aria-label="Task activity">
          {entries.slice(start, entries.length - hidden)}
        </ol>
      </KnownFilesProvider>
    </ThreadAttachmentsProvider>
  );
};
