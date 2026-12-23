import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import type { AppPath } from "#/components/nav-items.ts";
import { goTargets } from "#/components/nav-items.ts";

const CHORD_TIMEOUT_MS = 1200;
/**
 * Single-letter shortcuts stay off for this long after typing in a field or
 * leaving one. A composer that blurs or disables itself on send, or the first
 * letters of a sentence typed just after focus is lost, must not read as
 * `G` then `D` (go to Home).
 */
const TYPING_GRACE_MS = 1000;
/** A press inside the composer this recent counts as typing there (focus may land late). */
const COMPOSER_PRESS_GRACE_MS = 1000;
const BROWSE_KEYS = new Set(["j", "k"]);
const EDITABLE_SELECTOR =
  "input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox]";
const COMPOSER_SELECTOR = '[data-slot="composer"]';

interface ShellShortcutHandlers {
  onNewThread: () => void;
  onOpenPalette: () => void;
  onOpenShortcuts: () => void;
  /** Opens the thread below (1) or above (-1) in the sidebar. */
  onStepThread: (delta: number, options?: { focusRow: boolean }) => void;
  onToggleSidebar: () => void;
}

export const isTypingTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable ||
    target.closest("[role=dialog],[role=menu],[role=textbox],[cmdk-root]") !==
      null
  );
};

const isEditableElement = (element: Element | null) =>
  element?.closest(`${EDITABLE_SELECTOR},${COMPOSER_SELECTOR}`) !== null;

/** Moves focus to the page's composer, if it has one. */
const focusComposer = () => {
  const field = document.querySelector<HTMLElement>(
    `${COMPOSER_SELECTOR} textarea:not(:disabled)`
  );
  field?.focus();
};

/** True when focus sits in an editable region or the composer wrapper. */
const isFocusInEditable = () => isEditableElement(document.activeElement);

const isInComposer = (target: EventTarget | null) =>
  target instanceof Element && target.closest(COMPOSER_SELECTOR) !== null;

const hasModifier = (event: KeyboardEvent) =>
  event.metaKey || event.ctrlKey || event.altKey;

const isPaletteChord = (event: KeyboardEvent, key: string) =>
  key === "k" && (event.metaKey || event.ctrlKey);

/**
 * Alt+Down / Alt+Up, which also work from the composer: 1, -1, or 0 for any
 * other key and inside dialogs and menus.
 */
const threadStep = (event: KeyboardEvent) => {
  const isPlainAlt =
    event.altKey && !(event.metaKey || event.ctrlKey || event.shiftKey);
  if (
    !isPlainAlt ||
    event.defaultPrevented ||
    (event.target instanceof Element &&
      event.target.closest("[role=dialog],[role=menu],[cmdk-root],select"))
  ) {
    return 0;
  }
  if (event.key === "ArrowDown") {
    return 1;
  }
  return event.key === "ArrowUp" ? -1 : 0;
};

const goHint = goTargets
  .map((item) => `${item.goKey?.toUpperCase()} ${item.label}`)
  .join(" · ");

const showGoHint = () => {
  toast(`Go to… ${goHint}`, { id: "go-hint", duration: CHORD_TIMEOUT_MS });
};

const goTargetFor = (key: string): AppPath | undefined =>
  goTargets.find((item) => item.goKey === key)?.to;

interface KeyHandlerContext extends ShellShortcutHandlers {
  endChord: () => void;
  isBrowsing: () => boolean;
  isChordPending: () => boolean;
  isComposerPressRecent: () => boolean;
  isTypingRecently: () => boolean;
  navigateTo: (to: AppPath) => void;
  /** `J` / `K`: a step that keeps focus on the list. */
  onBrowse: (delta: number) => void;
  /** Hands focus from the list to the open thread's composer. */
  onReply: () => void;
  startChord: () => void;
}

// Builds the window keydown handler. Kept outside the hook so each branch
// stays small: ⌘K, then ignore modified / typing keys, then chord or single key.
const createKeyHandler = (ctx: KeyHandlerContext) => {
  const singleKey: Record<string, () => void> = {
    g: () => {
      showGoHint();
      ctx.startChord();
    },
    "[": ctx.onToggleSidebar,
    "?": ctx.onOpenShortcuts,
    "/": ctx.onOpenPalette,
    c: ctx.onNewThread,
    j: () => ctx.onBrowse(1),
    k: () => ctx.onBrowse(-1),
    r: ctx.onReply,
  };

  const finishChord = (key: string) => {
    const to = goTargetFor(key);
    ctx.endChord();
    if (to) {
      ctx.navigateTo(to);
    }
    return to !== undefined;
  };

  return (event: KeyboardEvent) => {
    const key = event.key.toLowerCase();
    if (isPaletteChord(event, key)) {
      event.preventDefault();
      ctx.onOpenPalette();
      return;
    }
    const step = threadStep(event);
    if (step !== 0) {
      event.preventDefault();
      ctx.onStepThread(step);
      return;
    }
    if (
      hasModifier(event) ||
      event.isComposing ||
      event.repeat ||
      isTypingTarget(event.target) ||
      isFocusInEditable() ||
      ctx.isComposerPressRecent()
    ) {
      return;
    }
    if (ctx.isTypingRecently()) {
      ctx.endChord();
      return;
    }
    // The focused row is the open thread, so Enter goes on into it.
    if (event.key === "Enter" && ctx.isBrowsing()) {
      event.preventDefault();
      ctx.onReply();
      return;
    }
    const handled = ctx.isChordPending()
      ? finishChord(key)
      : runSingleKey(singleKey, key);
    if (handled) {
      event.preventDefault();
    }
  };
};

