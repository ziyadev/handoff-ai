import { DOCK_EASING, DOCK_MS, dockOffset } from "#/lib/chat-phase.ts";

// The send moment, as DOM animations (Web Animations API): the composer
// glides from the middle to the bottom (FLIP), the greeting floats up and
// fades, and the Handoff mark flies from the hero into the avatar slot of
// the reply that is coming (a shared element). Everything here runs after
// the layout has already switched, from snapshots taken just before it.

/** Where things were, taken just before the layout switches. */
export interface FlightSnapshot {
  dockTop: number;
  greeting?: { node: HTMLElement; rect: DOMRect };
  mark?: { node: HTMLElement; rect: DOMRect };
}

const GHOST_LAYER_STYLE =
  "position:fixed;inset:0;pointer-events:none;z-index:60;overflow:visible";

export const snapshotFlight = (
  dock: HTMLElement,
  greeting: HTMLElement | null,
  mark: HTMLElement | null
): FlightSnapshot => ({
  dockTop: dock.getBoundingClientRect().top,
  greeting: greeting
    ? {
        node: greeting.cloneNode(true) as HTMLElement,
        rect: greeting.getBoundingClientRect(),
      }
    : undefined,
  mark: mark
    ? {
        node: mark.cloneNode(true) as HTMLElement,
        rect: mark.getBoundingClientRect(),
      }
    : undefined,
});

/** A copy of a node pinned where it was, on a layer above the page. */
const pin = (layer: HTMLElement, node: HTMLElement, rect: DOMRect) => {
  node.style.cssText = `position:absolute;margin:0;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;transform-origin:0 0`;
  layer.append(node);
  return node;
};

/**
 * Plays the send transition; resolves when it has finished. `target` is the
 * avatar slot the mark lands in (hidden until it does).
 */
export const playFlight = async (
  snapshot: FlightSnapshot,
  dock: HTMLElement,
  target: HTMLElement | null
): Promise<void> => {
  const timing = { duration: DOCK_MS, easing: DOCK_EASING };
  const offset = dockOffset(snapshot.dockTop, dock.getBoundingClientRect().top);
  const animations: Animation[] = [
    dock.animate(
      [{ transform: `translateY(${offset}px)` }, { transform: "none" }],
      timing
    ),
  ];
  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = GHOST_LAYER_STYLE;
  document.body.append(layer);

  if (snapshot.greeting) {
    const ghost = pin(layer, snapshot.greeting.node, snapshot.greeting.rect);
    animations.push(
      ghost.animate(
        [
          { opacity: 1, transform: "none", filter: "blur(0)" },
          {
            opacity: 0,
            transform: "translateY(-28px) scale(0.98)",
            filter: "blur(4px)",
          },
        ],
        { duration: DOCK_MS * 0.7, easing: "cubic-bezier(0.4, 0, 1, 1)" }
      )
    );
  }

  const to = target?.getBoundingClientRect();
  if (snapshot.mark && target && to && to.width > 0) {
    const from = snapshot.mark.rect;
    const ghost = pin(layer, snapshot.mark.node, from);
    const scale = to.width / from.width;
    const dx = to.left - from.left;
    const dy = to.top - from.top;
    animations.push(
      ghost.animate(
        [
          { transform: "none", opacity: 1 },
          {
            transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 24}px) scale(${(1 + scale) / 2})`,
            opacity: 1,
            offset: 0.5,
          },
          {
            transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
            opacity: 1,
          },
        ],
        { duration: DOCK_MS * 1.35, easing: "cubic-bezier(0.45, 0, 0.2, 1)" }
      ),
      target.animate(
        [{ opacity: 0 }, { opacity: 0, offset: 0.96 }, { opacity: 1 }],
        {
          duration: DOCK_MS * 1.35,
        }
      )
    );
  }

  try {
    await Promise.all(animations.map((animation) => animation.finished));
  } catch {
    // Cancelled (the page went away): nothing to settle.
  } finally {
    layer.remove();
  }
};
