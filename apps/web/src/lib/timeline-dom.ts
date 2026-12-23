// Finding a timeline entry's element. Entries folded into one row
// (components/thread/quiet-row.tsx) have none of their own until it opens.

/** The entry's own element, or the row it is folded into. */
export const entryNode = (root: ParentNode, id: string): HTMLElement | null => {
  const name = CSS.escape(id);
  const own = root.querySelector<HTMLElement>(`[data-activity-id="${name}"]`);
  return own && !own.closest("[inert]")
    ? own
    : root.querySelector<HTMLElement>(`[data-entries~="${name}"]`);
};

/** The entry at the top of the view and how far it is scrolled past it. */
export const topEntry = (
  scroller: HTMLElement
): { id: string; offset: number } | undefined => {
  const { top } = scroller.getBoundingClientRect();
  for (const row of scroller.querySelectorAll<HTMLElement>(".timeline-row")) {
    const box = row.getBoundingClientRect();
    const id = row.dataset.activityId ?? row.dataset.entries?.split(" ").at(0);
    if (id && box.bottom > top) {
      return { id, offset: top - box.top };
    }
  }
};
