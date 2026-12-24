import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";

/** TanStack Router's position in the window history (0 is the first page). */
const INDEX_KEY = "__TSR_index";

const indexOf = (state: unknown): number => {
  const value = (state as Record<string, unknown> | null)?.[INDEX_KEY];
  return typeof value === "number" ? value : 0;
};

/**
 * Back and forward through the app's own pages, for the desktop title bar's
 * arrows: back stops at the first page (never the loading page before it),
 * forward only after going back. A new page drops the pages ahead of it, as
 * in a browser.
 */
export const useAppHistory = () => {
  const { history } = useRouter();
  const [position, setPosition] = useState(() => {
    const index = indexOf(history.location.state);
    return { furthest: index, index };
  });

  useEffect(
    () =>
      history.subscribe(({ action, location }) => {
        const index = indexOf(location.state);
        setPosition((previous) => ({
          furthest:
            action.type === "PUSH" ? index : Math.max(previous.furthest, index),
          index,
        }));
      }),
    [history]
  );

  const back = useCallback(() => history.back(), [history]);
  const forward = useCallback(() => history.forward(), [history]);
  return {
    back,
    canGoBack: position.index > 0,
    canGoForward: position.index < position.furthest,
    forward,
  };
};
