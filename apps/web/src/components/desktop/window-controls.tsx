import { useEffect, useState } from "react";
import type { WindowAction } from "#/lib/desktop-window.ts";
import { isWindowMaximized, runWindowAction } from "#/lib/desktop-window.ts";

/** Windows 11 caption glyphs, 10px on a 1px pixel grid. */
const MinimizeGlyph = () => (
  <svg aria-hidden height="10" viewBox="0 0 10 10" width="10">
    <path d="M0 5.5h10" stroke="currentColor" />
  </svg>
);

const MaximizeGlyph = () => (
  <svg aria-hidden height="10" viewBox="0 0 10 10" width="10">
    <rect
      fill="none"
      height="9"
      rx="1"
      stroke="currentColor"
      width="9"
      x="0.5"
      y="0.5"
    />
  </svg>
);

const RestoreGlyph = () => (
  <svg aria-hidden height="10" viewBox="0 0 10 10" width="10">
    <rect
      fill="none"
      height="7"
      rx="1"
      stroke="currentColor"
      width="7"
      x="0.5"
      y="2.5"
    />
    <path
      d="M2.5 2.5v-.5a1.5 1.5 0 0 1 1.5-1.5h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-.5"
      fill="none"
      stroke="currentColor"
    />
  </svg>
);

const CloseGlyph = () => (
  <svg aria-hidden height="10" viewBox="0 0 10 10" width="10">
    <path d="M.5.5l9 9m0-9l-9 9" stroke="currentColor" />
  </svg>
);

const useWindowState = () => {
  const [maximized, setMaximized] = useState(false);
  const [focused, setFocused] = useState(true);
  useEffect(() => {
    const listeners = new AbortController();
    const { signal } = listeners;
    const sync = async () => {
      setMaximized(await isWindowMaximized());
    };
    // Maximizing or restoring resizes the page; the window says which it is.
    window.addEventListener("resize", sync, { signal });
    window.addEventListener("focus", () => setFocused(true), { signal });
    window.addEventListener("blur", () => setFocused(false), { signal });
    sync();
    setFocused(document.hasFocus());
    return () => listeners.abort();
  }, []);
  return { focused, maximized };
};

const onAction = (action: WindowAction) => () => {
  runWindowAction(action);
};

/**
 * Minimize, maximize / restore and close, at the window's top right on
 * Windows and Linux (the window has no native title bar there). Sized and
 * coloured like Windows 11 caption buttons in the app's theme; desktop.css
 * places them and hides them on macOS, which keeps its traffic lights.
 */
export const WindowControls = () => {
  const { focused, maximized } = useWindowState();
  return (
    <div
      className="desktop-window-controls"
      data-focused={focused ? "" : undefined}
    >
      <button
        aria-label="Minimize"
        onClick={onAction("minimize")}
        tabIndex={-1}
        title="Minimize"
        type="button"
      >
        <MinimizeGlyph />
      </button>
      <button
        aria-label={maximized ? "Restore" : "Maximize"}
        onClick={onAction("toggle_maximize")}
        tabIndex={-1}
        title={maximized ? "Restore Down" : "Maximize"}
        type="button"
      >
        {maximized ? <RestoreGlyph /> : <MaximizeGlyph />}
      </button>
      <button
        aria-label="Close"
        data-close
        onClick={onAction("close")}
        tabIndex={-1}
        title="Close"
        type="button"
      >
        <CloseGlyph />
      </button>
    </div>
  );
};
