import { useLocation } from "@tanstack/react-router";
import { useEffect } from "react";
import { entryNode } from "#/lib/timeline-dom.ts";

// Inbox deep links open a thread at `#activity-<id>`. The timeline renders
// later (live query), so wait for `[data-activity-id]` to appear, then scroll
// it into view and flash it once.

const PREFIX = "activity-";
const WAIT_MS = 8000;
const FLASH_MS = 1400;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

const reveal = (node: HTMLElement) => {
  const reduced = window.matchMedia(REDUCED_MOTION).matches;
  node.scrollIntoView({
    block: "center",
    behavior: reduced ? "auto" : "smooth",
  });
  node.animate(
    [
      { backgroundColor: "var(--brand-soft)" },
      { backgroundColor: "transparent" },
    ],
    { duration: FLASH_MS, easing: "ease-out" }
  );
};

export const useActivityAnchor = () => {
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash.startsWith(PREFIX)) {
      return;
    }
    const id = hash.slice(PREFIX.length);
    const found = entryNode(document, id);
    if (found) {
      reveal(found);
      return;
    }
    const observer = new MutationObserver(() => {
      const node = entryNode(document, id);
      if (node) {
        observer.disconnect();
        reveal(node);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const timer = window.setTimeout(() => observer.disconnect(), WAIT_MS);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [hash]);
};
