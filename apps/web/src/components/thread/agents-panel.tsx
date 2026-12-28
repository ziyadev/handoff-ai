import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  AtIcon,
  Cancel01Icon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { Fragment, useCallback, useEffect, useState } from "react";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import {
  ContinueInClaudeButton,
  RemoteBadge,
} from "#/components/sessions/remote-control.tsx";
import { SessionPowerButton } from "#/components/sessions/session-power.tsx";
import { WorkspaceInviteDialog } from "#/components/settings/workspace/workspace-invite-dialog.tsx";
import { PeekLink } from "#/components/team/peek/peek-link.tsx";
import { usePeekTarget } from "#/components/team/peek/use-peek-target.ts";
import {
  LiveStatus,
  liveOf,
  WorkerLiveLine,
} from "#/components/thread/live-activity.tsx";
import type { LinkActions } from "#/components/thread/thread-links.tsx";
import { LinkedList, RailLinks } from "#/components/thread/thread-links.tsx";
import type { PipTone } from "#/components/thread/thread-parts.tsx";
import {
  AvatarWithPip,
  agentDisplay,
  agentStateLabel,
  formatUsd,
  ParticipantAvatar,
  PipDot,
} from "#/components/thread/thread-parts.tsx";
import type { ResolvedLink } from "#/components/thread/use-thread-state.ts";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import {
  SheetClose,
  SheetDescription,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { RemoteControlTarget } from "#/lib/remote-control.ts";
import { isRemoteLive, REMOTE_LOCK_REASON } from "#/lib/remote-control.ts";
import type { SessionControl } from "#/lib/sessions.ts";
import type {
  AgentParticipant,
  AgentState,
  HumanParticipant,
} from "#/lib/thread-types.ts";
import type { Viewer } from "#/lib/viewer.ts";
import { isViewerId, useViewer } from "#/lib/viewer.ts";
import { useCan } from "#/lib/workspace.ts";

/** Toggles the panel (wide) or its sheet (narrow); shown in tooltips. */
export const PANEL_SHORTCUT = "]";

const SECOND_MS = 1000;
const MINUTE = 60;
const AGO = / ago$/u;

const stateOrder: Record<AgentState, number> = {
  "needs-you": 0,
  error: 1,
  working: 2,
  paused: 3,
  done: 4,
};

const byAttention = (a: AgentParticipant, b: AgentParticipant) =>
  stateOrder[a.status] - stateOrder[b.status];

/** One orchestrator and the workers it spun up in this thread. */
export interface AgentGroup {
  orchestrator: AgentParticipant;
  workers: AgentParticipant[];
}

/**
 * The thread's hierarchy: the lead's group first, then each specialist's
 * group by who needs attention. Workers sort by attention inside their group;
 * a worker whose orchestrator isn't in the thread falls back to the lead.
 */
export const groupAgents = (
  agents: AgentParticipant[]
): { groups: AgentGroup[]; lead: AgentParticipant | undefined } => {
  const lead = agents.find(
    (agent) => agent.kind === "orchestrator" && agent.isLead
  );
  const leadId = lead?.id;
  const specialists = agents
    .filter((agent) => agent.kind === "orchestrator" && agent !== lead)
    .sort(byAttention);
  const owners = new Set(specialists.map((agent) => agent.id));
  const workersOf = (ownerId: string | undefined) =>
    agents
      .filter(
        (agent) =>
          agent.kind === "worker" &&
          (owners.has(agent.orchestratorId)
            ? agent.orchestratorId === ownerId
            : ownerId === leadId)
      )
      .sort(byAttention);
  const groups: AgentGroup[] = [
    ...(lead ? [{ orchestrator: lead, workers: workersOf(leadId) }] : []),
    ...specialists.map((orchestrator) => ({
      orchestrator,
      workers: workersOf(orchestrator.id),
    })),
  ];
  return { groups, lead };
};

/** `groupAgents` flattened: each orchestrator followed by its workers. */
export const orderAgents = (agents: AgentParticipant[]) =>
  groupAgents(agents).groups.flatMap((group) => [
    group.orchestrator,
    ...group.workers,
  ]);

const formatElapsed = (seconds: number) => {
  if (seconds < MINUTE) {
    return `${seconds}s`;
  }
  const rest = String(seconds % MINUTE).padStart(2, "0");
  return `${Math.floor(seconds / MINUTE)}m ${rest}s`;
};

/** "6m ago" → "6m"; the column is narrow and always relative. */
const shortAge = (lastActive: string) => lastActive.replace(AGO, "");

/** A wall clock that ticks once a second, and when the panel mounted. */
interface Clock {
  mountedAt: number;
  now: number;
}

/** The current time, ticking once a second while `active`. */
const useClock = (active: boolean): Clock => {
  const [mountedAt] = useState(() => Date.now());
  const [now, setNow] = useState(mountedAt);
  useEffect(() => {
    if (!active) {
      return;
    }
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), SECOND_MS);
    return () => window.clearInterval(timer);
  }, [active]);
  return { mountedAt, now };
};

