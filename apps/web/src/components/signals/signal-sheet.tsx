import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { SIGNAL_EVENT_DAYS } from "@handoff/backend/convex/retention";
import { agentDisplayName } from "@handoff/backend/convex/threadModel";
import {
  ArrowRight02Icon,
  Calendar03Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  CubeIcon,
  DashboardSpeed02Icon,
  FolderGitIcon,
  Layers01Icon,
  LinkSquare02Icon,
  MessageMultiple01Icon,
  ServerStack01Icon,
  Tag01Icon,
  UndoIcon,
  ViewIcon,
  ViewOffSlashIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import type { ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { SheetSection } from "#/components/harnesses/harness-ui.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { RetentionText } from "#/components/retention-text.tsx";
import {
  DecisionOutcome,
  SeverityBadge,
  SignalStatusLabel,
  SourceIcon,
} from "#/components/signals/signal-parts.tsx";
import {
  StatusIcon,
  statusLabel as threadStatusLabel,
} from "#/components/status-icon.tsx";
import { MessageBody } from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { deletionNote } from "#/lib/retention.ts";
import type {
  RuleSnapshot,
  SignalDetail,
  SignalEventView,
  SignalId,
  SignalStatus,
} from "#/lib/signals.ts";
import {
  formatAgo,
  formatCount,
  formatDateTime,
  prettyPayload,
  severityLabel,
  signalErrorMessage,
  signalQuery,
  sourceLabel,
  useCanTriageSignals,
  useNow,
  useSetSignalStatus,
} from "#/lib/signals.ts";
import { orchestratorBySlugQuery, orchestratorsQuery } from "#/lib/team.ts";
import type { OrchestratorView } from "#/lib/team-types.ts";
import {
  clauseText,
  sourceLabel as ruleSourceLabel,
} from "#/lib/team-types.ts";
import { threadParam } from "#/lib/threads.ts";

const NO_ACTIVITY = "No activity yet";

const Property = ({
  icon,
  label,
  children,
}: {
  children: ReactNode;
  icon: AppIcon;
  label: string;
}) => (
  <>
    <dt className="text-fg-2 flex h-7.5 items-center gap-[7px]">
      <Icon className="text-fg-4 size-3.5" icon={icon} />
      {label}
    </dt>
    <dd className="flex min-h-7.5 min-w-0 items-center gap-2">{children}</dd>
  </>
);

const Empty = ({ children = "None" }: { children?: ReactNode }) => (
  <span className="text-fg-3">{children}</span>
);

const OrchestratorLink = ({
  orchestrator,
  fallback,
}: {
  fallback?: string;
  orchestrator: OrchestratorView | undefined;
}) => {
  if (!orchestrator) {
    return (
      <span className="text-foreground font-medium">
        {fallback ?? "an archived orchestrator"}
      </span>
    );
  }
  return (
    <Link
      className="text-foreground hover:bg-surface-2 -mx-1 inline-flex items-center gap-1.5 rounded-sm px-1 font-medium"
      params={{ orchestratorId: orchestrator.slug }}
      to="/orchestrators/$orchestratorId"
    >
      <OrchestratorAvatar
        icon={orchestrator.icon}
        isLead={orchestrator.isLead}
        mark={orchestrator.mark}
        name={orchestrator.name}
        size={16}
      />
      {orchestrator.name}
    </Link>
  );
};

/** Rules of the lead that could apply but have no machine-checkable match. */
const CandidateRules = ({
  lead,
  ruleIds,
}: {
  lead: OrchestratorView | undefined;
  ruleIds: readonly string[];
}) => {
  const { data } = useQuery({
    ...orchestratorBySlugQuery(lead?.slug ?? ""),
    enabled: lead !== undefined,
  });
  const rules = useMemo(() => {
    const ids = new Set(ruleIds);
    return (data?.rules ?? []).filter((rule) => ids.has(rule._id));
  }, [data, ruleIds]);
  if (rules.length === 0) {
    return (
      <p className="text-fg-3 mt-1.5 text-sm">
        {ruleIds.length} {ruleIds.length === 1 ? "rule" : "rules"} without
        conditions could apply. The orchestrator decides once it runs.
      </p>
    );
  }
  return (
    <div className="mt-2">
      <p className="text-fg-2 text-sm">
        Rules without conditions that could apply. The orchestrator decides once
        it runs:
      </p>
      <ul className="mt-1.5 flex flex-col gap-1">
        {rules.map((rule) => (
          <li className="text-fg-2 text-sm" key={rule._id}>
            <span className="text-fg-3">{ruleSourceLabel[rule.source]}: </span>
            {rule.condition}
          </li>
        ))}
      </ul>
    </div>
  );
};

const MatchedRule = ({ snapshot }: { snapshot: RuleSnapshot }) => (
  <div className="bg-sunken mt-2.5 rounded-lg border px-3 py-2.5 text-sm">
    <p>
      <span className="text-fg-3">
        Matched {ruleSourceLabel[snapshot.source]} rule:{" "}
      </span>
      {snapshot.condition}
    </p>
    {snapshot.match && snapshot.match.all.length > 0 ? (
      <ul className="mt-1.5 flex flex-wrap gap-1">
        {snapshot.match.all.map((clause, index) => (
          <li
            className="bg-background rounded-pill text-fg-2 inline-flex h-5 items-center border px-1.5 font-mono text-[12px]"
            // biome-ignore lint/suspicious/noArrayIndexKey: a frozen snapshot
            key={index}
          >
            {clauseText(clause)}
          </li>
        ))}
      </ul>
    ) : null}
  </div>
);

const UnmatchedNote = ({
  lead,
  ruleIds,
}: {
  lead: OrchestratorView | undefined;
  ruleIds: readonly string[];
}) =>
  ruleIds.length > 0 ? (
    <CandidateRules lead={lead} ruleIds={ruleIds} />
  ) : (
    <p className="text-fg-3 mt-1.5 text-sm">
      None of the lead&rsquo;s rules apply to this signal. It&rsquo;s logged and
      left for you.
    </p>
  );

/**
 * The first worker that actually joined the thread this signal opened, or
 * undefined while loading / when there is none. The rule's assigned role is
 * only a hint: the orchestrator can start the thread with someone else.
 */
const useFirstWorkerName = (threadId: SignalDetail["threadId"]) => {
  const { data: bundle } = useQuery(
    convexQuery(api.threads.get, threadId ? { id: threadId } : "skip")
  );
  const workers = (bundle?.agents ?? [])
    .filter((agent) => agent.kind === "worker")
    .sort((a, b) => a._creationTime - b._creationTime);
  const first = workers.at(0);
  return first ? agentDisplayName(first.name, first.key) : undefined;
};

/**
 * Why the orchestrator did what it did: the lead's first message in the
 * thread this signal opened, else its delegation summary. A neutral empty
 * state while there is no thread or nothing has been said yet.
 */
const Reasoning = ({ threadId }: { threadId: SignalDetail["threadId"] }) => {
  const { data: bundle } = useQuery(
    convexQuery(api.threads.get, threadId ? { id: threadId } : "skip")
  );
  const { data: timeline } = useQuery(
    convexQuery(api.threads.timeline, threadId ? { threadId } : "skip")
  );
  const leadKey = bundle?.agents.find(
    (agent) =>
      agent.kind === "orchestrator" &&
      agent.orchestratorId === bundle.thread.leadOrchestratorId
  )?.key;
  const rows = timeline ?? [];
  const message = rows.find(
    (row) => row.type === "message" && row.authorId === leadKey
  );
  const delegation = rows.find(
    (row) => row.type === "delegation" && Boolean(row.summary)
  );
  let text: string | undefined;
  if (message?.type === "message") {
    text = message.body;
  } else if (delegation?.type === "delegation") {
    text = delegation.summary;
  }
  if (!text) {
    return <p className="text-fg-3 text-sm">{NO_ACTIVITY}</p>;
  }
  return (
    <p className="text-sm [overflow-wrap:anywhere] whitespace-pre-line">
      <MessageBody body={text} />
    </p>
  );
};

const OpenThreadNote = ({ signal }: { signal: SignalDetail }) => {
  const { decisionNames, threadId } = signal;
  const worker = useFirstWorkerName(threadId);
  let text = "The orchestrator picks the role.";
  if (threadId) {
    text = worker ? `Started with ${worker}.` : "Opened a thread.";
  } else if (decisionNames.assignRole) {
    text = `Starts with ${decisionNames.assignRole}.`;
  }
  return <p className="text-fg-2 mt-1.5 text-sm">{text}</p>;
};

const RoutingDecision = ({
  signal,
  orchestrators,
}: {
  orchestrators: OrchestratorView[];
  signal: SignalDetail;
}) => {
  const { decision, decisionNames } = signal;
  const byId = (id: string | undefined) =>
    id ? orchestrators.find((item) => item._id === id) : undefined;
  const owner =
    byId(decision.orchestratorId) ?? orchestrators.find((item) => item.isLead);
  const routeTo = byId(decision.routeToOrchestratorId);
  const snapshot = decision.ruleSnapshot;
  return (
    <div className="flex gap-2.5">
      <OrchestratorAvatar
        icon={owner?.icon}
        isLead={owner?.isLead ?? true}
        mark={owner?.mark}
        name={owner?.name}
        size={22}
      />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 text-sm">
          <span className="font-semibold">
            {decisionNames.orchestrator ?? owner?.name ?? "Handoff"}
          </span>
          <DecisionOutcome
            decision={decision}
            routeTo={decisionNames.routeToOrchestrator ?? routeTo?.name}
          />
        </p>
        {decision.action === "hand-off" ? (
          <p className="text-fg-2 mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
            <Icon
              aria-hidden="true"
              className="text-fg-4 size-3.5 shrink-0"
              icon={ArrowRight02Icon}
            />
            <span className="sr-only">Handed off to</span>
            <OrchestratorLink
              fallback={decisionNames.routeToOrchestrator}
              orchestrator={routeTo}
            />
          </p>
        ) : null}
        {decision.action === "open-thread" ? (
          <OpenThreadNote signal={signal} />
        ) : null}
        {snapshot ? <MatchedRule snapshot={snapshot} /> : null}
        {decision.kind === "unmatched" ? (
          <UnmatchedNote
            lead={owner}
            ruleIds={decision.candidateRuleIds ?? []}
          />
        ) : null}
        <p className="text-fg-3 mt-2 text-xs">
          Decided {formatAgo(decision.decidedAt)}
          {signal.dispatch === "pending"
            ? " · waiting for the orchestrator to pick it up"
            : null}
        </p>
      </div>
    </div>
  );
};

const eventStateLabel: Record<SignalEventView["state"], string> = {
  queued: "Queued",
  created: "Opened this signal",
  grouped: "Grouped",
  dropped: "Dropped",
};

const RecentEvents = ({ events }: { events: SignalEventView[] }) => {
  if (events.length === 0) {
    return <p className="text-fg-3 text-sm">{NO_ACTIVITY}</p>;
  }
  return (
    <ol className="overflow-hidden rounded-lg border">
      {events.map((event) => (
        <li
          className="border-divider flex min-h-9 items-center gap-2.5 border-t px-3 py-1.5 text-sm first:border-t-0"
          key={event._id}
        >
          <span
            className="text-fg-3 w-[104px] shrink-0 text-xs tabular-nums"
            title={formatDateTime(event.receivedAt)}
          >
            {formatAgo(event.receivedAt)}
          </span>
          <span className="min-w-0 flex-1 truncate">{event.title}</span>
          {event.test ? <Badge>Test</Badge> : null}
          <span className="text-fg-3 shrink-0 text-xs max-sm:hidden">
            {severityLabel[event.severity]} · {eventStateLabel[event.state]}
          </span>
        </li>
      ))}
    </ol>
  );
};

const statusToast: Record<SignalStatus, string> = {
  open: "Signal reopened.",
  acknowledged: "Signal acknowledged.",
  ignored: "Signal ignored. New events won't reopen it.",
  resolved: "Signal resolved. A new event opens a fresh one.",
};

const SignalActionBar = ({ signal }: { signal: SignalDetail }) => {
  const setStatus = useSetSignalStatus();
  const set = useCallback(
    async (next: SignalStatus) => {
      try {
        await setStatus({ id: signal._id, status: next });
        toast(statusToast[next]);
      } catch (error) {
        toast.error(
          signalErrorMessage(error, "Couldn't update the signal. Try again.")
        );
      }
    },
    [setStatus, signal._id]
  );
  const acknowledge = useCallback(() => set("acknowledged"), [set]);
  const ignore = useCallback(() => set("ignored"), [set]);
  const resolve = useCallback(() => set("resolved"), [set]);
  const reopen = useCallback(() => set("open"), [set]);
  const { status } = signal;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-t px-4 py-3">
      {status === "open" ? null : (
        <Button onClick={reopen} size="sm" variant="ghost">
          <Icon icon={UndoIcon} />
          Reopen
        </Button>
      )}
      {status === "ignored" ? null : (
        <Button onClick={ignore} size="sm" variant="ghost">
          <Icon icon={ViewOffSlashIcon} />
          Ignore
        </Button>
      )}
      <span className="ml-auto flex gap-2">
        {status === "open" ? (
          <Button onClick={acknowledge} size="sm" variant="secondary">
            <Icon icon={ViewIcon} />
            Acknowledge
          </Button>
        ) : null}
        {status === "resolved" ? null : (
          <Button onClick={resolve} size="sm">
            <Icon icon={CheckmarkCircle02Icon} />
            Resolve
          </Button>
        )}
      </span>
    </div>
  );
};

/** The thread a signal opened (live), or "Open thread" to start one by hand. */
const RelatedThread = ({
  canTriage,
  signal,
}: {
  canTriage: boolean;
  signal: SignalDetail;
}) => {
  const navigate = useNavigate();
  const openThread = useMutation(api.signals.openThread);
  const [opening, setOpening] = useState(false);
  const { data: bundle, isError } = useQuery(
    convexQuery(
      api.threads.get,
      signal.threadId ? { id: signal.threadId } : "skip"
    )
  );
  const open = useCallback(async () => {
    setOpening(true);
    try {
      const { key } = await openThread({ signalId: signal._id });
      toast.success(`Opened ${key}`);
      await navigate({
        to: "/threads/$threadId",
        params: { threadId: threadParam(key) },
      });
    } catch (error) {
      toast.error(
        signalErrorMessage(error, "Couldn't open a thread. Try again.")
      );
      setOpening(false);
    }
  }, [navigate, openThread, signal._id]);

  if (signal.threadId) {
    if (bundle === undefined && !isError) {
      return <Skeleton className="h-9 w-full rounded-lg" />;
    }
    const thread = bundle?.thread;
    if (!thread) {
      return (
        <p className="text-fg-3 text-sm">
          The thread this signal opened is no longer available.
        </p>
      );
    }
    return (
      <Link
        className="hover:bg-surface-2 flex min-h-9 items-center gap-2.5 rounded-lg border px-3 py-1.5 text-sm transition-colors"
        params={{ threadId: threadParam(thread.key) }}
        to="/threads/$threadId"
      >
        <StatusIcon status={thread.status} />
        <span className="text-fg-3 shrink-0 font-mono text-[12px]">
          {thread.key}
        </span>
        <span className="min-w-0 flex-1 truncate font-[450]">
          {thread.title}
        </span>
        <span className="text-fg-3 shrink-0 text-xs">
          {threadStatusLabel[thread.status]}
        </span>
      </Link>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <p className="text-fg-3 min-w-0 flex-1 text-sm">
        {signal.dispatch === "pending"
          ? "No thread yet. Open one to have the orchestrator take a look."
          : "No thread for this signal."}
      </p>
      {canTriage ? (
        <Button disabled={opening} onClick={open} size="sm" variant="secondary">
          <Icon icon={MessageMultiple01Icon} />
          {opening ? "Opening…" : "Open thread"}
        </Button>
      ) : null}
    </div>
  );
};

const SignalBody = ({ signal }: { signal: SignalDetail }) => {
  const { data: orchestrators = [] } = useQuery(orchestratorsQuery);
  const canTriage = useCanTriageSignals();
  const payload = useMemo(
    () => prettyPayload(signal.payloadExcerpt),
    [signal.payloadExcerpt]
  );
  const attributes = Object.entries(signal.attributes);
  const now = useNow();
  return (
    <>
      <div className="flex h-(--topbar-h) shrink-0 items-center gap-2 border-b pr-2.5 pl-4">
        <SourceIcon kind={signal.source} size={20} />
        <span className="text-fg-2 min-w-0 truncate text-sm">
          {signal.sourceName || sourceLabel(signal.source)}
        </span>
        <span aria-hidden="true" className="text-fg-4 text-xs">
          /
        </span>
        <span className="text-fg-3 min-w-0 truncate font-mono text-[12px]">
          {signal.externalId ?? signal.kind}
        </span>
        <SheetClose asChild>
          <Button
            aria-label="Close signal"
            className="ml-auto"
            size="icon-sm"
            variant="ghost"
          >
            <Icon icon={Cancel01Icon} />
          </Button>
        </SheetClose>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-8 max-sm:px-4">
        <SheetTitle className="text-xl leading-[1.3] font-semibold tracking-[-0.018em] [overflow-wrap:anywhere]">
          {signal.title}
        </SheetTitle>
        <SheetDescription className="text-fg-2 mt-1 text-sm whitespace-pre-line">
          {signal.summary ??
            signal.subject ??
            `${sourceLabel(signal.source)} signal`}
        </SheetDescription>

        <dl className="mt-4 grid grid-cols-[124px_minmax(0,1fr)] gap-y-0.5 text-sm">
          <Property icon={CheckmarkCircle02Icon} label="Status">
            <span className="flex flex-wrap items-baseline gap-x-2">
              <SignalStatusLabel status={signal.status} />
              {signal.deletesAt === undefined ? null : (
                <RetentionText
                  className="text-xs"
                  note={deletionNote(signal.deletesAt, now)}
                />
              )}
            </span>
          </Property>
          <Property icon={DashboardSpeed02Icon} label="Severity">
            <SeverityBadge severity={signal.severity} />
          </Property>
          <Property icon={Tag01Icon} label="Kind">
            <span className="font-mono text-xs">{signal.kind}</span>
          </Property>
          <Property icon={ServerStack01Icon} label="Environment">
            {signal.environment ?? <Empty />}
          </Property>
          <Property icon={CubeIcon} label="Subject">
            {signal.subject ? (
              <span className="truncate">{signal.subject}</span>
            ) : (
              <Empty />
            )}
          </Property>
          <Property icon={FolderGitIcon} label="Repository">
            {signal.repo ? (
              <span className="truncate font-mono text-xs">{signal.repo}</span>
            ) : (
              <Empty />
            )}
          </Property>
          <Property icon={Layers01Icon} label="Events">
            <span className="tabular-nums">
              {formatCount(signal.occurrenceCount)}
            </span>
            <span className="text-fg-3 truncate text-xs">
              · trend: {NO_ACTIVITY.toLowerCase()}
            </span>
          </Property>
          <Property icon={Calendar03Icon} label="First seen">
            <span className="tabular-nums">
              {formatDateTime(signal.firstSeenAt)}
            </span>
          </Property>
          <Property icon={Clock01Icon} label="Last seen">
            <span className="tabular-nums">
              {formatDateTime(signal.lastSeenAt)}
            </span>
          </Property>
          {signal.url ? (
            <Property icon={LinkSquare02Icon} label="Link">
              <a
                className="text-brand truncate underline-offset-3 hover:underline"
                href={signal.url}
                rel="noopener noreferrer"
                target="_blank"
              >
                Open in {sourceLabel(signal.source)}
              </a>
            </Property>
          ) : null}
        </dl>

        <SheetSection title="Routing">
          <RoutingDecision orchestrators={orchestrators} signal={signal} />
        </SheetSection>

        <SheetSection title="Reasoning">
          <Reasoning threadId={signal.threadId} />
        </SheetSection>

        <SheetSection title="Thread">
          <RelatedThread canTriage={canTriage} signal={signal} />
        </SheetSection>

        <SheetSection
          meta={
            signal.recentEvents.length > 0
              ? `last ${signal.recentEvents.length}`
              : undefined
          }
          title="Recent events"
        >
          <RecentEvents events={signal.recentEvents} />
          <p className="text-fg-3 mt-2 text-xs">
            Raw events are kept for {SIGNAL_EVENT_DAYS} days
          </p>
        </SheetSection>

        {attributes.length > 0 ? (
          <SheetSection title="Attributes">
            <dl className="grid grid-cols-[minmax(96px,auto)_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
              {attributes.map(([key, value]) => (
                <div className="contents" key={key}>
                  <dt className="text-fg-3 font-mono text-xs leading-5">
                    {key}
                  </dt>
                  <dd className="min-w-0 [overflow-wrap:anywhere]">
                    {String(value)}
                  </dd>
                </div>
              ))}
            </dl>
          </SheetSection>
        ) : null}

        <SheetSection meta="latest delivery" title="Raw payload">
          {payload ? (
            <pre className="bg-sunken text-fg-2 max-h-[360px] overflow-auto rounded-lg border p-3 font-mono text-xs leading-[1.6] [overflow-wrap:anywhere] whitespace-pre-wrap">
              {payload}
            </pre>
          ) : (
            <p className="text-fg-3 text-sm">{NO_ACTIVITY}</p>
          )}
        </SheetSection>
      </div>

      {canTriage ? <SignalActionBar signal={signal} /> : null}
    </>
  );
};

const SheetSkeleton = () => (
  <div className="flex flex-col gap-3 px-6 pt-16">
    <Skeleton className="rounded-pill h-5 w-3/4" />
    <Skeleton className="rounded-pill h-3.5 w-1/2" />
    <Skeleton className="rounded-pill mt-4 h-3.5 w-2/3" />
    <Skeleton className="rounded-pill h-3.5 w-1/2" />
    <Skeleton className="rounded-pill h-3.5 w-3/5" />
  </div>
);

const MissingSignal = () => (
  <div className="flex flex-col items-start gap-2 px-6 pt-16">
    <SheetTitle className="text-md font-semibold">Signal not found</SheetTitle>
    <SheetDescription className="text-fg-2 text-sm">
      It was removed by retention, or belongs to another workspace.
    </SheetDescription>
  </div>
);

const LoadedSheet = ({ id }: { id: SignalId }) => {
  const { data, isError } = useQuery(signalQuery(id));
  if (data === undefined && !isError) {
    return <SheetSkeleton />;
  }
  return data ? <SignalBody signal={data} /> : <MissingSignal />;
};

/** Right drawer (DESIGN.md 5.16) for one signal, driven by `?signal=`. */
export const SignalSheet = ({
  signalId,
  onClose,
}: {
  onClose: () => void;
  signalId: SignalId | undefined;
}) => {
  // Keep rendering the last signal while the sheet animates closed.
  const [shownId, setShownId] = useState(signalId);
  if (signalId && signalId !== shownId) {
    setShownId(signalId);
  }
  const onOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        onClose();
      }
    },
    [onClose]
  );

  return (
    <Sheet onOpenChange={onOpenChange} open={Boolean(signalId)}>
      <SheetContent
        className="ease-drawer shadow-pop w-full gap-0 p-0 outline-none data-[state=closed]:duration-200 data-[state=open]:duration-[340ms] max-sm:border-l-0 sm:w-[min(620px,100vw)] sm:max-w-none"
        overlayClassName="bg-transparent"
        showCloseButton={false}
      >
        {shownId ? <LoadedSheet id={shownId} /> : null}
      </SheetContent>
    </Sheet>
  );
};
