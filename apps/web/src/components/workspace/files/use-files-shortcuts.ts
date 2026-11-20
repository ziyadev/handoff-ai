import { useEffect, useSyncExternalStore } from "react";
import { isTypingTarget } from "#/hooks/use-go-shortcuts.ts";

// Keyboard for the Files tab (mounted only while the tab is active):
// - ⌘P / Ctrl+P opens quick open. It overrides the browser's Print while the
//   Files tab is showing (the page owns this chord here, like VS Code web).
// - Alt+W closes the active editor tab. Browsers reserve ⌘W / Ctrl+W (they
//   close the browser tab before the page sees them), so ⌘W / Ctrl+W are only
//   honoured where they reach the page (an installed PWA window).

const MAC_PLATFORM = /Mac|iPhone|iPad/u;
const subscribeNoop = () => () => undefined;

/** "⌘" on Apple platforms, "Ctrl" elsewhere (SSR + hydration render "⌘"). */
export const useModKey = () =>
  useSyncExternalStore(
    subscribeNoop,
    () => (MAC_PLATFORM.test(navigator.platform) ? "⌘" : "Ctrl"),
    () => "⌘"
  );

export const CLOSE_TAB_HINT = "Alt W";

const isQuickOpenKey = (event: KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) &&
  !event.shiftKey &&
  !event.altKey &&
  event.code === "KeyP";

const isCloseTabKey = (event: KeyboardEvent) =>
  event.code === "KeyW" &&
  !event.shiftKey &&
  (event.altKey || event.metaKey || event.ctrlKey);

export const useFilesShortcuts = ({
  onCloseTab,
  onQuickOpen,
}: {
  /** Undefined when no file is open. */
  onCloseTab: (() => void) | undefined;
  onQuickOpen: () => void;
}) => {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return;
      }
      if (isQuickOpenKey(event)) {
        event.preventDefault();
        onQuickOpen();
        return;
      }
      if (onCloseTab && isCloseTabKey(event) && !isTypingTarget(event.target)) {
        event.preventDefault();
        onCloseTab();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCloseTab, onQuickOpen]);
};