/**
 * Seconds this agent's current activity has been running, measured from its
 * own start time. Rows without one (mock data) count up from the panel mount.
 */
const activitySeconds = (agent: AgentParticipant, clock: Clock): number => {
  if (agent.activityStartedAt !== undefined) {
    return Math.max(
      0,
      Math.floor((clock.now - agent.activityStartedAt) / SECOND_MS)
    );
  }
  const base = agent.activityElapsed ?? 0;
  return Math.max(
    0,
    base + Math.floor((clock.now - clock.mountedAt) / SECOND_MS)
  );
};

/** Whether the agent shows an activity timer. */
const hasActivityTimer = (agent: AgentParticipant): boolean =>
  agent.status === "working" &&
  (agent.activityStartedAt !== undefined ||
    agent.activityElapsed !== undefined);

const Section = ({
  children,
  count,
  id,
  title,
}: {
  children: ReactNode;
  count: number;
  id: string;
  title: string;
}) => (
  <section aria-labelledby={id} className="pt-3">
    <h3
      className="text-fg-3 text-2xs flex h-6 items-center px-4 font-semibold tracking-[0.06em] uppercase"
      id={id}
    >
      {title}
      <span className="ml-auto font-medium tabular-nums">{count}</span>
    </h3>
    {children}
  </section>
);

const AgentTooltip = ({ agent }: { agent: AgentParticipant }) => {
  const meta = [
    agent.harness ?? "Orchestrator",
    agent.model,
    formatUsd(agent.cost),
  ].join(" · ");
  const vm = IS_DESKTOP ? undefined : agent.sandbox?.split(" · ")[0];
  return (
    <span className="flex max-w-[260px] flex-col gap-1 py-0.5 leading-[1.35]">
      <span>{agent.role}</span>
      <span className="opacity-70">
        {meta}
        {vm ? (
          <>
            {" · "}
            <span className="font-mono text-[12px] font-normal">{vm}</span>
          </>
        ) : null}
      </span>
    </span>
  );
};

/** Bottom-left 14px face of the person driving an agent's session. */
const DriverBadge = ({ viewer }: { viewer: Viewer }) => (
  <UserAvatar
    className="absolute -bottom-[3px] -left-[3px] shadow-[0_0_0_2px_var(--background)]"
    image={viewer.image}
    name={viewer.name}
    size={14}
    userId={viewer.id}
  />
);

/** Where a row sits in the agent tree; draws the indent guide and elbow. */
type TreeGuide = "middle" | "last";

interface AgentRowProps {
  agent: AgentParticipant;
  /** Orchestrator rows sit inside their group's `li`, so they render a `div`. */
  as?: "li" | "div";
  clock: Clock;
  /** Disclosure for the orchestrator's workers, shown after the name. */
  disclosure?: ReactNode;
  driving: boolean;
  /** Worker rows: indented under their orchestrator with a guide. */
  guide?: TreeGuide;
  /** One quiet line under the activity, e.g. "via Handoff · 2 workers". */
  meta?: string;
  onOpen: (agent: AgentParticipant) => void;
  /** Opens one of a worker's runs (session id). */
  onOpenRun?: (agent: AgentParticipant, sessionId: string) => void;
  onReply: (agent: AgentParticipant) => void;
  /** Start a worker's suspended session. */
  onResumeAgent?: (agentId: string) => Promise<boolean>;
  /** Pause a worker's live session (saves its workspace). */
  onSuspendAgent?: (agentId: string) => Promise<boolean>;
  /** A worker's runs, oldest first; listed when there are several. */
  runs?: WorkerRun[];
  selected: boolean;
  /** The orchestrator's workers are expanded below: run the guide down. */
  showGuideBelow?: boolean;
  viewer: Viewer;
}

// The guide runs down from the centre of the parent's 26px avatar (12px row
// padding + 13px, inside the 4px row margin) to each child's avatar centre.
const GUIDE_LINE = "pointer-events-none absolute left-[25px] w-px bg-border";

/** Child rows: a line down plus a rounded elbow; parents: a line below the avatar. */
const TreeLines = ({
  below,
  guide,
}: {
  below: boolean;
  guide: TreeGuide | undefined;
}) => (
  <>
    {guide === "middle" ? (
      <span aria-hidden="true" className={cn(GUIDE_LINE, "-top-px bottom-0")} />
    ) : null}
    {guide ? (
      <span
        aria-hidden="true"
        className="border-border pointer-events-none absolute -top-px left-[25px] h-[25px] w-[6px] rounded-bl-[5px] border-b border-l"
      />
    ) : null}
    {below ? (
      <span
        aria-hidden="true"
        className={cn(GUIDE_LINE, "top-[40px] bottom-0")}
      />
    ) : null}
  </>
);

