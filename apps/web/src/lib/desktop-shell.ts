/**
 * What makes the desktop build (apps/desktop) behave like an app rather than
 * a web page in a window: no browser context menu, reload, print or
 * back-to-the-loading-page, links and images that don't drag, and one fixed
 * zoom level (no Ctrl/Cmd +, -, 0, Ctrl + wheel or pinch zoom). The look
 * lives in `desktop.css`, scoped to `html[data-desktop]`. Only used when
 * `IS_DESKTOP`.
 */

/** Where earlier versions kept a zoom level of the user's; cleared on launch. */
const ZOOM_STORAGE_KEY = "handoff:desktop-zoom";
/** The desktop app's one zoom level (110%): big, easy-to-read UI. */
export const DESKTOP_ZOOM = 1.1;
/** Mouse buttons 4 and 5 (back, forward). */
const BACK_BUTTON = 3;
const FORWARD_BUTTON = 4;
const MIDDLE_BUTTON = 1;

const SET_ZOOM_COMMAND = "plugin:webview|set_webview_zoom";

/** Where the selection, the text cursor and the browser menu still belong. */
const TEXT_TARGETS =
  "input, textarea, select, [contenteditable]:not([contenteditable='false']), [data-selectable], pre, code";

/** Browser shortcuts that would break the app: reload, print, save, source. */
const BLOCKED_MOD_KEYS = new Set(["r", "p", "s", "u"]);
const BLOCKED_KEYS = new Set([
  "F5",
  "F3",
  "F7",
  "BrowserBack",
  "BrowserForward",
]);

type Platform = "mac" | "windows" | "linux";

/**
 * Runs before first paint: marks `<html data-desktop="mac|windows|linux">`
 * and sets the fixed zoom level, also over a level an earlier version saved
 * (the webview keeps it), whose key it clears.
 */
export const desktopInitScript = `(function(){try{var u=navigator.userAgent;var r=document.documentElement;r.dataset.desktop=/Mac/.test(u)?"mac":/Windows/.test(u)?"windows":"linux";try{localStorage.removeItem("${ZOOM_STORAGE_KEY}");}catch(e){}var t=window.__TAURI_INTERNALS__;if(t){t.invoke("${SET_ZOOM_COMMAND}",{value:${DESKTOP_ZOOM}}).catch(function(){});}}catch(e){}})();`;

const platform = (): Platform => {
  const value = document.documentElement.dataset.desktop;
  if (value === "mac" || value === "windows") {
    return value;
  }
  return "linux";
};

const isTextTarget = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest(TEXT_TARGETS) !== null;

const hasSelection = (): boolean => {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed);
};

/** Only the app's own history: never back to the loading page before it. */
const canGoBack = (): boolean => {
  const state = window.history.state as { __TSR_index?: number } | null;
  return (state?.__TSR_index ?? 0) > 0;
};

const goBack = () => {
  if (canGoBack()) {
    window.history.back();
  }
};

/** Ctrl/Cmd with +, - or 0 would zoom the webview: the level is fixed. */
const ZOOM_KEYS = new Set(["=", "+", "-", "_", "0"]);

const onKeyDown = (event: KeyboardEvent) => {
  if (BLOCKED_KEYS.has(event.key)) {
    event.preventDefault();
    return;
  }
  const mod = platform() === "mac" ? event.metaKey : event.ctrlKey;
  if (
    event.altKey &&
    (event.key === "ArrowLeft" || event.key === "ArrowRight")
  ) {
    // Alt+arrows move the caret by word in text; elsewhere they would
    // navigate the browser history.
    if (!isTextTarget(event.target)) {
      event.preventDefault();
    }
    return;
  }
  if (!mod) {
    return;
  }
  if (
    ZOOM_KEYS.has(event.key) ||
    BLOCKED_MOD_KEYS.has(event.key.toLowerCase())
  ) {
    event.preventDefault();
  }
};

/** Ctrl + wheel and trackpad pinch would zoom the webview: the level is fixed. */
const onWheel = (event: WheelEvent) => {
  if (event.ctrlKey) {
    event.preventDefault();
  }
};

/** Safari-style pinch (macOS WebKit): no zoom either. */
const onGesture = (event: Event) => {
  event.preventDefault();
};

/** An element with the app's own right-click menu (ContextMenuTrigger). */
const hasOwnMenu = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest('[data-slot="context-menu-trigger"]') !== null;

/**
 * No webview menu (Reload, Inspect) on a right click, except over text and
 * where the app opens its own menu (that one prevents the webview's itself).
 */
const onContextMenu = (event: MouseEvent) => {
  if (
    isTextTarget(event.target) ||
    hasSelection() ||
    hasOwnMenu(event.target)
  ) {
    return;
  }
  event.preventDefault();
};

const onDragStart = (event: DragEvent) => {
  const { target } = event;
  if (!(target instanceof Element)) {
    return;
  }
  const dragsAnyway = target.closest("[draggable='true']") !== null;
  const isLinkOrImage =
    target instanceof HTMLImageElement || target.closest("a") !== null;
  if (isLinkOrImage && !dragsAnyway) {
    event.preventDefault();
  }
};

/** In-app links never open a second window or tab (Ctrl/Shift/middle click). */
const isInAppLink = (target: EventTarget | null): boolean => {
  const link =
    target instanceof Element
      ? target.closest<HTMLAnchorElement>("a[href]")
      : null;
  return link !== null && link.origin === window.location.origin;
};

const onClick = (event: MouseEvent) => {
  const opensElsewhere = event.ctrlKey || event.metaKey || event.shiftKey;
  if (opensElsewhere && isInAppLink(event.target)) {
    event.preventDefault();
  }
};

const onAuxClick = (event: MouseEvent) => {
  if (event.button === MIDDLE_BUTTON && isInAppLink(event.target)) {
    event.preventDefault();
  }
};

/** Mouse back/forward: the app's own history, never past its first page. */
const onMouseUp = (event: MouseEvent) => {
  if (event.button === BACK_BUTTON) {
    event.preventDefault();
    goBack();
  } else if (event.button === FORWARD_BUTTON) {
    event.preventDefault();
    window.history.forward();
  }
};

const onMouseDown = (event: MouseEvent) => {
  if (event.button === BACK_BUTTON || event.button === FORWARD_BUTTON) {
    event.preventDefault();
  }
};

/** Installs the app behaviours; returns the uninstall. */
export const installDesktopShell = (): (() => void) => {
  const listeners = new AbortController();
  const { signal } = listeners;
  const capture = { capture: true, signal };
  window.addEventListener("keydown", onKeyDown, capture);
  window.addEventListener("wheel", onWheel, { ...capture, passive: false });
  window.addEventListener("gesturestart", onGesture, capture);
  window.addEventListener("gesturechange", onGesture, capture);
  window.addEventListener("contextmenu", onContextMenu, capture);
  window.addEventListener("dragstart", onDragStart, capture);
  window.addEventListener("click", onClick, capture);
  window.addEventListener("auxclick", onAuxClick, capture);
  window.addEventListener("mousedown", onMouseDown, capture);
  window.addEventListener("mouseup", onMouseUp, capture);
  return () => listeners.abort();
};
