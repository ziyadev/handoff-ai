import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import type { ReactNode } from "react";
import { createContext, useContext, useMemo } from "react";
import { StatusIcon } from "#/components/status-icon.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import type { TaskTitles } from "#/lib/task-refs.ts";
import type { ThreadRef } from "#/lib/thread-types.ts";
import {
  listStatusGlyph,
  listStatusLabel,
  threadParam,
  toListStatus,
} from "#/lib/threads.ts";

// A message that names another thread ("fixed in HND-12") links the key and,
// below the message, shows a small card with that thread's live status. Keys
// are resolved in one batch query for the whole thread; unknown keys stay text.

/** `HND-12` not glued to a word, path, branch name, email or domain. */
export const THREAD_REF = /(?<![\w/@.-])HND-(?<n>\d{1,9})(?![\w@-]|\.\w)/giu;

const URL_TEXT = /https?:\/\/\S+/giu;
const MAX_KEYS = 40;
const MAX_CARDS = 3;

/** Unique upper-case keys in `text`, in order, outside code spans and URLs. */
export const threadRefKeys = (text: string): string[] => {
  const keys = new Set<string>();
  const plain = text
    .split("`")
    .filter((_, index) => index % 2 === 0)
    .join(" ")
    .replace(URL_TEXT, " ");
  for (const match of plain.matchAll(THREAD_REF)) {
    keys.add(`HND-${match.groups?.n ?? ""}`);
  }
  return [...keys];
};

interface ThreadRefsValue {
  byKey: Map<string, ThreadRef>;
  selfKey: string;
}

const ThreadRefsContext = createContext<ThreadRefsValue | null>(null);

export const ThreadRefsProvider = ({
  children,
  selfKey,
  texts,
}: {
  children: ReactNode;
  selfKey: string;
  texts: readonly string[];
}) => {
  const self = selfKey.toUpperCase();
  const keys = useMemo(() => {
    // Newest messages first, so recent mentions always make the cap.
    const all = new Set<string>();
    for (const text of [...texts].reverse()) {
      for (const key of threadRefKeys(text)) {
        if (key !== self) {
          all.add(key);
        }
      }
    }
    return [...all].slice(0, MAX_KEYS).sort();
  }, [self, texts]);
  const { data } = useQuery(
    convexQuery(api.threads.refs, keys.length > 0 ? { keys } : "skip")
  );
  const value = useMemo(
    () => ({
      byKey: new Map((data ?? []).map((item) => [item.key, item])),
      selfKey: self,
    }),
    [data, self]
  );
  return (
    <ThreadRefsContext.Provider value={value}>
      {children}
    </ThreadRefsContext.Provider>
  );
};

const resolved = (
  context: ThreadRefsValue | null,
  key: string
): ThreadRef | undefined =>
  context && key !== context.selfKey ? context.byKey.get(key) : undefined;

/**
 * The names of the tasks the messages here mention (lib/task-refs.ts), or
 * `null` outside a provider.
 */
export const useTaskTitles = (): TaskTitles | null => {
  const context = useContext(ThreadRefsContext);
  return useMemo(
    () =>
      context
        ? {
            selfKey: context.selfKey,
            titleOf: (key: string) => context.byKey.get(key)?.title,
          }
        : null,
    [context]
  );
};

/**
 * A task code in one-line text: the task's name, linked, once it is known
 * to exist (codes are for links and Details, not for reading); the code as
 * typed until then.
 */
export const ThreadRefInline = ({
  label,
  refKey,
}: {
  label: string;
  refKey: string;
}) => {
  const ref = resolved(useContext(ThreadRefsContext), refKey);
  if (!ref) {
    return label;
  }
  return (
    <ThreadLink
      className="text-fg-2 hover:text-foreground focus-visible:ring-ring decoration-border-strong rounded-sm underline underline-offset-3 outline-none focus-visible:ring-2"
      threadId={threadParam(ref.key)}
      title={ref.key}
    >
      {ref.title}
    </ThreadLink>
  );
};

/** Cards for the threads a message mentions (first 3, then "+N more"). */
export const ThreadRefCards = ({ text }: { text: string }) => {
  const context = useContext(ThreadRefsContext);
  const refs = threadRefKeys(text)
    .map((key) => resolved(context, key))
    .filter((ref): ref is ThreadRef => ref !== undefined);
  if (refs.length === 0) {
    return null;
  }
  const shown = refs.slice(0, MAX_CARDS);
  const more = refs.length - shown.length;
  return (
    <ul
      aria-label="Referenced tasks"
      className="mt-1.5 flex max-w-[420px] flex-col gap-1"
    >
      {shown.map((ref) => {
        const status = toListStatus(ref.status, ref.attention);
        const label = listStatusLabel[status];
        return (
          <li key={ref.key}>
            <ThreadLink
              aria-label={`${ref.key} ${ref.title}, ${label}`}
              className={cn(
                "border-border bg-background hover:bg-surface-2 focus-visible:ring-ring flex h-8 items-center gap-2 rounded-md border px-2.5 transition-colors outline-none focus-visible:ring-2"
              )}
              threadId={threadParam(ref.key)}
            >
              <StatusIcon
                className="size-3.5 shrink-0"
                status={listStatusGlyph[status]}
              />
              <span className="text-fg-3 shrink-0 font-mono text-[12px]">
                {ref.key}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm">
                {ref.title}
              </span>
              <span className="text-fg-3 shrink-0 text-xs">{label}</span>
            </ThreadLink>
          </li>
        );
      })}
      {more > 0 ? <li className="text-fg-3 text-xs">+{more} more</li> : null}
    </ul>
  );
};
