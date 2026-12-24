import {
  ComputerPhoneSyncIcon,
  GitBranchIcon,
  GitPullRequestIcon,
  HandIcon,
  MessageMultiple01Icon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
  StopIcon,
  Undo03Icon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import {
  ContinueInClaudeButton,
  RemoteBadge,
  useContinueInClaude,
} from "#/components/sessions/remote-control.tsx";
import { isHumanDriving } from "#/components/sessions/session-parts.tsx";
import {
  SessionPowerButton,
  usePowerToggle,
} from "#/components/sessions/session-power.tsx";
import { formatUsd } from "#/components/thread/thread-parts.tsx";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { SessionSwitcher } from "#/components/workspace/session-switcher.tsx";
import { useAskOrRun } from "#/lib/confirm-delete.ts";
import {
  BUSY_REASON,
  canOfferRemoteControl,
  isRemoteLive,
  REMOTE_LOCK_REASON,
} from "#/lib/remote-control.ts";
import type { SessionSummary } from "#/lib/sessions.ts";
import { isEnded, remoteTargetOf, sessionControl } from "#/lib/sessions.ts";

interface DriveControlProps {
  onHandBack: () => void;
  onTakeOver: () => void;
  session: SessionSummary;
}

/** Hand back; while Remote Control is live it also ends it. */
const HandBackButton = ({
  onHandBack,
  remoteLive,
}: {
  onHandBack: () => void;
  remoteLive: boolean;
}) => {
  const button = (
    <Button onClick={onHandBack} size="sm" variant="secondary">
      <Icon icon={Undo03Icon} />
      Hand back
    </Button>
  );
  if (!remoteLive) {
    return button;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>
        Hands the session back and ends the remote session
      </TooltipContent>
    </Tooltip>
  );
};

/** Take over (primary) / "<Name> is driving" + Hand back. */
export const DriveControl = ({
  onHandBack,
  onTakeOver,
  session,
}: DriveControlProps) => {
  const { driver } = session;
  if (isHumanDriving(driver)) {
    const { self, name } = driver;
    return (
      <span className="flex min-w-0 items-center gap-2">
        <span
          className="text-foreground flex min-w-0 items-center gap-1.5 text-sm font-medium"
          role="status"
        >
          <UserAvatar
            color={driver.color}
            image={driver.image}
            name={name}
            size={18}
          />
          <span className="truncate max-sm:hidden">
            {name.split(" ")[0]} is driving
          </span>
        </span>
        {self ? (
          <HandBackButton
            onHandBack={onHandBack}
            remoteLive={isRemoteLive(session.remoteControl)}
          />
        ) : null}
        {!self && isRemoteLive(session.remoteControl) ? (
          <span className="text-fg-3 text-xs max-sm:hidden">
            Connected from Claude
          </span>
        ) : null}
      </span>
    );
  }
  if (isEnded(session.state)) {
    return <span className="text-fg-3 text-sm">Session ended</span>;
  }
  return (
    <Button onClick={onTakeOver} size="sm">
      <Icon icon={HandIcon} />
      Take over
    </Button>
  );
};

const PullRequestChip = ({ pr }: { pr: SessionSummary["pr"] }) => {
  if (!pr) {
    return null;
  }
  return (
    <Badge asChild variant="green">
      <a
        aria-label={`Pull request #${pr.number} on GitHub (opens in a new tab)`}
        href={pr.url}
        rel="noopener noreferrer"
        target="_blank"
      >
        <Icon aria-hidden="true" icon={GitPullRequestIcon} />
        <span className="tabular-nums">#{pr.number}</span>
      </a>
    </Badge>
  );
};

const WorkspaceMenu = ({
  onPowerToggle,
  onStop,
  session,
}: {
  onPowerToggle: () => Promise<boolean>;
  onStop: () => void;
  session: SessionSummary;
}) => {
  const power = usePowerToggle(onPowerToggle);
  const control = sessionControl(session.state);
  const continueInClaude = useContinueInClaude(session.id);
  const remote = remoteTargetOf(session);
  const canContinue =
    canOfferRemoteControl(remote) && !isRemoteLive(remote.remoteControl);
  const remoteLocked = isRemoteLive(remote.remoteControl);
  const [confirming, setConfirming] = useState(false);
  const ask = useCallback(() => setConfirming(true), []);
  const askToStop = useAskOrRun(ask, onStop);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button aria-label="More actions" size="icon-sm" variant="ghost">
            <Icon icon={MoreHorizontalIcon} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[220px]">
          <DropdownMenuItem asChild>
            <Link
              params={{ threadId: session.thread.id }}
              search={{ session: session.agentKey }}
              to="/threads/$threadId"
            >
              <Icon icon={MessageMultiple01Icon} />
              Open thread
              <span className="text-fg-3 ml-auto font-mono text-[12px]">
                {session.thread.key}
              </span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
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
            disabled={isEnded(session.state)}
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
              The agent stops mid-task and its sandbox shuts down. Its
              transcript and pushed changes stay. This can't be undone.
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

interface WorkspaceHeaderProps {
  onHandBack: () => void;
  onResume: () => Promise<boolean>;
  onStop: () => void;
  onSuspend: () => Promise<boolean>;
  onTakeOver: () => void;
  session: SessionSummary;
  siblings: SessionSummary[];
}

/**
 * 52px bar under the app top bar: session switcher, branch, PR chip, then
 * drive control, cost and the … menu. Below 640px: switcher + drive only.
 */
export const WorkspaceHeader = ({
  onHandBack,
  onResume,
  onStop,
  onSuspend,
  onTakeOver,
  session,
  siblings,
}: WorkspaceHeaderProps) => {
  const control = sessionControl(session.state);
  const onPowerToggle = control === "start" ? onResume : onSuspend;
  return (
    <header className="bg-background flex h-(--topbar-h) shrink-0 items-center gap-2 border-b pr-2.5 pl-3 max-sm:px-2">
      <SessionSwitcher session={session} siblings={siblings} />
      {session.branch ? (
        <span className="text-fg-3 max-wide:hidden flex min-w-0 items-center gap-1">
          <Icon
            aria-hidden="true"
            className="size-3 shrink-0"
            icon={GitBranchIcon}
          />
          <span className="sr-only">Branch </span>
          <span className="truncate font-mono text-[12px]">
            {session.branch}
          </span>
        </span>
      ) : null}
      <span className="max-sm:hidden">
        <PullRequestChip pr={session.pr} />
      </span>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <DriveControl
          onHandBack={onHandBack}
          onTakeOver={onTakeOver}
          session={session}
        />
        <span className="text-fg-2 px-1 text-xs tabular-nums max-sm:hidden">
          <span className="sr-only">Cost </span>
          {formatUsd(session.cost)}
        </span>
        <RemoteBadge remote={session.remoteControl} />
        <ContinueInClaudeButton
          name={session.agent}
          sessionId={session.id}
          target={remoteTargetOf(session)}
        />
        {control ? (
          <SessionPowerButton
            control={control}
            disabledReason={
              isRemoteLive(session.remoteControl)
                ? REMOTE_LOCK_REASON
                : undefined
            }
            name={session.agent}
            onToggle={onPowerToggle}
          />
        ) : null}
        <span className="max-sm:hidden">
          <WorkspaceMenu
            onPowerToggle={onPowerToggle}
            onStop={onStop}
            session={session}
          />
        </span>
      </div>
    </header>
  );
};
