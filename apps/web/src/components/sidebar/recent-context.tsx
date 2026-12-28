import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import type { ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import type { ThreadPeekValue } from "#/components/thread/thread-link.tsx";
import { ThreadPeekContext } from "#/components/thread/thread-link.tsx";
import type { RecentSections } from "#/lib/recent-threads.ts";
import {
  flattenSections,
  recentThreadsQuery,
  steppedKey,
  toSections,
} from "#/lib/recent-threads.ts";
import { prefetchThread } from "#/lib/thread-prefetch.ts";
import { keyFromParam, threadParam } from "#/lib/threads.ts";

// The viewer's recent tasks (needs you, pinned, latest), shared by the J / K
// shortcuts, the command palette, the Tasks row's count and the read marks.
// The sidebar lists chats only; this lives above it so every page has them.

interface RecentThreadsValue {
  /** Key of the thread page that is open; null on any other page. */
  activeKey: string | null;
  /** Undefined while loading. */
  sections: RecentSections | undefined;
  /** Opens the thread `delta` rows down (negative: up) from the open one. */
  step: (delta: number) => void;
}

const RecentThreadsContext = createContext<RecentThreadsValue | null>(null);

export const useRecentThreads = (): RecentThreadsValue => {
  const value = useContext(RecentThreadsContext);
  if (!value) {
    throw new Error("useRecentThreads needs a RecentThreadsProvider.");
  }
  return value;
};

const THREAD_PATH = /^\/threads\/(?<id>[^/]+)/u;

const useActiveThreadKey = () =>
  useLocation({
    select: ({ pathname }) => {
      const id = THREAD_PATH.exec(pathname)?.groups?.id;
      return id === undefined ? null : keyFromParam(id);
    },
  });

/** Marks the open thread read: on opening it, and when a reply arrives. */
const useMarkActiveRead = (activeKey: string | null, unread: boolean) => {
  const markRead = useMutation(api.nav.markRead);
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!activeKey) {
      opened.current = null;
      return;
    }
    const mark = () => {
      const isNew = opened.current !== activeKey;
      if (document.visibilityState !== "visible" || !(isNew || unread)) {
        return;
      }
      opened.current = activeKey;
      markRead({ key: activeKey }).catch(() => {
        // Best effort: the dot stays until the thread is opened again.
      });
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [activeKey, markRead, unread]);
  return markRead;
};

export const RecentThreadsProvider = ({
  children,
}: {
  children: ReactNode;
}) => {
  const { data } = useQuery(recentThreadsQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const activeKey = useActiveThreadKey();
  const sections = useMemo(() => data && toSections(data), [data]);

  // What the callbacks below read, so they never change.
  const latest = useRef({ activeKey, sections });
  useEffect(() => {
    latest.current = { activeKey, sections };
  }, [activeKey, sections]);

  const step = useCallback(
    (delta: number) => {
      const now = latest.current;
      const keys = now.sections
        ? flattenSections(now.sections).map((row) => row.key)
        : [];
      const key = steppedKey(keys, now.activeKey, delta);
      if (!key) {
        return;
      }
      navigate({
        to: "/threads/$threadId",
        params: { threadId: threadParam(key) },
      });
      // Have the one after it ready for the next press.
      const following = steppedKey(keys, key, delta);
      if (following) {
        prefetchThread(queryClient, following, { hover: true });
      }
    },
    [navigate, queryClient]
  );

  const activeUnread =
    activeKey !== null &&
    (data?.some((row) => row.key === activeKey && row.unread) ?? false);
  const markRead = useMarkActiveRead(activeKey, activeUnread);

  // Opening a thread in the side panel reads it too, without a page change.
  const peek = useContext(ThreadPeekContext);
  const readingPeek = useMemo<ThreadPeekValue | null>(
    () =>
      peek && {
        open: (threadId) => {
          peek.open(threadId);
          const key = keyFromParam(threadId);
          if (key) {
            markRead({ key }).catch(() => undefined);
          }
        },
      },
    [markRead, peek]
  );

  const value = useMemo(
    () => ({ activeKey, sections, step }),
    [activeKey, sections, step]
  );
  return (
    <RecentThreadsContext.Provider value={value}>
      <ThreadPeekContext.Provider value={readingPeek}>
        {children}
      </ThreadPeekContext.Provider>
    </RecentThreadsContext.Provider>
  );
};
