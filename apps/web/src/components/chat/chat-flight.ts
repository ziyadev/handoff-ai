import { LEAD_LOGO_ATTRIBUTE } from "#/components/orchestrator/lead-logo.tsx";
import { DOCK_EASING, DOCK_MS, dockOffset } from "#/lib/chat-phase.ts";

// The send moment, as DOM animations (Web Animations API). The composer is
// the same element throughout: it glides from the middle to the bottom
// (FLIP, transform only). The greeting, the mark's glow and the starters
// float up and fade from snapshots pinned where they were, and the
// conversation (the first message, Handoff thinking) fades in just behind the
// composer. Handoff's logo itself flies into the first reply (lead-logo.tsx).
// Everything here runs after the layout has already switched, from
// snapshots taken just before it.

/** Where things were, taken just before the layout switches. */
export interface FlightSnapshot {
  dockTop: number;
  /** Copies of what leaves (greeting, glow, starters), pinned where they were. */
  leaving: { node: HTMLElement; opacity: number; rect: DOMRect }[];
}

const GHOST_LAYER_STYLE =
  "position:fixed;inset:0;pointer-events:none;z-index:60;overflow:visible";

/** Ease-out for what leaves: quick off, no lingering. */
const LEAVE_EASING = "cubic-bezier(0.23, 1, 0.32, 1)";
const LEAVE_MS = 240;
/** What arrives waits for the composer to clear the middle. */
const ARRIVE_DELAY_MS = 140;
const ARRIVE_MS = 280;

export const snapshotFlight = (
  dock: HTMLElement,
  leaving: readonly (HTMLElement | null)[]
): FlightSnapshot => ({
  dockTop: dock.getBoundingClientRect().top,
  leaving: leaving.flatMap((node) => {
    if (!node) {
      return [];
    }
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return [];
    }
    // A faint part (the mark's glow) fades from its own opacity, not from 1.
    const opacity = Number(getComputedStyle(node).opacity);
    return [{ node: node.cloneNode(true) as HTMLElement, opacity, rect }];
  }),
});

/** A copy of a node pinned where it was, on a layer above the page. */
const pin = (layer: HTMLElement, node: HTMLElement, rect: DOMRect) => {
  node.style.cssText = `position:absolute;margin:0;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
  // A copy would replay its entrance (rise-in) and flash in before fading out.
  for (const part of [node, ...node.querySelectorAll<HTMLElement>("*")]) {
    part.style.animation = "none";
  }
  layer.append(node);
  return node;
};

/**
 * What fades in of `root`: all of it, or, around Handoff's logo (which flies
 * in on its own, lead-logo.tsx), each part beside the logo's branch, so the
 * logo is never faded with them. Those parts only fade: rising, they would
 * stretch the chat's scroll area under it for a moment.
 */
const fadingParts = (root: HTMLElement): HTMLElement[] => {
  const logo = `[${LEAD_LOGO_ATTRIBUTE}]`;
  if (root.matches(logo)) {
    return [];
  }
  if (!root.querySelector(logo)) {
    // A part that is hidden (the jump-to-latest button) stays hidden.
    return getComputedStyle(root).opacity === "0" ? [] : [root];
  }
  const parts: HTMLElement[] = [];
  for (const child of root.children) {
    if (child instanceof HTMLElement) {
      parts.push(...fadingParts(child));
    }
  }
  return parts;
};

/**
 * Plays the send transition; resolves when it has finished. `arriving` are
 * the new layout's parts that fade in (the conversation, the top bar).
 */
export const playFlight = async (
  snapshot: FlightSnapshot,
  dock: HTMLElement,
  arriving: readonly (HTMLElement | null)[]
): Promise<void> => {
  const offset = dockOffset(snapshot.dockTop, dock.getBoundingClientRect().top);
  const animations: Animation[] = [
    dock.animate(
      [{ transform: `translateY(${offset}px)` }, { transform: "none" }],
      { duration: DOCK_MS, easing: DOCK_EASING }
    ),
  ];
  // The composer passes over what is leaving, never under it.
  const { position, zIndex } = dock.style;
  dock.style.position = "relative";
  dock.style.zIndex = "61";
  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = GHOST_LAYER_STYLE;
  document.body.append(layer);

  for (const { node, opacity, rect } of snapshot.leaving) {
    const ghost = pin(layer, node, rect);
    animations.push(
      ghost.animate(
        [
          { opacity, transform: "none" },
          { opacity: 0, transform: "translateY(-16px)" },
        ],
        { duration: LEAVE_MS, easing: LEAVE_EASING, fill: "forwards" }
      )
    );
  }

  for (const root of arriving) {
    const parts = root ? fadingParts(root) : [];
    const rises = parts.length === 1 && parts[0] === root;
    for (const node of parts) {
      animations.push(
        node.animate(
          rises
            ? [
                { opacity: 0, transform: "translateY(10px)" },
                { opacity: 1, transform: "none" },
              ]
            : [{ opacity: 0 }, { opacity: 1 }],
          {
            delay: ARRIVE_DELAY_MS,
            duration: ARRIVE_MS,
            easing: LEAVE_EASING,
            fill: "backwards",
          }
        )
      );
    }
  }

  try {
    await Promise.all(animations.map((animation) => animation.finished));
  } catch {
    // Cancelled (the page went away): nothing to settle.
  } finally {
    layer.remove();
    dock.style.position = position;
    dock.style.zIndex = zIndex;
  }
};
