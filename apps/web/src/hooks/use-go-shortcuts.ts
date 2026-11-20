import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import type { AppPath } from "#/components/nav-items.ts";
import { goTargets } from "#/components/nav-items.ts";

const CHORD_TIMEOUT_MS = 1200;

interface ShellShortcutHandlers {
  onNewThread: () => void;
  onOpenPalette: () => void;
  onOpenShortcuts: () => void;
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
    target.closest("[role=dialog],[role=menu],[cmdk-root]") !== null
  );
};

const hasModifier = (event: KeyboardEvent) =>
  event.metaKey || event.ctrlKey || event.altKey;

const isPaletteChord = (event: KeyboardEvent, key: string) =>
  key === "k" && (event.metaKey || event.ctrlKey);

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
  isChordPending: () => boolean;
  navigateTo: (to: AppPath) => void;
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
    if (hasModifier(event) || isTypingTarget(event.target)) {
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
// `C` new thread, `/` search.
export const useShellShortcuts = ({
  onOpenPalette,
  onToggleSidebar,
  onOpenShortcuts,
  onNewThread,
}: ShellShortcutHandlers) => {
  const navigate = useNavigate();
  const pendingGo = useRef<number | null>(null);

  useEffect(() => {
    const endChord = () => {
      if (pendingGo.current !== null) {
        window.clearTimeout(pendingGo.current);
        pendingGo.current = null;
      }
    };
    const onKeyDown = createKeyHandler({
      onOpenPalette,
      onToggleSidebar,
      onOpenShortcuts,
      onNewThread,
      navigateTo: (to) => navigate({ to }),
      isChordPending: () => pendingGo.current !== null,
      startChord: () => {
        pendingGo.current = window.setTimeout(endChord, CHORD_TIMEOUT_MS);
      },
      endChord,
    });

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      endChord();
    };
  }, [navigate, onOpenPalette, onToggleSidebar, onOpenShortcuts, onNewThread]);
};
