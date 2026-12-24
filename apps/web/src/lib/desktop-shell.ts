/**
 * What makes the desktop build (apps/desktop) behave like an app rather than
 * a web page in a window: no browser context menu, reload, print or
 * back-to-the-loading-page, links and images that don't drag, and an app zoom
 * level (Ctrl/Cmd +, -, 0) kept between launches. The look lives in
 * `desktop.css`, scoped to `html[data-desktop]`. Only used when `IS_DESKTOP`.
 */

/** localStorage key of the zoom level (the origin is the same every launch). */
const ZOOM_STORAGE_KEY = "handoff:desktop-zoom";
/** Chrome's zoom steps. */
const ZOOM_STEPS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;
/** The desktop app opens zoomed in (125%): big, easy-to-read UI. Ctrl+0 comes back here. */
const DEFAULT_ZOOM = 1.25;
/** Pixels of Ctrl + wheel (or pinch) per zoom step. */
const WHEEL_STEP_PX = 100;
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

interface TauriInternals {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}

const tauri = (): TauriInternals | undefined =>
  (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
    .__TAURI_INTERNALS__;

/**
 * Runs before first paint: marks `<html data-desktop="mac|windows|linux">`
 * and puts the saved zoom level back.
 */
export const desktopInitScript = `(function(){try{var u=navigator.userAgent;var r=document.documentElement;r.dataset.desktop=/Mac/.test(u)?"mac":/Windows/.test(u)?"windows":"linux";var z=parseFloat(localStorage.getItem("${ZOOM_STORAGE_KEY}")||"");if(!(z>0)){z=${DEFAULT_ZOOM};}var t=window.__TAURI_INTERNALS__;if(z!==1&&t){t.invoke("${SET_ZOOM_COMMAND}",{value:z}).catch(function(){});}}catch(e){}})();`;

const platform = (): Platform => {
  const value = document.documentElement.dataset.desktop;
  if (value === "mac" || value === "windows") {
    return value;
  }
  return "linux";
};

const readZoom = (): number => {
  try {
    const value = Number.parseFloat(
      localStorage.getItem(ZOOM_STORAGE_KEY) ?? ""
    );
    return value > 0 ? value : DEFAULT_ZOOM;
  } catch {
    return DEFAULT_ZOOM;
  }
};

const applyZoom = async (value: number): Promise<void> => {
  try {
    localStorage.setItem(ZOOM_STORAGE_KEY, String(value));
  } catch {
    // Private storage off: the level still applies for this launch.
  }
  await tauri()
    ?.invoke(SET_ZOOM_COMMAND, { value })
    .catch(() => undefined);
};

/** The next zoom step in `direction` (1 in, -1 out) from `current`. */
export const nextZoom = (current: number, direction: 1 | -1): number => {
  if (direction > 0) {
    return ZOOM_STEPS.find((step) => step > current + 0.001) ?? current;
  }
  return (
    [...ZOOM_STEPS].reverse().find((step) => step < current - 0.001) ?? current
  );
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

const zoomBy = (direction: 1 | -1) =>
  applyZoom(nextZoom(readZoom(), direction));

const zoomKey = (key: string): 1 | -1 | 0 | null => {
  if (key === "=" || key === "+") {
    return 1;
  }
  if (key === "-" || key === "_") {
    return -1;
  }
  if (key === "0") {
    return 0;
  }
  return null;
};

const handleZoomKey = (event: KeyboardEvent): boolean => {
  const zoom = zoomKey(event.key);
  if (zoom === null) {
    return false;
  }
  event.preventDefault();
  if (zoom === 0) {
    applyZoom(DEFAULT_ZOOM);
  } else {
    zoomBy(zoom);
  }
  return true;
};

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
  if (handleZoomKey(event)) {
    return;
  }
  if (BLOCKED_MOD_KEYS.has(event.key.toLowerCase())) {
    event.preventDefault();
  }
};

let wheelDelta = 0;
const onWheel = (event: WheelEvent) => {
  if (!event.ctrlKey) {
    return;
  }
  // Ctrl + wheel and trackpad pinch: the app's zoom, in whole steps.
  event.preventDefault();
  wheelDelta += event.deltaY;
  if (Math.abs(wheelDelta) < WHEEL_STEP_PX) {
    return;
  }
  zoomBy(wheelDelta < 0 ? 1 : -1);
  wheelDelta = 0;
};

const onContextMenu = (event: MouseEvent) => {
  if (isTextTarget(event.target) || hasSelection()) {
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
  window.addEventListener("contextmenu", onContextMenu, capture);
  window.addEventListener("dragstart", onDragStart, capture);
  window.addEventListener("click", onClick, capture);
  window.addEventListener("auxclick", onAuxClick, capture);
  window.addEventListener("mousedown", onMouseDown, capture);
  window.addEventListener("mouseup", onMouseUp, capture);
  return () => listeners.abort();
};
