import { useEffect, useMemo, useState } from "react";
import { entryNode } from "#/lib/timeline-dom.ts";

/** A card counts as seen once this much of it is inside the timeline. */
const VISIBLE_MARGIN = "-24px 0px";
const NONE: ReadonlySet<string> = new Set();

/**
 * Which of the timeline entries `ids` the reader can't see right now:
 * scrolled away, or further up than the timeline has loaded. `rendered`
 * changes whenever entries come or go.
 */
export const useOffscreenCards = (
  root: HTMLElement | null,
  ids: readonly string[],
  rendered: unknown
): ReadonlySet<string> => {
  const [seen, setSeen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [found, setFound] = useState(0);
  const key = ids.join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `rendered` and `found` stand for the entries in the DOM
  useEffect(() => {
    if (!(root && key)) {
      return;
    }
    const wanted = key.split(",");
    const nodes = new Map<Element, string>();
    for (const id of wanted) {
      const node = entryNode(root, id);
      if (node) {
        nodes.set(node, id);
      }
    }
    const update = (changes: readonly (readonly [string, boolean])[]) =>
      setSeen((current) =>
        changes.every(([id, visible]) => current.get(id) === visible)
          ? current
          : new Map([...current, ...changes])
      );
    const present = new Set(nodes.values());
    const missing = wanted.filter((id) => !present.has(id));
    if (missing.length > 0) {
      update(missing.map((id) => [id, false]));
    }
    // Rows above are added after the first paint: look again once a missing
    // card is among them.
    const list = missing.length > 0 ? root.querySelector("ol") : null;
    const arrivals = new MutationObserver(() => {
      if (missing.some((id) => entryNode(root, id))) {
        setFound((count) => count + 1);
      }
    });
    if (list) {
      arrivals.observe(list, { childList: true });
    }
    const observer = new IntersectionObserver(
      (entries) =>
        update(
          entries.map((entry) => [
            nodes.get(entry.target) ?? "",
            entry.isIntersecting,
          ])
        ),
      { root, rootMargin: VISIBLE_MARGIN }
    );
    for (const node of nodes.keys()) {
      observer.observe(node);
    }
    return () => {
      observer.disconnect();
      arrivals.disconnect();
    };
  }, [found, key, rendered, root]);
  return useMemo(() => {
    const away = key.split(",").filter((id) => id && seen.get(id) === false);
    return away.length > 0 ? new Set(away) : NONE;
  }, [key, seen]);
};
