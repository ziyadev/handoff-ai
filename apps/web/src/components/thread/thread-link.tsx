import { Link } from "@tanstack/react-router";
import type { ComponentProps, MouseEvent } from "react";
import { createContext, useCallback, useContext } from "react";
import { usePreferences } from "#/lib/preferences.ts";

// "Open threads in: Side panel" (Settings > Preferences): thread links in the
// lists open the sheet rendered by ThreadPeekProvider (thread-peek.tsx) instead
// of navigating. Modifier-clicks and middle clicks still open the real route.

export interface ThreadPeekValue {
  open: (threadId: string) => void;
}

export const ThreadPeekContext = createContext<ThreadPeekValue | null>(null);

type ThreadLinkProps = Omit<ComponentProps<"a">, "href"> & {
  hash?: string;
  threadId: string;
};

const isPlainLeftClick = (event: MouseEvent) =>
  event.button === 0 &&
  !event.defaultPrevented &&
  !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);

/**
 * A link to a thread that follows the "Open threads in" preference: a side
 * panel (default) or the full page.
 */
export const ThreadLink = ({
  threadId,
  hash,
  onClick,
  target,
  ...props
}: ThreadLinkProps) => {
  const peek = useContext(ThreadPeekContext);
  const { preferences } = usePreferences();
  const asPanel = peek !== null && preferences.openThreadsIn === "drawer";
  const handleClick = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event);
      if (asPanel && !target && isPlainLeftClick(event)) {
        event.preventDefault();
        peek.open(threadId);
      }
    },
    [asPanel, onClick, peek, target, threadId]
  );
  return (
    <Link
      hash={hash}
      onClick={handleClick}
      params={{ threadId }}
      target={target}
      to="/threads/$threadId"
      {...props}
    />
  );
};
