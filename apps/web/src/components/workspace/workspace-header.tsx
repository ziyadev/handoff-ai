import { Link } from "@tanstack/react-router";
import {
  GitBranchIcon,
  GitPullRequestIcon,
  HandIcon,
  MessagesSquareIcon,
  MoreHorizontalIcon,
  SquareIcon,
  Undo2Icon,
} from "lucide-react";
import { useCallback, useState } from "react";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import { isHumanDriving } from "#/components/sessions/session-parts.tsx";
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
import { SessionSwitcher } from "#/components/workspace/session-switcher.tsx";
import type { WorkspaceSearch } from "#/components/workspace/types.ts";
import type { SessionSummary } from "#/lib/sessions.ts";
import { isEnded } from "#/lib/sessions.ts";

interface DriveControlProps {
  onHandBack: () => void;
  onTakeOver: () => void;
  session: SessionSummary;
}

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
          <Button onClick={onHandBack} size="sm" variant="secondary">
            <Undo2Icon />
            Hand back
          </Button>
        ) : null}
      </span>
    );
  }
  if (isEnded(session.state)) {
    return <span className="text-fg-3 text-sm">Session ended</span>;
  }
  return (
    <Button onClick={onTakeOver} size="sm">
      <HandIcon />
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
        <GitPullRequestIcon aria-hidden="true" />
        <span className="tabular-nums">#{pr.number}</span>
      </a>
    </Badge>
  );
};

const WorkspaceMenu = ({
  onStop,
  session,
}: {
  onStop: () => void;
  session: SessionSummary;
}) => {
  const [confirming, setConfirming] = useState(false);
  const askToStop = useCallback(() => setConfirming(true), []);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button aria-label="More actions" size="icon-sm" variant="ghost">
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[220px]">
          <DropdownMenuItem asChild>
            <Link
              params={{ threadId: session.thread.id }}
              search={{ session: session.agentKey }}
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
          <DropdownMenuItem
            disabled={isEnded(session.state)}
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
  onStop: () => void;
  onTakeOver: () => void;
  search: WorkspaceSearch;
  session: SessionSummary;
  siblings: SessionSummary[];
}

/**
 * 46px bar under the app top bar: session switcher, branch, PR chip, then
 * drive control, cost and the … menu. Below 640px: switcher + drive only.
 */
export const WorkspaceHeader = ({
  onHandBack,
  onStop,
  onTakeOver,
  search,
  session,
  siblings,
}: WorkspaceHeaderProps) => (
  <header className="bg-background flex h-[46px] shrink-0 items-center gap-2 border-b pr-2.5 pl-3 max-sm:px-2">
    <SessionSwitcher search={search} session={session} siblings={siblings} />
    {session.branch ? (
      <span className="text-fg-3 max-wide:hidden flex min-w-0 items-center gap-1">
        <GitBranchIcon aria-hidden="true" className="size-3 shrink-0" />
        <span className="sr-only">Branch </span>
        <span className="truncate font-mono text-[11px]">{session.branch}</span>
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
      <span className="max-sm:hidden">
        <WorkspaceMenu onStop={onStop} session={session} />
      </span>
    </div>
  </header>
);
