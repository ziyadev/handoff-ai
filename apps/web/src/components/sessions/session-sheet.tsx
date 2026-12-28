import {
  AlertCircleIcon,
  ArrowExpand01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  ComputerPhoneSyncIcon,
  ComputerTerminal01Icon,
  FolderOpenIcon,
  MessageMultiple01Icon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
  StopIcon,
} from "@hugeicons/core-free-icons";
import { Link, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import { WorkerAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  ContinueInClaudeButton,
  RemoteBadge,
  RemoteControlPanel,
  useContinueInClaude,
} from "#/components/sessions/remote-control.tsx";
import { RemoteLockedFooter } from "#/components/sessions/session-drive.tsx";
import {
  driverFirstName,
  isSelfDriver,
} from "#/components/sessions/session-parts.tsx";
import {
  HistoryExpiryNote,
  SessionPowerButton,
  SuspendedNote,
  usePowerToggle,
} from "#/components/sessions/session-power.tsx";
import {
  queuedNoteFor,
  SessionComposer,
  useSessionQueue,
} from "#/components/sessions/session-queue.tsx";
import { SessionTranscript } from "#/components/sessions/session-transcript.tsx";
import type {
  SessionRunOption,
  SessionSheetActions,
  SessionSheetData,
} from "#/components/sessions/session-types.ts";
import { Disclosure } from "#/components/thread/disclosure.tsx";
import { PanelResizeHandle } from "#/components/thread/panel-resize-handle.tsx";
import {
  AvatarWithPip,
  formatUsd,
  PipDot,
  pipBadgeVariant,
} from "#/components/thread/thread-parts.tsx";
import { briefSummary } from "#/components/thread/timeline-cards.tsx";
import { usePanelWidth } from "#/components/thread/use-panel-width.ts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#/components/ui/alert-dialog.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { useAskOrRun } from "#/lib/confirm-delete.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { useOpenFolder } from "#/lib/open-folder.ts";
import {
  BUSY_REASON,
  canOfferRemoteControl,
  isRemoteLive,
  REMOTE_LOCK_REASON,
} from "#/lib/remote-control.ts";

// One session drawer (DESIGN.md 5.16) for the thread page and /sessions. Each
// page adapts its own data into `SessionSheetData` (session-types.ts), so the
// sheet never knows which mock it came from.

const SHEET_MIN = 420;
const SHEET_DEFAULT = 620;
const SHEET_MAX_RATIO = 0.8;

const SessionAvatar = ({
  session,
  size,
}: {
  session: SessionSheetData;
  size: number;
}) =>
  session.harness ? (
    <WorkerAvatar name={session.agent} roleLabel={session.role} size={size} />
  ) : (
    <OrchestratorAvatar isLead size={size} />
  );

/**
 * What the agent was asked to do, in a line (the brief's opening), with the
 * full instructions a click away.
 */
const AskedTo = ({ task }: { task: string }) => (
  <div className="shrink-0 border-b px-6 py-3 max-sm:px-4">
    <p className="text-sm leading-[1.55] [overflow-wrap:anywhere]">
      <span className="text-fg-3">Asked to: </span>
      {briefSummary(undefined, task)}
    </p>
    <Disclosure
      className="mt-1"
      closeLabel="Hide full instructions"
      openLabel="Show full instructions"
    >
      <p className="bg-sunken text-fg-2 max-h-80 overflow-y-auto rounded-lg border px-3 py-2 text-sm leading-[1.55] [overflow-wrap:anywhere] whitespace-pre-line">
        {task}
      </p>
    </Disclosure>
  </div>
);

const SessionDetails = ({ session }: { session: SessionSheetData }) => {
  const { sandbox } = session;
  const facts: {
    href?: string;
    label: string;
    mono?: boolean;
    value: string | undefined;
  }[] = [
    { label: "Model", value: session.model },
    { label: IS_DESKTOP ? "Folder" : "Repo", value: session.repo, mono: true },
    { label: "Branch", value: session.branch, mono: true },
    {
      label: "Pull request",
      value: session.pr ? `#${session.pr.number}` : undefined,
      href: session.pr?.url,
    },
    // The desktop app runs agents on this computer: no VM or region.
    ...(IS_DESKTOP
      ? []
      : [
          { label: "VM", value: sandbox?.vm, mono: true },
          { label: "Region", value: sandbox?.region },
        ]),
  ];
  const shown = facts.filter((fact) => fact.value);
  const summary = [session.branch, session.pr ? `#${session.pr.number}` : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <Collapsible className="shrink-0 border-b">
      <CollapsibleTrigger className="group/sandbox text-fg-2 hover:text-foreground flex h-9 w-full items-center gap-1.5 px-6 text-xs font-medium outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)] max-sm:px-4">
        <Icon
          aria-hidden="true"
          className="text-fg-3 size-3.5 transition-transform duration-200 group-data-[state=open]/sandbox:rotate-90"
          icon={ArrowRight01Icon}
        />
        Details
        <span className="text-fg-3 ml-auto truncate font-mono text-[12px] font-normal">
          {summary}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <dl className="grid grid-cols-3 gap-x-4 gap-y-2.5 px-6 pt-0.5 pb-3.5 pl-11 text-xs max-sm:grid-cols-2 max-sm:px-4 max-sm:pl-9">
          {shown.map((fact) => (
            <div className="min-w-0" key={fact.label}>
              <dt className="text-fg-3">{fact.label}</dt>
              <dd
                className={
                  fact.mono
                    ? "truncate font-mono text-[12px] leading-[18px]"
                    : "truncate leading-[18px] tabular-nums"
                }
              >
                {fact.href ? (
                  <a
                    className="text-brand underline-offset-3 hover:underline"
                    href={fact.href}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    {fact.value}
                  </a>
                ) : (
                  fact.value
                )}
              </dd>
            </div>
          ))}
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
};

const SessionMenu = ({
  onPowerToggle,
  onStop,
  session,
}: {
  onPowerToggle: () => Promise<boolean>;
  onStop: () => void;
  session: SessionSheetData;
}) => {
  const power = usePowerToggle(onPowerToggle);
  const { control, remote } = session;
  const continueInClaude = useContinueInClaude(session.sessionId);
  const canContinue =
    remote !== undefined &&
    canOfferRemoteControl(remote) &&
    !isRemoteLive(remote.remoteControl);
  const remoteLocked = isRemoteLive(remote?.remoteControl);
  const [confirming, setConfirming] = useState(false);
  const ask = useCallback(() => setConfirming(true), []);
  const askToStop = useAskOrRun(ask, onStop);
  const canStop = session.harness !== undefined && !session.ended;
  const { open: openLocal, pending: opening } = useOpenFolder();
  // Desktop app: the session's local folder, shown in the file manager.
  const localRepo =
    IS_DESKTOP && session.repo?.startsWith("local/") ? session.repo : undefined;
  const openFolder = useCallback(async () => {
    if (localRepo) {
      await openLocal(localRepo);
    }
  }, [localRepo, openLocal]);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button aria-label="More actions" size="icon-sm" variant="ghost">
            <Icon icon={MoreHorizontalIcon} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[220px]">
          {session.thread ? (
            <>
              <DropdownMenuItem asChild>
                <Link
                  params={{ threadId: session.thread.id }}
                  to="/threads/$threadId"
                >
                  <Icon icon={MessageMultiple01Icon} />
                  Open task
                  <span className="text-fg-3 ml-auto font-mono text-[12px]">
                    {session.thread.key}
                  </span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          {localRepo ? (
            <DropdownMenuItem disabled={opening} onSelect={openFolder}>
              <Icon icon={FolderOpenIcon} />
              Open folder
            </DropdownMenuItem>
          ) : null}
          {canContinue ? (
            <DropdownMenuItem
              disabled={remote.running || continueInClaude.pending}
              onSelect={continueInClaude.start}
              title={remote.running ? BUSY_REASON : undefined}
            >
              <Icon icon={ComputerPhoneSyncIcon} />
              Continue in Claude
            </DropdownMenuItem>
          ) : null}
          {control ? (
            <DropdownMenuItem
              disabled={power.pending || remoteLocked}
              onSelect={power.toggle}
              title={remoteLocked ? REMOTE_LOCK_REASON : undefined}
            >
              {control === "pause" ? (
                <Icon icon={PauseIcon} />
              ) : (
                <Icon icon={PlayIcon} />
              )}
              {control === "pause" ? "Pause session" : "Start worker"}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            disabled={!canStop}
            onSelect={askToStop}
            variant="destructive"
          >
            <Icon icon={StopIcon} />
            Stop session
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {continueInClaude.dialog}
      <AlertDialog onOpenChange={setConfirming} open={confirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop {session.agent}'s session?</AlertDialogTitle>
            <AlertDialogDescription>
              {IS_DESKTOP
                ? "The agent stops mid-task on this computer. Its branch and transcript stay. This can't be undone."
                : "The agent stops mid-task and its sandbox shuts down. Its transcript stays in the task. This can't be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={onStop}>Stop session</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

/** ⌘⇧E (Ctrl+Shift+E): from the peek sheet to the full workspace. */
export const OPEN_WORKSPACE_KEYS = ["⌘", "⇧", "E"];

const isOpenWorkspaceChord = (event: KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) &&
  event.shiftKey &&
  !event.altKey &&
  event.key.toLowerCase() === "e";

const OpenWorkspaceButton = ({ sessionId }: { sessionId: string }) => {
  const navigate = useNavigate();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isOpenWorkspaceChord(event)) {
        return;
      }
      event.preventDefault();
      navigate({ to: "/sessions/$sessionId", params: { sessionId } });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, sessionId]);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button asChild size="icon-sm" variant="ghost">
          <Link params={{ sessionId }} to="/sessions/$sessionId">
            <Icon icon={ArrowExpand01Icon} />
            <span className="sr-only">Open full page</span>
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <span className="flex items-center gap-1.5">
          Open full page
          <span className="flex gap-0.5">
            {OPEN_WORKSPACE_KEYS.map((key) => (
              <Kbd key={key}>{key}</Kbd>
            ))}
          </span>
        </span>
      </TooltipContent>
    </Tooltip>
  );
};

const SessionHeader = ({
  onPowerToggle,
  onStop,
  session,
}: {
  onPowerToggle: () => Promise<boolean>;
  onStop: () => void;
  session: SessionSheetData;
}) => {
  // Plain words: the agent's role, its branch in a git folder, and the cost
  // once there is one. The AI app and model are under Details.
  const meta = [
    session.role,
    session.branch,
    session.cost > 0 ? formatUsd(session.cost) : undefined,
  ].filter((part): part is string => Boolean(part));
  return (
    <div className="flex min-h-[58px] shrink-0 items-center gap-3 border-b py-2.5 pr-2.5 pl-6 max-sm:pl-4">
      <AvatarWithPip label={session.state.label} tone={session.state.tone}>
        <SessionAvatar session={session} size={26} />
      </AvatarWithPip>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <SheetTitle className="truncate text-base font-semibold">
            {session.agent}
            <span className="sr-only"> session</span>
          </SheetTitle>
          <Badge
            className="ml-0.5"
            variant={pipBadgeVariant[session.state.tone]}
          >
            {session.state.label}
          </Badge>
          <RemoteBadge remote={session.remote?.remoteControl} />
        </div>
        <SheetDescription className="text-fg-3 mt-px text-xs [overflow-wrap:anywhere]">
          {meta.map((part, index) => (
            <span key={part}>
              {index > 0 ? " · " : null}
              <span
                className={
                  part === session.branch
                    ? "font-mono text-[12px]"
                    : "tabular-nums"
                }
              >
                {part}
              </span>
            </span>
          ))}
        </SheetDescription>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {session.sessionId ? (
          <OpenWorkspaceButton sessionId={session.sessionId} />
        ) : null}
        {session.remote ? (
          <ContinueInClaudeButton
            name={session.agent}
            sessionId={session.sessionId}
            target={session.remote}
          />
        ) : null}
        {session.control ? (
          <SessionPowerButton
            control={session.control}
            disabledReason={
              isRemoteLive(session.remote?.remoteControl)
                ? REMOTE_LOCK_REASON
                : undefined
            }
            name={session.agent}
            onToggle={onPowerToggle}
          />
        ) : null}
        <SessionMenu
          onPowerToggle={onPowerToggle}
          onStop={onStop}
          session={session}
        />
        <SheetClose asChild>
          <Button aria-label="Close session" size="icon-sm" variant="ghost">
            <Icon icon={Cancel01Icon} />
          </Button>
        </SheetClose>
      </div>
    </div>
  );
};

/** What the transcript shows before the first item arrives. */
export const TranscriptEmpty = ({ session }: { session: SessionSheetData }) => {
  let title = "Nothing here yet";
  let description = "The transcript fills in as the agent works.";
  if (!session.sessionId) {
    title = "No session";
    description =
      "This agent runs inside Handoff. Its messages are in the task.";
  } else if (session.ended) {
    description = "The session ended before the agent wrote anything.";
  } else if (session.live) {
    title = "Starting up";
    description = IS_DESKTOP
      ? "The agent is starting on this computer. Steps show up here as they run."
      : "The sandbox is getting ready. Steps show up here as they run.";
  }
  return (
    <EmptyState
      description={description}
      icon={ComputerTerminal01Icon}
      title={title}
    />
  );
};

/** "Run 1 · Cursor · Failed | Run 2 · Claude Agent · Sonnet 5.5 · Running" (DESIGN.md 5.3). */
const RunSwitcher = ({
  onSelectRun,
  runs,
}: {
  onSelectRun: (sessionId: string) => void;
  runs: SessionRunOption[];
}) => {
  const selected = runs.find((run) => run.selected)?.id ?? "";
  const select = useCallback(
    (value: string) => {
      if (value) {
        onSelectRun(value);
      }
    },
    [onSelectRun]
  );
  return (
    <div className="flex shrink-0 items-center gap-2 border-b px-6 py-2 max-sm:px-4">
      <ToggleGroup
        aria-label="Runs"
        className="max-w-full flex-wrap"
        onValueChange={select}
        type="single"
        value={selected}
      >
        {runs.map((run) => (
          <ToggleGroupItem
            aria-label={`${run.label}, ${run.detail}, ${run.state.label}`}
            className="max-w-full shrink"
            key={run.id}
            value={run.id}
          >
            <PipDot tone={run.state.tone} />
            <span className="shrink-0">{run.label}</span>
            <span
              className="text-fg-3 min-w-0 truncate font-normal"
              title={run.detail}
            >
              {run.detail}
            </span>
            <span className="text-fg-3 shrink-0 font-normal">
              · {run.state.label}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
};

/** The run's error in one sentence; the CLI's raw output folds out below. */
const RunError = ({
  detail,
  error,
}: {
  detail: string | undefined;
  error: string;
}) => (
  <Collapsible className="shrink-0 border-b bg-[color-mix(in_srgb,var(--red)_10%,transparent)]">
    <div
      className="text-fg-2 flex gap-2 px-6 py-2.5 text-sm max-sm:px-4"
      role="alert"
    >
      <Icon
        aria-hidden="true"
        className="text-red mt-0.5 size-3.5 shrink-0"
        icon={AlertCircleIcon}
      />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{error}</span>
      {detail ? (
        <CollapsibleTrigger className="group/raw text-fg-3 hover:text-foreground flex shrink-0 items-center gap-1 rounded-xs text-xs font-medium outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]">
          Output
          <Icon
            aria-hidden="true"
            className="size-3 transition-transform duration-200 group-data-[state=open]/raw:rotate-90"
            icon={ArrowRight01Icon}
          />
        </CollapsibleTrigger>
      ) : null}
    </div>
    {detail ? (
      <CollapsibleContent>
        <pre className="bg-sunken mx-6 mb-3 max-h-48 overflow-auto rounded-lg border p-3 font-mono text-xs leading-[1.5] [overflow-wrap:anywhere] whitespace-pre-wrap max-sm:mx-4">
          {detail}
        </pre>
      </CollapsibleContent>
    ) : null}
  </Collapsible>
);

const SessionBody = ({
  onHandBack,
  onSelectRun,
  onResume,
  onStop,
  onSuspend,
  session,
}: SessionSheetActions & {
  onSelectRun?: (sessionId: string) => void;
  session: SessionSheetData;
}) => {
  const { id } = session;
  const handBack = useCallback(() => onHandBack(id), [id, onHandBack]);
  const stop = useCallback(() => onStop(id), [id, onStop]);
  const powerToggle = useCallback(
    () => (session.control === "start" ? onResume(id) : onSuspend(id)),
    [id, onResume, onSuspend, session.control]
  );
  const remote = session.remote?.remoteControl;
  const queue = useSessionQueue(session.sessionId);
  let footer: ReactNode = null;
  if (isRemoteLive(remote)) {
    footer = <RemoteLockedFooter onHandBack={handBack} session={session} />;
  } else if (session.canMessage && session.sessionId) {
    footer = (
      <SessionComposer
        agent={session.agent}
        busy={session.live}
        onStop={stop}
        prefill={queue.draft}
        sessionId={session.sessionId}
      />
    );
  }

  return (
    <>
      <SessionHeader
        onPowerToggle={powerToggle}
        onStop={stop}
        session={session}
      />
      {session.suspended ? (
        <SuspendedNote suspended={session.suspended} />
      ) : null}
      <HistoryExpiryNote expiresAt={session.transcriptExpiresAt} />
      {session.runs && session.runs.length > 1 && onSelectRun ? (
        <RunSwitcher onSelectRun={onSelectRun} runs={session.runs} />
      ) : null}
      {session.task ? <AskedTo task={session.task} /> : null}
      <SessionDetails session={session} />
      {remote && session.sessionId ? (
        <RemoteControlPanel
          agent={session.agent}
          mine={isSelfDriver(session.driver)}
          owner={driverFirstName(session.driver)}
          remote={remote}
          sessionId={session.sessionId}
        />
      ) : null}
      {session.error ? (
        <RunError detail={session.errorDetail} error={session.error} />
      ) : null}
      <SessionTranscript
        authors={session.authors}
        empty={<TranscriptEmpty session={session} />}
        items={session.transcript}
        label={`${session.agent}'s transcript`}
        live={session.live}
        onCancelQueued={queue.cancel}
        queued={queue.queued}
        queuedNote={queuedNoteFor(session.agent, session.live)}
        sessionId={session.sessionId}
      />
      {footer ? (
        <div className="shrink-0 border-t px-6 py-3 max-sm:px-4">{footer}</div>
      ) : null}
    </>
  );
};

interface SessionSheetProps extends SessionSheetActions {
  onClose: () => void;
  /** Shows another run of the same worker (thread page). */
  onSelectRun?: (sessionId: string) => void;
  /** The open session; undefined closes the sheet. */
  session: SessionSheetData | undefined;
}

/** Right drawer with one session's transcript, resizable from its left edge. */
export const SessionSheet = ({
  onClose,
  session,
  ...actions
}: SessionSheetProps) => {
  // Keep rendering the last session while the sheet animates closed.
  const [shown, setShown] = useState(session);
  if (session && session !== shown) {
    setShown(session);
  }
  const open = session !== undefined;
  const onOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        onClose();
      }
    },
    [onClose]
  );
  const panel = usePanelWidth<HTMLDivElement>({
    storageKey: "handoff:session-sheet",
    defaultWidth: SHEET_DEFAULT,
    minWidth: SHEET_MIN,
    maxWidth: (viewport) => viewport * SHEET_MAX_RATIO,
  });

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetContent
        className="ease-drawer shadow-pop w-full gap-0 p-0 outline-none data-[state=closed]:duration-200 data-[state=open]:duration-[340ms] max-sm:border-l-0 sm:w-(--panel-w) sm:max-w-none"
        data-dragging={panel.dragging || undefined}
        overlayClassName="bg-transparent"
        ref={panel.containerRef}
        showCloseButton={false}
        style={panel.style}
      >
        <PanelResizeHandle
          className="max-sm:hidden"
          handleProps={panel.handleProps}
          label="Resize session panel"
        />
        {shown ? (
          <SessionBody key={shown.id} session={shown} {...actions} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
};
