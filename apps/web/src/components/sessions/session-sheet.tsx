import { Link, useNavigate } from "@tanstack/react-router";
import {
  ChevronRightIcon,
  Maximize2Icon,
  MessagesSquareIcon,
  MoreHorizontalIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
import { AgentAvatar } from "#/components/entity-avatars.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  DriveComposer,
  IdleFooter,
} from "#/components/sessions/session-drive.tsx";
import { SessionTranscript } from "#/components/sessions/session-transcript.tsx";
import type {
  SessionSheetActions,
  SessionSheetData,
} from "#/components/sessions/session-types.ts";
import { PanelResizeHandle } from "#/components/thread/panel-resize-handle.tsx";
import {
  AvatarWithPip,
  formatUsd,
  pipBadgeVariant,
} from "#/components/thread/thread-parts.tsx";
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
import { Kbd } from "#/components/ui/kbd.tsx";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { LEAD_ID } from "#/lib/mock-orchestrators.ts";
import { harnessIdFromName } from "#/lib/models.ts";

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
    <AgentAvatar harness={session.harness} size={size} />
  ) : (
    <OrchestratorAvatar orchestratorId={LEAD_ID} size={size} />
  );

const SandboxDetails = ({ session }: { session: SessionSheetData }) => {
  const { sandbox } = session;
  const facts: { label: string; mono?: boolean; value: string | undefined }[] =
    [
      { label: "VM", value: sandbox?.vm, mono: true },
      { label: "Region", value: sandbox?.region },
      { label: "Size", value: sandbox?.size },
      {
        label: session.ended ? "Runtime" : "Uptime",
        value: sandbox?.uptime,
      },
      { label: "Model", value: session.model },
      { label: "Repo", value: session.repo, mono: true },
    ];
  const shown = facts.filter((fact) => fact.value);
  return (
    <Collapsible className="shrink-0 border-b">
      <CollapsibleTrigger className="group/sandbox text-fg-2 hover:text-foreground flex h-9 w-full items-center gap-1.5 px-6 text-xs font-medium outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)] max-sm:px-4">
        <ChevronRightIcon
          aria-hidden="true"
          className="text-fg-3 size-3.5 transition-transform duration-200 group-data-[state=open]/sandbox:rotate-90"
        />
        Sandbox details
        <span className="text-fg-3 ml-auto truncate font-normal">
          {[sandbox?.region, sandbox?.size].filter(Boolean).join(" · ")}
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
                    ? "truncate font-mono text-[11px] leading-[18px]"
                    : "truncate leading-[18px] tabular-nums"
                }
              >
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
};

const SessionMenu = ({
  onStop,
  session,
}: {
  onStop: () => void;
  session: SessionSheetData;
}) => {
  const [confirming, setConfirming] = useState(false);
  const askToStop = useCallback(() => setConfirming(true), []);
  const canStop = session.harness !== undefined && !session.ended;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button aria-label="More actions" size="icon-sm" variant="ghost">
            <MoreHorizontalIcon />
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
                  <MessagesSquareIcon />
                  Open thread
                  <span className="text-fg-3 ml-auto font-mono text-[11px]">
                    {session.thread.key}
                  </span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuItem
            disabled={!canStop}
            onSelect={askToStop}
            variant="destructive"
          >
            <SquareIcon />
            Stop session
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog onOpenChange={setConfirming} open={confirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop {session.agent}'s session?</AlertDialogTitle>
            <AlertDialogDescription>
              The agent stops mid-task and its sandbox
              {session.sandbox ? ` ${session.sandbox.vm}` : ""} shuts down. Its
              transcript stays in the thread. This can't be undone.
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
            <Maximize2Icon />
            <span className="sr-only">Open workspace</span>
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <span className="flex items-center gap-1.5">
          Open workspace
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
  onStop,
  session,
}: {
  onStop: () => void;
  session: SessionSheetData;
}) => {
  const meta = [
    session.role,
    session.sandbox?.vm,
    formatUsd(session.cost),
  ].filter(Boolean);
  return (
    <div className="flex min-h-[58px] shrink-0 items-center gap-3 border-b py-2.5 pr-2.5 pl-6 max-sm:pl-4">
      <AvatarWithPip label={session.state.label} tone={session.state.tone}>
        <SessionAvatar session={session} size={26} />
      </AvatarWithPip>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <SheetTitle className="truncate text-base font-semibold">
            {session.agent}
            <span className="sr-only"> session</span>
          </SheetTitle>
          {session.harness ? (
            <HarnessIcon
              className="text-fg-2 shrink-0"
              harness={harnessIdFromName(session.harness)}
              label={session.harness}
              size={14}
            />
          ) : null}
          <Badge
            className="ml-0.5"
            variant={pipBadgeVariant[session.state.tone]}
          >
            {session.state.label}
          </Badge>
        </div>
        <SheetDescription className="text-fg-3 mt-px truncate text-xs">
          {meta.map((part, index) => (
            <span key={part}>
              {index > 0 ? " · " : null}
              <span
                className={
                  part === session.sandbox?.vm
                    ? "font-mono text-[11px]"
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
        <SessionMenu onStop={onStop} session={session} />
        <SheetClose asChild>
          <Button aria-label="Close session" size="icon-sm" variant="ghost">
            <XIcon />
          </Button>
        </SheetClose>
      </div>
    </div>
  );
};

const SessionBody = ({
  onHandBack,
  onSend,
  onStop,
  onTakeOver,
  session,
}: SessionSheetActions & { session: SessionSheetData }) => {
  const { id } = session;
  const takeOver = useCallback(() => onTakeOver(id), [id, onTakeOver]);
  const handBack = useCallback(() => onHandBack(id), [id, onHandBack]);
  const stop = useCallback(() => onStop(id), [id, onStop]);
  const send = useCallback((text: string) => onSend(id, text), [id, onSend]);
  const selfDriving = session.driver.kind === "human" && session.driver.self;

  return (
    <>
      <SessionHeader onStop={stop} session={session} />
      <SandboxDetails session={session} />
      <SessionTranscript
        items={session.transcript}
        label={`${session.agent}'s transcript`}
        live={session.live}
        sessionId={session.sessionId}
      />
      <div className="shrink-0 border-t px-6 py-3 max-sm:px-4">
        {selfDriving ? (
          <DriveComposer
            onHandBack={handBack}
            onSend={send}
            session={session}
          />
        ) : (
          <IdleFooter onTakeOver={takeOver} session={session} />
        )}
      </div>
    </>
  );
};

interface SessionSheetProps extends SessionSheetActions {
  onClose: () => void;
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