/** "Needs you · Reply" or "Error" under an agent that wants attention. */
const AttentionLine = ({
  agent,
  onReply,
  suppressed,
}: {
  agent: AgentParticipant;
  onReply: (agent: AgentParticipant) => void;
  /** The row already shows a live step or a running session: no second state. */
  suppressed: boolean;
}) => {
  const reply = useCallback(() => onReply(agent), [agent, onReply]);
  const needsYou = agent.status === "needs-you";
  if (suppressed || (!needsYou && agent.status !== "error")) {
    return null;
  }
  return (
    <span className="col-start-2 mt-1.5 flex items-center gap-2">
      <Badge variant={needsYou ? "brand" : "red"}>
        {agentStateLabel[agent.status]}
      </Badge>
      {needsYou ? (
        <button
          className="text-fg-2 hover:text-foreground relative z-10 rounded-xs px-0.5 text-xs font-medium outline-none hover:underline hover:underline-offset-3 focus-visible:shadow-[0_0_0_2px_var(--ring)]"
          onClick={reply}
          type="button"
        >
          Reply
          <span className="sr-only"> to {agent.name}</span>
        </button>
      ) : null}
    </span>
  );
};

/** One run of a worker as the panel lists it. */
export interface WorkerRun {
  /** Pause a live run / start a suspended one; absent once it ended. */
  control?: SessionControl;
  /** "Claude Agent". */
  harness: string;
  /** Session id. */
  id: string;
  /** "Run 2". */
  label: string;
  /** "Sonnet 5.5" (short model name). */
  model: string;
  /** "Continue in Claude" state of this run. */
  remote?: RemoteControlTarget;
  state: { label: string; tone: PipTone };
}

const RunItem = ({
  agent,
  onOpenRun,
  run,
}: {
  agent: AgentParticipant;
  onOpenRun: (agent: AgentParticipant, sessionId: string) => void;
  run: WorkerRun;
}) => {
  const open = useCallback(
    () => onOpenRun(agent, run.id),
    [agent, onOpenRun, run.id]
  );
  const detail = `${run.harness} · ${run.model}`;
  return (
    <li className="min-w-0">
      <button
        className="text-fg-3 hover:text-foreground relative z-10 flex h-5 w-full min-w-0 items-center gap-1.5 rounded-xs text-left text-xs outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        onClick={open}
        type="button"
      >
        <PipDot tone={run.state.tone} />
        <span className="shrink-0">{run.label}</span>
        <span aria-hidden="true">·</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="min-w-0 truncate">{detail}</span>
          </TooltipTrigger>
          <TooltipContent>{detail}</TooltipContent>
        </Tooltip>
        <span aria-hidden="true">·</span>
        <span className="shrink-0">{run.state.label}</span>
        <span className="sr-only">, {detail}, open this run</span>
      </button>
    </li>
  );
};

/** "Run 1 · Cursor · Failed", newest last; each opens that run's session. */
const RunList = ({
  agent,
  onOpenRun,
  runs,
}: {
  agent: AgentParticipant;
  onOpenRun: (agent: AgentParticipant, sessionId: string) => void;
  runs: WorkerRun[];
}) => (
  <ol
    aria-label={`${agent.name}’s runs`}
    className="col-start-2 mt-1 flex min-w-0 flex-col"
  >
    {runs.map((run) => (
      <RunItem agent={agent} key={run.id} onOpenRun={onOpenRun} run={run} />
    ))}
  </ol>
);

/** "Claude Agent · Claude Sonnet 5.5" under a worker: what its current run uses. */
const workerMeta = (agent: AgentParticipant) =>
  agent.kind === "worker" && agent.harness
    ? `${agent.harness} · ${agent.model}`
    : undefined;

const HANDED_BACK = /^handed back/iu;
const STALE_THINKING = "Thinking";

/**
 * One consistent line per agent. Driving wins; a running worker never reads
 * "Handed back" (that is a transient note); an orchestrator that is not
 * working never reads a stale "Thinking".
 */
const activityFor = (
  agent: AgentParticipant,
  driving: boolean,
  viewer: Viewer,
  sessionRunning: boolean
) => {
  if (driving) {
    return `${viewer.firstName} is driving`;
  }
  const { activity } = agent;
  if (agent.kind === "worker" && sessionRunning) {
    return activity && !HANDED_BACK.test(activity) ? activity : "Running";
  }
  if (
    agent.kind === "orchestrator" &&
    activity === STALE_THINKING &&
    agent.status !== "working"
  ) {
    return agent.role;
  }
  return activity ?? agent.role;
};

/**
 * The state a row shows (pip, screen-reader hint). An orchestrator's live
 * step beats its coarse status; a worker's current session beats a stale
 * activity string.
 */
const rowDisplay = (
  agent: AgentParticipant,
  live: boolean,
  currentRun: WorkerRun | undefined
): { label: string; tone: PipTone } => {
  if (agent.kind === "orchestrator" && live) {
    return { label: agentStateLabel.working, tone: "working" };
  }
  return currentRun?.state ?? agentDisplay(agent);
};