const runSingleKey = (map: Record<string, () => void>, key: string) => {
  const handler = map[key];
  if (!handler) {
    return false;
  }
  handler();
  return true;
};

// DESIGN.md 8.3 keyboard: ⌘K palette, `G` then a letter, `[` sidebar, `?` help,
// `C` new thread, `/` search, `J` / `K` (or Alt+Down / Up) next / previous
// thread of the sidebar, `R` (or Enter after `J` / `K`) reply.
export const useShellShortcuts = ({
  onOpenPalette,
  onToggleSidebar,
  onOpenShortcuts,
  onNewThread,
  onStepThread,
}: ShellShortcutHandlers) => {
  const navigate = useNavigate();
  const pendingGo = useRef<number | null>(null);
  const lastTypingAt = useRef(Number.NEGATIVE_INFINITY);
  const lastComposerPressAt = useRef(Number.NEGATIVE_INFINITY);
  // From `J` / `K` until any other key or a press. An opened thread focuses
  // its composer by itself; while browsing, the list keeps focus instead.
  const browsing = useRef<boolean>(false);

  useEffect(() => {
    const endChord = () => {
      if (pendingGo.current !== null) {
        window.clearTimeout(pendingGo.current);
        pendingGo.current = null;
      }
    };
    const handleKey = createKeyHandler({
      onOpenPalette,
      onToggleSidebar,
      onOpenShortcuts,
      onNewThread,
      onBrowse: (delta) => {
        browsing.current = true;
        onStepThread(delta, { focusRow: true });
      },
      onReply: () => {
        browsing.current = false;
        focusComposer();
      },
      onStepThread,
      isBrowsing: () => browsing.current,
      navigateTo: (to) => navigate({ to }),
      isChordPending: () => pendingGo.current !== null,
      isComposerPressRecent: () =>
        performance.now() - lastComposerPressAt.current <
        COMPOSER_PRESS_GRACE_MS,
      isTypingRecently: () =>
        performance.now() - lastTypingAt.current < TYPING_GRACE_MS,
      startChord: () => {
        pendingGo.current = window.setTimeout(endChord, CHORD_TIMEOUT_MS);
      },
      endChord,
    });

    const onKeyDown = (event: KeyboardEvent) => {
      handleKey(event);
      if (!BROWSE_KEYS.has(event.key.toLowerCase())) {
        browsing.current = false;
      }
    };

    const keepBrowsing = (event: FocusEvent) => {
      if (!(browsing.current && isInComposer(event.target))) {
        return;
      }
      if (event.relatedTarget instanceof HTMLElement) {
        event.relatedTarget.focus({ preventScroll: true });
      } else {
        (event.target as HTMLElement).blur();
      }
    };

    const markTyping = (event: Event) => {
      if (event.type === "focusout" && browsing.current) {
        return; // Focus the composer never really had.
      }
      if (isTypingTarget(event.target)) {
        lastTypingAt.current = performance.now();
        endChord();
      }
    };

    // A press in the composer or any editable region may move focus a moment
    // later (layout shift); until then its keys must not start a chord.
    const markPress = (event: Event) => {
      browsing.current = false;
      if (
        isInComposer(event.target) ||
        (event.target instanceof Element && isEditableElement(event.target))
      ) {
        lastComposerPressAt.current = performance.now();
        endChord();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", markPress, true);
    // Capture, so this runs before the handler above sees the same event.
    window.addEventListener("keydown", markTyping, true);
    window.addEventListener("focusout", markTyping, true);
    window.addEventListener("focusin", keepBrowsing, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", markPress, true);
      window.removeEventListener("keydown", markTyping, true);
      window.removeEventListener("focusout", markTyping, true);
      window.removeEventListener("focusin", keepBrowsing, true);
      endChord();
    };
  }, [
    navigate,
    onOpenPalette,
    onToggleSidebar,
    onOpenShortcuts,
    onNewThread,
    onStepThread,
  ]);
};
