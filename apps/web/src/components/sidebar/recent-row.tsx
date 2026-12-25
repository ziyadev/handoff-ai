import {
  Copy01Icon,
  LinkSquare02Icon,
  PinIcon,
  PinOffIcon,
} from "@hugeicons/core-free-icons";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { memo, useCallback } from "react";
import { toast } from "sonner";
import { DESKTOP_ROW_CLASS } from "#/components/nav-items.ts";
import { StatusIcon } from "#/components/status-icon.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "#/components/ui/context-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { SidebarMenuButton } from "#/components/ui/sidebar.tsx";
import type { RecentThread } from "#/lib/recent-threads.ts";
import { useSetPinned } from "#/lib/recent-threads.ts";
import { prefetchOnClient } from "#/lib/route-data.ts";
import { useNow } from "#/lib/signals.ts";
import {
  formatAgoAt,
  threadParam,
  threadTimelineQuery,
} from "#/lib/threads.ts";

/** Statuses worth a glyph; an idle open thread shows nothing. */
const SETTLED = new Set(["review", "done", "failed", "cancelled"]);

/** The 16px slot before the title, under the nav icons. */
const LiveState = ({ thread }: { thread: RecentThread }) => {
  if (thread.needsYou) {
    return (
      <span className="bg-brand ring-brand-soft size-1.5 rounded-full ring-3">
        <span className="sr-only">Needs you</span>
      </span>
    );
  }
  if (thread.working) {
    return (
      <span className="bg-st-progress size-1.5 animate-pulse rounded-full">
        <span className="sr-only">Working</span>
      </span>
    );
  }
  return SETTLED.has(thread.status) ? (
    <StatusIcon status={thread.status} />
  ) : null;
};

/** Apart, so only it follows the clock. */
const Ago = ({ at }: { at: number }) => (
  <span className="text-2xs text-fg-3 hidden shrink-0 font-normal tabular-nums group-focus-within/row:inline group-hover/row:inline">
    {formatAgoAt(at, useNow())}
  </span>
);

interface RecentRowProps {
  active: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onNavigate: () => void;
  thread: RecentThread;
}

const Row = ({
  active,
  onMenuOpenChange,
  onNavigate,
  thread,
}: RecentRowProps) => {
  const queryClient = useQueryClient();
  const setPinned = useSetPinned();
  const { _id: threadId, key, pinned, title } = thread;
  const unread = thread.unread && !active;
  const param = threadParam(key);

  // The link itself preloads the route; the id here starts the timeline
  // without waiting for the thread to load first.
  const warm = useCallback(
    () => prefetchOnClient(queryClient, threadTimelineQuery(threadId)),
    [queryClient, threadId]
  );
  const togglePin = useCallback(
    () => setPinned(threadId, !pinned),
    [pinned, setPinned, threadId]
  );
  const openInTab = useCallback(
    () => window.open(`/threads/${param}`, "_blank", "noopener"),
    [param]
  );
  const copyLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/threads/${param}`
      );
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy the link");
    }
  }, [param]);

  const pinIcon = pinned ? PinOffIcon : PinIcon;
  return (
    <ContextMenu onOpenChange={onMenuOpenChange}>
      <ContextMenuTrigger asChild>
        <li className="group/row relative" data-flip={threadId}>
          <SidebarMenuButton
            asChild
            className={cn(
              "max-nav:h-9 group-focus-within/row:pr-8 group-hover/row:pr-8",
              DESKTOP_ROW_CLASS,
              unread && "text-foreground font-medium"
            )}
            isActive={active}
          >
            <Link
              aria-current={active ? "page" : undefined}
              data-thread-row={key}
              onClick={onNavigate}
              onFocus={warm}
              onPointerEnter={warm}
              params={{ threadId: param }}
              title={title}
              to="/threads/$threadId"
            >
              <span className="grid size-4 shrink-0 place-items-center">
                <LiveState thread={thread} />
              </span>
              <span className="min-w-0 flex-1 truncate">{title}</span>
              <Ago at={thread.at} />
              {unread ? (
                <span className="bg-brand size-1.5 shrink-0 rounded-full group-focus-within/row:hidden group-hover/row:hidden">
                  <span className="sr-only">Unread</span>
                </span>
              ) : null}
            </Link>
          </SidebarMenuButton>
          <button
            aria-label={pinned ? `Unpin ${title}` : `Pin ${title}`}
            className="text-fg-3 hover:text-foreground focus-visible:ring-sidebar-ring absolute inset-y-0 right-1 my-auto grid size-6 place-items-center rounded-sm opacity-0 outline-none group-hover/row:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 pointer-coarse:hidden"
            onClick={togglePin}
            type="button"
          >
            <Icon className="size-3.5" icon={pinIcon} />
          </button>
        </li>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={togglePin}>
          <Icon icon={pinIcon} />
          {pinned ? "Unpin" : "Pin"}
        </ContextMenuItem>
        <ContextMenuItem onSelect={openInTab}>
          <Icon icon={LinkSquare02Icon} />
          Open in new tab
        </ContextMenuItem>
        <ContextMenuItem onSelect={copyLink}>
          <Icon icon={Copy01Icon} />
          Copy link
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
};

/** One thread; re-renders only when its own row changes. */
export const RecentRow = memo(Row);
