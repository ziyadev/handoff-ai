import { Link } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRightIcon,
  BellOffIcon,
  CalendarClockIcon,
  ClockIcon,
  EyeOffIcon,
  FolderGit2Icon,
  GaugeIcon,
  LayersIcon,
  MessageSquarePlusIcon,
  ServerIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import { SheetSection } from "#/components/harnesses/harness-ui.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  SeverityBadge,
  SourceIcon,
  Sparkline,
  TriageOutcome,
} from "#/components/signals/signal-parts.tsx";
import { formatCount } from "#/components/signals/signal-row.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { LEAD_ID, orchestratorById } from "#/lib/mock-orchestrators.ts";
import type { MockSignal } from "#/lib/mock-signals.ts";
import { sourceLabel } from "#/lib/mock-signals.ts";

export interface SignalActions {
  onIgnore: (id: string) => void;
  onMute: (id: string) => void;
  onOpenThread: (id: string) => void;
}

const Property = ({
  icon: Icon,
  label,
  children,
}: {
  children: ReactNode;
  icon: LucideIcon;
  label: string;
}) => (
  <>
    <dt className="text-fg-2 flex h-7.5 items-center gap-[7px]">
      <Icon
        aria-hidden="true"
        className="text-fg-4 size-3.5"
        strokeWidth={1.8}
      />
      {label}
    </dt>
    <dd className="flex min-h-7.5 min-w-0 items-center gap-2">{children}</dd>
  </>
);

/** "→ [shield] Security · matched "CVE >= high"" under the lead's decision. */
const RoutedTo = ({ signal }: { signal: MockSignal }) => {
  const { routedRule, routedTo } = signal.decision;
  const specialist = routedTo ? orchestratorById(routedTo) : undefined;
  if (!specialist) {
    return null;
  }
  return (
    <p className="text-fg-2 mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
      <ArrowRightIcon
        aria-hidden="true"
        className="text-fg-4 size-3.5 shrink-0"
        strokeWidth={1.8}
      />
      <span className="sr-only">Handed off to</span>
      <Link
        className="text-foreground hover:bg-surface-2 -mx-1 inline-flex items-center gap-1.5 rounded-sm px-1 font-medium"
        params={{ orchestratorId: specialist.slug }}
        to="/orchestrators/$orchestratorId"
      >
        <OrchestratorAvatar orchestratorId={specialist.id} size={16} />
        {specialist.name}
      </Link>
      {routedRule ? (
        <span className="text-fg-3 text-xs">
          · matched &ldquo;{routedRule}&rdquo;
        </span>
      ) : null}
    </p>
  );
};

const RelatedThread = ({ signal }: { signal: MockSignal }) => {
  const { thread } = signal.decision;
  if (!thread) {
    return (
      <p className="text-fg-3 text-sm">
        No thread yet. Open one now to hand this to an agent.
      </p>
    );
  }
  return (
    <Link
      className="hover:bg-surface-2 hover:border-border-strong flex items-center gap-2.5 rounded-lg border px-3 py-2.5 transition-colors"
      params={{ threadId: thread.id }}
      to="/threads/$threadId"
    >
      <StatusIcon status="progress" />
      <span className="text-fg-3 shrink-0 font-mono text-[11px]">
        {thread.key}
      </span>
      <span className="min-w-0 flex-1 truncate text-base font-[450]">
        {thread.title}
      </span>
    </Link>
  );
};

const SignalActionBar = ({
  signal,
  onIgnore,
  onMute,
  onOpenThread,
}: SignalActions & { signal: MockSignal }) => {
  const { decision, id } = signal;
  const openThread = useCallback(() => onOpenThread(id), [id, onOpenThread]);
  const ignore = useCallback(() => onIgnore(id), [id, onIgnore]);
  const mute = useCallback(() => onMute(id), [id, onMute]);
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-t px-4 py-3">
      <Button
        disabled={decision.kind === "ignored"}
        onClick={ignore}
        size="sm"
        variant="ghost"
      >
        <EyeOffIcon />
        Ignore
      </Button>
      <Button onClick={mute} size="sm" variant="ghost">
        <BellOffIcon />
        Mute similar
      </Button>
      {decision.thread ? (
        <Button asChild className="ml-auto" size="sm" variant="secondary">
          <Link
            params={{ threadId: decision.thread.id }}
            to="/threads/$threadId"
          >
            Go to {decision.thread.key}
          </Link>
        </Button>
      ) : (
        <Button className="ml-auto" onClick={openThread} size="sm">
          <MessageSquarePlusIcon />
          Open thread now
        </Button>
      )}
    </div>
  );
};

