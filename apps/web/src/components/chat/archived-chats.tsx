import {
  Archive02Icon,
  ArchiveRestoreIcon,
  Delete02Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ChangeEvent } from "react";
import { useCallback, useDeferredValue, useMemo, useState } from "react";
import { toast } from "sonner";
import { useChatManager } from "#/components/chat/chat-manage.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { chatLabel, chatPreview } from "#/lib/chats.ts";
import type { ArchivedChat } from "#/lib/chats-api.ts";
import { archivedChatsQuery } from "#/lib/chats-api.ts";
import { formatAgoAt } from "#/lib/threads.ts";

// Archived chats (/chats/archived): the ones their person put away, last
// archived first, with a title search. Each opens read as usual, comes back
// with Restore, or goes for good with Delete forever (asked first).

type Manager = ReturnType<typeof useChatManager>;

const ArchivedRow = ({
  chat,
  manager,
  now,
}: {
  chat: ArchivedChat;
  manager: Manager;
  now: number;
}) => {
  const label = chatLabel(chat.title);
  const preview = chatPreview(chat.preview);
  const { askDelete, restore } = manager;
  const target = useMemo(
    () => ({ ids: [chat._id], title: label }),
    [chat._id, label]
  );
  const bringBack = useCallback(() => {
    restore(target)
      .then((done) => {
        if (done) {
          toast(`Restored “${label}”`, {
            description: "It's back in the sidebar.",
          });
        }
      })
      .catch(() => undefined);
  }, [label, restore, target]);
  const remove = useCallback(() => askDelete(target), [askDelete, target]);
  return (
    <li
      className="group/row border-divider hover:bg-surface-2/60 focus-within:bg-surface-2/60 flex min-h-(--row-h-2) items-center gap-3 border-b px-(--gutter) py-2 transition-colors last:border-b-0"
      data-archived-chat
    >
      <Link
        className="focus-visible:ring-ring flex min-w-0 flex-1 flex-col gap-0.5 rounded-sm outline-none focus-visible:ring-2"
        params={{ chatId: chat._id }}
        to="/chat/$chatId"
      >
        <span className="truncate text-base font-medium" dir="auto">
          {label}
        </span>
        {preview ? (
          <span className="text-fg-3 truncate text-sm" dir="auto">
            {preview}
          </span>
        ) : null}
      </Link>
      <span className="text-fg-3 tabular shrink-0 text-xs max-sm:hidden">
        Archived {formatAgoAt(chat.archivedAt, now).toLowerCase()}
      </span>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          aria-label={`Restore ${label}`}
          onClick={bringBack}
          size="sm"
          variant="secondary"
        >
          <Icon icon={ArchiveRestoreIcon} />
          Restore
        </Button>
        <Button
          aria-label={`Delete ${label} forever`}
          onClick={remove}
          size="sm"
          variant="destructive-ghost"
        >
          <Icon icon={Delete02Icon} />
          <span className="max-sm:hidden">Delete forever</span>
        </Button>
      </div>
    </li>
  );
};

const ArchivedSkeleton = () => (
  <div className="flex flex-col gap-3 px-(--gutter) py-4">
    <Skeleton className="h-4 w-2/3" />
    <Skeleton className="h-4 w-1/2" />
    <Skeleton className="h-4 w-3/5" />
  </div>
);

export const ArchivedChats = () => {
  const [search, setSearch] = useState("");
  const deferred = useDeferredValue(search);
  const { data: chats } = useQuery(archivedChatsQuery(deferred));
  const manager = useChatManager();
  const [now] = useState(() => Date.now());
  const typeSearch = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setSearch(event.target.value),
    []
  );

  let body = (
    <ul
      aria-label="Archived chats"
      className="bg-background border-border overflow-hidden rounded-xl border"
    >
      {chats?.map((chat) => (
        <ArchivedRow chat={chat} key={chat._id} manager={manager} now={now} />
      ))}
    </ul>
  );
  if (chats === undefined) {
    body = <ArchivedSkeleton />;
  } else if (chats.length === 0) {
    body = deferred.trim() ? (
      <EmptyState
        description={`No archived chat has “${deferred.trim()}” in its name.`}
        icon={Search01Icon}
        title="Nothing found"
      />
    ) : (
      <EmptyState
        description="Archive a chat from its ⋯ menu in the sidebar to put it away without losing anything. It shows up here."
        icon={Archive02Icon}
        title="No archived chats"
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="relative w-[min(360px,100%)]">
        <Icon
          aria-hidden="true"
          className="text-fg-3 pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
          icon={Search01Icon}
        />
        <Input
          aria-label="Search archived chats"
          className="pl-8"
          onChange={typeSearch}
          placeholder="Search archived chats"
          type="search"
          value={search}
        />
      </div>
      {body}
      {manager.dialogs}
    </div>
  );
};