/** Everything a row derives from its agent, so the pieces never contradict. */
const rowState = (
  agent: AgentParticipant,
  driving: boolean,
  viewer: Viewer,
  runs: WorkerRun[] | undefined
) => {
  const live = !driving && liveOf(agent) !== undefined;
  // A worker's current session is the truth about what it is doing now.
  const currentRun =
    agent.kind === "worker"
      ? (runs?.find((run) => run.id === agent.sessionId) ?? runs?.at(-1))
      : undefined;
  const sessionRunning = currentRun?.state.tone === "working";
  return {
    activity: activityFor(agent, driving, viewer, sessionRunning),
    control: currentRun?.control,
    remote: currentRun?.remote,
    runId: currentRun?.id,
    display: rowDisplay(agent, live, currentRun),
    live,
    needsYou: agent.status === "needs-you" && !live && !sessionRunning,
    sessionRunning,
  };
};

/**
 * The row's activity line: the orchestrator's live step, a running worker's
 * latest transcript action, else the static activity text.
 */
const ActivityLine = ({
  activity,
  agent,
  driving,
  sessionRunning,
}: {
  activity: string;
  agent: AgentParticipant;
  driving: boolean;
  sessionRunning: boolean;
}) => {
  const live = driving ? undefined : liveOf(agent);
  if (live) {
    return <LiveStatus live={live} />;
  }
  if (!driving && agent.kind === "worker" && agent.sessionId) {
    return agent.status === "working" || sessionRunning ? (
      <WorkerLiveLine fallback={activity} sessionId={agent.sessionId} />
    ) : (
      <span className="min-w-0 truncate">{activity}</span>
    );
  }
  return (
    <span
      className="animate-in fade-in-0 min-w-0 truncate duration-120"
      key={activity}
    >
      {activity}
    </span>
  );
};

/** Pause / Start icon on a worker row; hidden when there is nothing to toggle. */
const RowPower = ({
  agent,
  control,
  onResume,
  onSuspend,
  remote,
  runId,
}: {
  agent: AgentParticipant;
  runId: string | undefined;
  control: SessionControl | undefined;
  remote: RemoteControlTarget | undefined;
  onResume?: (agentId: string) => Promise<boolean>;
  onSuspend?: (agentId: string) => Promise<boolean>;
}) => {
  const toggle = useCallback(async () => {
    const run = control === "start" ? onResume : onSuspend;
    return (await run?.(agent.id)) ?? false;
  }, [agent.id, control, onResume, onSuspend]);
  if (agent.kind !== "worker") {
    return null;
  }
  const power =
    control && onSuspend ? (
      <SessionPowerButton
        control={control}
        disabledReason={
          isRemoteLive(remote?.remoteControl) ? REMOTE_LOCK_REASON : undefined
        }
        name={agent.name}
        onToggle={toggle}
      />
    ) : null;
  const continueButton = remote ? (
    <ContinueInClaudeButton
      name={agent.name}
      sessionId={runId ?? agent.sessionId}
      target={remote}
    />
  ) : null;
  if (!(power || continueButton)) {
    return null;
  }
  return (
    <span className="relative z-10 -my-0.5 -mr-1 flex shrink-0 items-center">
      {continueButton}
      {power}
    </span>
  );
};

/**
 * The row's avatar peeks the agent (its profile, editable in place) over the
 * thread; the rest of the row still opens its session.
 */
const AgentAvatarPeek = ({
  agent,
  children,
}: {
  agent: AgentParticipant;
  children: ReactNode;
}) => {
  const target = usePeekTarget(agent);
  if (!target) {
    return children;
  }
  return (
    <PeekLink
      aria-label={`About ${agent.name}`}
      className="relative z-[1] block rounded-full outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
      peek={target}
      title={`About ${agent.name}`}
    >
      {children}
    </PeekLink>
  );
};