const SignalBody = ({
  signal,
  ...actions
}: SignalActions & { signal: MockSignal }) => (
  <>
    <div className="flex h-[46px] shrink-0 items-center gap-2 border-b pr-2.5 pl-4">
      <SourceIcon size={20} source={signal.source} />
      <span className="text-fg-2 text-sm">{sourceLabel[signal.source]}</span>
      <span aria-hidden="true" className="text-fg-4 text-xs">
        /
      </span>
      <span className="text-fg-3 min-w-0 truncate font-mono text-[11px]">
        {signal.issueKey}
      </span>
      <SheetClose asChild>
        <Button
          aria-label="Close signal"
          className="ml-auto"
          size="icon-sm"
          variant="ghost"
        >
          <XIcon />
        </Button>
      </SheetClose>
    </div>

    <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-8 max-sm:px-4">
      <SheetTitle className="text-xl leading-[1.3] font-semibold tracking-[-0.018em] [overflow-wrap:anywhere]">
        {signal.title}
      </SheetTitle>
      <SheetDescription className="text-fg-2 mt-1 text-sm">
        {signal.subject}
      </SheetDescription>

      <dl className="mt-4 grid grid-cols-[112px_minmax(0,1fr)] gap-y-0.5 text-sm">
        <Property icon={GaugeIcon} label="Severity">
          <SeverityBadge severity={signal.severity} />
        </Property>
        <Property icon={ServerIcon} label="Environment">
          {signal.environment}
        </Property>
        <Property icon={FolderGit2Icon} label="Repository">
          <span className="truncate font-mono text-xs">{signal.repo}</span>
        </Property>
        <Property icon={LayersIcon} label="Events">
          <Sparkline values={signal.trend} />
          <span className="tabular-nums">{formatCount(signal.events)}</span>
          <span className="text-fg-3 truncate text-xs">
            · {signal.grouped} {signal.grouped === 1 ? "alert" : "alerts"}{" "}
            grouped
          </span>
        </Property>
        <Property icon={CalendarClockIcon} label="First seen">
          <span className="tabular-nums">{signal.firstSeen}</span>
        </Property>
        <Property icon={ClockIcon} label="Last seen">
          <span className="tabular-nums">{signal.lastSeen}</span>
        </Property>
      </dl>

      <SheetSection title="Triage">
        <div className="flex gap-2.5">
          <OrchestratorAvatar orchestratorId={LEAD_ID} size={22} />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 text-sm">
              <span className="font-semibold">Handoff</span>
              <TriageOutcome decision={signal.decision} />
            </p>
            <RoutedTo signal={signal} />
            <ol className="text-fg-2 marker:text-fg-4 mt-2 flex list-decimal flex-col gap-1.5 pl-4 text-sm leading-[1.55]">
              {signal.reasoning.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
        </div>
      </SheetSection>

      <SheetSection title="Related thread">
        <RelatedThread signal={signal} />
      </SheetSection>

      <SheetSection meta="webhook excerpt" title="Raw payload">
        <pre className="bg-sunken text-fg-2 overflow-x-auto rounded-lg border p-3 font-mono text-xs leading-[1.6] [overflow-wrap:anywhere] whitespace-pre-wrap">
          {signal.payload}
        </pre>
      </SheetSection>
    </div>

    <SignalActionBar signal={signal} {...actions} />
  </>
);

/** Right drawer (DESIGN.md 5.16) for one signal, driven by `?signal=`. */
export const SignalSheet = ({
  signalId,
  signals,
  onClose,
  ...actions
}: SignalActions & {
  onClose: () => void;
  signalId: string | undefined;
  signals: MockSignal[];
}) => {
  // Keep rendering the last signal while the sheet animates closed.
  const [shownId, setShownId] = useState(signalId);
  if (signalId && signalId !== shownId) {
    setShownId(signalId);
  }
  const signal = signals.find((item) => item.id === shownId);
  const open = Boolean(signalId) && signal !== undefined;
  const onOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        onClose();
      }
    },
    [onClose]
  );

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetContent
        className="ease-drawer shadow-pop w-full gap-0 p-0 outline-none data-[state=closed]:duration-200 data-[state=open]:duration-[340ms] max-sm:border-l-0 sm:w-[min(620px,100vw)] sm:max-w-none"
        overlayClassName="bg-transparent"
        showCloseButton={false}
      >
        {signal ? <SignalBody signal={signal} {...actions} /> : null}
      </SheetContent>
    </Sheet>
  );
};
