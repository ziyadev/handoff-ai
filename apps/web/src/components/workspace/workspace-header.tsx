import { Link } from "@tanstack/react-router";
import {
  GitBranchIcon,
  GitPullRequestDraftIcon,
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
import { threadAgentForSession } from "#/lib/mock-thread-details/index.ts";
import type { WorkspaceData } from "#/lib/mock-workspace.ts";
import type { LiveSession } from "#/lib/session-store.ts";
import { useSessionPullRequest } from "#/lib/session-store.ts";
import { isViewerId, useViewer } from "#/lib/viewer.ts";

export const isEnded = (session: LiveSession) =>
  session.state === "finished" || session.state === "failed";

interface DriveControlProps {
  onHandBack: () => void;
  onTakeOver: () => void;
  /** Comments queued for hand-back (submitted while driving). */
  queued: number;
  session: LiveSession;
}

/** Take over (primary) / "<Name> is driving" + Hand back. */
export const DriveControl = ({
  onHandBack,
  onTakeOver,
  queued,
  session,
}: DriveControlProps) => {
  const viewer = useViewer();
  const { driver } = session;
  if (isHumanDriving(driver)) {
    const self = isViewerId(driver.userId);
    const name = self ? viewer.name : driver.name;
    return (
      <span className="flex min-w-0 items-center gap-2">
        <span
          className="text-foreground flex min-w-0 items-center gap-1.5 text-sm font-medium"
          role="status"
        >
          <UserAvatar
            color={driver.color}
            image={self ? viewer.image : null}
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
            {queued > 0
              ? `Hand back with ${queued} ${queued === 1 ? "comment" : "comments"}`
              : "Hand back"}
          </Button>
        ) : null}
      </span>
    );
  }
  if (isEnded(session)) {
    return <span className="text-fg-3 text-sm">Session ended</span>;
  }
  return (
    <Button onClick={onTakeOver} size="sm">
      <HandIcon />
      Take over
    </Button>
  );
};

const PullRequestChip = ({ sessionId }: { sessionId: string }) => {
  const pr = useSessionPullRequest(sessionId);
  if (!pr) {
    return null;
  }
  const draft = pr.state === "draft";
  const Icon = draft ? GitPullRequestDraftIcon : GitPullRequestIcon;
  return (
    <Badge asChild variant={draft ? "default" : "green"}>
      <Link
        aria-label={`Pull request #${pr.number}, ${draft ? "draft" : "ready for review"}: review changes`}
        params={{ sessionId }}
        search={{ tab: "changes" }}
        to="/sessions/$sessionId"
      >
        <Icon aria-hidden="true" />
        <span className="tabular-nums">#{pr.number}</span>
        {draft ? "Draft" : "Ready"}
      </Link>
    </Badge>
  );
};

const WorkspaceMenu = ({
  onStop,
  session,
}: {
  onStop: () => void;
  session: LiveSession;
}) => {
  const [confirming, setConfirming] = useState(false);
  const askToStop = useCallback(() => setConfirming(true), []);
  const threadAgent = threadAgentForSession(session.id);
  const agentId = threadAgent?.agentId;
  const inMockThread = threadAgent !== undefined;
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
              search={
                inMockThread && agentId ? { session: agentId } : undefined
              }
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
            disabled={isEnded(session)}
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
              The agent stops mid-task and its sandbox {session.sandbox.vm}{" "}
              shuts down. Its transcript and changes stay in the thread. This
              can't be undone.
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
  data: WorkspaceData;
  onHandBack: () => void;
  onStop: () => void;
  onTakeOver: () => void;
  queued: number;
  search: WorkspaceSearch;
  session: LiveSession;
}

/**
 * 46px bar under the app top bar: session switcher, branch, PR chip, then
 * drive control, cost and the … menu. Below 640px: switcher + drive only.
 */
export const WorkspaceHeader = ({
  data,
  onHandBack,
  onStop,
  onTakeOver,
  queued,
  search,
  session,
}: WorkspaceHeaderProps) => (
  <header className="bg-background flex h-[46px] shrink-0 items-center gap-2 border-b pr-2.5 pl-3 max-sm:px-2">
    <SessionSwitcher search={search} session={session} />
    <span className="text-fg-3 max-wide:hidden flex min-w-0 items-center gap-1">
      <GitBranchIcon aria-hidden="true" className="size-3 shrink-0" />
      <span className="sr-only">Branch </span>
      <span className="truncate font-mono text-[11px]">{data.branch}</span>
    </span>
    <span className="max-sm:hidden">
      <PullRequestChip sessionId={session.id} />
    </span>
    <div className="ml-auto flex shrink-0 items-center gap-1.5">
      <DriveControl
        onHandBack={onHandBack}
        onTakeOver={onTakeOver}
        queued={queued}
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