const AgentRow = ({
  agent,
  as: Root = "li",
  disclosure,
  driving,
  clock,
  guide,
  meta,
  onOpen,
  onOpenRun,
  onReply,
  onResumeAgent,
  onSuspendAgent,
  runs,
  selected,
  showGuideBelow = false,
  viewer,
}: AgentRowProps) => {
  const open = useCallback(() => onOpen(agent), [agent, onOpen]);
  const hasSession = agent.kind === "worker";
  const {
    activity,
    control,
    display,
    live,
    needsYou,
    remote,
    runId,
    sessionRunning,
  } = rowState(agent, driving, viewer, runs);
  const timer =
    !driving && hasActivityTimer(agent)
      ? formatElapsed(activitySeconds(agent, clock))
      : null;
  const state = display.label;
  const srHint = `, ${driving ? activity : state}. ${hasSession ? "Open session" : "Show latest message"}`;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Root
          className={cn(
            "group/row hover:bg-surface-2 relative mx-1 grid min-h-[58px] grid-cols-[28px_minmax(0,1fr)] content-start gap-x-2.5 rounded-md py-2 pr-3 transition-colors hover:[--pip-ring:var(--surface-2)]",
            guide ? "pl-[34px]" : "pl-3",
            selected &&
              "bg-surface-2 hover:bg-surface-2 shadow-[inset_2px_0_0_var(--brand)] [--pip-ring:var(--surface-2)]",
            // Driving wins the fill so "you have the wheel" reads even while open.
            driving &&
              "bg-brand-soft hover:bg-brand-soft [--pip-ring:var(--background)]"
          )}
          data-selected={selected || undefined}
        >
          <TreeLines below={showGuideBelow} guide={guide} />
          {needsYou && !selected ? (
            <span
              aria-hidden="true"
              className="bg-brand absolute top-2.5 bottom-2.5 left-0 w-0.5 rounded-full"
            />
          ) : null}
          <span className="relative row-span-3 mt-[3px] self-start">
            <AgentAvatarPeek agent={agent}>
              <AvatarWithPip tone={display.tone}>
                <ParticipantAvatar participant={agent} showState size={26} />
              </AvatarWithPip>
            </AgentAvatarPeek>
            {driving ? <DriverBadge viewer={viewer} /> : null}
          </span>
          <span className="flex h-5 min-w-0 items-center gap-2">
            <button
              className="min-w-0 truncate text-left text-base font-[450] outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:shadow-[inset_0_0_0_2px_var(--ring)]"
              onClick={open}
              type="button"
            >
              {agent.name}
              <span className="sr-only">{srHint}</span>
            </button>
            <span className="text-fg-3 min-w-0 shrink truncate font-mono text-[12px]">
              @{agent.handle}
            </span>
            {disclosure}
            <RemoteBadge remote={remote?.remoteControl} />
            <span
              className={cn(
                "text-fg-3 ml-auto shrink-0 text-xs tabular-nums",
                hasSession &&
                  "group-focus-within/row:hidden group-hover/row:hidden"
              )}
            >
              {shortAge(agent.lastActive)}
            </span>
            {hasSession ? (
              <Icon
                aria-hidden="true"
                className="text-fg-3 ml-auto hidden size-3.5 shrink-0 group-focus-within/row:block group-hover/row:block"
                icon={ArrowRight01Icon}
              />
            ) : null}
            <RowPower
              agent={agent}
              control={control}
              onResume={onResumeAgent}
              onSuspend={onSuspendAgent}
              remote={remote}
              runId={runId}
            />
          </span>
          <span
            className={cn(
              "flex min-w-0 items-center gap-1 text-xs",
              driving ? "text-brand font-medium" : "text-fg-2"
            )}
          >
            <ActivityLine
              activity={activity}
              agent={agent}
              driving={driving}
              sessionRunning={sessionRunning}
            />
            {timer ? (
              <span className="text-fg-3 shrink-0 tabular-nums">· {timer}</span>
            ) : null}
          </span>
          {meta ? (
            <span className="text-fg-3 mt-0.5 min-w-0 truncate text-xs tabular-nums">
              {meta}
            </span>
          ) : null}
          <AttentionLine
            agent={agent}
            onReply={onReply}
            suppressed={live || display.tone === "working"}
          />
          {runs && runs.length > 1 && onOpenRun ? (
            <RunList agent={agent} onOpenRun={onOpenRun} runs={runs} />
          ) : null}
        </Root>
      </TooltipTrigger>
      <TooltipContent side="left" sideOffset={8}>
        <AgentTooltip agent={agent} />
      </TooltipContent>
    </Tooltip>
  );
};

const MAX_STACKED = 3;

const countLabel = (count: number, noun: string) =>
  `${count} ${count === 1 ? noun : `${noun}s`}`;

/**
 * "▾ 2" after an orchestrator's name; collapsed, it shows the workers'
 * faces instead so the group still says who is inside.
 */
const WorkersDisclosure = ({
  name,
  open,
  workers,
}: {
  name: string;
  open: boolean;
  workers: AgentParticipant[];
}) => (
  <CollapsibleTrigger asChild>
    <button
      aria-label={`${open ? "Hide" : "Show"} ${name}’s ${countLabel(workers.length, "worker")}`}
      className="text-fg-3 hover:text-foreground hover:bg-surface-3 relative z-10 -my-0.5 inline-flex h-5 shrink-0 items-center gap-1 rounded-sm pr-1 pl-0.5 text-xs tabular-nums outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
      type="button"
    >
      <Icon
        aria-hidden="true"
        className={cn(
          "size-3 transition-transform duration-140",
          !open && "-rotate-90"
        )}
        icon={ArrowDown01Icon}
      />
      {open ? (
        workers.length
      ) : (
        <span className="flex items-center gap-0.5">
          {workers.slice(0, MAX_STACKED).map((worker) => (
            <ParticipantAvatar key={worker.id} participant={worker} size={14} />
          ))}
        </span>
      )}
    </button>
  </CollapsibleTrigger>
);

