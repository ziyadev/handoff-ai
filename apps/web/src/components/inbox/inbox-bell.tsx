import { api } from "@handoff/backend/convex/_generated/api";
import { Notification01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { StateBadge } from "#/components/inbox/inbox-row.tsx";
import { InlineMarkdown } from "#/components/markdown.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type { InboxView } from "#/lib/inbox.ts";
import {
  actionText,
  actorParticipant,
  badgeText,
  inboxCountsQuery,
  isThreadItem,
  recentInboxQuery,
  routineLinkOf,
  subjectOf,
  threadLinkOf,
} from "#/lib/inbox.ts";
import { useNow } from "#/lib/signals.ts";
import { formatAgoAt, threadErrorMessage } from "#/lib/threads.ts";

// Top bar bell (DESIGN.md 8.6): unread count + a popover with the latest
// inbox rows (live). A row opens its thread entry and marks itself read.

const RecentRow = ({
  item,
  onOpen,
}: {
  item: InboxView;
  onOpen: (item: InboxView) => void;
}) => {
  const now = useNow();
  const unread = item.readAt === undefined;
  const open = useCallback(() => onOpen(item), [item, onOpen]);
  const className = cn(
    "hover:bg-surface-2 flex items-start gap-3 px-3.5 py-[11px]",
    unread && "bg-[color-mix(in_srgb,var(--brand)_3.5%,transparent)]"
  );
  const content = (
    <>
      <ParticipantAvatar
        className="mt-px"
        participant={actorParticipant(item.actor)}
        size={22}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-sm">
          <span className="truncate">
            <span className="font-medium">{item.actor.name}</span>{" "}
            <span className="text-fg-2">{actionText(item)}</span>
          </span>
          <span className="text-fg-3 ml-auto shrink-0 text-xs tabular-nums">
            {formatAgoAt(item.createdAt, now)}
          </span>
        </div>
        <p className="text-fg-2 line-clamp-2 text-sm">
          <InlineMarkdown text={item.title} />
        </p>
        <div className="text-fg-3 mt-0.5 flex items-center gap-2 text-xs">
          <span className="font-mono text-[12px]">{subjectOf(item).key}</span>
          <span className="ml-auto">
            <StateBadge item={item} />
          </span>
        </div>
      </div>
      {unread ? (
        <span className="bg-brand mt-1.5 size-1.5 shrink-0 rounded-full">
          <span className="sr-only">Unread</span>
        </span>
      ) : null}
    </>
  );
  if (isThreadItem(item)) {
    const link = threadLinkOf(item);
    return (
      <li className="border-divider border-t first:border-t-0">
        <Link
          className={className}
          hash={link.hash}
          onClick={open}
          params={link.params}
          to={link.to}
        >
          {content}
        </Link>
      </li>
    );
  }
  const link = routineLinkOf(item.routine?._id ?? "");
  return (
    <li className="border-divider border-t first:border-t-0">
      <Link
        className={className}
        onClick={open}
        params={link.params}
        to={link.to}
      >
        {content}
      </Link>
    </li>
  );
};

const RecentSkeleton = () => (
  <div aria-busy="true" className="flex flex-col gap-1.5 px-3.5 py-3">
    <span className="sr-only">Loading notifications</span>
    <Skeleton className="rounded-pill h-3 w-[70%]" />
    <Skeleton className="rounded-pill h-3 w-[90%]" />
    <Skeleton className="rounded-pill h-3 w-[60%]" />
  </div>
);

const RecentList = ({ onOpen }: { onOpen: (item: InboxView) => void }) => {
  const { data, isError } = useQuery(recentInboxQuery);
  if (isError) {
    return (
      <p className="text-red px-3.5 py-6 text-center text-sm">
        Notifications didn't load.
      </p>
    );
  }
  if (!data) {
    return <RecentSkeleton />;
  }
  if (data.page.length === 0) {
    return (
      <p className="text-fg-2 px-3.5 py-7 text-center text-sm">
        You're all caught up.
      </p>
    );
  }
  return (
    <ul className="flex flex-col">
      {data.page.map((item) => (
        <RecentRow item={item} key={item._id} onOpen={onOpen} />
      ))}
    </ul>
  );
};

export const InboxBell = () => {
  const [open, setOpen] = useState(false);
  const { data: counts } = useQuery(inboxCountsQuery);
  const markRead = useMutation(api.inbox.markRead);
  const markAll = useMutation(api.inbox.markAllRead);
  const unread = counts?.unread ?? 0;

  const openItem = useCallback(
    (item: InboxView) => {
      setOpen(false);
      if (item.readAt === undefined) {
        markRead({ id: item._id }).catch(() => {
          // Best effort; the row stays unread.
        });
      }
    },
    [markRead]
  );
  const markAllRead = useCallback(async () => {
    try {
      await markAll({});
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't mark everything read."));
    }
  }, [markAll]);
  const close = useCallback(() => setOpen(false), []);

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              aria-label={`Notifications, ${unread} unread`}
              className="relative"
              size="icon"
              variant="ghost"
            >
              <Icon className="size-4" icon={Notification01Icon} />
              {unread > 0 && (
                <span className="bg-brand-strong text-2xs text-brand-foreground ring-background absolute top-0.5 right-0.5 grid h-3.5 min-w-3.5 place-items-center rounded-full px-[3px] leading-none font-semibold tabular-nums ring-2">
                  {badgeText(unread)}
                </span>
              )}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">Notifications</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="end"
        className="w-[360px] max-w-[calc(100vw-16px)] p-0"
      >
        <div className="border-divider flex items-center gap-2 border-b px-3.5 py-2.5">
          <span className="text-base font-semibold">Inbox</span>
          <span className="text-fg-3 text-xs tabular-nums">
            {badgeText(unread)} unread
          </span>
          <Button
            className="ml-auto"
            disabled={unread === 0}
            onClick={markAllRead}
            size="xs"
            variant="ghost"
          >
            Mark all read
          </Button>
        </div>
        <div className="max-h-[min(420px,60vh)] overflow-y-auto">
          {open ? <RecentList onOpen={openItem} /> : null}
        </div>
        <div className="border-divider border-t px-3.5 py-2">
          <Button asChild className="w-full" size="sm" variant="ghost">
            <Link onClick={close} to="/inbox">
              Open inbox
            </Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
};
