import {
  ArrowExpand01Icon,
  MessageMultiple01Icon,
  MoreHorizontalIcon,
  PanelRightIcon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback } from "react";
import { WorkerAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
import { RetentionText } from "#/components/retention-text.tsx";
import {
  DriverLabel,
  SessionStateChip,
} from "#/components/sessions/session-parts.tsx";
import { AvatarWithPip, formatUsd } from "#/components/thread/thread-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { TONE_MARK_STATE } from "#/lib/agent-marks.ts";
import { harnessIconId } from "#/lib/models.ts";
import { workspaceNote } from "#/lib/retention.ts";
import type { SessionSummary, SuspendedInfo } from "#/lib/sessions.ts";
import { sessionDisplay } from "#/lib/sessions.ts";
import { useNow } from "#/lib/signals.ts";

/** Wide-table columns (container ≥ 3xl): avatar · agent/task · state · cost · menu. */
export const SESSION_COLUMNS =
  "@3xl:grid-cols-[28px_minmax(0,1fr)_150px_64px_28px] @3xl:gap-x-4";

const RowMenu = ({
  onOpen,
  session,
}: {
  onOpen: () => void;
  session: SessionSummary;
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button
        aria-label={`More actions for ${session.agent} on ${session.thread.title}`}
        className="text-fg-3 relative z-10 -my-1"
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={MoreHorizontalIcon} />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-[220px]">
      <DropdownMenuItem asChild>
        <Link params={{ sessionId: session.id }} to="/sessions/$sessionId">
          <Icon icon={ArrowExpand01Icon} />
          Open full page
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={onOpen}>
        <Icon icon={PanelRightIcon} />
        See what it did
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem asChild>
        <Link params={{ threadId: session.thread.id }} to="/threads/$threadId">
          <Icon icon={MessageMultiple01Icon} />
          Open task
          <span className="text-fg-3 ml-auto font-mono text-[12px]">
            {session.thread.key}
          </span>
        </Link>
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
);

const working = (session: SessionSummary) =>
  session.state === "running" || session.state === "starting";

/** "Drafting reply 7 of 12" while it works, else when it last did something. */
const nowLine = (session: SessionSummary): string => {
  if (working(session)) {
    return session.lastActivity;
  }
  const when =
    session.lastActive === "now" ? "just now" : `${session.lastActive} ago`;
  return `Last worked ${when}`;
};

/**
 * Branch, pull request and model: only for work in a git folder, where they
 * mean something.
 */
const DevLine = ({ session }: { session: SessionSummary }) => {
  if (!(session.branch || session.pr)) {
    return null;
  }
  return (
    <p className="text-fg-3 mt-0.5 flex min-w-0 items-center gap-1.5 text-xs">
      <HarnessIcon
        harness={harnessIconId(session.harnessId)}
        label={session.harness}
        size={12}
      />
      <span className="truncate">
        {session.branch ? (
          <span className="font-mono text-[12px]">{session.branch}</span>
        ) : null}
        {session.pr ? (
          <>
            {session.branch ? " · " : null}
            <a
              className="hover:text-foreground relative z-10 tabular-nums underline-offset-3 hover:underline"
              href={session.pr.url}
              rel="noopener noreferrer"
              target="_blank"
            >
              #{session.pr.number}
            </a>
          </>
        ) : null}
        {` · ${session.model}`}
      </span>
    </p>
  );
};

/** "Workspace kept 23 more days" under a paused session. */
const WorkspaceExpiry = ({ suspended }: { suspended?: SuspendedInfo }) => {
  const now = useNow();
  const expiresAt = suspended?.snapshotExpiresAt;
  if (expiresAt === undefined) {
    return null;
  }
  return (
    <p className="mt-0.5 truncate text-xs">
      <RetentionText note={workspaceNote(expiresAt, now)} />
    </p>
  );
};

/**
 * One worker session. Narrow: avatar beside a stacked card with the cost
 * top-right. Wide: a table row. The agent button stretches over the row; the
 * thread link sits above it.
 */
export const SessionRow = ({
  session,
  selected,
  onOpen,
}: {
  onOpen: (id: string) => void;
  selected: boolean;
  session: SessionSummary;
}) => {
  const open = useCallback(() => onOpen(session.id), [onOpen, session.id]);
  const { thread } = session;
  const display = sessionDisplay(session);
  return (
    <li
      className={cn(
        "hover:bg-surface-2 border-divider relative grid grid-cols-[28px_minmax(0,1fr)_auto_28px] items-start gap-x-3 gap-y-1.5 border-b px-3.5 py-2.5 transition-colors last:border-b-0 hover:[--pip-ring:var(--surface-2)] max-sm:px-3 @3xl:items-center",
        SESSION_COLUMNS,
        selected &&
          "bg-surface-2 shadow-[inset_2px_0_0_var(--brand)] [--pip-ring:var(--surface-2)]"
      )}
    >
      <span className="row-span-3 mt-0.5 @3xl:row-span-1 @3xl:mt-0">
        <AvatarWithPip label={display.label} tone={display.tone}>
          <WorkerAvatar
            name={session.agent}
            roleId={session.roleId}
            roleLabel={session.role}
            size={26}
            state={TONE_MARK_STATE[display.tone]}
          />
        </AvatarWithPip>
      </span>

      <div className="min-w-0">
        <p className="flex min-w-0 items-baseline gap-2">
          <button
            className="shrink-0 text-left text-base font-[450] outline-none after:absolute after:inset-0 focus-visible:after:shadow-[inset_0_0_0_2px_var(--ring)]"
            onClick={open}
            type="button"
          >
            {session.agent}
            <span className="sr-only"> on {thread.title}</span>
          </button>
          <span className="text-fg-3 truncate text-sm">{session.role}</span>
        </p>
        <Link
          className="hover:text-foreground text-fg-2 relative z-10 flex max-w-full min-w-0 items-baseline gap-1.5 text-sm"
          params={{ threadId: thread.id }}
          to="/threads/$threadId"
        >
          <span className="truncate underline-offset-3 hover:underline">
            {thread.title}
          </span>
        </Link>
        <p
          className={cn(
            "mt-0.5 truncate text-xs",
            working(session) ? "text-fg-2" : "text-fg-3"
          )}
        >
          {nowLine(session)}
        </p>
        <DevLine session={session} />
        <WorkspaceExpiry suspended={session.suspended} />
      </div>

      <p className="text-fg-2 text-right text-sm leading-5 tabular-nums @3xl:col-start-4 @3xl:row-start-1 @3xl:leading-normal">
        {session.cost > 0 ? formatUsd(session.cost) : null}
      </p>

      <span className="col-start-4 row-start-1 @3xl:col-start-5">
        <RowMenu onOpen={open} session={session} />
      </span>

      <div className="col-span-3 col-start-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 @3xl:col-span-1 @3xl:col-start-3 @3xl:row-start-1 @3xl:flex-col @3xl:items-start">
        <SessionStateChip session={session} />
        {session.driver.kind === "human" ? (
          <DriverLabel session={session} />
        ) : null}
      </div>
    </li>
  );
};