/** "via Handoff · 2 workers · $0.41 total" under a specialist. */
const specialistMeta = (
  group: AgentGroup,
  leadName: string | undefined
): string => {
  const total = group.workers.reduce(
    (sum, worker) => sum + worker.cost,
    group.orchestrator.cost
  );
  return [
    `via ${leadName ?? "Handoff"}`,
    countLabel(group.workers.length, "worker"),
    `${formatUsd(total)} total`,
  ].join(" · ");
};

interface AgentGroupItemProps
  extends Omit<
    AgentRowProps,
    | "agent"
    | "as"
    | "disclosure"
    | "driving"
    | "guide"
    | "meta"
    | "runs"
    | "selected"
    | "showGuideBelow"
  > {
  drivingId: string | null;
  group: AgentGroup;
  leadName: string | undefined;
  onOpenChange: (orchestratorId: string, open: boolean) => void;
  open: boolean;
  runsFor?: (agentId: string) => WorkerRun[];
  selectedId: string | undefined;
}

/** One orchestrator and its workers, as a collapsible branch of the tree. */
const AgentGroupItem = ({
  drivingId,
  group,
  leadName,
  onOpenChange,
  open,
  runsFor,
  selectedId,
  ...row
}: AgentGroupItemProps) => {
  const { orchestrator, workers } = group;
  const toggle = useCallback(
    (next: boolean) => onOpenChange(orchestrator.id, next),
    [onOpenChange, orchestrator.id]
  );
  const hasWorkers = workers.length > 0;
  const lead = orchestrator.isLead === true;
  return (
    <Collapsible asChild onOpenChange={toggle} open={open}>
      <li>
        <AgentRow
          {...row}
          agent={orchestrator}
          as="div"
          disclosure={
            hasWorkers ? (
              <WorkersDisclosure
                name={orchestrator.name}
                open={open}
                workers={workers}
              />
            ) : null
          }
          driving={drivingId === orchestrator.id}
          meta={lead ? undefined : specialistMeta(group, leadName)}
          selected={selectedId === orchestrator.id}
          showGuideBelow={hasWorkers && open}
        />
        {hasWorkers ? (
          <CollapsibleContent asChild forceMount>
            <Collapse open={open}>
              <ul
                aria-label={`${orchestrator.name}’s workers`}
                className="flex flex-col gap-px pt-px"
              >
                {workers.map((worker, index) => (
                  <AgentRow
                    {...row}
                    agent={worker}
                    driving={drivingId === worker.id}
                    guide={index === workers.length - 1 ? "last" : "middle"}
                    key={worker.id}
                    meta={workerMeta(worker)}
                    runs={runsFor?.(worker.id)}
                    selected={selectedId === worker.id}
                  />
                ))}
              </ul>
            </Collapse>
          </CollapsibleContent>
        ) : null}
      </li>
    </Collapsible>
  );
};

const PersonRow = ({
  onMention,
  person,
}: {
  onMention: (handle: string) => void;
  person: HumanParticipant;
}) => {
  const isYou = isViewerId(person.id);
  const mention = useCallback(
    () => onMention(person.handle),
    [onMention, person.handle]
  );
  return (
    <li className="group/person hover:bg-surface-2 mx-1 flex h-8 items-center gap-2 rounded-md px-3 transition-colors">
      <UserAvatar
        color={person.color}
        image={person.image}
        name={person.name}
        presence={isYou ? "online" : (person.presence ?? "offline")}
        ringClassName="ring-background group-hover/person:ring-surface-2"
        size={20}
      />
      <span className="min-w-0 truncate text-base font-[450]">
        {person.name}
        {isYou ? <span className="text-fg-3 font-normal"> · you</span> : null}
      </span>
      <span className="text-fg-3 shrink-0 text-xs">@{person.handle}</span>
      {isYou ? null : (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={`Mention ${person.name}`}
              className="ml-auto opacity-0 group-hover/person:opacity-100 focus-visible:opacity-100"
              onClick={mention}
              size="icon-xs"
              variant="ghost"
            >
              <Icon icon={AtIcon} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Mention</TooltipContent>
        </Tooltip>
      )}
    </li>
  );
};

export interface AgentsPanelProps extends LinkActions {
  agents: AgentParticipant[];
  drivingId: string | null;
  /** Alerts, PRs, tickets and releases attached to the thread. */
  links: ResolvedLink[];
  /** Insert `@handle ` into the thread composer. */
  onMention: (handle: string) => void;
  /** Workers open their session; the orchestrator reveals its latest message. */
  onOpenAgent: (agent: AgentParticipant) => void;
  /** Opens one run (session id) of a worker. */
  onOpenRun?: (agent: AgentParticipant, sessionId: string) => void;
  onReply: (agent: AgentParticipant) => void;
  onResumeAgent?: (agentId: string) => Promise<boolean>;
  onSuspendAgent?: (agentId: string) => Promise<boolean>;
  people: HumanParticipant[];
  /** A worker's runs, oldest first. */
  runsFor?: (agentId: string) => WorkerRun[];
  /** Agent whose session sheet is open. */
  selectedId: string | undefined;
}

