import { useCallback, useMemo, useState } from "react";
import type { InboxItem } from "#/lib/mock-inbox.ts";
import { mockInbox } from "#/lib/mock-inbox.ts";
import { YOU_ID } from "#/lib/mock-thread.ts";

export type Resolution = "approved" | "denied" | "retried";

export interface Reply {
  authorId: string;
  id: string;
  text: string;
}

/** Canned acknowledgement from the agent after you answer it (mock). */
const ACK = "Thanks, continuing with that. I'll post an update in the thread.";

// MOCK: all inbox interactions stay in local state for the page's lifetime.
export const useInbox = () => {
  const [items, setItems] = useState<InboxItem[]>(mockInbox);
  const [selectedId, setSelectedId] = useState<string | null>(
    mockInbox[0]?.id ?? null
  );
  const [resolutions, setResolutions] = useState<Record<string, Resolution>>(
    {}
  );
  const [replies, setReplies] = useState<Record<string, Reply[]>>({});

  const setRead = useCallback((id: string, read: boolean) => {
    setItems((current) =>
      current.map((item) =>
        item.id === id ? { ...item, unread: !read } : item
      )
    );
  }, []);

  const select = useCallback(
    (id: string) => {
      setSelectedId(id);
      setRead(id, true);
    },
    [setRead]
  );

  const markAllRead = useCallback(() => {
    setItems((current) => current.map((item) => ({ ...item, unread: false })));
  }, []);

  const resolve = useCallback((id: string, resolution: Resolution | null) => {
    setResolutions((current) => {
      if (resolution) {
        return { ...current, [id]: resolution };
      }
      return Object.fromEntries(
        Object.entries(current).filter(([key]) => key !== id)
      );
    });
  }, []);

  const reply = useCallback((item: InboxItem, text: string) => {
    const stamp = Date.now();
    setReplies((current) => ({
      ...current,
      [item.id]: [
        ...(current[item.id] ?? []),
        { id: `${stamp}-you`, authorId: YOU_ID, text },
        { id: `${stamp}-ack`, authorId: item.authorId, text: ACK },
      ],
    }));
  }, []);

  const selected = useMemo(
    () => items.find((item) => item.id === selectedId) ?? null,
    [items, selectedId]
  );
  const unreadCount = items.filter((item) => item.unread).length;

  return {
    items,
    selected,
    resolutions,
    replies,
    unreadCount,
    select,
    setRead,
    markAllRead,
    resolve,
    reply,
  };
};

export type InboxController = ReturnType<typeof useInbox>;
