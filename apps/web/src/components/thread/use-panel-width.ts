import type {
  CSSProperties,
  KeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { LocalStore } from "#/lib/local-store.ts";
import {
  asBoolean,
  createLocalStore,
  useLocalStore,
} from "#/lib/local-store.ts";

// Resizable side panels (thread "In this thread" aside, session sheet,
// workspace conversation column).
// While dragging, the width is written straight to a CSS variable on the
// container (rAF-throttled) so React never re-renders per pixel; the value is
// committed to state and localStorage on pointerup.

export const PANEL_WIDTH_VAR = "--panel-w";

const KEY_STEP = 16;
const KEY_STEP_LARGE = 64;
/** From the rail, drag this far before the panel springs open. */
const EXPAND_DRAG = 40;
/** Viewport assumed on the server; the client re-clamps after hydration. */
const SERVER_VIEWPORT = 1440;
/** After hydration has applied the stored width, start animating changes. */
const READY_DELAY_MS = 120;

export interface PanelWidthConfig {
  defaultWidth: number;
  /** Upper bound for a viewport width. */
  maxWidth: (viewport: number) => number;
  minWidth: number;
  /** Rail width when collapsed; omit for panels that can't collapse. */
  railWidth?: number;
  /**
   * Which edge of the screen the panel sits on (default "right"). A right
   * panel grows as its left-edge handle moves left; a left panel the opposite.
   */
  side?: "left" | "right";
  /** Dragging narrower than this snaps to the rail (needs `railWidth`). */
  snapWidth?: number;
  storageKey: string;
}

interface StoredWidth {
  collapsed: boolean;
  width: number;
}

const stores = new Map<string, LocalStore<StoredWidth>>();

const validateStored = (raw: unknown): Partial<StoredWidth> => {
  if (typeof raw !== "object" || raw === null) {
    return {};
  }
  const { width, collapsed } = raw as Record<string, unknown>;
  const result: Partial<StoredWidth> = {};
  if (typeof width === "number" && Number.isFinite(width) && width > 0) {
    result.width = Math.round(width);
  }
  const isCollapsed = asBoolean(collapsed);
  if (isCollapsed !== undefined) {
    result.collapsed = isCollapsed;
  }
  return result;
};

const storeFor = (key: string, defaults: StoredWidth) => {
  const existing = stores.get(key);
  if (existing) {
    return existing;
  }
  const store = createLocalStore(key, defaults, validateStored);
  stores.set(key, store);
  return store;
};

const subscribeViewport = (onChange: () => void) => {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
};
const viewportSnapshot = () => window.innerWidth;
const serverViewport = () => SERVER_VIEWPORT;

interface DragState {
  collapsed: boolean;
  frame: number;
  startCollapsed: boolean;
  startWidth: number;
  startX: number;
  width: number;
}

const setBodyDragging = (dragging: boolean) => {
  document.body.classList.toggle("select-none", dragging);
  document.body.style.cursor = dragging ? "col-resize" : "";
};

/** Width + collapse state for a right-hand panel, with drag and keyboard resizing. */
export const usePanelWidth = <T extends HTMLElement = HTMLDivElement>({
  defaultWidth,
  maxWidth,
  minWidth,
  railWidth,
  side = "right",
  snapWidth = minWidth,
  storageKey,
}: PanelWidthConfig) => {
  /** +1 when moving the pointer / arrow right widens the panel. */
  const direction = side === "left" ? 1 : -1;
  const defaults = useMemo<StoredWidth>(
    () => ({ width: defaultWidth, collapsed: false }),
    [defaultWidth]
  );
  const store = storeFor(storageKey, defaults);
  // Server snapshot = defaults, so hydration matches and the stored value
  // applies right after.
  const [stored, patch] = useLocalStore(store, defaults);
  const viewport = useSyncExternalStore(
    subscribeViewport,
    viewportSnapshot,
    serverViewport
  );
  const max = Math.max(minWidth, Math.round(maxWidth(viewport)));
  const clamp = useCallback(
    (value: number) => Math.round(Math.min(Math.max(value, minWidth), max)),
    [max, minWidth]
  );
  const width = clamp(stored.width);
  const canCollapse = railWidth !== undefined;
  const collapsed = canCollapse && stored.collapsed;

  const containerRef = useRef<T>(null);
  const dragRef = useRef<DragState | null>(null);
  /** Collapse preview while dragging (null when idle). */
  const [preview, setPreview] = useState<boolean | null>(null);
  const dragging = preview !== null;
  const shownCollapsed = preview ?? collapsed;
  const renderedWidth = shownCollapsed && railWidth ? railWidth : width;

  // Animate width changes only after the stored width has been applied, so a
  // reload never animates from the default.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), READY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(
    () => () => {
      if (dragRef.current) {
        setBodyDragging(false);
      }
    },
    []
  );

  const setCollapsed = useCallback(
    (next: boolean) => patch({ collapsed: next }),
    [patch]
  );
  const toggle = useCallback(
    () => patch({ collapsed: !store.get().collapsed }),
    [patch, store]
  );
  const reset = useCallback(
    () => patch({ width: defaultWidth, collapsed: false }),
    [defaultWidth, patch]
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = {
        startX: event.clientX,
        startWidth: renderedWidth,
        startCollapsed: shownCollapsed,
        width: renderedWidth,
        collapsed: shownCollapsed,
        frame: 0,
      };
      setPreview(shownCollapsed);
      setBodyDragging(true);
    },
    [renderedWidth, shownCollapsed]
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag) {
        return;
      }
      const raw = drag.startWidth + direction * (event.clientX - drag.startX);
      let nextCollapsed = false;
      if (railWidth !== undefined) {
        const threshold = drag.startCollapsed
          ? railWidth + EXPAND_DRAG
          : snapWidth;
        nextCollapsed = raw < threshold;
      }
      drag.width =
        nextCollapsed && railWidth !== undefined ? railWidth : clamp(raw);
      if (nextCollapsed !== drag.collapsed) {
        drag.collapsed = nextCollapsed;
        setPreview(nextCollapsed);
      }
      if (!drag.frame) {
        drag.frame = requestAnimationFrame(() => {
          drag.frame = 0;
          containerRef.current?.style.setProperty(
            PANEL_WIDTH_VAR,
            `${drag.width}px`
          );
        });
      }
    },
    [clamp, direction, railWidth, snapWidth]
  );

  const endDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    cancelAnimationFrame(drag.frame);
    dragRef.current = null;
    setBodyDragging(false);
    const next: Partial<StoredWidth> = { collapsed: drag.collapsed };
    if (!drag.collapsed) {
      next.width = drag.width;
    }
    containerRef.current?.style.setProperty(
      PANEL_WIDTH_VAR,
      `${drag.collapsed && railWidth ? railWidth : drag.width}px`
    );
    patch(next);
    setPreview(null);
  }, [patch, railWidth]);

  const resizeBy = useCallback(
    (delta: number) => {
      if (collapsed) {
        if (delta > 0) {
          patch({ collapsed: false, width: clamp(minWidth) });
        }
        return;
      }
      patch({ width: clamp(width + delta) });
    },
    [clamp, collapsed, minWidth, patch, width]
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
      switch (event.key) {
        case "ArrowLeft":
          resizeBy(-direction * step);
          break;
        case "ArrowRight":
          resizeBy(direction * step);
          break;
        case "Home":
          patch({ collapsed: false, width: minWidth });
          break;
        case "End":
          patch({ collapsed: false, width: max });
          break;
        case "Enter":
          if (!canCollapse) {
            return;
          }
          toggle();
          break;
        default:
          return;
      }
      event.preventDefault();
    },
    [canCollapse, direction, max, minWidth, patch, resizeBy, toggle]
  );

  const style = useMemo(
    () => ({ [PANEL_WIDTH_VAR]: `${renderedWidth}px` }) as CSSProperties,
    [renderedWidth]
  );

  const handleProps = {
    dragging,
    max,
    min: railWidth ?? minWidth,
    now: renderedWidth,
    onDoubleClick: reset,
    onKeyDown,
    onPointerDown,
    onPointerEnd: endDrag,
    onPointerMove,
  };

  return {
    collapsed: shownCollapsed,
    containerRef,
    /** Whether width changes should animate (off while dragging and before hydration). */
    animate: ready && !dragging,
    dragging,
    handleProps,
    reset,
    setCollapsed,
    style,
    toggle,
    width: renderedWidth,
  };
};

export type PanelHandleProps = ReturnType<typeof usePanelWidth>["handleProps"];