interface PanelHeaderProps {
  cost: number;
  /** Aside only: collapse to the rail. */
  onCollapse?: () => void;
  variant: "aside" | "sheet";
}

const PanelHeader = ({ cost, onCollapse, variant }: PanelHeaderProps) => {
  const title = "In this task";
  return (
    <div className="flex h-(--topbar-h) shrink-0 items-center gap-2 border-b pr-2 pl-4">
      {variant === "sheet" ? (
        <>
          <SheetTitle className="text-sm font-medium">{title}</SheetTitle>
          <SheetDescription className="sr-only">
            Agents, people and links in this task
          </SheetDescription>
        </>
      ) : (
        <h2 className="text-sm font-medium">{title}</h2>
      )}
      <span className="text-fg-3 ml-auto text-xs tabular-nums">
        <span className="sr-only">Task cost </span>
        {formatUsd(cost)}
      </span>
      {variant === "sheet" ? (
        <SheetClose asChild>
          <Button aria-label="Close panel" size="icon-sm" variant="ghost">
            <Icon icon={Cancel01Icon} />
          </Button>
        </SheetClose>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label="Collapse panel"
              onClick={onCollapse}
              size="icon-sm"
              variant="ghost"
            >
              <Icon icon={PanelRightCloseIcon} />
            </Button>
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-1.5">
            Collapse panel <Kbd>{PANEL_SHORTCUT}</Kbd>
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
};

/** Right column: who is in the thread and what each agent is doing right now. */
export const AgentsPanel = ({
  agents,
  drivingId,
  links,
  onAddLink,
  onCollapse,
  onMention,
  onOpenAgent,
  onOpenRun,
  onReply,
  onRestoreLink,
  onResumeAgent,
  onSuspendAgent,
  onUnlink,
  people,
  runsFor,
  selectedId,
  variant,
}: AgentsPanelProps & Omit<PanelHeaderProps, "cost">) => {
  const viewer = useViewer();
  // The desktop app has one person at this computer: no People or Invite.
  const canInvite = useCan("member:invite") && !IS_DESKTOP;
  const [inviteOpen, setInviteOpen] = useState(false);
  const openInvite = useCallback(() => setInviteOpen(true), []);
  const { groups, lead } = groupAgents(agents);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const setGroupOpen = useCallback(
    (orchestratorId: string, open: boolean) =>
      setCollapsed((current) => ({ ...current, [orchestratorId]: !open })),
    []
  );
  const cost = agents.reduce((sum, agent) => sum + agent.cost, 0);
  const clock = useClock(agents.some(hasActivityTimer));
  // The viewer first, then everyone else in roster order.
  const sortedPeople = [
    ...people.filter((person) => isViewerId(person.id)),
    ...people.filter((person) => !isViewerId(person.id)),
  ];

  return (
    <div className="flex h-full min-h-0 min-w-[240px] flex-col">
      <PanelHeader cost={cost} onCollapse={onCollapse} variant={variant} />
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        <Section count={agents.length} id={`${variant}-agents`} title="Agents">
          {groups.length === 0 ? (
            <p className="text-fg-3 px-4 py-2 text-sm">
              No agents yet. @mention Handoff to start.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {groups.map((group) => (
                <AgentGroupItem
                  clock={clock}
                  drivingId={drivingId}
                  group={group}
                  key={group.orchestrator.id}
                  leadName={lead?.name}
                  onOpen={onOpenAgent}
                  onOpenChange={setGroupOpen}
                  onOpenRun={onOpenRun}
                  onReply={onReply}
                  onResumeAgent={onResumeAgent}
                  onSuspendAgent={onSuspendAgent}
                  open={!collapsed[group.orchestrator.id]}
                  runsFor={runsFor}
                  selectedId={selectedId}
                  viewer={viewer}
                />
              ))}
            </ul>
          )}
        </Section>
        <Section count={links.length} id={`${variant}-linked`} title="Linked">
          <LinkedList
            links={links}
            onAddLink={onAddLink}
            onRestoreLink={onRestoreLink}
            onUnlink={onUnlink}
          />
        </Section>
        {IS_DESKTOP ? null : (
          <Section
            count={people.length}
            id={`${variant}-people`}
            title="People"
          >
            <ul className="flex flex-col gap-px">
              {sortedPeople.map((person) => (
                <PersonRow
                  key={person.id}
                  onMention={onMention}
                  person={person}
                />
              ))}
              {canInvite ? (
                <li className="mx-1">
                  <Button
                    className="text-fg-3 h-8 w-full justify-start gap-2 px-3 font-normal"
                    onClick={openInvite}
                    variant="ghost"
                  >
                    <span className="grid size-5 place-items-center">
                      <Icon icon={UserAdd01Icon} />
                    </span>
                    Invite
                  </Button>
                </li>
              ) : null}
            </ul>
          </Section>
        )}
      </div>
      {canInvite ? (
        <WorkspaceInviteDialog onOpenChange={setInviteOpen} open={inviteOpen} />
      ) : null}
    </div>
  );
};

interface AgentsRailProps
  extends Pick<
    AgentsPanelProps,
    "agents" | "drivingId" | "links" | "onMention" | "onOpenAgent" | "people"
  > {
  onExpand: () => void;
}

const RailAgent = ({
  agent,
  driving,
  onOpen,
  viewer,
}: {
  agent: AgentParticipant;
  driving: boolean;
  onOpen: (agent: AgentParticipant) => void;
  viewer: Viewer;
}) => {
  const open = useCallback(() => onOpen(agent), [agent, onOpen]);
  const live = !driving && liveOf(agent) !== undefined;
  const display = live
    ? { label: agentStateLabel.working, tone: "working" as const }
    : agentDisplay(agent);
  const state = driving ? `${viewer.firstName} is driving` : display.label;
  return (
    <li>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            aria-label={`${agent.name}, ${state}`}
            className="hover:bg-surface-2 relative grid size-9 place-items-center rounded-md outline-none hover:[--pip-ring:var(--surface-2)] focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
            onClick={open}
            type="button"
          >
            <span className="relative">
              <AvatarWithPip tone={display.tone}>
                <ParticipantAvatar participant={agent} showState size={26} />
              </AvatarWithPip>
              {driving ? <DriverBadge viewer={viewer} /> : null}
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent side="left" sideOffset={8}>
          {agent.name} · {state}
        </TooltipContent>
      </Tooltip>
    </li>
  );
};

const RailPerson = ({
  onMention,
  person,
}: {
  onMention: (handle: string) => void;
  person: HumanParticipant;
}) => {
  const isYou = isViewerId(person.id);
  const mention = useCallback(
    () => onMention(person.handle),
    [onMention, person.handle]
  );
  const avatar = (
    <UserAvatar
      color={person.color}
      image={person.image}
      name={person.name}
      presence={isYou ? "online" : (person.presence ?? "offline")}
      size={20}
    />
  );
  return (
    <li>
      <Tooltip>
        <TooltipTrigger asChild>
          {isYou ? (
            <span className="grid size-9 place-items-center">{avatar}</span>
          ) : (
            <button
              aria-label={`Mention ${person.name}`}
              className="hover:bg-surface-2 grid size-9 place-items-center rounded-md outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
              onClick={mention}
              type="button"
            >
              {avatar}
            </button>
          )}
        </TooltipTrigger>
        <TooltipContent side="left" sideOffset={8}>
          {person.name}
          {isYou ? " · you" : ` · @${person.handle}`}
        </TooltipContent>
      </Tooltip>
    </li>
  );
};

/** 58px collapsed panel: agent faces with status pips, then people. */
export const AgentsRail = ({
  agents,
  drivingId,
  links,
  onExpand,
  onMention,
  onOpenAgent,
  people,
}: AgentsRailProps) => {
  const viewer = useViewer();
  return (
    <div className="flex h-full min-h-0 flex-col items-center">
      <div className="flex h-(--topbar-h) w-full shrink-0 items-center justify-center border-b">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label="Expand panel"
              onClick={onExpand}
              size="icon-sm"
              variant="ghost"
            >
              <Icon icon={PanelRightOpenIcon} />
            </Button>
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-1.5" side="left">
            Expand panel <Kbd>{PANEL_SHORTCUT}</Kbd>
          </TooltipContent>
        </Tooltip>
      </div>
      <div className="flex min-h-0 flex-1 [scrollbar-width:none] flex-col items-center gap-2 overflow-y-auto py-2">
        <ul aria-label="Agents" className="flex flex-col items-center gap-0.5">
          {groupAgents(agents).groups.map((group, index) => (
            <Fragment key={group.orchestrator.id}>
              {index > 0 ? (
                <li
                  aria-hidden="true"
                  className="bg-divider my-1 h-px w-4 shrink-0"
                />
              ) : null}
              {[group.orchestrator, ...group.workers].map((agent) => (
                <RailAgent
                  agent={agent}
                  driving={drivingId === agent.id}
                  key={agent.id}
                  onOpen={onOpenAgent}
                  viewer={viewer}
                />
              ))}
            </Fragment>
          ))}
        </ul>
        <span aria-hidden="true" className="bg-divider h-px w-6 shrink-0" />
        {links.length > 0 ? (
          <>
            <RailLinks links={links} />
            <span aria-hidden="true" className="bg-divider h-px w-6 shrink-0" />
          </>
        ) : null}
        <ul aria-label="People" className="flex flex-col items-center gap-0.5">
          {people.map((person) => (
            <RailPerson key={person.id} onMention={onMention} person={person} />
          ))}
        </ul>
      </div>
    </div>
  );
};
